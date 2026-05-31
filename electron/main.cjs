// SolXY Electron main process.
//
// Dev:   ELECTRON_DEV_URL=http://localhost:5173 electron .   (loads the Vite dev server)
// Prod:  electron .                                          (loads ../dist/ via app:// protocol)
//
// The packaged build also enters this file with no ELECTRON_DEV_URL set.
// dist/index.html ships with absolute asset paths (`/assets/…`, `/favicon.svg`)
// which file:// can't resolve, so we register an `app://` scheme that rewrites
// the URL pathname against the local dist folder before delegating to net.fetch.

const { app, BrowserWindow, protocol, net, shell, Menu } = require('electron')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const DEV_URL = process.env.ELECTRON_DEV_URL || ''
const isDev = !!DEV_URL

const DIST_DIR = path.join(__dirname, '..', 'dist')

// `app://` must be registered before `app.whenReady()` to be treated as a
// secure, standard scheme (so fetch / localStorage / service workers behave
// the way the renderer expects).
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
])

// Same mirror order + UA the Vite dev proxy uses (vite.config.ts) — the
// Vite proxy doesn't run in packaged Electron, so we mirror its behaviour
// in the main process. Browser fetch from the renderer can't set
// User-Agent (which openstreetmap.fr's whitelist demands), but
// `net.fetch` from main can.
const OVERPASS_ENDPOINTS = [
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://overpass.osm.ch/api/interpreter',
  'https://overpass-api.de/api/interpreter',
]
const OVERPASS_UA = 'SolXY/0.1 (solar-shadow simulator; +https://solxy.org)'

async function handleOverpassProxy(search) {
  if (!search || search === '?') {
    return new Response(JSON.stringify({ error: 'missing ?data=… Overpass QL' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })
  }
  let lastErr = null
  for (const base of OVERPASS_ENDPOINTS) {
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 25_000)
      const upstream = base + search
      const upstreamRes = await net.fetch(upstream, {
        signal: ctrl.signal,
        headers: {
          'User-Agent': OVERPASS_UA,
          'Accept': 'application/json,text/plain;q=0.9,*/*;q=0.1',
        },
      })
      clearTimeout(timer)
      // 406 (Apache content-negotiation kickback), 429 (rate limit), 504
      // (overloaded backend) — try the next mirror.
      if (upstreamRes.status === 406 || upstreamRes.status === 429 || upstreamRes.status === 504) {
        lastErr = `HTTP ${upstreamRes.status} from ${base}`
        continue
      }
      const body = await upstreamRes.arrayBuffer()
      return new Response(body, {
        status: upstreamRes.status,
        headers: {
          'Content-Type': upstreamRes.headers.get('content-type') ?? 'application/json',
        },
      })
    } catch (err) {
      lastErr = err?.message ?? String(err)
    }
  }
  return new Response(JSON.stringify({ error: `All Overpass mirrors failed: ${lastErr}` }), {
    status: 502,
    headers: { 'Content-Type': 'application/json' },
  })
}

function registerAppProtocol() {
  protocol.handle('app', (request) => {
    const url = new URL(request.url)

    // /api/overpass — mirror the dev server's proxy (see vite.config.ts) so
    // the renderer's existing `fetch('/api/overpass?data=…')` call works
    // unchanged in packaged Electron. Without this it hits the file
    // resolver below and returns "Forbidden" / 404.
    if (url.pathname === '/api/overpass') {
      return handleOverpassProxy(url.search)
    }

    // url.pathname is "/index.html", "/assets/foo.js", etc. Strip the leading
    // slash before joining — `path.join('/x', '/y')` keeps "/y" on POSIX.
    let rel = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
    if (!rel) rel = 'index.html'

    const resolved = path.normalize(path.join(DIST_DIR, rel))
    // Guard against path-traversal via crafted URLs. Anything that escapes
    // DIST_DIR is denied.
    if (!resolved.startsWith(DIST_DIR + path.sep) && resolved !== DIST_DIR) {
      return new Response('Forbidden', { status: 403 })
    }
    return net.fetch(pathToFileURL(resolved).toString())
  })
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    backgroundColor: '#2a8085', // matches the splash background to avoid white flash
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  win.once('ready-to-show', () => win.show())

  // Open external (http/https) links in the user's default browser instead
  // of inside the Electron window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url)
      return { action: 'deny' }
    }
    return { action: 'allow' }
  })

  if (isDev) {
    win.loadURL(DEV_URL)
    win.webContents.openDevTools({ mode: 'detach' })
  } else {
    win.loadURL('app://solxy/index.html')
  }
}

// Single-instance lock — second launch focuses the existing window instead
// of opening a new one.
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows()
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  app.whenReady().then(() => {
    if (!isDev) registerAppProtocol()
    // Strip the default menu in production; keep it in dev for DevTools shortcuts.
    if (!isDev) Menu.setApplicationMenu(null)
    createWindow()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
