// Browser test for the Phase 2 site workspace (run against `vite preview` of the production build).
//   node tests/e2e/site.mjs [baseUrl] [screenshotDir]
// Network is stubbed: /api/overpass returns a fixture building (30 m × 20 m) at the project point, map tiles are blank,
// and /api/solar/building is absent (as on a deployment without GOOGLE_SOLAR_API_KEY) — so this tests the key-less path.
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium, devices } = require('playwright')

const BASE = process.argv[2] ?? 'http://localhost:4173'
const SHOTS = process.argv[3]
const results = []
const check = (ok, name) => { results.push([ok, name]); if (!ok) throw new Error(`FAILED: ${name}`) }
const O = { lat: 17.385, lng: 78.4867 }
const kx = 111_320 * Math.cos((O.lat * Math.PI) / 180), ky = 110_574
const ll = (x, y) => ({ lat: O.lat + y / ky, lon: O.lng + x / kx })
const building = { elements: [{ type: 'way', id: 4242, tags: { building: 'yes' }, geometry: [ll(-15, -10), ll(15, -10), ll(15, 10), ll(-15, 10), ll(-15, -10)] }] }
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const num = (t) => Number(t.replace(/[^\d.]/g, ''))

async function run(label, ctxOpts) {
  const browser = await chromium.launch()
  const ctx = await browser.newContext(ctxOpts)
  const now = new Date().toISOString()
  await ctx.addInitScript(([now]) => {
    localStorage.setItem('solix.tutorialSeen', '1')
    if (!localStorage.getItem('solbid.designer.v1')) localStorage.setItem('solbid.designer.v1', JSON.stringify({ seq: 1,
      customers: [{ id: 'c1', name: 'Sri Vidya School', createdAt: now, updatedAt: now }],
      projects: [{ id: 'p1', code: 'SBD-2026-0001', customerId: 'c1', name: 'School rooftop', siteType: 'rcc_roof', status: 'lead', latitude: 17.385, longitude: 78.4867, monthlyUnitsKWh: 6000, createdAt: now, updatedAt: now }] }))
  }, [now])
  await ctx.route('**/api/overpass**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(building) }))
  await ctx.route(/tile\.openstreetmap\.org/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }))
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const shot = async (n) => SHOTS && page.screenshot({ path: `${SHOTS}/site-${label}-${n}.png` })
  const stat = (k) => page.locator(`[data-site="${k}"]`).innerText()
  const site = () => page.evaluate(() => JSON.parse(localStorage.getItem('solbid.designer.v1')).projects[0].site)
  try {
    // Entry from the project page.
    await page.goto(BASE + '/#/projects/p1')
    await page.locator('[data-open-site]').click()
    await page.waitForURL(/#\/projects\/p1\/site$/)
    await page.locator('[data-site-map] .leaflet-tile-pane').waitFor({ state: 'attached' })
    if (label === 'mobile') await page.getByRole('button', { name: 'Analysis' }).click()
    check((await stat('roof')) === '—', `${label}: nothing shown before a roof exists`)

    // Detect roof → OSM fixture outline.
    await page.locator('[data-act="detect"]').click()
    await page.locator('[data-site-notice]').getByText(/OpenStreetMap/).waitFor()
    check(Math.abs(num(await stat('roof')) - 600) <= 2, `${label}: roof area 600 m² from the outline`)
    check(Math.abs(num(await stat('usable')) - 504) <= 2, `${label}: usable area after 1 m setback (28 × 18 m)`)
    check((await stat('count')) === '—', `${label}: no panels before Auto place`)

    // Auto place panels.
    await page.locator('[data-act="place"]').click()
    await page.locator('[data-site="annual"]').getByText(/kWh\/kWp/).waitFor({ timeout: 20000 })
    const count = num(await stat('count'))
    check(count > 100 && count < 200, `${label}: modules placed (${count})`)
    check(Math.abs(num(await stat('kwp')) - count * 0.55) < 0.06, `${label}: capacity = count × 550 Wp`)
    check(/^up to .*clear-sky upper limit/s.test(await stat('annual')), `${label}: offline generation labelled as a clear-sky upper limit`)
    await shot('placed')

    // Setback change updates live.
    await page.locator('[data-in="setback"]').fill('2')
    await page.waitForFunction(() => /\b416\b/.test(document.querySelector('[data-site="usable"]')?.textContent ?? ''))
    const fewer = num(await stat('count'))
    check(fewer < count, `${label}: bigger setback, fewer modules (${fewer})`)
    await page.locator('[data-in="setback"]').fill('1')
    await page.waitForFunction((c) => document.querySelector('[data-site="count"]')?.textContent?.replace(/\D/g, '') === String(c), count)

    if (label === 'desktop') {
      const box = await page.locator('[data-site-map]').boundingBox()
      const cx = box.x + box.width / 2, cy = box.y + box.height / 2
      // Obstacle drawn in the middle of the roof removes modules.
      await page.locator('[data-act="obstacle"]').click()
      for (const [dx, dy] of [[-25, -25], [25, -25], [25, 25], [-25, 25]]) await page.mouse.click(cx + dx, cy + dy)
      await page.locator('[data-act="finish"]').click()
      await page.waitForFunction((c) => Number(document.querySelector('[data-site="count"]')?.textContent?.replace(/\D/g, '')) < c, count)
      const withObs = num(await stat('count'))
      check(withObs < count, `${label}: obstacle removes modules (${count} → ${withObs})`)

      // Edit boundary: drag a corner outward → larger roof.
      const before = num(await stat('roof'))
      await page.locator('[data-act="edit2"]').click()
      const v = page.locator('.sb-vertex:not(.sb-vertex-mid)').first()
      const vb = await v.boundingBox()
      await page.mouse.move(vb.x + 7, vb.y + 7); await page.mouse.down()
      await page.mouse.move(vb.x - 40, vb.y + 7, { steps: 8 }); await page.mouse.up()
      await page.locator('[data-act="edit2"]').click()
      const after = num(await stat('roof'))
      check(after !== before, `${label}: dragging a corner changes the roof area (${before} → ${after} m²)`)
      await shot('edited')

      // Saved to the project and survives a reload.
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('solbid.designer.v1')).projects[0].site?.obstacles?.length === 1)
      const shown = num(await stat('count'))
      await page.waitForFunction((c) => JSON.parse(localStorage.getItem('solbid.designer.v1')).projects[0].site?.results?.panelCount === c, shown)
      const s = await site()
      check(s.roofSource === 'osm' && s.roof.length === 4 && s.results.panelCount === shown, `${label}: site layout saved with results`)
      check(s.results.annualKWh > 0 && s.results.yieldSource === 'clear-sky', `${label}: generation estimate saved with its source`)
      await page.reload()
      await page.waitForFunction((c) => document.querySelector('[data-site="count"]')?.textContent?.replace(/\D/g, '') === String(c), shown)
      check(true, `${label}: layout restored after reload`)

      // Manual drawing replaces the outline.
      await page.locator('[data-act="draw"]').click()
      for (const [dx, dy] of [[-60, -40], [60, -40], [60, 40], [-60, 40]]) await page.mouse.click(cx + dx, cy + dy)
      await page.locator('[data-act="finish"]').click()
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('solbid.designer.v1')).projects[0].site?.roofSource === 'drawn')
      check(num(await stat('roof')) > 0, `${label}: drawn roof has an area`)
      await page.locator('[data-act="detect"]').click()
      await page.locator('[data-site-notice]').getByText(/OpenStreetMap/).waitFor()
      await page.locator('[data-act="place"]').click()
    }

    // Open 3D design → the existing designer with a building from the roof.
    page.once('dialog', (d) => d.accept())
    await page.locator('[data-act="open3d"]').click()
    await page.waitForURL(/#\/projects\/p1\/design$/)
    await page.locator('canvas').first().waitFor({ timeout: 30000 })
    const d = await page.evaluate(() => JSON.parse(localStorage.getItem('solbid.designer.v1')).projects[0].design)
    check(d.house.roofType === 'flat' && Math.abs(d.house.width - 30) < 0.05 && Math.abs(d.house.depth - 20) < 0.05, `${label}: 3D building is the 30 × 20 m roof (flat, RCC)`)
    check(Math.abs(d.latitude - 17.385) < 1e-4 && d.housePanels.bySlope.top?.groupRows > 0 && d.garage.enabled === false, `${label}: 3D scene at the site with the placed rows`)
    await shot('3d')
    // Back on the site page: no sideways scroll.
    await page.goto(BASE + '/#/projects/p1/site')
    await page.locator('[data-site-map]').waitFor()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    check(overflow <= 1, `${label}: site page has no horizontal scroll`)
    check(errors.length === 0, `${label}: no uncaught page errors${errors.length ? ` (${errors.join('; ')})` : ''}`)
  } finally { await browser.close() }
}

let failed = false
for (const [label, opts] of [['desktop', { viewport: { width: 1440, height: 900 } }], ['mobile', devices['iPhone 13']]]) {
  try { await run(label, opts); console.log(`✓ ${label}`) } catch (e) { failed = true; console.log(`✗ ${label}: ${e.message}`) }
}
for (const [ok, n] of results) console.log(`  ${ok ? '✓' : '✗'} ${n}`)
process.exit(failed ? 1 : 0)
