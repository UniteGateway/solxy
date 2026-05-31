<script setup lang="ts">
import type { RoofType } from '../stores/scene'

defineProps<{ modelValue: RoofType }>()
defineEmits<{ (e: 'update:modelValue', v: RoofType): void }>()

// Each option is a side-profile silhouette of the house with that roof
// shape. ViewBox is 40 × 28; walls span y = 14 → 24 so the roof half
// has 12 units to render its distinctive outline. Keeping the wall in
// the path makes each pictogram read as "a house" rather than an
// abstract roof shape on its own.
interface Opt { value: RoofType; label: string; path: string }

const options: Opt[] = [
  { value: 'flat',      label: 'Flat',      path: 'M2 14 L38 14 L38 24 L2 24 Z' },
  { value: 'gable',     label: 'Gable',     path: 'M2 14 L20 2 L38 14 L38 24 L2 24 Z' },
  { value: 'hip',       label: 'Hip',       path: 'M2 14 L12 2 L28 2 L38 14 L38 24 L2 24 Z' },
  { value: 'gambrel',   label: 'Gambrel',   path: 'M2 14 L8 8 L20 2 L32 8 L38 14 L38 24 L2 24 Z' },
  { value: 'skillion',  label: 'Skillion',  path: 'M2 14 L38 2 L38 24 L2 24 Z' },
  { value: 'saltbox',   label: 'Saltbox',   path: 'M2 14 L26 2 L38 14 L38 24 L2 24 Z' },
  { value: 'butterfly', label: 'Butterfly', path: 'M2 2 L20 14 L38 2 L38 24 L2 24 Z' }
]
</script>

<template>
  <div class="roof-picker">
    <button
      v-for="o in options"
      :key="o.value"
      type="button"
      class="roof-opt"
      :class="{ active: modelValue === o.value }"
      :title="o.label"
      :aria-label="o.label"
      :aria-pressed="modelValue === o.value"
      @click="$emit('update:modelValue', o.value)"
    >
      <svg viewBox="0 0 40 28" width="40" height="28" aria-hidden="true">
        <path
          :d="o.path"
          fill="currentColor"
          fill-opacity="0.18"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linejoin="round"
          stroke-linecap="round"
        />
      </svg>
      <span class="lbl">{{ o.label }}</span>
    </button>
  </div>
</template>
