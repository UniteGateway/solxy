// Roof outline from OpenStreetMap building footprints (via the /api/overpass proxy). Free and key-less; coverage is
// whatever volunteers have mapped — when no building is found the user draws the roof instead (never guessed).
import { area, pointInPolygon, projector, type LatLng } from './geometry'

export interface Footprint { outline: LatLng[]; areaM2: number; osmId: number; tags: Record<string, string>; containsPoint: boolean; distanceM: number }

export function footprintQuery(p: LatLng, radiusM = 60) {
  return `[out:json][timeout:25];(way["building"](around:${radiusM},${p.lat},${p.lng}););out geom;`
}

/** Picks the building containing the point, else the nearest one within the search radius. */
export function pickFootprint(overpassJson: unknown, at: LatLng): Footprint | null {
  const els = ((overpassJson as { elements?: unknown[] })?.elements ?? []) as { type: string; id: number; geometry?: { lat: number; lon: number }[]; tags?: Record<string, string> }[]
  const proj = projector(at)
  const cands = els.filter((e) => e.type === 'way' && (e.geometry?.length ?? 0) >= 4).map((e) => {
    let outline = e.geometry!.map((g) => ({ lat: g.lat, lng: g.lon }))
    const f = outline[0], l = outline[outline.length - 1]
    if (f.lat === l.lat && f.lng === l.lng) outline = outline.slice(0, -1) // closed ways repeat the first node
    const xy = outline.map(proj.toXY)
    const cx = xy.reduce((a, p) => a + p.x, 0) / xy.length, cy = xy.reduce((a, p) => a + p.y, 0) / xy.length
    return { outline, areaM2: Math.round(area(xy) * 10) / 10, osmId: e.id, tags: e.tags ?? {}, containsPoint: pointInPolygon({ x: 0, y: 0 }, xy), distanceM: Math.round(Math.hypot(cx, cy) * 10) / 10 }
  })
  if (!cands.length) return null
  return cands.find((c) => c.containsPoint) ?? cands.sort((a, b) => a.distanceM - b.distanceM)[0]
}

export async function detectFromOsm(at: LatLng, fetchImpl: typeof fetch = fetch): Promise<Footprint | null> {
  const res = await fetchImpl(`/api/overpass?data=${encodeURIComponent(footprintQuery(at))}`)
  if (!res.ok) throw new Error(`OpenStreetMap lookup failed (HTTP ${res.status})`)
  return pickFootprint(await res.json(), at)
}
