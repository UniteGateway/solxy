<script setup lang="ts">
import { onMounted, onBeforeUnmount } from 'vue'
import { storeToRefs } from 'pinia'
import { useSceneStore } from '../stores/scene'
import { FEATURES } from '../config/features'
import ConfigGroup from './ConfigGroup.vue'
import GraphicsFields from './sections/GraphicsFields.vue'
import ConfigFields from './sections/ConfigFields.vue'

defineProps<{
  apkExists: boolean
  apkHref: string
  apkTitle: string
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'show-tutorial'): void
}>()

const store = useSceneStore()
const { theme } = storeToRefs(store)

function toggleTheme() {
  store.theme = store.theme === 'dark' ? 'light' : 'dark'
}

function onKey(ev: KeyboardEvent) {
  if (ev.key === 'Escape') emit('close')
}

onMounted(() => {
  document.addEventListener('keydown', onKey)
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKey)
})
</script>

<template>
  <Teleport to="body">
    <div class="settings-backdrop" @click.self="emit('close')">
      <div class="settings-popover" role="dialog" aria-label="Settings">
        <header class="settings-header">
          <h2>Settings</h2>
          <button class="settings-close" @click="emit('close')" aria-label="Close settings">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </header>

        <div class="settings-body">
          <section class="settings-section">
            <h3>App</h3>

            <ConfigGroup title="Dark mode">
              <template #head>
                <label class="switch">
                  <input type="checkbox" :checked="theme === 'dark'" @change="toggleTheme" />
                  <span class="track"><span class="thumb"></span></span>
                </label>
              </template>
              <p class="hint">
                Dark backdrop with the same orange accent. Choice is persisted.
              </p>
            </ConfigGroup>

            <ConfigGroup v-if="FEATURES.apkDownload && apkExists" title="Android app">
              <a
                class="action-btn full"
                :href="apkHref"
                download="solix-debug.apk"
                :title="apkTitle"
              >Download debug APK</a>
              <p class="hint">{{ apkTitle || 'Installable Capacitor build of this app.' }}</p>
            </ConfigGroup>

            <ConfigGroup v-if="FEATURES.tutorial" title="Tutorial">
              <button class="action-btn full" @click="emit('show-tutorial')">
                Show tutorial
              </button>
              <p class="hint">
                Replay the welcome guide that introduces the 4-step setup flow.
              </p>
            </ConfigGroup>
          </section>

          <section class="settings-section">
            <h3>Graphics</h3>
            <GraphicsFields />
          </section>

          <section class="settings-section" data-about>
            <h3>About</h3>
            <p class="settings-about">SOLBID Solar Designer — part of the SOLBID solar bidding platform.<br />
              3D engine based on <a href="https://github.com/whoobee/SolXY" target="_blank" rel="noopener">SolXY</a>,
              © 2026 Mihai Hubalau, released under the MIT licence. Map data © OpenStreetMap contributors.</p>
          </section>

          <section class="settings-section">
            <h3>Configuration</h3>
            <ConfigFields />
          </section>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.settings-about { margin: 0; font-size: 12.5px; line-height: 1.5; color: var(--muted); }
.settings-about a { color: var(--accent); }
</style>
