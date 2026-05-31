<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { useSceneStore } from '../../stores/scene'
import ConfigGroup from '../ConfigGroup.vue'

const store = useSceneStore()
const { graphics } = storeToRefs(store)
</script>

<template>
  <ConfigGroup title="Cel shading">
    <template #head>
      <label class="switch">
        <input type="checkbox" v-model="graphics.cellShading" />
        <span class="track"><span class="thumb"></span></span>
      </label>
    </template>
    <p class="hint">
      Discrete lighting bands and flat colours instead of smooth physical
      shading. Off → realistic PBR with ACES tone mapping.
    </p>
  </ConfigGroup>

  <ConfigGroup title="Outlines">
    <template #head>
      <label class="switch">
        <input type="checkbox" v-model="graphics.outlines" />
        <span class="track"><span class="thumb"></span></span>
      </label>
    </template>
    <p class="hint">
      Black ink-line edges around buildings, panels, and trees (extra render
      pass per object).
    </p>
  </ConfigGroup>
</template>
