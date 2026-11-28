// GET /api/overpass?data=<Overpass QL> → OpenStreetMap Overpass mirrors (roads and building footprints overlay).
import type { IncomingMessage, ServerResponse } from 'node:http'
import { overpassProxy, send } from './_lib/proxies'

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'GET') { res.statusCode = 405; res.setHeader('Allow', 'GET'); return res.end() }
  const url = req.url ?? ''
  send(res, await overpassProxy(url.includes('?') ? url.slice(url.indexOf('?') + 1) : ''))
}
