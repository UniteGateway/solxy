// Browser test for SOLBID Solar Designer Phase 1 (run against `vite preview` of the production build).
//   node tests/e2e/smoke.mjs [baseUrl] [screenshotDir]
// Covers: dashboard → new customer + project → designer opens with the project's own design → yield analysis recorded →
// dashboard shows results; the original free designer still works; attribution visible; phone layout has no sideways scroll.
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium, devices } = require('playwright')

const BASE = process.argv[2] ?? 'http://localhost:4173'
const SHOTS = process.argv[3]
const results = []
const check = (ok, name) => { results.push([ok, name]); if (!ok) throw new Error(`FAILED: ${name}`) }

async function run(label, ctxOpts) {
  const browser = await chromium.launch()
  const ctx = await browser.newContext(ctxOpts)
  await ctx.addInitScript(() => localStorage.setItem('solix.tutorialSeen', '1'))
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const shot = async (n) => SHOTS && page.screenshot({ path: `${SHOTS}/${label}-${n}.png` })
  try {
    await page.goto(BASE + '/#/')
    await page.getByRole('heading', { level: 1, name: 'Projects' }).waitFor()
    await page.getByText('No projects yet').waitFor()
    check(await page.getByRole('img', { name: 'SOLBID' }).first().isVisible(), `${label}: SOLBID logo in header`)
    await shot('dashboard-empty')

    // New project with a quick-added customer.
    await page.getByRole('link', { name: 'Create your first project' }).click()
    const f = page.locator('[data-form="project"]')
    await f.getByRole('button', { name: '+ Add a new customer' }).click()
    await page.locator('[data-form="quick-customer"]').getByLabel('Customer name').fill('Deccan Polymers')
    await page.locator('[data-form="quick-customer"]').getByRole('button', { name: 'Add customer' }).click()
    await f.getByLabel('Project name').fill('100 kW rooftop — Patancheru plant')
    await f.getByText('Industrial shed', { exact: true }).click()
    await f.getByLabel('Latitude').fill('17.5287')
    await f.getByLabel('Longitude').fill('78.2650')
    await f.getByLabel('Target capacity (kWp)').fill('100')
    await f.getByLabel('Monthly units (kWh)').fill('3000')
    await shot('project-form')
    await f.getByRole('button', { name: 'Save and lay out the site' }).click()
    await page.waitForURL(/#\/projects\/[^/]+\/site$/)
    await page.locator('[data-site-map]').waitFor()
    await page.goto(page.url().replace(/\/site$/, '/design'))

    // The original 3D designer, bound to the project.
    await page.locator('canvas').first().waitFor({ timeout: 30000 })
    await page.locator('[data-projectbar]').getByText('100 kW rooftop — Patancheru plant').waitFor()
    await page.locator('[data-projectbar]').getByText('Saved').waitFor()
    await shot('designer')
    const designUrl = page.url()

    // Run the existing yield analysis (offline model in the production build) and check it is recorded on the project.
    if (label === 'desktop') {
      // Design summary panel (reference layout): DC size is live before any calculation.
      const sum = page.locator('[data-summary]')
      await sum.waitFor()
      check(/kWp/.test(await sum.locator('[data-sum="dc"]').innerText()), 'summary shows live DC size')
      check((await sum.locator('[data-sum="annual"]').innerText()) === '—', 'no generation shown before calculating')
      await sum.getByRole('button', { name: 'Calculate generation' }).click()
      await sum.locator('[data-sum="status"]').getByText('Up to date').waitFor({ timeout: 60000 })
      check(/Wh/.test(await sum.locator('[data-sum="annual"]').innerText()), 'annual generation filled after calculating')
      check(/kWh\/kWp/.test(await sum.locator('[data-sum="specific"]').innerText()), 'specific yield filled')
      check(/%$/.test(await sum.locator('[data-sum="offset"]').innerText()), 'energy offset from the project consumption')
      await shot('designer-summary')
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('solbid.designer.v1') ?? '{}').projects?.[0]?.summary?.systemKWp > 0, null, { timeout: 60000 })
      // Settings → About keeps the MIT attribution.
      await page.getByRole('button', { name: 'Open settings' }).click()
      check(await page.locator('[data-about]').getByText(/SolXY/).isVisible(), 'attribution to SolXY (MIT) in Settings → About')
      check(await page.locator('[data-about]').getByText(/MIT licence/).isVisible(), 'MIT licence named')
      await page.keyboard.press('Escape')
    }

    // Back to the dashboard: the project is listed with its design.
    await page.goto(BASE + '/#/')
    const row = page.locator('[data-project="100 kW rooftop — Patancheru plant"]')
    await row.waitFor()
    if (label === 'desktop') await row.getByText(/Designed [\d.,]+ kWp/).waitFor()
    else await row.getByText(/Design started|Designed/).waitFor()
    check(await page.locator('[data-kpi="active"]').innerText() === '1', `${label}: one active project`)
    await shot('dashboard')

    // Data survives a reload and the design re-opens with the same location.
    await page.reload()
    await row.waitFor()
    await page.goto(designUrl)
    await page.locator('canvas').first().waitFor({ timeout: 30000 })
    const lat = await page.evaluate(() => JSON.parse(localStorage.getItem('solbid.designer.v1') ?? '{}').projects?.[0]?.design?.latitude)
    check(Math.abs(lat - 17.5287) < 1e-6, `${label}: project design keeps its own coordinates`)

    // Customers page lists the customer.
    await page.goto(BASE + '/#/customers')
    await page.locator('[data-customer="Deccan Polymers"]').getByText('1 project').waitFor()

    // The original free designer still works without a project.
    await page.goto(BASE + '/#/designer')
    await page.locator('canvas').first().waitFor({ timeout: 30000 })
    await page.locator('[data-projectbar]').getByText(/Free design/).waitFor()

    // No sideways scrolling on the dashboard.
    await page.goto(BASE + '/#/')
    await row.waitFor()
    const overflow = await page.evaluate(() => { const el = document.querySelector('.sb-page'); return el ? el.scrollWidth - el.clientWidth : 0 })
    check(overflow <= 1, `${label}: dashboard has no horizontal scroll`)
    check(errors.length === 0, `${label}: no uncaught page errors${errors.length ? ` (${errors.join('; ')})` : ''}`)
  } finally { await browser.close() }
}

let failed = false
for (const [label, opts] of [['desktop', { viewport: { width: 1440, height: 900 } }], ['mobile', devices['iPhone 13']]]) {
  try { await run(label, opts); console.log(`✓ ${label}`) } catch (e) { failed = true; console.log(`✗ ${label}: ${e.message}`) }
}
for (const [ok, n] of results) console.log(`  ${ok ? '✓' : '✗'} ${n}`)
process.exit(failed ? 1 : 0)
