# SOLBID Solar Designer

Solar design for the **SOLBID** solar bidding platform: customers and projects, a 3D site model with real sun paths,
annual shading and yield, and (in later phases) maps, rooftop detection, engineering layouts, BOQ, costing, finance and
PDF proposals. See [`docs/solbid/TECHNICAL_AUDIT.md`](docs/solbid/TECHNICAL_AUDIT.md) and
[`docs/solbid/IMPLEMENTATION_PLAN.md`](docs/solbid/IMPLEMENTATION_PLAN.md).

**Credits.** The 3D design engine is [SolXY](https://github.com/whoobee/SolXY) by Mihai Hubalau, released under the
MIT licence — see [LICENSE](LICENSE), which is kept unchanged. The original SolXY documentation follows below.

### SOLBID additions (phase 1)

- Dashboard, customers and projects (`#/`, `#/customers`, `#/projects/:id`), each project with its own saved 3D design
  (`#/projects/:id/design`); the original free designer is at `#/designer`.
- Site workspace (`#/projects/:id/site`, phase 2): search by address / PIN / coordinates or GPS; detect the roof
  (Google Solar API building mask + surface model, or OpenStreetMap) and confirm it; draw and edit several roof sections;
  mark obstructions; auto-place, compare and hand-edit modules; run the generation analysis; save versions; export JSON
  or a printable feasibility report; open the layout in 3D. Module library at `#/equipment`. Setup, status and tests:
  [docs/solbid/PHASE2.md](docs/solbid/PHASE2.md). Optional keys: see `.env.example`.
- Data is stored in the browser on this device for now; a Supabase backend plugs in behind `src/solbid/repository.ts`.
- Vercel functions in `api/`: `/api/pvgis/*` and `/api/overpass` (the same proxies the dev server provides) and
  `/api/health`, `/api/solar/{building,layers,geotiff}`. To use PVGIS irradiance on Vercel, set `VITE_ENABLE_PVGIS=true` in the project's environment variables.

```bash
npm test                         # unit tests (Vitest) + type check of the api/ functions
npm run build && npx vite preview --port 4173 &
NODE_PATH=$(npm root -g) node tests/e2e/smoke.mjs http://localhost:4173   # browser test (Playwright, desktop + phone)
NODE_PATH=$(npm root -g) node tests/e2e/site.mjs http://localhost:4173    # site workspace browser test (stubbed map data)
```

---

# SolXY

A 3D shadow simulator for evaluating where to put solar panels on a roof,
given the surrounding buildings and the sun's path through the year.

*Sol* as in solar, *XY* as in cartesian coordinates. Runs in the browser
as a Vite + Vue 3 + Three.js app, ships as an Android APK via Capacitor,
and as a desktop installer (Windows / Linux / macOS) via Electron — same
code, three delivery channels.

License: **MIT** (see [LICENSE](LICENSE)).

---

## What it does

- Models a primary **house**, a **garage**, and an arbitrary number of
  **neighbour buildings** (each with optional garage), all editable inline:
  width, depth, eaves height, position, rotation, overhang, and a per-roof
  pitch / ridge axis.
- **7 roof types** with their own geometry and panel-placeable slopes:
  *Flat*, *Gable*, *Saltbox*, *Butterfly*, *Skillion*, *Hip*, *Gambrel*.
- Drops a configurable **solar panel array on every slope** of every
  building. Each slope has its own enable, layout, position offsets,
  three rotations (yaw / tilt / roll), and sun-tracking toggle.
- Real **sun position** for the given latitude / longitude / day / hour
  via SunCalc, with a north-offset slider so the model aligns with the
  real property. Solstice + equinox arc overlays available.
- **Yearly shading heatmap**: on demand, raycasts ~12 days × every 30 min
  against ~0.4 m cells of each enabled slope; colours green → red by
  total annual sun received. Neighbour buildings included as obstacles.
- **Annual energy yield**: per-slope kWh estimate combining clear-sky or
  PVGIS-derived irradiance with per-slope shading factors, panel rating
  (Wp), and system derate (%).
- **OSM reference overlay**: roads + building footprints from
  OpenStreetMap, projected onto the curved ground and aligned by
  northOffset so you can match the scene to reality. Inset Leaflet map
  in the sidebar with a drag-to-rotate compass indicator.
- **Tiny-planet landscape**: trees, flowers, grass, lakes, rivers and
  forests that respect a keep-out around every user building and around
  the OSM overlay.
- **Graphics modes**: cel shading with inverted-hull outlines, or
  realistic PBR with ACES filmic tone-mapping.
- **Save / load** scene as JSON; legacy-shape migrations bundled.
- **First-run coachmark tour** + replay from Settings.
- Light + dark themes, mobile bottom-sheet UI, desktop sidebar.

---

## Stack

- **Vue 3** (Composition API, `<script setup>`) + TypeScript + Vite
- **Pinia** for state
- **Three.js** r0.171 (PBR + cel via `MeshToonMaterial` + `OutlineEffect`)
- **SunCalc** for solar position
- **Leaflet** for the sidebar location-inset map
- **Capacitor 8** for the Android wrapper
- **Electron 33** + **electron-builder** for the desktop installers

---

## Prerequisites

- **Node.js 18+** and **npm**
- For the Android build: **JDK 21** and the **Android SDK** (cmdline-tools
  + platform-tools + `platforms;android-35` + `build-tools;35.0.0`).
- For Electron desktop builds: the host OS toolchain (no extra setup on
  Linux; Wine for cross-building Windows from Linux; macOS host for DMG).

---

## Quick start (web)

```bash
git clone https://github.com/whoobee/SolXY.git
cd SolXY
npm install
npm run dev        # → http://localhost:5173
```

That's it. The dev server has a few helper endpoints used by some
features:

| Endpoint | Purpose |
|---|---|
| `GET /api/config` / `POST /api/config` | Scene JSON persisted to `solix.config.json` (dev only — production / Capacitor / Electron uses `localStorage`). |
| `GET /api/pvgis/<path>` | Server-side proxy to PVGIS irradiance API (PVGIS doesn't send CORS). |
| `GET /api/overpass?data=…` | Server-side proxy to the public Overpass mirrors for the OSM road / building overlay. Picks `openstreetmap.fr` → `osm.ch` → `overpass-api.de`. |

For the production web bundle:

```bash
npm run build      # → dist/ (vue-tsc + vite build)
npm run preview    # serve dist/ locally
```

---

## Android APK

The app wraps via Capacitor into a standard Android project under
`android/`. There's no Play Store integration in this repo — you build
an **unsigned debug APK** that you can sideload on a phone with USB
debugging enabled.

### One-time setup

User-space (no `sudo`):

```bash
# JDK 21 (Capacitor 8 requires Java 21)
mkdir -p ~/.jdks && cd ~/.jdks
curl -fL --retry 5 -O \
  https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.5%2B11/OpenJDK21U-jdk_x64_linux_hotspot_21.0.5_11.tar.gz
tar xzf OpenJDK21U-jdk_x64_linux_hotspot_21.0.5_11.tar.gz
rm OpenJDK21U-*.tar.gz

# Android cmdline-tools + SDK packages (~1.5 GB total)
mkdir -p ~/Android/Sdk/cmdline-tools && cd ~/Android/Sdk/cmdline-tools
curl -fL --retry 5 -O https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
unzip -q commandlinetools-linux-11076708_latest.zip
rm commandlinetools-linux-11076708_latest.zip
mv cmdline-tools latest

# Env (append to ~/.bashrc, then `source ~/.bashrc`)
export JAVA_HOME="$HOME/.jdks/jdk-21.0.5+11"
export ANDROID_SDK_ROOT="$HOME/Android/Sdk"
export ANDROID_HOME="$ANDROID_SDK_ROOT"
export PATH="$JAVA_HOME/bin:$ANDROID_SDK_ROOT/cmdline-tools/latest/bin:$ANDROID_SDK_ROOT/platform-tools:$PATH"

# Accept licenses + install SDK packages
yes | sdkmanager --licenses
sdkmanager "platform-tools" "platforms;android-35" "build-tools;35.0.0"
```

Then, once per machine, create `android/local.properties` (gitignored):

```
sdk.dir=/home/<you>/Android/Sdk
```

### Build the debug APK

```bash
npm run cap:sync                  # web build + push into the android project
cd android && ./gradlew assembleDebug
# → android/app/build/outputs/apk/debug/app-debug.apk  (~5 MB)
```

### Install on a device

```bash
adb devices                       # phone needs USB debugging on
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

### Edit / rebuild loop

```bash
npm run cap:sync                  # picks up Vue/TS changes
( cd android && ./gradlew assembleDebug )
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

### Open the project in Android Studio (optional)

```bash
npm run android                   # build + sync + open Android Studio
```

### Signed APK / Play Store builds

Not included in this repo. The Gradle config (`android/app/build.gradle`)
guards on a `key.properties` file at `android/key.properties` — if you
want to ship a signed APK or AAB:

1. Generate a keystore:
   ```bash
   $JAVA_HOME/bin/keytool -genkey -v \
     -keystore android/app/your-upload.keystore \
     -alias your-upload-alias \
     -keyalg RSA -keysize 2048 -validity 10000 -storetype PKCS12
   ```
2. Create `android/key.properties` (gitignored) with:
   ```
   storeFile=app/your-upload.keystore
   storePassword=…
   keyAlias=your-upload-alias
   keyPassword=…
   ```
3. Change `applicationId` / `namespace` in `android/app/build.gradle`
   and `appId` in `capacitor.config.ts` to one you own
   (defaults to `com.example.solxy`).
4. Run `( cd android && ./gradlew assembleRelease )` for a signed APK,
   or `bundleRelease` for an AAB.

---

## Desktop (Electron)

The same Vite bundle is wrapped by Electron. `electron/main.cjs` loads
`dist/` via a custom `app://` protocol and also intercepts
`/api/overpass` to relay OSM queries through `net.fetch` (which can
set the User-Agent that browser-side `fetch` can't — required by some
Overpass mirrors).

### Run from source (no installer)

```bash
# Dev: live-reload via the running Vite dev server
npm run dev                       # in one terminal
npm run electron:dev              # in another

# Or: built bundle, no Vite dev server
npm run electron:preview
```

### Build installers

```bash
npm run electron:build:linux      # → AppImage + .deb
npm run electron:build:win        # → NSIS .exe installer (Windows / Wine)
npm run electron:build:mac        # → DMG x64 + arm64 (macOS only)
npm run electron:build            # current host's default target
```

All outputs land in `electron/release/`.

**Windows from Linux**: `electron-builder --win` invokes `rcedit` to
stamp the EXE icon + version metadata, which needs Wine. Either install
Wine on the host or run the build inside the
[`electronuserland/builder:wine`](https://hub.docker.com/r/electronuserland/builder/)
Docker image:

```bash
docker run --rm \
  -v "$PWD":/project \
  -w /project \
  electronuserland/builder:wine \
  bash -c "npm install --no-audit --no-fund && npm run electron:build:win"
```

**Code signing** is not wired up. Artifacts are unsigned, so:
- **Windows**: SmartScreen warns on first launch.
- **macOS**: Gatekeeper blocks until right-click → Open.
- **Linux**: AppImage just runs; `.deb` requires `dpkg -i`.

To sign, set `CSC_LINK` / `CSC_KEY_PASSWORD` env vars before running
the build (and notarization vars for macOS).

---

## Feature flags

Most build-time toggles live in `src/config/features.ts`. Each flag is
an inline ternary on `import.meta.env.VITE_ENABLE_<NAME>` so Vite folds
it to a literal at build time and gated UI gets dropped by terser.

| Flag | Env var | Default | What it gates |
|---|---|---|---|
| `apkDownload` | `VITE_ENABLE_APK_DOWNLOAD` | dev only | "Download debug APK" row in Settings (only useful with the dev server's `/api/apk`) |
| `tutorial` | `VITE_ENABLE_TUTORIAL` | on | First-run coachmark tour + Settings replay button |
| `donate` | `VITE_ENABLE_DONATE` | on | PayPal donate card at the end of the Analysis tab |
| `pvgis` | `VITE_ENABLE_PVGIS` | dev only | "Auto (PVGIS)" data source in the power-yield computation. Requires the dev server's `/api/pvgis` proxy. When off, the clear-sky model is used. |
| `geocode` | `VITE_ENABLE_GEOCODE` | on | Address → coordinates search via Nominatim |
| `gps` | `VITE_ENABLE_GPS` | on | "Use my location" button (platform-appropriate strategy) |

Override at build time:

```bash
VITE_ENABLE_PVGIS=true npm run build
VITE_ENABLE_DONATE=false npm run build
```

---

## Repository layout

```
SolXY/
├── README.md, LICENSE, .gitignore
├── package.json, tsconfig.json
├── vite.config.ts                 ← + /api/config, /api/apk, /api/pvgis, /api/overpass dev plugins
├── capacitor.config.ts            ← Android wrapper config (CapacitorHttp enabled)
├── index.html                     ← inline splash overlay markup
├── public/                        ← favicons, PWA icons, splash images
├── scripts/
│   └── icons/                     ← icon-{full,fg}.svg + generate.mjs (sharp-based)
├── android/                       ← Capacitor-generated Android project
│   └── app/
│       ├── build.gradle           ← release signing guarded on key.properties
│       └── src/main/
│           ├── AndroidManifest.xml
│           ├── java/com/example/solxy/MainActivity.java
│           └── res/               ← launcher icons, strings, themes
├── electron/                      ← desktop wrapper
│   ├── main.cjs                   ← app:// protocol handler + /api/overpass proxy
│   ├── preload.cjs                ← (currently empty)
│   └── electron-builder.yml
└── src/
    ├── main.ts, App.vue, style.css
    ├── components/                ← ControlPanel, MobileSheet, Viewer, BuildingFields, …
    │   └── sections/              ← LocationFields, MapInset, NeighborsList, AnalysisFields, …
    ├── stores/scene.ts            ← Pinia store + ConfigAdapter + save/load
    ├── services/location.ts       ← Nominatim geocode + GPS/IP fallbacks
    ├── config/features.ts
    └── three/                     ← scene, building, roofs, panels, sun, sunpath, shading, power, osm, landscape, materials, toon, tracking
```

---

## Attribution

This project uses data from **OpenStreetMap**:

- **Map tiles** in the location inset are © OpenStreetMap contributors,
  licensed under the [Open Database License](https://opendatacommons.org/licenses/odbl/).
- **Road and building geometry** for the 3D overlay comes from the same
  source via the Overpass API.
- **Address search** uses [Nominatim](https://nominatim.openstreetmap.org/).

Power yield estimates can optionally use **PVGIS** data from the
European Commission's Joint Research Centre.

Solar position math is provided by [SunCalc](https://github.com/mourner/suncalc)
(BSD-2-Clause).

---

## Conventions worth knowing if you hack on this

- **No inline styles** — everything visual lives in `src/style.css`, using
  the CSS custom properties so the dark theme override under
  `:root[data-theme="dark"]` follows along.
- **Sidebar collapse + section state** are window-level UI preferences
  stored in `localStorage` (`solix.*` keys). Scene/sim data goes through
  the persistence adapter.
- **`roofs.ts` is the single source of truth for slope geometry** —
  every consumer (panel placement, building slab geometry, shading,
  sun tracking) calls `roofSlopes(b)` and uses the returned
  `RoofSlope[]`. Adding a new roof type is one new function, nothing
  scattered.
- **Panel rotations compose as intrinsic YXZ** (yaw first, then
  tilt/roll on the yawed panel) — chosen over ZYX because the
  default `rotY=90°` for pitched roofs would gimbal-lock under ZYX.
- **Three.js groups are rebuilt on prop change**, never tweened in
  place, because pitched-roof geometry can't be uniformly scaled.
  Each group has a small `*Key()` string; if it differs from
  `last*Key`, the group is disposed and re-created.
- **Materials are a `{toon, standard}` registry.** `materials.ts`
  registers both up front; meshes tag themselves with
  `userData.matKey = '<key>'`. `setShadingMode(scene, mode)`
  traverses once and swaps each tagged mesh.
- **Sun direction convention** — `+Y` up, `+Z` north, `+X` west.
  `northOffset` is the real compass bearing that the scene's `+Z`
  axis represents.
