<script setup lang="ts">
import { reactive } from 'vue'
import { storeToRefs } from 'pinia'
import { useSceneStore, makeNeighbor } from '../../stores/scene'
import BuildingFields from '../BuildingFields.vue'
import ConfigGroup from '../ConfigGroup.vue'

const store = useSceneStore()
const { neighbors } = storeToRefs(store)

const neighborOpen = reactive<Record<string, boolean>>({})

function addNeighbor() {
  const n = makeNeighbor()
  neighbors.value.push(n)
  neighborOpen[n.id] = true
}

function removeNeighbor(id: string) {
  neighbors.value = neighbors.value.filter(n => n.id !== id)
  delete neighborOpen[id]
}

function toggleNeighbor(id: string) {
  neighborOpen[id] = !neighborOpen[id]
}
</script>

<template>
  <div v-if="!neighbors.length" class="hint">
    No neighbor buildings yet. Add one to model shadows from adjacent
    houses on your panels.
  </div>
  <div v-for="n in neighbors" :key="n.id" class="neighbor-card">
    <header class="nb-header" @click="toggleNeighbor(n.id)">
      <svg class="chev" :class="{ open: neighborOpen[n.id] }" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6" /></svg>
      <input
        class="nb-name"
        type="text"
        v-model="n.name"
        @click.stop
        placeholder="Neighbor"
      />
      <button class="nb-remove" @click.stop="removeNeighbor(n.id)" title="Remove neighbor" aria-label="Remove neighbor">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M18 6L6 18M6 6l12 12" />
        </svg>
      </button>
    </header>
    <div v-show="neighborOpen[n.id]" class="nb-body">
      <ConfigGroup title="House">
        <BuildingFields :building="n.house" />
      </ConfigGroup>

      <ConfigGroup title="Garage">
        <template #head>
          <label class="switch" @click.stop>
            <input type="checkbox" v-model="n.hasGarage" />
            <span class="track"><span class="thumb"></span></span>
          </label>
        </template>
        <BuildingFields v-if="n.hasGarage" :building="n.garage" />
      </ConfigGroup>
    </div>
  </div>
  <button class="action-btn full" @click="addNeighbor">+ Add neighbor</button>
</template>
