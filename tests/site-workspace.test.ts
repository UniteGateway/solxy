import { describe, expect, it } from 'vitest'
import { clearSkySpecificYield, estimateYield } from '../src/solbid/site/yield'
import { footprintQuery, pickFootprint } from '../src/solbid/site/footprint'
import { mapBuildingInsights, solarBuilding } from '../api/_lib/solar'
import { rotationForBearing, rowsOf, sceneFromSite } from '../src/solbid/site/toScene'
import { placeModules, projector } from '../src/solbid/site/geometry'
import { LocalRepository, type KeyValueStore } from '../src/solbid/repository'
import type { SiteLayout } from '../src/solbid/types'

class Mem implements KeyValueStore { m = new Map<string, string>(); getItem(k: string) { return this.m.get(k) ?? null } setItem(k: string, v: string) { this.m.set(k, v) } }
const HYD = { lat: 17.385, lng: 78.4867 }
// A 30 m × 20 m axis-aligned roof around HYD.
const p = projector(HYD)
const roof = [{ x: -15, y: -10 }, { x: 15, y: -10 }, { x: 15, y: 10 }, { x: -15, y: 10 }].map(p.toLatLng)

describe('clear-sky yield', () => {
  it('gives a plausible tropical figure and prefers equator-facing panels', () => {
    const south = clearSkySpecificYield(HYD.lat, HYD.lng, 15, 0, 2026)
    const north = clearSkySpecificYield(HYD.lat, HYD.lng, 15, 180, 2026)
    const flat = clearSkySpecificYield(HYD.lat, HYD.lng, 0, 0, 2026)
    expect(south).toBeGreaterThan(1500); expect(south).toBeLessThan(2800)   // clear-sky, before losses and clouds
    expect(north).toBeLessThan(flat); expect(flat).toBeLessThan(south)
    expect(clearSkySpecificYield(HYD.lat, HYD.lng, 15, 90, 2026)).toBeCloseTo(clearSkySpecificYield(HYD.lat, HYD.lng, 15, -90, 2026), -2) // west ≈ east
  })
  it('applies the derate and falls back when PVGIS is unavailable', async () => {
    const e = await estimateYield(HYD.lat, HYD.lng, 100, 10, 0, 80, (async () => { throw new Error('offline') }) as unknown as typeof fetch)
    expect(e.source).toBe('clear-sky')
    const raw = clearSkySpecificYield(HYD.lat, HYD.lng, 10, 0)
    expect(e.specificYield).toBe(Math.round(raw * 0.8))
    expect(e.annualKWh).toBe(Math.round(raw * 0.8 * 100))
  })
})

describe('OpenStreetMap footprint', () => {
  const way = (id: number, pts: [number, number][]) => ({ type: 'way', id, tags: { building: 'yes' }, geometry: [...pts, pts[0]].map(([x, y]) => { const q = p.toLatLng({ x, y }); return { lat: q.lat, lon: q.lng } }) })
  it('builds a bounded query and picks the building under the point, else the nearest', () => {
    expect(footprintQuery(HYD)).toContain('way["building"](around:60,17.385,78.4867)')
    const json = { elements: [way(1, [[20, 20], [30, 20], [30, 30], [20, 30]]), way(2, [[-5, -5], [5, -5], [5, 5], [-5, 5]]), { type: 'node', id: 9 }] }
    const hit = pickFootprint(json, HYD)!
    expect(hit.osmId).toBe(2); expect(hit.containsPoint).toBe(true); expect(hit.outline).toHaveLength(4); expect(hit.areaM2).toBeCloseTo(100, 0)
    const near = pickFootprint({ elements: [way(1, [[20, 20], [30, 20], [30, 30], [20, 30]]), way(3, [[40, 40], [50, 40], [50, 50], [40, 50]])] }, HYD)!
    expect(near.osmId).toBe(1); expect(near.containsPoint).toBe(false); expect(near.distanceM).toBeCloseTo(35.4, 0)
    expect(pickFootprint({ elements: [] }, HYD)).toBeNull()
  })
})

describe('Google Solar API function', () => {
  it('refuses without a server key and validates coordinates', async () => {
    const r = await solarBuilding('lat=17&lng=78', undefined)
    expect(r.status).toBe(503); expect(JSON.parse(r.body).error).toBe('not_configured')
    expect((await solarBuilding('lat=abc', 'k')).status).toBe(400)
  })
  it('reports no coverage and maps building insights; the key stays server-side', async () => {
    let called = ''
    const notFound = (async (u: string) => { called = u; return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 }) }) as unknown as typeof fetch
    const r = await solarBuilding('lat=17.4&lng=78.5', 'secret-key', notFound)
    expect(r.status).toBe(404); expect(JSON.parse(r.body).error).toBe('no_coverage'); expect(r.body).not.toContain('secret-key')
    expect(called).toContain('buildingInsights:findClosest?location.latitude=17.4&location.longitude=78.5')
    const sample = { center: { latitude: 17.4, longitude: 78.5 }, imageryQuality: 'HIGH', imageryDate: { year: 2024, month: 3, day: 9 },
      boundingBox: { sw: { latitude: 17.39, longitude: 78.49 }, ne: { latitude: 17.41, longitude: 78.51 } },
      solarPotential: { maxArrayPanelsCount: 120, panelCapacityWatts: 400, panelHeightMeters: 1.879, panelWidthMeters: 1.045, wholeRoofStats: { areaMeters2: 640 },
        roofSegmentStats: [{ pitchDegrees: 4, azimuthDegrees: 182, stats: { areaMeters2: 320, groundAreaMeters2: 319 }, center: { latitude: 17.4, longitude: 78.5 } }] } }
    const m = mapBuildingInsights(sample)
    expect(m).toMatchObject({ quality: 'HIGH', imageryDate: '2024-03-09', roofAreaM2: 640, maxPanels: 120, panelCapacityW: 400, panelSizeM: { length: 1.879, width: 1.045 } })
    expect(m.segments[0]).toMatchObject({ pitchDeg: 4, azimuthDeg: 182, areaM2: 320 })
    const ok = (async () => new Response(JSON.stringify(sample), { status: 200 })) as unknown as typeof fetch
    const r2 = await solarBuilding('lat=17.4&lng=78.5', 'secret-key', ok)
    expect(r2.status).toBe(200); expect(r2.body).not.toContain('secret-key')
  })
})

describe('site → 3D scene', () => {
  it('maps compass bearings to the designer rotation (north = +z, east = −x)', () => {
    expect(rotationForBearing(90)).toBe(180)   // long side east–west: local +x → −x… rotated half a turn
    expect(rotationForBearing(0)).toBe(-90)
    expect(rotationForBearing(60)).toBe(-150)
  })
  it('sizes the building to the roof and builds rows that match the placement', () => {
    const xy = roof.map(p.toXY)
    const mods = placeModules({ usable: xy, obstacles: [], moduleLength: 2.278, moduleWidth: 1.134, portrait: false, tiltDeg: 0, rowAngle: 0, rowGap: 0.5, colGap: 0.02 })
    const rows = rowsOf(mods, 0)
    expect(rows.reduce((a, n) => a + n, 0)).toBe(mods.length)
    const sc = sceneFromSite({ roof, modules: mods, origin: HYD, rowAngle: 0, siteType: 'rcc_roof', heightM: 10, tiltDeg: 0, module: { lengthM: 2.278, widthM: 1.134, portrait: false }, rowGapM: 0.5, colGapM: 0.02 })
    expect(sc.house).toMatchObject({ width: 30, depth: 20, height: 10, roofType: 'flat', rotationY: 180 })
    expect(sc.modules3d).toBe(mods.length)
    expect(sc.housePanels.bySlope.top).toMatchObject({ cols: rows[0], groupRows: rows.length, panelWidth: 2.278, panelHeight: 1.134 })
    expect(sc.latitude).toBeCloseTo(HYD.lat, 6); expect(sc.longitude).toBeCloseTo(HYD.lng, 6)
    const shed = sceneFromSite({ roof, modules: mods, origin: HYD, rowAngle: 0, siteType: 'industrial_shed', heightM: 8, tiltDeg: 5, module: { lengthM: 2.278, widthM: 1.134, portrait: false }, rowGapM: 0.02, colGapM: 0.02 })
    expect(shed.house).toMatchObject({ roofType: 'gable', pitchDeg: 5 })
    expect(Object.keys(shed.housePanels.bySlope).sort()).toEqual(['a', 'b'])
  })
})

describe('repository site layout', () => {
  it('saves the site, moves a lead to survey, and keeps it when the project is edited', async () => {
    const repo = new LocalRepository(new Mem())
    const c = await repo.saveCustomer({ name: 'Sri Vidya School' })
    const pr = await repo.saveProject({ customerId: c.id, name: 'School rooftop', siteType: 'rcc_roof', status: 'lead' })
    const site: SiteLayout = { roof, obstacles: [], roofSource: 'drawn', setbackM: 1, module: { wp: 550, lengthM: 2.278, widthM: 1.134, portrait: false }, tiltDeg: 10, rowBearingDeg: 90, azimuthDeg: 0 }
    await expect(repo.saveSite(pr.id, { ...site, roof: roof.slice(0, 2) })).rejects.toMatchObject({ fields: { roof: expect.any(String) } })
    await repo.saveSite(pr.id, site)
    expect((await repo.getProject(pr.id))?.status).toBe('survey')
    await repo.saveProject({ customerId: c.id, name: 'School rooftop (main block)', siteType: 'rcc_roof', status: 'survey' }, pr.id)
    expect((await repo.getProject(pr.id))?.site?.roof).toHaveLength(4)
  })
})
