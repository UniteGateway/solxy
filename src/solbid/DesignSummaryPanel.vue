<script setup lang="ts">
// Right-hand Project summary / Design summary panel for the SOLBID designer (reference: Aurora-style design view).
// All figures come from the live design and the existing yield engine; unknowns are shown as "—" with the reason.
import { computed } from 'vue'
import { useSceneStore } from '../stores/scene'
import { moduleCount, summarise } from './designSummary'
import { fmtKWh, fmtKWp } from './format'
import type { Project } from './types'

const props = defineProps<{ project?: Project; open: boolean }>()
const emit = defineEmits<{ (e: 'close'): void }>()
const s = useSceneStore()

const current = computed(() => s.powerStatus === 'done' && !s.powerStale && s.powerTotalKWp > 0)
const summary = computed(() => summarise({
  modules: moduleCount([{ building: s.garage, bp: s.garagePanels }, { building: s.house, bp: s.housePanels }]),
  panelRatingWp: s.panelRatingWp,
  analysis: current.value ? { totalKWp: s.powerTotalKWp, totalKWh: s.powerTotalKWh } : null,
  monthlyUnitsKWh: props.project?.monthlyUnitsKWh ?? null,
}))
const status = computed(() => s.powerStatus === 'computing' ? 'Calculating…' : s.powerStatus === 'error' ? (s.powerError || 'Calculation failed') : current.value ? 'Up to date' : s.powerStatus === 'done' ? 'Design changed — recalculate' : 'Not calculated yet')
const fmtCoord = (v: number) => v.toFixed(5)
function calculate() { s.computePowerRequest++ }
</script>

<template>
  <aside v-if="open" class="sb-summary" aria-label="Design summary" data-summary>
    <header class="sb-summary-head"><strong>Summary</strong><button type="button" class="sb-summary-x" aria-label="Close summary" @click="emit('close')">×</button></header>

    <section>
      <h3>Project summary</h3>
      <dl>
        <div><dt>Project name</dt><dd>{{ project?.name ?? 'Free design' }}</dd></div>
        <div><dt>Design name</dt><dd>{{ project ? `${project.code} · Design 1` : '—' }}</dd></div>
        <div><dt>Latitude</dt><dd>{{ fmtCoord(s.latitude) }}</dd></div>
        <div><dt>Longitude</dt><dd>{{ fmtCoord(s.longitude) }}</dd></div>
      </dl>
    </section>

    <section>
      <h3>Design summary</h3>
      <dl>
        <div><dt>DC size</dt><dd data-sum="dc">{{ summary.dcKWp ? fmtKWp(summary.dcKWp) : '—' }}</dd></div>
        <div><dt>Module quantity</dt><dd data-sum="modules">{{ summary.modules }} × {{ s.panelRatingWp }} Wp</dd></div>
        <div :title="summary.pending.stringedDc"><dt>Stringed DC size</dt><dd class="sb-pending">—</dd></div>
        <div :title="summary.pending.acKW"><dt>AC size</dt><dd class="sb-pending">—</dd></div>
        <div :title="summary.pending.dcAcRatio"><dt>DC / AC ratio</dt><dd class="sb-pending">—</dd></div>
        <div :title="summary.pending.inverters"><dt>Inverter quantity</dt><dd class="sb-pending">—</dd></div>
        <div :title="summary.pending.optimizers"><dt>Optimiser quantity</dt><dd class="sb-pending">—</dd></div>
      </dl>
      <p class="sb-summary-note">AC side, strings and optimisers fill in once inverters are selected (equipment phase).</p>
    </section>

    <section>
      <h3>Simulation</h3>
      <label class="sb-summary-toggle" title="Needs a Google Maps key — planned for phase 2"><span>Google 3D mode</span><input type="checkbox" disabled /></label>
      <label class="sb-summary-toggle"><span>Sun path simulation</span><input v-model="s.showSunPath" type="checkbox" data-sum="sunpath" /></label>
    </section>

    <section>
      <h3>Generation</h3>
      <dl>
        <div><dt>Annual generation</dt><dd data-sum="annual">{{ summary.annualKWh ? fmtKWh(summary.annualKWh) : '—' }}</dd></div>
        <div><dt>Specific yield</dt><dd data-sum="specific">{{ summary.specificYield ? `${summary.specificYield} kWh/kWp` : '—' }}</dd></div>
        <div :title="summary.pending.performanceRatio"><dt>Performance ratio</dt><dd class="sb-pending">—</dd></div>
        <div><dt>Energy offset</dt><dd data-sum="offset">{{ summary.energyOffsetPct != null ? `${summary.energyOffsetPct}%` : project?.monthlyUnitsKWh ? '—' : 'Add monthly units' }}</dd></div>
      </dl>
      <button type="button" class="sb-btn sb-btn-primary sb-summary-btn" :disabled="s.powerStatus === 'computing' || !summary.modules" @click="calculate">Calculate generation</button>
      <p class="sb-summary-status" :data-state="current ? 'ok' : s.powerStatus" data-sum="status">{{ status }}</p>
      <p class="sb-summary-note">Estimate from the {{ s.powerSourceMode === 'offline' ? 'clear-sky model' : 'PVGIS / clear-sky model' }} with this design's shading and {{ s.systemDeratePct }}% system derate.</p>
    </section>
  </aside>
</template>
