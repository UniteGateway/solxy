<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import SbHeader from '../solbid/SbHeader.vue'
import { useProjectsStore, ValidationError } from '../stores/projects'
import { PROJECT_STATUSES, SITE_TYPES, STATUS_ORDER, type Project, type ProjectInput, type SiteType } from '../solbid/types'
import { fmtDate, fmtKWh, fmtKWp } from '../solbid/format'
import { geocodeAddress } from '../services/location'
import { FEATURES } from '../config/features'

const props = defineProps<{ id?: string }>()
const store = useProjectsStore()
const router = useRouter()
const project = ref<Project | undefined>()
const notFound = ref(false)
const errors = ref<Record<string, string>>({})
const message = ref('')
const geoNote = ref('')
const busy = ref(false)

// Form values as text so empty fields stay empty (no invented zeros).
const f = reactive({ customerId: '', name: '', siteType: 'rcc_roof' as SiteType, status: 'lead' as Project['status'], address: '', latitude: '', longitude: '', targetKWp: '', tariff: '', monthlyUnits: '', notes: '' })
const newCustomer = reactive({ open: false, name: '', phone: '', error: '' })
const num = (s: string) => (s.trim() === '' ? undefined : Number(s))

function fill(p: Project) {
  Object.assign(f, { customerId: p.customerId, name: p.name, siteType: p.siteType, status: p.status, address: p.address ?? '', latitude: p.latitude?.toString() ?? '', longitude: p.longitude?.toString() ?? '',
    targetKWp: p.targetKWp?.toString() ?? '', tariff: p.tariffPaisePerKWh != null ? String(p.tariffPaisePerKWh / 100) : '', monthlyUnits: p.monthlyUnitsKWh?.toString() ?? '', notes: p.notes ?? '' })
}
onMounted(async () => {
  await store.load()
  if (props.id) {
    project.value = store.projects.find((p) => p.id === props.id || p.code === props.id)
    if (!project.value) { notFound.value = true; return }
    fill(project.value)
  } else if (store.customers.length === 1) f.customerId = store.customers[0].id
})

const input = computed<ProjectInput>(() => ({ customerId: f.customerId, name: f.name, siteType: f.siteType, status: f.status, address: f.address || undefined, latitude: num(f.latitude), longitude: num(f.longitude),
  targetKWp: num(f.targetKWp), tariffPaisePerKWh: f.tariff.trim() ? Math.round(Number(f.tariff) * 100) : undefined, monthlyUnitsKWh: num(f.monthlyUnits), notes: f.notes || undefined }))

async function save(openDesigner = false) {
  busy.value = true; errors.value = {}; message.value = ''
  try {
    const p = await store.saveProject(input.value, project.value?.id)
    if (openDesigner) router.push(`/projects/${p.id}/site`)
    else if (!project.value) router.replace(`/projects/${p.id}`).then(() => { project.value = p; message.value = 'Project created.' })
    else { project.value = p; message.value = 'Project saved.' }
  } catch (e) {
    if (e instanceof ValidationError) errors.value = e.fields
    else message.value = (e as Error).message
  } finally { busy.value = false }
}
async function addCustomer() {
  try {
    const c = await store.saveCustomer({ name: newCustomer.name, phone: newCustomer.phone || undefined })
    f.customerId = c.id; Object.assign(newCustomer, { open: false, name: '', phone: '', error: '' })
  } catch (e) { newCustomer.error = e instanceof ValidationError ? Object.values(e.fields).join(' ') : (e as Error).message }
}
async function findCoordinates() {
  geoNote.value = ''
  if (!f.address.trim()) { geoNote.value = 'Enter the site address first.'; return }
  try {
    const r = await geocodeAddress(f.address)
    f.latitude = r.lat.toFixed(6); f.longitude = r.lon.toFixed(6)
    geoNote.value = `Found: ${r.displayName}. Check it is the right place — you can adjust the coordinates.`
  } catch (e) { geoNote.value = (e as Error).message || 'Address not found. Enter the coordinates instead.' }
}
async function duplicate() {
  if (!project.value) return
  const p = await store.duplicateProject(project.value.id)
  await router.push(`/projects/${p.id}`)
  project.value = p; fill(p); message.value = `Duplicated as ${p.code}.`
}
async function restore(rev: number) {
  if (!project.value || !confirm(`Restore version ${rev}? The current site layout and 3D design are replaced (save a version first to keep them).`)) return
  project.value = await store.restoreRevision(project.value.id, rev); message.value = `Version ${rev} restored.`
}
async function remove() {
  if (!project.value || !confirm(`Delete project ${project.value.name}? Its design is deleted too.`)) return
  await store.deleteProject(project.value.id); router.push('/')
}
</script>

<template>
  <div class="sb-page">
    <SbHeader />
    <main class="sb-main sb-narrow">
      <p v-if="notFound" class="sb-alert sb-alert-danger">Project not found. <RouterLink to="/">Back to projects</RouterLink></p>
      <template v-else>
        <section class="sb-hero"><div><p class="sb-eyebrow">{{ project ? project.code : 'New project' }}</p><h1>{{ project ? project.name : 'New project' }}</h1>
          <p v-if="project?.summary?.systemKWp" class="sb-lead">Designed {{ fmtKWp(project.summary.systemKWp) }}<template v-if="project.summary.annualKWh"> · {{ fmtKWh(project.summary.annualKWh) }} per year (estimate)</template></p></div>
          <div v-if="project" class="sb-hero-actions"><button type="button" class="sb-btn" data-open-site @click="router.push(`/projects/${project.id}/site`)">Site layout</button><button type="button" class="sb-btn sb-btn-primary" @click="router.push(`/projects/${project.id}/design`)">Open 3D design</button><button type="button" class="sb-btn sb-btn-ghost" data-duplicate @click="duplicate">Duplicate</button></div>
        </section>
        <p v-if="message" class="sb-alert" role="status">{{ message }}</p>
        <form class="sb-card sb-form" data-form="project" @submit.prevent="save(false)">
          <h2>Customer</h2>
          <label>Customer
            <select v-model="f.customerId" class="sb-input" :aria-invalid="!!errors.customerId">
              <option value="">Choose a customer…</option>
              <option v-for="c in store.customers" :key="c.id" :value="c.id">{{ c.name }}{{ c.company ? ` — ${c.company}` : '' }}</option>
            </select>
            <small v-if="errors.customerId" class="sb-err">{{ errors.customerId }}</small>
          </label>
          <button v-if="!newCustomer.open" type="button" class="sb-link" @click="newCustomer.open = true">+ Add a new customer</button>
          <div v-else class="sb-inset" data-form="quick-customer">
            <div class="sb-grid2"><label>Customer name<input v-model="newCustomer.name" class="sb-input" /></label><label>Phone (optional)<input v-model="newCustomer.phone" class="sb-input" inputmode="tel" /></label></div>
            <small v-if="newCustomer.error" class="sb-err">{{ newCustomer.error }}</small>
            <div class="sb-row"><button type="button" class="sb-btn" @click="addCustomer">Add customer</button><button type="button" class="sb-btn sb-btn-ghost" @click="newCustomer.open = false">Cancel</button></div>
          </div>

          <h2>Site</h2>
          <label>Project name<input v-model="f.name" class="sb-input" placeholder="e.g. 100 kW rooftop — Patancheru plant" :aria-invalid="!!errors.name" /><small v-if="errors.name" class="sb-err">{{ errors.name }}</small></label>
          <fieldset class="sb-choice"><legend>Site type</legend>
            <label v-for="(label, k) in SITE_TYPES" :key="k" :data-active="f.siteType === k || undefined"><input v-model="f.siteType" type="radio" name="siteType" :value="k" />{{ label }}</label>
          </fieldset>
          <label>Site address<input v-model="f.address" class="sb-input" /></label>
          <div class="sb-grid3">
            <label>Latitude<input v-model="f.latitude" class="sb-input" inputmode="decimal" :aria-invalid="!!errors.latitude" /></label>
            <label>Longitude<input v-model="f.longitude" class="sb-input" inputmode="decimal" :aria-invalid="!!errors.longitude" /></label>
            <div class="sb-bottom"><button v-if="FEATURES.geocode" type="button" class="sb-btn" @click="findCoordinates">Find from address</button></div>
          </div>
          <small v-if="errors.latitude || errors.longitude" class="sb-err">{{ errors.latitude || errors.longitude }}</small>
          <small v-if="geoNote" class="sb-muted" data-geo>{{ geoNote }}</small>

          <h2>Requirement</h2>
          <div class="sb-grid3">
            <label>Target capacity (kWp)<input v-model="f.targetKWp" class="sb-input" inputmode="decimal" :aria-invalid="!!errors.targetKWp" /><small v-if="errors.targetKWp" class="sb-err">{{ errors.targetKWp }}</small></label>
            <label>Grid tariff (₹/kWh)<input v-model="f.tariff" class="sb-input" inputmode="decimal" /></label>
            <label>Monthly units (kWh)<input v-model="f.monthlyUnits" class="sb-input" inputmode="numeric" /></label>
          </div>
          <label>Status<select v-model="f.status" class="sb-input"><option v-for="s in STATUS_ORDER" :key="s" :value="s">{{ PROJECT_STATUSES[s] }}</option></select></label>
          <label>Notes<textarea v-model="f.notes" class="sb-input" rows="3" /></label>
          <div class="sb-row">
            <button type="submit" class="sb-btn" :disabled="busy">{{ project ? 'Save' : 'Create project' }}</button>
            <button type="button" class="sb-btn sb-btn-primary" :disabled="busy" @click="save(true)">Save and lay out the site</button>
            <button v-if="project" type="button" class="sb-btn sb-btn-ghost sb-right" @click="remove">Delete project</button>
          </div>
        </form>
        <section v-if="project && project.revisions?.length" class="sb-card" data-versions>
          <h2>Design versions</h2>
          <p class="sb-muted">Now editing version {{ project.revision ?? 1 }}. Restoring a version replaces the current site layout and 3D design.</p>
          <ul class="sb-versions">
            <li v-for="v in [...project.revisions].reverse()" :key="v.rev"><strong>Version {{ v.rev }}</strong> · {{ fmtDate(v.savedAt) }}<template v-if="v.note"> · {{ v.note }}</template><template v-if="v.site?.results"> · {{ v.site.results.panelCount }} modules, {{ fmtKWp(v.site.results.dcKWp) }}</template>
              <button type="button" class="sb-link" @click="restore(v.rev)">Restore</button></li>
          </ul>
        </section>
      </template>
    </main>
  </div>
</template>
