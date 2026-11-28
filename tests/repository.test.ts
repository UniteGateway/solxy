import { beforeEach, describe, expect, it } from 'vitest'
import { LocalRepository, ValidationError, type KeyValueStore } from '../src/solbid/repository'

class Mem implements KeyValueStore { m = new Map<string, string>(); getItem(k: string) { return this.m.get(k) ?? null } setItem(k: string, v: string) { this.m.set(k, v) } }

describe('LocalRepository', () => {
  let repo: LocalRepository; let mem: Mem
  beforeEach(() => { mem = new Mem(); repo = new LocalRepository(mem) })

  it('validates and saves customers; empty optional fields are not stored', async () => {
    await expect(repo.saveCustomer({ name: 'A' })).rejects.toBeInstanceOf(ValidationError)
    await expect(repo.saveCustomer({ name: 'Deccan Polymers', email: 'not-an-email' })).rejects.toMatchObject({ fields: { email: expect.any(String) } })
    const c = await repo.saveCustomer({ name: '  Deccan Polymers ', phone: '', city: 'Hyderabad' })
    expect(c).toMatchObject({ name: 'Deccan Polymers', city: 'Hyderabad' }); expect('phone' in c).toBe(false)
    const u = await repo.saveCustomer({ name: 'Deccan Polymers Pvt Ltd' }, c.id)
    expect(u.createdAt).toBe(c.createdAt); expect((await repo.listCustomers())).toHaveLength(1)
  })

  it('creates projects with sequential codes and checks the customer, site type and coordinates', async () => {
    const c = await repo.saveCustomer({ name: 'Sri Vidya School' })
    const base = { customerId: c.id, name: '100 kW rooftop', siteType: 'rcc_roof' as const, status: 'lead' as const }
    await expect(repo.saveProject({ ...base, customerId: 'missing' })).rejects.toMatchObject({ fields: { customerId: 'Customer not found' } })
    await expect(repo.saveProject({ ...base, latitude: 17.4 })).rejects.toMatchObject({ fields: { latitude: expect.stringMatching(/both/) } })
    await expect(repo.saveProject({ ...base, latitude: 95, longitude: 78 })).rejects.toBeInstanceOf(ValidationError)
    const p1 = await repo.saveProject({ ...base, latitude: 17.385, longitude: 78.4867, targetKWp: 100 })
    const p2 = await repo.saveProject({ ...base, name: 'Ground mount at farm', siteType: 'ground_mount' })
    expect(p1.code).toMatch(/^SBD-\d{4}-0001$/); expect(p2.code).toMatch(/-0002$/)
    expect((await repo.getProject(p1.code))?.id).toBe(p1.id)
  })

  it('stores the design snapshot and results, moves a lead to design, and keeps the design when details are edited', async () => {
    const c = await repo.saveCustomer({ name: 'Volt EPC' })
    const p = await repo.saveProject({ customerId: c.id, name: 'Industrial shed 500 kW', siteType: 'industrial_shed', status: 'lead' })
    await repo.saveDesign(p.id, { latitude: 17.4, house: { width: 40 } })
    expect((await repo.getProject(p.id))).toMatchObject({ status: 'design', design: { house: { width: 40 } } })
    expect((await repo.getProject(p.id))?.summary).toBeUndefined() // no analysis run, nothing recorded
    await repo.saveDesign(p.id, { latitude: 17.4 }, { systemKWp: 498.6, annualKWh: 712000 })
    const edited = await repo.saveProject({ customerId: c.id, name: 'Industrial shed 500 kW — phase 1', siteType: 'industrial_shed', status: 'proposal' }, p.id)
    expect(edited).toMatchObject({ code: p.code, status: 'proposal', summary: { systemKWp: 498.6 }, design: { latitude: 17.4 } })
  })

  it('refuses to delete a customer that still has projects; deleting a project removes its design', async () => {
    const c = await repo.saveCustomer({ name: 'Unite Solar' })
    const p = await repo.saveProject({ customerId: c.id, name: 'Demo site', siteType: 'rcc_roof', status: 'lead' })
    await expect(repo.deleteCustomer(c.id)).rejects.toThrow(/has projects/)
    await repo.deleteProject(p.id); await repo.deleteCustomer(c.id)
    expect(await repo.listProjects()).toEqual([]); expect(await repo.listCustomers()).toEqual([])
  })

  it('recovers from unreadable saved data instead of crashing', async () => {
    mem.setItem('solbid.designer.v1', '{not json')
    expect(await repo.listProjects()).toEqual([])
  })
})
