// Roof outline from the Google Solar API building mask (dataLayers → maskUrl), and roof height from the digital
// surface model (dsmUrl). Pure raster processing, unit-tested with synthetic GeoTIFFs.
import { fromArrayBuffer } from 'geotiff'
import type { LatLng } from './geometry'
import { fromUtm, toUtm, zoneFromEpsg } from './utm'

export interface Raster { width: number; height: number; data: ArrayLike<number>; x0: number; y0: number; rx: number; ry: number; epsg: number }

export async function readRaster(buf: ArrayBuffer): Promise<Raster> {
  const tiff = await fromArrayBuffer(buf)
  const img = await tiff.getImage()
  const [x0, y0] = img.getOrigin(), [rx, ry] = img.getResolution()
  const keys = img.getGeoKeys() ?? {}
  const epsg = Number(keys.ProjectedCSTypeGeoKey ?? keys.GeographicTypeGeoKey ?? 0)
  const [band] = (await img.readRasters({ samples: [0] })) as unknown as ArrayLike<number>[]
  return { width: img.getWidth(), height: img.getHeight(), data: band, x0, y0, rx, ry, epsg }
}

function toLatLng(r: Raster) {
  const z = zoneFromEpsg(r.epsg)
  return (px: number, py: number): LatLng => {
    const X = r.x0 + px * r.rx, Y = r.y0 + py * r.ry
    if (z) return fromUtm(X, Y, z.zone, z.south)
    if (r.epsg === 4326) return { lat: Y, lng: X }
    throw new Error(`Unsupported GeoTIFF projection EPSG:${r.epsg}`)
  }
}
function toPixel(r: Raster, p: LatLng) {
  const z = zoneFromEpsg(r.epsg)
  const { x, y } = z ? toUtm(p.lat, p.lng, z.zone) : { x: p.lng, y: p.lat }
  return { px: Math.floor((x - r.x0) / r.rx), py: Math.floor((y - r.y0) / r.ry) }
}

/** Pixel size in metres (UTM rasters are metric; geographic rasters are converted at the raster's latitude). */
export function pixelMetres(r: Raster) {
  if (r.epsg !== 4326) return { mx: Math.abs(r.rx), my: Math.abs(r.ry) }
  const lat = r.y0 + (r.height / 2) * r.ry
  return { mx: Math.abs(r.rx) * 111_320 * Math.cos((lat * Math.PI) / 180), my: Math.abs(r.ry) * 110_574 }
}

/** The 4-connected building component under (or nearest to, within 10 m) the point. */
export function component(mask: Raster, at: LatLng): Uint8Array | null {
  const { width: w, height: h, data } = mask
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && data[y * w + x] > 0
  let { px, py } = toPixel(mask, at)
  if (!on(px, py)) {
    const maxR = Math.min(200, Math.ceil(10 / (pixelMetres(mask).mx || 0.5)))
    let best: [number, number] | null = null, bd = Infinity
    for (let y = py - maxR; y <= py + maxR; y++) for (let x = px - maxR; x <= px + maxR; x++) if (on(x, y)) { const d = (x - px) ** 2 + (y - py) ** 2; if (d < bd) { bd = d; best = [x, y] } }
    if (!best) return null
    ;[px, py] = best
  }
  const out = new Uint8Array(w * h), stack = [py * w + px]
  out[py * w + px] = 1
  while (stack.length) {
    const i = stack.pop()!, x = i % w, y = (i - x) / w
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) if (on(nx, ny) && !out[ny * w + nx]) { out[ny * w + nx] = 1; stack.push(ny * w + nx) }
  }
  return out
}

/** Outer boundary of a binary component as pixel-corner coordinates (longest closed loop of boundary edges). */
export function traceOutline(comp: Uint8Array, w: number, h: number): [number, number][] {
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && comp[y * w + x] === 1
  const next = new Map<string, [number, number][]>()
  const add = (a: [number, number], b: [number, number]) => { const k = `${a[0]},${a[1]}`; (next.get(k) ?? next.set(k, []).get(k)!).push(b) }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!inside(x, y)) continue
    if (!inside(x, y - 1)) add([x, y], [x + 1, y])
    if (!inside(x + 1, y)) add([x + 1, y], [x + 1, y + 1])
    if (!inside(x, y + 1)) add([x + 1, y + 1], [x, y + 1])
    if (!inside(x - 1, y)) add([x, y + 1], [x, y])
  }
  let best: [number, number][] = []
  while (next.size) {
    const startKey = next.keys().next().value!
    const loop: [number, number][] = []
    let k = startKey
    while (next.has(k)) {
      const outs = next.get(k)!, p = outs.pop()!
      if (!outs.length) next.delete(k)
      loop.push(k.split(',').map(Number) as [number, number])
      k = `${p[0]},${p[1]}`
      if (k === startKey) break
    }
    if (loop.length > best.length) best = loop
  }
  return best
}

/** Douglas–Peucker simplification of a closed ring (tolerance in the ring's units). */
export function simplify(ring: [number, number][], tol: number): [number, number][] {
  if (ring.length < 4) return ring
  const d = (p: number[], a: number[], b: number[]) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1; return Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / L }
  const rec = (pts: [number, number][]): [number, number][] => {
    let idx = 0, max = 0
    for (let i = 1; i < pts.length - 1; i++) { const v = d(pts[i], pts[0], pts[pts.length - 1]); if (v > max) { max = v; idx = i } }
    if (max <= tol) return [pts[0], pts[pts.length - 1]]
    return [...rec(pts.slice(0, idx + 1)).slice(0, -1), ...rec(pts.slice(idx))]
  }
  // Split the ring at its farthest point from the start so both halves are open polylines.
  let far = 0, fd = 0
  ring.forEach((p, i) => { const v = Math.hypot(p[0] - ring[0][0], p[1] - ring[0][1]); if (v > fd) { fd = v; far = i } })
  const a = rec(ring.slice(0, far + 1)), b = rec([...ring.slice(far), ring[0]])
  return [...a.slice(0, -1), ...b.slice(0, -1)]
}

export interface MaskRoof { outline: LatLng[]; pixels: number; areaM2: number; heightM?: number }

/** Roof outline (and height above surrounding ground, when a DSM is given) for the building at `at`. */
export function roofFromMask(mask: Raster, at: LatLng, dsm?: Raster): MaskRoof | null {
  const comp = component(mask, at)
  if (!comp) return null
  const pixels = comp.reduce((a, v) => a + v, 0)
  const ring = simplify(traceOutline(comp, mask.width, mask.height), 1.2)
  if (ring.length < 3) return null
  const conv = toLatLng(mask)
  const outline = ring.map(([x, y]) => conv(x, y))
  let heightM: number | undefined
  if (dsm && dsm.width === mask.width && dsm.height === mask.height) {
    const roof: number[] = [], ground: number[] = []
    const w = mask.width, h = mask.height, R = 6
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, v = dsm.data[i]
      if (!isFinite(v) || v < -1000) continue
      if (comp[i]) { roof.push(v); continue }
      if (mask.data[i] > 0) continue // another building
      // ground ring: within R pixels of the component
      let near = false
      for (let dy = -R; dy <= R && !near; dy += 2) for (let dx = -R; dx <= R; dx += 2) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < w && yy < h && comp[yy * w + xx]) { near = true; break } }
      if (near) ground.push(v)
    }
    const med = (a: number[]) => { const s = [...a].sort((p, q) => p - q); return s[Math.floor(s.length / 2)] }
    if (roof.length > 10 && ground.length > 10) heightM = Math.round((med(roof) - med(ground)) * 10) / 10
  }
  return { outline, pixels, areaM2: Math.round(pixels * pixelMetres(mask).mx * pixelMetres(mask).my * 10) / 10, heightM: heightM && heightM > 0 ? heightM : undefined }
}
