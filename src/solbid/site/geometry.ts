// Site geometry for rooftop / shed / ground layouts. All maths is in a local metric plane (x = east, y = north, metres)
// around an origin; positions are stored as lat/lng. Pure functions, unit-tested in tests/site-geometry.test.ts.

export interface LatLng { lat: number; lng: number }
export interface XY { x: number; y: number }
export type Poly = XY[]

const M_PER_DEG_LAT = 110_574
const mPerDegLng = (lat: number) => 111_320 * Math.cos((lat * Math.PI) / 180)

/** Equirectangular projection around an origin — accurate to well under 0.1% over a few hundred metres. */
export function projector(origin: LatLng) {
  const kx = mPerDegLng(origin.lat)
  return {
    toXY: (p: LatLng): XY => ({ x: (p.lng - origin.lng) * kx, y: (p.lat - origin.lat) * M_PER_DEG_LAT }),
    toLatLng: (p: XY): LatLng => ({ lat: origin.lat + p.y / M_PER_DEG_LAT, lng: origin.lng + p.x / kx }),
  }
}

export const centroidLL = (pts: LatLng[]): LatLng => ({ lat: pts.reduce((a, p) => a + p.lat, 0) / pts.length, lng: pts.reduce((a, p) => a + p.lng, 0) / pts.length })
export const signedArea = (p: Poly) => p.reduce((a, q, i) => { const r = p[(i + 1) % p.length]; return a + q.x * r.y - r.x * q.y }, 0) / 2
export const area = (p: Poly) => Math.abs(signedArea(p))
export const ccw = (p: Poly): Poly => (signedArea(p) < 0 ? [...p].reverse() : p)

export function pointInPolygon(pt: XY, poly: Poly): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j]
    if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

function segmentsCross(a: XY, b: XY, c: XY, d: XY): boolean {
  const o = (p: XY, q: XY, r: XY) => Math.sign((q.y - p.y) * (r.x - q.x) - (q.x - p.x) * (r.y - q.y))
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b)
}
/** True when two simple polygons overlap (edge crossing or one contains the other). */
export function polygonsOverlap(p: Poly, q: Poly): boolean {
  for (let i = 0; i < p.length; i++) for (let j = 0; j < q.length; j++) if (segmentsCross(p[i], p[(i + 1) % p.length], q[j], q[(j + 1) % q.length])) return true
  return pointInPolygon(p[0], q) || pointInPolygon(q[0], p)
}
/** Rectangle fully inside polygon: all corners inside and no edge crossings (handles concave roofs). */
export function rectInside(rect: Poly, poly: Poly): boolean {
  if (!rect.every((c) => pointInPolygon(c, poly))) return false
  for (let i = 0; i < rect.length; i++) for (let j = 0; j < poly.length; j++) if (segmentsCross(rect[i], rect[(i + 1) % rect.length], poly[j], poly[(j + 1) % poly.length])) return false
  return true
}

/**
 * Inward offset (setback) of a simple polygon by d metres. Each edge moves inward along its normal; new vertices are
 * the intersections of adjacent offset edges. Returns [] when the setback consumes the polygon. Very sharp concave
 * corners can self-intersect — the UI shows the result so the user can adjust the boundary.
 */
export function insetPolygon(poly: Poly, d: number): Poly {
  if (d <= 0) return poly.map((p) => ({ ...p }))
  const p = ccw(poly)
  const n = p.length
  const lines = p.map((a, i) => {
    const b = p[(i + 1) % n]
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
    const nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len // inward normal for CCW polygons
    return { a: { x: a.x + nx * d, y: a.y + ny * d }, b: { x: b.x + nx * d, y: b.y + ny * d } }
  })
  const out: Poly = []
  for (let i = 0; i < n; i++) {
    const l1 = lines[(i - 1 + n) % n], l2 = lines[i]
    const d1 = { x: l1.b.x - l1.a.x, y: l1.b.y - l1.a.y }, d2 = { x: l2.b.x - l2.a.x, y: l2.b.y - l2.a.y }
    const den = d1.x * d2.y - d1.y * d2.x
    if (Math.abs(den) < 1e-9) { out.push(l2.a); continue }
    const t = ((l2.a.x - l1.a.x) * d2.y - (l2.a.y - l1.a.y) * d2.x) / den
    out.push({ x: l1.a.x + d1.x * t, y: l1.a.y + d1.y * t })
  }
  // Collapsed or flipped → the setback is larger than the roof.
  if (signedArea(out) <= 0 || area(out) > area(p)) return []
  return out
}

const rot = (p: XY, a: number): XY => ({ x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) })

/** Minimum-area bounding rectangle (rotating calipers over edge directions). angle = direction of the long side, radians from +x (east), CCW. */
export function minBoundingRect(poly: Poly) {
  let best = { area: Infinity, angle: 0, width: 0, depth: 0, center: { x: 0, y: 0 } }
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length]
    const ang = Math.atan2(b.y - a.y, b.x - a.x)
    const r = poly.map((p) => rot(p, -ang))
    const xs = r.map((p) => p.x), ys = r.map((p) => p.y)
    const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys)
    if (w * h < best.area) {
      const c = rot({ x: (Math.max(...xs) + Math.min(...xs)) / 2, y: (Math.max(...ys) + Math.min(...ys)) / 2 }, ang)
      best = w >= h ? { area: w * h, angle: ang, width: w, depth: h, center: c } : { area: w * h, angle: ang + Math.PI / 2, width: h, depth: w, center: c }
    }
  }
  return best
}

/** Compass bearing (degrees clockwise from north, 0–180) of a direction given as radians from +x (east), CCW. */
export const bearingOf = (angle: number) => { const b = (90 - (angle * 180) / Math.PI) % 180; return b < 0 ? b + 180 : b }

/**
 * Clear gap between tilted rows so the front row does not shade the next one at the worst hour considered:
 * winter solstice, 3 hours either side of solar noon (09:00–15:00 solar time) — a common design criterion.
 * slopeLen = module (or table) length up the tilt. Returns metres of clear ground between rows.
 */
export function interRowGap(latDeg: number, tiltDeg: number, slopeLen: number, hoursFromNoon = 3): number {
  if (tiltDeg <= 0) return 0
  const phi = (latDeg * Math.PI) / 180
  const delta = ((latDeg >= 0 ? -23.44 : 23.44) * Math.PI) / 180 // winter solstice for the hemisphere
  const omega = (hoursFromNoon * 15 * Math.PI) / 180
  const sinAlt = Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.cos(omega)
  const alt = Math.asin(Math.max(0.05, sinAlt))
  // Sun azimuth measured from the equator-facing direction.
  const cosAz = (Math.sin(alt) * Math.sin(phi) - Math.sin(delta)) / (Math.cos(alt) * Math.cos(phi))
  const az = Math.acos(Math.max(-1, Math.min(1, Math.abs(cosAz))))
  const h = slopeLen * Math.sin((tiltDeg * Math.PI) / 180)
  return Math.round(((h / Math.tan(alt)) * Math.cos(az)) * 100) / 100
}

export interface PlacementInput {
  usable: Poly                 // area available after setbacks
  obstacles: Poly[]            // keep-out areas (tanks, stair rooms, skylights)
  moduleLength: number         // m (long side)
  moduleWidth: number          // m (short side)
  portrait: boolean            // long side up the tilt
  tiltDeg: number              // module tilt from horizontal (flush mount: roof pitch)
  rowAngle: number             // direction rows run along, radians from +x (east), CCW
  rowGap: number               // clear gap between rows, m
  colGap: number               // gap between modules in a row, m
}
/** Fills the usable area with module footprints on a grid aligned to rowAngle. Returns rectangles in the same XY plane. */
export function placeModules(i: PlacementInput): Poly[] {
  if (i.usable.length < 3) return []
  const along = i.portrait ? i.moduleWidth : i.moduleLength
  const upTilt = i.portrait ? i.moduleLength : i.moduleWidth
  const depth = upTilt * Math.cos((i.tiltDeg * Math.PI) / 180) // footprint depth on plan
  const r = i.usable.map((p) => rot(p, -i.rowAngle))
  const xs = r.map((p) => p.x), ys = r.map((p) => p.y)
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const obs = i.obstacles.map((o) => o.map((p) => rot(p, -i.rowAngle)))
  const out: Poly[] = []
  const pitchY = depth + i.rowGap, pitchX = along + i.colGap
  // Containment is checked on a footprint shrunk by 5 mm so modules that exactly fit up to the edge are kept.
  const e = 0.005
  for (let y = y0; y + depth <= y1 + 1e-6; y += pitchY) {
    for (let x = x0; x + along <= x1 + 1e-6; x += pitchX) {
      const rect = [{ x, y }, { x: x + along, y }, { x: x + along, y: y + depth }, { x, y: y + depth }]
      const probe = [{ x: x + e, y: y + e }, { x: x + along - e, y: y + e }, { x: x + along - e, y: y + depth - e }, { x: x + e, y: y + depth - e }]
      if (!rectInside(probe, r)) continue
      if (obs.some((o) => polygonsOverlap(probe, o))) continue
      out.push(rect.map((p) => rot(p, i.rowAngle)))
    }
  }
  return out
}
