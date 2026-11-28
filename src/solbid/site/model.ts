// Site layout data (saved on the project). Everything here is entered or drawn by the user, or comes from a named
// source (OpenStreetMap, Google Solar API) that the user has confirmed. Computed results are stored with their source.
import type { LatLng } from './geometry'

export type SectionKind = 'flat' | 'shed' | 'pitched' | 'ground'
export type MountMode = 'tilted' | 'east_west' | 'flush'
export type RoofSource = 'osm' | 'google_solar' | 'google_mask' | 'drawn'

export const SECTION_KINDS: Record<SectionKind, { label: string; mount: MountMode; tiltDeg: number; pitchDeg: number; heightM: number; setbackM: number }> = {
  // Defaults are starting points shown in the form, never measurements.
  flat: { label: 'Flat RCC roof', mount: 'tilted', tiltDeg: 10, pitchDeg: 0, heightM: 10, setbackM: 1 },
  shed: { label: 'Industrial metal shed (one slope)', mount: 'flush', tiltDeg: 0, pitchDeg: 5, heightM: 8, setbackM: 0.6 },
  pitched: { label: 'Sloped residential roof (one slope)', mount: 'flush', tiltDeg: 0, pitchDeg: 25, heightM: 6, setbackM: 0.5 },
  ground: { label: 'Ground-mounted', mount: 'tilted', tiltDeg: 15, pitchDeg: 0, heightM: 0, setbackM: 3 },
}
export const MOUNT_MODES: Record<MountMode, string> = { tilted: 'Tilted rows facing the equator', east_west: 'East–west back-to-back', flush: 'Flush with the roof slope' }

export interface RoofSection {
  id: string
  name: string
  outline: LatLng[]          // plan outline as seen from above
  kind: SectionKind
  heightM: number            // eave / parapet height above ground (for 3D and shading)
  pitchDeg: number           // roof slope (0 for flat roofs and ground)
  facingDeg: number          // compass direction the slope faces (downhill); used for sloped roofs
  setbackM: number           // edge setback
  mount: MountMode
  tiltDeg: number            // module tilt for tilted / east–west mounting
  rowBearingDeg?: number     // rows' compass bearing; undefined = automatic
  source: RoofSource
  confirmed: boolean         // the user confirmed this is the customer's property / roof
  heightSource?: 'manual' | 'google_dsm'
}

export type ObstructionKind = 'water_tank' | 'lift_room' | 'staircase' | 'hvac' | 'ventilation' | 'skylight' | 'tree' | 'nearby_building' | 'existing_solar' | 'walkway' | 'maintenance_access' | 'other'
// Default clearances are common practice for access and shading; the user edits them per obstruction.
export const OBSTRUCTIONS: Record<ObstructionKind, { label: string; clearanceM: number; heightM?: number; casts: boolean }> = {
  water_tank: { label: 'Water tank', clearanceM: 0.6, heightM: 1.5, casts: true },
  lift_room: { label: 'Lift room', clearanceM: 1, heightM: 3, casts: true },
  staircase: { label: 'Staircase room', clearanceM: 1, heightM: 3, casts: true },
  hvac: { label: 'HVAC equipment', clearanceM: 1, heightM: 1.5, casts: true },
  ventilation: { label: 'Ventilation / turbo vent', clearanceM: 0.5, heightM: 0.6, casts: false },
  skylight: { label: 'Skylight', clearanceM: 0.3, casts: false },
  tree: { label: 'Tree', clearanceM: 0, heightM: 8, casts: true },
  nearby_building: { label: 'Nearby building', clearanceM: 0, heightM: 12, casts: true },
  existing_solar: { label: 'Existing solar panels', clearanceM: 0.3, casts: false },
  walkway: { label: 'Walkway', clearanceM: 0, casts: false },
  maintenance_access: { label: 'Maintenance access', clearanceM: 0, casts: false },
  other: { label: 'Other obstruction', clearanceM: 0.5, casts: false },
}
export interface Obstruction { id: string; kind: ObstructionKind; outline: LatLng[]; clearanceM: number; heightM?: number }

export interface ModuleSpec { id?: string; name: string; wp: number; lengthM: number; widthM: number; illustrative?: boolean }
export interface CustomPanel { id: string; sectionId: string; center: LatLng; bearingDeg: number; back?: boolean }

export interface SectionResult { id: string; grossAreaM2: number; slopeAreaM2: number; excludedAreaM2: number; usableAreaM2: number; panelCount: number; dcKWp: number }
export interface SiteResults {
  grossAreaM2: number; excludedAreaM2: number; usableAreaM2: number
  panelCount: number; moduleWp: number; dcKWp: number
  annualKWh?: number; specificYield?: number; monthlyKWh?: number[]; exposureKWhM2?: number
  yieldSource?: 'pvgis' | 'clear-sky'; deratePct?: number
  perSection: SectionResult[]
  computedAt: string
}
export interface GoogleReference {
  quality: string; imageryDate?: string; roofAreaM2?: number; maxPanels?: number; panelCapacityW?: number
  maxSunshineHoursPerYear?: number; segments: number; bestConfigKWh?: number; bestConfigPanels?: number; fetchedAt: string
}

export interface SiteLayout {
  version: 2
  sections: RoofSection[]
  obstructions: Obstruction[]
  module: ModuleSpec
  portrait: boolean
  rowGapAuto: boolean
  rowGapM: number
  colGapM: number
  corridorEvery: number      // maintenance corridor after every N rows (0 = none)
  corridorM: number
  removed: string[]          // `${sectionId}/${gridKey}` of auto-placed modules the user deleted
  custom: CustomPanel[]      // modules the user added, moved or rotated
  units: 'metric' | 'imperial'
  deratePct: number          // system losses applied to generation (inverter, wiring, temperature, soiling)
  placed: boolean
  results?: SiteResults
  google?: GoogleReference
}

export const uid = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`).slice(0, 12)

/** Module defaults: a typical 144 half-cell size, marked illustrative until the user picks a datasheet-verified module. */
export const DEFAULT_MODULE: ModuleSpec = { name: 'Typical 550 Wp module (illustrative)', wp: 550, lengthM: 2.278, widthM: 1.134, illustrative: true }

export function newSection(kind: SectionKind, outline: LatLng[], source: RoofSource, n: number): RoofSection {
  const d = SECTION_KINDS[kind]
  return { id: uid(), name: `Roof ${n}`, outline, kind, heightM: d.heightM, pitchDeg: d.pitchDeg, facingDeg: 180, setbackM: d.setbackM, mount: d.mount, tiltDeg: d.tiltDeg, source, confirmed: source === 'drawn', heightSource: 'manual' }
}

export function emptyLayout(): SiteLayout {
  return { version: 2, sections: [], obstructions: [], module: { ...DEFAULT_MODULE }, portrait: false, rowGapAuto: true, rowGapM: 0.5, colGapM: 0.02, corridorEvery: 0, corridorM: 1,
    removed: [], custom: [], units: 'metric', deratePct: 85, placed: false }
}

/** Kind for a project's site type (first roof drawn on a new project). */
export const kindForSite = (siteType: string): SectionKind => (siteType === 'industrial_shed' ? 'shed' : siteType === 'ground_mount' ? 'ground' : 'flat')

/** Upgrades a layout saved by the first site workspace (single roof) to the multi-section format. */
export function migrateSite(raw: unknown, siteType = 'rcc_roof'): SiteLayout | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, any>
  if (r.version === 2) return { ...emptyLayout(), ...r } as SiteLayout
  if (!Array.isArray(r.roof)) return undefined
  const L = emptyLayout()
  const kind = kindForSite(siteType)
  if (r.roof.length >= 3) {
    const s = newSection(kind, r.roof, r.roofSource === 'google_solar' ? 'google_solar' : r.roofSource === 'osm' ? 'osm' : 'drawn', 1)
    s.setbackM = r.setbackM ?? s.setbackM
    if (kind === 'shed') s.pitchDeg = r.tiltDeg ?? s.pitchDeg; else s.tiltDeg = r.tiltDeg ?? s.tiltDeg
    s.confirmed = true
    L.sections.push(s)
  }
  L.obstructions = (r.obstacles ?? []).filter((o: LatLng[]) => o.length >= 3).map((o: LatLng[]) => ({ id: uid(), kind: 'other' as const, outline: o, clearanceM: 0 }))
  if (r.module) L.module = { name: `${r.module.wp} Wp module`, wp: r.module.wp, lengthM: r.module.lengthM, widthM: r.module.widthM }
  L.portrait = !!r.module?.portrait
  L.placed = !!r.results
  return L
}

// Units: stored in metres; displayed in the user's choice.
const FT = 3.28084
export const fmtLen = (m: number, u: SiteLayout['units']) => (u === 'imperial' ? `${(m * FT).toFixed(1)} ft` : `${m.toFixed(m < 10 ? 2 : 1)} m`)
export const fmtArea = (m2: number, u: SiteLayout['units']) => (u === 'imperial' ? `${Math.round(m2 * FT * FT).toLocaleString('en-IN')} ft²` : `${Math.round(m2).toLocaleString('en-IN')} m²`)
