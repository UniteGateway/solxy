// Satellite base map via the Google Map Tiles API (2D tiles), used only when VITE_GOOGLE_MAPS_KEY is set.
// Without a key the workspace uses OpenStreetMap street tiles — no satellite imagery is substituted from other sources.
// Docs: https://developers.google.com/maps/documentation/tile/2d-tiles-overview
import L from 'leaflet'

export const GOOGLE_MAPS_KEY: string = import.meta.env.VITE_GOOGLE_MAPS_KEY ?? ''

export function osmLayer() {
  return L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, maxNativeZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' })
}

export async function googleSatelliteLayer(key = GOOGLE_MAPS_KEY, fetchImpl: typeof fetch = fetch): Promise<L.TileLayer> {
  const res = await fetchImpl(`https://tile.googleapis.com/v1/createSession?key=${encodeURIComponent(key)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mapType: 'satellite', language: 'en-US', region: 'IN' }),
  })
  if (!res.ok) throw new Error(`Google Map Tiles session failed (HTTP ${res.status})`)
  const { session } = await res.json()
  return L.tileLayer(`https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=${session}&key=${encodeURIComponent(key)}`, { maxZoom: 21, maxNativeZoom: 21, attribution: 'Imagery &copy; Google' })
}
