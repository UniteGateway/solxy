import { defineStore } from 'pinia'
import { roofSlopes, type RoofSlope } from '../three/roofs'
import type { PowerSourceMode, PowerSourceUsed, SlopeYield } from '../three/power'

const PERSIST_KEYS = [
  'latitude',
  'longitude',
  'dayOfYear',
  'hour',
  'northOffset',
  'house',
  'garage',
  'garagePanels',
  'housePanels',
  'neighbors',
  'graphics',
  'theme',
  'showSunPath',
  'showSunRays',
  'panelRatingWp',
  'systemDeratePct',
  'powerSourceMode',
  'showOsmReference',
  'osmRadius'
] as const

export type Theme = 'light' | 'dark'

function detectTheme(): Theme {
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark'
  }
  return 'light'
}

const SAVE_DEBOUNCE_MS = 400

let loaded = false
let saveTimer: number | null = null

export type RidgeAxis = 'width' | 'depth'

export type RoofType =
  | 'flat'        // horizontal slab on top
  | 'gable'       // 2 slopes meeting at a central ridge
  | 'hip'         // 4 slopes; ridge runs short along one axis, ends taper to triangles
  | 'gambrel'     // barn — each side splits into a steep lower & shallow upper slope
  | 'skillion'    // single mono-pitched slope (lean-to)
  | 'saltbox'    // gable with the ridge offset off-centre (one long slope, one short)
  | 'butterfly'   // inverted V — eaves high on outside, ridge low in middle

// Discriminator between the original single-family building flavour and the
// apartment-block flavour that adds floors + per-floor balconies.
// Optional + missing = 'house' so existing configs upgrade silently.
export type BuildingType = 'house' | 'apartment'

// Which face of the building the balcony hangs off, in building-local coords.
//   +x face = the wall at x = +width/2 (sits at scene +X before rotation)
//   -x face = the wall at x = -width/2
//   +z face = the wall at z = +depth/2
//   -z face = the wall at z = -depth/2
export type BalconySide = '+x' | '-x' | '+z' | '-z'

export interface Balcony {
  id: string             // stable id for v-for keys and slope ids (`bal-<id>-f<floor>`)
  side: BalconySide      // which face it hangs off
  widthFrac: number      // 0..1, balcony length as a fraction of the face length
  offsetUFrac: number    // -1..1, centre of balcony along the face. 0 = centred. Bounded so the balcony stays on the face.
  depth: number          // cantilever projection from the wall, m
  railHeight: number     // height of the outer railing (vertical panel-mounting face), m
  floors?: number[]      // which floor indices (0 = ground) the balcony repeats on. Omitted = every floor.
}

export interface Building {
  /** When false the building is treated as deleted from the scene: no mesh,
   *  no panels, no shadow contribution, hidden from the sidebar/sheet. The
   *  data still lives here so a delete + add is undo-friendly during a
   *  session, but `addHouse()` / `addGarage()` reset to fresh defaults.
   *  Optional + missing = enabled, so existing configs upgrade silently. */
  enabled?: boolean
  /** 'house' (default, missing) or 'apartment'. Apartment-only fields below
   *  (floors, floorHeight, balconies) are ignored when kind = 'house'. */
  kind?: BuildingType
  width: number
  depth: number
  height: number // eaves height (top of walls); for butterfly this is the LOW (ridge) side. For apartments this is derived = floors × floorHeight.
  x: number
  z: number
  rotationY: number
  pitchDeg: number // primary roof pitch (degrees)
  overhang: number // horizontal overhang past walls
  ridgeAxis: RidgeAxis // along which axis the ridge / main slope runs
  roofType: RoofType
  // Per-type extras with sane defaults applied at consumption time.
  hipInset?: number              // hip: distance ridge end is pulled in from the gable end (m). Default = depth/4.
  gambrelBreak?: number          // gambrel: 0..1, fraction along v from eave to ridge where slope changes. Default 0.5.
  gambrelUpperPitchDeg?: number  // gambrel: pitch of the upper (shallow) panel. Default = pitchDeg / 2.
  saltboxOffset?: number         // saltbox: -0.5..0.5, ridge offset as fraction of span. Default 0.2.
  // Apartment-only:
  floors?: number                // number of stacked floors
  floorHeight?: number           // height of one floor, m
  balconies?: Balcony[]          // configurable balconies; can sit on any of the 4 faces
}

// Sensible apartment defaults applied at read time so old configs and
// freshly-toggled buildings don't need their writer to also know to fill these.
export const APARTMENT_DEFAULT_FLOORS = 4
export const APARTMENT_DEFAULT_FLOOR_HEIGHT = 2.8

export function apartmentFloors(b: Building): number {
  return Math.max(1, Math.round(b.floors ?? APARTMENT_DEFAULT_FLOORS))
}
export function apartmentFloorHeight(b: Building): number {
  return Math.max(2.0, b.floorHeight ?? APARTMENT_DEFAULT_FLOOR_HEIGHT)
}
export function apartmentTotalHeight(b: Building): number {
  return apartmentFloors(b) * apartmentFloorHeight(b)
}
export function isApartment(b: Building): boolean {
  return b.kind === 'apartment'
}

let balconySeq = 0
export function makeBalcony(overrides: Partial<Balcony> = {}): Balcony {
  balconySeq++
  return {
    id: `b${Date.now().toString(36)}-${balconySeq}`,
    side: '+z',
    widthFrac: 0.7,
    offsetUFrac: 0,
    depth: 1.5,
    railHeight: 1.1,
    ...overrides
  }
}

/** True if the building should be rendered / considered. */
export function isBuildingActive(b: Building | null | undefined): boolean {
  return !!b && b.enabled !== false
}

export interface Neighbor {
  id: string         // stable id for v-for keys
  name: string       // user-facing label
  house: Building
  hasGarage: boolean
  garage: Building   // kept around even when hasGarage=false so toggling preserves edits
}

export interface PanelArray {
  enabled: boolean
  panelWidth: number
  panelHeight: number
  rows: number
  cols: number
  groupRows: number
  groupCols: number
  panelGap: number
  groupGap: number
  offsetU: number
  offsetV: number
  rotX: number
  rotY: number
  rotZ: number
  pivotX: number
  pivotY: number
  pivotZ: number
  // Extra distance (m) to lift the whole array along the slope normal —
  // used to simulate ground-mount scaffolding / standoffs above the roof.
  // Stacks on top of the automatic clearance the geometry already adds.
  mountLift: number
  trackSun: boolean
}

// Panel arrays per slope of a building. `bySlope` is keyed by the slope id
// returned from `roofSlopes(building)` (e.g. 'a', 'b', 'main-a', 'lower-a').
// Slopes that aren't keyed here render no panels; orphan keys (from a roof
// type the user has since switched away from) are simply ignored.
export interface BuildingPanels {
  enabled: boolean
  bySlope: Record<string, PanelArray>
}

export function defaultPanelArray(enabled = true): PanelArray {
  return {
    enabled,
    panelWidth: 1.7,
    panelHeight: 1.0,
    rows: 2,
    cols: 3,
    groupRows: 1,
    groupCols: 2,
    panelGap: 0.02,
    groupGap: 0.1,
    offsetU: 0,
    offsetV: 0.3,
    rotX: 0,
    rotY: 0,
    rotZ: 0,
    pivotX: 0,
    pivotY: 0,
    pivotZ: 0,
    mountLift: 0,
    trackSun: false
  }
}

export function defaultBuildingPanels(): BuildingPanels {
  return { enabled: false, bySlope: {} }
}

// Default rotY for a freshly-created panel array on `slope`. Aligns the
// panel's long edge with what's typically the most useful direction:
//
//   • Pitched roofs → long edge runs DOWN THE SLOPE (parallel to vAxis).
//     Default panels sit "landscape" with long edge along uAxis (the
//     ridge), so we yaw 90° to put it along vAxis instead.
//   • Flat roofs    → long edge runs PERPENDICULAR to the building's
//     longer footprint side, so the panels read as rows across the
//     short dimension of the building. uAxis is along width, vAxis
//     along depth, so 90° when width >= depth, 0° otherwise.
//   • Balcony faces → vertical, normal pointing outward. Long edge along
//     uAxis (horizontal) so the panel sits landscape against the rail.
export function defaultPanelRotY(b: Building, slope: RoofSlope): number {
  if (slope.id.startsWith('bal-')) return 0
  if (b.roofType === 'flat') {
    return b.width >= b.depth ? 90 : 0
  }
  return 90
}

// Slope-aware factory: same defaults as `defaultPanelArray` but with the
// initial yaw and layout chosen for that specific (building, slope) pair.
// For balcony faces we override the grid layout to a single row of panels
// sized to fit the typical 1.1 m railing height.
export function defaultPanelArrayForSlope(b: Building, slope: RoofSlope, enabled = true): PanelArray {
  const base = { ...defaultPanelArray(enabled), rotY: defaultPanelRotY(b, slope) }
  if (slope.id.startsWith('bal-')) {
    return {
      ...base,
      panelWidth: 1.0,
      panelHeight: 0.9,
      rows: 1,
      cols: Math.max(1, Math.floor((slope.uHalfLen * 2) / 1.1)),
      groupRows: 1,
      groupCols: 1,
      panelGap: 0.02,
      groupGap: 0.05,
      offsetU: 0,
      // Vertical face is centred: layout assumes v=0 at the top edge and
      // panels extend downward. Offset 0 places them at the top of the rail.
      offsetV: 0
    }
  }
  return base
}

// The scene-shaped subset of the store: location, time, buildings, panels,
// neighbours. Excludes UI/preference state (theme, graphics toggles,
// analysis overlays) so "New scene" can wipe geometry without nuking the
// user's display preferences. Used for both the store's initial state and
// the `resetScene()` action — single source of truth.
export function defaultSceneState() {
  const garage: Building = {
    enabled: true,
    width: 6, depth: 5, height: 3,
    x: 9, z: 2, rotationY: 0,
    pitchDeg: 15, overhang: 0.4,
    ridgeAxis: 'width' as RidgeAxis,
    roofType: 'flat' as RoofType
  }
  const house: Building = {
    enabled: true,
    width: 10, depth: 8, height: 6,
    x: 0, z: 0, rotationY: 0,
    pitchDeg: 35, overhang: 0.5,
    ridgeAxis: 'width' as RidgeAxis,
    roofType: 'gable' as RoofType
  }
  // Slope-aware factories pick the right initial yaw for each geometry:
  // flat garage roof → single 'top' slope; gable house roof → slope 'a'
  // (the +z-facing pitch with the default rotation).
  const garageTop = roofSlopes(garage).find(s => s.id === 'top')!
  const houseSlopeA = roofSlopes(house).find(s => s.id === 'a')!
  return {
    latitude: 47.4979,
    longitude: 19.0402,
    dayOfYear: 172, // ~summer solstice
    hour: 12,
    northOffset: 0,
    house,
    garage,
    neighbors: [] as Neighbor[],
    garagePanels: {
      enabled: true,
      bySlope: { top: seedGaragePanels(garage, garageTop) }
    } as BuildingPanels,
    housePanels: {
      enabled: true,
      bySlope: { a: seedHousePanels(house, houseSlopeA) }
    } as BuildingPanels
  }
}

// Seed panel arrays sized to fit the default building dimensions:
//   • House gable slope (~11m × ~5.5m): a 9×3 grid (9 along the ridge, 3 down).
//   • Garage flat roof (6m × 5m): a 5×2 grid.
// Both flatten the grouping so the layout reads as a single clean grid
// rather than the default 2-panel-pair pattern.
function seedHousePanels(b: Building, slope: RoofSlope): PanelArray {
  return {
    ...defaultPanelArrayForSlope(b, slope),
    rows: 3,
    cols: 9,
    groupRows: 1,
    groupCols: 1,
    offsetV: 0.1   // small clearance from ridge so 5.3m extent centers on 5.49m slope
  }
}
function seedGaragePanels(b: Building, slope: RoofSlope): PanelArray {
  return {
    ...defaultPanelArrayForSlope(b, slope),
    rows: 2,
    cols: 5,
    groupRows: 1,
    groupCols: 1,
    offsetV: 0     // flat roof is centered; no offset needed
  }
}

// Keys included in the "is the scene modified?" check + reset. Mirrors
// the keys returned by defaultSceneState().
const SCENE_KEYS = [
  'latitude', 'longitude', 'dayOfYear', 'hour', 'northOffset',
  'house', 'garage', 'neighbors', 'garagePanels', 'housePanels'
] as const

// Stable JSON for deep equality — sorts object keys at every level so
// `{a:1,b:2}` and `{b:2,a:1}` compare equal (deepMergeInto in applyConfig
// can reorder keys vs the store's insertion order otherwise).
function stableStringify(v: unknown): string {
  return JSON.stringify(v, (_k, value) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const sorted: Record<string, unknown> = {}
      for (const k of Object.keys(value).sort()) {
        sorted[k] = (value as Record<string, unknown>)[k]
      }
      return sorted
    }
    return value
  })
}

export function isSceneModified(store: SceneStore): boolean {
  const defaults = defaultSceneState() as unknown as Record<string, unknown>
  const state = store.$state as unknown as Record<string, unknown>
  for (const k of SCENE_KEYS) {
    if (stableStringify(state[k]) !== stableStringify(defaults[k])) return true
  }
  return false
}

export const useSceneStore = defineStore('scene', {
  state: () => ({
    // UI: theme persists with the rest of the config
    theme: detectTheme() as Theme,

    // OSM reference overlay — Overpass roads laid over the curved ground
    // around the property to make north-offset rotation legible.
    showOsmReference: false,
    osmRadius: 200, // meters around lat/lng to fetch + render
    osmStatus: 'idle' as 'idle' | 'loading' | 'done' | 'error',
    osmError: '' as string,

    // Analysis overlays
    showSunPath: false,
    showSunRays: true,
    showShadingMap: false,
    shadingStatus: 'idle' as 'idle' | 'computing' | 'done',
    shadingMs: 0,
    shadingStale: true,
    computeShadingRequest: 0,
    resetCameraRequest: 0,

    // Power yield estimate
    panelRatingWp: 400,
    systemDeratePct: 85,
    powerSourceMode: 'auto' as PowerSourceMode,
    powerStatus: 'idle' as 'idle' | 'computing' | 'done' | 'error',
    powerError: '' as string,
    powerStale: true,
    powerWarnings: [] as string[],
    powerSourceUsed: '' as PowerSourceUsed | '',
    powerTotalKWp: 0,
    powerTotalKWh: 0,
    powerPerSlope: [] as SlopeYield[],
    computePowerRequest: 0,
    // Cached per-slope shading scores from the most recent shading run; the
    // power compute reads them. Keys are `${owner}:${slope.id}`.
    shadingScoresByKey: {} as Record<string, number>,

    // Graphics toggles persisted server-side so they ride along with the rest
    // of the scene config (and survive Capacitor's localStorage path).
    graphics: {
      cellShading: true,
      outlines: true
    },

    // Scene geometry / location / time / panels / neighbours — sourced from
    // defaultSceneState() so resetScene() can spread the same defaults back.
    ...defaultSceneState()
  }),
  getters: {
    // The slider value (state.hour) means "local civil time at the simulated location",
    // not the user's system local time. We approximate the location's UTC offset from
    // longitude (rounded to whole hours) — accurate to ~1h, ignores DST and political
    // timezone boundaries, which is fine for a personal solar sim and works regardless
    // of where the user themselves is sitting.
    date(state): Date {
      const year = new Date().getFullYear()
      const tzOffsetHours = Math.round(state.longitude / 15)
      const ms = Date.UTC(year, 0, 1)
        + (state.dayOfYear - 1) * 86400000
        + (state.hour - tzOffsetHours) * 3600000
      return new Date(ms)
    }
  },
  actions: {
    // Mark the main house / garage as deleted from the scene. Their panels
    // are also flagged disabled so a stray sun-tracking watch doesn't keep
    // updating rotations on a hidden building.
    deleteHouse() {
      this.house.enabled = false
      this.housePanels.enabled = false
    },
    deleteGarage() {
      this.garage.enabled = false
      this.garagePanels.enabled = false
    },
    // Bring the deleted building back. Always reset to the standard defaults
    // so "delete + add" gives a clean slate (the user explicitly asked for
    // this — they want to wipe and start over, not undo).
    addHouse() {
      const house: Building = {
        enabled: true,
        width: 10, depth: 8, height: 6,
        x: 0, z: 0, rotationY: 0,
        pitchDeg: 35, overhang: 0.5,
        ridgeAxis: 'width', roofType: 'gable'
      }
      const slopeA = roofSlopes(house).find(s => s.id === 'a')!
      this.house = house
      this.housePanels = {
        enabled: true,
        bySlope: { a: seedHousePanels(house, slopeA) }
      }
    },
    addGarage() {
      const garage: Building = {
        enabled: true,
        width: 6, depth: 5, height: 3,
        x: 9, z: 2, rotationY: 0,
        pitchDeg: 15, overhang: 0.4,
        ridgeAxis: 'width', roofType: 'flat'
      }
      const top = roofSlopes(garage).find(s => s.id === 'top')!
      this.garage = garage
      this.garagePanels = {
        enabled: true,
        bySlope: { top: seedGaragePanels(garage, top) }
      }
    },
    // Apartment variant of addHouse — installs a multi-floor block with
    // one balcony seeded on the south face in the house slot. Resets
    // housePanels to a clean state so the slot picker shows the freshly
    // available balcony faces.
    addApartment() {
      this.house = defaultApartmentBuilding({ enabled: true, x: 0, z: 0 })
      this.housePanels = { enabled: false, bySlope: {} }
    },
    // Wipe the scene back to factory defaults — same data the store
    // initialised with. Leaves UI prefs (theme, graphics, analysis
    // overlays) alone so the user keeps their display setup.
    resetScene() {
      Object.assign(this.$state, defaultSceneState())
      // Reset shading-map state since geometry just changed.
      this.shadingStatus = 'idle'
      this.shadingStale = true
      this.showShadingMap = false
    }
  }
})

export type SceneStore = ReturnType<typeof useSceneStore>

export function defaultBuilding(overrides: Partial<Building> = {}): Building {
  return {
    kind: 'house',
    width: 8,
    depth: 6,
    height: 5,
    x: 0,
    z: 0,
    rotationY: 0,
    pitchDeg: 30,
    overhang: 0.4,
    ridgeAxis: 'width',
    roofType: 'gable',
    ...overrides
  }
}

// Apartment-flavoured building default — flat roof, multi-floor, one balcony
// on the south face as a starting point. Total height is derived from
// floors × floorHeight at consumption time (see apartmentTotalHeight).
export function defaultApartmentBuilding(overrides: Partial<Building> = {}): Building {
  const floors = overrides.floors ?? APARTMENT_DEFAULT_FLOORS
  const floorHeight = overrides.floorHeight ?? APARTMENT_DEFAULT_FLOOR_HEIGHT
  return {
    kind: 'apartment',
    width: 14,
    depth: 10,
    height: floors * floorHeight,
    x: 0,
    z: 0,
    rotationY: 0,
    pitchDeg: 0,
    overhang: 0,
    ridgeAxis: 'width',
    roofType: 'flat',
    floors,
    floorHeight,
    balconies: [makeBalcony({ side: '-z' })],
    ...overrides
  }
}

let neighborSeq = 0
export function makeNeighbor(overrides: Partial<Neighbor> = {}): Neighbor {
  neighborSeq++
  return {
    id: `n${Date.now().toString(36)}-${neighborSeq}`,
    name: `Neighbor ${neighborSeq}`,
    house: defaultBuilding({ x: -12, z: 0 }),
    hasGarage: false,
    garage: defaultBuilding({ width: 5, depth: 4, height: 3, pitchDeg: 15, x: -12, z: 6 }),
    ...overrides
  }
}

// ───── Persistence adapters ──────────────────────────────────────────────
// The same source builds two ways:
//   • `npm run dev`           → Vite plugin exposes /api/config (file on disk).
//   • static / Capacitor APK  → no /api/config; fall back to localStorage.
// The adapter is picked once at startup by feature-detecting the endpoint
// (and short-circuiting to localStorage when running inside Capacitor).

interface ConfigAdapter {
  kind: 'server' | 'local'
  load(): Promise<Record<string, unknown> | null>
  save(snapshot: Record<string, unknown>): Promise<void>
}

const LOCAL_KEY = 'solix.config'

const localAdapter: ConfigAdapter = {
  kind: 'local',
  async load() {
    try {
      const raw = localStorage.getItem(LOCAL_KEY)
      return raw ? JSON.parse(raw) : null
    } catch (err) {
      console.warn('[solix] localStorage load failed', err)
      return null
    }
  },
  async save(snapshot) {
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify(snapshot))
    } catch (err) {
      console.warn('[solix] localStorage save failed', err)
    }
  }
}

const serverAdapter: ConfigAdapter = {
  kind: 'server',
  async load() {
    const res = await fetch('/api/config')
    if (!res.ok) throw new Error(`/api/config → ${res.status}`)
    return await res.json()
  },
  async save(snapshot) {
    await fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(snapshot)
    })
  }
}

let adapter: ConfigAdapter = localAdapter

async function pickAdapter(): Promise<ConfigAdapter> {
  // Inside a Capacitor native shell there's no dev server — go straight to local.
  if ((window as any).Capacitor?.isNativePlatform?.()) return localAdapter
  // Probe the dev-server endpoint with a short timeout. If it answers, use it.
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 1500)
    const res = await fetch('/api/config', { signal: ctrl.signal })
    clearTimeout(timer)
    if (res.ok) return serverAdapter
  } catch { /* fall through */ }
  return localAdapter
}

// Recursive merge of incoming-into-target for nested plain objects. We can't
// use Object.assign at the top level because nested objects (e.g. housePanels
// → sideA / sideB) need to keep the reactive identity Pinia gave them — we
// just want to overwrite their primitive fields, not swap the whole reference.
function deepMergeInto(target: any, source: any): void {
  if (!source || typeof source !== 'object') return
  for (const key of Object.keys(source)) {
    const sv = source[key]
    const tv = target[key]
    if (
      sv && typeof sv === 'object' && !Array.isArray(sv) &&
      tv && typeof tv === 'object' && !Array.isArray(tv)
    ) {
      deepMergeInto(tv, sv)
    } else {
      target[key] = sv
    }
  }
}

// Convert any legacy panel shape into the new BuildingPanels { enabled, bySlope }.
// Inputs we can see in the wild:
//   • a bare PanelArray (with `slopeSide`)        ← oldest schema, top-level `panels`
//   • { enabled, sideA, sideB }                    ← previous schema, top-level `housePanels`
//   • already a BuildingPanels                     ← new schema, no migration needed
// Spread defaults under any incoming PanelArray so newly-added fields
// (e.g. mountLift) end up populated even when the loaded config predates
// them. Loader values override defaults.
function normalizePanelArray(p: any): any {
  if (!p || typeof p !== 'object') return p
  return { ...defaultPanelArray(), ...p }
}
function normalizeBySlope(by: any): any {
  if (!by || typeof by !== 'object') return by
  const out: Record<string, any> = {}
  for (const k of Object.keys(by)) out[k] = normalizePanelArray(by[k])
  return out
}

function migrateBuildingPanels(legacy: any): any {
  if (!legacy || typeof legacy !== 'object') return legacy
  if (legacy.bySlope) return { ...legacy, bySlope: normalizeBySlope(legacy.bySlope) }
  if ('sideA' in legacy || 'sideB' in legacy) {
    const bySlope: Record<string, any> = {}
    if (legacy.sideA) {
      const { slopeSide: _a, ...rest } = legacy.sideA
      bySlope.a = normalizePanelArray(rest)
    }
    if (legacy.sideB) {
      const { slopeSide: _b, ...rest } = legacy.sideB
      bySlope.b = normalizePanelArray(rest)
    }
    return { enabled: !!legacy.enabled, bySlope }
  }
  if ('panelWidth' in legacy) {
    // bare PanelArray; map to whichever side its slopeSide pointed at.
    const { slopeSide, ...rest } = legacy
    const id = slopeSide === -1 ? 'b' : 'a'
    return { enabled: true, bySlope: { [id]: normalizePanelArray(rest) } }
  }
  return legacy
}

// Legacy hasRoof boolean → roofType enum, and default the new `kind` field
// to 'house' so configs predating the apartment feature load cleanly.
function migrateBuilding(b: any): any {
  if (!b || typeof b !== 'object') return b
  if (!b.roofType && 'hasRoof' in b) {
    b = { ...b, roofType: b.hasRoof ? 'gable' : 'flat' }
    delete b.hasRoof
  }
  if (!('kind' in b) || b.kind == null) {
    b = { ...b, kind: 'house' as BuildingType }
  }
  return b
}

// Snapshot of every persisted slice — same payload the autosaver pushes to
// the server / localStorage adapter. Exposed so the UI can offer a
// "Save config to file" action.
export function serializeConfig(store: SceneStore): Record<string, unknown> {
  const snapshot: Record<string, unknown> = {}
  for (const k of PERSIST_KEYS) snapshot[k] = (store.$state as any)[k]
  return snapshot
}

// Apply a parsed config payload onto the store, with the same legacy
// migrations the loader uses. Exported so the UI can call it after the user
// imports a config file.
export function applyConfig(store: SceneStore, data: Record<string, unknown>): void {
  // Legacy migration: top-level `panels` predates `garagePanels`.
  if (data.panels && !data.garagePanels) {
    data.garagePanels = data.panels
  }
  // Coerce any legacy panel + building shapes into the new schemas.
  if (data.house) data.house = migrateBuilding(data.house)
  if (data.garage) data.garage = migrateBuilding(data.garage)
  if (Array.isArray(data.neighbors)) {
    data.neighbors = (data.neighbors as any[]).map(n => ({
      ...n,
      house: migrateBuilding(n.house),
      garage: migrateBuilding(n.garage)
    }))
  }
  if (data.garagePanels) data.garagePanels = migrateBuildingPanels(data.garagePanels)
  if (data.housePanels) data.housePanels = migrateBuildingPanels(data.housePanels)
  store.$patch((s: any) => {
    for (const k of PERSIST_KEYS) {
      const incoming = data[k]
      if (incoming === undefined) continue
      const current = s[k]
      if (
        current && typeof current === 'object' && !Array.isArray(current) &&
        incoming && typeof incoming === 'object' && !Array.isArray(incoming)
      ) {
        deepMergeInto(current, incoming)
      } else {
        s[k] = incoming
      }
    }
  })
}

export async function loadConfig(store: SceneStore): Promise<void> {
  try {
    adapter = await pickAdapter()
    console.info(`[solix] config adapter: ${adapter.kind}`)
    const data = await adapter.load()
    if (data) applyConfig(store, data)
  } catch (err) {
    console.warn('[solix] config load failed', err)
  } finally {
    loaded = true
  }
}

export function attachAutosave(store: SceneStore): void {
  store.$subscribe(() => {
    if (!loaded) return
    if (saveTimer !== null) clearTimeout(saveTimer)
    saveTimer = window.setTimeout(() => {
      const snapshot: Record<string, unknown> = {}
      for (const k of PERSIST_KEYS) snapshot[k] = (store.$state as any)[k]
      adapter.save(snapshot).catch((err) => console.warn('[solix] config save failed', err))
    }, SAVE_DEBOUNCE_MS)
  })
}
