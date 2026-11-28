import { describe, expect, it, vi } from 'vitest'
import { overpassProxy, pvgisProxy } from '../api/_lib/proxies'

const res = (status: number, body = '{}', ct = 'application/json') => new Response(body, { status, headers: { 'content-type': ct } })

describe('PVGIS proxy', () => {
  it('forwards known endpoints with the query and caches successful answers', async () => {
    const f = vi.fn(async () => res(200, '{"outputs":{}}'))
    const r = await pvgisProxy('/PVcalc?lat=17.4&lon=78.5&peakpower=1', f as unknown as typeof fetch)
    expect(f).toHaveBeenCalledWith('https://re.jrc.ec.europa.eu/api/v5_3/PVcalc?lat=17.4&lon=78.5&peakpower=1')
    expect(r.status).toBe(200); expect(r.headers['Cache-Control']).toMatch(/s-maxage/)
  })
  it('refuses unknown endpoints (not an open proxy) and reports upstream failures', async () => {
    const f = vi.fn()
    expect((await pvgisProxy('/../../etc/passwd', f as unknown as typeof fetch)).status).toBe(404)
    expect(f).not.toHaveBeenCalled()
    const r = await pvgisProxy('/PVcalc?lat=1', (async () => { throw new Error('down') }) as unknown as typeof fetch)
    expect(r.status).toBe(502); expect(r.body).toMatch(/down/)
  })
})

describe('Overpass proxy', () => {
  it('moves to the next mirror on 429 and returns the first good answer', async () => {
    const f = vi.fn().mockResolvedValueOnce(res(429)).mockResolvedValueOnce(res(200, '{"elements":[]}'))
    const r = await overpassProxy('data=%5Bout%3Ajson%5D%3B', f as unknown as typeof fetch)
    expect(f).toHaveBeenCalledTimes(2); expect(String(f.mock.calls[1][0])).toMatch(/osm\.ch/)
    expect(r).toMatchObject({ status: 200, body: '{"elements":[]}' })
  })
  it('validates the query and reports when every mirror fails', async () => {
    const f = vi.fn(async () => res(504))
    expect((await overpassProxy('', f as unknown as typeof fetch)).status).toBe(400)
    expect((await overpassProxy(`data=${'x'.repeat(20000)}`, f as unknown as typeof fetch)).status).toBe(413)
    const r = await overpassProxy('data=q', f as unknown as typeof fetch)
    expect(r.status).toBe(502); expect(f).toHaveBeenCalledTimes(3)
  })
})
