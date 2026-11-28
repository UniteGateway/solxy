// Data access for customers and projects. The UI talks only to `Repository`, so the local implementation can be
// swapped for Supabase (Phase 2) without changing screens. Local data lives in browser storage on this device.

import type { Customer, CustomerInput, DesignSummary, Project, ProjectInput, SiteLayout } from './types'
import { validateCustomer, validateProject } from './types'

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
}

/** Minimal storage surface so tests can inject an in-memory store. */
export interface KeyValueStore { getItem(k: string): string | null; setItem(k: string, v: string): void }

const KEY = 'solbid.designer.v1'
interface Db { customers: Customer[]; projects: Project[]; seq: number }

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
        return { customers: d.customers ?? [], projects: d.projects ?? [], seq: d.seq ?? 0 }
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
      db.projects[i] = { ...data, id, code: prev.code, design: prev.design, summary: prev.summary, site: prev.site, createdAt: prev.createdAt, updatedAt: now() }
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
    if (site.roof.length && site.roof.length < 3) throw new ValidationError({ roof: 'A roof outline needs at least three points' })
    p.site = site
    if (p.status === 'lead') p.status = 'survey'
    p.updatedAt = now()
    this.write(db)
  }
}

let current: Repository | undefined
/** The active repository. Phase 2 returns a Supabase repository here when it is configured. */
export function repository(): Repository { return (current ??= new LocalRepository()) }
export function setRepository(r: Repository) { current = r }
