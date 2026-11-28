<script setup lang="ts">
import { ref, onMounted, watch } from 'vue'
import { storeToRefs } from 'pinia'
import ControlPanel from '../components/ControlPanel.vue'
import BottomPanel from '../components/BottomPanel.vue'
import Viewer from '../components/Viewer.vue'
import MobileToolbar from '../components/MobileToolbar.vue'
import MobileSheet from '../components/MobileSheet.vue'
import SettingsPopover from '../components/SettingsPopover.vue'
import TutorialOverlay from '../components/TutorialOverlay.vue'
import { useSceneStore } from '../stores/scene'
import { useBreakpoint } from '../composables/useBreakpoint'
import { FEATURES } from '../config/features'

const store = useSceneStore()
const { theme } = storeToRefs(store)
const { isMobile } = useBreakpoint()

const collapsed = ref(false)
const bottomCollapsed = ref(false)
const settingsOpen = ref(false)
const tutorialOpen = ref(false)
const appRef = ref<HTMLDivElement | null>(null)
const controlPanelRef = ref<InstanceType<typeof ControlPanel> | null>(null)
const mobileSheetRef = ref<InstanceType<typeof MobileSheet> | null>(null)

type TourSection = 'location' | 'buildings' | 'panels' | 'analysis'
function focusTutorialSection(section: TourSection) {
  // Make sure the sidebar is visible (in case the user collapsed it before
  // launching the tour) so openSection has something to scroll into view.
  if (isMobile.value) {
    mobileSheetRef.value?.openTab(section)
  } else {
    if (collapsed.value) collapsed.value = false
    controlPanelRef.value?.openSection(section)
  }
}

function collapseSidebarSections() {
  if (!isMobile.value) controlPanelRef.value?.collapseAll()
}

const sheetDetent = ref<'peek' | 'half' | 'full'>('half')

interface ApkInfo { exists: boolean; sizeBytes?: number; mtime?: string }
const apk = ref<ApkInfo>({ exists: false })

function fmtSize(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.round(bytes / 1024)} KB`
}

async function refreshApk() {
  try {
    const res = await fetch('/api/apk/info')
    if (res.ok) apk.value = await res.json()
  } catch { apk.value = { exists: false } }
}

onMounted(() => {
  const c = localStorage.getItem('solix.collapsed')
  if (c === '1') collapsed.value = true
  const bc = localStorage.getItem('solix.bottomCollapsed')
  if (bc === '1') bottomCollapsed.value = true

  refreshApk()

  if (FEATURES.tutorial && localStorage.getItem('solix.tutorialSeen') !== '1') {
    tutorialOpen.value = true
  }
})

function dismissTutorial() {
  tutorialOpen.value = false
  localStorage.setItem('solix.tutorialSeen', '1')
}

function replayTutorial() {
  settingsOpen.value = false
  tutorialOpen.value = true
}

watch(theme, (v) => {
  document.documentElement.setAttribute('data-theme', v)
})

watch(collapsed, (v) => {
  localStorage.setItem('solix.collapsed', v ? '1' : '0')
})

watch(bottomCollapsed, (v) => {
  localStorage.setItem('solix.bottomCollapsed', v ? '1' : '0')
})

function toggleCollapsed() {
  collapsed.value = !collapsed.value
}

function toggleBottomCollapsed() {
  bottomCollapsed.value = !bottomCollapsed.value
}

function onTapStatus() {
  // Tapping the time chip cycles peek → half → full and back to peek.
  sheetDetent.value =
    sheetDetent.value === 'peek' ? 'half'
    : sheetDetent.value === 'half' ? 'full'
    : 'peek'
}
</script>

<template>
  <div
    class="app"
    ref="appRef"
    :class="{ collapsed, 'bottom-collapsed': bottomCollapsed, 'is-mobile': isMobile }"
  >
    <!-- Desktop / tablet: original chrome -->
    <template v-if="!isMobile">
      <ControlPanel ref="controlPanelRef" />
      <Viewer />
      <!-- Floating toolbar pinned to the TOP of the viewer area.
           Order: [Show/hide sidebar] [Settings] [Reset view]. -->
      <div class="toolbar">
        <button
          class="tb-btn"
          @click="toggleCollapsed"
          :title="collapsed ? 'Show panel' : 'Hide panel'"
          :aria-label="collapsed ? 'Show panel' : 'Hide panel'"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <path v-if="!collapsed" d="M15 18l-6-6 6-6" />
            <path v-else d="M9 6l6 6-6 6" />
          </svg>
        </button>
        <button
          class="tb-btn"
          @click="settingsOpen = true"
          title="Settings (graphics, save/load)"
          aria-label="Open settings"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
          </svg>
        </button>
        <button
          class="tb-btn"
          @click="store.resetCameraRequest++"
          title="Reset view"
          aria-label="Reset view"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 12l9-9 9 9" />
            <path d="M5 10v10a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V10" />
          </svg>
        </button>
      </div>

      <!-- Control panel pinned to the bottom of the viewer area; expands upward. -->
      <div class="top-stack">
        <BottomPanel :collapsed="bottomCollapsed" @toggle="toggleBottomCollapsed" />
      </div>
    </template>

    <!-- Mobile: viewport-first layout with floating toolbar + tabbed bottom sheet -->
    <template v-else>
      <Viewer />
      <MobileToolbar
        @tap-status="onTapStatus"
        @reset-camera="store.resetCameraRequest++"
        @open-settings="settingsOpen = true"
      />
      <MobileSheet ref="mobileSheetRef" :detent="sheetDetent" @set-detent="sheetDetent = $event" />
    </template>

    <SettingsPopover
      v-if="settingsOpen"
      :apk-exists="apk.exists"
      apk-href="/api/apk"
      :apk-title="apk.exists ? `${fmtSize(apk.sizeBytes ?? 0)}, built ${new Date(apk.mtime ?? '').toLocaleString()}` : ''"
      @close="settingsOpen = false"
      @show-tutorial="replayTutorial"
    />

    <TutorialOverlay
      v-if="tutorialOpen"
      @close="dismissTutorial"
      @focus-section="focusTutorialSection"
      @collapse-all="collapseSidebarSections"
    />
  </div>
</template>
