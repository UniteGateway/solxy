import * as THREE from 'three'
import { computeSun } from './sun'
import { roofSlopes, type RoofSlope } from './roofs'
import type { Building, BuildingPanels, PanelArray } from '../stores/scene'

// ─────────────────────────────────────────────────────────────────────────
// Public types
// ─────────────────────────────────────────────────────────────────────────

export type PowerSourceMode = 'auto' | 'offline'
export type PowerSourceUsed = 'pvgis' | 'analytical' | 'mixed'

export interface PowerInput {
  building: Building
  bp: BuildingPanels
  owner: string                 // 'house' | 'garage'
  ownerLabel: string            // 'House' | 'Garage'
}

export interface PowerOptions {
  inputs: PowerInput[]
  latitude: number
  longitude: number
  northOffset: number
  panelRatingWp: number         // Wp per panel
  systemDeratePct: number       // 0..100, applied to specific yield
  sourceMode: PowerSourceMode
  // Per-slope shading factor in [0..1] keyed `${owner}:${slope.id}`. 1.0 (or
  // missing) means no shading data → assume full sun.
  shadingByKey?: Record<string, number>
}

export interface SlopeYield {
  key: string                   // '${owner}:${slope.id}'
  ownerLabel: string            // 'House' | 'Garage'
  slopeLabel: string            // human label of the slope
  panelCount: number
  systemKWp: number
  tiltDeg: number               // 0=flat, 90=vertical
  azimuthDeg: number            // PVGIS convention: 0=south, -90=east, +90=west (NH)
  shadingFactor: number         // 0..1
  specificYieldKWhPerKWp: number  // raw, before shading + derate
  annualKWh: number             // final estimate after shading + derate
  source: PowerSourceUsed       // which model produced specificYieldKWhPerKWp
}

export interface PowerResult {
  source: PowerSourceUsed       // 'mixed' if some slopes used PVGIS and others fell back
  perSlope: SlopeYield[]
  totalKWp: number
  totalKWh: number
  warnings: string[]
  durationMs: number
}

// ─────────────────────────────────────────────────────────────────────────
// Geometry: panel orientation in real-world tilt + PVGIS azimuth
// ─────────────────────────────────────────────────────────────────────────

// Rotate a building-local direction by the building's rotationY around +Y.
function rotateBuildingY(b: Building, dir: THREE.Vector3): THREE.Vector3 {
  const r = (b.rotationY * Math.PI) / 180
  const c = Math.cos(r), s = Math.sin(r)
  return new THREE.Vector3(
    dir.x * c + dir.z * s,
    dir.y,
    -dir.x * s + dir.z * c
  )
}

// World-relative tilt (deg from horizontal) and PVGIS-style azimuth (0=south,
// -90=east, +90=west) of a slope normal, accounting for both the building's
// own rotation and the scene's northOffset.
//
// Scene convention (see sun.ts): scene's +Z represents real compass bearing
// `northOffsetDeg`, +X is "scene-west", +Y is up. So a horizontal vector
// (nx, _, nz) in the scene has yaw_scene = atan2(-nx, nz) clockwise from
// scene-north; its real compass bearing = yaw_scene + northOffset.
export function panelOrientation(
  b: Building,
  slope: RoofSlope,
  northOffsetDeg: number
): { tiltDeg: number; azimuthDeg: number } {
  const n = rotateBuildingY(b, slope.normal)
  // Tilt = angle between panel normal and vertical.
  const tilt = Math.acos(Math.max(-1, Math.min(1, n.y)))
  const tiltDeg = (tilt * 180) / Math.PI
  // For a perfectly flat panel, azimuth is undefined — pick 0 (south) as a
  // convention so PVGIS gets a defined number.
  if (tiltDeg < 0.5) return { tiltDeg: 0, azimuthDeg: 0 }
  const yawScene = Math.atan2(-n.x, n.z)             // 0 = scene-north
  const yawSceneDeg = (yawScene * 180) / Math.PI
  const compassBearing = yawSceneDeg + northOffsetDeg     // 0 = true north
  // PVGIS azimuth: bearing - 180 → 0 = south.
  let az = compassBearing - 180
  // Normalise to (-180, +180].
  while (az > 180) az -= 360
  while (az <= -180) az += 360
  return { tiltDeg, azimuthDeg: az }
}

// ─────────────────────────────────────────────────────────────────────────
// Analytical clear-sky model
// ─────────────────────────────────────────────────────────────────────────
//
// Specific yield (kWh/kWp/yr) ≡ annual GTI on the panel plane (kWh/m²/yr),
// because at STC `1 kWp = panel_area × 1 kW/m² × efficiency`, so the
// efficiency and area cancel when going kWh ↔ kWp.
//
// We integrate (clear-sky DNI projected onto panel) + isotropic diffuse
// over a coarse year sample and rescale to 365 days.

const ANALYTICAL_DAYS = 24                // sample 24 days / yr
const ANALYTICAL_HOUR_STEP = 0.5          // 30-min steps within a day
const SOLAR_CONSTANT = 1361               // W/m²
const ATMO_TURBIDITY = 0.7                // Kasten transmission base; lower = hazier

function clearSkyAnnualGTI(
  lat: number,
  lng: number,
  northOffset: number,
  panelNormalScene: THREE.Vector3,
  year: number
): number {
  let energy = 0   // Wh/m² accumulated over the sampled days
  for (let dIdx = 0; dIdx < ANALYTICAL_DAYS; dIdx++) {
    const dayOfYear = Math.round(((dIdx + 0.5) / ANALYTICAL_DAYS) * 365)
    const date = new Date(year, 0, 1)
    date.setDate(dayOfYear)
    for (let h = 0; h < 24; h += ANALYTICAL_HOUR_STEP) {
      const hh = Math.floor(h)
      const mm = Math.floor((h - hh) * 60)
      date.setHours(hh, mm, 0, 0)
      const sun = computeSun(date, lat, lng, northOffset)
      if (!sun.isUp) continue
      const sinAlt = Math.sin(sun.altitude)
      // Kasten air mass approximation; clamp to avoid blow-up at horizon.
      const airMass = 1 / Math.max(0.05, sinAlt + 0.50572 * Math.pow(sun.altitude * 180 / Math.PI + 6.07995, -1.6364))
      const transmission = Math.pow(ATMO_TURBIDITY, Math.pow(airMass, 0.678))
      const dni = SOLAR_CONSTANT * transmission              // beam ⊥ to ray
      const cosInc = Math.max(0, panelNormalScene.dot(sun.position))
      const beamOnPanel = dni * cosInc
      // Isotropic-sky diffuse: fraction of GHI that's diffuse (~10–25%
      // depending on conditions); use a flat 15% scaled by the panel's
      // sky view factor (1 for horizontal, 0.5 for vertical).
      const ghiHoriz = dni * sinAlt + 100                    // beam_horiz + ~100 W/m² diffuse
      const skyView = (1 + panelNormalScene.y) / 2
      const diffuseOnPanel = 0.15 * ghiHoriz * skyView
      energy += (beamOnPanel + diffuseOnPanel) * ANALYTICAL_HOUR_STEP
    }
  }
  // Scale up sampled days to a full year, convert Wh → kWh.
  return (energy * 365 / ANALYTICAL_DAYS) / 1000
}

// ─────────────────────────────────────────────────────────────────────────
// PVGIS PVcalc client (Europe / Africa / most of Asia)
// ─────────────────────────────────────────────────────────────────────────
//
// `seriescalc` returns 8760 hourly values; `PVcalc` does the full PV chain
// in one call. We use PVcalc with loss=0 + peakpower=1 and treat the
// returned annual kWh as the unshaded specific yield in kWh/kWp/yr.

interface PvgisCacheEntry { value: number; ts: number }
const pvgisCache = new Map<string, PvgisCacheEntry>()
const PVGIS_CACHE_MS = 24 * 60 * 60 * 1000   // re-fetch once a day at most

function pvgisCacheKey(lat: number, lng: number, tilt: number, az: number): string {
  return `${lat.toFixed(4)}|${lng.toFixed(4)}|${tilt.toFixed(1)}|${az.toFixed(1)}`
}

// PVGIS doesn't send CORS headers, so a browser running the dev/prod web
// app can't hit it directly. The Vite plugin (vite.config.ts) exposes
// `/api/pvgis/...` as a server-side proxy — use it when running in a
// browser. The Capacitor APK runs in a WebView that can talk to PVGIS
// directly, so detect that and skip the proxy there.
function isCapacitorNative(): boolean {
  return !!(globalThis as any).Capacitor?.isNativePlatform?.()
}
function pvgisBase(): string {
  return isCapacitorNative()
    ? 'https://re.jrc.ec.europa.eu/api/v5_3'
    : '/api/pvgis'
}

async function fetchPvgisSpecificYield(
  lat: number, lng: number, tiltDeg: number, azimuthDeg: number, signal?: AbortSignal
): Promise<number> {
  const key = pvgisCacheKey(lat, lng, tiltDeg, azimuthDeg)
  const cached = pvgisCache.get(key)
  if (cached && Date.now() - cached.ts < PVGIS_CACHE_MS) return cached.value
  const url = `${pvgisBase()}/PVcalc?lat=${lat}&lon=${lng}&peakpower=1&loss=0&angle=${Math.round(tiltDeg * 10) / 10}&aspect=${Math.round(azimuthDeg * 10) / 10}&pvtechchoice=crystSi&mountingplace=building&outputformat=json`
  const res = await fetch(url, { signal })
  if (!res.ok) throw new Error(`PVGIS HTTP ${res.status}`)
  const data: any = await res.json()
  // Annual energy production (kWh/yr) for the requested 1 kWp system.
  const eYearly = data?.outputs?.totals?.fixed?.E_y
  if (typeof eYearly !== 'number' || !isFinite(eYearly)) {
    throw new Error('PVGIS response missing E_y')
  }
  pvgisCache.set(key, { value: eYearly, ts: Date.now() })
  return eYearly
}

// ─────────────────────────────────────────────────────────────────────────
// Top-level entry point
// ─────────────────────────────────────────────────────────────────────────

function panelCount(p: PanelArray): number {
  return p.rows * p.cols * p.groupRows * p.groupCols
}

export async function computePower(opts: PowerOptions): Promise<PowerResult> {
  const t0 = performance.now()
  const year = new Date().getFullYear()
  const deriveDerate = Math.max(0, Math.min(1, opts.systemDeratePct / 100))
  const perSlope: SlopeYield[] = []
  const warnings: string[] = []
  const sourcesUsed = new Set<PowerSourceUsed>()

  // Per-orientation PVGIS calls run in parallel — most slopes resolve in
  // 1–3s each on a warm cache, and the PVGIS server tolerates a handful
  // of concurrent requests fine for our scale.
  const pvgisPromises: Promise<void>[] = []
  // We'll write into this array first, then await all promises before
  // computing totals so per-slope source labels reflect the final state.
  type Pending = SlopeYield & { _orientation: { tiltDeg: number; azimuthDeg: number } }
  const pending: Pending[] = []

  for (const input of opts.inputs) {
    if (input.building.enabled === false || !input.bp.enabled) continue
    const slopes = roofSlopes(input.building)
    for (const slope of slopes) {
      const arr = input.bp.bySlope[slope.id]
      if (!arr?.enabled) continue
      const count = panelCount(arr)
      if (count === 0) continue
      const sysKWp = (count * opts.panelRatingWp) / 1000
      const orientation = panelOrientation(input.building, slope, opts.northOffset)
      const key = `${input.owner}:${slope.id}`
      const shading = opts.shadingByKey?.[key] ?? 1.0
      pending.push({
        key,
        ownerLabel: input.ownerLabel,
        slopeLabel: slope.label,
        panelCount: count,
        systemKWp: sysKWp,
        tiltDeg: orientation.tiltDeg,
        azimuthDeg: orientation.azimuthDeg,
        shadingFactor: shading,
        specificYieldKWhPerKWp: 0,    // filled in below
        annualKWh: 0,
        source: 'analytical',
        _orientation: orientation
      })
    }
  }

  // Resolve specific yields, slope by slope.
  for (const slot of pending) {
    if (opts.sourceMode === 'auto') {
      pvgisPromises.push((async () => {
        try {
          const sy = await fetchPvgisSpecificYield(
            opts.latitude, opts.longitude,
            slot._orientation.tiltDeg, slot._orientation.azimuthDeg
          )
          slot.specificYieldKWhPerKWp = sy
          slot.source = 'pvgis'
        } catch (err: any) {
          warnings.push(`PVGIS unavailable for ${slot.ownerLabel} · ${slot.slopeLabel} (${err?.message ?? err}); using analytical fallback.`)
          // Fall back to analytical for this slope.
          const slopeNormScene = rotateBuildingY(
            opts.inputs.find(i => slot.key.startsWith(i.owner + ':'))!.building,
            roofSlopes(opts.inputs.find(i => slot.key.startsWith(i.owner + ':'))!.building)
              .find(s => s.id === slot.key.split(':')[1])!.normal
          )
          slot.specificYieldKWhPerKWp = clearSkyAnnualGTI(
            opts.latitude, opts.longitude, opts.northOffset, slopeNormScene, year
          )
          slot.source = 'analytical'
        }
      })())
    } else {
      // Offline-only: skip PVGIS entirely.
      const inp = opts.inputs.find(i => slot.key.startsWith(i.owner + ':'))!
      const slope = roofSlopes(inp.building).find(s => s.id === slot.key.split(':')[1])!
      const slopeNormScene = rotateBuildingY(inp.building, slope.normal)
      slot.specificYieldKWhPerKWp = clearSkyAnnualGTI(
        opts.latitude, opts.longitude, opts.northOffset, slopeNormScene, year
      )
      slot.source = 'analytical'
    }
  }
  await Promise.all(pvgisPromises)

  // Apply shading + derate, sum totals.
  let totalKWp = 0
  let totalKWh = 0
  for (const slot of pending) {
    slot.annualKWh = slot.systemKWp * slot.specificYieldKWhPerKWp * slot.shadingFactor * deriveDerate
    totalKWp += slot.systemKWp
    totalKWh += slot.annualKWh
    sourcesUsed.add(slot.source)
    // Strip the orientation helper before exposing.
    perSlope.push({
      key: slot.key,
      ownerLabel: slot.ownerLabel,
      slopeLabel: slot.slopeLabel,
      panelCount: slot.panelCount,
      systemKWp: slot.systemKWp,
      tiltDeg: slot.tiltDeg,
      azimuthDeg: slot.azimuthDeg,
      shadingFactor: slot.shadingFactor,
      specificYieldKWhPerKWp: slot.specificYieldKWhPerKWp,
      annualKWh: slot.annualKWh,
      source: slot.source
    })
  }

  const source: PowerSourceUsed = sourcesUsed.size === 0
    ? 'analytical'
    : sourcesUsed.size === 1
      ? sourcesUsed.values().next().value as PowerSourceUsed
      : 'mixed'

  return {
    source,
    perSlope,
    totalKWp,
    totalKWh,
    warnings,
    durationMs: performance.now() - t0
  }
}
