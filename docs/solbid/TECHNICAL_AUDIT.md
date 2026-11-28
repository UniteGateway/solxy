# SolXY → SOLBID Solar Designer — Technical Audit

Audit of `UniteGateway/solxy` at `master` 802bb2c (version 0.1.4), November 2026.

## 1. Licence

- **MIT**, © 2026 Mihai Hubalau (`LICENSE`). MIT allows modification, rebranding and commercial use **provided the
  copyright and permission notice are kept** in copies or substantial portions.
- Upgrade rule: `LICENSE` stays unchanged; the SOLBID build shows an attribution ("Based on SolXY by Mihai Hubalau,
  MIT licence") in Settings → About and in the README. New SOLBID code may carry Unite's own copyright alongside.
- Third-party data terms to respect: OpenStreetMap (ODbL attribution, already shown via Leaflet), Nominatim usage
  policy (≤1 req/s, identifying User-Agent), Overpass fair use, PVGIS (EU JRC, free with attribution), Google Maps
  Platform / Solar API terms (once added: display requirements, no caching beyond what the terms allow).

## 2. What exists today

| Area | Files | What it does |
|---|---|---|
| App shell | `src/App.vue`, `ControlPanel.vue`, `BottomPanel.vue`, `MobileSheet.vue`, `MobileToolbar.vue` | Desktop sidebar + bottom panel; mobile bottom sheet. Single page, no router. |
| State | `src/stores/scene.ts` (Pinia, 764 lines) | One scene: house, garage, neighbours, panels per slope, location, time, graphics, analysis results. `serializeConfig` / `applyConfig` / migrations / autosave adapters. |
| Persistence | `scene.ts` adapters | Dev: `/api/config` → `solix.config.json` (Vite middleware). Prod / Capacitor / Electron: `localStorage` key `solix.config`. **One scene per device** — no projects or customers. |
| 3D engine | `src/three/*` (Three.js r171) | `scene.ts` renderer/camera; `building.ts` + `roofs.ts` 7 roof types (flat, gable, saltbox, butterfly, skillion, hip, gambrel); `panels.ts` panel arrays per slope (rows/cols/groups/gaps/offsets/rotations/mount lift); `tracking.ts` sun tracking; `sun.ts`/`sunpath.ts` SunCalc; `landscape.ts` decorative scenery; `osm.ts` OSM roads + footprints overlay. |
| Shading | `src/three/shading.ts` | Annual raycast heatmap (~12 days × 30 min, ~0.4 m cells) against neighbours and own buildings → per-slope shading factor. |
| Yield | `src/three/power.ts` | Per-slope annual kWh = specific yield (PVGIS `PVcalc` or offline clear-sky model) × kWp × shading × derate. **Annual only — no monthly series exposed.** |
| Location | `src/services/location.ts`, `MapInset.vue` | Nominatim geocoding, GPS/browser/IP location, Leaflet inset with rotation compass. |
| Features | `src/config/features.ts` | Build-time flags (`VITE_ENABLE_*`): tutorial, donate, pvgis, geocode, locate, apkDownload. |
| Delivery | `android/` (Capacitor 8), `electron/` (Electron 33) | Same Vite bundle as APK and desktop installers. |
| Build | `vite.config.ts`, `tsconfig.json` | `vue-tsc -b && vite build`; single 916 kB JS chunk (262 kB gzip). |

Baseline on this branch's starting point: `npm ci` and `npm run build` succeed. **There is no automated test suite.**

## 3. Findings

1. **Production API gap (Vercel).** `/api/pvgis/*` and `/api/overpass` are implemented only as Vite dev-server
   middleware (`vite.config.ts`). The repo has no `api/` directory or `vercel.json`, so on the Vercel deployment those
   routes do not exist: PVGIS is compiled off for production (`features.pvgis` = dev only) and the OSM overlay's
   `/api/overpass` call cannot succeed outside dev / Electron. *(Inferred from the source; the live site could not be
   reached from the build environment to confirm.)*
2. **Single-scene model.** No customers, projects, versions or users. Designs live in one `localStorage` key, so
   switching sites overwrites the previous design.
3. **Residential pitched-roof focus.** Buildings are parametric boxes with 7 residential roof types. There is no
   free-form roof polygon, no RCC parapet/walkway/setback rules, no industrial shed (trapezoidal sheet / purlin) model,
   no ground-mount table layout, no row-spacing (inter-row shading) solver.
4. **Yield engine.** Good per-slope shading × PVGIS/clear-sky approach, but annual only; no monthly/hourly series, no
   temperature/soiling/mismatch loss breakdown, no inverter clipping, no degradation over life.
5. **No equipment data.** Panel rating (Wp) and derate are free numbers; no module/inverter/battery catalogue,
   string sizing (Voc/Vmp vs MPPT window), DC/AC ratio or BESS sizing.
6. **No commercial layer.** No BOQ, costing, quotation, financial models (ROI/PPA/BOOT/lease/captive/group captive)
   or PDF proposals.
7. **No auth / backend.** Fine for a free tool; SOLBID needs accounts, team sharing and a database (Supabase per the
   brief), plus integration with the SOLBID marketplace (projects ↔ listings, quotations ↔ bids).
8. **Bundle size.** Single 916 kB chunk; adding dashboard, charts and PDF will need route-level code splitting so the
   3D engine loads only in the designer.
9. **Secrets.** None in the repo today. Google Maps JS keys are browser-visible by design (restrict by HTTP referrer);
   Google **Solar API** and any server keys must be called from Vercel functions only.

## 4. Approach

- Keep the existing engine and designer **unchanged in behaviour**; wrap it in a SOLBID shell with a router.
- Add a **project layer** around `serializeConfig` / `applyConfig`: each project stores its own design snapshot.
- Add a **repository interface** (local first; Supabase adapter when credentials are configured) so the UI does not
  change when the backend is switched on.
- Add **Vercel serverless functions** for the existing proxies, then for Google Solar API, PDF generation and the
  SOLBID integration API.
- New engineering modules (roof polygons, RCC / shed / ground layouts, string sizing, BESS, BOQ, finance) are pure
  TypeScript libraries with unit tests, consumed by the UI — the same pattern the existing `src/three/*` uses.

See `IMPLEMENTATION_PLAN.md` for phases.
