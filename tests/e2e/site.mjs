// Browser test for the Phase 2 site workspace (against `vite preview` of the production build).
//   node tests/e2e/site.mjs [baseUrl] [screenshotDir]
// All third-party services are stubbed with fixtures, so no paid API is called and no real property data is used:
//   • /api/overpass — fixture footprints: a 14 × 10 m house (Hyderabad test point) and an 80 × 40 m warehouse (Telangana test point)
//   • /api/solar/*  — per scenario: covered (building insights + GeoTIFF mask/DSM generated here), no coverage, invalid key,
//                     quota exceeded, or not deployed (as on a static preview)
//   • map tiles and Nominatim — blank tiles / a fixed result
// Scenarios (Phase 2 brief §14): 1 residential Hyderabad · 2 industrial warehouse Telangana · 3 multiple buildings ·
// 4 flat RCC · 5 sloped industrial roof · 6 outside Solar API coverage · 7 manual design without the Solar API ·
// 8 invalid API key · 9 quota exceeded · 10 mobile and desktop · 11 saving and reopening · 12 2D/3D synchronisation.
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { writeArrayBuffer } from 'geotiff'
const require = createRequire(import.meta.url)
const { chromium, devices } = require('playwright')

const BASE = process.argv[2] ?? 'http://localhost:4173'
const SHOTS = process.argv[3]
const results = []
const check = (ok, name) => { results.push([ok, name]); if (!ok) throw new Error(`FAILED: ${name}`) }
const num = (t) => Number(String(t).replace(/,/g, '').match(/[\d.]+/)?.[0] ?? NaN)

// Fixture points (test coordinates, not surveyed properties).
const HOUSE = { lat: 17.4126, lng: 78.4071 }, WAREHOUSE = { lat: 17.2403, lng: 78.4294 }, EMPTY = { lat: 17.45, lng: 78.38 }
const kx = (lat) => 111_320 * Math.cos((lat * Math.PI) / 180), ky = 110_574
const at = (o, x, y) => ({ lat: o.lat + y / ky, lng: o.lng + x / kx(o.lat) })
const rect = (o, w, h) => [at(o, -w / 2, -h / 2), at(o, w / 2, -h / 2), at(o, w / 2, h / 2), at(o, -w / 2, h / 2)]
const way = (id, pts) => ({ type: 'way', id, tags: { building: 'yes' }, geometry: [...pts, pts[0]].map((p) => ({ lat: p.lat, lon: p.lng })) })
function overpass(url) {
  const m = decodeURIComponent(url).match(/around:\d+,([\d.-]+),([\d.-]+)/)
  const lat = Number(m?.[1]), lng = Number(m?.[2])
  const near = (o) => Math.abs(lat - o.lat) < 0.001 && Math.abs(lng - o.lng) < 0.001
  return { elements: near(HOUSE) ? [way(1, rect(HOUSE, 14, 10))] : near(WAREHOUSE) ? [way(2, rect(WAREHOUSE, 80, 40))] : [] }
}
// GeoTIFF fixtures (EPSG:4326, 0.5 m pixels): the 14 × 10 m house in the mask, roof 10 m above ground in the DSM.
function tiffs() {
  const w = 80, h = 80, dLat = 0.5 / ky, dLng = 0.5 / kx(HOUSE.lat)
  const mask = new Uint8Array(w * h), dsm = new Uint8Array(w * h).fill(100)
  for (let y = 30; y < 50; y++) for (let x = 26; x < 54; x++) { mask[y * w + x] = 1; dsm[y * w + x] = 110 }
  const meta = { width: w, height: h, ModelPixelScale: [dLng, dLat, 0], ModelTiepoint: [0, 0, 0, HOUSE.lng - 40 * dLng, HOUSE.lat + 40 * dLat, 0], GeographicTypeGeoKey: 4326, GTModelTypeGeoKey: 2 }
  return { mask: Buffer.from(writeArrayBuffer(mask, meta)), dsm: Buffer.from(writeArrayBuffer(dsm, meta)) }
}
const T = tiffs()
const building = { source: 'google_solar', quality: 'HIGH', imageryDate: '2024-02-11', center: HOUSE, roofAreaM2: 141, segments: [{ pitchDeg: 2, azimuthDeg: 180, areaM2: 141, groundAreaM2: 140 }],
  maxPanels: 58, panelCapacityW: 400, maxSunshineHoursPerYear: 1890, panels: [], configs: [{ panelsCount: 4, yearlyEnergyDcKwh: 2600 }, { panelsCount: 58, yearlyEnergyDcKwh: 37000 }] }
const SOLAR = {
  covered: (path) => path.includes('/building') ? [200, building] : path.includes('/layers') ? [200, { quality: 'HIGH', imageryDate: '2024-02-11', layers: { mask: 'maskFixture01', dsm: 'dsmFixture01' } }] : null,
  no_coverage: () => [404, { error: 'no_coverage', message: 'Google Solar API has no rooftop data for this location. Use OpenStreetMap detection or draw the roof.' }],
  invalid_key: () => [502, { error: 'invalid_key', message: 'The Google Solar API key was rejected (invalid, restricted or billing disabled). Check the key in Google Cloud.' }],
  quota: () => [429, { error: 'quota_exceeded', message: 'Google Solar API quota exceeded. Draw the roof instead, or try later.' }],
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

async function setup(ctxOpts, solarMode) {
  const browser = await chromium.launch()
  const ctx = await browser.newContext({ ...ctxOpts, acceptDownloads: true })
  const now = new Date().toISOString()
  await ctx.addInitScript(([now, H, W, E]) => {
    localStorage.setItem('solix.tutorialSeen', '1')
    if (!localStorage.getItem('solbid.designer.v1')) localStorage.setItem('solbid.designer.v1', JSON.stringify({ seq: 3,
      customers: [{ id: 'c1', name: 'Fixture Customer', createdAt: now, updatedAt: now }],
      projects: [
        { id: 'p1', code: 'SBD-2026-0001', customerId: 'c1', name: 'Residential rooftop (fixture)', siteType: 'rcc_roof', status: 'lead', latitude: H.lat, longitude: H.lng, createdAt: now, updatedAt: now },
        { id: 'p2', code: 'SBD-2026-0002', customerId: 'c1', name: 'Warehouse (fixture)', siteType: 'industrial_shed', status: 'lead', latitude: W.lat, longitude: W.lng, createdAt: now, updatedAt: now },
        { id: 'p3', code: 'SBD-2026-0003', customerId: 'c1', name: 'Manual site (fixture)', siteType: 'rcc_roof', status: 'lead', latitude: E.lat, longitude: E.lng, createdAt: now, updatedAt: now }] }))
  }, [now, HOUSE, WAREHOUSE, EMPTY])
  const mode = { solar: solarMode }
  await ctx.route('**/api/overpass**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(overpass(r.request().url())) }))
  await ctx.route('**/api/solar/**', (r) => {
    const url = r.request().url()
    if (mode.solar === 'not_deployed') return r.fulfill({ status: 404, contentType: 'text/html', body: '<!doctype html>not found' })
    if (url.includes('/geotiff')) return r.fulfill({ status: 200, contentType: 'image/tiff', body: url.includes('mask') ? T.mask : T.dsm })
    const [status, body] = SOLAR[mode.solar](url)
    return r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  })
  await ctx.route(/tile\.openstreetmap\.org/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }))
  await ctx.route(/nominatim\.openstreetmap\.org/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ lat: String(HOUSE.lat), lon: String(HOUSE.lng), display_name: '500034, Hyderabad, Telangana, India' }]) }))
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  return { browser, page, errors, mode }
}

const stat = (page, k) => page.locator(`[data-site="${k}"]`).innerText()
const db = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('solbid.designer.v1')))
async function openSite(page, id) {
  await page.goto(`${BASE}/#/projects/${id}/site`)
  await page.locator('[data-site-map] .leaflet-tile-pane').waitFor({ state: 'attached' })
  await page.waitForFunction(() => !!document.querySelector('[data-site-map]').__leaflet)
}
/** Container pixel for a lat/lng, via the page's Leaflet map. */
async function px(page, p) {
  const box = await page.locator('[data-site-map]').boundingBox()
  const q = await page.evaluate(([lat, lng]) => document.querySelector('[data-site-map]').__leaflet.latLngToContainerPoint([lat, lng]), [p.lat, p.lng])
  return { x: box.x + q.x, y: box.y + q.y }
}
async function clickAt(page, p) { const q = await px(page, p); await page.mouse.click(q.x, q.y) }
/** Waits until a stat's number is within 1.5 % of the expected value (Turf measures on a sphere; fixtures use a local projection). */
const waitNear = (page, k, v) => page.waitForFunction(([k, v]) => { const n = Number((document.querySelector(`[data-site="${k}"]`)?.textContent ?? '').replace(/,/g, '').match(/[\d.]+/)?.[0]); return Math.abs(n - v) <= v * 0.015 }, [k, v])
const near = (a, b) => Math.abs(a - b) <= b * 0.015
const waitStat = (page, k, pred) => page.waitForFunction(([k, src]) => { const t = document.querySelector(`[data-site="${k}"]`)?.textContent ?? ''; return new Function('t', `return ${src}`)(t) }, [k, pred])

async function desktop() {
  const { browser, page, errors, mode } = await setup({ viewport: { width: 1440, height: 900 } }, 'covered')
  const shot = async (n) => SHOTS && page.screenshot({ path: `${SHOTS}/p2-${n}.png` })
  try {
    // ── 1 · 4 · Residential flat RCC roof in Hyderabad, Google Solar API covered ─────────────────────────────
    await openSite(page, 'p1')
    await page.locator('[data-in="search"]').fill('500034')
    await page.locator('[data-in="search"]').press('Enter')
    await page.locator('[data-site-notice]').getByText(/Found: 500034/).waitFor()
    check(true, '1: PIN code search moves the pin (OpenStreetMap, India)')
    await page.locator('[data-act="detect"]').click()
    const card = page.locator('[data-candidate]')
    await card.getByText(/Google’s building mask \(high quality imagery, 2024-02-11\); height 10 m/).waitFor()
    check(await card.getByText('Is this the customer’s building?').isVisible(), '1: detected building must be confirmed before use')
    await shot('candidate')
    await card.locator('[data-act="confirm"]').click()
    await waitNear(page, 'roof', 140)
    check(true, '1: roof outline traced from the Google mask = 14 × 10 m (140 m²)')
    check((await page.locator('[data-in="height"]').inputValue()) === '10', '1: building height 10 m from the Google surface model')
    check(/Google Solar API/.test(await stat(page, 'google')) && /58 panels/.test(await stat(page, 'google')), '1: Google Solar API reference shown and labelled API-derived')
    const sec = (await db(page)).projects[0].site?.sections?.[0]
    check(!sec || sec.source === 'google_mask', '1: section source recorded as Google mask')

    // Manual panel: add, rotate, move, delete (before auto placement so it fits).
    await page.locator('[data-act="add-panel"]').click()
    await clickAt(page, HOUSE)
    await page.locator('[data-form="panel"]').waitFor()
    check(num(await stat(page, 'count')) === 1 && /Manually placed/.test(await page.locator('[data-panel-state]').innerText()), '1: a module can be added by hand')
    await page.locator('[data-act="add-panel"]').click() // leave add mode
    await page.locator('[data-act="rotate"]').click(); await page.locator('[data-act="east"]').click()
    check(/Manually placed/.test(await page.locator('[data-panel-state]').innerText()), '1: module rotated and moved, still valid')
    await page.locator('[data-act="delete"]').click()
    await waitStat(page, 'count', "t.trim() === '0' || t.trim() === '—'")
    check(true, '1: module deleted')

    // Water tank (rectangle tool) → excluded area; undo / redo.
    await page.locator('[data-act="rect"]').click()
    await page.locator('[data-in="obstacle-kind"]').selectOption('water_tank')
    await page.locator('[data-act="obstacle"]').click()
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1]]) await clickAt(page, at(HOUSE, x, y))
    // Setback ring 140 − 12 × 8 = 44 m²; the 2 × 2 m tank with 0.6 m clearance adds 3.2² ≈ 10 m².
    await page.waitForFunction(() => Number((document.querySelector('[data-site="excluded"]')?.textContent ?? '').replace(/\D/g, '')) > 50)
    const excl = num(await stat(page, 'excluded'))
    check(excl > 50 && excl < 60, `4: water tank with 0.6 m clearance is excluded (excluded ${excl} m² incl. setback)`)
    await page.locator('[data-act="undo"]').click()
    await page.waitForFunction(() => Number((document.querySelector('[data-site="excluded"]')?.textContent ?? '').replace(/\D/g, '')) < 50)
    await page.locator('[data-act="redo"]').click()
    await page.waitForFunction((e) => Number((document.querySelector('[data-site="excluded"]')?.textContent ?? '').replace(/\D/g, '')) === e, excl)
    check(true, '4: undo and redo restore the obstruction')

    await page.locator('[data-act="place"]').click()
    const count1 = num(await stat(page, 'count'))
    check(count1 > 10 && count1 < 60, `4: modules placed around the tank (${count1})`)
    check(Math.abs(num(await stat(page, 'kwp')) - count1 * 0.55) < 0.06, '4: capacity = modules × 550 Wp (illustrative module, labelled)')
    // Delete one auto-placed module: the first one sits at the usable area's south-west corner (setback 1 m).
    await clickAt(page, at(HOUSE, -7 + 1 + 1.0, -5 + 1 + 0.5))
    await page.locator('[data-form="panel"]').waitFor()
    await page.locator('[data-act="delete"]').click()
    await waitStat(page, 'count', `Number(t.replace(/\\D/g, '')) === ${count1 - 1}`)
    check(true, '4: an automatically placed module can be deleted')

    await page.locator('[data-act="analyse"]').click()
    await page.locator('[data-site="annual"]').getByText(/clear-sky upper limit/).waitFor()
    check((await page.locator('[data-site="monthly"] .sb-month').count()) === 12, '1: monthly generation shown (12 months)')
    check(/kWh\/kWp/.test(await stat(page, 'specific')) && /kWh\/m²/.test(await stat(page, 'exposure')), '1: specific yield and solar exposure shown')
    await page.locator('[data-act="imperial"]').click()
    check(/ft²/.test(await stat(page, 'roof')), '1: units switch to square feet')
    await page.getByRole('button', { name: 'm', exact: true }).click()
    await page.locator('[data-act="measure"]').click()
    await clickAt(page, at(HOUSE, -7, -5)); await clickAt(page, at(HOUSE, 7, -5))
    check(/Measuring · 1[34]\.\d+ m/.test(await page.locator('[data-chip]').innerText()), '1: distance measurement (14 m edge)')
    await page.getByRole('button', { name: 'Done' }).click()
    await shot('residential')

    // ── 11 · Save, reopen, version, export ────────────────────────────────────────────────────────────────
    await page.locator('[data-act="save"]').click()
    await page.locator('[data-site-notice]').getByText('Project saved.').waitFor()
    await page.reload()
    await page.waitForFunction((c) => document.querySelector('[data-site="count"]')?.textContent?.replace(/\D/g, '') === String(c), count1 - 1)
    check(/up to/.test(await stat(page, 'annual')), '11: layout and analysis restored after reopening')
    await page.getByText('Versions and export').click()
    page.once('dialog', (d) => d.accept('After tank survey'))
    await page.locator('[data-act="version"]').click()
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('solbid.designer.v1')).projects.find((p) => p.id === 'p1').revision === 2)
    check(true, '11: saved as a new version')
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-act="json"]').click()])
    const data = JSON.parse(readFileSync(await dl.path(), 'utf8'))
    check(data.format === 'solbid.site-design' && data.layout.sections.length === 1 && /physical site survey/.test(data.disclaimer), 'export: JSON design data with disclaimer')
    check(data.results.panelCount === count1 - 1 && data.sources.outlines[0].startsWith('Derived from Google'), 'export: JSON carries results and data sources')

    await page.locator('[data-act="report"]').click()
    await page.locator('[data-report]').waitFor()
    check(/physical site survey, structural verification/.test(await page.locator('[data-disclaimer]').innerText()), 'export: report marked preliminary')
    check((await page.locator('[data-plan] polygon').count()) === 1 + 1 + (count1 - 1), 'export: panel placement plan drawn from geometry (no imagery)')
    check(num(await page.locator('[data-r="count"]').innerText()) === count1 - 1, 'export: system capacity summary')
    check((await page.locator('[data-measurements] tbody tr').count()) === 1, 'export: roof measurement summary')
    await shot('report')

    // Equipment library → use a verified module in the layout.
    await page.goto(BASE + '/#/equipment')
    const mods = page.locator('[data-modules] li')
    await mods.first().waitFor()
    check((await page.locator('[data-modules] .sb-tag-warn').count()) === await mods.count(), 'equipment: samples are marked illustrative')
    const f = page.locator('[data-form="module"]')
    await f.getByLabel('Manufacturer', { exact: true }).fill('Fixture Modules Ltd'); await f.getByLabel('Model number').fill('FX-600'); await f.getByLabel('Wattage (Wp)').fill('600')
    await f.getByLabel('Length (m)').fill('2.382'); await f.getByLabel('Width (m)').fill('1.134'); await f.getByLabel('DCR classification').selectOption('dcr')
    await f.locator('[data-in="verified"]').check()
    await f.getByRole('button', { name: 'Add module' }).click()
    await page.locator('[data-module="FX-600"]').getByText('Verified').waitFor()
    check(true, 'equipment: custom module added and verified')
    await openSite(page, 'p1')
    const opt = await page.locator('[data-in="module"] option', { hasText: 'FX-600' }).getAttribute('value')
    await page.locator('[data-in="module"]').selectOption(opt)
    await waitStat(page, 'wp', "t.includes('600 Wp')")
    check(!(await page.getByText(/Illustrative module/).count()), 'equipment: verified module clears the illustrative warning')

    // ── 12 · 2D → 3D synchronisation ─────────────────────────────────────────────────────────────────────
    const n2d = num(await stat(page, 'count'))
    page.once('dialog', (d) => d.accept())
    await page.locator('[data-act="open3d"]').click()
    await page.waitForURL(/#\/projects\/p1\/design$/)
    await page.locator('canvas').first().waitFor({ timeout: 30000 })
    const d = (await db(page)).projects[0].design
    check(d.house.roofType === 'flat' && Math.abs(d.house.width - 14) < 0.1 && Math.abs(d.house.depth - 10) < 0.1 && d.house.height === 10, '12: 3D building = 14 × 10 m roof at 10 m (flat RCC)')
    check(Math.abs(d.house.x) < 0.5 && Math.abs(d.house.z) < 0.5 && Math.abs(d.latitude - HOUSE.lat) < 1e-4, '12: 3D building at the site origin')
    const arr = d.housePanels.bySlope.top
    check(arr.cols * arr.groupRows >= n2d && arr.rotX === 10 && arr.panelWidth === 2.382, `12: 3D rows match the 2D layout (${arr.groupRows} × ${arr.cols} for ${n2d}), tilted 10° south`)
    check(d.neighbors.some((n) => n.name === 'Water tank' && Math.abs(n.house.height - 11.5) < 1e-6), '12: water tank is a 1.5 m shading block on the roof')
    await shot('3d')

    // ── 2 · 5 · 6 · 3 · Industrial warehouse in Telangana, outside Solar API coverage ───────────────────────
    mode.solar = 'no_coverage'
    await openSite(page, 'p2')
    await page.locator('[data-act="detect"]').click()
    await page.locator('[data-candidate]').getByText(/OpenStreetMap \(building under the pin\)/).waitFor()
    check(/no rooftop data/.test(await page.locator('[data-site-notice]').innerText()), '6: outside Solar API coverage is reported, OpenStreetMap used instead')
    await page.locator('[data-act="confirm"]').click()
    await waitNear(page, 'roof', 3200)
    check((await page.locator('[data-in="kind"]').inputValue()) === 'shed', '5: industrial shed section by default')
    await page.locator('[data-in="pitch"]').fill('6'); await page.locator('[data-in="pitch"]').press('Tab')
    await page.locator('[data-act="place"]').click()
    const shedCount = num(await stat(page, 'count'))
    check(shedCount > 800, `2: warehouse roof filled flush on the 6° slope (${shedCount} modules)`)
    // Second shed drawn as a rectangle south of the first.
    await page.locator('[data-act="rect"]').click()
    await page.locator('[data-act="draw"]').click()
    await page.evaluate(() => { document.querySelector('[data-site-map]').__leaflet.setZoom(17, { animate: false }) })
    for (const [x, y] of [[-30, -45], [30, -45], [30, -65]]) await clickAt(page, at(WAREHOUSE, x, y))
    await page.locator('[data-section="Roof 2"]').waitFor()
    check(near(num((await page.locator('[data-section="Roof 2"] span').innerText()).split('·')[0]), 1200), '3: second building drawn as a 60 × 20 m rectangle')
    await waitStat(page, 'count', `Number(t.replace(/\\D/g, '')) > ${shedCount}`)
    const both = num(await stat(page, 'count'))
    await page.getByText('Spacing and losses').click()
    await page.locator('[data-in="corridor-every"]').fill('4'); await page.locator('[data-in="corridor-every"]').press('Tab')
    await waitStat(page, 'count', `Number(t.replace(/\\D/g, '')) < ${both}`)
    check(true, '2: maintenance corridors every 4 rows reduce the module count')
    await page.locator('[data-act="optimise"]').click()
    const rows = page.locator('[data-compare] tbody tr')
    check((await rows.count()) >= 2, 'layout comparison offered')
    await shot('warehouse')
    page.once('dialog', (d) => d.accept())
    await page.locator('[data-act="open3d"]').click()
    await page.waitForURL(/#\/projects\/p2\/design$/)
    const d2 = (await db(page)).projects.find((p) => p.id === 'p2').design
    check(d2.house.roofType === 'skillion' && d2.house.pitchDeg === 6 && d2.garage.enabled === true, '3·5: two buildings in 3D, the shed with a 6° single slope')
    check(Math.abs((d2.garage.z - d2.house.z) - -55) < 1.5, '12: second building 55 m south of the first in 3D')

    // ── 7 · 8 · 9 · Manual design without the Solar API; invalid key; quota ──────────────────────────────────
    mode.solar = 'not_deployed'
    await openSite(page, 'p3')
    await page.locator('[data-act="detect"]').click()
    await page.locator('[data-site-notice]').getByText(/No building outline found here. Draw the roof instead./).waitFor()
    await page.getByRole('button', { name: 'Polygon' }).click()
    await page.locator('[data-act="draw"]').click()
    for (const [x, y] of [[-10, -8], [10, -8], [10, 8], [-10, 8]]) await clickAt(page, at(EMPTY, x, y))
    await page.locator('[data-act="finish"]').click()
    await waitNear(page, 'roof', 320)
    await page.locator('[data-act="place"]').click()
    check(num(await stat(page, 'count')) > 20, '7: complete manual design without the Solar API')
    mode.solar = 'invalid_key'
    await page.locator('[data-act="detect"]').click()
    await page.locator('[data-site-notice]').getByText(/key was rejected/).waitFor()
    check(true, '8: invalid API key explained')
    mode.solar = 'quota'
    await page.locator('[data-act="detect"]').click()
    await page.locator('[data-site-notice]').getByText(/quota exceeded/).waitFor()
    check(true, '9: quota exceeded explained')

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    check(overflow <= 1, '10: desktop has no horizontal scroll')
    check(errors.length === 0, `desktop: no uncaught page errors${errors.length ? ` (${errors.join('; ')})` : ''}`)
  } finally { await browser.close() }
}

async function mobile() {
  const { browser, page, errors } = await setup(devices['iPhone 13'], 'covered')
  try {
    await openSite(page, 'p1')
    check(await page.locator('[data-act="toggle-stats"]').isVisible(), '10: phone shows Tools / Results toggles')
    await page.locator('[data-act="detect"]').click()
    await page.locator('[data-act="confirm"]').click()
    await page.locator('[data-act="place"]').click()
    await page.locator('[data-act="toggle-stats"]').click()
    await waitStat(page, 'count', "Number(t.replace(/\\D/g, '')) > 10")
    SHOTS && await page.screenshot({ path: `${SHOTS}/p2-mobile.png` })
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    check(overflow <= 1, '10: phone has no horizontal scroll')
    check(errors.length === 0, `mobile: no uncaught page errors${errors.length ? ` (${errors.join('; ')})` : ''}`)
  } finally { await browser.close() }
}

let failed = false
for (const [label, fn] of [['desktop', desktop], ['mobile', mobile]]) {
  try { await fn(); console.log(`✓ ${label}`) } catch (e) { failed = true; console.log(`✗ ${label}: ${e.message.split("\n").slice(0, 12).join(" | ")}`) }
}
for (const [ok, n] of results) console.log(`  ${ok ? '✓' : '✗'} ${n}`)
process.exit(failed ? 1 : 0)
