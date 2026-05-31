<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useSceneStore, type BuildingPanels, type PanelArray, type Building } from '../stores/scene'
import { storeToRefs } from 'pinia'
import { roofSlopes } from '../three/roofs'

const props = defineProps<{ collapsed: boolean }>()
const emit = defineEmits<{ (e: 'toggle'): void }>()

const store = useSceneStore()
const { dayOfYear, hour, garagePanels, housePanels, garage, house } = storeToRefs(store)

// Every (building × slope) pair that currently has its panels enabled.
// Drives the dropdown that picks which slope the Tilt / Roll / Track-sun
// quick-controls in this bar operate on.
interface PanelOption { key: string; label: string; panels: PanelArray }

const panelOptions = computed<PanelOption[]>(() => {
  const out: PanelOption[] = []
  function collect(b: Building, bp: BuildingPanels, owner: string, ownerLabel: string) {
    if (!bp.enabled) return
    const slopesById = new Map(roofSlopes(b).map(s => [s.id, s.label]))
    for (const id of Object.keys(bp.bySlope)) {
      const p = bp.bySlope[id]
      if (!p?.enabled) continue
      out.push({
        key: `${owner}:${id}`,
        label: `${ownerLabel} · ${slopesById.get(id) ?? id}`,
        panels: p
      })
    }
  }
  collect(garage.value, garagePanels.value, 'garage', 'Garage')
  collect(house.value, housePanels.value, 'house', 'House')
  return out
})

const selectedKey = ref<string>('')

// Keep selection valid: when the user disables the currently-selected slope
// elsewhere, fall back to the first remaining option (or empty).
watch(panelOptions, (opts) => {
  if (!opts.find(o => o.key === selectedKey.value)) {
    selectedKey.value = opts[0]?.key ?? ''
  }
}, { immediate: true })

const selectedPanels = computed<PanelArray | null>(() =>
  panelOptions.value.find(o => o.key === selectedKey.value)?.panels ?? null
)

function formatHour(h: number): string {
  const hh = Math.floor(h)
  const mm = Math.floor((h - hh) * 60)
  return `${hh.toString().padStart(2, '0')}:${mm.toString().padStart(2, '0')}`
}

function dateLabel(d: number): string {
  const year = new Date().getFullYear()
  const date = new Date(year, 0, 1)
  date.setDate(d)
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}
</script>

<template>
  <section class="bottom-panel" :class="{ collapsed: props.collapsed }">
    <!-- Header layout depends on collapsed state:
         • Collapsed → slim single-line bar: Date | Hour | toggle
         • Expanded  → centred title + toggle, with Date / Hour on the row below -->
    <header class="bp-header">
      <span class="bp-title-spacer" v-if="!props.collapsed"></span>
      <span class="bp-title" v-if="!props.collapsed">Control Panel</span>
      <template v-if="props.collapsed">
        <label class="bp-time-field">
          <span class="bp-time-label">Date</span>
          <input type="range" min="1" max="365" step="1" v-model.number="dayOfYear" />
          <span class="bp-time-value">{{ dateLabel(dayOfYear) }}</span>
        </label>
        <label class="bp-time-field">
          <span class="bp-time-label">Hour</span>
          <input type="range" min="0" max="24" step="0.25" v-model.number="hour" />
          <span class="bp-time-value">{{ formatHour(hour) }}</span>
        </label>
      </template>
      <button
        class="bp-toggle"
        @click="emit('toggle')"
        :title="props.collapsed ? 'Expand control panel' : 'Collapse control panel'"
        :aria-label="props.collapsed ? 'Expand control panel' : 'Collapse control panel'"
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <path v-if="!props.collapsed" d="M6 9l6 6 6-6" />
          <path v-else d="M6 15l6-6 6 6" />
        </svg>
      </button>
    </header>

    <!-- Expanded only: Date + Hour on their own row, just below the centred title. -->
    <div v-if="!props.collapsed" class="bp-content bp-content-time">
      <label class="bp-time-field">
        <span class="bp-time-label">Date</span>
        <input type="range" min="1" max="365" step="1" v-model.number="dayOfYear" />
        <span class="bp-time-value">{{ dateLabel(dayOfYear) }}</span>
      </label>
      <label class="bp-time-field">
        <span class="bp-time-label">Hour</span>
        <input type="range" min="0" max="24" step="0.25" v-model.number="hour" />
        <span class="bp-time-value">{{ formatHour(hour) }}</span>
      </label>
    </div>

    <!-- Expanded only: panel selector + tilt + roll for the chosen slope. -->
    <div v-if="!props.collapsed" class="bp-content bp-content-panels">
      <div class="bp-field">
        <label>Panels<span v-if="!panelOptions.length">none</span></label>
        <select
          v-model="selectedKey"
          :disabled="!panelOptions.length"
        >
          <option v-if="!panelOptions.length" value="">No panels enabled</option>
          <option
            v-for="opt in panelOptions"
            :key="opt.key"
            :value="opt.key"
          >{{ opt.label }}</option>
        </select>
      </div>
      <div class="bp-field" v-if="selectedPanels">
        <label>Tilt (X)<span>{{ selectedPanels.rotX }}°</span></label>
        <input type="range" min="-90" max="90" step="1" v-model.number="selectedPanels.rotX" :disabled="selectedPanels.trackSun" />
      </div>
      <div class="bp-field" v-if="selectedPanels">
        <label>Roll (Z)<span>{{ selectedPanels.rotZ }}°</span></label>
        <input type="range" min="-90" max="90" step="1" v-model.number="selectedPanels.rotZ" :disabled="selectedPanels.trackSun" />
      </div>
    </div>
  </section>
</template>
