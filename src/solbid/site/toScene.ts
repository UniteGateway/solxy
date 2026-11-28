// Turns a 2D site layout into the existing 3D designer's scene: one building sized to the roof's minimum bounding
// rectangle, turned to the roof's real bearing, with a panel array matching the placed rows.
// The 3D model is a rectangular approximation of the roof; the site layout's module count stays the authoritative one.
import type { SiteType } from '../types'
import { defaultPanelArray, type Building, type PanelArray } from '../../stores/scene'
import { bearingOf, minBoundingRect, projector, type LatLng, type Poly } from './geometry'

export interface SceneFromSite {
  latitude: number
  longitude: number
  house: Building
  housePanels: { enabled: boolean; bySlope: Record<string, PanelArray> }
  rows: number
  perRow: number
  /** Modules in the 3D array (rows × longest row); can exceed the site count on irregular roofs. */
  modules3d: number
}

/** Groups placed module rectangles (XY, metres) into rows along rowAngle. */
export function rowsOf(modules: Poly[], rowAngle: number): number[] {
  const c = Math.cos(-rowAngle), s = Math.sin(-rowAngle)
  const counts = new Map<number, number>()
  for (const m of modules) {
    const cy = m.reduce((a, p) => a + p.x * s + p.y * c, 0) / m.length
    const k = Math.round(cy * 100)
    counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  return [...counts.entries()].sort((a, b) => a[0] - b[0]).map(([, n]) => n)
}

/** Scene rotation that turns the building's local +x (width) to a compass bearing: north = +z, east = −x (see three/sun.ts). */
export function rotationForBearing(bearingDeg: number) {
  let r = -(90 + bearingDeg)
  while (r <= -180) r += 360
  while (r > 180) r -= 360
  return Math.round(r * 100) / 100
}

export function sceneFromSite(o: {
  roof: LatLng[]
  modules: Poly[]          // in the XY plane of projector(roof centroid origin)
  origin: LatLng
  rowAngle: number
  siteType: SiteType
  heightM: number
  tiltDeg: number
  module: { lengthM: number; widthM: number; portrait: boolean }
  rowGapM: number
  colGapM: number
}): SceneFromSite {
  const proj = projector(o.origin)
  const xy = o.roof.map(proj.toXY)
  const mbr = minBoundingRect(xy)
  const centre = proj.toLatLng(mbr.center)
  const rows = rowsOf(o.modules, o.rowAngle)
  const perRow = rows.length ? Math.max(...rows) : 0
  const along = o.module.portrait ? o.module.widthM : o.module.lengthM
  const upTilt = o.module.portrait ? o.module.lengthM : o.module.widthM
  const shed = o.siteType === 'industrial_shed'
  const house: Building = {
    enabled: true,
    width: Math.round(mbr.width * 100) / 100,
    depth: Math.round(mbr.depth * 100) / 100,
    height: o.heightM,
    x: 0, z: 0,
    rotationY: rotationForBearing(bearingOf(mbr.angle)),
    pitchDeg: shed ? Math.max(1, o.tiltDeg) : 0,
    overhang: 0,
    ridgeAxis: 'width',
    roofType: shed ? 'gable' : 'flat',
  } as Building
  // Rows run along the building width (u axis); each row is one group so the row gap is the group gap.
  const pitch = upTilt * Math.cos(((shed ? 0 : o.tiltDeg) * Math.PI) / 180) + o.rowGapM
  const array = (nRows: number): PanelArray => ({
    ...defaultPanelArray(true),
    panelWidth: along, panelHeight: upTilt,
    rows: 1, cols: Math.max(1, perRow), groupRows: Math.max(1, nRows), groupCols: 1,
    panelGap: o.colGapM, groupGap: Math.max(0.02, Math.round((pitch - upTilt) * 100) / 100),
    offsetU: 0, offsetV: 0, rotX: 0, rotY: 0, rotZ: 0,
  })
  const bySlope: Record<string, PanelArray> = {}
  if (rows.length) {
    if (shed) {
      const a = Math.ceil(rows.length / 2), b = rows.length - a
      bySlope.a = array(a)
      if (b > 0) bySlope.b = array(b)
    } else bySlope.top = array(rows.length)
  }
  return { latitude: centre.lat, longitude: centre.lng, house, housePanels: { enabled: rows.length > 0, bySlope }, rows: rows.length, perRow, modules3d: rows.length * perRow }
}
