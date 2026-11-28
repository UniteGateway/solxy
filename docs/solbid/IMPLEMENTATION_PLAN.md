# SOLBID Solar Designer — Phased Implementation Plan

Each phase ships on its own branch and pull request into `master`, after `npm run build`, unit tests and browser tests
pass. Nothing is merged to the production branch without approval.

| # | Module (from the brief) | Phase |
|---|---|---|
| 1 | SOLBID branding and professional UI | 1 (shell, brand, dashboard) → refined each phase |
| 2 | Customer and project management dashboard | 1 |
| 3 | Google Maps address search and satellite view | 2 |
| 4 | Automatic rooftop detection (Google Solar API) | 2 |
| 5 | Manual rooftop drawing and dimension editing | 2 |
| 6 | RCC rooftop, industrial shed, ground-mounted design | 3 |
| 7 | Automatic panel placement | 3 |
| 8 | 3D building modelling and shadow analysis | existing (kept) → extended in 3 |
| 9 | Generation simulation + monthly charts | 3 |
| 10 | Panel, inverter, battery database | 4 |
| 11 | Inverter and BESS sizing | 4 |
| 12 | Automatic BOQ | 4 |
| 13 | EPC costing and quotations | 5 |
| 14 | ROI, PPA, BOOT, leasing, captive, group-captive calculators | 5 |
| 15 | Downloadable PDF proposals | 5 |
| 16 | Mobile, tablet, desktop responsive | every phase |
| 17 | Integration APIs for the SOLBID marketplace | 6 |
| 18 | Supabase database and authentication | 2 (adapter + schema) when credentials are provided |

## Phase 1 — Foundation (this branch: `solbid/phase-1-foundation`)

- SOLBID Solar Designer branding, app header and navigation; MIT attribution to SolXY kept (LICENSE untouched,
  About section, README credits).
- Router (hash history, so Capacitor `file://` and Electron `app://` keep working): Dashboard, Customers, Project,
  Designer. The 3D designer is lazy-loaded so the dashboard loads fast.
- Customers and projects: create / edit / delete, search and filters, project status pipeline
  (lead → survey → design → proposal → won / lost), site type (RCC roof, industrial shed, ground-mounted), address and
  coordinates, tariff and target capacity.
- Each project owns its own 3D design: opening a project loads its snapshot into the existing designer; changes
  autosave back to the project; designed kWp and annual kWh are summarised on the dashboard.
- Repository interface with a local (browser storage) implementation; Supabase plugs in behind the same interface.
- Vercel serverless functions for the existing PVGIS and Overpass proxies + `vercel.json`, closing the production gap.
- Test suite: Vitest unit tests (projects store, repository, proxies) and a Playwright browser test of the
  dashboard → designer round trip, on desktop and mobile viewports.

## Phase 2 — Site capture and backend

**Status (branch `solbid/phase-2-site`): site workspace built.** `#/projects/:id/site`:
- Roof detection: OpenStreetMap building footprints via `/api/overpass` (no key), plus Google Solar API
  `buildingInsights` through `api/solar/building.ts` when `GOOGLE_SOLAR_API_KEY` is set (server-only). Where Google
  has no coverage the function returns `no_coverage` and the page says so. When OSM has no outline, the Google
  bounding box is used as a starting rectangle for the user to edit. Otherwise the user draws the roof.
- Draw roof, edit boundary (drag corners, click mid-points to add, double-click to remove), obstacles, edge setback.
- Automatic module placement (`src/solbid/site/geometry.ts`): rows along the roof's long side or a set bearing,
  portrait/landscape, tilt, row gap from the winter-solstice 09:00–15:00 shading criterion.
- Rooftop analysis: roof area, usable area, panel count, kWp, annual generation (PVGIS when enabled; otherwise a
  clear-sky **upper limit**, labelled as such).
- Satellite base map from the Google Map Tiles API when `VITE_GOOGLE_MAPS_KEY` is set; street map otherwise.
- "Open 3D design" builds the existing 3D scene from the layout (building = the roof's minimum bounding rectangle at
  its real bearing; flat roof for RCC and ground, gable for sheds; placed rows as panel arrays).

Extended on branch `solbid-phase-2` (multi-section roofs, Google mask tracing, Places, equipment library, versions,
exports): see [PHASE2.md](PHASE2.md) for the module-by-module status. Still to do: Supabase backend and authentication,
3D→2D sync, Solar flux visualisation, dynamic Map Tiles attribution.

Original plan:

- Google Maps JavaScript API address search (Places Autocomplete) + satellite basemap (browser key restricted by
  referrer, read from `VITE_GOOGLE_MAPS_KEY`).
- Google Solar API `buildingInsights` via a Vercel function (server key, never in the bundle): roof segments, pitch,
  azimuth, area → imported as editable roof planes. Fallback to manual drawing where coverage is missing (much of
  India has limited Solar API coverage — detected and reported, never guessed).
- Manual roof drawing on the satellite image: polygon tracing, edge-length editing, setbacks, obstacles (water tanks,
  staircases, vents).
- Supabase: auth (email + OTP), tables for organisations, customers, projects, designs, equipment, quotations with
  row-level security; local data migration on first sign-in.

## Phase 3 — Engineering design

- RCC roof (parapet height, setbacks, walkways, tilt-frame rows with inter-row spacing from winter-solstice shadow),
  industrial shed (sheet profile, purlin spacing, flush mount, roof load warnings), ground mount (table configuration,
  pitch, row spacing, terrain).
- Automatic panel placement filling usable area by orientation, portrait / landscape, with keep-outs.
- Monthly and hourly generation (PVGIS `seriescalc` / monthly outputs + offline model), loss breakdown, shading
  from the existing raycast engine, P50 and degradation.

## Phase 4 — Equipment and electrical

- Panel, inverter, battery catalogue (admin-managed, datasheet fields; no invented specifications — entries need a
  datasheet source).
- String sizing (Voc at record low temperature vs inverter max, MPPT windows, DC/AC ratio), inverter selection, cable
  sizing basics, BESS sizing for backup hours / peak shaving / ToD arbitrage.
- Automatic BOQ (modules, inverters, structures, DC/AC cables, earthing, LA, ACDB/DCDB, monitoring, BESS) from the
  design.

## Phase 5 — Commercial

- EPC costing from BOQ with editable rates (company rate cards, not hard-coded), margins, GST, quotation versions.
- Financial calculators: capex ROI/payback/IRR/NPV, PPA (tariff, escalation, term), BOOT, leasing, captive and group
  captive (26% equity / 51% consumption checks, labelled for legal review).
- PDF proposals (cover, site, layout, generation, BOQ, price, finance, terms) generated server-side, branded.

## Phase 6 — SOLBID marketplace integration

- REST API (`/api/v1/...`) with API-key auth for the SOLBID marketplace: push a project as a tender/listing, receive
  bids, attach quotations, status webhooks.
- Single sign-on with SOLBID accounts.

## Blockers needing the owner

- Google Maps JS key (referrer-restricted) and a Google Solar API key with billing enabled.
- Supabase project URL, anon key and service-role key (service key in Vercel env only).
- SOLBID marketplace API contract and credentials.
- Equipment datasheets / approved make list and company rate cards for costing.
- Brand assets for SOLBID (logo files) if different from the current mark.
