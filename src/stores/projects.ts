import { defineStore } from 'pinia'
import { repository, ValidationError } from '../solbid/repository'
import type { Customer, CustomerInput, DesignSummary, Project, ProjectInput, ProjectStatus, SiteLayout } from '../solbid/types'
import { STATUS_ORDER } from '../solbid/types'

/** Customers and projects for the dashboard. All writes go through the repository. */
export const useProjectsStore = defineStore('projects', {
  state: () => ({ customers: [] as Customer[], projects: [] as Project[], loaded: false, error: '' as string }),
  getters: {
    customerName: (s) => (id: string) => s.customers.find((c) => c.id === id)?.name ?? '—',
    countsByStatus: (s) => Object.fromEntries(STATUS_ORDER.map((k) => [k, s.projects.filter((p) => p.status === k).length])) as Record<ProjectStatus, number>,
    /** Totals over projects whose design has been analysed — nothing is estimated for the rest. */
    designedKWp: (s) => s.projects.reduce((a, p) => a + (p.summary?.systemKWp ?? 0), 0),
    designedKWh: (s) => s.projects.reduce((a, p) => a + (p.summary?.annualKWh ?? 0), 0),
    pipelineKWp: (s) => s.projects.filter((p) => !['won', 'lost'].includes(p.status)).reduce((a, p) => a + (p.summary?.systemKWp ?? p.targetKWp ?? 0), 0),
  },
  actions: {
    async load() {
      try {
        const r = repository()
        const [customers, projects] = await Promise.all([r.listCustomers(), r.listProjects()])
        this.customers = customers; this.projects = projects; this.loaded = true; this.error = ''
      } catch (e) { this.error = (e as Error).message }
    },
    async saveCustomer(input: CustomerInput, id?: string) { const c = await repository().saveCustomer(input, id); await this.load(); return c },
    async deleteCustomer(id: string) { await repository().deleteCustomer(id); await this.load() },
    async saveProject(input: ProjectInput, id?: string) { const p = await repository().saveProject(input, id); await this.load(); return p },
    async deleteProject(id: string) { await repository().deleteProject(id); await this.load() },
    async setStatus(p: Project, status: ProjectStatus) {
      const { id, code, createdAt, updatedAt, design, summary, site, revision, revisions, ...input } = p
      void code; void createdAt; void updatedAt; void design; void summary; void site; void revision; void revisions
      await this.saveProject({ ...input, status }, id)
    },
    async saveDesign(id: string, design: Record<string, unknown>, summary?: DesignSummary) { await repository().saveDesign(id, design, summary) },
    async saveSite(id: string, site: SiteLayout) { await repository().saveSite(id, site); await this.load() },
    async saveRevision(id: string, note?: string) { const p = await repository().saveRevision(id, note); await this.load(); return p },
    async restoreRevision(id: string, rev: number) { const p = await repository().restoreRevision(id, rev); await this.load(); return p },
    async duplicateProject(id: string) { const p = await repository().duplicateProject(id); await this.load(); return p },
  },
})
export { ValidationError }
