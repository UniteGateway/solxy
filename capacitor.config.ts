import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.example.solxy',
  appName: 'SolXY',
  webDir: 'dist',
  plugins: {
    // Route fetch() / XHR through Capacitor's native HTTP client so the
    // address search (Nominatim) and OSM overlay (Overpass mirrors) don't
    // get blocked by WebView CORS or anti-abuse systems that drop stock-
    // browser User-Agents. Same-origin /api/* requests aren't an issue —
    // Capacitor builds skip them entirely (see osm.ts isNative branch and
    // the store's local config adapter).
    CapacitorHttp: { enabled: true }
  }
};

export default config;
