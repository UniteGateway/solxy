<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { defaultPanelArrayForSlope, type Building, type BuildingPanels } from '../stores/scene'
import { roofSlopes, type RoofSlope } from '../three/roofs'
import PanelFields from './PanelFields.vue'

// Top-level "Panels" surface for both desktop and mobile. Replaces the
// previous 3-level nesting (Building → Slope → Section cards) with a flat
// pill picker: master toggles for each building, then a horizontal row of
// slope pills, then the selected slope's PanelFields directly below.
const props = defineProps<{
  buildings: { building: Building; bp: BuildingPanels; ownerLabel: string; owner: string }[]
}>()

interface Pill {
  key: string
  ownerLabel: string
  slopeLabel: string
  building: Building
  bp: BuildingPanels
  slope: RoofSlope
  enabled: boolean
  count: number
}

// Pills include every roof slope of every building whose master toggle is on.
// Per-slope enabled state is encoded in the pill's style (active/off) but
// doesn't gate visibility — that way the user can navigate to a disabled
// slope and turn it on without first hunting through nested switches.
const pills = computed<Pill[]>(() => {
  const out: Pill[] = []
  for (const b of props.buildings) {
    if (b.building.enabled === false || !b.bp.enabled) continue
    for (const slope of roofSlopes(b.building)) {
      const p = b.bp.bySlope[slope.id] ?? null
      const enabled = !!p?.enabled
      const count = enabled && p ? p.rows * p.cols * p.groupRows * p.groupCols : 0
      out.push({
        key: `${b.owner}:${slope.id}`,
        ownerLabel: b.ownerLabel,
        slopeLabel: slope.label,
        building: b.building,
        bp: b.bp,
        slope,
        enabled,
        count
      })
    }
  }
  return out
})

const selectedKey = ref<string>('')
watch(pills, (list) => {
  if (!list.find(p => p.key === selectedKey.value)) {
    const firstEnabled = list.find(p => p.enabled)
    selectedKey.value = (firstEnabled ?? list[0])?.key ?? ''
  }
}, { immediate: true })

const selected = computed<Pill | null>(() =>
  pills.value.find(p => p.key === selectedKey.value) ?? null
)

function ensurePanels(p: Pill) {
  if (!p.bp.bySlope[p.slope.id]) {
    p.bp.bySlope[p.slope.id] = defaultPanelArrayForSlope(p.building, p.slope, true)
  }
  return p.bp.bySlope[p.slope.id]
}

function toggleSelectedSlope() {
  const s = selected.value
  if (!s) return
  if (s.enabled) {
    // Existing array exists by definition (enabled was true).
    s.bp.bySlope[s.slope.id].enabled = false
  } else {
    ensurePanels(s).enabled = true
  }
}
</script>

<template>
  <div class="panels-picker">
    <!-- Master toggles per building (Garage / House). Disabling here hides
         the building's pills entirely. -->
    <div class="panels-master" data-tour="panels-master">
      <label v-for="b in buildings" :key="b.owner" class="panels-master-row">
        <span>{{ b.ownerLabel }} panels</span>
        <span class="switch" @click.stop>
          <input type="checkbox" v-model="b.bp.enabled" />
          <span class="track"><span class="thumb"></span></span>
        </span>
      </label>
    </div>

    <!-- Pill selector: every slope of every enabled building. -->
    <div v-if="pills.length" class="panels-pills" data-tour="slope-picker">
      <button
        v-for="p in pills"
        :key="p.key"
        class="panels-pill"
        :class="{ active: p.key === selectedKey, off: !p.enabled }"
        @click="selectedKey = p.key"
      >
        <span class="name">{{ p.ownerLabel }} · {{ p.slopeLabel }}</span>
        <span class="count">{{ p.count }} PNL</span>
      </button>
    </div>

    <p v-else class="hint">
      Toggle a building's panels above to start placing arrays on its slopes.
    </p>

    <!-- Selected slope's controls (or empty-state). -->
    <template v-if="selected">
      <div class="panels-selected-head">
        <span class="panels-selected-title">
          {{ selected.ownerLabel }} · {{ selected.slopeLabel }}
        </span>
        <label class="switch">
          <input type="checkbox" :checked="selected.enabled" @change="toggleSelectedSlope" />
          <span class="track"><span class="thumb"></span></span>
        </label>
      </div>
      <PanelFields
        v-if="selected.enabled"
        :panels="ensurePanels(selected)"
        :key="selected.key"
      />
      <p v-else class="hint">
        No panels on this slope. Toggle the switch above to place a default
        array.
      </p>
    </template>
  </div>
</template>
