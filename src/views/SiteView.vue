<script setup lang="ts">
// Site workspace (Phase 2): locate the property, detect or draw roof sections, mark obstructions, place and edit
// modules, compare layouts, run the generation analysis, save versions, export, and open the result in 3D.
// Every figure is computed from the drawn geometry or comes from a named source; nothing is filled in by guesswork.
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useProjectsStore } from '../stores/projects'
import { useSiteStore } from '../stores/site'
import { serializeConfig, useSceneStore } from '../stores/scene'
import { repository } from '../solbid/repository'
import type { ModuleRecord, Project } from '../solbid/types'
import { fmtKWh, fmtKWp } from '../solbid/format'
import { centroidLL, edgeLengths, pointInPolygon, projector, rectFrom3, type LatLng } from '../solbid/site/geometry'
import { MOUNT_MODES, OBSTRUCTIONS, SECTION_KINDS, fmtArea, fmtLen, type ObstructionKind, type RoofSource, type SectionKind } from '../solbid/site/model'
import { detectFromOsm } from '../solbid/site/footprint'
import { fetchBuilding, roofFromGoogleMask, SolarError } from '../solbid/site/solarClient'
import { gpsLocation, placeDetails, searchPlace, suggest, type Suggestion } from '../solbid/site/places'
import { sceneFromLayout } from '../solbid/site/toScene'
import { GOOGLE_MAPS_KEY, googleSatelliteLayer, osmLayer } from '../solbid/site/tiles'
import { downloadJson } from '../solbid/site/exportData'

const props = defineProps<{ id: string }>()
const projects = useProjectsStore()
const site = useSiteStore()
const scene = useSceneStore()
const router = useRouter()
const project = ref<Project | undefined>()
const state = ref<'loading' | 'ready' | 'missing'>('loading')
const saved = ref<'saved' | 'saving' | 'error'>('saved')
const notice = ref<{ kind: 'info' | 'warn' | 'error'; text: string } | null>(null)
const busy = ref('')
const root = ref<HTMLDivElement | null>(null)
const mapEl = ref<HTMLDivElement | null>(null)
const map = shallowRef<L.Map>()
const wide = typeof window !== 'undefined' && window.innerWidth > 1100
const showLeft = ref(wide), showRight = ref(wide)
const baseView = ref<'street' | 'google' | 'satellite' | 'hybrid'>('street')
const modules = ref<ModuleRecord[]>([])
const compare = ref<ReturnType<typeof site.options> | null>(null)

type Mode = 'idle' | 'roof' | 'obstacle' | 'measure' | 'edit' | 'add-panel'
const mode = ref<Mode>('idle')
const shape = ref<'polygon' | 'rect'>('polygon')
const obstacleKind = ref<ObstructionKind>('water_tank')
const draft = ref<LatLng[]>([])
const marker = ref<LatLng | null>(null)
const units = computed(() => site.layout.units)
const R = computed(() => site.result)

// ── Search ───────────────────────────────────────────────────────────────────
const query = ref('')
const suggestions = ref<Suggestion[]>([])
let sugTimer: ReturnType<typeof setTimeout> | undefined
watch(query, (q) => {
  clearTimeout(sugTimer)
  if (!GOOGLE_MAPS_KEY) return
  sugTimer = setTimeout(async () => { try { suggestions.value = await suggest(q) } catch { suggestions.value = [] } }, 250)
})
function goTo(p: LatLng, label: string, zoom = 19) {
  marker.value = { lat: p.lat, lng: p.lng }
  map.value?.setView([p.lat, p.lng], zoom, { animate: false })
  notice.value = { kind: 'info', text: `${label}. Drag the orange pin onto the customer’s building, then Detect roof or Draw roof.` }
}
async function search() {
  if (!query.value.trim()) return
  busy.value = 'search'; suggestions.value = []
  try { const p = await searchPlace(query.value); goTo(p, `Found: ${p.label}`) } catch (e) { notice.value = { kind: 'error', text: (e as Error).message } } finally { busy.value = '' }
}
async function pick(s: Suggestion) {
  suggestions.value = []; query.value = s.text
  try { const p = await placeDetails(s.id); goTo(p, `Found: ${p.label}`) } catch (e) { notice.value = { kind: 'error', text: (e as Error).message } }
}
async function gps() {
  busy.value = 'gps'
  try { const p = await gpsLocation(); goTo(p, p.label) } catch (e) { notice.value = { kind: 'error', text: (e as Error).message } } finally { busy.value = '' }
}
async function saveLocation() {
  if (!project.value || !marker.value) return
  const { id, code, createdAt, updatedAt, design, summary, site: _s, revision, revisions, ...input } = project.value
  void code; void createdAt; void updatedAt; void design; void summary; void _s; void revision; void revisions
  project.value = await projects.saveProject({ ...input, latitude: Math.round(marker.value.lat * 1e6) / 1e6, longitude: Math.round(marker.value.lng * 1e6) / 1e6 }, id)
  notice.value = { kind: 'info', text: 'Project location updated from the pin.' }
}

// ── Detection ────────────────────────────────────────────────────────────────
const SOLAR_MSG: Record<string, string> = {
  not_configured: 'Google Solar API is not configured on this deployment', not_deployed: 'Google Solar API is not available on this server',
  no_coverage: 'Google Solar API has no rooftop data for this location', invalid_key: 'The Google Solar API key was rejected', quota_exceeded: 'Google Solar API quota exceeded',
  rate_limited: 'Too many roof lookups — try again in a few minutes', budget_exhausted: 'Today’s Solar API budget is used up', unreachable: 'The roof data service could not be reached',
}
async function detect() {
  const at = marker.value ?? (map.value ? { lat: map.value.getCenter().lat, lng: map.value.getCenter().lng } : null)
  if (!at) return
  busy.value = 'detect'; notice.value = null; site.candidate = null
  const notes: string[] = []
  let g: any = null
  try { g = await fetchBuilding(at); site.setGoogle(g) } catch (e) { const c = e instanceof SolarError ? e.code : 'unreachable'; notes.push(`${SOLAR_MSG[c] ?? (e as Error).message}.`) }
  if (g) {
    try {
      const m = await roofFromGoogleMask(at)
      if (m) {
        const segs = [...(g.segments ?? [])].sort((a: any, b: any) => b.areaM2 - a.areaM2)
        const main = segs[0], slopedRoof = main && main.pitchDeg >= 8
        site.candidate = { outline: m.outline, source: 'google_mask', heightM: m.heightM, quality: m.quality, imageryDate: m.imageryDate,
          kind: slopedRoof ? (site.siteType === 'industrial_shed' ? 'shed' : 'pitched') : undefined, pitchDeg: slopedRoof ? Math.round(main.pitchDeg) : undefined, facingDeg: slopedRoof ? Math.round(main.azimuthDeg) : undefined,
          note: `Outline traced from Google’s building mask (${String(m.quality).toLowerCase()} quality imagery${m.imageryDate ? `, ${m.imageryDate}` : ''})${m.heightM ? `; height ${m.heightM} m from the surface model` : ''}. Google found ${segs.length} roof plane${segs.length === 1 ? '' : 's'}${slopedRoof ? ` — the largest slopes ${Math.round(main.pitchDeg)}° facing ${Math.round(main.azimuthDeg)}°` : ''}.` }
      }
    } catch (e) { notes.push(`Google roof outline unavailable (${(e as Error).message}).`) }
  }
  if (!site.candidate) {
    try {
      const fp = await detectFromOsm(at)
      if (fp) site.candidate = { outline: fp.outline, source: 'osm', note: `Outline from OpenStreetMap (${fp.containsPoint ? 'building under the pin' : `nearest building, ${fp.distanceM} m from the pin`}).` }
    } catch (e) { notes.push(`${(e as Error).message}.`) }
  }
  if (site.candidate) map.value?.fitBounds(L.latLngBounds(site.candidate.outline.map(ll)).pad(0.5), { maxZoom: 20, animate: false })
  notice.value = site.candidate ? (notes.length ? { kind: 'info', text: notes.join(' ') } : null) : { kind: 'warn', text: `${notes.join(' ')} No building outline found here. Draw the roof instead.`.trim() }
  busy.value = ''
}
function confirmCandidate() {
  const c = site.candidate; if (!c) return
  site.addSection(c.outline, c.source, { confirmed: true, ...(c.kind ? { kind: c.kind } : {}), ...(c.heightM ? { heightM: c.heightM, heightSource: 'google_dsm' as const } : {}),
    ...(c.pitchDeg != null ? { pitchDeg: c.pitchDeg, facingDeg: c.facingDeg ?? 180, mount: 'flush' as const } : {}) })
  site.candidate = null
  notice.value = { kind: 'info', text: 'Roof added. Check the corners against the imagery (Edit corners), mark obstructions, then Auto place panels.' }
}
function rejectCandidate() { site.candidate = null; notice.value = { kind: 'info', text: 'Move the pin onto the right building and detect again, or draw the roof.' } }

// ── Drawing ──────────────────────────────────────────────────────────────────
function start(m: Mode) {
  draft.value = []; mode.value = m
  const what = m === 'roof' ? 'roof section' : m === 'obstacle' ? OBSTRUCTIONS[obstacleKind.value].label.toLowerCase() : ''
  notice.value = m === 'roof' || m === 'obstacle' ? { kind: 'info', text: shape.value === 'rect' ? `Rectangle: click two corners along one edge of the ${what}, then a point on the opposite edge.` : `Click each corner of the ${what}, then press Finish.` }
    : m === 'measure' ? { kind: 'info', text: 'Click points to measure; the total length shows on the map.' }
    : m === 'add-panel' ? { kind: 'info', text: 'Click inside a roof section to add a module.' } : null
}
function finish() {
  const pts = draft.value
  if (pts.length < 3) { notice.value = { kind: 'warn', text: 'A shape needs at least three corners.' }; return }
  if (mode.value === 'roof') site.addSection(pts, 'drawn')
  else if (mode.value === 'obstacle') site.addObstruction(obstacleKind.value, pts)
  draft.value = []; mode.value = 'idle'; notice.value = null
}
function cancel() { draft.value = []; mode.value = 'idle'; notice.value = null }
function onMapClick(e: L.LeafletMouseEvent) {
  const p = { lat: e.latlng.lat, lng: e.latlng.lng }
  if (mode.value === 'roof' || mode.value === 'obstacle') {
    draft.value = [...draft.value, p]
    if (shape.value === 'rect' && draft.value.length === 3) {
      const P = projector(draft.value[0])
      const [a, b, c] = draft.value.map(P.toXY)
      draft.value = rectFrom3(a, b, c).map(P.toLatLng)
      finish()
    }
  } else if (mode.value === 'measure') draft.value = [...draft.value, p]
  else if (mode.value === 'add-panel') {
    const P = projector(p)
    const sec = site.layout.sections.find((s) => pointInPolygon({ x: 0, y: 0 }, s.outline.map(P.toXY)))
    if (sec) site.addPanel(sec.id, p); else notice.value = { kind: 'warn', text: 'Click inside a roof section.' }
  } else site.selected = null
}
const measureM = computed(() => { if (draft.value.length < 2) return 0; const P = projector(draft.value[0]); const xy = draft.value.map(P.toXY); return xy.slice(1).reduce((a, p, i) => a + Math.hypot(p.x - xy[i].x, p.y - xy[i].y), 0) })

// ── Map rendering ────────────────────────────────────────────────────────────
const ll = (p: LatLng): L.LatLngTuple => [p.lat, p.lng]
const G = { sections: L.layerGroup(), usable: L.layerGroup(), obs: L.layerGroup(), mods: L.layerGroup(), cand: L.layerGroup(), draft: L.layerGroup(), handles: L.layerGroup(), labels: L.layerGroup() }
let pin: L.Marker | undefined
const renderer = L.canvas({ padding: 0.3, tolerance: 2 })
function render() {
  if (!map.value) return
  Object.values(G).forEach((g) => g !== G.handles && g.clearLayers())
  const sel = site.selected
  for (const s of site.layout.sections) {
    if (s.outline.length < 3) continue
    const on = sel?.type === 'section' && sel.id === s.id
    L.polygon(s.outline.map(ll), { renderer, color: '#FF7900', weight: on ? 3 : 2, dashArray: on ? undefined : '6 4', fillOpacity: on ? 0.12 : 0.06 })
      .on('click', (e) => { if (mode.value !== 'idle' && mode.value !== 'edit') return; L.DomEvent.stop(e); site.selected = { type: 'section', id: s.id } }).addTo(G.sections)
  }
  for (const s of R.value.sections) if (s.usable.length >= 3) L.polygon(s.usable.map(ll), { renderer, color: '#ffffff', weight: 1, dashArray: '2 4', fill: false, interactive: false }).addTo(G.usable)
  for (const o of site.layout.obstructions) {
    const on = sel?.type === 'obstruction' && sel.id === o.id
    const green = o.kind === 'tree'
    L.polygon(o.outline.map(ll), { renderer, color: green ? '#1e8e3e' : '#d93025', weight: on ? 3 : 1.5, fillOpacity: 0.35 })
      .on('click', (e) => { if (mode.value !== 'idle') return; L.DomEvent.stop(e); site.selected = { type: 'obstruction', id: o.id } }).addTo(G.obs)
  }
  for (const m of R.value.modules) {
    const on = sel?.type === 'panel' && sel.id === m.id
    L.polygon(m.rect.map(ll), { renderer, color: on ? '#ffcc00' : m.valid ? '#0b2a5c' : '#d93025', weight: on ? 2 : 0.6, fillColor: m.valid ? '#1f4e9c' : '#d93025', fillOpacity: m.valid ? 0.85 : 0.5 })
      .on('click', (e) => { if (mode.value !== 'idle') return; L.DomEvent.stop(e); site.selected = { type: 'panel', id: m.id } }).addTo(G.mods)
  }
  if (site.candidate) L.polygon(site.candidate.outline.map(ll), { renderer, color: '#00b3e6', weight: 3, dashArray: '8 6', fillOpacity: 0.12, interactive: false }).addTo(G.cand)
  if (draft.value.length) {
    const c = mode.value === 'obstacle' ? '#d93025' : mode.value === 'measure' ? '#00b3e6' : '#FF7900'
    L.polyline(draft.value.map(ll), { color: c, weight: 2 }).addTo(G.draft)
    for (const p of draft.value) L.circleMarker(ll(p), { radius: 4, color: '#fff', weight: 2, fillColor: c, fillOpacity: 1 }).addTo(G.draft)
    if (mode.value === 'measure' && draft.value.length > 1) L.tooltip({ permanent: true, direction: 'top', className: 'sb-measure' }).setLatLng(ll(draft.value[draft.value.length - 1])).setContent(fmtLen(measureM.value, units.value)).addTo(G.draft)
  }
  // Edge lengths of the selected section.
  const ss = sel?.type === 'section' ? site.section(sel.id) : undefined
  if (ss && ss.outline.length >= 3) {
    const P = projector(ss.outline[0]), lens = edgeLengths(ss.outline.map(P.toXY))
    ss.outline.forEach((p, i) => { const n = ss.outline[(i + 1) % ss.outline.length]; L.tooltip({ permanent: true, direction: 'center', className: 'sb-edge' }).setLatLng([(p.lat + n.lat) / 2, (p.lng + n.lng) / 2]).setContent(fmtLen(lens[i], units.value)).addTo(G.labels) })
  }
}
function renderHandles() {
  G.handles.clearLayers()
  const sel = site.selected
  if (mode.value !== 'edit' || !sel || sel.type === 'panel') return
  const shapeOf = () => (sel.type === 'section' ? site.section(sel.id)?.outline : site.layout.obstructions.find((o) => o.id === sel.id)?.outline)
  const pts = shapeOf(); if (!pts) return
  const icon = (cls: string) => L.divIcon({ className: cls, iconSize: [14, 14] })
  pts.forEach((p, i) => {
    const m = L.marker(ll(p), { draggable: true, icon: icon('sb-vertex'), title: 'Drag to move · double-click to remove' })
    m.on('dragstart', () => site.checkpoint())
    m.on('drag', (e) => { const q = (e.target as L.Marker).getLatLng(); const o = shapeOf(); if (o) o[i] = { lat: q.lat, lng: q.lng } })
    m.on('dragend', () => render())
    m.on('dblclick', () => { site.edit(() => { const o = shapeOf(); if (o && o.length > 3) o.splice(i, 1) }); renderHandles() })
    m.addTo(G.handles)
    const n = pts[(i + 1) % pts.length]
    L.marker([(p.lat + n.lat) / 2, (p.lng + n.lng) / 2], { icon: icon('sb-vertex sb-vertex-mid'), title: 'Click to add a corner' })
      .on('click', () => { site.edit(() => { shapeOf()?.splice(i + 1, 0, { lat: (p.lat + n.lat) / 2, lng: (p.lng + n.lng) / 2 }) }); renderHandles() }).addTo(G.handles)
  })
}
watch(() => [R.value, site.selected, site.candidate, draft.value, units.value], render, { deep: true })
watch(() => [mode.value, site.selected, site.layout.sections.length, site.layout.obstructions.length, site.past.length], renderHandles)
watch(marker, (m) => { if (m && pin) pin.setLatLng(ll(m)) })

async function setBase(v: typeof baseView.value) {
  if (!map.value) return
  if (v !== 'street' && !GOOGLE_MAPS_KEY) { notice.value = { kind: 'warn', text: 'Google map views need a Google Maps API key on this deployment. Showing the OpenStreetMap street map.' }; v = 'street' }
  base?.remove()
  try { base = v === 'street' ? osmLayer() : await googleSatelliteLayer(GOOGLE_MAPS_KEY, fetch, v === 'google' ? 'roadmap' : v) }
  catch (e) { notice.value = { kind: 'error', text: `${(e as Error).message}. Showing the street map.` }; base = osmLayer(); v = 'street' }
  base.addTo(map.value); base.bringToBack(); baseView.value = v
}
let base: L.TileLayer | undefined
async function fullscreen() {
  if (document.fullscreenElement) await document.exitFullscreen()
  else await root.value?.requestFullscreen?.().catch(() => { notice.value = { kind: 'warn', text: 'Full screen is not available in this browser.' } })
  setTimeout(() => map.value?.invalidateSize(), 200)
}

// ── Equipment, analysis, saving, export ────────────────────────────────────
const moduleId = computed({
  get: () => site.layout.module.id ?? '',
  set: (id: string) => { const m = modules.value.find((x) => x.id === id); if (m) site.edit((Lt) => { Lt.module = { id: m.id, name: `${m.manufacturer} ${m.model}`, wp: m.wp, lengthM: m.lengthM, widthM: m.widthM, illustrative: m.illustrative || !m.verified } }) },
})
function autoPlace() {
  if (!site.layout.sections.length) { notice.value = { kind: 'warn', text: 'Detect or draw a roof first.' }; return }
  site.autoPlace()
  notice.value = R.value.totals.panelCount ? null : { kind: 'warn', text: 'No modules fit with these settings. Check setbacks, obstructions and module size.' }
}
function optimise() {
  if (!site.layout.sections.length) { notice.value = { kind: 'warn', text: 'Detect or draw a roof first.' }; return }
  compare.value = site.options(); showRight.value = true
}
async function analyse() {
  if (!R.value.totals.panelCount) { notice.value = { kind: 'warn', text: 'Place panels first.' }; return }
  await site.runAnalysis()
}
let timer: ReturnType<typeof setTimeout> | undefined
let ready = false
async function persist() {
  if (!project.value) return
  try { await projects.saveSite(project.value.id, site.snapshot()); saved.value = 'saved'; site.dirty = false } catch (e) { console.warn('[solbid] site save failed', e); saved.value = 'error' }
}
watch(() => [site.layout, site.analysis, site.analysisStale], () => { if (!ready) return; saved.value = 'saving'; clearTimeout(timer); timer = setTimeout(persist, 800) }, { deep: true })
async function saveNow() { clearTimeout(timer); saved.value = 'saving'; await persist(); notice.value = { kind: 'info', text: 'Project saved.' } }
async function saveVersion() {
  if (!project.value) return
  const note = prompt('Note for this version (optional)', '')
  if (note === null) return
  clearTimeout(timer); await persist()
  project.value = await projects.saveRevision(project.value.id, note)
  notice.value = { kind: 'info', text: `Saved as version ${(project.value.revision ?? 2) - 1}. You are now editing version ${project.value.revision}.` }
}
async function duplicate() {
  if (!project.value) return
  clearTimeout(timer); await persist()
  const p = await projects.duplicateProject(project.value.id)
  router.push(`/projects/${p.id}`)
}
function exportJson() { if (project.value) downloadJson(project.value, site.snapshot(), projects.customerName(project.value.customerId)) }

const notes3d = computed(() => { try { return R.value.origin ? sceneFromLayout(site.layout, R.value).notes : [] } catch { return [] } })
async function open3d() {
  if (!project.value || !R.value.origin) { notice.value = { kind: 'warn', text: 'Detect or draw a roof first.' }; return }
  if (project.value.design && !confirm('Replace this project’s current 3D design with one built from the site layout?')) return
  clearTimeout(timer); await persist()
  const b = sceneFromLayout(site.layout, R.value)
  scene.resetScene()
  Object.assign(scene.$state, { latitude: b.latitude, longitude: b.longitude, house: b.house, housePanels: b.housePanels, garage: b.garage, garagePanels: b.garagePanels, neighbors: b.neighbors, panelRatingWp: site.layout.module.wp })
  await projects.saveDesign(project.value.id, JSON.parse(JSON.stringify(serializeConfig(scene))))
  router.push(`/projects/${project.value.id}/design`)
}

function onKey(e: KeyboardEvent) {
  if ((e.target as HTMLElement)?.closest('input,select,textarea')) return
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) site.redo(); else site.undo() }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); site.redo() }
  else if (e.key === 'Escape') cancel()
  else if ((e.key === 'Delete' || e.key === 'Backspace') && site.selected) site.deleteSelected()
}
function resetAll() { if (confirm('Clear all roof sections, obstructions and panels?')) site.reset() }
const onFs = () => setTimeout(() => map.value?.invalidateSize(), 100)

onMounted(async () => {
  await projects.load()
  const p = projects.projects.find((x) => x.id === props.id || x.code === props.id)
  if (!p) { state.value = 'missing'; return }
  project.value = p
  site.open(p.id, p.siteType, p.site, p.latitude)
  modules.value = await repository().listModules()
  state.value = 'ready'
  await new Promise((r) => requestAnimationFrame(r))
  if (!mapEl.value) return
  const all = site.layout.sections.flatMap((s) => s.outline)
  const start: LatLng | null = all.length ? centroidLL(all) : p.latitude != null && p.longitude != null ? { lat: p.latitude, lng: p.longitude } : null
  const m = L.map(mapEl.value, { center: start ? ll(start) : [20.5937, 78.9629], zoom: start ? 19 : 5, maxZoom: 21, doubleClickZoom: false, preferCanvas: true, renderer })
  map.value = m
  ;(mapEl.value as HTMLDivElement & { __leaflet?: L.Map }).__leaflet = m // lets browser tests turn map coordinates into clicks
  Object.values(G).forEach((g) => g.addTo(m))
  m.on('click', onMapClick)
  marker.value = p.latitude != null && p.longitude != null ? { lat: p.latitude, lng: p.longitude } : start
  pin = L.marker(marker.value ? ll(marker.value) : m.getCenter(), { draggable: true, title: 'Project location — drag onto the building', icon: L.divIcon({ className: 'sb-pin', iconSize: [22, 22], iconAnchor: [11, 22] }) })
    .on('dragend', (e) => { const q = (e.target as L.Marker).getLatLng(); marker.value = { lat: q.lat, lng: q.lng } }).addTo(m)
  await setBase(GOOGLE_MAPS_KEY ? 'satellite' : 'street')
  if (all.length) m.fitBounds(L.latLngBounds(all.map(ll)).pad(0.3), { maxZoom: 20, animate: false })
  query.value = p.address ?? ''
  render()
  ready = true
  window.addEventListener('keydown', onKey)
  document.addEventListener('fullscreenchange', onFs)
})
onBeforeUnmount(() => { window.removeEventListener('keydown', onKey); document.removeEventListener('fullscreenchange', onFs); if (timer) { clearTimeout(timer); void persist() } try { map.value?.stop(); map.value?.off(); map.value?.remove() } catch { /* map already gone */ } })

// ── Panel helpers ────────────────────────────────────────────────────────────
const sel = computed(() => site.selected)
const selSection = computed(() => (sel.value?.type === 'section' ? site.section(sel.value.id) : undefined))
const selSectionR = computed(() => R.value.sections.find((s) => s.id === selSection.value?.id))
const selObs = computed(() => (sel.value?.type === 'obstruction' ? site.layout.obstructions.find((o) => o.id === sel.value!.id) : undefined))
const selPanel = computed(() => (sel.value?.type === 'panel' ? R.value.modules.find((m) => m.id === sel.value!.id) : undefined))
const upd = (patch: Record<string, unknown>) => selSection.value && site.updateSection(selSection.value.id, patch)
const num = (e: Event) => Number((e.target as HTMLInputElement).value)
const T = computed(() => R.value.totals)
const A = computed(() => (site.analysis && !site.analysisStale ? site.analysis : null))
const maxMonth = computed(() => Math.max(1, ...(A.value?.monthlyKWh ?? [1])))
const MONTHS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D']
const srcLabel: Record<RoofSource, string> = { osm: 'OpenStreetMap', google_solar: 'Google Solar API box', google_mask: 'Google building mask', drawn: 'Drawn' }
</script>

<template>
  <div ref="root" class="sb-site">
    <div v-if="state === 'missing'" class="sb-page"><main class="sb-main sb-narrow"><p class="sb-alert sb-alert-danger">Project not found. <RouterLink to="/">Back to projects</RouterLink></p></main></div>
    <template v-else-if="state === 'ready' && project">
      <header class="sb-site-bar">
        <RouterLink to="/" class="sb-projectbar-home" aria-label="Back to projects"><img src="/brand/solbid-logo.png" alt="SOLBID" width="820" height="221" /></RouterLink>
        <div class="sb-site-title"><span class="sb-eyebrow">Solar Designer · Site · v{{ project.revision ?? 1 }}</span><RouterLink :to="`/projects/${project.id}`" class="sb-projectbar-name">{{ project.name }}</RouterLink></div>
        <form class="sb-site-search" role="search" @submit.prevent="search">
          <input v-model="query" type="search" placeholder="Address, PIN code or coordinates" aria-label="Search address, PIN code or coordinates" autocomplete="off" data-in="search" />
          <button type="submit" class="sb-btn" :disabled="busy === 'search'">{{ busy === 'search' ? 'Searching…' : 'Search' }}</button>
          <button type="button" class="sb-btn sb-btn-ghost" :disabled="busy === 'gps'" title="Use my current location (asks permission)" @click="gps">{{ busy === 'gps' ? 'Locating…' : 'GPS' }}</button>
          <ul v-if="suggestions.length" class="sb-site-sugg" role="listbox"><li v-for="s in suggestions" :key="s.id"><button type="button" @click="pick(s)">{{ s.text }}</button></li><li class="sb-site-powered">Powered by Google</li></ul>
        </form>
        <div class="sb-site-bar-right">
          <div class="sb-seg" role="group" aria-label="Units"><button type="button" :aria-pressed="units === 'metric'" @click="site.layout.units = 'metric'">m</button><button type="button" :aria-pressed="units === 'imperial'" data-act="imperial" @click="site.layout.units = 'imperial'">ft</button></div>
          <span class="sb-projectbar-state" :data-state="saved">{{ saved === 'saving' ? 'Saving…' : saved === 'error' ? 'Not saved' : 'Saved' }}</span>
          <button type="button" class="sb-projectbar-toggle sb-only-narrow" :aria-pressed="showLeft" data-act="toggle-tools" @click="showLeft = !showLeft; showRight = false">Tools</button>
          <button type="button" class="sb-projectbar-toggle sb-only-narrow" :aria-pressed="showRight" data-act="toggle-stats" @click="showRight = !showRight; showLeft = false">Results</button>
        </div>
      </header>

      <div class="sb-site-body">
        <!-- Left: roof sections, selection editor, drawing tools -->
        <aside v-show="showLeft" class="sb-site-left" aria-label="Design tools" data-tools>
          <div class="sb-site-tools-grid" role="toolbar" aria-label="Drawing tools">
            <div class="sb-seg" role="group" aria-label="Shape"><button type="button" :aria-pressed="shape === 'polygon'" @click="shape = 'polygon'">Polygon</button><button type="button" :aria-pressed="shape === 'rect'" data-act="rect" @click="shape = 'rect'">Rectangle</button></div>
            <button type="button" class="sb-tool" :aria-pressed="mode === 'measure'" data-act="measure" @click="mode === 'measure' ? cancel() : start('measure')">Measure</button>
            <button type="button" class="sb-tool" :aria-pressed="mode === 'edit'" data-act="edit" :disabled="!sel || sel.type === 'panel'" @click="mode = mode === 'edit' ? 'idle' : 'edit'">Edit corners</button>
            <button type="button" class="sb-tool" :aria-pressed="mode === 'add-panel'" data-act="add-panel" :disabled="!site.layout.sections.length" @click="mode === 'add-panel' ? cancel() : start('add-panel')">Add panel</button>
            <button type="button" class="sb-tool" data-act="undo" :disabled="!site.canUndo" title="Undo (Ctrl+Z)" @click="site.undo()">Undo</button>
            <button type="button" class="sb-tool" data-act="redo" :disabled="!site.canRedo" title="Redo (Ctrl+Y)" @click="site.redo()">Redo</button>
            <button type="button" class="sb-tool" data-act="delete" :disabled="!sel" @click="site.deleteSelected()">Delete</button>
            <button type="button" class="sb-tool" data-act="reset" :disabled="!site.layout.sections.length && !site.layout.obstructions.length" @click="resetAll">Reset</button>
          </div>

          <h3>Roof sections</h3>
          <p v-if="!site.layout.sections.length" class="sb-site-meta">None yet. Detect the roof or draw one. Large sites can have several buildings or sheds; add each as a section.</p>
          <ul class="sb-site-list">
            <li v-for="s in R.sections" :key="s.id"><button type="button" :aria-pressed="sel?.id === s.id" :data-section="site.section(s.id)?.name" @click="site.selected = { type: 'section', id: s.id }">
              <strong>{{ site.section(s.id)?.name }}</strong><span>{{ fmtArea(s.grossAreaM2, units) }} · {{ s.panelCount }} modules</span></button></li>
          </ul>
          <h3 v-if="site.layout.obstructions.length">Obstructions</h3>
          <ul class="sb-site-list">
            <li v-for="o in site.layout.obstructions" :key="o.id"><button type="button" :aria-pressed="sel?.id === o.id" @click="site.selected = { type: 'obstruction', id: o.id }"><strong>{{ OBSTRUCTIONS[o.kind].label }}</strong><span>clearance {{ fmtLen(o.clearanceM, units) }}</span></button></li>
          </ul>

          <!-- Selected section -->
          <div v-if="selSection" class="sb-site-form" data-form="section">
            <h3>{{ selSection.name }}</h3>
            <p class="sb-site-meta">Outline: {{ srcLabel[selSection.source] }}{{ selSection.confirmed ? ' · confirmed' : '' }}<template v-if="selSectionR"> · plan {{ fmtArea(selSectionR.grossAreaM2, units) }}<template v-if="selSectionR.slopeAreaM2 !== selSectionR.grossAreaM2"> · slope {{ fmtArea(selSectionR.slopeAreaM2, units) }}</template></template></p>
            <label>Name<input :value="selSection.name" data-in="name" @change="upd({ name: ($event.target as HTMLInputElement).value })" /></label>
            <label>Roof type<select :value="selSection.kind" data-in="kind" @change="upd({ kind: ($event.target as HTMLSelectElement).value as SectionKind })"><option v-for="(k, key) in SECTION_KINDS" :key="key" :value="key">{{ k.label }}</option></select></label>
            <label>Height (m)<input type="number" min="0" step="0.5" :value="selSection.heightM" data-in="height" @change="upd({ heightM: num($event), heightSource: 'manual' })" /></label>
            <p v-if="selSection.heightSource === 'google_dsm'" class="sb-site-meta">Height from Google’s surface model — correct it if a survey says otherwise.</p>
            <template v-if="selSection.kind === 'shed' || selSection.kind === 'pitched'">
              <label>Roof pitch (°)<input type="number" min="0" max="60" step="1" :value="selSection.pitchDeg" data-in="pitch" @change="upd({ pitchDeg: num($event) })" /></label>
              <label>Slope faces (° from north)<input type="number" min="0" max="359" step="1" :value="selSection.facingDeg" data-in="facing" @change="upd({ facingDeg: num($event) })" /></label>
            </template>
            <label>Mounting<select :value="selSection.mount" data-in="mount" @change="upd({ mount: ($event.target as HTMLSelectElement).value, rowBearingDeg: undefined })"><option v-for="(m, key) in MOUNT_MODES" :key="key" :value="key">{{ m }}</option></select></label>
            <label v-if="selSection.mount !== 'flush'">Module tilt (°)<input type="number" min="0" max="45" step="1" :value="selSection.tiltDeg" data-in="tilt" @change="upd({ tiltDeg: num($event) })" /></label>
            <label>Edge setback (m)<input type="number" min="0" step="0.1" :value="selSection.setbackM" data-in="setback" @change="upd({ setbackM: num($event) })" /></label>
            <label class="sb-check"><input type="checkbox" :checked="selSection.rowBearingDeg == null" @change="upd({ rowBearingDeg: ($event.target as HTMLInputElement).checked ? undefined : Math.round(selSectionR?.rowBearingDeg ?? 90) })" /> Row direction automatic<template v-if="selSectionR"> ({{ selSectionR.rowBearingDeg.toFixed(0) }}°)</template></label>
            <label v-if="selSection.rowBearingDeg != null">Rows run at (° from north)<input type="number" min="0" max="179" step="1" :value="selSection.rowBearingDeg" @change="upd({ rowBearingDeg: num($event) })" /></label>
          </div>
          <div v-else-if="selObs" class="sb-site-form" data-form="obstruction">
            <h3>{{ OBSTRUCTIONS[selObs.kind].label }}</h3>
            <label>Type<select :value="selObs.kind" @change="site.edit(() => { selObs!.kind = ($event.target as HTMLSelectElement).value as ObstructionKind })"><option v-for="(o, key) in OBSTRUCTIONS" :key="key" :value="key">{{ o.label }}</option></select></label>
            <label>Clearance around it (m)<input type="number" min="0" step="0.1" :value="selObs.clearanceM" data-in="clearance" @change="site.edit(() => { selObs!.clearanceM = num($event) })" /></label>
            <label>Height (m)<input type="number" min="0" step="0.1" :value="selObs.heightM ?? ''" placeholder="not set" @change="site.edit(() => { selObs!.heightM = ($event.target as HTMLInputElement).value === '' ? undefined : num($event) })" /></label>
            <p class="sb-site-meta">{{ OBSTRUCTIONS[selObs.kind].casts ? 'Shown as a shading block in 3D at this height.' : 'Excluded from the usable area; no shading modelled.' }}</p>
          </div>
          <div v-else-if="selPanel" class="sb-site-form" data-form="panel">
            <h3>Module</h3>
            <p class="sb-site-meta" data-panel-state>{{ selPanel.custom ? (selPanel.valid ? 'Manually placed' : 'Does not fit here: outside the usable area or overlapping. Not counted.') : 'Placed automatically' }}</p>
            <div class="sb-nudge">
              <button type="button" aria-label="Move north" @click="site.transformPanel(selPanel!.id, { dy: 0.25 })">↑</button>
              <button type="button" aria-label="Move west" @click="site.transformPanel(selPanel!.id, { dx: -0.25 })">←</button>
              <button type="button" aria-label="Rotate 90 degrees" data-act="rotate" @click="site.transformPanel(selPanel!.id, { rotate: true })">⟳</button>
              <button type="button" aria-label="Move east" data-act="east" @click="site.transformPanel(selPanel!.id, { dx: 0.25 })">→</button>
              <button type="button" aria-label="Move south" @click="site.transformPanel(selPanel!.id, { dy: -0.25 })">↓</button>
            </div>
            <p class="sb-site-meta">Moves are 25 cm. Delete removes this module.</p>
          </div>
        </aside>

        <!-- Centre: map -->
        <div class="sb-site-map">
          <div ref="mapEl" class="sb-site-leaflet" :class="{ 'is-drawing': mode !== 'idle' && mode !== 'edit' }" data-site-map></div>
          <div class="sb-site-maptools">
            <div class="sb-seg" role="group" aria-label="Map view">
              <button type="button" :aria-pressed="baseView === 'street'" @click="setBase('street')">OpenStreetMap</button>
              <button type="button" :aria-pressed="baseView === 'google'" :disabled="!GOOGLE_MAPS_KEY" @click="setBase('google')">Google map</button>
              <button type="button" :aria-pressed="baseView === 'satellite'" :disabled="!GOOGLE_MAPS_KEY" @click="setBase('satellite')">Satellite</button>
              <button type="button" :aria-pressed="baseView === 'hybrid'" :disabled="!GOOGLE_MAPS_KEY" @click="setBase('hybrid')">Hybrid</button>
            </div>
            <button type="button" class="sb-btn sb-btn-ghost" title="Full screen" aria-label="Full screen" @click="fullscreen">⤢</button>
            <button type="button" class="sb-btn sb-btn-ghost" :disabled="!marker" data-act="save-location" title="Save the pin as the project location" @click="saveLocation">Set project location</button>
          </div>
          <div v-if="mode === 'roof' || mode === 'obstacle' || mode === 'measure'" class="sb-site-chip-row">
            <span class="sb-site-chip" data-chip>{{ mode === 'measure' ? `Measuring · ${fmtLen(measureM, units)}` : `${mode === 'roof' ? 'Drawing roof' : 'Drawing ' + OBSTRUCTIONS[obstacleKind].label.toLowerCase()} · ${draft.length} points` }}</span>
            <button v-if="mode !== 'measure' && shape === 'polygon'" type="button" class="sb-btn sb-btn-primary" data-act="finish" @click="finish">Finish</button>
            <button type="button" class="sb-btn" :disabled="!draft.length" @click="draft = draft.slice(0, -1)">Undo point</button>
            <button type="button" class="sb-btn sb-btn-ghost" @click="cancel">{{ mode === 'measure' ? 'Done' : 'Cancel' }}</button>
          </div>
          <div v-if="site.candidate" class="sb-site-confirm" role="dialog" aria-label="Confirm the building" data-candidate>
            <strong>Is this the customer’s building?</strong>
            <p>{{ site.candidate.note }}</p>
            <div class="sb-row"><button type="button" class="sb-btn sb-btn-primary" data-act="confirm" @click="confirmCandidate">Yes, use this roof</button><button type="button" class="sb-btn" data-act="reject" @click="rejectCandidate">Not this building</button></div>
          </div>
          <p v-if="notice" class="sb-site-notice" :data-kind="notice.kind" role="status" data-site-notice>{{ notice.text }}</p>
          <p v-if="!GOOGLE_MAPS_KEY" class="sb-site-basemap-note">OpenStreetMap street map. Satellite, hybrid and Google map views appear when a Google Maps API key is configured.</p>
        </div>

        <!-- Right: solar potential dashboard -->
        <aside v-show="showRight" class="sb-site-panel" aria-label="Solar potential" data-results>
          <h2>Solar potential</h2>
          <dl class="sb-site-stats">
            <div><dt>Total roof area <i class="sb-src">drawn</i></dt><dd data-site="roof">{{ T.grossAreaM2 ? fmtArea(T.grossAreaM2, units) : '—' }}</dd></div>
            <div><dt>Excluded <i class="sb-src">computed</i></dt><dd data-site="excluded">{{ T.grossAreaM2 ? fmtArea(T.excludedAreaM2, units) : '—' }}</dd></div>
            <div><dt>Usable area <i class="sb-src">computed</i></dt><dd data-site="usable">{{ T.grossAreaM2 ? fmtArea(T.usableAreaM2, units) : '—' }}</dd></div>
            <div><dt>Modules</dt><dd data-site="count">{{ site.layout.placed || site.layout.custom.length ? T.panelCount.toLocaleString('en-IN') : '—' }}</dd></div>
            <div><dt>Module wattage <i class="sb-src">{{ site.layout.module.illustrative ? 'illustrative' : 'library' }}</i></dt><dd data-site="wp">{{ site.layout.module.wp }} Wp</dd></div>
            <div><dt>DC capacity</dt><dd data-site="kwp">{{ T.panelCount ? fmtKWp(T.dcKWp) : '—' }}</dd></div>
            <div class="sb-site-wide"><dt>Annual generation <i class="sb-src">{{ A ? (A.source === 'pvgis' ? 'simulated · PVGIS' : 'simulated · clear-sky') : 'not run' }}</i></dt><dd data-site="annual">
              <template v-if="site.analysing">Calculating…</template>
              <template v-else-if="A">{{ A.source === 'pvgis' ? '' : 'up to ' }}{{ fmtKWh(A.annualKWh) }}
                <small>{{ A.source === 'pvgis' ? `PVGIS weather data, ${A.deratePct}% system derate, before shading` : 'clear-sky upper limit (no clouds or monsoon), before shading — enable PVGIS for a realistic estimate' }}</small></template>
              <template v-else-if="T.panelCount"><button type="button" class="sb-link" data-act="analyse-inline" @click="analyse">{{ site.analysisStale && site.analysis ? 'Out of date — run analysis' : 'Run analysis' }}</button></template>
              <template v-else>—</template>
            </dd></div>
            <div><dt>Specific yield</dt><dd data-site="specific">{{ A ? `${A.specificYield} kWh/kWp` : '—' }}</dd></div>
            <div><dt>Solar exposure</dt><dd data-site="exposure">{{ A ? `${A.exposureKWhM2} kWh/m²` : '—' }}</dd></div>
            <div class="sb-site-wide"><dt>Shading impact</dt><dd class="sb-site-small">Not validated in 2D. Run the shading analysis in the 3D view.</dd></div>
          </dl>
          <div v-if="A?.monthlyKWh?.length" class="sb-months" role="img" :aria-label="`Monthly generation, ${A.source === 'pvgis' ? 'PVGIS' : 'clear-sky upper limit'}`" data-site="monthly">
            <div v-for="(v, i) in A.monthlyKWh" :key="i" class="sb-month" :title="fmtKWh(v)"><span :style="{ height: `${(v / maxMonth) * 100}%` }"></span><em>{{ MONTHS[i] }}</em></div>
          </div>

          <div v-if="site.layout.google" class="sb-site-ref" data-site="google">
            <strong>Google Solar API <i class="sb-src">API-derived</i></strong>
            <span>Imagery {{ site.layout.google.quality.toLowerCase() }}{{ site.layout.google.imageryDate ? `, ${site.layout.google.imageryDate}` : '' }} · {{ site.layout.google.segments }} roof planes<template v-if="site.layout.google.roofAreaM2"> · roof {{ fmtArea(site.layout.google.roofAreaM2, units) }}</template></span>
            <span v-if="site.layout.google.maxPanels">Google’s layout: up to {{ site.layout.google.maxPanels }} panels of {{ site.layout.google.panelCapacityW }} W<template v-if="site.layout.google.bestConfigKWh"> · {{ fmtKWh(site.layout.google.bestConfigKWh) }}/yr DC, before losses</template></span>
            <span v-if="site.layout.google.maxSunshineHoursPerYear">Up to {{ Math.round(site.layout.google.maxSunshineHoursPerYear) }} sunshine hours a year</span>
          </div>

          <details class="sb-site-settings" open>
            <summary>Module</summary>
            <label>From library<select v-model="moduleId" data-in="module"><option value="" disabled>{{ site.layout.module.name }}</option><option v-for="m in modules" :key="m.id" :value="m.id">{{ m.manufacturer }} · {{ m.model }} · {{ m.wp }} Wp{{ m.illustrative || !m.verified ? ' (illustrative)' : '' }}</option></select></label>
            <p v-if="site.layout.module.illustrative" class="sb-site-meta sb-warn">Illustrative module: add the chosen module from its datasheet in the <RouterLink to="/equipment">equipment library</RouterLink> before quoting.</p>
            <label class="sb-check"><input v-model="site.layout.portrait" type="checkbox" data-in="portrait" /> Portrait (long side up the tilt)</label>
          </details>
          <details class="sb-site-settings">
            <summary>Spacing and losses</summary>
            <label class="sb-check"><input v-model="site.layout.rowGapAuto" type="checkbox" /> Row gap from winter-solstice shading</label>
            <label v-if="!site.layout.rowGapAuto">Row gap (m)<input v-model.number="site.layout.rowGapM" type="number" min="0" step="0.05" /></label>
            <label>Maintenance corridor every (rows)<input v-model.number="site.layout.corridorEvery" type="number" min="0" step="1" data-in="corridor-every" /></label>
            <label>Corridor width (m)<input v-model.number="site.layout.corridorM" type="number" min="0" step="0.1" /></label>
            <label>System derate (%)<input v-model.number="site.layout.deratePct" type="number" min="50" max="100" step="1" /></label>
          </details>

          <div v-if="compare" class="sb-compare" data-compare>
            <h3>Compare layouts</h3>
            <table><thead><tr><th>Layout</th><th>Modules</th><th>kWp</th><th>Space used</th><th></th></tr></thead>
              <tbody><tr v-for="o in compare" :key="o.label"><td>{{ o.label }}</td><td>{{ o.panelCount }}</td><td>{{ o.dcKWp.toFixed(1) }}</td><td>{{ o.usedPct }}%</td><td><button type="button" class="sb-link" @click="site.applyOption(o); compare = null">Use</button></td></tr></tbody></table>
            <p class="sb-site-meta">Run the analysis after choosing to see generation. East–west layouts fit more capacity but yield less per kWp.</p>
          </div>

          <div v-if="notes3d.length" class="sb-site-meta"><strong>3D model notes</strong><ul><li v-for="n in notes3d" :key="n">{{ n }}</li></ul></div>

          <details class="sb-site-settings">
            <summary>Versions and export</summary>
            <div class="sb-site-actions">
              <button type="button" class="sb-btn" data-act="version" @click="saveVersion">Save as new version</button>
              <button type="button" class="sb-btn" data-act="duplicate" @click="duplicate">Duplicate project</button>
              <button type="button" class="sb-btn" data-act="json" @click="exportJson">Download design data (JSON)</button>
              <RouterLink class="sb-btn" :to="`/projects/${project.id}/report`" data-act="report">Feasibility report (PDF)</RouterLink>
            </div>
          </details>
        </aside>
      </div>

      <!-- Bottom: workflow -->
      <footer class="sb-site-flow" role="toolbar" aria-label="Design workflow">
        <button type="button" class="sb-btn sb-btn-primary" data-act="detect" :disabled="busy === 'detect'" @click="detect">{{ busy === 'detect' ? 'Detecting…' : 'Detect roof' }}</button>
        <button type="button" class="sb-btn" data-act="draw" :aria-pressed="mode === 'roof'" @click="start('roof')">Draw roof</button>
        <span class="sb-flow-split"><select v-model="obstacleKind" aria-label="Obstruction type" data-in="obstacle-kind"><option v-for="(o, key) in OBSTRUCTIONS" :key="key" :value="key">{{ o.label }}</option></select>
          <button type="button" class="sb-btn" data-act="obstacle" :disabled="!site.layout.sections.length" @click="start('obstacle')">Add obstruction</button></span>
        <button type="button" class="sb-btn" data-act="place" :disabled="!site.layout.sections.length" @click="autoPlace">Auto place panels</button>
        <button type="button" class="sb-btn" data-act="optimise" :disabled="!site.layout.sections.length" @click="optimise">Optimise layout</button>
        <button type="button" class="sb-btn" data-act="open3d" :disabled="!site.layout.sections.length" @click="open3d">Open 3D view</button>
        <button type="button" class="sb-btn" data-act="analyse" :disabled="!T.panelCount || site.analysing" @click="analyse">{{ site.analysing ? 'Analysing…' : 'Run analysis' }}</button>
        <button type="button" class="sb-btn sb-btn-primary" data-act="save" @click="saveNow">Save project</button>
      </footer>
    </template>
  </div>
</template>
