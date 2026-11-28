// Location search for the site workspace.
//  • Coordinates ("17.385, 78.4867") and Indian PIN codes are recognised directly.
//  • With VITE_GOOGLE_MAPS_API_KEY: Google Places API (New) autocomplete + place details, biased to India.
//  • Without it: OpenStreetMap Nominatim on submit only (its usage policy forbids search-as-you-type).
// GPS uses the browser's precise location after the user's permission — no IP-based fallback (too coarse for a site).
import { GOOGLE_MAPS_KEY } from './tiles'

export interface Place { lat: number; lng: number; label: string; source: 'coordinates' | 'google_places' | 'osm' | 'gps'; accuracyM?: number }
export interface Suggestion { id: string; text: string }

export function parseCoordinates(q: string): Place | null {
  const m = q.trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*°?\s*([NS])?\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*°?\s*([EW])?$/i)
  if (!m) return null
  let lat = Number(m[1]), lng = Number(m[3])
  if (m[2]?.toUpperCase() === 'S') lat = -Math.abs(lat)
  if (m[4]?.toUpperCase() === 'W') lng = -Math.abs(lng)
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null
  return { lat, lng, label: `${lat.toFixed(6)}, ${lng.toFixed(6)}`, source: 'coordinates' }
}
export const isIndianPin = (q: string) => /^[1-9]\d{5}$/.test(q.trim())

let session = ''
const newSession = () => (session = globalThis.crypto?.randomUUID?.() ?? String(Date.now()))

/** Google Places autocomplete; [] without a key (no as-you-type lookups on OpenStreetMap). */
export async function suggest(q: string, key = GOOGLE_MAPS_KEY, fetchImpl: typeof fetch = fetch): Promise<Suggestion[]> {
  if (!key || q.trim().length < 3 || parseCoordinates(q)) return []
  if (!session) newSession()
  const res = await fetchImpl('https://places.googleapis.com/v1/places:autocomplete', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key },
    body: JSON.stringify({ input: q, regionCode: 'in', sessionToken: session }),
  })
  if (!res.ok) throw new Error(`Google Places autocomplete failed (HTTP ${res.status})`)
  const j = await res.json()
  return (j.suggestions ?? []).map((s: any) => s.placePrediction).filter(Boolean).map((p: any) => ({ id: p.placeId, text: p.text?.text ?? '' }))
}
export async function placeDetails(id: string, key = GOOGLE_MAPS_KEY, fetchImpl: typeof fetch = fetch): Promise<Place> {
  const res = await fetchImpl(`https://places.googleapis.com/v1/places/${encodeURIComponent(id)}?sessionToken=${session}`, { headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'location,formattedAddress' } })
  newSession() // a session ends with the details call
  if (!res.ok) throw new Error(`Google Places details failed (HTTP ${res.status})`)
  const j = await res.json()
  return { lat: j.location.latitude, lng: j.location.longitude, label: j.formattedAddress ?? '', source: 'google_places' }
}

/** Submit-time search: coordinates, PIN code (India) or address — Google geocoding via Places when keyed, else Nominatim. */
export async function searchPlace(q: string, fetchImpl: typeof fetch = fetch, key = GOOGLE_MAPS_KEY): Promise<Place> {
  const c = parseCoordinates(q)
  if (c) return c
  if (key) {
    const s = await suggest(q, key, fetchImpl)
    if (s.length) return placeDetails(s[0].id, key, fetchImpl)
  }
  const base = 'https://nominatim.openstreetmap.org/search?format=json&limit=1'
  const tryUrl = async (u: string) => { const r = await fetchImpl(u, { headers: { 'Accept-Language': 'en' } }); if (!r.ok) throw new Error(`OpenStreetMap search failed (HTTP ${r.status})`); return (await r.json()) as { lat: string; lon: string; display_name: string }[] }
  let hits = isIndianPin(q) ? await tryUrl(`${base}&postalcode=${q.trim()}&countrycodes=in`) : await tryUrl(`${base}&countrycodes=in&q=${encodeURIComponent(q)}`)
  if (!hits.length && !isIndianPin(q)) hits = await tryUrl(`${base}&q=${encodeURIComponent(q)}`) // worldwide
  if (!hits.length) throw new Error('Address not found. Try the PIN code or enter coordinates, e.g. 17.3850, 78.4867.')
  return { lat: +hits[0].lat, lng: +hits[0].lon, label: hits[0].display_name, source: 'osm' }
}

export function gpsLocation(timeoutMs = 15000): Promise<Place> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('This browser has no location service.'))
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracyM: Math.round(p.coords.accuracy), label: `Current location (±${Math.round(p.coords.accuracy)} m)`, source: 'gps' }),
      (e) => reject(new Error(e.code === 1 ? 'Location permission was denied.' : 'Current location is unavailable.')),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 })
  })
}
