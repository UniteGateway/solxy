<script setup lang="ts">
import { reactive, watch, onMounted } from 'vue'
import { useSceneStore } from '../stores/scene'
import { storeToRefs } from 'pinia'
import BuildingFields from './BuildingFields.vue'
import LocationFields from './sections/LocationFields.vue'
import NeighborsList from './sections/NeighborsList.vue'
import PanelsPicker from './PanelsPicker.vue'
import AnalysisFields from './sections/AnalysisFields.vue'

const SECTIONS = ['location', 'buildings', 'house', 'garage', 'neighbors', 'panels', 'analysis'] as const
type Section = typeof SECTIONS[number]

const open = reactive<Record<Section, boolean>>({
  location: false,
  buildings: false,
  house: false,
  garage: false,
  neighbors: false,
  panels: false,
  analysis: false
})

onMounted(() => {
  try {
    const raw = localStorage.getItem('solix.sections')
    if (!raw) return
    const data = JSON.parse(raw)
    for (const k of SECTIONS) {
      if (typeof data[k] === 'boolean') open[k] = data[k]
    }
  } catch { /* ignore corrupt prefs */ }
})

watch(open, (v) => {
  localStorage.setItem('solix.sections', JSON.stringify(v))
}, { deep: true })

function toggleSection(k: Section) {
  open[k] = !open[k]
}

// Imperative API used by the tutorial overlay to walk users through the
// 4 main steps. Opens the section and scrolls its header into view.
function openSection(k: Section) {
  open[k] = true
  requestAnimationFrame(() => {
    const root = document.querySelector('.sidebar')
    const headers = root?.querySelectorAll('h2.collapsible.step') ?? []
    const stepIndex = (['location', 'buildings', 'panels', 'analysis'] as const).indexOf(k as any)
    if (stepIndex >= 0 && headers[stepIndex]) {
      headers[stepIndex].scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  })
}

function collapseAll() {
  for (const k of SECTIONS) open[k] = false
}

defineExpose({ openSection, collapseAll })

const store = useSceneStore()
const { house, garage, garagePanels, housePanels, neighbors } = storeToRefs(store)
</script>

<template>
  <aside class="sidebar">
    <h1 class="brand"><span class="mark"></span><span class="wordmark"><span class="n-sol">Sol</span><span class="n-xy">XY</span></span></h1>
    <p class="tagline">Solar Shadow Simulator</p>

    <!-- 1. LOCATION -->
    <h2 class="collapsible step" :class="{ open: open.location }" @click="toggleSection('location')">
      <svg class="chev" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6" /></svg>
      <span class="step-num">1</span><span>Location</span>
    </h2>
    <div v-show="open.location">
      <LocationFields />
    </div>

    <!-- 2. BUILDINGS -->
    <h2 class="collapsible step" :class="{ open: open.buildings }" @click="toggleSection('buildings')">
      <svg class="chev" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6" /></svg>
      <span class="step-num">2</span><span>Buildings</span>
    </h2>
    <div v-show="open.buildings" data-tour="buildings">
      <template v-if="house.enabled !== false">
        <h3 class="collapsible sub" :class="{ open: open.house }" @click="toggleSection('house')">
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
        <div v-show="open.house">
          <BuildingFields :building="house" />
        </div>
      </template>

      <template v-if="garage.enabled !== false">
        <h3 class="collapsible sub" :class="{ open: open.garage }" @click="toggleSection('garage')">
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
        <div v-show="open.garage">
          <BuildingFields :building="garage" />
        </div>
      </template>

      <div class="add-building-row" v-if="house.enabled === false || garage.enabled === false">
        <button v-if="house.enabled === false" class="action-btn full" @click="store.addHouse()">+ Add house</button>
        <button v-if="house.enabled === false" class="action-btn full" @click="store.addApartment()">+ Add apartment</button>
        <button v-if="garage.enabled === false" class="action-btn full" @click="store.addGarage()">+ Add garage</button>
      </div>

      <h3 class="collapsible sub" :class="{ open: open.neighbors }" @click="toggleSection('neighbors')">
        <svg class="chev" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6" /></svg>
        <span>Neighbors</span>
        <span class="count-pill">{{ neighbors.length }}</span>
      </h3>
      <div v-show="open.neighbors">
        <NeighborsList />
      </div>
    </div>

    <!-- 3. PANELS -->
    <h2 class="collapsible step" :class="{ open: open.panels }" @click="toggleSection('panels')">
      <svg class="chev" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6" /></svg>
      <span class="step-num">3</span><span>Panels</span>
    </h2>
    <div v-show="open.panels">
      <PanelsPicker
        v-if="house.enabled !== false || garage.enabled !== false"
        :buildings="[
          ...(garage.enabled !== false ? [{ building: garage, bp: garagePanels, ownerLabel: 'Garage', owner: 'garage' }] : []),
          ...(house.enabled  !== false ? [{ building: house,  bp: housePanels,  ownerLabel: house.kind === 'apartment' ? 'Apartment' : 'House',  owner: 'house'  }] : [])
        ]"
      />
      <p v-else class="hint">
        Add a house or garage in <em>Buildings</em> above to place panels on its roof slopes.
      </p>
    </div>

    <!-- 4. ANALYSIS -->
    <h2 class="collapsible step" :class="{ open: open.analysis }" @click="toggleSection('analysis')">
      <svg class="chev" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6" /></svg>
      <span class="step-num">4</span><span>Analysis</span>
    </h2>
    <div v-show="open.analysis">
      <AnalysisFields />
    </div>
  </aside>
</template>
