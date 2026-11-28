import { beforeEach, describe, expect, it, vi } from 'vitest'
import { writeArrayBuffer } from 'geotiff'
import { computeLayout, layoutOptions, aspectOf } from '../src/solbid/site/layout'
import { emptyLayout, migrateSite, newSection, fmtArea, fmtLen, type SiteLayout } from '../src/solbid/site/model'
import { projector, rectFrom3, outsetPolygon, area } from '../src/solbid/site/geometry'
import { clearSkyIrradiation, estimateLayoutYield } from '../src/solbid/site/yield'
import { fromUtm, toUtm, zoneFromEpsg } from '../src/solbid/site/utm'
import { readRaster, roofFromMask, simplify } from '../src/solbid/site/mask'
import { parseCoordinates, isIndianPin, searchPlace } from '../src/solbid/site/places'
import { resetSolarState, solarRoute, mapDataLayers } from '../api/_lib/solar'

const HYD = { lat: 17.385, lng: 78.4867 }
const P = projector(HYD)
const rectLL = (w: number, h: number, x = 0, y = 0) => [{ x: x - w / 2, y: y - h / 2 }, { x: x + w / 2, y: y - h / 2 }, { x: x + w / 2, y: y + h / 2 }, { x: x - w / 2, y: y + h / 2 }].map(P.toLatLng)
function layout(over: Partial<SiteLayout> = {}): SiteLayout {
  const L = emptyLayout()
  const s = newSection('flat', rectLL(30, 20), 'drawn', 1)
  return { ...L, sections: [s], placed: true, ...over }
}

describe('multi-section layout engine', () => {
  it('computes gross, excluded and usable area geodesically, with obstruction clearance', () => {
    const L = layout()
    const r0 = computeLayout(L)
    expect(r0.totals.grossAreaM2).toBeCloseTo(600, -1)
    expect(r0.totals.usableAreaM2).toBeCloseTo(28 * 18, -1)
    const tank = { id: 't', kind: 'water_tank' as const, outline: rectLL(3, 3), clearanceM: 0.5 }
    const r1 = computeLayout({ ...L, obstructions: [tank] })
    expect(r1.totals.usableAreaM2).toBeCloseTo(28 * 18 - 16, -1)          // 3 m tank + 0.5 m clearance = 4 × 4 m
    expect(r1.totals.excludedAreaM2).toBeCloseTo(600 - (28 * 18 - 16), -1)
    expect(r1.totals.panelCount).toBeLessThan(r0.totals.panelCount)
    // A tree outside the roof does not reduce usable area.
    const tree = { id: 'tr', kind: 'tree' as const, outline: rectLL(4, 4, 40, 0), clearanceM: 0, heightM: 8 }
    expect(computeLayout({ ...L, obstructions: [tree] }).totals.usableAreaM2).toBeCloseTo(r0.totals.usableAreaM2, 0)
  })

  it('handles several roof sections and different mountings', () => {
    const shed = { ...newSection('shed', rectLL(40, 15, 0, 40), 'drawn', 2), facingDeg: 180, pitchDeg: 6 }
    const L = layout({ sections: [newSection('flat', rectLL(30, 20), 'drawn', 1), shed] })
    const r = computeLayout(L)
    expect(r.sections).toHaveLength(2)
    expect(r.sections[1].slopeAreaM2).toBeGreaterThan(r.sections[1].grossAreaM2)       // slope area > plan area
    expect(r.sections[1].aspects).toEqual([0])                                         // south-facing slope
    expect(r.sections[1].rowGapM).toBe(0.02)                                           // flush: no shading gap
    expect(r.groups.find((g) => g.tiltDeg === 6)?.kWp).toBeCloseTo(r.sections[1].dcKWp, 6)
    expect(r.totals.panelCount).toBe(r.sections[0].panelCount + r.sections[1].panelCount)
    // East–west: modules face east and west and fit more than equator-facing tilted rows.
    const ew = computeLayout(layout({ sections: [{ ...newSection('flat', rectLL(30, 20), 'drawn', 1), mount: 'east_west', tiltDeg: 10 }] }))
    expect(new Set(ew.groups.map((g) => Math.abs(g.aspectDeg)))).toEqual(new Set([90]))
    expect(ew.totals.panelCount).toBeGreaterThan(100)
    expect(ew.sections[0].rowGapM).toBe(0.3)
  })

  it('adds maintenance corridors, honours deleted panels and validates custom panels', () => {
    const B = layout()
    const base = computeLayout(B)
    const corr = computeLayout({ ...B, corridorEvery: 2, corridorM: 1.2 })
    expect(corr.totals.panelCount).toBeLessThan(base.totals.panelCount)
    const first = base.modules[0]
    const del = computeLayout({ ...B, removed: [first.id] })
    expect(del.totals.panelCount).toBe(base.totals.panelCount - 1)
    const sid = layout().sections[0].id
    const L = layout({ placed: false })
    L.sections[0].id = sid
    const ok = computeLayout({ ...L, custom: [{ id: 'a', sectionId: sid, center: HYD, bearingDeg: 90 }] })
    expect(ok.totals.panelCount).toBe(1); expect(ok.modules[0].valid).toBe(true)
    const off = computeLayout({ ...L, custom: [{ id: 'b', sectionId: sid, center: P.toLatLng({ x: 14.5, y: 0 }), bearingDeg: 90 }] }) // in the setback
    expect(off.totals.panelCount).toBe(0); expect(off.modules[0].valid).toBe(false)
    const clash = computeLayout({ ...L, custom: [{ id: 'a', sectionId: sid, center: HYD, bearingDeg: 90 }, { id: 'c', sectionId: sid, center: P.toLatLng({ x: 0.5, y: 0 }), bearingDeg: 90 }] })
    expect(clash.totals.panelCount).toBe(1)
  })

  it('compares layout options', () => {
    const opts = layoutOptions(layout())
    expect(opts.map((o) => o.label)).toContain('Landscape, east–west')
    expect(opts.every((o) => o.dcKWp === Math.round(o.panelCount * 550) / 1000)).toBe(true)
  })

  it('migrates a first-version site layout', () => {
    const v1 = { roof: rectLL(30, 20), obstacles: [rectLL(2, 2)], roofSource: 'osm', setbackM: 1.5, module: { wp: 540, lengthM: 2.2, widthM: 1.1, portrait: true }, tiltDeg: 12, rowBearingDeg: 90, azimuthDeg: 0, results: { panelCount: 3 } }
    const m = migrateSite(v1, 'rcc_roof')!
    expect(m.version).toBe(2); expect(m.sections[0]).toMatchObject({ kind: 'flat', setbackM: 1.5, tiltDeg: 12, source: 'osm', confirmed: true })
    expect(m.obstructions).toHaveLength(1); expect(m.portrait).toBe(true); expect(m.module.wp).toBe(540); expect(m.placed).toBe(true)
  })

  it('geometry helpers and units', () => {
    const r = rectFrom3({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 3, y: 4 })
    expect(area(r)).toBeCloseTo(40, 6)
    expect(area(outsetPolygon([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }], 1))).toBeCloseTo(16, 6)
    expect(fmtLen(10, 'imperial')).toBe('32.8 ft'); expect(fmtArea(100, 'imperial')).toBe('1,076 ft²'); expect(fmtArea(1234.4, 'metric')).toBe('1,234 m²')
    expect(aspectOf(180)).toBe(0); expect(aspectOf(90)).toBe(-90); expect(aspectOf(270)).toBe(90)
  })
})

describe('generation', () => {
  it('monthly clear-sky irradiation sums to the annual figure', () => {
    const i = clearSkyIrradiation(HYD.lat, HYD.lng, 15, 0, 2026)
    expect(i.monthly).toHaveLength(12)
    expect(i.monthly.reduce((a, v) => a + v, 0)).toBe(i.annual)
  })
  it('weights groups and derates; uses PVGIS monthly values when available', async () => {
    const off = (async () => { throw new Error('x') }) as unknown as typeof fetch
    const e = (await estimateLayoutYield(HYD.lat, HYD.lng, [{ tiltDeg: 10, aspectDeg: -90, kWp: 50 }, { tiltDeg: 10, aspectDeg: 90, kWp: 50 }], 80, off))!
    expect(e.source).toBe('clear-sky')
    expect(Math.abs(e.monthlyKWh.reduce((a, v) => a + v, 0) - e.annualKWh)).toBeLessThan(15)
    expect(Math.abs(e.specificYield - e.exposureKWhM2 * 0.8)).toBeLessThanOrEqual(2)
  })
})

describe('Google mask → roof outline', () => {
  it('UTM round trip and zone handling', () => {
    expect(zoneFromEpsg(32644)).toEqual({ zone: 44, south: false })
    const u = toUtm(HYD.lat, HYD.lng, 44)
    const b = fromUtm(u.x, u.y, 44, false)
    expect(b.lat).toBeCloseTo(HYD.lat, 7); expect(b.lng).toBeCloseTo(HYD.lng, 7)
    expect(toUtm(10, 81, 44).x).toBeCloseTo(500000, 3)   // central meridian of zone 44
  })
  it('traces the building under the point from a synthetic GeoTIFF mask and reads its height from the DSM', async () => {
    const w = 80, h = 80, res = 0.5
    const u = toUtm(HYD.lat, HYD.lng, 44)
    const x0 = u.x - (w / 2) * res, y0 = u.y + (h / 2) * res
    const mask = new Uint8Array(w * h), dsm = new Float32Array(w * h).fill(500)
    // 30 m × 20 m building (60 × 40 px) centred on the point; a second small building in a corner.
    for (let y = 20; y < 60; y++) for (let x = 10; x < 70; x++) { mask[y * w + x] = 1; dsm[y * w + x] = 510 }
    for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) mask[y * w + x] = 1
    const meta = (values: ArrayLike<number>) => writeArrayBuffer(values as any, { width: w, height: h, ModelPixelScale: [res, res, 0], ModelTiepoint: [0, 0, 0, x0, y0, 0], ProjectedCSTypeGeoKey: 32644, GTModelTypeGeoKey: 1 } as any)
    const m = await readRaster(meta(mask)), d = await readRaster(meta(dsm))
    expect(m.epsg).toBe(32644)
    const roof = roofFromMask(m, HYD, d)!
    expect(roof.areaM2).toBeCloseTo(600, 0)
    expect(roof.outline).toHaveLength(4)
    const xy = roof.outline.map(P.toXY)
    expect(area(xy)).toBeCloseTo(600, -1)
    expect(roof.heightM).toBe(10)
    expect(roofFromMask(m, P.toLatLng({ x: 200, y: 200 }))).toBeNull()
  })
  it('simplifies collinear boundary points', () => {
    expect(simplify([[0, 0], [1, 0], [2, 0], [2, 1], [2, 2], [1, 2], [0, 2], [0, 1]], 0.1)).toHaveLength(4)
  })
})

describe('location search', () => {
  it('parses coordinates and Indian PIN codes', () => {
    expect(parseCoordinates('17.3850, 78.4867')).toMatchObject({ lat: 17.385, lng: 78.4867 })
    expect(parseCoordinates('33.86 S 151.21 E')).toMatchObject({ lat: -33.86, lng: 151.21 })
    expect(parseCoordinates('Banjara Hills')).toBeNull()
    expect(isIndianPin('500034')).toBe(true); expect(isIndianPin('050034')).toBe(false)
  })
  it('searches PIN codes in India on OpenStreetMap without a Google key', async () => {
    const urls: string[] = []
    const f = (async (u: string) => { urls.push(u); return new Response(JSON.stringify([{ lat: '17.41', lon: '78.44', display_name: '500034, Hyderabad' }])) }) as unknown as typeof fetch
    const p = await searchPlace('500034', f, '')
    expect(p).toMatchObject({ lat: 17.41, source: 'osm' }); expect(urls[0]).toContain('postalcode=500034&countrycodes=in')
  })
  it('uses Google Places (New) when a key is set', async () => {
    const f = vi.fn(async (u: string) => u.includes(':autocomplete')
      ? new Response(JSON.stringify({ suggestions: [{ placePrediction: { placeId: 'abc', text: { text: 'Gachibowli, Hyderabad' } } }] }))
      : new Response(JSON.stringify({ location: { latitude: 17.44, longitude: 78.35 }, formattedAddress: 'Gachibowli, Hyderabad, Telangana' })))
    const p = await searchPlace('Gachibowli', f as unknown as typeof fetch, 'browser-key')
    expect(p).toMatchObject({ lat: 17.44, lng: 78.35, source: 'google_places' })
    expect((f.mock.calls[0] as unknown[])[0]).toBe('https://places.googleapis.com/v1/places:autocomplete')
  })
})

describe('Solar API server routes', () => {
  beforeEach(() => resetSolarState())
  const env = { key: 'server-key', ratePer10Min: 3, dailyLimit: 100 }
  const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
  it('classifies invalid key, quota exceeded and no coverage without leaking the key', async () => {
    const bad = await solarRoute({ path: 'building', query: 'lat=17.4&lng=78.5' }, env, reply(403, { error: { status: 'PERMISSION_DENIED', message: 'API key not valid. key=server-key' } }))
    expect(bad.status).toBe(502); expect(JSON.parse(String(bad.body)).error).toBe('invalid_key'); expect(String(bad.body)).not.toContain('server-key')
    resetSolarState()
    const quota = await solarRoute({ path: 'building', query: 'lat=17.4&lng=78.5' }, env, reply(429, { error: { status: 'RESOURCE_EXHAUSTED' } }))
    expect(JSON.parse(String(quota.body)).error).toBe('quota_exceeded')
    const none = await solarRoute({ path: 'layers', query: 'lat=17.4&lng=78.5' }, env, reply(404, { error: { status: 'NOT_FOUND' } }))
    expect(JSON.parse(String(none.body)).error).toBe('no_coverage')
  })
  it('caches repeated lookups, rate-limits per IP and checks the origin', async () => {
    let calls = 0
    const ok = (async () => { calls++; return new Response(JSON.stringify({ imageryQuality: 'HIGH', solarPotential: {} })) }) as unknown as typeof fetch
    const req = { path: 'building', query: 'lat=17.4&lng=78.5', ip: '1.1.1.1', host: 'solbid.example' }
    expect((await solarRoute(req, env, ok)).status).toBe(200)
    expect((await solarRoute(req, env, ok)).status).toBe(200)
    expect(calls).toBe(1)                                                        // second answer came from the cache
    for (const lat of ['17.41', '17.42']) await solarRoute({ ...req, query: `lat=${lat}&lng=78.5` }, env, ok)
    const limited = await solarRoute({ ...req, query: 'lat=17.43&lng=78.5' }, env, ok)
    expect(limited.status).toBe(429); expect(JSON.parse(String(limited.body)).error).toBe('rate_limited')
    const foreign = await solarRoute({ ...req, ip: '2.2.2.2', query: 'lat=1&lng=1', origin: 'https://evil.example' }, env, ok)
    expect(foreign.status).toBe(403)
    const allowed = await solarRoute({ ...req, ip: '3.3.3.3', query: 'lat=1&lng=1', origin: 'https://preview.vercel.app' }, { ...env, allowedOrigins: 'preview.vercel.app' }, ok)
    expect(allowed.status).toBe(200)
  })
  it('maps dataLayers to GeoTIFF ids and relays GeoTIFFs by validated id', async () => {
    const m = mapDataLayers({ imageryQuality: 'MEDIUM', maskUrl: 'https://solar.googleapis.com/v1/geoTiff:get?id=abcDEF123_-x', dsmUrl: 'https://solar.googleapis.com/v1/geoTiff:get?id=dsm12345' })
    expect(m.layers).toMatchObject({ mask: 'abcDEF123_-x', dsm: 'dsm12345' })
    expect((await solarRoute({ path: 'geotiff', query: 'id=../../etc' }, env)).status).toBe(400)
    let url = ''
    const bytes = (async (u: string) => { url = u; return new Response(new Uint8Array([1, 2, 3])) }) as unknown as typeof fetch
    const t = await solarRoute({ path: 'geotiff', query: 'id=abcDEF123_-x' }, env, bytes)
    expect(t.status).toBe(200); expect(t.headers['Content-Type']).toBe('image/tiff'); expect(url).toContain('geoTiff:get?id=abcDEF123_-x&key=server-key')
    expect((await solarRoute({ path: 'building', query: 'lat=1&lng=1' }, {})).status).toBe(503)
  })
})

import { sceneFromLayout } from '../src/solbid/site/toScene'
import { LocalRepository, type KeyValueStore } from '../src/solbid/repository'

describe('2D → 3D synchronisation', () => {
  it('places each building at its offset and bearing, with the placed rows, and shading blocks for obstructions', () => {
    const a = newSection('flat', rectLL(30, 20), 'drawn', 1)
    const b = { ...newSection('shed', rectLL(40, 16, 0, 40), 'drawn', 2), facingDeg: 180, pitchDeg: 6 }
    const c = newSection('flat', rectLL(10, 10, 50, 0), 'drawn', 3)
    const tank = { id: 'tk', kind: 'water_tank' as const, outline: rectLL(2, 2, 5, 5), clearanceM: 0.5 }
    const L = { ...emptyLayout(), placed: true, sections: [a, b, c], obstructions: [tank] }
    const R = computeLayout(L)
    const sc = sceneFromLayout(L, R)
    // The scene origin is the layout origin; building centres keep their metric offsets (east = −x, north = +z).
    const o = projector(R.origin!), ca = o.toXY(HYD), cb = o.toXY(P.toLatLng({ x: 0, y: 40 }))
    expect(sc.house.x).toBeCloseTo(-ca.x, 1); expect(sc.house.z).toBeCloseTo(ca.y, 1)
    expect(sc.garage.z - sc.house.z).toBeCloseTo(cb.y - ca.y, 1)
    expect(sc.house).toMatchObject({ roofType: 'flat', width: 30, depth: 20, rotationY: 180 })
    expect(sc.garage).toMatchObject({ roofType: 'skillion', pitchDeg: 6, width: 40, depth: 16 })   // eave runs E–W, slope faces south
    expect(sc.hasGarage).toBe(true)
    const top = sc.housePanels.bySlope.top
    expect(top.cols * top.groupRows).toBeGreaterThanOrEqual(R.sections[0].panelCount)
    expect(top.rotX).toBe(10)                                    // tilted towards south (local +z when rows run east–west)
    expect(sc.neighbors.map((n) => n.name)).toEqual(['Roof 3', 'Water tank'])
    expect(sc.neighbors[1].house.height).toBeCloseTo(a.heightM + 1.5, 6)   // tank stands on the roof
  })
})

describe('project versions, duplicates and the module library', () => {
  class Mem implements KeyValueStore { m = new Map<string, string>(); getItem(k: string) { return this.m.get(k) ?? null } setItem(k: string, v: string) { this.m.set(k, v) } }
  it('saves versions, restores one and duplicates a project', async () => {
    const repo = new LocalRepository(new Mem())
    const c = await repo.saveCustomer({ name: 'Telangana Warehousing' })
    const p = await repo.saveProject({ customerId: c.id, name: 'Warehouse rooftop', siteType: 'industrial_shed', status: 'lead' })
    await repo.saveSite(p.id, layout())
    const v1 = await repo.saveRevision(p.id, 'Before tank survey')
    expect(v1.revision).toBe(2); expect(v1.revisions?.[0]).toMatchObject({ rev: 1, note: 'Before tank survey' })
    await repo.saveSite(p.id, { ...layout(), sections: [] })
    const back = await repo.restoreRevision(p.id, 1)
    expect(back.site?.sections).toHaveLength(1)
    const dup = await repo.duplicateProject(p.id)
    expect(dup.id).not.toBe(p.id); expect(dup.name).toBe('Warehouse rooftop (copy)'); expect(dup.site?.sections).toHaveLength(1); expect(dup.revisions).toEqual([])
  })
  it('seeds only illustrative samples and validates custom modules', async () => {
    const repo = new LocalRepository(new Mem())
    const mods = await repo.listModules()
    expect(mods.length).toBeGreaterThan(0)
    expect(mods.every((m) => m.illustrative && !m.verified && /illustrative/i.test(m.manufacturer))).toBe(true)
    await expect(repo.saveModule({ manufacturer: 'X', model: 'Y', wp: 5000, lengthM: 2, widthM: 1, technology: 'topcon', dcr: 'dcr', illustrative: false, verified: true })).rejects.toMatchObject({ fields: { wp: expect.any(String) } })
    const m = await repo.saveModule({ manufacturer: 'Own entry', model: 'ABC-555', wp: 555, lengthM: 2.278, widthM: 1.134, technology: 'topcon', dcr: 'dcr', illustrative: false, verified: true })
    expect((await repo.listModules())[0].id).toBe(m.id)   // verified entries list first
  })
})

describe('geographic (EPSG:4326) mask rasters', () => {
  it('measures pixels in metres', async () => {
    const w = 60, h = 60, dLat = 0.5 / 110_574, dLng = 0.5 / (111_320 * Math.cos((HYD.lat * Math.PI) / 180))
    const mask = new Uint8Array(w * h)
    for (let y = 10; y < 50; y++) for (let x = 10; x < 50; x++) mask[y * w + x] = 1   // 20 × 20 m
    const buf = writeArrayBuffer(mask as any, { width: w, height: h, ModelPixelScale: [dLng, dLat, 0], ModelTiepoint: [0, 0, 0, HYD.lng - 30 * dLng, HYD.lat + 30 * dLat, 0], GeographicTypeGeoKey: 4326, GTModelTypeGeoKey: 2 } as any)
    const r = await readRaster(buf)
    const roof = roofFromMask(r, HYD)!
    expect(roof.areaM2).toBeCloseTo(400, 0)
    expect(area(roof.outline.map(P.toXY))).toBeCloseTo(400, -1)
  })
})
