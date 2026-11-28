// Data access for customers and projects. The UI talks only to `Repository`, so the local implementation can be
// swapped for Supabase (Phase 2) without changing screens. Local data lives in browser storage on this device.

import type { Customer, CustomerInput, DesignSummary, ModuleInput, ModuleRecord, Project, ProjectInput, SiteLayout } from './types'
import { validateCustomer, validateModule, validateProject } from './types'

export class ValidationError extends Error {
  constructor(public fields: Record<string, string>) { super('Check the highlighted fields') }
}

export interface Repository {
  listCustomers(): Promise<Customer[]>
  saveCustomer(input: CustomerInput, id?: string): Promise<Customer>
  deleteCustomer(id: string): Promise<void>
  listProjects(): Promise<Project[]>
  getProject(id: string): Promise<Project | undefined>
  saveProject(input: ProjectInput, id?: string): Promise<Project>
  deleteProject(id: string): Promise<void>
  /** Store the designer snapshot (and results, if an analysis ran) for a project. */
  saveDesign(id: string, design: Record<string, unknown>, summary?: DesignSummary): Promise<void>
  /** Store the 2D site layout (roof outline, obstacles, module settings and computed results). */
  saveSite(id: string, site: SiteLayout): Promise<void>
  /** Freeze the current site + 3D design as a numbered version; the project carries on at the next revision. */
  saveRevision(id: string, note?: string): Promise<Project>
  restoreRevision(id: string, rev: number): Promise<Project>
  duplicateProject(id: string): Promise<Project>
  listModules(): Promise<ModuleRecord[]>
  saveModule(input: ModuleInput, id?: string): Promise<ModuleRecord>
  deleteModule(id: string): Promise<void>
}

/**
 * Sample library entries: generic sizes only, with no manufacturer or model claimed. They are marked illustrative,
 * and the designer flags any layout that uses one until the user adds a real module from its datasheet.
 */
export const SAMPLE_MODULES: Omit<ModuleInput, 'datasheet'>[] = [
  { manufacturer: 'Generic (illustrative)', model: '144 half-cell, 550 Wp class', wp: 550, lengthM: 2.278, widthM: 1.134, technology: 'mono_perc', dcr: 'unknown', illustrative: true, verified: false },
  { manufacturer: 'Generic (illustrative)', model: '144 half-cell, 580 Wp class', wp: 580, lengthM: 2.278, widthM: 1.134, technology: 'topcon', dcr: 'unknown', illustrative: true, verified: false },
  { manufacturer: 'Generic (illustrative)', model: '108 half-cell, 430 Wp class', wp: 430, lengthM: 1.722, widthM: 1.134, technology: 'topcon', dcr: 'unknown', illustrative: true, verified: false },
]

/** Minimal storage surface so tests can inject an in-memory store. */
export interface KeyValueStore { getItem(k: string): string | null; setItem(k: string, v: string): void }

const KEY = 'solbid.designer.v1'
interface Db { customers: Customer[]; projects: Project[]; seq: number; modules?: ModuleRecord[] }

const uid = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`)
const now = () => new Date().toISOString()
const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined)) as T

export class LocalRepository implements Repository {
  constructor(private store: KeyValueStore = globalThis.localStorage) {}

  private read(): Db {
    try {
      const raw = this.store.getItem(KEY)
      if (raw) {
        const d = JSON.parse(raw) as Partial<Db>
        return { customers: d.customers ?? [], projects: d.projects ?? [], seq: d.seq ?? 0, modules: d.modules }
      }
    } catch (err) { console.warn('[solbid] could not read saved projects', err) }
    return { customers: [], projects: [], seq: 0 }
  }
  private write(db: Db) { this.store.setItem(KEY, JSON.stringify(db)) }

  async listCustomers() { return this.read().customers.sort((a, b) => a.name.localeCompare(b.name)) }

  async saveCustomer(input: CustomerInput, id?: string) {
    const errors = validateCustomer(input)
    if (Object.keys(errors).length) throw new ValidationError(errors)
    const db = this.read()
    const data = clean({ ...input, name: input.name.trim() })
    if (id) {
      const i = db.customers.findIndex((c) => c.id === id)
      if (i < 0) throw new Error('Customer not found')
      db.customers[i] = { ...data, id, createdAt: db.customers[i].createdAt, updatedAt: now() }
      this.write(db); return db.customers[i]
    }
    const c: Customer = { ...data, id: uid(), createdAt: now(), updatedAt: now() }
    db.customers.push(c); this.write(db); return c
  }

  async deleteCustomer(id: string) {
    const db = this.read()
    if (db.projects.some((p) => p.customerId === id)) throw new Error('This customer has projects. Delete or move them first.')
    db.customers = db.customers.filter((c) => c.id !== id); this.write(db)
  }

  async listProjects() { return this.read().projects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) }
  async getProject(id: string) { return this.read().projects.find((p) => p.id === id || p.code === id) }

  async saveProject(input: ProjectInput, id?: string) {
    const errors = validateProject(input)
    const db = this.read()
    if (input.customerId && !db.customers.some((c) => c.id === input.customerId)) errors.customerId = 'Customer not found'
    if (Object.keys(errors).length) throw new ValidationError(errors)
    const data = clean({ ...input, name: input.name.trim() })
    if (id) {
      const i = db.projects.findIndex((p) => p.id === id)
      if (i < 0) throw new Error('Project not found')
      const prev = db.projects[i]
      db.projects[i] = { ...data, id, code: prev.code, design: prev.design, summary: prev.summary, site: prev.site, revision: prev.revision, revisions: prev.revisions, createdAt: prev.createdAt, updatedAt: now() }
      this.write(db); return db.projects[i]
    }
    db.seq += 1
    const p: Project = { ...data, id: uid(), code: `SBD-${new Date().getFullYear()}-${String(db.seq).padStart(4, '0')}`, createdAt: now(), updatedAt: now() }
    db.projects.push(p); this.write(db); return p
  }

  async deleteProject(id: string) { const db = this.read(); db.projects = db.projects.filter((p) => p.id !== id); this.write(db) }

  async saveDesign(id: string, design: Record<string, unknown>, summary?: DesignSummary) {
    const db = this.read()
    const p = db.projects.find((x) => x.id === id)
    if (!p) throw new Error('Project not found')
    p.design = design
    if (summary) p.summary = { ...p.summary, ...summary }
    if (p.status === 'lead' || p.status === 'survey') p.status = 'design'
    p.updatedAt = now()
    this.write(db)
  }
  async saveSite(id: string, site: SiteLayout) {
    const db = this.read()
    const p = db.projects.find((x) => x.id === id)
    if (!p) throw new Error('Project not found')
    if (site.sections.some((s) => s.outline.length < 3)) throw new ValidationError({ roof: 'A roof outline needs at least three points' })
    p.site = site
    if (p.status === 'lead') p.status = 'survey'
    p.updatedAt = now()
    this.write(db)
  }
  async saveRevision(id: string, note?: string) {
    const db = this.read()
    const p = db.projects.find((x) => x.id === id)
    if (!p) throw new Error('Project not found')
    const rev = p.revision ?? 1
    const copy = <T>(v: T) => (v === undefined ? undefined : (JSON.parse(JSON.stringify(v)) as T))
    p.revisions = [...(p.revisions ?? []), clean({ rev, note: note?.trim() || undefined, savedAt: now(), site: copy(p.site), design: copy(p.design), summary: copy(p.summary) })]
    p.revision = rev + 1
    p.updatedAt = now()
    this.write(db); return p
  }
  async restoreRevision(id: string, rev: number) {
    const db = this.read()
    const p = db.projects.find((x) => x.id === id)
    const r = p?.revisions?.find((x) => x.rev === rev)
    if (!p || !r) throw new Error('Version not found')
    p.site = r.site; p.design = r.design; p.summary = r.summary
    p.updatedAt = now()
    this.write(db); return p
  }
  async duplicateProject(id: string) {
    const db = this.read()
    const src = db.projects.find((x) => x.id === id)
    if (!src) throw new Error('Project not found')
    db.seq += 1
    const copy: Project = { ...JSON.parse(JSON.stringify(src)), id: uid(), code: `SBD-${new Date().getFullYear()}-${String(db.seq).padStart(4, '0')}`, name: `${src.name} (copy)`,
      revision: 1, revisions: [], createdAt: now(), updatedAt: now() }
    db.projects.push(copy); this.write(db); return copy
  }
  async listModules() {
    const db = this.read()
    if (!db.modules) { // first use: seed the illustrative samples so the library is not empty
      db.modules = SAMPLE_MODULES.map((m) => ({ ...m, id: uid(), createdAt: now(), updatedAt: now() }))
      this.write(db)
    }
    return [...db.modules].sort((a, b) => Number(a.illustrative) - Number(b.illustrative) || a.manufacturer.localeCompare(b.manufacturer) || a.wp - b.wp)
  }
  async saveModule(input: ModuleInput, id?: string) {
    const errors = validateModule(input)
    if (Object.keys(errors).length) throw new ValidationError(errors)
    const db = this.read()
    db.modules ??= []
    const data = clean({ ...input, manufacturer: input.manufacturer.trim(), model: input.model.trim() })
    if (id) {
      const i = db.modules.findIndex((m) => m.id === id)
      if (i < 0) throw new Error('Module not found')
      // Editing a sample makes it the user's own entry, but it stays marked illustrative until verified.
      db.modules[i] = { ...data, illustrative: data.verified ? false : db.modules[i].illustrative, id, createdAt: db.modules[i].createdAt, updatedAt: now() }
      this.write(db); return db.modules[i]
    }
    const m: ModuleRecord = { ...data, id: uid(), createdAt: now(), updatedAt: now() }
    db.modules.push(m); this.write(db); return m
  }
  async deleteModule(id: string) {
    const db = this.read()
    db.modules = (db.modules ?? []).filter((m) => m.id !== id); this.write(db)
  }
}

let current: Repository | undefined
/** The active repository. Phase 2 returns a Supabase repository here when it is configured. */
export function repository(): Repository { return (current ??= new LocalRepository()) }
export function setRepository(r: Repository) { current = r }
