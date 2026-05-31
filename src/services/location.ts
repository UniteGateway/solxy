// Location helpers for the Location step.
//
// Two user-facing capabilities:
//
//   geocodeAddress(query)   — turn a typed address into a lat/lon via
//                             Nominatim (OpenStreetMap). Free, no API
//                             key, but ≤ 1 req/sec — fine for the
//                             user-driven "type and search" flow.
//
//   getCurrentLocation()    — best-effort "use my location" with a
//                             platform-appropriate strategy:
//                               • Capacitor native → GPS (coarse) via
//                                 @capacitor/geolocation, after a
//                                 permission prompt
//                               • Electron desktop  → IP-based lookup
//                                 (no GPS hardware, no permission prompt)
//                               • Web browser       → navigator.geolocation
//                                 first, IP-based fallback on denial
//
// City-level accuracy (~5–50 km) is plenty for solar yield — sun
// position barely shifts across that radius.

import { Geolocation, type Position } from '@capacitor/geolocation'

export interface GeocodeResult {
  lat: number
  lon: number
  /** Free-form name returned by Nominatim — useful for "confirm: did you mean X?" */
  displayName: string
}

export interface LocationResult {
  lat: number
  lon: number
  /** Where the fix came from — useful for telling the user "city only" vs "GPS." */
  source: 'gps' | 'browser' | 'ip'
  /** Approximate accuracy radius in metres, when the source reports one. */
  accuracyMeters?: number
}

// ── Platform detection ────────────────────────────────────────────────────

function isCapacitorNative(): boolean {
  return Boolean((window as any).Capacitor?.isNativePlatform?.())
}

function isElectron(): boolean {
  // Electron renderer exposes process.versions.electron. Some hardened
  // setups omit it; the userAgent fallback covers those.
  const proc = (window as any).process
  if (proc?.versions?.electron) return true
  return /electron/i.test(navigator.userAgent ?? '')
}

// ── Geocoding (Nominatim) ─────────────────────────────────────────────────

const NOMINATIM = 'https://nominatim.openstreetmap.org/search'

export async function geocodeAddress(query: string): Promise<GeocodeResult> {
  const q = query.trim()
  if (!q) throw new Error('Empty query')

  const url = `${NOMINATIM}?q=${encodeURIComponent(q)}&format=json&limit=1&addressdetails=0`
  const res = await fetch(url, {
    // Browsers won't let us set User-Agent (it's a forbidden header), but
    // the Referer the browser sends + a project-identifying Accept-Language
    // is enough to satisfy Nominatim's usage policy for the low-frequency
    // user-driven calls this app makes.
    headers: { 'Accept-Language': 'en' },
  })
  if (!res.ok) throw new Error(`Nominatim ${res.status}`)

  const hits = (await res.json()) as Array<{ lat: string; lon: string; display_name: string }>
  if (!hits.length) throw new Error('No match found')

  const top = hits[0]
  const lat = +top.lat, lon = +top.lon
  if (!isFinite(lat) || !isFinite(lon)) throw new Error('Invalid lat/lon from Nominatim')
  return { lat, lon, displayName: top.display_name }
}

// ── "Use my location" ─────────────────────────────────────────────────────

export async function getCurrentLocation(): Promise<LocationResult> {
  if (isCapacitorNative()) return getCapacitorLocation()
  if (isElectron())        return getIpLocation()
  // Web: try the browser API first; on denial or failure fall back to IP.
  try {
    return await getBrowserLocation()
  } catch {
    return getIpLocation()
  }
}

async function getCapacitorLocation(): Promise<LocationResult> {
  // Coarse-only: the manifest declares ACCESS_COARSE_LOCATION, and we don't
  // ask for high accuracy. The OS may still return a finer fix if it has
  // a cached one — that's fine, we just don't *demand* it.
  const perm = await Geolocation.checkPermissions()
  if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') {
    const req = await Geolocation.requestPermissions({ permissions: ['coarseLocation'] })
    if (req.location !== 'granted' && req.coarseLocation !== 'granted') {
      throw new Error('Location permission denied')
    }
  }
  const pos: Position = await Geolocation.getCurrentPosition({
    enableHighAccuracy: false,
    timeout: 10_000,
    maximumAge: 60_000,
  })
  return {
    lat: pos.coords.latitude,
    lon: pos.coords.longitude,
    source: 'gps',
    accuracyMeters: pos.coords.accuracy,
  }
}

function getBrowserLocation(): Promise<LocationResult> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('No geolocation API'))
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          source: 'browser',
          accuracyMeters: pos.coords.accuracy,
        }),
      (err) => reject(err),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 },
    )
  })
}

async function getIpLocation(): Promise<LocationResult> {
  // ipapi.co's free tier: 1000 req/day, no key. Suits a button the user
  // taps occasionally. Response shape: { latitude, longitude, city, … }.
  const res = await fetch('https://ipapi.co/json/')
  if (!res.ok) throw new Error(`ipapi ${res.status}`)
  const d = (await res.json()) as { latitude?: number; longitude?: number; error?: boolean; reason?: string }
  if (d.error || typeof d.latitude !== 'number' || typeof d.longitude !== 'number') {
    throw new Error(d.reason || 'IP geolocation failed')
  }
  return { lat: d.latitude, lon: d.longitude, source: 'ip' }
}
