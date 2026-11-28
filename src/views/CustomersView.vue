<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import SbHeader from '../solbid/SbHeader.vue'
import { useProjectsStore, ValidationError } from '../stores/projects'
import type { Customer, CustomerInput } from '../solbid/types'

const store = useProjectsStore()
onMounted(() => store.load())
const blank = (): CustomerInput => ({ name: '', company: '', phone: '', email: '', address: '', city: '', state: '', notes: '' })
const form = reactive<CustomerInput>(blank())
const editing = ref<string | null>(null)
const errors = ref<Record<string, string>>({})
const message = ref('')
const q = ref('')

const rows = computed(() => store.customers.filter((c) => !q.value || [c.name, c.company, c.city, c.phone, c.email].some((x) => x?.toLowerCase().includes(q.value.toLowerCase()))))
const projectsOf = (id: string) => store.projects.filter((p) => p.customerId === id).length

function edit(c: Customer) { editing.value = c.id; Object.assign(form, blank(), c); errors.value = {}; message.value = '' }
function reset() { editing.value = null; Object.assign(form, blank()); errors.value = {} }
async function save() {
  try {
    await store.saveCustomer({ ...form }, editing.value ?? undefined)
    message.value = editing.value ? 'Customer updated.' : 'Customer added.'
    reset()
  } catch (e) {
    if (e instanceof ValidationError) errors.value = e.fields
    else message.value = (e as Error).message
  }
}
async function remove(c: Customer) {
  if (!confirm(`Delete ${c.name}?`)) return
  try { await store.deleteCustomer(c.id); message.value = 'Customer deleted.' } catch (e) { message.value = (e as Error).message }
}
</script>

<template>
  <div class="sb-page">
    <SbHeader />
    <main class="sb-main">
      <section class="sb-hero"><div><p class="sb-eyebrow">SOLBID Solar Designer</p><h1>Customers</h1><p class="sb-lead">Homes, businesses and institutions you are designing solar for.</p></div></section>
      <p v-if="message" class="sb-alert" role="status">{{ message }}</p>
      <div class="sb-two">
        <section class="sb-card">
          <div class="sb-card-head"><h2>All customers ({{ store.customers.length }})</h2><input v-model="q" class="sb-input sb-search" type="search" placeholder="Search customers" aria-label="Search customers" /></div>
          <p v-if="store.loaded && !store.customers.length" class="sb-muted">No customers yet — add one with the form.</p>
          <ul class="sb-list">
            <li v-for="c in rows" :key="c.id" :data-customer="c.name">
              <div class="sb-list-main"><strong>{{ c.name }}</strong><span class="sb-muted">{{ [c.company, c.city, c.phone, c.email].filter(Boolean).join(' · ') || '—' }}</span><span class="sb-muted sb-small">{{ projectsOf(c.id) }} project{{ projectsOf(c.id) === 1 ? '' : 's' }}</span></div>
              <div class="sb-list-side"><button type="button" class="sb-btn" @click="edit(c)">Edit</button><button type="button" class="sb-btn sb-btn-ghost" @click="remove(c)">Delete</button></div>
            </li>
          </ul>
        </section>
        <section class="sb-card">
          <h2>{{ editing ? 'Edit customer' : 'Add customer' }}</h2>
          <form class="sb-form" data-form="customer" @submit.prevent="save">
            <label>Name<input v-model="form.name" class="sb-input" :aria-invalid="!!errors.name" /><small v-if="errors.name" class="sb-err">{{ errors.name }}</small></label>
            <label>Company<input v-model="form.company" class="sb-input" /></label>
            <div class="sb-grid2">
              <label>Phone<input v-model="form.phone" class="sb-input" inputmode="tel" :aria-invalid="!!errors.phone" /><small v-if="errors.phone" class="sb-err">{{ errors.phone }}</small></label>
              <label>Email<input v-model="form.email" class="sb-input" type="email" :aria-invalid="!!errors.email" /><small v-if="errors.email" class="sb-err">{{ errors.email }}</small></label>
            </div>
            <label>Address<input v-model="form.address" class="sb-input" /></label>
            <div class="sb-grid2"><label>City<input v-model="form.city" class="sb-input" /></label><label>State<input v-model="form.state" class="sb-input" /></label></div>
            <label>Notes<textarea v-model="form.notes" class="sb-input" rows="2" /></label>
            <div class="sb-row"><button type="submit" class="sb-btn sb-btn-primary">{{ editing ? 'Save changes' : 'Add customer' }}</button><button v-if="editing" type="button" class="sb-btn sb-btn-ghost" @click="reset">Cancel</button></div>
          </form>
        </section>
      </div>
    </main>
  </div>
</template>
