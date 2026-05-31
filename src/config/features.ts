// Feature flags — single source of truth for what's shipped in each build.
//
// Each flag resolves at build time:
//   1. If the matching `VITE_ENABLE_<NAME>` env var is the string `'true'`
//      or `'false'`, that wins (so `.env.<mode>` or a one-off
//      `VITE_ENABLE_FOO=true npm run build` can override anything).
//   2. Otherwise the fallback applies — usually `import.meta.env.DEV` for
//      dev-only conveniences, `true` for user-facing features that should
//      ship by default.
//
// IMPORTANT: each property is written as an inline ternary chain so Vite's
// env-var substitution + esbuild/terser dead-code elimination can fold the
// whole expression to a literal `true` / `false`. Vue templates that gate on
// `FEATURES.x` then have their createVNode branches actually dropped by
// terser — strings, imports, the lot. If you wrap this in a helper function
// the function call survives the bundle and the gated code ships anyway.

export interface FeatureFlags {
  /**
   * APK download row in Settings → App. Only useful when paired with a
   * running dev server that serves `/api/apk`. Auto-off for production
   * web builds and the Capacitor APK itself.
   */
  apkDownload: boolean

  /**
   * First-run coachmark tour + the "Show tutorial" replay button in
   * Settings. Defaults on for user-facing builds; set
   * `VITE_ENABLE_TUTORIAL=false` to ship without it.
   */
  tutorial: boolean

  /**
   * "Buy me a coffee" PayPal donate card at the end of the Analysis tab.
   * Defaults on. Toggle off for sponsored / corporate distributions.
   */
  donate: boolean

  /**
   * PVGIS-backed power yield source ("Auto" option in the Data source
   * selector). The PVGIS API doesn't send CORS headers, so it only works
   * when paired with the Vite dev server's `/api/pvgis` proxy or a
   * hosted equivalent. Auto-off for production / Capacitor builds so
   * the first Play Store submission can declare "no data shared with
   * third parties" — the offline clear-sky model still works.
   */
  pvgis: boolean

  /**
   * Address → coordinates lookup via Nominatim (OpenStreetMap) in the
   * Location step. User-driven, one request per click, no API key.
   * Sends the typed address to nominatim.openstreetmap.org. Defaults on
   * for user-facing builds; toggle off if the Data Safety declaration
   * needs to claim "no data shared with third parties".
   */
  geocode: boolean

  /**
   * "Use my location" button in the Location step. Platform-aware:
   *   • Capacitor → coarse GPS via @capacitor/geolocation
   *     (requires ACCESS_COARSE_LOCATION permission at runtime)
   *   • Electron  → IP-based lookup via ipapi.co (no permission prompt)
   *   • Web       → navigator.geolocation, IP fallback on denial
   * Defaults on. Disabling it hides the button and means the app makes
   * no location-related calls — useful for a zero-permission variant.
   */
  gps: boolean
}

export const FEATURES: Readonly<FeatureFlags> = {
  apkDownload:
    import.meta.env.VITE_ENABLE_APK_DOWNLOAD === 'true'  ? true  :
    import.meta.env.VITE_ENABLE_APK_DOWNLOAD === 'false' ? false :
    import.meta.env.DEV,

  tutorial:
    import.meta.env.VITE_ENABLE_TUTORIAL === 'true'  ? true  :
    import.meta.env.VITE_ENABLE_TUTORIAL === 'false' ? false :
    true,

  donate:
    import.meta.env.VITE_ENABLE_DONATE === 'true'  ? true  :
    import.meta.env.VITE_ENABLE_DONATE === 'false' ? false :
    true,

  pvgis:
    import.meta.env.VITE_ENABLE_PVGIS === 'true'  ? true  :
    import.meta.env.VITE_ENABLE_PVGIS === 'false' ? false :
    import.meta.env.DEV,

  geocode:
    import.meta.env.VITE_ENABLE_GEOCODE === 'true'  ? true  :
    import.meta.env.VITE_ENABLE_GEOCODE === 'false' ? false :
    true,

  gps:
    import.meta.env.VITE_ENABLE_GPS === 'true'  ? true  :
    import.meta.env.VITE_ENABLE_GPS === 'false' ? false :
    true
}
