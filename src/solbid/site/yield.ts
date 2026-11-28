// Generation for a site layout. PVGIS (through /api/pvgis, real weather data) when enabled; otherwise a clear-sky
// model computed from SunCalc — which ignores clouds and the monsoon, so it is shown as an upper limit, never as an
// expected yield. Both are before shading; the 3D designer adds shading from surrounding buildings.
import SunCalc from 'suncalc'
import { FEATURES } from '../../config/features'

const SOLAR_CONSTANT = 1361
const TURBIDITY = 0.7
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

export interface Irradiation { annual: number; monthly: number[] } // kWh/m² on the module plane (≈ kWh/kWp before losses)

/** Clear-sky plane-of-array irradiation. tilt: degrees from horizontal; azimuth: degrees from south, positive west. */
export function clearSkyIrradiation(lat: number, lng: number, tiltDeg: number, azimuthDeg: number, year = new Date().getFullYear()): Irradiation {
  const b = (tiltDeg * Math.PI) / 180, g = (azimuthDeg * Math.PI) / 180
  const n = { e: -Math.sin(b) * Math.sin(g), n: -Math.sin(b) * Math.cos(g), u: Math.cos(b) } // (east, north, up)
  const step = 0.5
  const monthly = DAYS_IN_MONTH.map((days, m) => {
    let wh = 0
    for (const day of [5, 15, 25]) { // three sample days per month
      const date = new Date(Date.UTC(year, m, Math.min(day, days)))
      for (let h = 0; h < 24; h += step) {
        const t = new Date(date.getTime() + (h - lng / 15) * 3600_000) // local solar time from longitude
        const { altitude: alt, azimuth: az } = SunCalc.getPosition(t, lat, lng)
        if (alt <= 0) continue
        const s = { e: -Math.cos(alt) * Math.sin(az), n: -Math.cos(alt) * Math.cos(az), u: Math.sin(alt) }
        const airMass = 1 / Math.max(0.05, Math.sin(alt) + 0.50572 * Math.pow((alt * 180) / Math.PI + 6.07995, -1.6364))
        const dni = SOLAR_CONSTANT * Math.pow(TURBIDITY, Math.pow(airMass, 0.678))
        const cosInc = Math.max(0, n.e * s.e + n.n * s.n + n.u * s.u)
        const ghi = dni * Math.sin(alt) + 100
        wh += (dni * cosInc + 0.15 * ghi * ((1 + n.u) / 2)) * step
      }
    }
    return Math.round(((wh / 3) * days) / 1000)
  })
  return { annual: monthly.reduce((a, v) => a + v, 0), monthly }
}
/** Annual clear-sky irradiation only (kept for callers of the first version). */
export const clearSkySpecificYield = (lat: number, lng: number, tilt: number, az: number, year?: number) => clearSkyIrradiation(lat, lng, tilt, az, year).annual

async function pvgisIrradiation(lat: number, lng: number, tiltDeg: number, azimuthDeg: number, fetchImpl: typeof fetch): Promise<Irradiation | null> {
  const url = `/api/pvgis/PVcalc?lat=${lat.toFixed(5)}&lon=${lng.toFixed(5)}&peakpower=1&loss=0&angle=${tiltDeg.toFixed(1)}&aspect=${azimuthDeg.toFixed(1)}&pvtechchoice=crystSi&mountingplace=free&outputformat=json`
  const res = await fetchImpl(url)
  if (!res.ok) return null
  const j = await res.json()
  const e = j?.outputs?.totals?.fixed?.E_y
  const months = (j?.outputs?.monthly?.fixed ?? []) as { month: number; E_m: number }[]
  if (typeof e !== 'number' || !isFinite(e)) return null
  // PVGIS "E" with loss=0 is kWh per kWp before system losses — the same basis as the clear-sky irradiation.
  return { annual: e, monthly: months.length === 12 ? months.map((m) => m.E_m) : [] }
}

export interface YieldGroupIn { tiltDeg: number; aspectDeg: number; kWp: number }
export interface YieldEstimate {
  source: 'pvgis' | 'clear-sky'
  annualKWh: number; specificYield: number; monthlyKWh: number[]
  exposureKWhM2: number      // kWh/kWp before losses (≈ plane-of-array irradiation), weighted over the layout
  deratePct: number
}

/** Generation for all yield groups (kWp at each tilt/azimuth), after system losses (derate %). */
export async function estimateLayoutYield(lat: number, lng: number, groups: YieldGroupIn[], deratePct: number, fetchImpl: typeof fetch = fetch): Promise<YieldEstimate | null> {
  const total = groups.reduce((a, g) => a + g.kWp, 0)
  if (!(total > 0)) return null
  const derate = Math.max(0, Math.min(100, deratePct)) / 100
  let source: YieldEstimate['source'] = FEATURES.pvgis ? 'pvgis' : 'clear-sky'
  const cache = new Map<string, Irradiation>()
  const irr = async (t: number, a: number): Promise<Irradiation> => {
    const k = `${t}|${a}`
    if (cache.has(k)) return cache.get(k)!
    let r: Irradiation | null = null
    if (source === 'pvgis') { try { r = await pvgisIrradiation(lat, lng, t, a, fetchImpl) } catch { r = null } }
    if (!r) { source = 'clear-sky'; r = clearSkyIrradiation(lat, lng, t, a) }
    cache.set(k, r)
    return r
  }
  let parts = await Promise.all(groups.map(async (g) => ({ g, i: await irr(g.tiltDeg, g.aspectDeg) })))
  // Never mix sources: if any PVGIS call failed, recompute everything on the clear-sky model.
  if (source === 'clear-sky') { parts = await Promise.all(groups.map(async (g) => ({ g, i: clearSkyIrradiation(lat, lng, g.tiltDeg, g.aspectDeg) }))) }
  const monthly = Array.from({ length: 12 }, (_, m) => Math.round(parts.reduce((a, { g, i }) => a + (i.monthly[m] ?? i.annual / 12) * g.kWp * derate, 0)))
  const annual = Math.round(parts.reduce((a, { g, i }) => a + i.annual * g.kWp * derate, 0))
  const exposure = Math.round(parts.reduce((a, { g, i }) => a + i.annual * g.kWp, 0) / total)
  return { source, annualKWh: annual, monthlyKWh: monthly, specificYield: Math.round(annual / total), exposureKWhM2: exposure, deratePct }
}

/** Single-orientation helper (first site workspace API). */
export async function estimateYield(lat: number, lng: number, kWp: number, tiltDeg: number, azimuthDeg: number, deratePct: number, fetchImpl: typeof fetch = fetch) {
  const r = await estimateLayoutYield(lat, lng, [{ tiltDeg, aspectDeg: azimuthDeg, kWp: kWp || 1 }], deratePct, fetchImpl)
  const sy = r?.specificYield ?? 0
  return { specificYield: sy, annualKWh: Math.round(sy * kWp), source: r?.source ?? 'clear-sky' as const }
}
