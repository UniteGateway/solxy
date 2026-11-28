// Annual yield for a site layout. PVGIS (through /api/pvgis) when enabled; otherwise the same clear-sky approach as
// the 3D engine (src/three/power.ts), computed directly from SunCalc so it does not depend on the 3D scene axes.
// Always an estimate before shading — the 3D designer adds shading from surrounding buildings.
import SunCalc from 'suncalc'
import { FEATURES } from '../../config/features'

const SOLAR_CONSTANT = 1361
const TURBIDITY = 0.7

/**
 * Clear-sky plane-of-array irradiation (kWh/m²/year ≈ kWh/kWp before losses).
 * tilt: degrees from horizontal; azimuth: panel facing, degrees from south, positive west (SunCalc / PVGIS convention).
 */
export function clearSkySpecificYield(lat: number, lng: number, tiltDeg: number, azimuthDeg: number, year = new Date().getFullYear()): number {
  const b = (tiltDeg * Math.PI) / 180, g = (azimuthDeg * Math.PI) / 180
  // Unit vectors in (east, north, up).
  const n = { e: -Math.sin(b) * Math.sin(g), n: -Math.sin(b) * Math.cos(g), u: Math.cos(b) }
  const days = 24, step = 0.5
  let wh = 0
  for (let d = 0; d < days; d++) {
    const date = new Date(Date.UTC(year, 0, 1))
    date.setUTCDate(1 + Math.round(((d + 0.5) / days) * 365))
    for (let h = 0; h < 24; h += step) {
      // Local solar time approximated from longitude, like the 3D engine.
      const t = new Date(date.getTime() + (h - lng / 15) * 3600_000)
      const { altitude: alt, azimuth: az } = SunCalc.getPosition(t, lat, lng)
      if (alt <= 0) continue
      const s = { e: -Math.cos(alt) * Math.sin(az), n: -Math.cos(alt) * Math.cos(az), u: Math.sin(alt) }
      const airMass = 1 / Math.max(0.05, Math.sin(alt) + 0.50572 * Math.pow((alt * 180) / Math.PI + 6.07995, -1.6364))
      const dni = SOLAR_CONSTANT * Math.pow(TURBIDITY, Math.pow(airMass, 0.678))
      const cosInc = Math.max(0, n.e * s.e + n.n * s.n + n.u * s.u)
      const ghi = dni * Math.sin(alt) + 100
      const skyView = (1 + n.u) / 2
      wh += (dni * cosInc + 0.15 * ghi * skyView) * step
    }
  }
  return Math.round(((wh * 365) / days) / 1000)
}

export interface YieldEstimate { specificYield: number; annualKWh: number; source: 'pvgis' | 'clear-sky' }

/** Annual kWh for kWp of modules at tilt/azimuth, after system losses (derate %). */
export async function estimateYield(lat: number, lng: number, kWp: number, tiltDeg: number, azimuthDeg: number, deratePct: number, fetchImpl: typeof fetch = fetch): Promise<YieldEstimate> {
  const derate = Math.max(0, Math.min(100, deratePct)) / 100
  if (FEATURES.pvgis) {
    try {
      const url = `/api/pvgis/PVcalc?lat=${lat}&lon=${lng}&peakpower=1&loss=0&angle=${tiltDeg.toFixed(1)}&aspect=${azimuthDeg.toFixed(1)}&pvtechchoice=crystSi&mountingplace=free&outputformat=json`
      const res = await fetchImpl(url)
      if (res.ok) {
        const e = (await res.json())?.outputs?.totals?.fixed?.E_y
        if (typeof e === 'number' && isFinite(e)) return { specificYield: Math.round(e * derate), annualKWh: Math.round(e * derate * kWp), source: 'pvgis' }
      }
    } catch { /* fall back to the offline model */ }
  }
  const sy = clearSkySpecificYield(lat, lng, tiltDeg, azimuthDeg)
  return { specificYield: Math.round(sy * derate), annualKWh: Math.round(sy * derate * kWp), source: 'clear-sky' }
}
