// Google Solar API, server-side only: buildingInsights:findClosest, dataLayers:get and the GeoTIFF files it links to.
// The key (GOOGLE_SOLAR_API_KEY) never leaves the server — GeoTIFFs are relayed by id, not by keyed URL.
// Protections: request validation, origin allow-list (ALLOWED_ORIGINS), per-IP rate limit and per-instance daily
// budget, an in-memory cache plus CDN caching so repeated views don't repeat paid calls, and one structured log line
// per upstream call for cost monitoring (Vercel → Logs, filter "solar_api").
// Docs: https://developers.google.com/maps/documentation/solar
import type { ProxyResult } from './proxies'

type F = typeof fetch
const BASE = 'https://solar.googleapis.com/v1'
interface LL { lat: number; lng: number }
const ll = (p?: { latitude?: number; longitude?: number }) => (p && typeof p.latitude === 'number' && typeof p.longitude === 'number' ? { lat: p.latitude, lng: p.longitude } : undefined)
const box = (b?: { sw?: { latitude?: number; longitude?: number }; ne?: { latitude?: number; longitude?: number } }) => { const sw = ll(b?.sw), ne = ll(b?.ne); return sw && ne ? { sw, ne } : undefined }
const date = (d?: { year?: number; month?: number; day?: number }) => (d?.year ? `${d.year}-${String(d.month ?? 1).padStart(2, '0')}-${String(d.day ?? 1).padStart(2, '0')}` : undefined)

export interface SolarSegment { pitchDeg: number; azimuthDeg: number; areaM2: number; groundAreaM2: number; sunshineQuantiles?: number[]; heightM?: number; center?: LL; box?: { sw: LL; ne: LL } }
export interface SolarPanel { center: LL; orientation: 'LANDSCAPE' | 'PORTRAIT'; segmentIndex: number; yearlyEnergyDcKwh: number }
export interface SolarBuilding {
  source: 'google_solar'
  quality: string
  imageryDate?: string
  center: LL
  box?: { sw: LL; ne: LL }
  roofAreaM2?: number
  groundAreaM2?: number
  segments: SolarSegment[]
  maxPanels?: number
  panelCapacityW?: number
  panelSizeM?: { length: number; width: number }
  maxSunshineHoursPerYear?: number
  panels: SolarPanel[]
  configs: { panelsCount: number; yearlyEnergyDcKwh: number }[]
}

/** Maps the Solar API response to what the designer needs. Azimuth stays as Google reports it: degrees clockwise from north. */
export function mapBuildingInsights(j: any): SolarBuilding {
  const sp = j?.solarPotential ?? {}
  return {
    source: 'google_solar',
    quality: j?.imageryQuality ?? 'UNKNOWN',
    imageryDate: date(j?.imageryDate),
    center: ll(j?.center) ?? { lat: 0, lng: 0 },
    box: box(j?.boundingBox),
    roofAreaM2: sp.wholeRoofStats?.areaMeters2,
    groundAreaM2: sp.wholeRoofStats?.groundAreaMeters2,
    segments: (sp.roofSegmentStats ?? []).map((s: any) => ({ pitchDeg: s.pitchDegrees ?? 0, azimuthDeg: s.azimuthDegrees ?? 0, areaM2: s.stats?.areaMeters2 ?? 0, groundAreaM2: s.stats?.groundAreaMeters2 ?? 0,
      sunshineQuantiles: s.stats?.sunshineQuantiles, heightM: s.planeHeightAtCenterMeters, center: ll(s.center), box: box(s.boundingBox) })),
    maxPanels: sp.maxArrayPanelsCount,
    panelCapacityW: sp.panelCapacityWatts,
    panelSizeM: sp.panelHeightMeters && sp.panelWidthMeters ? { length: sp.panelHeightMeters, width: sp.panelWidthMeters } : undefined,
    maxSunshineHoursPerYear: sp.maxSunshineHoursPerYear,
    panels: (sp.solarPanels ?? []).map((p: any) => ({ center: ll(p.center)!, orientation: p.orientation === 'PORTRAIT' ? 'PORTRAIT' : 'LANDSCAPE', segmentIndex: p.segmentIndex ?? 0, yearlyEnergyDcKwh: p.yearlyEnergyDcKwh ?? 0 })).filter((p: SolarPanel) => p.center),
    configs: (sp.solarPanelConfigs ?? []).map((c: any) => ({ panelsCount: c.panelsCount ?? 0, yearlyEnergyDcKwh: c.yearlyEnergyDcKwh ?? 0 })),
  }
}

/** GeoTIFF id from a dataLayers URL (https://solar.googleapis.com/v1/geoTiff:get?id=…). */
const tiffId = (u?: string) => { if (!u) return undefined; try { return new URL(u).searchParams.get('id') ?? undefined } catch { return undefined } }
export function mapDataLayers(j: any) {
  return { quality: j?.imageryQuality ?? 'UNKNOWN', imageryDate: date(j?.imageryDate), imageryProcessedDate: date(j?.imageryProcessedDate),
    layers: { dsm: tiffId(j?.dsmUrl), rgb: tiffId(j?.rgbUrl), mask: tiffId(j?.maskUrl), annualFlux: tiffId(j?.annualFluxUrl), monthlyFlux: tiffId(j?.monthlyFluxUrl) } }
}

// ── Protection ──────────────────────────────────────────────────────────────
const json = (status: number, data: unknown, cache = 'no-store'): ProxyResult => ({ status, headers: { 'Content-Type': 'application/json', 'Cache-Control': cache }, body: JSON.stringify(data) })
const hits = new Map<string, number[]>()
let day = '', dayCount = 0
const cache = new Map<string, { at: number; r: ProxyResult }>()
const CACHE_MS = 6 * 3600_000
export function resetSolarState() { hits.clear(); cache.clear(); day = ''; dayCount = 0 }

export interface SolarEnv { key?: string; allowedOrigins?: string; ratePer10Min?: number; dailyLimit?: number }
export interface SolarReq { path: string; query: string; ip?: string; origin?: string; host?: string }

function guard(req: SolarReq, env: SolarEnv): ProxyResult | null {
  // Origin allow-list: browsers send Origin/Referer; requests from other sites are refused. Same-host is always allowed.
  const allowed = (env.allowedOrigins ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  if (req.origin) {
    let host = ''
    try { host = new URL(req.origin).host } catch { return json(403, { error: 'forbidden_origin', message: 'Origin not allowed' }) }
    if (host !== req.host && !allowed.some((a) => a === req.origin || a === host)) return json(403, { error: 'forbidden_origin', message: 'Origin not allowed' })
  }
  const now = Date.now(), ip = req.ip ?? 'unknown', per = env.ratePer10Min ?? 30
  const list = (hits.get(ip) ?? []).filter((t) => now - t < 600_000)
  if (list.length >= per) return json(429, { error: 'rate_limited', message: 'Too many roof lookups from this connection. Try again in a few minutes.' })
  list.push(now); hits.set(ip, list)
  return null
}
function spend(env: SolarEnv): ProxyResult | null {
  const today = new Date().toISOString().slice(0, 10)
  if (today !== day) { day = today; dayCount = 0 }
  if (dayCount >= (env.dailyLimit ?? 500)) return json(429, { error: 'budget_exhausted', message: 'Today’s Solar API budget for this server is used up. Draw the roof instead, or try tomorrow.' })
  dayCount++
  return null
}
function upstreamError(status: number, data: any): ProxyResult {
  const g = data?.error ?? {}, msg: string = g.message ?? `Solar API HTTP ${status}`
  if (status === 404 || g.status === 'NOT_FOUND') return json(404, { error: 'no_coverage', message: 'Google Solar API has no rooftop data for this location. Use OpenStreetMap detection or draw the roof.' })
  if (status === 429 || g.status === 'RESOURCE_EXHAUSTED') return json(429, { error: 'quota_exceeded', message: 'Google Solar API quota exceeded. Draw the roof instead, or try later.' })
  if (status === 403 || g.status === 'PERMISSION_DENIED' || /api key/i.test(msg)) return json(502, { error: 'invalid_key', message: 'The Google Solar API key was rejected (invalid, restricted or billing disabled). Check the key in Google Cloud.' })
  return json(502, { error: 'upstream', message: msg.replace(/key=[^&\s]+/g, 'key=…') })
}
const log = (endpoint: string, status: number, ms: number, cached = false) => console.log(JSON.stringify({ evt: 'solar_api', endpoint, status, ms, cached }))

function coords(q: URLSearchParams) {
  const lat = Number(q.get('lat')), lng = Number(q.get('lng'))
  if (!q.get('lat') || !q.get('lng') || !isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null
  return { lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5 } // ~1 m: improves cache hits
}

/** Routes /api/solar/{building|layers|geotiff}. */
export async function solarRoute(req: SolarReq, env: SolarEnv, fetchImpl: F = fetch): Promise<ProxyResult> {
  if (!env.key) return json(503, { error: 'not_configured', message: 'Google Solar API is not configured on this deployment. Use OpenStreetMap detection or draw the roof.' })
  const q = new URLSearchParams(req.query)
  const kind = req.path.replace(/^\/?(api\/solar\/)?/, '').replace(/\/$/, '')
  if (!['building', 'layers', 'geotiff'].includes(kind)) return json(404, { error: 'not_found' })
  let url: string, cacheKey: string, map: ((j: any) => unknown) | null
  if (kind === 'geotiff') {
    const id = q.get('id') ?? ''
    if (!/^[A-Za-z0-9_-]{8,600}$/.test(id)) return json(400, { error: 'bad_request', message: 'invalid id' })
    url = `${BASE}/geoTiff:get?id=${id}`; cacheKey = `t:${id}`; map = null
  } else {
    const c = coords(q)
    if (!c) return json(400, { error: 'bad_request', message: 'lat and lng are required' })
    if (kind === 'building') { url = `${BASE}/buildingInsights:findClosest?location.latitude=${c.lat}&location.longitude=${c.lng}&requiredQuality=LOW`; map = mapBuildingInsights }
    else {
      const radius = Math.min(100, Math.max(10, Number(q.get('radius')) || 40))
      url = `${BASE}/dataLayers:get?location.latitude=${c.lat}&location.longitude=${c.lng}&radiusMeters=${radius}&view=IMAGERY_AND_ANNUAL_FLUX_LAYERS&requiredQuality=LOW&pixelSizeMeters=0.5`
      map = mapDataLayers
    }
    cacheKey = `${kind}:${c.lat},${c.lng}:${q.get('radius') ?? ''}`
  }
  const hit = cache.get(cacheKey)
  if (hit && Date.now() - hit.at < CACHE_MS) { log(kind, hit.r.status, 0, true); return hit.r }
  const blocked = guard(req, env) ?? spend(env)
  if (blocked) return blocked
  const t0 = Date.now()
  try {
    const res = await fetchImpl(`${url}&key=${encodeURIComponent(env.key)}`)
    log(kind, res.status, Date.now() - t0)
    if (!res.ok) return upstreamError(res.status, await res.json().catch(() => ({})))
    let r: ProxyResult
    if (map) r = json(200, map(await res.json()), 'public, s-maxage=86400')
    else r = { status: 200, headers: { 'Content-Type': 'image/tiff', 'Cache-Control': 'private, max-age=3600' }, body: new Uint8Array(await res.arrayBuffer()) }
    cache.set(cacheKey, { at: Date.now(), r })
    if (cache.size > 200) cache.delete(cache.keys().next().value!)
    return r
  } catch (err) {
    log(kind, 0, Date.now() - t0)
    return json(502, { error: 'upstream', message: (err as Error).message.replace(/key=[^&\s]+/g, 'key=…') })
  }
}

/** Environment for the handlers (Vercel / dev server). */
export const solarEnv = (): SolarEnv => ({ key: process.env.GOOGLE_SOLAR_API_KEY, allowedOrigins: process.env.ALLOWED_ORIGINS,
  ratePer10Min: Number(process.env.SOLAR_RATE_LIMIT_PER_10MIN) || undefined, dailyLimit: Number(process.env.SOLAR_DAILY_LIMIT) || undefined })

/** First-version helper kept for callers: building insights by query string. */
export const solarBuilding = (query: string, key: string | undefined, fetchImpl: F = fetch) => solarRoute({ path: 'building', query }, { key }, fetchImpl)
