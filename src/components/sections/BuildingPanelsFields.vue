<script setup lang="ts">
import { defaultPanelArrayForSlope, type Building, type BuildingPanels } from '../../stores/scene'
import { roofSlopes, type RoofSlope } from '../../three/roofs'
import PanelFields from '../PanelFields.vue'
import ConfigGroup from '../ConfigGroup.vue'

const props = defineProps<{
  building: Building
  bp: BuildingPanels
  keyPrefix: string
}>()

function ensurePanels(slope: RoofSlope) {
  if (!props.bp.bySlope[slope.id]) {
    props.bp.bySlope[slope.id] = defaultPanelArrayForSlope(props.building, slope, true)
  }
  return props.bp.bySlope[slope.id]
}
function isSlopeEnabled(slopeId: string): boolean {
  return !!props.bp.bySlope[slopeId]?.enabled
}
function setSlopeEnabled(slope: RoofSlope, on: boolean) {
  if (on) ensurePanels(slope).enabled = true
  else if (props.bp.bySlope[slope.id]) props.bp.bySlope[slope.id].enabled = false
}
</script>

<template>
  <template v-if="bp.enabled">
    <ConfigGroup
      v-for="slope in roofSlopes(building)"
      :key="`${keyPrefix}-${slope.id}`"
      :title="slope.label"
    >
      <template #head>
        <label class="switch">
          <input
            type="checkbox"
            :checked="isSlopeEnabled(slope.id)"
            @change="setSlopeEnabled(slope, ($event.target as HTMLInputElement).checked)"
          />
          <span class="track"><span class="thumb"></span></span>
        </label>
      </template>
      <PanelFields
        v-if="isSlopeEnabled(slope.id)"
        :panels="ensurePanels(slope)"
        :key="`${keyPrefix}-${slope.id}-fields`"
      />
    </ConfigGroup>
  </template>
</template>
