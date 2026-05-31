<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useSceneStore, defaultPanelArrayForSlope, type Building, type BuildingPanels, type PanelArray } from '../stores/scene'
import { roofSlopes, type RoofSlope } from '../three/roofs'
import { reactive, onMounted } from 'vue'
import BuildingFields from './BuildingFields.vue'
import LocationFields from './sections/LocationFields.vue'
import NeighborsList from './sections/NeighborsList.vue'
import PanelsPicker from './PanelsPicker.vue'
import AnalysisFields from './sections/AnalysisFields.vue'

const props = defineProps<{ detent: 'peek' | 'half' | 'full' }>()
const emit = defineEmits<{ (e: 'set-detent', d: 'peek' | 'half' | 'full'): void }>()

const store = useSceneStore()
const { dayOfYear, hour, garage, house, garagePanels, housePanels, neighbors } = storeToRefs(store)

type TabId = 'quick' | 'location' | 'buildings' | 'panels' | 'analysis'

interface Tab { id: TabId; label: string }

const tabs: Tab[] = [
  { id: 'quick',     label: 'Quick' },
  { id: 'location',  label: 'Location' },
  { id: 'buildings', label: 'Buildings' },
  { id: 'panels',    label: 'Panels' },
  { id: 'analysis',  label: 'Analysis' }
]

// Per-sub-section collapse state for the Buildings tab. Shares the same
// localStorage key as the desktop sidebar so opening a building once on
// either surface is remembered everywhere.
const subOpen = reactive<Record<'house' | 'garage' | 'neighbors', boolean>>({
  house: true,
  garage: true,
  neighbors: true
})
onMounted(() => {
  try {
    const raw = localStorage.getItem('solix.sections')
    if (!raw) return
    const data = JSON.parse(raw)
    for (const k of ['house', 'garage', 'neighbors'] as const) {
      if (typeof data[k] === 'boolean') subOpen[k] = data[k]
    }
  } catch { /* ignore corrupt prefs */ }
})

const activeTab = ref<TabId>('quick')

function setTab(id: TabId) {
  activeTab.value = id
  // Auto-expand to half if currently peeking — gives the tab content room.
  if (props.detent === 'peek') emit('set-detent', 'half')
}

// Imperative API used by the tutorial overlay to walk users through tabs.
function openTab(id: TabId) {
  setTab(id)
}

defineExpose({ openTab })

// ── Quick-tab data: per-slope chip selector + tilt/roll/track-sun ───────
interface SlopeEntry {
  key: string
  ownerLabel: string
  slopeLabel: string
  building: Building
  slope: RoofSlope
  bp: BuildingPanels
  slopeId: string
  panels: PanelArray | null
  enabled: boolean
  count: number
}

function entriesFor(b: Building, bp: BuildingPanels, owner: string, ownerLabel: string): SlopeEntry[] {
  // Disabled buildings contribute no chips — they're not in the scene.
  if (b.enabled === false) return []
  return roofSlopes(b).map(s => {
    const p = bp.bySlope[s.id] ?? null
    const enabled = !!(bp.enabled && p?.enabled)
    const count = enabled && p ? p.rows * p.cols * p.groupRows * p.groupCols : 0
    return {
      key: `${owner}:${s.id}`,
      ownerLabel,
      slopeLabel: s.label,
      building: b,
      slope: s,
      bp,
      slopeId: s.id,
      panels: p,
      enabled,
      count
    }
  })
}

const entries = computed<SlopeEntry[]>(() => [
  ...entriesFor(garage.value, garagePanels.value, 'garage', 'Garage'),
  ...entriesFor(house.value, housePanels.value, 'house', house.value.kind === 'apartment' ? 'Apartment' : 'House')
])

const selectedKey = ref<string>('')
watch(entries, (list) => {
  if (!list.find(e => e.key === selectedKey.value)) {
    const firstEnabled = list.find(e => e.enabled)
    selectedKey.value = (firstEnabled ?? list[0])?.key ?? ''
  }
}, { immediate: true })

const selected = computed<SlopeEntry | null>(() =>
  entries.value.find(e => e.key === selectedKey.value) ?? null
)

function enableSelected() {
  const s = selected.value
  if (!s) return
  s.bp.enabled = true
  if (!s.bp.bySlope[s.slopeId]) {
    s.bp.bySlope[s.slopeId] = defaultPanelArrayForSlope(s.building, s.slope, true)
  } else {
    s.bp.bySlope[s.slopeId].enabled = true
  }
}

function chipShort(label: string): string {
  return label.toUpperCase().replace(/\s+/g, ' ')
}

function dateLabel(d: number): string {
  const year = new Date().getFullYear()
  const date = new Date(year, 0, 1)
  date.setDate(d)
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function formatHour(h: number): string {
  const hh = Math.floor(h)
  const mm = Math.floor((h - hh) * 60)
  return `${hh.toString().padStart(2, '0')}:${mm.toString().padStart(2, '0')}`
}

// ── Drag-to-resize the sheet, snapping to one of three detents ──────────
const sheetEl = ref<HTMLElement | null>(null)
const dragH = ref<number | null>(null)
let dragStart = 0
let startH = 0

function onHandlePointerDown(ev: PointerEvent) {
  if (!sheetEl.value) return
  ;(ev.target as HTMLElement).setPointerCapture?.(ev.pointerId)
  dragStart = ev.clientY
  startH = sheetEl.value.getBoundingClientRect().height
  dragH.value = startH
}

function onHandlePointerMove(ev: PointerEvent) {
  if (dragH.value == null) return
  const dy = ev.clientY - dragStart
  dragH.value = Math.max(60, Math.min(window.innerHeight, startH - dy))
}

function onHandlePointerUp(ev: PointerEvent) {
  if (dragH.value == null) return
  const h = dragH.value
  const vh = window.innerHeight
  // Approximate target heights for nearest-detent picking. Final resting
  // position is set by the CSS detent class (which uses dvh + safe-area
  // insets), so these only need to be in the right neighbourhood.
  const targets: ['peek' | 'half' | 'full', number][] = [
    ['peek', 150],
    ['half', vh * 0.55],
    ['full', vh * 0.92]
  ]
  let best = targets[0]
  let bestDist = Infinity
  for (const t of targets) {
    const d = Math.abs(h - t[1])
    if (d < bestDist) { bestDist = d; best = t }
  }
  dragH.value = null
  ;(ev.target as HTMLElement).releasePointerCapture?.(ev.pointerId)
  emit('set-detent', best[0])
}
</script>

<template>
  <section
    ref="sheetEl"
    class="m-sheet"
    :class="[`detent-${props.detent}`]"
    :style="dragH != null ? { height: dragH + 'px' } : undefined"
  >
    <div
      class="m-sheet-handle"
      @pointerdown="onHandlePointerDown"
      @pointermove="onHandlePointerMove"
      @pointerup="onHandlePointerUp"
      @pointercancel="onHandlePointerUp"
    >
      <span class="m-sheet-grip"></span>
    </div>

    <!-- Peek mode: just Date + Hour, mirroring the desktop collapsed bar.
         The tab strip and tab content are hidden until the user expands
         the sheet, so the collapsed surface is dedicated to scrubbing time. -->
    <div v-show="props.detent === 'peek'" class="m-sheet-peek">
      <label class="m-time-row">
        <span class="lbl">DATE</span>
        <input type="range" min="1" max="365" step="1" v-model.number="dayOfYear" />
        <span class="val">{{ dateLabel(dayOfYear) }}</span>
      </label>
      <label class="m-time-row">
        <span class="lbl">HOUR</span>
        <input type="range" min="0" max="24" step="0.25" v-model.number="hour" />
        <span class="val">{{ formatHour(hour) }}</span>
      </label>
    </div>

    <!-- Tab strip: horizontally scrollable -->
    <nav v-show="props.detent !== 'peek'" class="m-tabs" role="tablist">
      <button
        v-for="t in tabs"
        :key="t.id"
        class="m-tab"
        :class="{ active: activeTab === t.id }"
        role="tab"
        :aria-selected="activeTab === t.id"
        @click="setTab(t.id)"
      >{{ t.label }}</button>
    </nav>

    <div v-show="props.detent !== 'peek'" class="m-sheet-content" :class="`tab-${activeTab}`">

      <!-- ── QUICK ── -->
      <template v-if="activeTab === 'quick'">
        <div class="m-slope-chips" v-if="entries.length">
          <button
            v-for="e in entries"
            :key="e.key"
            class="m-slope-chip"
            :class="{ active: e.key === selectedKey, off: !e.enabled }"
            @click="selectedKey = e.key"
          >
            <span class="name">{{ chipShort(e.ownerLabel) }}·{{ chipShort(e.slopeLabel) }}</span>
            <span class="count">{{ e.count }} PNL</span>
          </button>
        </div>

        <div class="m-time-block">
          <label class="m-time-row">
            <span class="lbl">DATE</span>
            <input type="range" min="1" max="365" step="1" v-model.number="dayOfYear" />
            <span class="val">{{ dateLabel(dayOfYear) }}</span>
          </label>
          <label class="m-time-row">
            <span class="lbl">HOUR</span>
            <input type="range" min="0" max="24" step="0.25" v-model.number="hour" />
            <span class="val">{{ formatHour(hour) }}</span>
          </label>
        </div>

        <div class="m-panel-controls" v-if="selected">
          <template v-if="selected.enabled && selected.panels">
            <div class="m-ctrl-card">
              <div class="lbl">TILT</div>
              <div class="val">{{ selected.panels.rotX }}°</div>
              <input
                type="range" min="-90" max="90" step="1"
                v-model.number="selected.panels.rotX"
                :disabled="selected.panels.trackSun"
              />
            </div>
            <div class="m-ctrl-card">
              <div class="lbl">ROLL</div>
              <div class="val">{{ selected.panels.rotZ }}°</div>
              <input
                type="range" min="-90" max="90" step="1"
                v-model.number="selected.panels.rotZ"
                :disabled="selected.panels.trackSun"
              />
            </div>
            <label class="m-track-toggle">
              <span class="label">Track sun</span>
              <span class="switch">
                <input type="checkbox" v-model="selected.panels.trackSun" />
                <span class="track"><span class="thumb"></span></span>
              </span>
            </label>
          </template>
          <template v-else>
            <div class="m-empty">
              <p>No panels on <strong>{{ selected.ownerLabel }} · {{ selected.slopeLabel }}</strong>.</p>
              <button class="m-enable-btn" @click="enableSelected">Add panels here</button>
            </div>
          </template>
        </div>
      </template>

      <!-- ── Other section tabs reuse the desktop section components ── -->
      <div v-else class="m-tab-form">
        <LocationFields v-if="activeTab === 'location'" />

        <!-- BUILDINGS combo tab — House + Garage + Neighbors as sub-collapsibles -->
        <template v-else-if="activeTab === 'buildings'">
          <div data-tour="buildings">
          <template v-if="house.enabled !== false">
            <h3 class="collapsible sub" :class="{ open: subOpen.house }" @click="subOpen.house = !subOpen.house">
              <svg class="chev" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6" /></svg>
              <span>{{ house.kind === 'apartment' ? 'Apartment' : 'House' }}</span>
              <button class="trash-btn" @click.stop="store.deleteHouse()" :title="`Delete ${house.kind === 'apartment' ? 'apartment' : 'house'}`" :aria-label="`Delete ${house.kind === 'apartment' ? 'apartment' : 'house'}`">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="3 6 5 6 21 6" />
                  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                  <path d="M10 11v6M14 11v6" />
                  <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                </svg>
              </button>
            </h3>
            <div v-show="subOpen.house">
              <BuildingFields :building="house" />
            </div>
          </template>

          <template v-if="garage.enabled !== false">
            <h3 class="collapsible sub" :class="{ open: subOpen.garage }" @click="subOpen.garage = !subOpen.garage">
              <svg class="chev" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6" /></svg>
              <span>Garage</span>
              <button class="trash-btn" @click.stop="store.deleteGarage()" title="Delete garage" aria-label="Delete garage">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="3 6 5 6 21 6" />
                  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                  <path d="M10 11v6M14 11v6" />
                  <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                </svg>
              </button>
            </h3>
            <div v-show="subOpen.garage">
              <BuildingFields :building="garage" />
            </div>
          </template>

          <div class="add-building-row" v-if="house.enabled === false || garage.enabled === false">
            <button v-if="house.enabled === false" class="action-btn full" @click="store.addHouse()">+ Add house</button>
            <button v-if="house.enabled === false" class="action-btn full" @click="store.addApartment()">+ Add apartment</button>
            <button v-if="garage.enabled === false" class="action-btn full" @click="store.addGarage()">+ Add garage</button>
          </div>

          <h3 class="collapsible sub" :class="{ open: subOpen.neighbors }" @click="subOpen.neighbors = !subOpen.neighbors">
            <svg class="chev" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6" /></svg>
            <span>Neighbors</span>
            <span class="count-pill">{{ neighbors.length }}</span>
          </h3>
          <div v-show="subOpen.neighbors">
            <NeighborsList />
          </div>
          </div>
        </template>

        <template v-else-if="activeTab === 'panels'">
          <PanelsPicker
            v-if="garage.enabled !== false || house.enabled !== false"
            :buildings="[
              ...(garage.enabled !== false ? [{ building: garage, bp: garagePanels, ownerLabel: 'Garage', owner: 'garage' }] : []),
              ...(house.enabled  !== false ? [{ building: house,  bp: housePanels,  ownerLabel: house.kind === 'apartment' ? 'Apartment' : 'House',  owner: 'house'  }] : [])
            ]"
          />
          <p v-else class="hint">
            Add a house or garage in <em>Buildings</em> to place panels on its roof slopes.
          </p>
        </template>

        <AnalysisFields v-else-if="activeTab === 'analysis'" />
      </div>
    </div>
  </section>
</template>
