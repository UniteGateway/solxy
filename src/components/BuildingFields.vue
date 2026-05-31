<script setup lang="ts">
import { watch } from 'vue'
import {
  apartmentFloors, apartmentFloorHeight, apartmentTotalHeight,
  makeBalcony, type Building, type Balcony, type BalconySide
} from '../stores/scene'
import RoofTypePicker from './RoofTypePicker.vue'
import ConfigGroup from './ConfigGroup.vue'

const props = defineProps<{ building: Building }>()

// Keep b.height in sync with floors × floorHeight while in apartment kind.
// Buildings that switch from house → apartment also need their (pitched)
// roofType wiped to 'flat' since apartments only support flat roofs for now.
watch(
  () => [props.building.kind, props.building.floors, props.building.floorHeight] as const,
  () => {
    if (props.building.kind === 'apartment') {
      const h = apartmentTotalHeight(props.building)
      if (props.building.height !== h) props.building.height = h
      if (props.building.roofType !== 'flat') props.building.roofType = 'flat'
    }
  },
  { immediate: true }
)

function setKind(kind: 'house' | 'apartment') {
  if (props.building.kind === kind) return
  props.building.kind = kind
  if (kind === 'apartment') {
    // Seed apartment-specific fields if they're missing so the UI has
    // something to drive immediately.
    if (props.building.floors == null) props.building.floors = apartmentFloors(props.building)
    if (props.building.floorHeight == null) props.building.floorHeight = apartmentFloorHeight(props.building)
    if (!props.building.balconies) props.building.balconies = []
    props.building.roofType = 'flat'
    props.building.height = apartmentTotalHeight(props.building)
  }
}

function addBalcony() {
  if (!props.building.balconies) props.building.balconies = []
  props.building.balconies.push(makeBalcony())
}

function removeBalcony(id: string) {
  if (!props.building.balconies) return
  props.building.balconies = props.building.balconies.filter(b => b.id !== id)
}

const SIDES: { v: BalconySide; label: string }[] = [
  { v: '+z', label: 'North face' },
  { v: '-z', label: 'South face' },
  { v: '+x', label: 'East face' },
  { v: '-x', label: 'West face' }
]

function toggleFloor(bal: Balcony, floorIdx: number) {
  const total = apartmentFloors(props.building)
  // Floors stored as an explicit list of indices. Missing/empty list means
  // "every floor"; we materialise the list on first change so the UI can
  // toggle individual floors off.
  if (!bal.floors || bal.floors.length === 0) {
    bal.floors = Array.from({ length: total }, (_, i) => i).filter(i => i !== floorIdx)
    return
  }
  if (bal.floors.includes(floorIdx)) {
    bal.floors = bal.floors.filter(i => i !== floorIdx)
  } else {
    bal.floors = [...bal.floors, floorIdx].sort((a, b) => a - b)
  }
  // If all floors are selected again, drop the list so the default ("all")
  // semantics survive a serialisation round-trip.
  if (bal.floors.length === total) bal.floors = []
}

function isFloorOn(bal: Balcony, floorIdx: number): boolean {
  if (!bal.floors || bal.floors.length === 0) return true
  return bal.floors.includes(floorIdx)
}
</script>

<template>
  <ConfigGroup title="Type">
    <div class="kind-pills">
      <button
        type="button"
        class="kind-pill"
        :class="{ active: (building.kind ?? 'house') === 'house' }"
        @click="setKind('house')"
      >House</button>
      <button
        type="button"
        class="kind-pill"
        :class="{ active: building.kind === 'apartment' }"
        @click="setKind('apartment')"
      >Apartment</button>
    </div>
  </ConfigGroup>

  <ConfigGroup title="Footprint">
    <div class="row">
      <div class="field">
        <label>Width (m)</label>
        <input v-numeric step="0.5" v-model.number="building.width" />
      </div>
      <div class="field">
        <label>Depth (m)</label>
        <input v-numeric step="0.5" v-model.number="building.depth" />
      </div>
    </div>
    <div class="row">
      <div class="field" v-if="building.kind !== 'apartment'">
        <label>Eaves height (m)</label>
        <input v-numeric step="0.5" v-model.number="building.height" />
      </div>
      <div class="field" v-else>
        <label>Total height (m)</label>
        <input :value="apartmentTotalHeight(building).toFixed(2)" disabled />
      </div>
      <div class="field">
        <label>Rotation (°)</label>
        <input v-numeric step="5" v-model.number="building.rotationY" />
      </div>
    </div>
    <div class="row">
      <div class="field">
        <label>X (m)</label>
        <input v-numeric step="0.5" v-model.number="building.x" />
      </div>
      <div class="field">
        <label>Z (m)</label>
        <input v-numeric step="0.5" v-model.number="building.z" />
      </div>
    </div>
  </ConfigGroup>

  <template v-if="building.kind === 'apartment'">
    <ConfigGroup title="Floors">
      <div class="row">
        <div class="field">
          <label>
            Levels
            <span>{{ apartmentFloors(building) }}</span>
          </label>
          <input type="range" min="1" max="20" step="1" v-model.number="building.floors" />
        </div>
        <div class="field">
          <label>
            Floor height (m)
            <span>{{ apartmentFloorHeight(building).toFixed(2) }}</span>
          </label>
          <input type="range" min="2.2" max="4" step="0.05" v-model.number="building.floorHeight" />
        </div>
      </div>
    </ConfigGroup>

    <ConfigGroup title="Balconies">
      <template #head>
        <span class="count-pill">{{ (building.balconies ?? []).length }}</span>
      </template>
      <div v-if="!(building.balconies ?? []).length" class="hint">
        No balconies yet. Add one to mount panels on the rail face of every
        selected floor.
      </div>
      <div v-for="bal in (building.balconies ?? [])" :key="bal.id" class="balcony-card">
        <header class="bal-header">
          <span class="bal-title">Balcony · {{ bal.side }}</span>
          <button class="nb-remove" @click="removeBalcony(bal.id)" title="Remove balcony" aria-label="Remove balcony">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </header>
        <div class="field">
          <label>Side</label>
          <select v-model="bal.side">
            <option v-for="s in SIDES" :key="s.v" :value="s.v">{{ s.label }}</option>
          </select>
        </div>
        <div class="row">
          <div class="field">
            <label>
              Width (% of face)
              <span>{{ Math.round(bal.widthFrac * 100) }}%</span>
            </label>
            <input type="range" min="0.1" max="1" step="0.05" v-model.number="bal.widthFrac" />
          </div>
          <div class="field">
            <label>
              Offset along face
              <span>{{ (bal.offsetUFrac * 100).toFixed(0) }}%</span>
            </label>
            <input type="range" min="-1" max="1" step="0.05" v-model.number="bal.offsetUFrac" />
          </div>
        </div>
        <div class="row">
          <div class="field">
            <label>Depth out (m)</label>
            <input v-numeric step="0.1" min="0.4" v-model.number="bal.depth" />
          </div>
          <div class="field">
            <label>Rail height (m)</label>
            <input v-numeric step="0.05" min="0.4" v-model.number="bal.railHeight" />
          </div>
        </div>
        <div class="field">
          <label>Floors</label>
          <div class="floor-toggles">
            <button
              v-for="f in apartmentFloors(building)"
              :key="f"
              type="button"
              class="floor-pill"
              :class="{ active: isFloorOn(bal, f - 1) }"
              @click="toggleFloor(bal, f - 1)"
            >F{{ f }}</button>
          </div>
        </div>
      </div>
      <button class="action-btn full" @click="addBalcony">+ Add balcony</button>
    </ConfigGroup>
  </template>

  <template v-else>
    <ConfigGroup title="Roof">
      <div class="field">
        <label>Type</label>
        <RoofTypePicker v-model="building.roofType" />
      </div>
      <template v-if="building.roofType !== 'flat'">
        <div class="field">
          <label>
            Pitch
            <span>{{ building.pitchDeg }}°</span>
          </label>
          <input type="range" min="0" max="60" step="1" v-model.number="building.pitchDeg" />
        </div>
        <div class="row">
          <div class="field">
            <label>Overhang (m)</label>
            <input v-numeric step="0.1" min="0" v-model.number="building.overhang" />
          </div>
          <div class="field" v-if="building.roofType !== 'skillion'">
            <label>Ridge axis</label>
            <select v-model="building.ridgeAxis">
              <option value="width">Along width</option>
              <option value="depth">Along depth</option>
            </select>
          </div>
          <div class="field" v-else>
            <label>Slope axis</label>
            <select v-model="building.ridgeAxis">
              <option value="width">High eave along width</option>
              <option value="depth">High eave along depth</option>
            </select>
          </div>
        </div>
      </template>

      <template v-if="building.roofType === 'gambrel'">
        <div class="field">
          <label>
            Slope break
            <span>{{ ((building.gambrelBreak ?? 0.65) * 100).toFixed(0) }}%</span>
          </label>
          <input type="range" min="0.6" max="0.95" step="0.05" v-model.number="building.gambrelBreak" />
        </div>
        <div class="field">
          <label>
            Upper pitch
            <span>{{ Math.min(Math.max(0, building.pitchDeg - 5), building.gambrelUpperPitchDeg ?? Math.max(5, Math.round(building.pitchDeg / 2))) }}°</span>
          </label>
          <input type="range" min="0" :max="Math.max(0, building.pitchDeg - 5)" step="1" v-model.number="building.gambrelUpperPitchDeg" />
        </div>
      </template>

      <template v-if="building.roofType === 'saltbox'">
        <div class="field">
          <label>
            Ridge offset
            <span>{{ (((building.saltboxOffset ?? 0.2) * 100).toFixed(0)) }}%</span>
          </label>
          <input type="range" min="-0.45" max="0.45" step="0.05" v-model.number="building.saltboxOffset" />
        </div>
      </template>

      <template v-if="building.roofType === 'hip'">
        <div class="field">
          <label>
            Hip inset (m)
            <span>{{ (building.hipInset ?? Math.min(building.width, building.depth) / 4).toFixed(1) }}</span>
          </label>
          <input
            type="range"
            :min="0"
            :max="Math.min(building.width, building.depth) / 2 - 0.1"
            step="0.1"
            v-model.number="building.hipInset"
          />
        </div>
      </template>
    </ConfigGroup>
  </template>
</template>
