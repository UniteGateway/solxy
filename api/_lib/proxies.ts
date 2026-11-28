// Server-side proxies used by the web build on Vercel (and testable without a server).
// The Vite dev server keeps its own middleware for `npm run dev`; these mirror that behaviour for production.

export interface ProxyResult { status: number; headers: Record<string, string>; body: string | Uint8Array }
type Fetch = typeof fetch

const PVGIS_BASE = 'https://re.jrc.ec.europa.eu/api/v5_3'
/** Only PVGIS's public calculation endpoints are forwarded, so this is not an open proxy. */
export const PVGIS_ENDPOINTS = new Set(['PVcalc', 'seriescalc', 'MRcalc', 'DRcalc', 'tmy', 'printhorizon', 'SHScalc'])

export async function pvgisProxy(pathAndQuery: string, fetchImpl: Fetch = fetch): Promise<ProxyResult> {
  const [path, query = ''] = pathAndQuery.replace(/^\/+/, '').split('?', 2)
  if (!PVGIS_ENDPOINTS.has(path)) return json(404, { error: `Unknown PVGIS endpoint "${path}"` })
  try {
    const upstream = await fetchImpl(`${PVGIS_BASE}/${path}${query ? `?${query}` : ''}`)
    const body = await upstream.text()
    return { status: upstream.status, headers: { 'Content-Type': upstream.headers.get('content-type') ?? 'application/json', 'Cache-Control': upstream.ok ? 's-maxage=86400, stale-while-revalidate=3600' : 'no-store' }, body }
  } catch (err) {
    return json(502, { error: `PVGIS proxy failed: ${(err as Error)?.message ?? err}` })
  }
}

export const OVERPASS_ENDPOINTS = [
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://overpass.osm.ch/api/interpreter',
  'https://overpass-api.de/api/interpreter',
]
const MAX_QUERY = 12_000

/** Tries mirrors in order; 429 / 504 / 406 or a network error moves on to the next mirror. */
export async function overpassProxy(queryString: string, fetchImpl: Fetch = fetch, timeoutMs = 25_000): Promise<ProxyResult> {
  const qs = queryString.replace(/^[/?]+/, '')
  if (!qs || !/(^|&)data=/.test(qs)) return json(400, { error: 'missing ?data=… Overpass QL' })
  if (qs.length > MAX_QUERY) return json(413, { error: 'Overpass query too long' })
  let lastErr: unknown = null
  for (const base of OVERPASS_ENDPOINTS) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const res = await fetchImpl(`${base}?${qs}`, { signal: ctrl.signal, headers: { 'User-Agent': 'SOLBID-Solar-Designer/0.1 (solar design tool based on SolXY)', Accept: 'application/json,text/plain;q=0.9,*/*;q=0.1' } })
      if ([429, 504, 406].includes(res.status)) { lastErr = `HTTP ${res.status} from ${base}`; continue }
      return { status: res.status, headers: { 'Content-Type': res.headers.get('content-type') ?? 'application/json', 'Cache-Control': 'no-store' }, body: await res.text() }
    } catch (err) { lastErr = err } finally { clearTimeout(timer) }
  }
  return json(502, { error: `All Overpass mirrors failed: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}` })
}

function json(status: number, data: unknown): ProxyResult { return { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(data) } }

/** Minimal Node adapter shared by the Vercel function files. */
export function send(res: { statusCode: number; setHeader(k: string, v: string): void; end(b: string | Uint8Array): void }, r: ProxyResult) {
  res.statusCode = r.status
  for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v)
  res.end(r.body)
}
