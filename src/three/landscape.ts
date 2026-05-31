import * as THREE from 'three'
import type { Building } from '../stores/scene'
import { toonGradient } from './toon'
import { registerMat, getMat } from './materials'

// "Tiny planet" environment — a sphere whose top is tangent to y=0, so all the
// existing flat-ground assumptions (buildings sit on the y=0 plane) keep
// working unchanged; only the far field curves away into a cute little world.

const PLANET_RADIUS = 1600
const PLANET_HEIGHT_SEG = 48
const PLANET_WIDTH_SEG = 64
const PLANET_CENTER = new THREE.Vector3(0, -PLANET_RADIUS, 0)
// Don't drop trees/flowers/grass within this radius — buildings live there.
const KEEP_OUT_RADIUS = 14
// Cap the spread of foreground vegetation. Forests/rivers handle everything
// further out; this keeps the dense tuft layer near the camera.
const VEG_MAX_RADIUS = 240
// Building zone (per the user's schematic): ~500 m diameter clear circle that
// forests and water features must stay outside of.
const BUILDING_ZONE_RADIUS = 250

// The Three.js SphereGeometry mesh is built from rings of vertices at constant
// latitude phi_n = n·π/H. Inside the band between ring n and ring n+1 the
// rendered surface is flat triangles joining the two rings — sitting BELOW
// the analytical sphere curve. To stop trees / buildings floating, every
// surface lookup goes through the same chord interpolation the GPU draws.
const PHI_STEP = Math.PI / PLANET_HEIGHT_SEG          // latitude per ring
const APEX_RING_R = PLANET_RADIUS * Math.sin(PHI_STEP)   // r of the first ring below the pole

// Both shading variants per logical material — registered up front so
// setShadingMode() can swap any tagged mesh in a single traversal.
registerMat('planet',
  new THREE.MeshToonMaterial({ color: 0x4a7a3a, gradientMap: toonGradient }),
  new THREE.MeshStandardMaterial({ color: 0x4a7a3a, roughness: 1 }))
registerMat('trunk',
  new THREE.MeshToonMaterial({ color: 0x6b3f1f, gradientMap: toonGradient }),
  new THREE.MeshStandardMaterial({ color: 0x6b3f1f, roughness: 0.95 }))
// Foliage materials use white base + per-instance colour — see HSL jitter below.
registerMat('foliageA',
  new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonGradient }),
  new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }))
registerMat('foliageB',
  new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonGradient }),
  new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }))
registerMat('foliageForest',
  new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonGradient }),
  new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }))
registerMat('stem',
  new THREE.MeshToonMaterial({ color: 0x4d8a35, gradientMap: toonGradient }),
  new THREE.MeshStandardMaterial({ color: 0x4d8a35, roughness: 1 }))
registerMat('grass',
  new THREE.MeshToonMaterial({ color: 0x6ba03a, gradientMap: toonGradient }),
  new THREE.MeshStandardMaterial({ color: 0x6ba03a, roughness: 1 }))
registerMat('water',
  new THREE.MeshToonMaterial({ color: 0x4a90e2, gradientMap: toonGradient, transparent: true, opacity: 0.85 }),
  new THREE.MeshStandardMaterial({ color: 0x4a90e2, roughness: 0.15, metalness: 0.35, transparent: true, opacity: 0.85 }))
registerMat('flower',
  new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonGradient }),
  new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 }))

// Deterministic PRNG so the world doesn't reshuffle on each rebuild.
function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0
    let t = seed
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Y of the planet's *rendered* surface at horizontal (x, z) — the chord-
// interpolated triangulated mesh, NOT the analytical sphere. We find which
// latitude band r lies in (apex band is n=0; ring n at phi_n = n·π/H sits at
// r_n = R·sin(phi_n), y_n = R·(cos(phi_n)−1)) and linearly interpolate y
// between the two rings bracketing the point. The longitudinal chord across
// width segments adds at most ~10 cm at our radii, so we ignore it.
function surfaceY(x: number, z: number): number {
  const r2 = x * x + z * z
  if (r2 >= PLANET_RADIUS * PLANET_RADIUS) return Number.NaN
  const r = Math.sqrt(r2)
  // arcsin maps r in [0, R] to phi in [0, π/2]; for our use the upper hemisphere is enough.
  const phi = Math.asin(r / PLANET_RADIUS)
  const n = Math.floor(phi / PHI_STEP)
  const phiN = n * PHI_STEP
  const phiNext = (n + 1) * PHI_STEP
  const rN = PLANET_RADIUS * Math.sin(phiN)
  const rNext = PLANET_RADIUS * Math.sin(phiNext)
  const yN = PLANET_RADIUS * (Math.cos(phiN) - 1)
  const yNext = PLANET_RADIUS * (Math.cos(phiNext) - 1)
  const t = (r - rN) / Math.max(rNext - rN, 1e-9)
  return yN + t * (yNext - yN)
}

// Outward sphere normal at the surface point above (x, z).
function surfaceNormal(x: number, z: number, y: number): THREE.Vector3 {
  // Normal = (point - centre) / radius
  return new THREE.Vector3(x - PLANET_CENTER.x, y - PLANET_CENTER.y, z - PLANET_CENTER.z).normalize()
}

// Quaternion that takes panel-local +Y to align with the surface normal there.
function uprightQuat(normal: THREE.Vector3): THREE.Quaternion {
  return new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal)
}

// Pick a random point on the planet within an annulus (rMin, rMax) from origin,
// returning {pos, normal} or null if the point falls off the visible cap.
function randomSurfacePoint(
  rng: () => number, rMin: number, rMax: number
): { pos: THREE.Vector3; normal: THREE.Vector3 } | null {
  const r = Math.sqrt(rMin * rMin + rng() * (rMax * rMax - rMin * rMin)) // uniform area
  const theta = rng() * Math.PI * 2
  const x = r * Math.cos(theta)
  const z = r * Math.sin(theta)
  const y = surfaceY(x, z)
  if (Number.isNaN(y)) return null
  const pos = new THREE.Vector3(x, y, z)
  return { pos, normal: surfaceNormal(x, z, y) }
}

// OSM occlusion data, already rotated into scene space by the caller, so
// the placement loops can run plain euclidean tests against the same XZ
// coordinates the trees / flowers / grass live in.
export interface OsmOcclusion {
  roads: Array<{ pts: Array<{ x: number; z: number }>; width: number }>
  buildings: Array<Array<{ x: number; z: number }>>
}

// Crossing-number point-in-polygon — fast, O(n), tolerates concave shapes.
function pointInPolygon(x: number, z: number, poly: Array<{ x: number; z: number }>): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, zi = poly[i].z
    const xj = poly[j].x, zj = poly[j].z
    if (((zi > z) !== (zj > z)) && (x < ((xj - xi) * (z - zi)) / (zj - zi) + xi)) {
      inside = !inside
    }
  }
  return inside
}

// Squared distance from (px, pz) to the segment a→b. Squared so we can
// compare against squared thresholds without sqrt.
function distSqToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az
  const len2 = dx * dx + dz * dz
  if (len2 < 1e-9) {
    const ex = px - ax, ez = pz - az
    return ex * ex + ez * ez
  }
  let t = ((px - ax) * dx + (pz - az) * dz) / len2
  if (t < 0) t = 0; else if (t > 1) t = 1
  const cx = ax + dx * t, cz = az + dz * t
  const ex = px - cx, ez = pz - cz
  return ex * ex + ez * ez
}

// Skip vegetation that would land on top of an OSM road or inside an OSM
// building footprint. `padding` is added to each road's half-width so
// taller foliage (forest trees) stays further off the kerb than grass.
function occludedByOsm(x: number, z: number, padding: number, excl: OsmOcclusion | null): boolean {
  if (!excl) return false
  for (const poly of excl.buildings) {
    if (pointInPolygon(x, z, poly)) return true
  }
  for (const r of excl.roads) {
    const limit = r.width / 2 + padding
    const limit2 = limit * limit
    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i], b = r.pts[i + 1]
      if (distSqToSegment(x, z, a.x, a.z, b.x, b.z) < limit2) return true
    }
  }
  return false
}

// Trees: cone foliage on a stubby trunk; instanced for cheap draw calls.
function buildTrees(parent: THREE.Group, rng: () => number, count: number, osmExcl: OsmOcclusion | null): void {
  const trunkGeom = new THREE.CylinderGeometry(0.18, 0.22, 1.4, 6)
  trunkGeom.translate(0, 0.7, 0)             // origin at base instead of centre
  const crownGeomA = new THREE.ConeGeometry(1.0, 2.4, 8)
  crownGeomA.translate(0, 1.2 + 1.4, 0)      // base at trunk top
  const crownGeomB = new THREE.ConeGeometry(0.8, 1.8, 8)
  crownGeomB.translate(0, 0.9 + 1.4, 0)

  const trunks = new THREE.InstancedMesh(trunkGeom, getMat('trunk'), count)
  const crownsA = new THREE.InstancedMesh(crownGeomA, getMat('foliageA'), count)
  const crownsB = new THREE.InstancedMesh(crownGeomB, getMat('foliageB'), count)
  trunks.userData.matKey = 'trunk'
  crownsA.userData.matKey = 'foliageA'
  crownsB.userData.matKey = 'foliageB'
  trunks.castShadow = true; trunks.receiveShadow = true
  crownsA.castShadow = true; crownsA.receiveShadow = true
  crownsB.castShadow = true; crownsB.receiveShadow = true
  crownsA.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3)
  crownsB.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3)

  const m = new THREE.Matrix4()
  const c = new THREE.Color()
  let placed = 0
  let attempts = 0
  while (placed < count && attempts < count * 6) {
    attempts++
    const p = randomSurfacePoint(rng, KEEP_OUT_RADIUS, VEG_MAX_RADIUS)
    if (!p) continue
    // 1.5 m padding — keeps the crown clear of the kerb.
    if (occludedByOsm(p.pos.x, p.pos.z, 1.5, osmExcl)) continue
    const q = uprightQuat(p.normal)
    const s = 0.7 + rng() * 0.7
    const variant = rng() < 0.5
    m.compose(p.pos, q, new THREE.Vector3(s, s, s))
    trunks.setMatrixAt(placed, m)
    // Slightly varied green per tree.
    c.setHSL(0.28 + (rng() - 0.5) * 0.04, 0.45 + rng() * 0.20, 0.27 + rng() * 0.10)
    if (variant) {
      crownsA.setMatrixAt(placed, m)
      crownsB.setMatrixAt(placed, new THREE.Matrix4()) // hidden
      crownsA.setColorAt(placed, c)
    } else {
      crownsB.setMatrixAt(placed, m)
      crownsA.setMatrixAt(placed, new THREE.Matrix4()) // hidden
      crownsB.setColorAt(placed, c)
    }
    placed++
  }
  trunks.count = crownsA.count = crownsB.count = placed
  trunks.instanceMatrix.needsUpdate = true
  crownsA.instanceMatrix.needsUpdate = true
  crownsB.instanceMatrix.needsUpdate = true
  if (crownsA.instanceColor) crownsA.instanceColor.needsUpdate = true
  if (crownsB.instanceColor) crownsB.instanceColor.needsUpdate = true
  parent.add(trunks, crownsA, crownsB)
}

// Lake: an irregular water body composed of overlapping flat circles — the
// edges blend visually because they share the same translucent material.
function buildLakeBlob(
  parent: THREE.Group,
  patches: Array<{ x: number; z: number; r: number }>
): void {
  for (const p of patches) {
    const y = surfaceY(p.x, p.z)
    if (Number.isNaN(y)) continue
    const lake = new THREE.Mesh(new THREE.CircleGeometry(p.r, 48), getMat('water'))
    lake.userData.matKey = 'water'
    const normal = surfaceNormal(p.x, p.z, y)
    lake.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal)
    lake.position.set(p.x, y, p.z).addScaledVector(normal, 0.05)
    lake.receiveShadow = true
    lake.userData.outlineParameters = { visible: false }
    parent.add(lake)
  }
}

// River: a flat ribbon following a Catmull-Rom curve through (x, z) waypoints,
// with vertices snapped to the planet surface so the river drapes over the
// terrain. Uses the same translucent water material as the lake.
function buildRiver(
  parent: THREE.Group,
  waypoints: Array<[number, number]>,
  width: number,
  samples = 96
): void {
  if (waypoints.length < 2) return
  const points = waypoints.map(([x, z]) => new THREE.Vector3(x, 0, z))
  const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.5)

  const positions: number[] = []
  const indices: number[] = []
  for (let i = 0; i <= samples; i++) {
    const t = i / samples
    const p = curve.getPoint(t)
    const tangent = curve.getTangent(t)
    tangent.y = 0
    if (tangent.lengthSq() < 1e-6) tangent.set(1, 0, 0)
    tangent.normalize()
    // Perpendicular in XZ plane.
    const perpX = -tangent.z
    const perpZ = tangent.x
    const lx = p.x + perpX * width * 0.5
    const lz = p.z + perpZ * width * 0.5
    const rx = p.x - perpX * width * 0.5
    const rz = p.z - perpZ * width * 0.5
    const ly = (surfaceY(lx, lz) || 0) + 0.05
    const ry = (surfaceY(rx, rz) || 0) + 0.05
    positions.push(lx, ly, lz, rx, ry, rz)
  }
  for (let i = 0; i < samples; i++) {
    const a = i * 2
    const b = a + 1
    const cIdx = a + 2
    const dIdx = a + 3
    indices.push(a, cIdx, b, b, cIdx, dIdx)
  }
  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geom.setIndex(indices)
  geom.computeVertexNormals()
  const mesh = new THREE.Mesh(geom, getMat('water'))
  mesh.userData.matKey = 'water'
  mesh.receiveShadow = true
  mesh.userData.outlineParameters = { visible: false }
  parent.add(mesh)
}

// Flowers: thin vertical stem + small bloom sphere with a per-instance colour.
function buildFlowers(parent: THREE.Group, rng: () => number, count: number, osmExcl: OsmOcclusion | null): void {
  const stemGeom = new THREE.CylinderGeometry(0.015, 0.02, 0.35, 4)
  stemGeom.translate(0, 0.175, 0)
  const bloomGeom = new THREE.SphereGeometry(0.08, 8, 6)
  bloomGeom.translate(0, 0.38, 0)

  const stems = new THREE.InstancedMesh(stemGeom, getMat('stem'), count)
  const blooms = new THREE.InstancedMesh(bloomGeom, getMat('flower'), count)
  stems.userData.matKey = 'stem'
  blooms.userData.matKey = 'flower'
  stems.receiveShadow = true
  blooms.receiveShadow = true
  blooms.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3)

  const palette = [
    new THREE.Color(0xff6a1a), // accent orange
    new THREE.Color(0xffd166), // yellow
    new THREE.Color(0xffffff), // white
    new THREE.Color(0xe85d75), // pink
    new THREE.Color(0xc678dd)  // purple
  ]

  const m = new THREE.Matrix4()
  let placed = 0
  let attempts = 0
  const c = new THREE.Color()
  while (placed < count && attempts < count * 6) {
    attempts++
    const p = randomSurfacePoint(rng, KEEP_OUT_RADIUS, VEG_MAX_RADIUS)
    if (!p) continue
    // Tighter padding for flowers — they're small enough to live close to
    // the road shoulder.
    if (occludedByOsm(p.pos.x, p.pos.z, 0.3, osmExcl)) continue
    const q = uprightQuat(p.normal)
    const s = 0.85 + rng() * 0.4
    m.compose(p.pos, q, new THREE.Vector3(s, s, s))
    stems.setMatrixAt(placed, m)
    blooms.setMatrixAt(placed, m)
    c.copy(palette[Math.floor(rng() * palette.length)])
    blooms.setColorAt(placed, c)
    placed++
  }
  stems.count = blooms.count = placed
  stems.instanceMatrix.needsUpdate = true
  blooms.instanceMatrix.needsUpdate = true
  if (blooms.instanceColor) blooms.instanceColor.needsUpdate = true
  // Skip cel outlines on tiny stems & blooms — at this scale they'd be all outline.
  stems.userData.outlineParameters = { visible: false }
  blooms.userData.outlineParameters = { visible: false }
  parent.add(stems, blooms)
}

type Disc = { x: number; z: number; r: number }
type ForestRegion = Disc[]

// Forests: each region is a union of overlapping circles forming an irregular
// blob. Trees are rejection-sampled inside the blob's bbox; density scales
// with total area. Far enough from origin to leave a clear ~500 m building
// zone around the camera.
function buildForests(
  parent: THREE.Group,
  rng: () => number,
  regions: ForestRegion[],
  buildings: Array<{ x: number; z: number }>,
  osmExcl: OsmOcclusion | null
): void {
  const TREE_DENSITY = 1 / 80          // 1 tree per 80 m² of (overlap-counted) blob area
  const FOREST_BUILDING_KEEPOUT = 50   // per-tree keep-out around any user building

  function regionArea(r: ForestRegion): number {
    return r.reduce((s, c) => s + Math.PI * c.r * c.r, 0)
  }
  function regionBBox(r: ForestRegion): { x0: number; x1: number; z0: number; z1: number } {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
    for (const c of r) {
      if (c.x - c.r < x0) x0 = c.x - c.r
      if (c.x + c.r > x1) x1 = c.x + c.r
      if (c.z - c.r < z0) z0 = c.z - c.r
      if (c.z + c.r > z1) z1 = c.z + c.r
    }
    return { x0, x1, z0, z1 }
  }
  function inRegion(x: number, z: number, r: ForestRegion): boolean {
    for (const c of r) {
      const dx = x - c.x
      const dz = z - c.z
      if (dx * dx + dz * dz <= c.r * c.r) return true
    }
    return false
  }
  function nearBuilding(x: number, z: number): boolean {
    for (const b of buildings) {
      const dx = x - b.x
      const dz = z - b.z
      if (dx * dx + dz * dz < FOREST_BUILDING_KEEPOUT * FOREST_BUILDING_KEEPOUT) return true
    }
    return false
  }

  const plans = regions.map(region => ({
    region,
    bbox: regionBBox(region),
    target: Math.max(40, Math.floor(regionArea(region) * TREE_DENSITY))
  }))
  const totalCapacity = plans.reduce((s, p) => s + p.target, 0)
  if (!totalCapacity) return

  // Bigger than foreground trees, white base for per-instance HSL jitter.
  const trunkGeom = new THREE.CylinderGeometry(0.22, 0.28, 1.8, 6)
  trunkGeom.translate(0, 0.9, 0)
  const crownGeom = new THREE.ConeGeometry(1.1, 3.0, 8)
  crownGeom.translate(0, 0.9 + 1.8, 0)

  const trunks = new THREE.InstancedMesh(trunkGeom, getMat('trunk'), totalCapacity)
  const crowns = new THREE.InstancedMesh(crownGeom, getMat('foliageForest'), totalCapacity)
  trunks.userData.matKey = 'trunk'
  crowns.userData.matKey = 'foliageForest'
  // Outside the directional-light shadow frustum (±30 m); skip casting.
  trunks.castShadow = false; trunks.receiveShadow = true
  crowns.castShadow = false; crowns.receiveShadow = true
  crowns.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(totalCapacity * 3), 3)

  const m = new THREE.Matrix4()
  const c = new THREE.Color()
  let placed = 0
  for (const plan of plans) {
    let placedHere = 0
    let tried = 0
    const maxTries = plan.target * 4
    while (placedHere < plan.target && tried < maxTries) {
      tried++
      const x = plan.bbox.x0 + rng() * (plan.bbox.x1 - plan.bbox.x0)
      const z = plan.bbox.z0 + rng() * (plan.bbox.z1 - plan.bbox.z0)
      if (!inRegion(x, z, plan.region)) continue
      if (nearBuilding(x, z)) continue
      // Forest trees are larger — give them a wider berth from kerbs.
      if (occludedByOsm(x, z, 2.5, osmExcl)) continue
      const y = surfaceY(x, z)
      if (Number.isNaN(y)) continue
      const q = uprightQuat(surfaceNormal(x, z, y))
      const s = 0.85 + rng() * 0.55
      m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(s, s, s))
      trunks.setMatrixAt(placed, m)
      crowns.setMatrixAt(placed, m)
      c.setHSL(0.30 + (rng() - 0.5) * 0.05, 0.45 + rng() * 0.20, 0.18 + rng() * 0.10)
      crowns.setColorAt(placed, c)
      placed++
      placedHere++
    }
  }
  trunks.count = crowns.count = placed
  trunks.instanceMatrix.needsUpdate = true
  crowns.instanceMatrix.needsUpdate = true
  if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true
  parent.add(trunks, crowns)
}

// Grass tufts: thin upright cones, denser than flowers; mild scale variation.
function buildGrass(parent: THREE.Group, rng: () => number, count: number, osmExcl: OsmOcclusion | null): void {
  const tuftGeom = new THREE.ConeGeometry(0.08, 0.3, 4)
  tuftGeom.translate(0, 0.15, 0)
  const tufts = new THREE.InstancedMesh(tuftGeom, getMat('grass'), count)
  tufts.userData.matKey = 'grass'
  tufts.receiveShadow = true

  const m = new THREE.Matrix4()
  let placed = 0
  let attempts = 0
  while (placed < count && attempts < count * 6) {
    attempts++
    const p = randomSurfacePoint(rng, KEEP_OUT_RADIUS, VEG_MAX_RADIUS)
    if (!p) continue
    // Grass can sit flush against the kerb — no padding past the road
    // half-width itself.
    if (occludedByOsm(p.pos.x, p.pos.z, 0, osmExcl)) continue
    const q = uprightQuat(p.normal)
    const s = 0.7 + rng() * 0.9
    m.compose(p.pos, q, new THREE.Vector3(s, s, s))
    tufts.setMatrixAt(placed, m)
    placed++
  }
  tufts.count = placed
  tufts.instanceMatrix.needsUpdate = true
  tufts.userData.outlineParameters = { visible: false }
  parent.add(tufts)
}

// Hand-placed landscape features (sketch-driven, not surveyed) — all distances
// in metres. Layout sits comfortably outside the BUILDING_ZONE_RADIUS of 250 m.
const FOREST_REGIONS: ForestRegion[] = [
  // North blob
  [
    { x: -40, z: 320, r: 80 },
    { x: 110, z: 380, r: 100 },
    { x: -60, z: 470, r: 110 }
  ],
  // South-east big mass wrapping around the bottom
  [
    { x: 320, z: -300, r: 160 },
    { x: 510, z: -180, r: 180 },
    { x: 480, z: -510, r: 200 },
    { x: 230, z: -560, r: 150 },
    { x:  60, z: -460, r: 130 }
  ],
  // East piece
  [
    { x: 720, z: 100, r: 130 },
    { x: 820, z: -30, r: 110 }
  ],
  // North-east cluster (near the lake)
  [
    { x: 580, z: 470, r: 150 },
    { x: 470, z: 540, r: 110 }
  ],
  // Far-east outliers
  [
    { x: 980, z: 220, r: 80 },
    { x: 950, z: 360, r: 70 }
  ]
]

// North-east irregular lake (overlapping translucent discs).
const LAKE_PATCHES: Disc[] = [
  { x: 740, z: 660, r: 75 },
  { x: 820, z: 720, r: 70 },
  { x: 680, z: 750, r: 60 },
  { x: 870, z: 640, r: 50 }
]

// Two rivers winding down the west side.
const RIVERS: Array<{ waypoints: Array<[number, number]>; width: number }> = [
  {
    width: 25,
    waypoints: [[-900, 850], [-720, 480], [-650, 80], [-700, -340], [-670, -780], [-620, -1000]]
  },
  {
    width: 22,
    waypoints: [[-780, 880], [-580, 500], [-520,  60], [-560, -360], [-520, -780], [-470, -1000]]
  }
]

export function buildLandscape(
  buildings: Array<{ x: number; z: number }> = [],
  osmExcl: OsmOcclusion | null = null
): THREE.Group {
  const group = new THREE.Group()
  const rng = mulberry32(0xC0FFEE)

  // The planet itself.
  const planet = new THREE.Mesh(
    new THREE.SphereGeometry(PLANET_RADIUS, PLANET_WIDTH_SEG, PLANET_HEIGHT_SEG),
    getMat('planet')
  )
  planet.userData.matKey = 'planet'
  planet.position.copy(PLANET_CENTER)
  planet.receiveShadow = true
  planet.castShadow = false
  // Outline on a 1.6 km sphere: invisible at the rim, costly to draw.
  planet.userData.outlineParameters = { visible: false }
  group.add(planet)

  // Water features first (so trees/grass can over-draw the edges if needed).
  for (const river of RIVERS) buildRiver(group, river.waypoints, river.width)
  buildLakeBlob(group, LAKE_PATCHES)

  // Foreground vegetation (within ~240 m of buildings).
  buildTrees(group, rng, 45, osmExcl)
  buildFlowers(group, rng, 180, osmExcl)
  buildGrass(group, rng, 320, osmExcl)

  // Forest blobs surrounding the building zone.
  buildForests(group, rng, FOREST_REGIONS, buildings, osmExcl)
  // Suppress unused-import-style warning if BUILDING_ZONE_RADIUS isn't read elsewhere.
  void BUILDING_ZONE_RADIUS

  return group
}

// Y of the planet surface at horizontal (x, z), clamped to 0 outside the cap.
export function planetSurfaceY(x: number, z: number): number {
  const y = surfaceY(x, z)
  return Number.isFinite(y) ? y : 0
}

// How far down a building should be sunk so all 4 base corners sit at-or-below
// the curving planet surface (no floating buildings). Returns ≤ 0.
//
// Approach: project each base corner to world XZ (accounting for the building's
// yaw and (x, z) offset), look up the planet surface Y at each, and drop the
// whole group by the *highest* of those surface heights. The shallowest corner
// then touches the surface; the others sink below — the building "intersects"
// the planet on all four sides.
export function computeGroundDrop(b: Building): number {
  const w = b.width, d = b.depth
  const yaw = (b.rotationY * Math.PI) / 180
  const c = Math.cos(yaw), s = Math.sin(yaw)
  const corners: Array<[number, number]> = [
    [-w / 2, -d / 2],
    [ w / 2, -d / 2],
    [ w / 2,  d / 2],
    [-w / 2,  d / 2]
  ]
  let highest = -Infinity
  for (const [lx, lz] of corners) {
    // Same convention as shading.ts → toWorld(): rotate around +Y then translate.
    const wx = b.x + lx * c + lz * s
    const wz = b.z + (-lx * s + lz * c)
    const ys = surfaceY(wx, wz)
    if (Number.isFinite(ys) && ys > highest) highest = ys
  }
  return Number.isFinite(highest) ? highest : 0
}

export function disposeLandscape(group: THREE.Group): void {
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
      obj.geometry.dispose()
      // Materials are shared module-level — do not dispose.
    }
  })
}
