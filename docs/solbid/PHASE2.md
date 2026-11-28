# SOLBID Solar Designer — Phase 2: rooftop detection, satellite mapping and panel layout

Branch `solbid-phase-2`, built on top of `solbid/phase-2-site`, which is built on top of `solbid/phase-1-foundation`.
Production (`master`, solxy-unite.vercel.app) is untouched.

## Repository status checked before starting

| Item | Status found |
|---|---|
| `master` | Original SolXY source (802bb2c). Not modified. |
| Phase 1 (`solbid/phase-1-foundation`, PR #1) | Open, not merged. Dashboard, customers, projects, the project-bound 3D designer, SOLBID branding, PVGIS / Overpass / health functions. |
| Phase 2a (`solbid/phase-2-site`, PR #2) | Open, not merged. First site page: one roof, OpenStreetMap / Solar API buildingInsights, placement, opening the layout in 3D. |
| Vercel preview | Not available: the Vercel Git integration is not connected to this repository. |

## What this branch adds, module by module

Status key: **Done** = working and tested. **Partial** = working, with the stated limits. **Pending** = not built; the reason is given.

| # | Module | Status | Notes |
|---|---|---|---|
| 1 | Location intelligence | **Done** | Search by address, PIN code (India) or coordinates. Google Places API (New) autocomplete when `VITE_GOOGLE_MAPS_API_KEY` is set; otherwise OpenStreetMap search when you submit (Nominatim's policy forbids search-as-you-type). Precise GPS with permission and no IP fallback. Draggable project pin, and "Set project location" saves it. Full screen. Map views: OpenStreetMap, Google map, Google satellite and Google hybrid (Map Tiles API). Biased to India, works worldwide. *We use Leaflet with the Google Map Tiles API rather than the Maps JavaScript API, so the existing Leaflet map stays. Enable the **Map Tiles API**.* |
| 2 | Automatic rooftop detection | **Done** (stubbed tests only) | `buildingInsights:findClosest` and `dataLayers:get` through `api/solar/[endpoint].ts`, with GeoTIFFs relayed by id so the key never reaches the browser. The roof outline is traced from the **building mask** (GeoTIFF.js, component tracing, simplification, UTM→WGS84). Height comes from the **DSM** (roof median minus surrounding ground). Pitch and facing come from the largest roof segment. Also shown: imagery quality and date, roof area, segments, sunshine hours, Google's panel count and capacity, and its best-configuration DC energy (labelled API-derived). **A detected building is never used until the user confirms it.** If there is no coverage, OpenStreetMap is tried next, then manual drawing. *Not yet: annual and monthly flux layers (fetched by id, not yet visualised); Google's individual panel positions are mapped but not drawn.* |
| 3 | Manual rooftop drawing | **Done** | Polygon, three-click rotated rectangle, multiple roof sections, editable corners (drag; click a mid-point to add a corner; double-click to remove one), undo/redo (also Ctrl+Z / Ctrl+Y), delete, reset, distance measurement, edge-length labels, metres/feet and m²/ft², building height, roof pitch and facing. Turf.js does the geodesic areas. *Terra Draw was not added: it would replace the Leaflet editing that already works here, and the brief allows a compatible alternative. The deprecated DrawingManager is not used.* |
| 4 | Obstructions | **Done** | 12 types (water tank, lift room, staircase, HVAC, ventilation, skylight, tree, nearby building, existing solar, walkway, maintenance access, other), each with an editable clearance and height. Gross, excluded and usable areas use Turf union, intersect and difference. **No automatic suggestions**: the Solar API offers no reliable obstruction data, so none are invented. |
| 5 | Automatic panel placement | **Done** | Portrait or landscape; custom module size and wattage; tilt; azimuth (equator-facing, flush to a slope's facing, or east–west back-to-back); inter-row spacing from the winter solstice 09:00–15:00 criterion or set by hand; maintenance corridors every N rows; setbacks; flat RCC, metal shed, sloped residential and ground mount. Modules outside the usable area or overlapping obstructions are rejected. Individual modules can be added, moved in 25 cm steps, rotated and deleted; invalid ones turn red and are not counted. "Optimise layout" compares portrait, landscape, east–west and equator-facing by modules, kWp and space used. |
| 6 | Equipment library | **Done** | `#/equipment`: manufacturer, model, Wp, size, efficiency (computed from size as a hint), technology, weight, DCR / non-DCR, datasheet attachment (under 2 MB, stored on the device), and a "verified against datasheet" tick. The samples are **generic sizes labelled illustrative**, with no manufacturer claimed. The site page warns while an illustrative module is in use. |
| 7 | 3D engine integration | **Partial** | Coordinates convert to the SolXY scene frame. Section 1 becomes the main building and section 2 the second building, both with panel rows (tilt sign checked; flat or single-slope roof at the real bearing and height). Further sections become shading-only buildings, and tanks, lift rooms, trees and nearby buildings become shading blocks at their height. The existing sun path, hourly and seasonal shading and yield tools stay as they are. *Limits:* the SolXY designer edits panels on two buildings; irregular roofs are approximated by boxes (the 3D page lists notes); east–west tables appear flat in 3D; changes made in 3D do not flow back to 2D. |
| 8 | Solar potential dashboard | **Done** | Total, excluded and usable area; modules; module Wp; DC kWp; annual and monthly generation; specific yield; solar exposure. Every figure carries a source tag (drawn / computed / API-derived / simulated / illustrative). Generation uses PVGIS when enabled; otherwise a clear-sky model shown as an **upper limit**. Shading impact reads "not validated in 2D", pointing to the 3D shading analysis. |
| 9 | Commercial rooftops | **Done** | Unlimited roof sections per project (several sheds or buildings), a ground-mount section type, corridors, and a full manual workflow without the Solar API. The canvas map renderer copes with thousands of modules (tested with 1,300+). |
| 10 | Project data | **Partial** | Stored per project: sections (geometry, measurements, source, confirmation), obstructions, module spec, removed and custom modules, settings, results with sources, and the Google reference. Also: autosave, "Save project", "Save as new version" (numbered, with a note), restore a version, duplicate a project, reopen. *Storage is still the browser on this device; Supabase needs the project credentials (see blockers). No database migration is needed until then.* Raw Google responses and rasters are not stored: only the user-confirmed outline and a small reference summary. |
| 11 | API security | **Partial** | The Solar key lives on the server only (`GOOGLE_SOLAR_API_KEY`), and Google errors are scrubbed of the key. Requests are validated (coordinates, GeoTIFF id pattern). There is an origin allow-list (`ALLOWED_ORIGINS`), a per-IP rate limit, a per-instance daily budget, and caching (6 h in memory, plus 24 h CDN on `s-maxage`). A JSON usage log line is written per upstream call (`evt: "solar_api"` in Vercel logs) for cost monitoring. *Pending: user authentication (comes with Supabase). The limits are per server instance, not global (a global quota needs a shared store such as Vercel KV, or Google Cloud quotas; see the setup below).* |
| 12 | User interface | **Done** | Left: tools, sections and the selection editor. Centre: the map. Right: solar potential. Bottom: the workflow (Detect Roof, Draw Roof, Add Obstruction, Auto Place Panels, Optimise Layout, Open 3D View, Run Analysis, Save Project). Tablet and phone layouts use slide-over Tools and Results panels. SOLBID white, navy and orange throughout. |
| 13 | Export | **Done** | JSON design data with sources and the disclaimer. Printable **feasibility report** (`#/projects/:id/report`, "Save as PDF / print") containing the layout plan, roof measurements, capacity summary, monthly generation, assumptions and attributions. The plan is drawn from geometry with **no Google imagery** in the export. Every report is marked preliminary, subject to site survey, structural verification and detailed electrical engineering. |
| 14 | Testing | **Done** (stubbed services) | See the test results below. |

## Test results (this branch)

- `npm test`: 48 unit tests pass, and `tsc` passes on the `api/` functions. The tests cover geometry, multi-section layout and Turf areas, east–west, corridors, custom panels, layout options, migration of first-version layouts, monthly yield, UTM, mask tracing from synthetic GeoTIFFs (UTM and EPSG:4326) with DSM height, Places / PIN / coordinate search, Solar route error classification (invalid key, quota, no coverage), the key never appearing in responses, caching, rate limiting, origin checks, GeoTIFF relay validation, 2D→3D placement, versions, duplication and the module library.
- `npm run build` (vue-tsc + Vite production build) passes.
- `tests/e2e/site.mjs` (Playwright, production preview, desktop 1440×900 and iPhone 13) passes all 49 checks, covering all 12 scenarios from the brief: residential Hyderabad with Google coverage (stubbed); Telangana warehouse outside coverage; multiple buildings; flat RCC; sloped shed; no coverage; manual design; invalid key; quota exceeded; mobile and desktop; save, reopen and new version; 2D/3D synchronisation. It also covers JSON export, the report and the equipment library.
- `tests/e2e/smoke.mjs` (Phase 1 flows) still passes.
- **Not tested here:** live Google APIs (no keys in this environment, and no paid calls made) and the real Vercel deployment. Fixtures follow Google's documented response shapes. Test locations are coordinates only, not surveyed properties.

## Google Cloud setup (owner action; billing is a paid commitment)

1. Create (or choose) a Google Cloud project and **enable billing**. Check current prices on Google's pricing pages
   (Solar API, Map Tiles API, Places API (New)) before enabling. This branch adds no spending of its own.
2. Enable the APIs: **Solar API**, **Map Tiles API**, **Places API (New)**. The Maps JavaScript API and the Geocoding
   API are not used by this code.
3. Create a **browser key**. Application restriction: *Websites*. Add your production domain and Vercel preview
   domains (e.g. `https://your-domain/*`, `https://*-yourteam.vercel.app/*`). API restriction: Map Tiles API and
   Places API (New) only.
4. Create a separate **server key**. API restriction: Solar API only. Vercel functions have no fixed IPs, so rely on
   the API restriction plus the function's own protections.
5. In Google Cloud → *IAM & Admin → Quotas*, set daily request quotas for the Solar API (buildingInsights and
   dataLayers) to cap spend. Add a **budget alert** under *Billing → Budgets & alerts*.
6. Vercel → Project → Settings → Environment Variables (Preview and Production as you choose):
   - `VITE_GOOGLE_MAPS_API_KEY` = browser key (it is built into the site; the restrictions above protect it)
   - `GOOGLE_SOLAR_API_KEY` = server key (never with a `VITE_` prefix)
   - optional: `ALLOWED_ORIGINS`, `SOLAR_RATE_LIMIT_PER_10MIN`, `SOLAR_DAILY_LIMIT`, `VITE_ENABLE_PVGIS=true`
7. Redeploy (environment variables apply to new builds).

Do not paste keys into chat or commit them. `.env.example` lists every variable without values.

## Deployment guide

1. Review and merge in order: PR #1 → PR #2 → this PR (each is based on the previous branch). Or retarget this PR to
   `master` after the earlier two are merged.
2. Connect the Vercel Git integration to `UniteGateway/solxy`, keeping `master` as the production branch. Every PR
   then gets a preview URL. Check the site page on the preview with real keys before merging to `master`.
3. The build command and output are unchanged (`npm run build`, `dist/`). The functions are under `api/` (see
   `vercel.json`).

## Licensing and terms: items for the owner to review

- OpenStreetMap data is © OpenStreetMap contributors (ODbL); attribution is shown on the map and in exports.
- Google Maps Platform terms restrict how Google content is stored and shown alongside non-Google maps (for example,
  showing Places results or Solar-derived data on an OpenStreetMap base layer, and caching limits). This build keeps
  Google data to the user-confirmed outline plus a small reference summary, exports no imagery, and caches responses
  for at most 24 h. **Have these terms reviewed before launch.** Consider showing only Google base maps whenever
  Google-derived data is on screen.
- The Map Tiles API needs on-screen attribution taken from its `viewport` endpoint; a static "Imagery © Google" is
  shown now. Dynamic attribution is pending.
- No GPL/AGPL code was added. New dependencies: `geotiff` (MIT) and `@turf/*` (MIT), pinned to exact versions.

## Blockers needing the owner

- Google Cloud project with billing, and the two keys in Vercel (above).
- Vercel Git integration for preview deployments.
- Supabase project (URL, anon key, service-role key) for accounts, shared storage and authenticated API access.
- Legal review of the Google Maps Platform terms for this use.
