<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watchEffect, watch, nextTick } from 'vue'
import { useSceneStore, type Building, type BuildingPanels } from '../stores/scene'
import { createScene, type SceneHandles } from '../three/scene'
import { computeSun } from '../three/sun'
import { roofSlopes } from '../three/roofs'
import { computeSunTrackingRotation } from '../three/tracking'
import { computePower } from '../three/power'

const store = useSceneStore()
const containerRef = ref<HTMLDivElement | null>(null)
let handles: SceneHandles | null = null
const splash = window.__solixSplash

function clonePanels(bp: BuildingPanels): BuildingPanels {
  const bySlope: Record<string, BuildingPanels['bySlope'][string]> = {}
  for (const id of Object.keys(bp.bySlope)) bySlope[id] = { ...bp.bySlope[id] }
  return { enabled: bp.enabled, bySlope }
}

onMounted(async () => {
  if (!containerRef.value) return
  splash?.setProgress(0.55, 'Initializing scene')
  handles = createScene(containerRef.value)
  splash?.setProgress(0.75, 'Building environment')

  // Auto-update panel rotations to follow the sun on every slope that has
  // tracking enabled. Single watchEffect so any reactive change in the
  // scene clock or panel config retriggers it.
  function trackBuilding(b: Building, bp: BuildingPanels) {
    if (b.enabled === false || !bp.enabled) return
    const sun = computeSun(store.date, store.latitude, store.longitude, store.northOffset)
    if (!sun.isUp) return
    const slopes = roofSlopes(b)
    for (const slope of slopes) {
      const p = bp.bySlope[slope.id]
      if (!p?.enabled || !p.trackSun) continue
      const r = computeSunTrackingRotation(b, slope, sun.position, p.rotY)
      const round = (n: number) => Math.round(n * 10) / 10
      const rx = round(r.rotX), rz = round(r.rotZ)
      if (p.rotX !== rx) p.rotX = rx
      if (p.rotZ !== rz) p.rotZ = rz
    }
  }
  watchEffect(() => trackBuilding(store.garage, store.garagePanels))
  watchEffect(() => trackBuilding(store.house, store.housePanels))

  watchEffect(() => {
    handles?.update({
      date: store.date,
      latitude: store.latitude,
      longitude: store.longitude,
      northOffset: store.northOffset,
      house: { ...store.house },
      garage: { ...store.garage },
      neighbors: store.neighbors.map(n => ({
        ...n,
        house: { ...n.house },
        garage: { ...n.garage }
      })),
      garagePanels: clonePanels(store.garagePanels),
      housePanels: clonePanels(store.housePanels),
      showSunPath: store.showSunPath,
      showSunRays: store.showSunRays,
      showShadingMap: store.showShadingMap,
      showOsmReference: store.showOsmReference,
      osmRadius: store.osmRadius,
      onOsmStatus: (status, error) => {
        store.osmStatus = status
        store.osmError = error ?? ''
      },
      graphics: { ...store.graphics }
    })
  })

  // Handle "compute shading" requests from the control panel.
  watch(() => store.computeShadingRequest, (n) => {
    if (n === 0 || !handles) return
    store.shadingStatus = 'computing'
    // Defer one frame so the UI repaints "Computing…" before the blocking work.
    requestAnimationFrame(() => {
      const r = handles!.computeShading()
      store.shadingMs = Math.round(r.ms)
      store.shadingStatus = 'done'
      store.shadingStale = false
      store.showShadingMap = true
      // Cache per-slope averages so a later power compute can read them
      // without rerunning the integration.
      const scores: Record<string, number> = {}
      for (const s of r.perSlope) scores[`${s.owner}:${s.slopeId}`] = s.avgScore
      store.shadingScoresByKey = scores
    })
  })

  // Handle "compute power" requests from the analysis tab. Power needs a
  // fresh shading map to apply per-slope shading factors — if there isn't
  // one, run shading first so the user gets a single click to "compute".
  watch(() => store.computePowerRequest, async (n) => {
    if (n === 0 || !handles) return
    store.powerStatus = 'computing'
    store.powerError = ''
    store.powerWarnings = []
    // Run shading (sync) if the cached scores are stale or missing.
    if (store.shadingStatus !== 'done' || store.shadingStale) {
      await new Promise<void>(r => requestAnimationFrame(() => r()))
      const sr = handles!.computeShading()
      store.shadingMs = Math.round(sr.ms)
      store.shadingStatus = 'done'
      store.shadingStale = false
      store.showShadingMap = true
      const scores: Record<string, number> = {}
      for (const s of sr.perSlope) scores[`${s.owner}:${s.slopeId}`] = s.avgScore
      store.shadingScoresByKey = scores
    }
    try {
      const result = await computePower({
        inputs: [
          { building: store.garage, bp: store.garagePanels, owner: 'garage', ownerLabel: 'Garage' },
          { building: store.house,  bp: store.housePanels,  owner: 'house',  ownerLabel: store.house.kind === 'apartment' ? 'Apartment' : 'House' }
        ],
        latitude: store.latitude,
        longitude: store.longitude,
        northOffset: store.northOffset,
        panelRatingWp: store.panelRatingWp,
        systemDeratePct: store.systemDeratePct,
        sourceMode: store.powerSourceMode,
        shadingByKey: { ...store.shadingScoresByKey }
      })
      store.powerPerSlope = result.perSlope
      store.powerTotalKWh = result.totalKWh
      store.powerTotalKWp = result.totalKWp
      store.powerSourceUsed = result.source
      store.powerWarnings = result.warnings
      store.powerStale = false
      store.powerStatus = 'done'
    } catch (err: any) {
      store.powerError = err?.message ?? String(err)
      store.powerStatus = 'error'
    }
  })

  // Handle "reset camera" requests from the toolbar.
  watch(() => store.resetCameraRequest, (n) => {
    if (n === 0 || !handles) return
    handles.resetCamera()
  })

  // Geometry has been built synchronously by the watchEffects above. Wait
  // for Vue to flush, then two RAFs so the first real frame has painted
  // before we dismiss the splash.
  await nextTick()
  splash?.setProgress(0.95, 'Rendering')
  requestAnimationFrame(() => {
    requestAnimationFrame(() => splash?.done())
  })
})

// Invalidate shading + power estimate when geometry, location or panel
// configuration changes — both depend on those inputs and would otherwise
// silently show stale numbers.
watch(
  () => [
    store.latitude, store.longitude, store.northOffset,
    JSON.stringify(store.house), JSON.stringify(store.garage),
    JSON.stringify(store.neighbors),
    JSON.stringify(store.garagePanels), JSON.stringify(store.housePanels),
    store.panelRatingWp, store.systemDeratePct
  ],
  () => {
    if (store.shadingStatus === 'done') {
      store.shadingStale = true
      store.shadingStatus = 'idle'
      store.showShadingMap = false
      handles?.clearShading()
    }
    if (store.powerStatus === 'done') {
      store.powerStale = true
    }
  }
)

onBeforeUnmount(() => {
  handles?.dispose()
})
</script>

<template>
  <div class="viewer" ref="containerRef"></div>
</template>
