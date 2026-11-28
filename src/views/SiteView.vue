<script setup lang="ts">
// Site workspace: find the roof on a map, trace or detect its outline, mark obstacles, place modules automatically and
// read the rooftop analysis — then hand the layout to the 3D designer. Every figure is computed from the outline;
// annual generation is a labelled estimate before shading.
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useProjectsStore } from '../stores/projects'
import { serializeConfig, useSceneStore } from '../stores/scene'
import { SITE_TYPES, type Project, type SiteLayout, type SiteType } from '../solbid/types'
import { fmtKWh, fmtKWp } from '../solbid/format'
import { geocodeAddress } from '../services/location'
import { FEATURES } from '../config/features'
import { area, bearingOf, centroidLL, insetPolygon, interRowGap, minBoundingRect, placeModules, projector, type LatLng, type Poly } from '../solbid/site/geometry'
import { detectFromOsm } from '../solbid/site/footprint'
import { estimateYield, type YieldEstimate } from '../solbid/site/yield'
import { sceneFromSite } from '../solbid/site/toScene'
import { GOOGLE_MAPS_KEY, googleSatelliteLayer, osmLayer } from '../solbid/site/tiles'

const props = defineProps<{ id: string }>()
const projects = useProjectsStore()
const scene = useSceneStore()
const router = useRouter()
const project = ref<Project | undefined>()
const state = ref<'loading' | 'ready' | 'missing'>('loading')
const saved = ref<'saved' | 'saving' | 'error'>('saved')
const notice = ref<{ kind: 'info' | 'warn' | 'error'; text: string } | null>(null)
const busy = ref('')
const mapEl = ref<HTMLDivElement | null>(null)
const map = shallowRef<L.Map>()
const baseMap = ref<'satellite' | 'street'>('street')
const panelOpen = ref(typeof window !== 'undefined' && window.innerWidth > 900)

// Module defaults are a typical 144-half-cell module; the user edits them to the chosen datasheet.
const TILT_DEFAULT: Record<SiteType, number> = { rcc_roof: 10, industrial_shed: 5, ground_mount: 15 }
const HEIGHT_DEFAULT: Record<SiteType, number> = { rcc_roof: 10, industrial_shed: 8, ground_mount: 0.3 }
const s = reactive({
  roof: [] as LatLng[],
  obstacles: [] as LatLng[][],
  roofSource: 'drawn' as SiteLayout['roofSource'],
  setbackM: 1,
  module: { wp: 550, lengthM: 2.278, widthM: 1.134, portrait: false },
  tiltDeg: 10,
  rowBearingAuto: true,
  rowBearingDeg: 90,
  rowGapAuto: true,
  rowGapM: 0,
  colGapM: 0.02,
  heightM: 10,
  placed: false,
})
const mode = ref<'idle' | 'roof' | 'obstacle' | 'edit'>('idle')
const draft = ref<LatLng[]>([])
const solarRef = ref<null | { quality: string; imageryDate?: string; roofAreaM2?: number; maxPanels?: number; panelCapacityW?: number; segments: number }>(null)
const yieldEst = ref<YieldEstimate | null>(null)
const yieldBusy = ref(false)
const query = ref('')

const siteType = computed<SiteType>(() => project.value?.siteType ?? 'rcc_roof')
const shed = computed(() => siteType.value === 'industrial_shed')
const origin = computed<LatLng | null>(() => (s.roof.length >= 3 ? centroidLL(s.roof) : null))
const proj = computed(() => (origin.value ? projector(origin.value) : null))
const roofXY = computed<Poly>(() => (proj.value ? s.roof.map(proj.value.toXY) : []))
const obstaclesXY = computed<Poly[]>(() => (proj.value ? s.obstacles.filter((o) => o.length >= 3).map((o) => o.map(proj.value!.toXY)) : []))
const mbr = computed(() => (roofXY.value.length >= 3 ? minBoundingRect(roofXY.value) : null))
const autoBearing = computed(() => (mbr.value ? Math.round(bearingOf(mbr.value.angle) * 10) / 10 : 90))
const rowBearing = computed(() => (s.rowBearingAuto ? autoBearing.value : s.rowBearingDeg))
const rowAngle = computed(() => ((90 - rowBearing.value) * Math.PI) / 180)
const upTilt = computed(() => (s.module.portrait ? s.module.lengthM : s.module.widthM))
const mountTilt = computed(() => s.tiltDeg) // shed: roof pitch (modules flush); RCC / ground: mounting-structure tilt
const autoRowGap = computed(() => (shed.value ? 0.02 : Math.max(0.02, interRowGap(origin.value?.lat ?? project.value?.latitude ?? 20, mountTilt.value, upTilt.value))))
const rowGap = computed(() => (s.rowGapAuto ? autoRowGap.value : s.rowGapM))
const usableXY = computed<Poly>(() => (roofXY.value.length >= 3 ? insetPolygon(roofXY.value, s.setbackM) : []))
const modules = computed<Poly[]>(() => {
  if (!s.placed || usableXY.value.length < 3) return []
  return placeModules({ usable: usableXY.value, obstacles: obstaclesXY.value, moduleLength: s.module.lengthM, moduleWidth: s.module.widthM, portrait: s.module.portrait,
    tiltDeg: mountTilt.value, rowAngle: rowAngle.value, rowGap: rowGap.value, colGap: s.colGapM })
})
const obstacleArea = computed(() => obstaclesXY.value.reduce((a, o) => a + area(o), 0))
const roofArea = computed(() => (roofXY.value.length >= 3 ? area(roofXY.value) : 0))
const usableArea = computed(() => Math.max(0, (usableXY.value.length >= 3 ? area(usableXY.value) : 0) - obstacleArea.value))
const dcKWp = computed(() => Math.round(modules.value.length * s.module.wp) / 1000)

// Panels face across the rows, towards the equator. Azimuth in PVGIS convention: degrees from south, positive west.
function facings(): number[] {
  const b = rowBearing.value, south = (origin.value?.lat ?? 0) >= 0
  const c = [(b + 90) % 360, (b + 270) % 360]
  const toAspect = (compass: number) => { let a = compass - 180; if (a <= -180) a += 360; return Math.round(a * 10) / 10 }
  if (shed.value) return c.map(toAspect) // both pitches of a gable shed carry modules
  const best = c.sort((x, y) => Math.abs(((south ? 180 : 0) - x + 540) % 360 - 180) - Math.abs(((south ? 180 : 0) - y + 540) % 360 - 180))[0]
  return [toAspect(best)]
}
let yieldSeq = 0
async function runYield() {
  const seq = ++yieldSeq
  if (!origin.value || !modules.value.length) { yieldEst.value = null; return }
  yieldBusy.value = true
  try {
    const f = facings()
    const parts = await Promise.all(f.map((a) => estimateYield(origin.value!.lat, origin.value!.lng, dcKWp.value / f.length, s.tiltDeg, a, scene.systemDeratePct ?? 85)))
    if (seq !== yieldSeq) return
    yieldEst.value = { annualKWh: parts.reduce((a, p) => a + p.annualKWh, 0), specificYield: Math.round(parts.reduce((a, p) => a + p.specificYield, 0) / parts.length), source: parts.every((p) => p.source === 'pvgis') ? 'pvgis' : 'clear-sky' }
  } finally { if (seq === yieldSeq) yieldBusy.value = false }
}

// ── Map drawing ────────────────────────────────────────────────────────────
const layers = { roof: L.layerGroup(), usable: L.layerGroup(), obstacles: L.layerGroup(), modules: L.layerGroup(), draft: L.layerGroup(), handles: L.layerGroup() }
const ll = (p: LatLng): L.LatLngTuple => [p.lat, p.lng]
function render() {
  if (!map.value) return
  layers.roof.clearLayers(); layers.usable.clearLayers(); layers.obstacles.clearLayers(); layers.modules.clearLayers(); layers.draft.clearLayers()
  if (s.roof.length >= 3) L.polygon(s.roof.map(ll), { color: '#FF7900', weight: 2, dashArray: '6 4', fillOpacity: 0.08 }).addTo(layers.roof)
  if (proj.value && usableXY.value.length >= 3 && s.setbackM > 0) L.polygon(usableXY.value.map((p) => ll(proj.value!.toLatLng(p))), { color: '#ffffff', weight: 1, dashArray: '2 4', fill: false, interactive: false }).addTo(layers.usable)
  for (const o of s.obstacles) if (o.length >= 3) L.polygon(o.map(ll), { color: '#d93025', weight: 1.5, fillOpacity: 0.35 }).addTo(layers.obstacles)
  if (proj.value) for (const m of modules.value) L.polygon(m.map((p) => ll(proj.value!.toLatLng(p))), { color: '#0b2a5c', weight: 0.6, fillColor: '#1f4e9c', fillOpacity: 0.85, interactive: false }).addTo(layers.modules)
  if (draft.value.length) {
    L.polyline(draft.value.map(ll), { color: mode.value === 'obstacle' ? '#d93025' : '#FF7900', weight: 2 }).addTo(layers.draft)
    for (const p of draft.value) L.circleMarker(ll(p), { radius: 4, color: '#fff', weight: 2, fillColor: '#FF7900', fillOpacity: 1 }).addTo(layers.draft)
  }
}
function renderHandles() {
  layers.handles.clearLayers()
  if (mode.value !== 'edit' || s.roof.length < 3) return
  const icon = (cls: string) => L.divIcon({ className: cls, iconSize: [14, 14] })
  s.roof.forEach((p, i) => {
    const m = L.marker(ll(p), { draggable: true, icon: icon('sb-vertex'), title: 'Drag to move · double-click to remove' })
    m.on('drag', (e) => { const q = (e.target as L.Marker).getLatLng(); s.roof[i] = { lat: q.lat, lng: q.lng } })
    m.on('dblclick', () => { if (s.roof.length > 3) { s.roof.splice(i, 1); renderHandles() } })
    m.addTo(layers.handles)
    const n = s.roof[(i + 1) % s.roof.length]
    const mid = L.marker([(p.lat + n.lat) / 2, (p.lng + n.lng) / 2], { icon: icon('sb-vertex sb-vertex-mid'), title: 'Click to add a corner' })
    mid.on('click', () => { s.roof.splice(i + 1, 0, { lat: (p.lat + n.lat) / 2, lng: (p.lng + n.lng) / 2 }); renderHandles() })
    mid.addTo(layers.handles)
  })
}
watch([() => s.roof.map((p) => p.lat + p.lng).join(), () => JSON.stringify(s.obstacles), modules, usableXY, draft], render, { deep: true })
watch(mode, () => { renderHandles(); render() })

function onMapClick(e: L.LeafletMouseEvent) {
  if (mode.value === 'roof' || mode.value === 'obstacle') draft.value = [...draft.value, { lat: e.latlng.lat, lng: e.latlng.lng }]
}
function startDraw(kind: 'roof' | 'obstacle') { draft.value = []; mode.value = kind; notice.value = { kind: 'info', text: kind === 'roof' ? 'Click each corner of the roof, then press Finish.' : 'Click the corners of the obstacle (tank, stair room, skylight), then press Finish.' } }
function finishDraw() {
  if (draft.value.length < 3) { notice.value = { kind: 'warn', text: 'A shape needs at least three corners.' }; return }
  if (mode.value === 'roof') { s.roof = draft.value; s.roofSource = 'drawn'; s.obstacles = [] } else s.obstacles = [...s.obstacles, draft.value]
  draft.value = []; mode.value = 'idle'; notice.value = null
}
function cancelDraw() { draft.value = []; mode.value = 'idle'; notice.value = null }
function undoPoint() { draft.value = draft.value.slice(0, -1) }
function toggleEdit() { mode.value = mode.value === 'edit' ? 'idle' : 'edit'; draft.value = [] }
function removeObstacles() { s.obstacles = [] }

async function search() {
  if (!query.value.trim()) return
  busy.value = 'search'; notice.value = null
  try {
    const r = await geocodeAddress(query.value)
    map.value?.setView([r.lat, r.lon], 19)
    notice.value = { kind: 'info', text: `Found: ${r.displayName}. Centre the map on the building, then Detect roof or Draw roof.` }
  } catch (e) { notice.value = { kind: 'error', text: (e as Error).message || 'Address not found.' } }
  finally { busy.value = '' }
}

async function detect() {
  if (!map.value) return
  const c = map.value.getCenter()
  const at = { lat: c.lat, lng: c.lng }
  busy.value = 'detect'; notice.value = null; solarRef.value = null
  const notes: string[] = []
  // Google Solar API first (server-side key). 503 = not configured, 404 = no coverage at this location.
  let google: any = null
  try {
    const r = await fetch(`/api/solar/building?lat=${at.lat}&lng=${at.lng}`)
    const j = await r.json().catch(() => null)
    if (r.ok) google = j
    else if (j?.error === 'no_coverage') notes.push('Google Solar API has no rooftop data here.')
    else if (j?.error !== 'not_configured' && r.status !== 404) notes.push(`Google Solar API unavailable (${j?.message ?? r.status}).`)
  } catch { /* not deployed (static preview) — fall through to OSM */ }
  if (google) solarRef.value = { quality: google.quality, imageryDate: google.imageryDate, roofAreaM2: google.roofAreaM2, maxPanels: google.maxPanels, panelCapacityW: google.panelCapacityW, segments: google.segments?.length ?? 0 }
  try {
    const fp = await detectFromOsm(at)
    if (fp) {
      s.roof = fp.outline; s.roofSource = google ? 'google_solar' : 'osm'; s.obstacles = []
      notes.unshift(`Roof outline from OpenStreetMap (${fp.containsPoint ? 'building at the map centre' : `nearest building, ${fp.distanceM} m away`}). Check it against the imagery and edit the boundary if needed.`)
      if (google && !s.rowBearingAuto) s.rowBearingAuto = true
    } else if (google?.box) {
      const { sw, ne } = google.box
      s.roof = [{ lat: sw.lat, lng: sw.lng }, { lat: sw.lat, lng: ne.lng }, { lat: ne.lat, lng: ne.lng }, { lat: ne.lat, lng: sw.lng }]
      s.roofSource = 'google_solar'; s.obstacles = []
      notes.unshift('No mapped outline here — starting from the Google Solar API building box. Edit the boundary to match the roof.')
    } else {
      notes.unshift('No building found here in OpenStreetMap. Draw the roof outline instead.')
    }
  } catch (e) { notes.unshift(`${(e as Error).message}. Draw the roof outline instead.`) }
  if (s.roof.length >= 3) map.value.fitBounds(L.latLngBounds(s.roof.map(ll)).pad(0.4), { maxZoom: 20 })
  notice.value = { kind: s.roof.length >= 3 ? 'info' : 'warn', text: notes.join(' ') }
  busy.value = ''
}

function autoPlace() {
  if (s.roof.length < 3) { notice.value = { kind: 'warn', text: 'Detect or draw the roof first.' }; return }
  s.placed = true
  if (usableXY.value.length < 3) notice.value = { kind: 'warn', text: 'The setback leaves no usable area. Reduce the setback.' }
  else if (!modules.value.length) notice.value = { kind: 'warn', text: 'No modules fit the usable area with these settings.' }
  else notice.value = null
}

// ── Persistence ────────────────────────────────────────────────────────────
function layout(): SiteLayout {
  const f = facings()
  return {
    roof: s.roof.map((p) => ({ ...p })), obstacles: s.obstacles.map((o) => o.map((p) => ({ ...p }))), roofSource: s.roofSource, setbackM: s.setbackM,
    module: { ...s.module }, tiltDeg: s.tiltDeg, rowBearingDeg: rowBearing.value, azimuthDeg: f[0] ?? 0,
    results: s.placed && s.roof.length >= 3 ? { roofAreaM2: Math.round(roofArea.value * 10) / 10, usableAreaM2: Math.round(usableArea.value * 10) / 10, panelCount: modules.value.length, dcKWp: dcKWp.value,
      annualKWh: yieldEst.value?.annualKWh, specificYield: yieldEst.value?.specificYield, yieldSource: yieldEst.value?.source, computedAt: new Date().toISOString() } : undefined,
  }
}
let timer: ReturnType<typeof setTimeout> | undefined
let ready = false
async function persist() {
  if (!project.value) return
  try { await projects.saveSite(project.value.id, layout()); saved.value = 'saved' } catch (e) { console.warn('[solbid] site save failed', e); saved.value = 'error' }
}
function schedule() { if (!ready) return; saved.value = 'saving'; clearTimeout(timer); timer = setTimeout(persist, 800) }
let yieldTimer: ReturnType<typeof setTimeout> | undefined
watch([() => modules.value.length, dcKWp, () => s.tiltDeg, rowBearing], () => { clearTimeout(yieldTimer); yieldTimer = setTimeout(runYield, 300) })
watch([() => JSON.stringify(s), yieldEst], schedule)

async function open3d() {
  if (!project.value || !origin.value || !modules.value.length) { notice.value = { kind: 'warn', text: 'Place modules first.' }; return }
  if (project.value.design && !confirm('Replace this project’s current 3D design with one built from the site layout?')) return
  await persist()
  const built = sceneFromSite({ roof: s.roof, modules: modules.value, origin: origin.value, rowAngle: rowAngle.value, siteType: siteType.value, heightM: s.heightM, tiltDeg: s.tiltDeg,
    module: s.module, rowGapM: rowGap.value, colGapM: s.colGapM })
  scene.resetScene()
  Object.assign(scene.$state, {
    latitude: built.latitude, longitude: built.longitude, house: built.house, housePanels: built.housePanels, neighbors: [],
    garage: { ...scene.garage, enabled: false }, garagePanels: { enabled: false, bySlope: {} }, panelRatingWp: s.module.wp,
  })
  await projects.saveDesign(project.value.id, JSON.parse(JSON.stringify(serializeConfig(scene))))
  router.push(`/projects/${project.value.id}/design`)
}

async function useBase(kind: 'satellite' | 'street') {
  if (!map.value) return
  baseLayer?.remove()
  if (kind === 'satellite' && GOOGLE_MAPS_KEY) {
    try { baseLayer = (await googleSatelliteLayer()).addTo(map.value); baseMap.value = 'satellite'; return }
    catch (e) { notice.value = { kind: 'error', text: `${(e as Error).message}. Showing the street map.` } }
  }
  baseLayer = osmLayer().addTo(map.value); baseMap.value = 'street'
}
let baseLayer: L.TileLayer | undefined

onMounted(async () => {
  await projects.load()
  const p = projects.projects.find((x) => x.id === props.id || x.code === props.id)
  if (!p) { state.value = 'missing'; return }
  project.value = p
  s.tiltDeg = TILT_DEFAULT[p.siteType]; s.heightM = HEIGHT_DEFAULT[p.siteType]
  if (p.site) {
    Object.assign(s, { roof: p.site.roof, obstacles: p.site.obstacles, roofSource: p.site.roofSource, setbackM: p.site.setbackM, module: { ...p.site.module }, tiltDeg: p.site.tiltDeg, placed: !!p.site.results })
    if (p.site.results) yieldEst.value = p.site.results.annualKWh != null ? { annualKWh: p.site.results.annualKWh, specificYield: p.site.results.specificYield ?? 0, source: p.site.results.yieldSource ?? 'clear-sky' } : null
  }
  state.value = 'ready'
  await new Promise((r) => requestAnimationFrame(r))
  if (!mapEl.value) return
  const centre: L.LatLngTuple = s.roof.length >= 3 ? ll(centroidLL(s.roof)) : p.latitude != null && p.longitude != null ? [p.latitude, p.longitude] : [20.5937, 78.9629]
  const m = L.map(mapEl.value, { center: centre, zoom: s.roof.length >= 3 || p.latitude != null ? 19 : 5, maxZoom: 21, zoomControl: true, doubleClickZoom: false })
  map.value = m
  Object.values(layers).forEach((g) => g.addTo(m))
  m.on('click', onMapClick)
  await useBase(GOOGLE_MAPS_KEY ? 'satellite' : 'street')
  if (s.roof.length >= 3) m.fitBounds(L.latLngBounds(s.roof.map(ll)).pad(0.4), { maxZoom: 20 })
  query.value = p.address ?? ''
  render()
  ready = true
  if (s.placed) void runYield()
})
onBeforeUnmount(() => { if (timer) { clearTimeout(timer); void persist() } map.value?.remove() })

const sourceLabel = computed(() => ({ osm: 'OpenStreetMap', google_solar: 'Google Solar API + OpenStreetMap', drawn: 'Drawn on the map' })[s.roofSource])
const fmtM2 = (v: number) => `${Math.round(v).toLocaleString('en-IN')} m²`
</script>

<template>
  <div class="sb-site">
    <div v-if="state === 'missing'" class="sb-page"><main class="sb-main sb-narrow"><p class="sb-alert sb-alert-danger">Project not found. <RouterLink to="/">Back to projects</RouterLink></p></main></div>
    <template v-else-if="state === 'ready' && project">
      <header class="sb-site-bar">
        <RouterLink to="/" class="sb-projectbar-home" aria-label="Back to projects"><img src="/brand/solbid-logo.png" alt="SOLBID" width="820" height="221" /></RouterLink>
        <div class="sb-site-title"><span class="sb-eyebrow">Solar Designer · Site</span><RouterLink :to="`/projects/${project.id}`" class="sb-projectbar-name">{{ project.name }}</RouterLink></div>
        <form class="sb-site-search" role="search" @submit.prevent="search">
          <input v-model="query" type="search" placeholder="Search address" aria-label="Search address" :disabled="!FEATURES.geocode" />
          <button type="submit" class="sb-btn" :disabled="!FEATURES.geocode || busy === 'search'">{{ busy === 'search' ? 'Searching…' : 'Search' }}</button>
        </form>
        <span class="sb-projectbar-state" :data-state="saved">{{ saved === 'saving' ? 'Saving…' : saved === 'error' ? 'Not saved' : 'Saved' }}</span>
        <button type="button" class="sb-projectbar-toggle" :aria-pressed="panelOpen" @click="panelOpen = !panelOpen">Analysis</button>
      </header>

      <div class="sb-site-body">
        <div class="sb-site-map">
          <div ref="mapEl" class="sb-site-leaflet" :class="{ 'is-drawing': mode === 'roof' || mode === 'obstacle' }" data-site-map></div>
          <div class="sb-site-tools" role="toolbar" aria-label="Roof tools">
            <template v-if="mode === 'roof' || mode === 'obstacle'">
              <span class="sb-site-chip">{{ mode === 'roof' ? 'Drawing roof' : 'Drawing obstacle' }} · {{ draft.length }} points</span>
              <button type="button" class="sb-btn sb-btn-primary" data-act="finish" @click="finishDraw">Finish</button>
              <button type="button" class="sb-btn" :disabled="!draft.length" @click="undoPoint">Undo point</button>
              <button type="button" class="sb-btn sb-btn-ghost" @click="cancelDraw">Cancel</button>
            </template>
            <template v-else>
              <button type="button" class="sb-btn sb-btn-primary" data-act="detect" :disabled="busy === 'detect'" @click="detect">{{ busy === 'detect' ? 'Detecting…' : 'Detect roof' }}</button>
              <button type="button" class="sb-btn" data-act="draw" @click="startDraw('roof')">Draw roof</button>
              <button type="button" class="sb-btn" data-act="edit" :aria-pressed="mode === 'edit'" :disabled="s.roof.length < 3" @click="toggleEdit">{{ mode === 'edit' ? 'Done editing' : 'Edit boundary' }}</button>
              <button type="button" class="sb-btn" data-act="obstacle" :disabled="s.roof.length < 3" @click="startDraw('obstacle')">Add obstacle</button>
              <button v-if="GOOGLE_MAPS_KEY" type="button" class="sb-btn sb-btn-ghost" @click="useBase(baseMap === 'satellite' ? 'street' : 'satellite')">{{ baseMap === 'satellite' ? 'Street map' : 'Satellite' }}</button>
            </template>
          </div>
          <p v-if="notice" class="sb-site-notice" :data-kind="notice.kind" role="status" data-site-notice>{{ notice.text }}</p>
          <p v-if="!GOOGLE_MAPS_KEY" class="sb-site-basemap-note">Street map (OpenStreetMap). Satellite imagery appears when a Google Maps key is configured.</p>
        </div>

        <aside v-show="panelOpen" class="sb-site-panel" aria-label="Rooftop analysis">
          <h2>Rooftop analysis</h2>
          <dl class="sb-site-stats">
            <div><dt>Roof area</dt><dd data-site="roof">{{ roofArea ? fmtM2(roofArea) : '—' }}</dd></div>
            <div><dt>Usable area</dt><dd data-site="usable">{{ roofArea ? fmtM2(usableArea) : '—' }}</dd></div>
            <div><dt>Panel count</dt><dd data-site="count">{{ s.placed && roofArea ? modules.length.toLocaleString('en-IN') : '—' }}</dd></div>
            <div><dt>System capacity</dt><dd data-site="kwp">{{ s.placed && modules.length ? fmtKWp(dcKWp) : '—' }}</dd></div>
            <div class="sb-site-wide"><dt>Annual generation</dt><dd data-site="annual">
              <template v-if="yieldBusy">Calculating…</template>
              <template v-else-if="yieldEst && modules.length">{{ yieldEst.source === 'pvgis' ? '' : 'up to ' }}{{ fmtKWh(yieldEst.annualKWh) }}
                <small v-if="yieldEst.source === 'pvgis'">estimate · {{ yieldEst.specificYield }} kWh/kWp · PVGIS weather data, before shading</small>
                <small v-else>clear-sky upper limit (no clouds or monsoon) · {{ yieldEst.specificYield }} kWh/kWp · enable PVGIS for a realistic estimate</small></template>
              <template v-else>—</template>
            </dd></div>
          </dl>
          <p class="sb-site-meta" v-if="s.roof.length >= 3">Outline: {{ sourceLabel }} · rows run at {{ rowBearing.toFixed(0) }}° · row gap {{ rowGap.toFixed(2) }} m</p>
          <div v-if="solarRef" class="sb-site-ref" data-site="google">
            <strong>Google Solar API reference</strong>
            <span>Imagery {{ solarRef.quality.toLowerCase() }}{{ solarRef.imageryDate ? `, ${solarRef.imageryDate}` : '' }} · {{ solarRef.segments }} roof segments<template v-if="solarRef.roofAreaM2"> · roof {{ fmtM2(solarRef.roofAreaM2) }}</template><template v-if="solarRef.maxPanels"> · up to {{ solarRef.maxPanels }} panels of {{ solarRef.panelCapacityW }} W</template></span>
          </div>

          <div class="sb-site-actions">
            <button type="button" class="sb-btn" data-act="edit2" :disabled="s.roof.length < 3" @click="toggleEdit">{{ mode === 'edit' ? 'Done editing' : 'Edit boundary' }}</button>
            <button type="button" class="sb-btn sb-btn-primary" data-act="place" :disabled="s.roof.length < 3" @click="autoPlace">Auto place panels</button>
            <button type="button" class="sb-btn sb-btn-primary" data-act="open3d" :disabled="!modules.length" @click="open3d">Open 3D design</button>
          </div>

          <details class="sb-site-settings" open>
            <summary>Layout settings</summary>
            <label>Edge setback (m)<input v-model.number="s.setbackM" type="number" min="0" step="0.1" data-in="setback" /></label>
            <label>{{ shed ? 'Roof pitch (°)' : 'Module tilt (°)' }}<input v-model.number="s.tiltDeg" type="number" min="0" max="60" step="1" data-in="tilt" /></label>
            <label class="sb-check"><input v-model="s.module.portrait" type="checkbox" /> Portrait (long side up the tilt)</label>
            <label class="sb-check"><input v-model="s.rowBearingAuto" type="checkbox" /> Rows along the roof’s long side ({{ autoBearing.toFixed(0) }}°)</label>
            <label v-if="!s.rowBearingAuto">Row direction (° from north)<input v-model.number="s.rowBearingDeg" type="number" min="0" max="180" step="1" /></label>
            <label class="sb-check"><input v-model="s.rowGapAuto" type="checkbox" /> Row gap from winter-solstice shading ({{ autoRowGap.toFixed(2) }} m)</label>
            <label v-if="!s.rowGapAuto">Row gap (m)<input v-model.number="s.rowGapM" type="number" min="0" step="0.05" /></label>
            <label>Building height for 3D (m)<input v-model.number="s.heightM" type="number" min="0" step="0.5" /></label>
            <button v-if="s.obstacles.length" type="button" class="sb-link" @click="removeObstacles">Remove {{ s.obstacles.length }} obstacle{{ s.obstacles.length > 1 ? 's' : '' }}</button>
          </details>
          <details class="sb-site-settings">
            <summary>Module ({{ s.module.wp }} Wp)</summary>
            <p class="sb-site-meta">Defaults are a typical 144 half-cell module. Enter the values from your module datasheet.</p>
            <label>Rating (Wp)<input v-model.number="s.module.wp" type="number" min="50" step="5" data-in="wp" /></label>
            <label>Length (m)<input v-model.number="s.module.lengthM" type="number" min="0.5" step="0.001" /></label>
            <label>Width (m)<input v-model.number="s.module.widthM" type="number" min="0.3" step="0.001" /></label>
          </details>
          <p class="sb-site-meta">{{ SITE_TYPES[siteType] }} · generation is an estimate before shading; open the 3D design to add shading from nearby buildings.</p>
        </aside>
      </div>
    </template>
  </div>
</template>
