import { defineConfig, type PluginOption } from 'vite'
import vue from '@vitejs/plugin-vue'
import { promises as fs, createReadStream } from 'node:fs'
import { resolve } from 'node:path'
import { solarEnv, solarRoute } from './api/_lib/solar'

const CONFIG_PATH = resolve(__dirname, 'solix.config.json')
const APK_PATH = resolve(__dirname, 'android/app/build/outputs/apk/debug/app-debug.apk')

function configApi(): PluginOption {
  return {
    name: 'solix-config-api',
    configureServer(server) {
      server.middlewares.use('/api/config', (req, res, next) => {
        if (req.method === 'GET') {
          fs.readFile(CONFIG_PATH, 'utf8').then(
            (raw) => {
              res.setHeader('Content-Type', 'application/json')
              res.end(raw)
            },
            (err) => {
              if (err.code === 'ENOENT') {
                res.setHeader('Content-Type', 'application/json')
                res.end('{}')
              } else {
                res.statusCode = 500
                res.end(JSON.stringify({ error: err.message }))
              }
            }
          )
          return
        }

        if (req.method === 'POST' || req.method === 'PUT') {
          let body = ''
          req.on('data', (chunk) => { body += chunk })
          req.on('end', async () => {
            try {
              const parsed = JSON.parse(body)
              const tmp = CONFIG_PATH + '.tmp'
              await fs.writeFile(tmp, JSON.stringify(parsed, null, 2), 'utf8')
              await fs.rename(tmp, CONFIG_PATH)
              res.setHeader('Content-Type', 'application/json')
              res.end('{"ok":true}')
            } catch (err: any) {
              res.statusCode = 400
              res.end(JSON.stringify({ error: err.message }))
            }
          })
          req.on('error', (err) => {
            res.statusCode = 400
            res.end(JSON.stringify({ error: err.message }))
          })
          return
        }

        next()
      })

      // ── PVGIS proxy ───────────────────────────────────────────────
      // PVGIS doesn't send `Access-Control-Allow-Origin` headers, so
      // browser-side fetch from a different origin gets blocked. Proxy
      // the request through the dev server (server-to-server has no CORS)
      // and pass the upstream JSON straight back. Path layout mirrors
      // PVGIS so swapping host = swapping the URL prefix.
      //   /api/pvgis/PVcalc?lat=… → https://re.jrc.ec.europa.eu/api/v5_3/PVcalc?lat=…
      const PVGIS_BASE = 'https://re.jrc.ec.europa.eu/api/v5_3'
      server.middlewares.use('/api/pvgis', async (req, res) => {
        if (req.method !== 'GET') {
          res.statusCode = 405
          res.setHeader('Allow', 'GET')
          return res.end()
        }
        try {
          const upstream = PVGIS_BASE + (req.url ?? '/')
          const upstreamRes = await fetch(upstream)
          res.statusCode = upstreamRes.status
          const ct = upstreamRes.headers.get('content-type')
          if (ct) res.setHeader('Content-Type', ct)
          // PVGIS responses are small (a few KB) — buffer rather than stream
          // so we don't have to deal with body-stream type mismatches.
          const body = await upstreamRes.text()
          res.end(body)
        } catch (err: any) {
          res.statusCode = 502
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: `PVGIS proxy failed: ${err?.message ?? err}` }))
        }
      })

      // ── Overpass (OpenStreetMap) proxy ────────────────────────────
      // Some networks / privacy extensions block direct calls to
      // overpass-api.de from the browser — symptoms are an opaque
      // "Failed to fetch". Proxying server-to-server sidesteps both,
      // and lets us round-robin between mirrors when the primary is
      // overloaded (Overpass routinely returns 429 / 504 at peak).
      // Mirror order matters. Empirically from this network:
      //   • openstreetmap.fr  — fast, full global coverage. Primary.
      //   • osm.ch            — fast but only carries Swiss data; useful
      //                         as a fallback for Swiss users.
      //   • overpass-api.de   — currently 406s every interpreter request
      //                         from this IP (Apache content-negotiation),
      //                         kept last as a long-shot.
      // kumi.systems & private.coffee time out from this network entirely
      // so they're dropped.
      const OVERPASS_ENDPOINTS = [
        'https://overpass.openstreetmap.fr/api/interpreter',
        'https://overpass.osm.ch/api/interpreter',
        'https://overpass-api.de/api/interpreter'
      ]
      server.middlewares.use('/api/overpass', async (req, res) => {
        if (req.method !== 'GET') {
          res.statusCode = 405
          res.setHeader('Allow', 'GET')
          return res.end()
        }
        // The matched prefix is stripped, so `/api/overpass?data=…` arrives
        // as req.url = '/?data=…'. Strip the leading path bits (slashes
        // and the leading `?`) so we can paste it onto the upstream URL
        // ourselves — otherwise we'd build `…/interpreter??data=…`, which
        // Overpass parses as an empty parameter.
        const qs = (req.url ?? '').replace(/^[\/?]+/, '')
        if (!qs) {
          res.statusCode = 400
          res.setHeader('Content-Type', 'application/json')
          return res.end('{"error":"missing ?data=… Overpass QL"}')
        }
        let lastErr: unknown = null
        for (const base of OVERPASS_ENDPOINTS) {
          try {
            const upstream = `${base}?${qs}`
            const ctrl = new AbortController()
            const timer = setTimeout(() => ctrl.abort(), 25_000)
            const upstreamRes = await fetch(upstream, {
              signal: ctrl.signal,
              headers: {
                // Some mirrors (notably openstreetmap.fr) 403 anonymous
                // Node clients. A descriptive UA identifies the app and
                // lets the maintainers contact us if usage spikes.
                'User-Agent': 'SolXY/0.1 (solar-shadow simulator; +https://solxy.org)',
                'Accept': 'application/json,text/plain;q=0.9,*/*;q=0.1'
              }
            })
            clearTimeout(timer)
            // Mirror-side 429 / 504 / 406 means "try the next mirror"
            // (406 is Apache content-negotiation on the .de host kicking
            // requests back even when the Overpass backend would answer).
            if (upstreamRes.status === 429 || upstreamRes.status === 504 || upstreamRes.status === 406) {
              lastErr = `HTTP ${upstreamRes.status} from ${base}`
              continue
            }
            res.statusCode = upstreamRes.status
            const ct = upstreamRes.headers.get('content-type')
            if (ct) res.setHeader('Content-Type', ct)
            // Cache locally on the client too — the dev server doesn't, since
            // localStorage already covers that for the live page.
            res.setHeader('Cache-Control', 'no-store')
            const body = await upstreamRes.text()
            return res.end(body)
          } catch (err) {
            lastErr = err
            // Try next mirror.
          }
        }
        res.statusCode = 502
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({
          error: `All Overpass mirrors failed: ${
            lastErr instanceof Error ? lastErr.message : String(lastErr)
          }`
        }))
      })

      // ── Google Solar API (dev) ────────────────────────────────────
      // Same handler as the Vercel function api/solar/building.ts; the key
      // stays in the dev server's environment (GOOGLE_SOLAR_API_KEY).
      server.middlewares.use('/api/solar', async (req, res) => {
        if (req.method !== 'GET') { res.statusCode = 405; return res.end() }
        const u = new URL(req.url ?? '/', 'http://local')
        const r = await solarRoute({ path: u.pathname, query: u.search.slice(1), ip: req.socket.remoteAddress, origin: req.headers.origin, host: req.headers.host }, solarEnv())
        res.statusCode = r.status
        for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v)
        res.end(r.body)
      })

      // ── APK download ──────────────────────────────────────────────
      // GET /api/apk        → stream the debug APK as an attachment
      // GET /api/apk/info   → JSON { exists, sizeBytes?, mtime? }
      // Lives next to /api/config so the dev server can hand the user
      // their freshly-built Capacitor build without leaving the app.
      server.middlewares.use('/api/apk', (req, res) => {
        if (req.method !== 'GET') {
          res.statusCode = 405
          res.setHeader('Allow', 'GET')
          return res.end()
        }
        // Inside `use('/api/apk', …)` the matched prefix is stripped, so
        // `/api/apk`        → req.url === '/'
        // `/api/apk/info`   → req.url === '/info'
        const isInfo = (req.url ?? '').replace(/\?.*$/, '').replace(/\/$/, '') === '/info'

        fs.stat(APK_PATH).then(
          (stat) => {
            if (isInfo) {
              res.setHeader('Content-Type', 'application/json')
              return res.end(JSON.stringify({
                exists: true,
                sizeBytes: stat.size,
                mtime: stat.mtime.toISOString()
              }))
            }
            res.setHeader('Content-Type', 'application/vnd.android.package-archive')
            res.setHeader('Content-Disposition', 'attachment; filename="solix-debug.apk"')
            res.setHeader('Content-Length', String(stat.size))
            res.setHeader('Cache-Control', 'no-store')
            createReadStream(APK_PATH).pipe(res)
          },
          (err) => {
            if (err.code === 'ENOENT') {
              if (isInfo) {
                res.setHeader('Content-Type', 'application/json')
                return res.end(JSON.stringify({ exists: false }))
              }
              res.statusCode = 404
              res.setHeader('Content-Type', 'application/json')
              return res.end(JSON.stringify({
                error: 'APK not built yet. Run `cd android && ./gradlew assembleDebug` from solar-sim/.'
              }))
            }
            res.statusCode = 500
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: err.message }))
          }
        )
      })
    }
  }
}

export default defineConfig({
  plugins: [vue(), configApi()],
  server: { port: 5173, host: true }
})
