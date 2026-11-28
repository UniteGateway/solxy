// Google Solar API — buildingInsights:findClosest. Called server-side only; the key never reaches the browser.
// Docs: https://developers.google.com/maps/documentation/solar/building-insights
import type { ProxyResult } from './proxies'

export interface SolarSegment { pitchDeg: number; azimuthDeg: number; areaM2: number; groundAreaM2: number; heightM?: number; center?: { lat: number; lng: number }; box?: { sw: { lat: number; lng: number }; ne: { lat: number; lng: number } } }
export interface SolarBuilding {
  source: 'google_solar'
  quality: string
  imageryDate?: string
  center: { lat: number; lng: number }
  box?: { sw: { lat: number; lng: number }; ne: { lat: number; lng: number } }
  roofAreaM2?: number
  segments: SolarSegment[]
  maxPanels?: number
  panelCapacityW?: number
  panelSizeM?: { length: number; width: number }
  maxSunshineHoursPerYear?: number
}

const ll = (p?: { latitude?: number; longitude?: number }) => (p && typeof p.latitude === 'number' && typeof p.longitude === 'number' ? { lat: p.latitude, lng: p.longitude } : undefined)
const box = (b?: { sw?: { latitude?: number; longitude?: number }; ne?: { latitude?: number; longitude?: number } }) => { const sw = ll(b?.sw), ne = ll(b?.ne); return sw && ne ? { sw, ne } : undefined }

/** Maps the Solar API response to what the designer needs. Azimuth stays as Google reports it: degrees clockwise from north. */
export function mapBuildingInsights(j: any): SolarBuilding {
  const sp = j?.solarPotential ?? {}
  const d = j?.imageryDate
  return {
    source: 'google_solar',
    quality: j?.imageryQuality ?? 'UNKNOWN',
    imageryDate: d?.year ? `${d.year}-${String(d.month ?? 1).padStart(2, '0')}-${String(d.day ?? 1).padStart(2, '0')}` : undefined,
    center: ll(j?.center) ?? { lat: 0, lng: 0 },
    box: box(j?.boundingBox),
    roofAreaM2: sp.wholeRoofStats?.areaMeters2,
    segments: (sp.roofSegmentStats ?? []).map((s: any) => ({ pitchDeg: s.pitchDegrees ?? 0, azimuthDeg: s.azimuthDegrees ?? 0, areaM2: s.stats?.areaMeters2 ?? 0, groundAreaM2: s.stats?.groundAreaMeters2 ?? 0, heightM: s.planeHeightAtCenterMeters, center: ll(s.center), box: box(s.boundingBox) })),
    maxPanels: sp.maxArrayPanelsCount,
    panelCapacityW: sp.panelCapacityWatts,
    panelSizeM: sp.panelHeightMeters && sp.panelWidthMeters ? { length: sp.panelHeightMeters, width: sp.panelWidthMeters } : undefined,
    maxSunshineHoursPerYear: sp.maxSunshineHoursPerYear,
  }
}

export async function solarBuilding(query: string, key: string | undefined, fetchImpl: typeof fetch = fetch): Promise<ProxyResult> {
  const json = (status: number, data: unknown): ProxyResult => ({ status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(data) })
  if (!key) return json(503, { error: 'not_configured', message: 'Google Solar API is not configured on this deployment. Use OpenStreetMap detection or draw the roof.' })
  const q = new URLSearchParams(query)
  const lat = Number(q.get('lat')), lng = Number(q.get('lng'))
  if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return json(400, { error: 'bad_request', message: 'lat and lng are required' })
  const url = `https://solar.googleapis.com/v1/buildingInsights:findClosest?location.latitude=${lat}&location.longitude=${lng}&requiredQuality=LOW&key=${encodeURIComponent(key)}`
  try {
    const res = await fetchImpl(url)
    const data: any = await res.json().catch(() => ({}))
    if (res.status === 404 || data?.error?.status === 'NOT_FOUND') return json(404, { error: 'no_coverage', message: 'Google Solar API has no rooftop data for this location. Use OpenStreetMap detection or draw the roof.' })
    if (!res.ok) return json(502, { error: 'upstream', message: data?.error?.message ?? `Solar API HTTP ${res.status}` })
    return { ...json(200, mapBuildingInsights(data)), headers: { 'Content-Type': 'application/json', 'Cache-Control': 's-maxage=2592000' } }
  } catch (err) {
    return json(502, { error: 'upstream', message: (err as Error).message })
  }
}
