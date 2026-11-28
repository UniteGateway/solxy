import { describe, expect, it } from 'vitest'
import { area, bearingOf, insetPolygon, interRowGap, minBoundingRect, placeModules, pointInPolygon, polygonsOverlap, projector, type Poly } from '../src/solbid/site/geometry'

const rect = (w: number, h: number, x = 0, y = 0): Poly => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]

describe('site geometry', () => {
  it('projects lat/lng to metres and back', () => {
    const p = projector({ lat: 17.385, lng: 78.4867 })
    const xy = p.toXY({ lat: 17.386, lng: 78.4877 })
    expect(xy.y).toBeCloseTo(110.6, 0); expect(xy.x).toBeCloseTo(106.2, 0)
    const back = p.toLatLng(xy)
    expect(back.lat).toBeCloseTo(17.386, 9); expect(back.lng).toBeCloseTo(78.4877, 9)
  })

  it('area, point-in-polygon and overlap', () => {
    const L: Poly = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 20 }, { x: 0, y: 20 }]
    expect(area(L)).toBe(300)
    expect(pointInPolygon({ x: 5, y: 15 }, L)).toBe(true)
    expect(pointInPolygon({ x: 15, y: 15 }, L)).toBe(false)
    expect(polygonsOverlap(rect(2, 2, 1, 1), rect(2, 2, 2, 2))).toBe(true)
    expect(polygonsOverlap(rect(1, 1), rect(1, 1, 5, 5))).toBe(false)
  })

  it('setback shrinks the roof by the margin and vanishes when too large', () => {
    const inset = insetPolygon(rect(40, 25), 1.5)
    expect(area(inset)).toBeCloseTo(37 * 22, 6)
    expect(insetPolygon(rect(4, 3), 2)).toEqual([])
  })

  it('finds the rotated bounding rectangle and its compass bearing', () => {
    const a = Math.PI / 6
    const r = rect(30, 12).map((p) => ({ x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) }))
    const m = minBoundingRect(r)
    expect(m.width).toBeCloseTo(30, 6); expect(m.depth).toBeCloseTo(12, 6)
    expect(bearingOf(m.angle)).toBeCloseTo(60, 6)            // long side runs 30° north of east = bearing 60°
    expect(bearingOf(0)).toBe(90); expect(bearingOf(Math.PI / 2)).toBe(0)
  })

  it('inter-row gap grows with tilt and latitude; flush mount needs none', () => {
    expect(interRowGap(17.4, 0, 2.28)).toBe(0)
    const hyd = interRowGap(17.4, 15, 2.28), delhi = interRowGap(28.6, 15, 2.28)
    expect(hyd).toBeGreaterThan(0.5); expect(hyd).toBeLessThan(1.5)
    expect(delhi).toBeGreaterThan(hyd)
    expect(interRowGap(17.4, 25, 2.28)).toBeGreaterThan(hyd)
  })

  it('places modules inside the usable area, around obstacles, with row pitch', () => {
    const flush = placeModules({ usable: rect(20, 10), obstacles: [], moduleLength: 2, moduleWidth: 1, portrait: false, tiltDeg: 0, rowAngle: 0, rowGap: 0, colGap: 0 })
    expect(flush).toHaveLength(10 * 10)
    const withTank = placeModules({ usable: rect(20, 10), obstacles: [rect(4, 4, 8, 3)], moduleLength: 2, moduleWidth: 1, portrait: false, tiltDeg: 0, rowAngle: 0, rowGap: 0, colGap: 0 })
    expect(withTank.length).toBeLessThan(100)
    // Modules may touch the tank's edge but never overlap it (shrink each by 1 cm to test the interior).
    const shrink = (m: Poly): Poly => { const cx = m.reduce((a, p) => a + p.x, 0) / 4, cy = m.reduce((a, p) => a + p.y, 0) / 4; return m.map((p) => ({ x: p.x + Math.sign(cx - p.x) * 0.01, y: p.y + Math.sign(cy - p.y) * 0.01 })) }
    expect(withTank.every((m) => !polygonsOverlap(shrink(m), rect(4, 4, 8, 3)))).toBe(true)
    expect(withTank).toHaveLength(100 - 8) // the 4 × 4 m tank (x 8–12, y 3–7) removes 2 columns × 4 rows of 2 × 1 m modules
    const tilted = placeModules({ usable: rect(20, 10), obstacles: [], moduleLength: 2, moduleWidth: 1, portrait: false, tiltDeg: 15, rowAngle: 0, rowGap: 1, colGap: 0.02 })
    expect(tilted.length).toBeLessThan(flush.length)
    expect(tilted.length).toBe(9 * 5) // 9 per row (2.02 m pitch in 20 m) × 5 rows (1.966 m pitch in 10 m)
  })
})
