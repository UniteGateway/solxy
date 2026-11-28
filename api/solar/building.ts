// GET /api/solar/building?lat=..&lng=.. → Google Solar API building insights (server key GOOGLE_SOLAR_API_KEY).
import type { IncomingMessage, ServerResponse } from 'node:http'
import { send } from '../_lib/proxies'
import { solarBuilding } from '../_lib/solar'

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'GET') { res.statusCode = 405; res.setHeader('Allow', 'GET'); return res.end() }
  const url = req.url ?? ''
  send(res, await solarBuilding(url.includes('?') ? url.slice(url.indexOf('?') + 1) : '', process.env.GOOGLE_SOLAR_API_KEY))
}
