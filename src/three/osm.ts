import * as THREE from 'three'
import { planetSurfaceY } from './landscape'

// Reference overlay: fetches roads from OpenStreetMap (via Overpass) inside
// a small radius around the user's lat/lng, projects them onto the curved
// ground, and renders them as flat ribbons. Sole purpose is to make the
// abstract "north offset" slider concrete — line the road in front of the
// house up with reality and you've calibrated the scene's orientation.
//
// Coordinate convention (matches scene.ts cardinals):
//   +Z = real north, -X = real east, +Y = up.
// The whole group is parented under one that rotates by `northOffset`, in
// lockstep with the cardinal markers, so the projected geography stays
// pinned to the cardinals as the user spins north.

const METERS_PER_DEG_LAT = 111320

function project(lat: number, lon: number, originLat: number, originLon: number): { x: number; z: number } {
  const z = (lat - originLat) * METERS_PER_DEG_LAT
  const x = -(lon - originLon) * METERS_PER_DEG_LAT * Math.cos((originLat * Math.PI) / 180)
  return { x, z }
}

// Sensible defaults per OSM highway= class (metres). Used when the way has
// no explicit width/lanes tag (most residential ways).
const ROAD_WIDTHS: Record<string, number> = {
  motorway: 12, motorway_link: 8,
  trunk: 10, trunk_link: 7,
  primary: 8, primary_link: 6,
  secondary: 7, secondary_link: 5,
  tertiary: 6, tertiary_link: 4.5,
  residential: 5, unclassified: 5, living_street: 4.5,
  service: 3.5, pedestrian: 3,
  footway: 1.5, cycleway: 2, path: 1.2, track: 3.5,
  steps: 1.5, bridleway: 1.5
}
const DEFAULT_ROAD_WIDTH = 4

interface OverpassGeomNode { lat: number; lon: number }
interface OverpassWay {
  type: 'way'
  id: number
  geometry?: OverpassGeomNode[]
  tags?: Record<string, string>
}
interface OverpassResp { elements: Array<OverpassWay | { type: string }> }

function metersToBboxDeg(lat: number, radius: number) {
  const dLat = radius / METERS_PER_DEG_LAT
  const dLon = radius / (METERS_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180))
  return { dLat, dLon }
}

// v3 prefix invalidates v2 entries that only carried highway ways —
// the query now also pulls building footprints, and existing caches
// would otherwise hide them for 30 days.
const CACHE_PREFIX = 'solix.osm.v3.'
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000 // 30 days

function cacheKey(lat: number, lon: number, radius: number): string {
  const q = (n: number) => n.toFixed(4)
  return `${CACHE_PREFIX}${q(lat)},${q(lon)},${Math.round(radius)}`
}

// In dev/web we hit the Vite proxy — it already round-robins across mirrors
// server-side and avoids CORS / extension blocks. In Capacitor / static
// builds the proxy doesn't exist (404), so we fall through to a direct
// public mirror as a last resort. Each direct attempt is given a short
// timeout so the UI doesn't sit on "Fetching roads…" for minutes when a
// mirror is unreachable from the user's network.
const OVERPASS_DIRECT_MIRRORS = [
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://overpass.osm.ch/api/interpreter'
]
const DIRECT_TIMEOUT_MS = 8000

async function fetchOverpassRaw(query: string, signal?: AbortSignal): Promise<string> {
  const data = encodeURIComponent(query)
  const isNative = !!(window as any).Capacitor?.isNativePlatform?.()

  if (!isNative) {
    // Proxy path. Surface any non-404 status as a real error — the proxy
    // has already tried multiple mirrors; chasing more from the client
    // would just leave the UI stuck for another minute.
    const res = await fetch(`/api/overpass?data=${data}`, { signal })
    if (res.ok) return await res.text()
    if (res.status !== 404) {
      const body = await res.text().catch(() => '')
      let detail = ''
      try { detail = JSON.parse(body)?.error ?? '' } catch { detail = body.slice(0, 120) }
      throw new Error(`Overpass proxy HTTP ${res.status}${detail ? ` — ${detail}` : ''}`)
    }
    // 404 = proxy not registered (e.g. `vite preview`), fall through.
  }

  let lastErr: unknown = null
  for (const base of OVERPASS_DIRECT_MIRRORS) {
    const ctrl = new AbortController()
    const onAbort = () => ctrl.abort()
    signal?.addEventListener('abort', onAbort)
    const timer = setTimeout(() => ctrl.abort(), DIRECT_TIMEOUT_MS)
    try {
      const res = await fetch(`${base}?data=${data}`, { signal: ctrl.signal })
      if (res.status === 429 || res.status === 504 || res.status === 406) {
        lastErr = `HTTP ${res.status} from ${base}`
        continue
      }
      if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`)
      return await res.text()
    } catch (err) {
      if (signal?.aborted) throw err
      lastErr = err
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  }
  throw new Error(
    `Overpass unreachable (${lastErr instanceof Error ? lastErr.message : String(lastErr)})`
  )
}

async function fetchOverpass(
  lat: number,
  lon: number,
  radius: number,
  signal?: AbortSignal
): Promise<OverpassResp> {
  const key = cacheKey(lat, lon, radius)
  try {
    const raw = localStorage.getItem(key)
    if (raw) {
      const parsed = JSON.parse(raw) as { ts: number; data: OverpassResp }
      if (Date.now() - parsed.ts < CACHE_TTL_MS) return parsed.data
    }
  } catch {
    // localStorage may be unavailable (Capacitor: usually fine); ignore.
  }

  const { dLat, dLon } = metersToBboxDeg(lat, radius)
  const south = lat - dLat
  const north = lat + dLat
  const west = lon - dLon
  const east = lon + dLon
  const bbox = `${south},${west},${north},${east}`
  // Pull both road centerlines and building footprints in one shot — we
  // already pay the round-trip and Overpass deduplicates nodes server-side.
  const query =
    `[out:json][timeout:20];` +
    `(` +
      `way["highway"](${bbox});` +
      `way["building"](${bbox});` +
    `);` +
    `out geom;`
  const body = await fetchOverpassRaw(query, signal)
  const data = JSON.parse(body) as OverpassResp
  // Skip caching empty results — usually means we hit a mirror with
  // partial coverage; we'd rather retry next time than poison the cache.
  const hasContent = Array.isArray(data.elements) && data.elements.length > 0
  if (hasContent) {
    try {
      localStorage.setItem(key, JSON.stringify({ ts: Date.now(), data }))
    } catch {
      // QuotaExceeded — non-fatal, just don't cache.
    }
  }
  return data
}

function roadWidth(tags: Record<string, string> | undefined): number {
  if (!tags) return DEFAULT_ROAD_WIDTH
  const w = parseFloat(tags.width ?? '')
  if (!isNaN(w) && w > 0) return Math.min(20, w)
  const lanes = parseInt(tags.lanes ?? '', 10)
  if (!isNaN(lanes) && lanes > 0) return Math.max(3, lanes * 3.2)
  return ROAD_WIDTHS[tags.highway ?? ''] ?? DEFAULT_ROAD_WIDTH
}

// Build a ribbon strip along a polyline. Each vertex gets a per-segment
// average normal so corners join cleanly (no overlap or gap on inside bends),
// and each (x, z) is lifted to the curved planet surface so the road follows
// the ground at the perimeter instead of floating in air.
function buildRibbon(points: Array<{ x: number; z: number }>, width: number, yLift: number): THREE.BufferGeometry | null {
  if (points.length < 2) return null
  const half = width / 2
  const verts: number[] = []
  const idx: number[] = []

  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    const prev = points[i - 1]
    const next = points[i + 1]
    let nx: number, nz: number
    if (prev && next) {
      const d1x = p.x - prev.x, d1z = p.z - prev.z
      const d2x = next.x - p.x, d2z = next.z - p.z
      const l1 = Math.hypot(d1x, d1z) || 1
      const l2 = Math.hypot(d2x, d2z) || 1
      const tx = d1x / l1 + d2x / l2
      const tz = d1z / l1 + d2z / l2
      const tl = Math.hypot(tx, tz) || 1
      nx = -tz / tl
      nz = tx / tl
    } else if (next) {
      const dx = next.x - p.x, dz = next.z - p.z
      const l = Math.hypot(dx, dz) || 1
      nx = -dz / l; nz = dx / l
    } else {
      const dx = p.x - prev!.x, dz = p.z - prev!.z
      const l = Math.hypot(dx, dz) || 1
      nx = -dz / l; nz = dx / l
    }
    const lx = p.x + nx * half, lz = p.z + nz * half
    const rx = p.x - nx * half, rz = p.z - nz * half
    verts.push(lx, planetSurfaceY(lx, lz) + yLift, lz)
    verts.push(rx, planetSurfaceY(rx, rz) + yLift, rz)
  }

  for (let i = 0; i < points.length - 1; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3
    idx.push(a, c, b)
    idx.push(b, c, d)
  }
  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
  geom.setIndex(idx)
  geom.computeVertexNormals()
  return geom
}

export interface OsmExclusions {
  // Road centrelines (in projected real-world metres, +Z = real north).
  // `width` is total road width — callers pad by half-width plus their own
  // margin when testing distance from a feature.
  roads: Array<{ pts: Array<{ x: number; z: number }>; width: number }>
  // Building footprints (also real-world metres, deduped + normalised winding).
  buildings: Array<Array<{ x: number; z: number }>>
}

export interface OsmRefHandles {
  group: THREE.Group
  dispose: () => void
  // Exposed so the landscape can rip out trees/grass/flowers that would
  // otherwise sit on top of an OSM road or inside an OSM building.
  exclusions: OsmExclusions
}

export interface OsmRefParams {
  latitude: number
  longitude: number
  radius: number
}

// Darker asphalt tone — the previous light grey washed out the white
// street-name labels. This sits comfortably below the building palette
// so user roofs still dominate the eye.
const ROAD_COLOR = 0x5b6470
// Sit roads ~15cm above the planet surface. Far enough that the polygon
// strip never z-fights with the curved ground at oblique angles; close
// enough that you can't see the gap.
const ROAD_Y_LIFT = 0.15

// Dark forest green — sits clearly darker than the planet grass
// (0x4a7a3a) so footprints read as "occupied land" without competing
// with the user's painted house. Outline is a near-black green so
// adjacent footprints stay visually separated.
const BUILDING_COLOR = 0x344c3a
const BUILDING_OUTLINE_COLOR = 0x162018
// Sit just under the road lift (15 cm) so an OSM road crossing a footprint
// (driveways, service roads) still wins on top. The previous 8 cm was
// below depth-buffer precision past ~200 m, which made the planet ground
// win the z-fight in patches and rendered distant footprints as broken
// fragments; 12 cm + polygon offset on the material resolves it.
const BUILDING_Y_LIFT = 0.12
// Skip OSM buildings whose centroid sits within this radius of the scene
// origin — that's the user's own plot, where they've already modelled
// the house/garage explicitly. Rendering the OSM footprint on top would
// just clip inside their walls.
const OWN_PLOT_RADIUS = 18

export async function buildOsmReference(p: OsmRefParams, signal?: AbortSignal): Promise<OsmRefHandles> {
  const data = await fetchOverpass(p.latitude, p.longitude, p.radius, signal)
  const group = new THREE.Group()
  group.name = 'osm-ref'

  // Opaque material with normal depth behaviour. The 15 cm lift over the
  // subdivided ground is plenty of depth-buffer separation, so we skip
  // polygon offset — leaving it on was pushing the road depth in front of
  // the street-name labels even though the labels are physically above.
  const material = new THREE.MeshBasicMaterial({
    color: ROAD_COLOR,
    side: THREE.DoubleSide
  })
  // Footprints also use a small negative polygon offset. The 12 cm lift
  // covers most cases, but grazing-angle views of distant footprints can
  // still scrape under the curved planet ground; the offset wins the
  // depth test for that handful of fragments. -1 is shallower than the
  // label offset (-4) so house-number labels still paint on top.
  const buildingMaterial = new THREE.MeshBasicMaterial({
    color: BUILDING_COLOR,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1
  })
  const buildingOutlineMaterial = new THREE.LineBasicMaterial({
    color: BUILDING_OUTLINE_COLOR,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  })
  const disposables: Array<() => void> = [
    () => material.dispose(),
    () => buildingMaterial.dispose(),
    () => buildingOutlineMaterial.dispose()
  ]
  const exclusions: OsmExclusions = { roads: [], buildings: [] }

  for (const el of data.elements) {
    if (el.type !== 'way') continue
    const way = el as OverpassWay
    if (!way.geometry || way.geometry.length < 2) continue
    const pts = way.geometry.map(g => project(g.lat, g.lon, p.latitude, p.longitude))

    // Buildings: closed polygon → triangulated 2-D footprint, with an
    // optional centred house number when OSM has the addr:housenumber tag.
    if (way.tags?.building) {
      const fp = buildBuildingFootprint(pts, p.radius, way.tags, buildingMaterial, buildingOutlineMaterial)
      if (fp) {
        group.add(fp.object)
        disposables.push(fp.dispose)
        if (fp.exclusion) exclusions.buildings.push(fp.exclusion)
      }
      continue
    }
    if (!way.tags?.highway) continue

    // Roads: clip + subdivide + ribbon strip, with an optional centre label.
    // Clip the line to the requested radius — Overpass returns whole ways
    // that intersect the bbox, so a long road can extend kilometres past
    // the area we actually want to show.
    const clipped = clipPolylineToRadius(pts, p.radius)
    for (const segment of clipped) {
      if (segment.length < 2) continue
      const width = roadWidth(way.tags)
      // Re-sample the polyline at a fine spacing before building the ribbon.
      // The planet's triangulated ground has chord-bands ~100 m apart at our
      // radii; a raw OSM segment longer than that draws a straight chord that
      // dips well below the curving mesh between its endpoints. Subdividing
      // forces every ribbon vertex to be re-lifted to the local ground.
      const dense = subdividePolyline(segment, 6)
      const geom = buildRibbon(dense, width, ROAD_Y_LIFT)
      if (!geom) continue
      const mesh = new THREE.Mesh(geom, material)
      mesh.renderOrder = 1
      // Inverted-hull outline pass would draw a 5mm halo around each road
      // ribbon — visually noisy at this scale, so opt the layer out.
      mesh.userData.outlineParameters = { thickness: 0 }
      group.add(mesh)
      disposables.push(() => geom.dispose())
      // Pass the *unsubdivided* clipped segment up to the exclusions —
      // distance-to-segment math is faster on the raw polyline, and the
      // exclusion check doesn't care about smooth ground-following.
      exclusions.roads.push({ pts: segment, width })

      // Street name label on the longest single segment of this clipped run,
      // if it's long enough to fit the rendered text. Skips quietly when the
      // way has no human-meaningful label.
      const labelText = labelTextFor(way.tags)
      if (labelText) {
        const seg = findLongestSegment(segment)
        if (seg) {
          const label = buildRoadLabel(labelText, seg.mid, seg.dir, seg.length, width)
          if (label) {
            group.add(label.object)
            disposables.push(label.dispose)
          }
        }
      }
    }
  }

  return {
    group,
    exclusions,
    dispose() { for (const fn of disposables) fn() }
  }
}

// Split a polyline so only the portions inside the radius remain. Generates
// one segment per inside run; boundary crossings get an interpolated point
// exactly on the circle so the road ends cleanly at the rim.
function clipPolylineToRadius(
  pts: Array<{ x: number; z: number }>,
  radius: number
): Array<Array<{ x: number; z: number }>> {
  const r2 = radius * radius
  const inside = (p: { x: number; z: number }) => p.x * p.x + p.z * p.z <= r2
  const out: Array<Array<{ x: number; z: number }>> = []
  let current: Array<{ x: number; z: number }> = []
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]
    const pIn = inside(p)
    if (i === 0) {
      if (pIn) current.push(p)
      continue
    }
    const prev = pts[i - 1]
    const prevIn = inside(prev)
    if (prevIn && pIn) {
      current.push(p)
    } else if (prevIn && !pIn) {
      current.push(intersectCircle(prev, p, radius))
      out.push(current)
      current = []
    } else if (!prevIn && pIn) {
      current.push(intersectCircle(prev, p, radius))
      current.push(p)
    } else {
      // both outside — check if the segment passes through the circle
      const both = segmentCircleIntersections(prev, p, radius)
      if (both.length === 2) out.push(both)
    }
  }
  if (current.length >= 2) out.push(current)
  return out
}

// Find the point on segment a→b at distance `radius` from the origin,
// assuming exactly one endpoint is inside. Solves |a + t(b-a)|² = r² for
// t ∈ [0, 1].
function intersectCircle(
  a: { x: number; z: number },
  b: { x: number; z: number },
  radius: number
): { x: number; z: number } {
  const dx = b.x - a.x, dz = b.z - a.z
  const A = dx * dx + dz * dz
  const B = 2 * (a.x * dx + a.z * dz)
  const C = a.x * a.x + a.z * a.z - radius * radius
  const disc = Math.max(0, B * B - 4 * A * C)
  const t1 = (-B + Math.sqrt(disc)) / (2 * A)
  const t2 = (-B - Math.sqrt(disc)) / (2 * A)
  const t = t1 >= 0 && t1 <= 1 ? t1 : t2
  return { x: a.x + dx * t, z: a.z + dz * t }
}

// Re-sample a polyline so no segment is longer than `maxSeg` metres. Used
// to keep road ribbons hugging the curved planet ground — without this,
// a straight chord between two OSM nodes 100 m apart slices into the
// terrain at its midpoint.
function subdividePolyline(
  pts: Array<{ x: number; z: number }>,
  maxSeg: number
): Array<{ x: number; z: number }> {
  if (pts.length < 2) return pts
  const out: Array<{ x: number; z: number }> = [pts[0]]
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i]
    const dx = b.x - a.x, dz = b.z - a.z
    const L = Math.hypot(dx, dz)
    const n = Math.max(1, Math.ceil(L / maxSeg))
    for (let k = 1; k <= n; k++) {
      const t = k / n
      out.push({ x: a.x + dx * t, z: a.z + dz * t })
    }
  }
  return out
}

// Pick the human-meaningful label for a way. Prefer the proper name; fall
// back to `ref` for numbered routes ("M1", "A23") so motorways without a
// formal name still get tagged. Returns null when there's nothing useful
// to render — keeps the scene from cluttering with empty labels.
function labelTextFor(tags: Record<string, string> | undefined): string | null {
  if (!tags) return null
  const name = (tags.name ?? '').trim()
  if (name) return name
  const ref = (tags.ref ?? '').trim()
  if (ref) return ref
  return null
}

// Walk the polyline and return the longest individual node-to-node segment.
// We anchor labels on a single straight piece so the text never tries to
// follow a curve.
function findLongestSegment(
  pts: Array<{ x: number; z: number }>
): { mid: { x: number; z: number }; dir: { x: number; z: number }; length: number } | null {
  if (pts.length < 2) return null
  let bestLen = 0
  let bestIdx = -1
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = pts[i + 1].x - pts[i].x
    const dz = pts[i + 1].z - pts[i].z
    const L = Math.hypot(dx, dz)
    if (L > bestLen) { bestLen = L; bestIdx = i }
  }
  if (bestIdx < 0) return null
  const a = pts[bestIdx], b = pts[bestIdx + 1]
  return {
    mid: { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 },
    dir: { x: (b.x - a.x) / bestLen, z: (b.z - a.z) / bestLen },
    length: bestLen
  }
}

// World-space height of a road-name label, in metres. ~2 m tall reads
// comfortably from the default orbit altitude without overpowering the
// own-house geometry. Slightly thicker on wider roads so motorway labels
// don't look spindly next to their 12 m ribbons.
function labelHeightFor(roadWidthM: number): number {
  return Math.min(3.5, Math.max(1.8, roadWidthM * 0.35))
}

// Render a road label to an offscreen canvas. Two-pass black halo + white
// fill: the outer halo at high opacity gives strong contrast against the
// asphalt and grass, the inner stroke softens the edges so the text
// doesn't look like a stencil.
function makeLabelCanvas(text: string): { canvas: HTMLCanvasElement; aspect: number } {
  const FONT_PX = 72
  const PAD_X = 22
  const PAD_Y = 14
  const c = document.createElement('canvas')
  const ctx = c.getContext('2d')!
  const font = `700 ${FONT_PX}px ui-sans-serif, "Inter", system-ui, sans-serif`
  ctx.font = font
  const textW = Math.ceil(ctx.measureText(text).width)
  const w = textW + PAD_X * 2
  const h = FONT_PX + PAD_Y * 2
  c.width = w + (w & 1)
  c.height = h + (h & 1)
  // Setting width/height resets the context state — reapply.
  ctx.font = font
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.miterLimit = 2
  // Outer hard halo (opaque black, thick) — the contrast workhorse.
  ctx.lineWidth = 12
  ctx.strokeStyle = 'rgba(0, 0, 0, 1.0)'
  ctx.strokeText(text, c.width / 2, c.height / 2)
  // Inner soft halo (translucent black, thinner) — feathers the outline
  // edge so it doesn't look like a sticker.
  ctx.lineWidth = 5
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)'
  ctx.strokeText(text, c.width / 2, c.height / 2)
  ctx.fillStyle = '#ffffff'
  ctx.fillText(text, c.width / 2, c.height / 2)
  return { canvas: c, aspect: c.width / c.height }
}

function buildRoadLabel(
  text: string,
  mid: { x: number; z: number },
  dir: { x: number; z: number },
  segmentLen: number,
  roadWidthM: number
): { object: THREE.Object3D; dispose: () => void } | null {
  const heightM = labelHeightFor(roadWidthM)
  const { canvas, aspect } = makeLabelCanvas(text)
  const widthM = heightM * aspect
  // Don't render a label that's wider than the road segment it would sit
  // on — would spill into the surrounding scene and look like junk.
  if (widthM > segmentLen - 1.5) return null

  const tex = new THREE.CanvasTexture(canvas)
  tex.minFilter = THREE.LinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.anisotropy = 4
  tex.needsUpdate = true
  // Polygon offset pushes the label depth FORWARD by a few units so it
  // wins z-fight against the road ribbon even when the flat label dips
  // slightly into the curved-road geometry. Buildings still occlude
  // normally since depthTest stays on.
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4
  })
  const geom = new THREE.PlaneGeometry(widthM, heightM)
  const plane = new THREE.Mesh(geom, mat)
  plane.rotation.x = -Math.PI / 2  // lay flat on the XZ plane
  plane.userData.outlineParameters = { thickness: 0 }
  // renderOrder is per-Object3D, not inherited from the parent group — set
  // it on the actual mesh so labels paint after the road ribbons.
  plane.renderOrder = 3

  // Yaw the parent group around world Y so the text reads along the road
  // direction. Normalise the direction so text always reads "left-to-right"
  // from a top-down view — flips upside-down segments.
  const nx = dir.x >= 0 ? dir.x : -dir.x
  const nz = dir.x >= 0 ? dir.z : -dir.z
  const grp = new THREE.Group()
  grp.position.set(
    mid.x,
    planetSurfaceY(mid.x, mid.z) + ROAD_Y_LIFT + 0.03,
    mid.z
  )
  // Rotate world +X (1,0,0) → (nx, 0, nz): angle = atan2(-nz, nx).
  grp.rotation.y = Math.atan2(-nz, nx)
  grp.add(plane)
  grp.renderOrder = 2

  return {
    object: grp,
    dispose: () => { geom.dispose(); mat.dispose(); tex.dispose() }
  }
}

// Triangulate a closed building polygon (in projected XZ metres) into a
// flat mesh that follows the curved planet surface, plus a thin outline
// loop so adjacent footprints don't blob together. Returns null when the
// polygon is degenerate, sits entirely outside the radius, or overlaps
// the user's own plot (where they've drawn their building explicitly).
function buildBuildingFootprint(
  rawPts: Array<{ x: number; z: number }>,
  radius: number,
  tags: Record<string, string> | undefined,
  fillMat: THREE.Material,
  outlineMat: THREE.Material
): { object: THREE.Object3D; exclusion: Array<{ x: number; z: number }> | null; dispose: () => void } | null {
  // OSM polygons close themselves by repeating the first node at the end.
  // Drop the duplicate so triangulation sees a clean N-gon.
  let pts = rawPts
  if (pts.length >= 2) {
    const a = pts[0], b = pts[pts.length - 1]
    if (Math.abs(a.x - b.x) < 0.01 && Math.abs(a.z - b.z) < 0.01) pts = pts.slice(0, -1)
  }
  if (pts.length < 3) return null

  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length
  const cz = pts.reduce((s, p) => s + p.z, 0) / pts.length
  // Skip footprints whose centre falls outside the reference radius (the
  // bbox query returns the inscribing square, so corner buildings get past
  // the server-side filter).
  if (cx * cx + cz * cz > radius * radius) return null
  // Skip footprints overlapping the user's own plot — they've drawn their
  // own house there and we'd just clip into it.
  if (cx * cx + cz * cz < OWN_PLOT_RADIUS * OWN_PLOT_RADIUS) return null

  // ShapeUtils.triangulateShape expects a CCW outer contour. Reverse if
  // the polygon is wound the other way (sign convention here: in XZ with
  // +Z = north, a CCW loop viewed from above has NEGATIVE signed area).
  let signed = 0
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    signed += (pts[j].x + pts[i].x) * (pts[j].z - pts[i].z)
  }
  if (signed > 0) pts = pts.slice().reverse()

  const contour = pts.map(p => new THREE.Vector2(p.x, p.z))
  const tris = THREE.ShapeUtils.triangulateShape(contour, [])
  if (tris.length === 0) return null

  // Lift each vertex to the local curved-ground Y. Footprints are usually
  // small (10–30 m), so we don't subdivide — vertex sampling is sufficient
  // for the planet's ~100 m mesh-triangle scale.
  const verts: number[] = []
  for (const p of pts) verts.push(p.x, planetSurfaceY(p.x, p.z) + BUILDING_Y_LIFT, p.z)
  const idx: number[] = []
  for (const t of tris) idx.push(t[0], t[1], t[2])

  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
  geom.setIndex(idx)
  geom.computeVertexNormals()

  const mesh = new THREE.Mesh(geom, fillMat)
  mesh.renderOrder = 1
  // Opt the flat footprint out of the inverted-hull outline pass — at
  // this scale it'd just show as a thin halo poking through the ground.
  mesh.userData.outlineParameters = { thickness: 0 }

  // Explicit dark line loop around the outer contour so adjacent
  // footprints stay visually separated. linewidth > 1 isn't honoured by
  // most WebGL drivers, so we accept 1 px — the dark colour does the
  // heavy lifting.
  const outlinePos: number[] = []
  for (let i = 0; i <= pts.length; i++) {
    const p = pts[i % pts.length]
    // Sit the outline a hair above the fill so it always wins z-fight.
    outlinePos.push(p.x, planetSurfaceY(p.x, p.z) + BUILDING_Y_LIFT + 0.02, p.z)
  }
  const outlineGeom = new THREE.BufferGeometry()
  outlineGeom.setAttribute('position', new THREE.Float32BufferAttribute(outlinePos, 3))
  const outline = new THREE.Line(outlineGeom, outlineMat)
  outline.renderOrder = 1
  outline.userData.outlineParameters = { thickness: 0 }

  const grp = new THREE.Group()
  grp.add(mesh)
  grp.add(outline)

  // House number label, centred on the footprint and oriented along the
  // building's longest edge so the digits read parallel to the long wall
  // (same convention map renderers use). Skipped when the footprint is
  // too small to fit the text legibly, or when OSM has no addr tag.
  const houseNum = (tags?.['addr:housenumber'] ?? '').trim()
  const disposes: Array<() => void> = [() => geom.dispose(), () => outlineGeom.dispose()]
  if (houseNum) {
    const axis = longestEdge(pts)
    // Project the polygon onto the longest-edge axis (u) and its
    // perpendicular (v) to size the available text rectangle.
    const ux = axis.dir.x, uz = axis.dir.z
    const vx = -axis.dir.z, vz = axis.dir.x
    let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity
    for (const p of pts) {
      const u = (p.x - cx) * ux + (p.z - cz) * uz
      const v = (p.x - cx) * vx + (p.z - cz) * vz
      if (u < uMin) uMin = u; if (u > uMax) uMax = u
      if (v < vMin) vMin = v; if (v > vMax) vMax = v
    }
    const longSide = uMax - uMin
    const shortSide = vMax - vMin
    const label = buildHouseNumberLabel(houseNum, { x: cx, z: cz }, axis.dir, longSide, shortSide)
    if (label) {
      grp.add(label.object)
      disposes.push(label.dispose)
    }
  }

  return {
    object: grp,
    // Hand the deduped + winding-normalised polygon up so the landscape
    // can run point-in-polygon tests when stripping trees over OSM data.
    exclusion: pts,
    dispose: () => { for (const fn of disposes) fn() }
  }
}

function longestEdge(pts: Array<{ x: number; z: number }>):
  { dir: { x: number; z: number }; length: number } {
  let best = { dir: { x: 1, z: 0 }, length: 0 }
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length]
    const dx = b.x - a.x, dz = b.z - a.z
    const L = Math.hypot(dx, dz)
    if (L > best.length) best = { dir: { x: dx / L, z: dz / L }, length: L }
  }
  return best
}

function buildHouseNumberLabel(
  text: string,
  center: { x: number; z: number },
  dir: { x: number; z: number },
  longSide: number,
  shortSide: number
): { object: THREE.Object3D; dispose: () => void } | null {
  // Target the label at ~45% of the short side, so a typical "12" fits
  // comfortably with margins; cap at 2 m so very large buildings don't
  // get screaming numbers, floor at 0.6 m so tiny outbuildings get
  // skipped rather than rendering an unreadable dot.
  const desiredH = Math.max(0.6, Math.min(2.0, shortSide * 0.45))
  const { canvas, aspect } = makeLabelCanvas(text)
  let heightM = desiredH
  let widthM = heightM * aspect
  // If the rendered width overflows the long side, scale uniformly down.
  const maxWidth = longSide * 0.85
  if (widthM > maxWidth) {
    widthM = maxWidth
    heightM = widthM / aspect
  }
  // Final legibility cut — if the text would be tiny in world units, skip.
  if (heightM < 0.6) return null

  const tex = new THREE.CanvasTexture(canvas)
  tex.minFilter = THREE.LinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.anisotropy = 4
  tex.needsUpdate = true
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4
  })
  const geom = new THREE.PlaneGeometry(widthM, heightM)
  const plane = new THREE.Mesh(geom, mat)
  plane.rotation.x = -Math.PI / 2
  plane.userData.outlineParameters = { thickness: 0 }
  plane.renderOrder = 3

  // Same flip-into-readable convention as road labels: keep text reading
  // left-to-right from a top-down view by normalising the direction
  // vector to nx ≥ 0.
  const nx = dir.x >= 0 ? dir.x : -dir.x
  const nz = dir.x >= 0 ? dir.z : -dir.z
  const grp = new THREE.Group()
  grp.position.set(
    center.x,
    planetSurfaceY(center.x, center.z) + BUILDING_Y_LIFT + 0.04,
    center.z
  )
  grp.rotation.y = Math.atan2(-nz, nx)
  grp.add(plane)

  return {
    object: grp,
    dispose: () => { geom.dispose(); mat.dispose(); tex.dispose() }
  }
}

function segmentCircleIntersections(
  a: { x: number; z: number },
  b: { x: number; z: number },
  radius: number
): Array<{ x: number; z: number }> {
  const dx = b.x - a.x, dz = b.z - a.z
  const A = dx * dx + dz * dz
  const B = 2 * (a.x * dx + a.z * dz)
  const C = a.x * a.x + a.z * a.z - radius * radius
  const disc = B * B - 4 * A * C
  if (disc <= 0) return []
  const sq = Math.sqrt(disc)
  const t1 = (-B - sq) / (2 * A)
  const t2 = (-B + sq) / (2 * A)
  if (t1 > 1 || t2 < 0) return []
  const ct1 = Math.max(0, Math.min(1, t1))
  const ct2 = Math.max(0, Math.min(1, t2))
  return [
    { x: a.x + dx * ct1, z: a.z + dz * ct1 },
    { x: a.x + dx * ct2, z: a.z + dz * ct2 }
  ]
}
