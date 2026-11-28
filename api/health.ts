// GET /api/health — deployment check for SOLBID integrations.
import type { IncomingMessage, ServerResponse } from 'node:http'

export default function handler(_req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify({ ok: true, service: 'solbid-solar-designer', proxies: ['pvgis', 'overpass'] }))
}
