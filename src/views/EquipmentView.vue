<script setup lang="ts">
// Equipment library: solar modules. Sample entries are generic and marked illustrative; a module counts as verified
// only when the user confirms the values against the manufacturer's datasheet.
import { computed, onMounted, reactive, ref } from 'vue'
import SbHeader from '../solbid/SbHeader.vue'
import { repository, ValidationError } from '../solbid/repository'
import { MODULE_TECH, type ModuleInput, type ModuleRecord, type ModuleTechnology } from '../solbid/types'

const list = ref<ModuleRecord[]>([])
const errors = ref<Record<string, string>>({})
const message = ref('')
const editing = ref<string | null>(null)
const blank = () => ({ manufacturer: '', model: '', wp: '', lengthM: '', widthM: '', efficiencyPct: '', technology: 'topcon' as ModuleTechnology, weightKg: '', dcr: 'unknown' as ModuleRecord['dcr'], verified: false, datasheet: undefined as ModuleRecord['datasheet'] })
const f = reactive(blank())
const n = (s: string | number) => (String(s).trim() === '' ? undefined : Number(s))
const computedEff = computed(() => { const w = n(f.wp), l = n(f.lengthM), b = n(f.widthM); return w && l && b ? Math.round((w / (l * b * 1000)) * 1000) / 10 : undefined })
const load = async () => { list.value = await repository().listModules() }
onMounted(load)

function edit(m: ModuleRecord) {
  editing.value = m.id; errors.value = {}; message.value = ''
  Object.assign(f, { manufacturer: m.manufacturer, model: m.model, wp: String(m.wp), lengthM: String(m.lengthM), widthM: String(m.widthM), efficiencyPct: m.efficiencyPct?.toString() ?? '', technology: m.technology,
    weightKg: m.weightKg?.toString() ?? '', dcr: m.dcr, verified: m.verified, datasheet: m.datasheet })
}
function reset() { editing.value = null; Object.assign(f, blank()); errors.value = {} }
async function onFile(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]; if (!file) return
  if (file.size > 2_000_000) { errors.value = { ...errors.value, datasheet: 'Datasheet must be under 2 MB (stored on this device)' }; return }
  const dataUrl = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(file) })
  f.datasheet = { name: file.name, size: file.size, dataUrl }
}
async function save() {
  errors.value = {}; message.value = ''
  const prev = editing.value ? list.value.find((m) => m.id === editing.value) : undefined
  const input: ModuleInput = { manufacturer: f.manufacturer, model: f.model, wp: n(f.wp)!, lengthM: n(f.lengthM)!, widthM: n(f.widthM)!, efficiencyPct: n(f.efficiencyPct), technology: f.technology, weightKg: n(f.weightKg),
    dcr: f.dcr, datasheet: f.datasheet, verified: f.verified, illustrative: prev ? prev.illustrative && !f.verified : false }
  try { await repository().saveModule(input, editing.value ?? undefined); message.value = editing.value ? 'Module updated.' : 'Module added.'; reset(); await load() }
  catch (e) { if (e instanceof ValidationError) errors.value = e.fields; else message.value = (e as Error).message }
}
async function remove(m: ModuleRecord) { if (confirm(`Delete ${m.manufacturer} ${m.model}?`)) { await repository().deleteModule(m.id); await load() } }
</script>

<template>
  <div class="sb-page">
    <SbHeader />
    <main class="sb-main">
      <section class="sb-hero"><div><p class="sb-eyebrow">Equipment</p><h1>Solar module library</h1>
        <p class="sb-lead">Modules available to the site designer. Sample entries are generic sizes marked <em>illustrative</em>. Add real modules from the manufacturer’s datasheet before quoting.</p></div></section>
      <div class="sb-grid-2">
        <section class="sb-card">
          <h2>{{ editing ? 'Edit module' : 'Add a module' }}</h2>
          <form class="sb-form" data-form="module" @submit.prevent="save">
            <label>Manufacturer<input v-model="f.manufacturer" :aria-invalid="!!errors.manufacturer" /><small v-if="errors.manufacturer" class="sb-err">{{ errors.manufacturer }}</small></label>
            <label>Model number<input v-model="f.model" :aria-invalid="!!errors.model" /><small v-if="errors.model" class="sb-err">{{ errors.model }}</small></label>
            <div class="sb-row">
              <label>Wattage (Wp)<input v-model="f.wp" type="number" step="1" /><small v-if="errors.wp" class="sb-err">{{ errors.wp }}</small></label>
              <label>Technology<select v-model="f.technology"><option v-for="(t, k) in MODULE_TECH" :key="k" :value="k">{{ t }}</option></select></label>
            </div>
            <div class="sb-row">
              <label>Length (m)<input v-model="f.lengthM" type="number" step="0.001" /><small v-if="errors.lengthM" class="sb-err">{{ errors.lengthM }}</small></label>
              <label>Width (m)<input v-model="f.widthM" type="number" step="0.001" /><small v-if="errors.widthM" class="sb-err">{{ errors.widthM }}</small></label>
            </div>
            <div class="sb-row">
              <label>Efficiency (%)<input v-model="f.efficiencyPct" type="number" step="0.1" :placeholder="computedEff ? `${computedEff} from size` : ''" /><small v-if="errors.efficiencyPct" class="sb-err">{{ errors.efficiencyPct }}</small></label>
              <label>Weight (kg)<input v-model="f.weightKg" type="number" step="0.1" /></label>
            </div>
            <label>DCR classification<select v-model="f.dcr"><option value="dcr">DCR (domestic content)</option><option value="non_dcr">Non-DCR</option><option value="unknown">Not known</option></select></label>
            <label>Datasheet (PDF, under 2 MB)<input type="file" accept="application/pdf,image/*" @change="onFile" /><small v-if="f.datasheet">{{ f.datasheet.name }}</small><small v-if="errors.datasheet" class="sb-err">{{ errors.datasheet }}</small></label>
            <label class="sb-check"><input v-model="f.verified" type="checkbox" data-in="verified" /> I checked these values against the manufacturer’s datasheet</label>
            <div class="sb-row"><button type="submit" class="sb-btn sb-btn-primary">{{ editing ? 'Save module' : 'Add module' }}</button><button v-if="editing" type="button" class="sb-btn sb-btn-ghost" @click="reset">Cancel</button></div>
            <p v-if="message" class="sb-muted" role="status">{{ message }}</p>
          </form>
        </section>
        <section class="sb-card">
          <h2>Modules ({{ list.length }})</h2>
          <ul class="sb-modules" data-modules>
            <li v-for="m in list" :key="m.id" :data-module="m.model">
              <div><strong>{{ m.manufacturer }}</strong> · {{ m.model }}
                <span v-if="m.illustrative" class="sb-tag sb-tag-warn">Illustrative</span><span v-else-if="m.verified" class="sb-tag sb-tag-ok">Verified</span><span v-else class="sb-tag">Not verified</span>
                <span v-if="m.dcr === 'dcr'" class="sb-tag">DCR</span><span v-else-if="m.dcr === 'non_dcr'" class="sb-tag">Non-DCR</span></div>
              <div class="sb-muted">{{ m.wp }} Wp · {{ m.lengthM }} × {{ m.widthM }} m · {{ MODULE_TECH[m.technology] }}<template v-if="m.efficiencyPct"> · {{ m.efficiencyPct }}%</template><template v-if="m.weightKg"> · {{ m.weightKg }} kg</template>
                <template v-if="m.datasheet"> · <a :href="m.datasheet.dataUrl" :download="m.datasheet.name">datasheet</a></template></div>
              <div class="sb-row"><button type="button" class="sb-link" @click="edit(m)">Edit</button><button type="button" class="sb-link" @click="remove(m)">Delete</button></div>
            </li>
          </ul>
        </section>
      </div>
    </main>
  </div>
</template>
