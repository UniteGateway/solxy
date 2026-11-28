<script setup lang="ts">
// The original SolXY designer, unchanged, bound to a SOLBID project:
//  • opening a project loads its own saved design (or a fresh scene at the project's coordinates);
//  • every change autosaves back to that project, with the analysis results once a yield run has happened.
// Without a project id this is the free designer (the original single-scene behaviour).
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import DesignerApp from '../designer/DesignerApp.vue'
import DesignSummaryPanel from '../solbid/DesignSummaryPanel.vue'
import { applyConfig, serializeConfig, useSceneStore } from '../stores/scene'
import { useProjectsStore } from '../stores/projects'
import type { Project } from '../solbid/types'

const props = defineProps<{ id?: string }>()
const scene = useSceneStore()
const projects = useProjectsStore()
const project = ref<Project | undefined>()
const state = ref<'loading' | 'ready' | 'missing'>(props.id ? 'loading' : 'ready')
const saved = ref<'saved' | 'saving' | 'error'>('saved')
// Summary panel open by default on wide screens, closed on phones (toggle in the project bar).
const summaryOpen = ref(typeof window !== 'undefined' && window.innerWidth > 900)
let timer: ReturnType<typeof setTimeout> | undefined
let stop: (() => void) | undefined

function summary() {
  // Only report results the engine computed for the current design (not stale, not from another project).
  if (scene.powerStatus !== 'done' || scene.powerStale || !(scene.powerTotalKWp > 0)) return undefined
  const panelCount = (scene.powerPerSlope ?? []).reduce((a, s) => a + (s.panelCount ?? 0), 0)
  return { systemKWp: Math.round(scene.powerTotalKWp * 100) / 100, annualKWh: Math.round(scene.powerTotalKWh), panelCount: panelCount || undefined, analysedAt: new Date().toISOString() }
}
function clearAnalysis() {
  Object.assign(scene.$state, { powerStatus: 'idle', powerStale: true, powerTotalKWp: 0, powerTotalKWh: 0, powerPerSlope: [], powerWarnings: [], powerSourceUsed: '', powerError: '',
    shadingScoresByKey: {}, shadingStatus: 'idle', shadingStale: true, showShadingMap: false })
}
async function persist() {
  if (!project.value) return
  saved.value = 'saving'
  try { await projects.saveDesign(project.value.id, JSON.parse(JSON.stringify(serializeConfig(scene))), summary()); saved.value = 'saved' }
  catch (e) { console.warn('[solbid] design save failed', e); saved.value = 'error' }
}

onMounted(async () => {
  if (!props.id) return
  await projects.load()
  const p = projects.projects.find((x) => x.id === props.id || x.code === props.id)
  if (!p) { state.value = 'missing'; return }
  project.value = p
  // Analysis results are not part of the saved design: clear them so another project's numbers never carry over.
  clearAnalysis()
  if (p.design) applyConfig(scene, p.design)
  else {
    scene.resetScene()
    if (p.latitude != null && p.longitude != null) { scene.latitude = p.latitude; scene.longitude = p.longitude }
  }
  state.value = 'ready'
  await persist()
  stop = scene.$subscribe(() => { clearTimeout(timer); saved.value = 'saving'; timer = setTimeout(persist, 800) })
})
onBeforeUnmount(() => { stop?.(); if (timer) { clearTimeout(timer); void persist() } })
</script>

<template>
  <div class="sb-designer">
    <div v-if="state === 'missing'" class="sb-page"><main class="sb-main sb-narrow"><p class="sb-alert sb-alert-danger">Project not found. <RouterLink to="/">Back to projects</RouterLink></p></main></div>
    <template v-else-if="state === 'ready'">
      <div class="sb-projectbar" data-projectbar>
        <RouterLink to="/" class="sb-projectbar-home" aria-label="Back to projects"><img src="/brand/solbid-logo.png" alt="SOLBID" width="820" height="221" /></RouterLink>
        <template v-if="project">
          <RouterLink :to="`/projects/${project.id}`" class="sb-projectbar-name">{{ project.name }}</RouterLink>
          <span class="sb-projectbar-state" :data-state="saved">{{ saved === 'saving' ? 'Saving…' : saved === 'error' ? 'Not saved' : 'Saved' }}</span>
        </template>
        <span v-else class="sb-projectbar-name">Free design — <RouterLink to="/projects/new">save as a project</RouterLink></span>
        <button type="button" class="sb-projectbar-toggle" :aria-pressed="summaryOpen" @click="summaryOpen = !summaryOpen">Summary</button>
      </div>
      <DesignSummaryPanel :project="project" :open="summaryOpen" @close="summaryOpen = false" />
      <DesignerApp />
    </template>
  </div>
</template>
