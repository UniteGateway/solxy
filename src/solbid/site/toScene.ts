// Turns the 2D site layout into the existing SolXY 3D scene, in the same local metric frame:
//   scene origin = layout origin (lat/lng); scene +z = north, scene −x = east (see three/sun.ts).
//   • Roof section 1 → the main building, section 2 → the second building (the designer's "garage" slot); both carry
//     their placed rows as panel arrays. Further sections become neighbouring buildings (shading only).
//   • Obstructions with a height (tanks, lift rooms, trees, nearby buildings) become shading blocks.
// Buildings are boxes fitted to each outline (flat roof for RCC/ground, single slope for sheds and pitched roofs), so
// the 3D model is an approximation of irregular roofs; the 2D layout's module count stays authoritative.
import { defaultPanelArray, type Building, type Neighbor, type PanelArray } from '../../stores/scene'
import { centroidLL, pointInPolygon, projector, type LatLng, type Poly } from './geometry'
import type { LayoutResult } from './layout'
import { OBSTRUCTIONS, type RoofSection, type SiteLayout } from './model'

/** Scene rotation that turns a building's local +x (width) to a compass bearing. */
export function rotationForBearing(bearingDeg: number) {
  let r = -(90 + bearingDeg)
  while (r <= -180) r += 360
  while (r > 180) r -= 360
  return Math.round(r * 100) / 100
}
const angleDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180)

/** Groups module rectangles (XY) into rows along rowAngle: counts per row, front to back. */
export function rowsOf(modules: Poly[], rowAngle: number): number[] {
  const c = Math.cos(-rowAngle), s = Math.sin(-rowAngle)
  const counts = new Map<number, number>()
  for (const m of modules) {
    const cy = m.reduce((a, p) => a + p.x * s + p.y * c, 0) / m.length
    const k = Math.round(cy * 10) // 10 cm bins
    counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  return [...counts.entries()].sort((a, b) => a[0] - b[0]).map(([, n]) => n)
}

/** Box aligned to a bearing (width along it): centre, width, depth in the XY plane. */
function alignedBox(xy: Poly, bearingDeg: number) {
  const a = ((90 - bearingDeg) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a)
  const u = xy.map((p) => p.x * c + p.y * s), v = xy.map((p) => -p.x * s + p.y * c)
  const [u0, u1, v0, v1] = [Math.min(...u), Math.max(...u), Math.min(...v), Math.max(...v)]
  const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2
  return { width: u1 - u0, depth: v1 - v0, center: { x: cu * c - cv * s, y: cu * s + cv * c } }
}
const r2 = (v: number) => Math.round(v * 100) / 100

export interface SceneFromLayout {
  latitude: number; longitude: number
  house: Building; housePanels: { enabled: boolean; bySlope: Record<string, PanelArray> }
  hasGarage: boolean; garage: Building; garagePanels: { enabled: boolean; bySlope: Record<string, PanelArray> }
  neighbors: Neighbor[]
  modules3d: number
  notes: string[]
}

export function sceneFromLayout(L: SiteLayout, R: LayoutResult): SceneFromLayout {
  if (!R.origin) throw new Error('Nothing to build: draw or detect a roof first')
  const P = projector(R.origin)
  const notes: string[] = []
  let modules3d = 0
  const toScene = (p: { x: number; y: number }) => ({ x: r2(-p.x), z: r2(p.y) })

  function build(s: RoofSection): { b: Building; panels: { enabled: boolean; bySlope: Record<string, PanelArray> } } {
    const xy = s.outline.map(P.toXY)
    const sl = R.sections.find((x) => x.id === s.id)!
    const flush = s.mount === 'flush'
    const sloped = flush && s.pitchDeg > 0
    // Sloped: width along the eave (facing + 90°) so the single slope faces the right way; flat: width along the rows.
    const widthBearing = sloped ? (s.facingDeg + 90) % 360 : sl.rowBearingDeg
    const box = alignedBox(xy, widthBearing)
    const pos = toScene(box.center)
    const b: Building = { enabled: true, width: r2(box.width), depth: r2(box.depth), height: s.kind === 'ground' ? 0.2 : s.heightM, x: pos.x, z: pos.z,
      rotationY: rotationForBearing(widthBearing), pitchDeg: sloped ? s.pitchDeg : 0, overhang: 0, ridgeAxis: 'width', roofType: sloped ? 'skillion' : 'flat' } as Building
    const mods = R.modules.filter((m) => m.sectionId === s.id && m.valid).map((m) => m.rect.map(P.toXY))
    const rows = rowsOf(mods, ((90 - widthBearing) * Math.PI) / 180)
    const perRow = rows.length ? Math.max(...rows) : 0
    modules3d += rows.length * perRow
    if (rows.length && rows.length * perRow !== mods.length) notes.push(`${s.name}: the 3D array is a ${rows.length} × ${perRow} grid approximating ${mods.length} placed modules on an irregular roof.`)
    const along = L.portrait ? L.module.widthM : L.module.lengthM, upTilt = L.portrait ? L.module.lengthM : L.module.widthM
    // Tilted rows: rotX tilts each row's normal towards the building's local +z (compass = width bearing + 90°).
    const front = sl.aspects[0] + 180
    const tilt = s.mount === 'tilted' ? s.tiltDeg : 0
    if (s.mount === 'east_west') notes.push(`${s.name}: east–west tables are shown flat in 3D (one tilt per array); generation uses both orientations.`)
    const rotX = tilt ? (angleDiff(front, widthBearing + 90) < 90 ? tilt : -tilt) : 0
    const pitchPlan = upTilt * Math.cos((tilt * Math.PI) / 180) + sl.rowGapM * (s.mount === 'east_west' ? 0.5 : 1)
    const arr: PanelArray = { ...defaultPanelArray(true), panelWidth: along, panelHeight: upTilt, rows: 1, cols: Math.max(1, perRow), groupRows: Math.max(1, rows.length), groupCols: 1,
      panelGap: L.colGapM, groupGap: Math.max(0.02, r2(pitchPlan - upTilt)), offsetU: 0, offsetV: 0, rotX, rotY: 0, rotZ: 0 }
    return { b, panels: { enabled: rows.length > 0, bySlope: rows.length ? { top: arr } : {} } }
  }

  const secs = L.sections.filter((s) => s.outline.length >= 3)
  const main = build(secs[0])
  const second = secs[1] ? build(secs[1]) : null
  const neighbors: Neighbor[] = []
  const block = (id: string, name: string, xy: Poly, height: number): Neighbor => {
    const box = alignedBox(xy, 90), pos = toScene(box.center)
    const house = { enabled: true, width: r2(Math.max(0.5, box.width)), depth: r2(Math.max(0.5, box.depth)), height, x: pos.x, z: pos.z, rotationY: rotationForBearing(90), pitchDeg: 0, overhang: 0, ridgeAxis: 'width', roofType: 'flat' } as Building
    return { id, name, house, hasGarage: false, garage: { ...house, enabled: false } }
  }
  for (const s of secs.slice(2)) {
    neighbors.push(block(`sec-${s.id}`, s.name, s.outline.map(P.toXY), s.heightM))
    notes.push(`${s.name}: modelled as a neighbouring building (shading only); the designer edits panels on two buildings.`)
  }
  for (const o of L.obstructions) {
    const meta = OBSTRUCTIONS[o.kind]
    if (!meta.casts || !(o.heightM ?? meta.heightM)) continue
    const xy = o.outline.map(P.toXY)
    const c = P.toXY(centroidLL(o.outline))
    const base = secs.find((s) => pointInPolygon(c, s.outline.map(P.toXY)))?.heightM ?? 0
    neighbors.push(block(`obs-${o.id}`, meta.label, xy, base + (o.heightM ?? meta.heightM!)))
  }
  const off = { enabled: false, bySlope: {} }
  return { latitude: R.origin.lat, longitude: R.origin.lng, house: main.b, housePanels: main.panels, hasGarage: !!second, garage: second?.b ?? ({ ...main.b, enabled: false } as Building),
    garagePanels: second?.panels ?? off, neighbors, modules3d, notes }
}

export type { LatLng }
