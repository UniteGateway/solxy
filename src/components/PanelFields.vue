<script setup lang="ts">
import type { PanelArray } from '../stores/scene'
import ConfigGroup from './ConfigGroup.vue'

defineProps<{ panels: PanelArray }>()
</script>

<template>
  <div data-tour="panel-size-array">
  <ConfigGroup title="Panel size">
    <div class="row">
      <div class="field">
        <label>Width (m)</label>
        <input v-numeric step="0.05" min="0.3" v-model.number="panels.panelWidth" />
      </div>
      <div class="field">
        <label>Height (m)</label>
        <input v-numeric step="0.05" min="0.3" v-model.number="panels.panelHeight" />
      </div>
    </div>
  </ConfigGroup>

  <ConfigGroup title="Array (groups)">
    <div class="row">
      <div class="field">
        <label>Rows (down slope)</label>
        <input v-numeric step="1" min="1" v-model.number="panels.rows" />
      </div>
      <div class="field">
        <label>Cols (along ridge)</label>
        <input v-numeric step="1" min="1" v-model.number="panels.cols" />
      </div>
    </div>
  </ConfigGroup>

  <ConfigGroup title="Group size (panels per group)">
    <div class="row">
      <div class="field">
        <label>Group rows</label>
        <input v-numeric step="1" min="1" v-model.number="panels.groupRows" />
      </div>
      <div class="field">
        <label>Group cols</label>
        <input v-numeric step="1" min="1" v-model.number="panels.groupCols" />
      </div>
    </div>
    <div class="row">
      <div class="field">
        <label>Panel gap (m)</label>
        <input v-numeric step="0.01" min="0" v-model.number="panels.panelGap" />
      </div>
      <div class="field">
        <label>Group gap (m)</label>
        <input v-numeric step="0.05" min="0" v-model.number="panels.groupGap" />
      </div>
    </div>
  </ConfigGroup>

  <ConfigGroup title="Position on slope">
    <div class="field">
      <label>Offset along top edge (m)</label>
      <input v-numeric step="0.1" v-model.number="panels.offsetU" />
    </div>
    <div class="field">
      <label>Offset from top edge (m)</label>
      <input v-numeric step="0.1" v-model.number="panels.offsetV" />
    </div>
    <div class="field">
      <label>Lift above roof (m)</label>
      <input v-numeric step="0.05" v-model.number="panels.mountLift" />
    </div>
    <p class="hint">
      "Lift above roof" raises the whole array along the slope normal — useful
      for simulating a mounting frame or scaffolding between the roof and the
      panels.
    </p>
  </ConfigGroup>
  </div>

  <div data-tour="panel-rotation">
  <ConfigGroup title="Group rotation">
    <div class="field">
      <label>
        Tilt (X)
        <span>{{ panels.rotX }}°</span>
      </label>
      <input type="range" min="-90" max="90" step="1" v-model.number="panels.rotX" :disabled="panels.trackSun" />
    </div>
    <div class="field">
      <label>
        Roll (Z)
        <span>{{ panels.rotZ }}°</span>
      </label>
      <input type="range" min="-90" max="90" step="1" v-model.number="panels.rotZ" :disabled="panels.trackSun" />
    </div>
    <div class="field">
      <label>
        Yaw (Y)
        <span>{{ panels.rotY }}°</span>
      </label>
      <input type="range" min="-180" max="180" step="1" v-model.number="panels.rotY" />
    </div>
  </ConfigGroup>

  <ConfigGroup title="Rotation pivot offset">
    <div class="field">
      <label>
        Pivot X (along ridge)
        <span>{{ panels.pivotX.toFixed(2) }} m</span>
      </label>
      <input
        type="range"
        :min="-2 * panels.panelWidth"
        :max="2 * panels.panelWidth"
        step="0.05"
        v-model.number="panels.pivotX"
      />
    </div>
    <div class="field">
      <label>
        Pivot Y (out of roof)
        <span>{{ panels.pivotY.toFixed(2) }} m</span>
      </label>
      <input
        type="range"
        :min="-2 * panels.panelHeight"
        :max="2 * panels.panelHeight"
        step="0.05"
        v-model.number="panels.pivotY"
      />
    </div>
    <div class="field">
      <label>
        Pivot Z (down slope)
        <span>{{ panels.pivotZ.toFixed(2) }} m</span>
      </label>
      <input
        type="range"
        :min="-2 * panels.panelHeight"
        :max="2 * panels.panelHeight"
        step="0.05"
        v-model.number="panels.pivotZ"
      />
    </div>
  </ConfigGroup>

  <ConfigGroup title="Track sun">
    <template #head>
      <label class="switch">
        <input type="checkbox" v-model="panels.trackSun" />
        <span class="track"><span class="thumb"></span></span>
      </label>
    </template>
    <p class="hint">
      When on, this side's tilt (X) and roll (Z) auto-update each frame so the
      panel face points at the sun. Yaw stays as the user set it.
    </p>
  </ConfigGroup>
  </div>
</template>
