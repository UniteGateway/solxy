<script setup lang="ts">
import { computed } from 'vue'
import { useSceneStore } from '../stores/scene'
import { storeToRefs } from 'pinia'

const emit = defineEmits<{
  (e: 'tap-status'): void
  (e: 'reset-camera'): void
  (e: 'open-settings'): void
}>()

const store = useSceneStore()
const { dayOfYear, hour } = storeToRefs(store)

const dateLabel = computed(() => {
  const year = new Date().getFullYear()
  const date = new Date(year, 0, 1)
  date.setDate(dayOfYear.value)
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
})

const hourLabel = computed(() => {
  const h = hour.value
  const hh = Math.floor(h)
  const mm = Math.floor((h - hh) * 60)
  return `${hh.toString().padStart(2, '0')}:${mm.toString().padStart(2, '0')}`
})
</script>

<template>
  <div class="m-toolbar">
    <button class="m-status-chip" @click="emit('tap-status')" aria-label="Toggle bottom sheet">
      <span class="accent">{{ hourLabel }}</span>
      <span class="dot">·</span>
      <span>{{ dateLabel }}</span>
    </button>
    <div class="m-tb-icons">
      <button
        class="m-iconbtn"
        @click="emit('reset-camera')"
        title="Reset view"
        aria-label="Reset view"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 12l9-9 9 9" />
          <path d="M5 10v10a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V10" />
        </svg>
      </button>
      <button
        class="m-iconbtn"
        @click="emit('open-settings')"
        title="Settings"
        aria-label="Open settings"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
        </svg>
      </button>
    </div>
  </div>
</template>
