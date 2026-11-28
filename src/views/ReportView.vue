<script setup lang="ts">
// Preliminary feasibility report. Printable to PDF from the browser ("Save as PDF"). The layout plan is drawn from the
// user's own geometry — no satellite imagery or Google raster data is reproduced, in line with the API terms.
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { useProjectsStore } from '../stores/projects'
import type { Project } from '../solbid/types'
import { SITE_TYPES } from '../solbid/types'
import { fmtDate, fmtKWh, fmtKWp } from '../solbid/format'
import { migrateSite, MOUNT_MODES, OBSTRUCTIONS, SECTION_KINDS, fmtArea, fmtLen, type SiteLayout } from '../solbid/site/model'
import { computeLayout } from '../solbid/site/layout'
import { projector } from '../solbid/site/geometry'
import { DISCLAIMER } from '../solbid/site/exportData'

const props = defineProps<{ id: string }>()
const projects = useProjectsStore()
const project = ref<Project>()
const site = ref<SiteLayout>()
const missing = ref(false)
onMounted(async () => {
  await projects.load()
  project.value = projects.projects.find((p) => p.id === props.id || p.code === props.id)
  if (!project.value) { missing.value = true; return }
  site.value = migrateSite(project.value.site, project.value.siteType)
})
const R = computed(() => (site.value ? computeLayout(site.value, project.value?.latitude ?? 20) : null))
const res = computed(() => site.value?.results)
const u = computed(() => site.value?.units ?? 'metric')

// Plan drawing: everything projected to metres around the layout origin, then fitted to the SVG viewBox.
const plan = computed(() => {
  if (!R.value?.origin || !site.value) return null
  const P = projector(R.value.origin)
  const all = [...site.value.sections.flatMap((s) => s.outline), ...site.value.obstructions.flatMap((o) => o.outline)].map(P.toXY)
  const xs = all.map((p) => p.x), ys = all.map((p) => p.y)
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const pad = Math.max(4, (x1 - x0) * 0.06), W = x1 - x0 + 2 * pad, H = y1 - y0 + 2 * pad
  const pt = (p: { lat: number; lng: number }) => { const q = P.toXY(p); return `${(q.x - x0 + pad).toFixed(2)},${(y1 + pad - q.y).toFixed(2)}` }
  const path = (pts: { lat: number; lng: number }[]) => pts.map(pt).join(' ')
  const bar = [5, 10, 20, 50, 100, 200].find((b) => b > W / 6) ?? 500
  return { W, H, path, bar, sections: site.value.sections.map((s) => ({ name: s.name, d: path(s.outline), label: pt(s.outline[0]) })), obs: site.value.obstructions.map((o) => path(o.outline)),
    mods: R.value.modules.filter((m) => m.valid).map((m) => path(m.rect)) }
})
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const today = new Date().toISOString()
const print = () => window.print()
</script>

<template>
  <div class="sb-report-page">
    <p v-if="missing" class="sb-alert sb-alert-danger">Project not found. <RouterLink to="/">Back to projects</RouterLink></p>
    <article v-else-if="project" class="sb-report" data-report>
      <div class="sb-report-actions sb-noprint"><RouterLink :to="`/projects/${project.id}/site`" class="sb-btn">Back to site layout</RouterLink><button type="button" class="sb-btn sb-btn-primary" data-act="print" @click="print">Save as PDF / print</button></div>
      <header class="sb-report-head">
        <img src="/brand/solbid-logo.png" alt="SOLBID" width="820" height="221" />
        <div><h1>Preliminary solar feasibility report</h1><p>{{ project.code }} · version {{ project.revision ?? 1 }} · {{ fmtDate(today) }}</p></div>
      </header>
      <p class="sb-report-disclaimer" data-disclaimer><strong>Preliminary.</strong> {{ DISCLAIMER }}</p>

      <section><h2>Project</h2>
        <table class="sb-report-kv"><tbody>
          <tr><th>Project</th><td>{{ project.name }}</td></tr><tr><th>Customer</th><td>{{ projects.customerName(project.customerId) }}</td></tr>
          <tr><th>Site type</th><td>{{ SITE_TYPES[project.siteType] }}</td></tr><tr v-if="project.address"><th>Address</th><td>{{ project.address }}</td></tr>
          <tr v-if="project.latitude != null"><th>Location</th><td>{{ project.latitude?.toFixed(6) }}, {{ project.longitude?.toFixed(6) }}</td></tr>
        </tbody></table>
      </section>

      <template v-if="site && R && site.sections.length">
        <section><h2>Rooftop layout and panel placement plan</h2>
          <svg v-if="plan" class="sb-report-plan" :viewBox="`0 0 ${plan.W} ${plan.H}`" role="img" aria-label="Layout plan, north up" data-plan>
            <polygon v-for="s in plan.sections" :key="s.name" :points="s.d" fill="#fff7ef" stroke="#FF7900" stroke-width="0.25" />
            <polygon v-for="(o, i) in plan.obs" :key="'o' + i" :points="o" fill="#f6c9c5" stroke="#d93025" stroke-width="0.15" />
            <polygon v-for="(m, i) in plan.mods" :key="'m' + i" :points="m" fill="#1f4e9c" stroke="#0b2a5c" stroke-width="0.04" />
            <text v-for="s in plan.sections" :key="'t' + s.name" :x="s.label.split(',')[0]" :y="Number(s.label.split(',')[1]) - 0.6" font-size="1.6" fill="#092447">{{ s.name }}</text>
            <g :transform="`translate(${plan.W - 3} 3)`"><path d="M0 2.4 L-1 4.4 L0 3.8 L1 4.4 Z" fill="#092447" /><text x="-0.6" y="1.8" font-size="1.8" fill="#092447">N</text></g>
            <g :transform="`translate(2 ${plan.H - 2})`"><rect :width="plan.bar" height="0.5" fill="#092447" /><text y="-0.6" font-size="1.4" fill="#092447">{{ plan.bar }} m</text></g>
          </svg>
          <p class="sb-muted">Drawn from the design geometry; north is up. Module positions are preliminary.</p>
        </section>

        <section><h2>Roof measurement summary</h2>
          <table class="sb-report-table" data-measurements><thead><tr><th>Section</th><th>Type</th><th>Plan area</th><th>Excluded</th><th>Usable</th><th>Height</th><th>Pitch / faces</th><th>Setback</th><th>Modules</th><th>kWp</th></tr></thead>
            <tbody><tr v-for="s in site.sections" :key="s.id">
              <td>{{ s.name }}</td><td>{{ SECTION_KINDS[s.kind].label }}</td>
              <td>{{ fmtArea(R.sections.find((x) => x.id === s.id)?.grossAreaM2 ?? 0, u) }}</td><td>{{ fmtArea(R.sections.find((x) => x.id === s.id)?.excludedAreaM2 ?? 0, u) }}</td><td>{{ fmtArea(R.sections.find((x) => x.id === s.id)?.usableAreaM2 ?? 0, u) }}</td>
              <td>{{ fmtLen(s.heightM, u) }}{{ s.heightSource === 'google_dsm' ? ' (Google DSM)' : '' }}</td><td>{{ s.pitchDeg ? `${s.pitchDeg}° / ${s.facingDeg}°` : 'flat' }}</td><td>{{ fmtLen(s.setbackM, u) }}</td>
              <td>{{ R.sections.find((x) => x.id === s.id)?.panelCount }}</td><td>{{ R.sections.find((x) => x.id === s.id)?.dcKWp.toFixed(2) }}</td></tr></tbody>
            <tfoot><tr><th colspan="2">Total</th><th>{{ fmtArea(R.totals.grossAreaM2, u) }}</th><th>{{ fmtArea(R.totals.excludedAreaM2, u) }}</th><th>{{ fmtArea(R.totals.usableAreaM2, u) }}</th><th colspan="3"></th><th>{{ R.totals.panelCount }}</th><th>{{ R.totals.dcKWp.toFixed(2) }}</th></tr></tfoot>
          </table>
          <p v-if="site.obstructions.length" class="sb-muted">Obstructions: {{ site.obstructions.map((o) => `${OBSTRUCTIONS[o.kind].label} (clearance ${fmtLen(o.clearanceM, u)})`).join('; ') }}.</p>
        </section>

        <section><h2>System capacity summary</h2>
          <table class="sb-report-kv"><tbody>
            <tr><th>Module</th><td>{{ site.module.name }} · {{ site.module.wp }} Wp · {{ site.module.lengthM }} × {{ site.module.widthM }} m<strong v-if="site.module.illustrative"> — illustrative, not a verified product</strong></td></tr>
            <tr><th>Modules</th><td data-r="count">{{ R.totals.panelCount }} ({{ site.portrait ? 'portrait' : 'landscape' }})</td></tr>
            <tr><th>DC capacity</th><td data-r="kwp">{{ fmtKWp(R.totals.dcKWp) }}</td></tr>
            <tr><th>Mounting</th><td>{{ [...new Set(site.sections.map((s) => `${MOUNT_MODES[s.mount]}${s.mount !== 'flush' ? ` at ${s.tiltDeg}°` : ''}`))].join('; ') }}</td></tr>
          </tbody></table>
        </section>

        <section><h2>Preliminary generation</h2>
          <template v-if="res?.annualKWh != null">
            <table class="sb-report-kv"><tbody>
              <tr><th>Annual generation</th><td data-r="annual">{{ res.yieldSource === 'pvgis' ? '' : 'Up to ' }}{{ fmtKWh(res.annualKWh) }}</td></tr>
              <tr><th>Specific yield</th><td>{{ res.specificYield }} kWh/kWp</td></tr>
              <tr><th>Basis</th><td>{{ res.yieldSource === 'pvgis' ? 'PVGIS satellite weather data (© European Union)' : 'Clear-sky model — an upper limit with no clouds or monsoon; not an expected yield' }}; {{ res.deratePct }}% system derate; before shading.</td></tr>
            </tbody></table>
            <table v-if="res.monthlyKWh?.length" class="sb-report-table"><thead><tr><th v-for="m in MONTHS" :key="m">{{ m }}</th></tr></thead><tbody><tr><td v-for="(v, i) in res.monthlyKWh" :key="i">{{ Math.round(v).toLocaleString('en-IN') }}</td></tr></tbody></table>
            <p class="sb-muted">Monthly kWh.</p>
          </template>
          <p v-else class="sb-muted" data-r="annual">Not calculated: run the analysis in the site layout.</p>
        </section>

        <section><h2>Assumptions and sources</h2>
          <ul class="sb-report-list">
            <li>Roof outlines: {{ [...new Set(site.sections.map((s) => ({ osm: 'OpenStreetMap contributors (ODbL)', google_mask: 'derived from the Google Solar API building mask and confirmed by the user', google_solar: 'Google Solar API, edited by the user', drawn: 'drawn by the user' })[s.source]))].join('; ') }}.</li>
            <li>Areas are plan (horizontal) areas computed from the outlines; sloped sections also list their slope area in the site layout.</li>
            <li>Row spacing: {{ site.rowGapAuto ? 'no row shading at the winter solstice between 09:00 and 15:00 solar time' : `${site.rowGapM} m set by the designer` }}<template v-if="site.corridorEvery">; maintenance corridor of {{ site.corridorM }} m every {{ site.corridorEvery }} rows</template>.</li>
            <li>Shading from surrounding objects is not included; it is assessed in the 3D design.</li>
            <li v-if="site.google">Google Solar API reference: {{ site.google.quality.toLowerCase() }} quality imagery{{ site.google.imageryDate ? ` dated ${site.google.imageryDate}` : '' }}.</li>
          </ul>
        </section>
      </template>
      <p v-else class="sb-muted">No site layout yet. <RouterLink :to="`/projects/${project.id}/site`">Lay out the site</RouterLink>.</p>
      <footer class="sb-report-foot">SOLBID Solar Designer · built on SolXY (MIT licence) · {{ DISCLAIMER }}</footer>
    </article>
  </div>
</template>
