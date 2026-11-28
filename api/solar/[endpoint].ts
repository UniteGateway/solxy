// GET /api/solar/building?lat&lng · /api/solar/layers?lat&lng&radius · /api/solar/geotiff?id — Google Solar API via the
// server key GOOGLE_SOLAR_API_KEY (Vercel environment variable, never VITE_-prefixed).
import type { IncomingMessage, ServerResponse } from 'node:http'
import { send } from '../_lib/proxies'
import { solarEnv, solarRoute } from '../_lib/solar'

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'GET') { res.statusCode = 405; res.setHeader('Allow', 'GET'); return res.end() }
  const url = new URL(req.url ?? '/', 'http://local')
  const h = req.headers
  const ip = String(h['x-forwarded-for'] ?? '').split(',')[0].trim() || req.socket?.remoteAddress
  send(res, await solarRoute({ path: url.pathname.split('/').pop() ?? '', query: url.search.slice(1), ip, origin: (h.origin as string) || undefined, host: h.host }, solarEnv()))
}
