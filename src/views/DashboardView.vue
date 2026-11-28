<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import SbHeader from '../solbid/SbHeader.vue'
import { useProjectsStore } from '../stores/projects'
import { PROJECT_STATUSES, SITE_TYPES, STATUS_ORDER, type ProjectStatus } from '../solbid/types'
import { fmtKWh, fmtKWp, fmtDate } from '../solbid/format'

const store = useProjectsStore()
const router = useRouter()
const q = ref('')
const status = ref<ProjectStatus | 'all'>('all')
onMounted(() => store.load())

const rows = computed(() => store.projects.filter((p) => {
  if (status.value !== 'all' && p.status !== status.value) return false
  const t = q.value.trim().toLowerCase()
  if (!t) return true
  return [p.name, p.code, p.address, store.customerName(p.customerId)].some((x) => x?.toLowerCase().includes(t))
}))
const active = computed(() => store.projects.filter((p) => !['won', 'lost'].includes(p.status)).length)
</script>

<template>
  <div class="sb-page">
    <SbHeader />
    <main class="sb-main">
      <section class="sb-hero">
        <div>
          <p class="sb-eyebrow">SOLBID Solar Designer</p>
          <h1>Projects</h1>
          <p class="sb-lead">Customers, sites and designs in one place. Open a project to design it in 3D with real sun paths and shading.</p>
        </div>
        <div class="sb-hero-actions">
          <RouterLink to="/projects/new" class="sb-btn sb-btn-primary">+ New project</RouterLink>
          <RouterLink to="/customers" class="sb-btn">Customers</RouterLink>
        </div>
      </section>

      <section class="sb-kpis" aria-label="Summary">
        <div class="sb-kpi"><span>Active projects</span><strong data-kpi="active">{{ active }}</strong><small>{{ store.projects.length }} in total</small></div>
        <div class="sb-kpi"><span>Pipeline capacity</span><strong>{{ fmtKWp(store.pipelineKWp) }}</strong><small>Designed, or target where not yet designed</small></div>
        <div class="sb-kpi"><span>Designed capacity</span><strong>{{ fmtKWp(store.designedKWp) }}</strong><small>From analysed designs only</small></div>
        <div class="sb-kpi"><span>Annual generation</span><strong>{{ fmtKWh(store.designedKWh) }}</strong><small>Estimated, analysed designs</small></div>
      </section>

      <section class="sb-pipeline" aria-label="Pipeline">
        <button type="button" :aria-pressed="status === 'all'" @click="status = 'all'">All <b>{{ store.projects.length }}</b></button>
        <button v-for="s in STATUS_ORDER" :key="s" type="button" :data-status="s" :aria-pressed="status === s" @click="status = s">{{ PROJECT_STATUSES[s] }} <b>{{ store.countsByStatus[s] }}</b></button>
      </section>

      <section class="sb-card">
        <div class="sb-card-head">
          <h2>{{ status === 'all' ? 'All projects' : PROJECT_STATUSES[status] }}</h2>
          <input v-model="q" class="sb-input sb-search" type="search" placeholder="Search project, customer, code or address" aria-label="Search projects" />
        </div>
        <p v-if="store.error" class="sb-alert sb-alert-danger">{{ store.error }}</p>
        <div v-if="store.loaded && !store.projects.length" class="sb-empty">
          <h3>No projects yet</h3>
          <p>Add a customer and a site, then design the system in 3D.</p>
          <RouterLink to="/projects/new" class="sb-btn sb-btn-primary">Create your first project</RouterLink>
        </div>
        <p v-else-if="store.loaded && !rows.length" class="sb-muted">No projects match.</p>
        <ul v-else class="sb-list">
          <li v-for="p in rows" :key="p.id" :data-project="p.name">
            <div class="sb-list-main">
              <RouterLink :to="`/projects/${p.id}`" class="sb-list-title">{{ p.name }}</RouterLink>
              <span class="sb-muted">{{ p.code }} · {{ store.customerName(p.customerId) }} · {{ SITE_TYPES[p.siteType] }}<template v-if="p.address"> · {{ p.address }}</template></span>
              <span class="sb-muted sb-small">
                <template v-if="p.summary?.systemKWp">Designed {{ fmtKWp(p.summary.systemKWp) }}<template v-if="p.summary.annualKWh"> · {{ fmtKWh(p.summary.annualKWh) }}/year (estimate)</template></template>
                <template v-else-if="p.design">Design started — run the yield analysis to see capacity</template>
                <template v-else>Not designed yet<template v-if="p.targetKWp"> · target {{ fmtKWp(p.targetKWp) }}</template></template>
                · updated {{ fmtDate(p.updatedAt) }}
              </span>
            </div>
            <div class="sb-list-side">
              <select class="sb-input sb-status" :data-status="p.status" :value="p.status" :aria-label="`Status of ${p.name}`" @change="store.setStatus(p, ($event.target as HTMLSelectElement).value as ProjectStatus)">
                <option v-for="s in STATUS_ORDER" :key="s" :value="s">{{ PROJECT_STATUSES[s] }}</option>
              </select>
              <button type="button" class="sb-btn sb-btn-primary" @click="router.push(`/projects/${p.id}/design`)">Open design</button>
            </div>
          </li>
        </ul>
      </section>
      <footer class="sb-foot">SOLBID Solar Designer · 3D engine based on <a href="https://github.com/whoobee/SolXY" target="_blank" rel="noopener">SolXY</a> by Mihai Hubalau (MIT licence)</footer>
    </main>
  </div>
</template>
