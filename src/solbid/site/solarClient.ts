// Browser side of the Google Solar API (through /api/solar/*). Errors come back classified so the page can explain
// them: not_configured, no_coverage, invalid_key, quota_exceeded, rate_limited, budget_exhausted, upstream.
import type { LatLng } from './geometry'
import { readRaster, roofFromMask, type MaskRoof } from './mask'

export class SolarError extends Error { constructor(public code: string, message: string) { super(message) } }

async function getJson(url: string, fetchImpl: typeof fetch) {
  let res: Response
  try { res = await fetchImpl(url) } catch { throw new SolarError('unreachable', 'The roof data service could not be reached.') }
  const j = await res.json().catch(() => null)
  if (!res.ok) throw new SolarError(j?.error ?? (res.status === 404 ? 'not_deployed' : 'upstream'), j?.message ?? `Roof data service HTTP ${res.status}`)
  return j
}

export const fetchBuilding = (p: LatLng, fetchImpl: typeof fetch = fetch) => getJson(`/api/solar/building?lat=${p.lat}&lng=${p.lng}`, fetchImpl)
export const fetchLayers = (p: LatLng, radius = 40, fetchImpl: typeof fetch = fetch) => getJson(`/api/solar/layers?lat=${p.lat}&lng=${p.lng}&radius=${radius}`, fetchImpl)

async function tiff(id: string, fetchImpl: typeof fetch) {
  const res = await fetchImpl(`/api/solar/geotiff?id=${encodeURIComponent(id)}`)
  if (!res.ok) { const j = await res.json().catch(() => null); throw new SolarError(j?.error ?? 'upstream', j?.message ?? `GeoTIFF HTTP ${res.status}`) }
  return readRaster(await res.arrayBuffer())
}

/** Roof outline from the building mask (+ height from the DSM) at a point. */
export async function roofFromGoogleMask(p: LatLng, radius = 40, fetchImpl: typeof fetch = fetch): Promise<(MaskRoof & { quality: string; imageryDate?: string }) | null> {
  const layers = await fetchLayers(p, radius, fetchImpl)
  if (!layers?.layers?.mask) return null
  const [mask, dsm] = await Promise.all([tiff(layers.layers.mask, fetchImpl), layers.layers.dsm ? tiff(layers.layers.dsm, fetchImpl).catch(() => undefined) : Promise.resolve(undefined)])
  const r = roofFromMask(mask, p, dsm)
  return r ? { ...r, quality: layers.quality, imageryDate: layers.imageryDate } : null
}
