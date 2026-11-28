// GET /api/pvgis/<endpoint>?… → PVGIS v5.3 (EU JRC). PVGIS sends no CORS headers, so the browser cannot call it directly.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { pvgisProxy, send } from '../_lib/proxies'

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'GET') { res.statusCode = 405; res.setHeader('Allow', 'GET'); return res.end() }
  send(res, await pvgisProxy((req.url ?? '').replace(/^\/api\/pvgis/, '')))
}
