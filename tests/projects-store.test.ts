import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useProjectsStore } from '../src/stores/projects'
import { LocalRepository, setRepository, type KeyValueStore } from '../src/solbid/repository'

class Mem implements KeyValueStore { m = new Map<string, string>(); getItem(k: string) { return this.m.get(k) ?? null } setItem(k: string, v: string) { this.m.set(k, v) } }

describe('projects store (dashboard figures)', () => {
  beforeEach(() => { setActivePinia(createPinia()); setRepository(new LocalRepository(new Mem())) })

  it('counts by status and totals only analysed designs; pipeline falls back to the target where not designed', async () => {
    const s = useProjectsStore()
    const c = await s.saveCustomer({ name: 'Kakatiya Polymers' })
    const a = await s.saveProject({ customerId: c.id, name: 'Roof A', siteType: 'rcc_roof', status: 'lead', targetKWp: 50 })
    const b = await s.saveProject({ customerId: c.id, name: 'Shed B', siteType: 'industrial_shed', status: 'lead', targetKWp: 200 })
    await s.saveDesign(b.id, { x: 1 }, { systemKWp: 180, annualKWh: 260000 })
    await s.load()
    const won = s.projects.find((p) => p.id === a.id)!
    await s.setStatus(won, 'won')
    expect(s.countsByStatus).toMatchObject({ won: 1, design: 1, lead: 0 })
    expect(s.designedKWp).toBe(180); expect(s.designedKWh).toBe(260000)
    expect(s.pipelineKWp).toBe(180) // A is won (out of pipeline); B uses its designed figure, not the 200 target
    expect(s.customerName(c.id)).toBe('Kakatiya Polymers')
  })
})
