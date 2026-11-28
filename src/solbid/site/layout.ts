// Computes the layout for every roof section: usable area (Turf.js, geodesic), module placement, user edits and the
// yield groups (kWp per tilt/azimuth) that the generation estimate needs. Pure — the page and tests call it.
import turfArea from '@turf/area'
import difference from '@turf/difference'
import union from '@turf/union'
import intersect from '@turf/intersect'
import { featureCollection, polygon } from '@turf/helpers'
import type { Feature, MultiPolygon, Polygon } from 'geojson'
import { centroidLL, insetPolygon, interRowGap, minBoundingRect, bearingOf, moduleRect, outsetPolygon, placeGrid, polygonsOverlap, projector, rectInside, type LatLng, type Poly } from './geometry'
import type { CustomPanel, Obstruction, RoofSection, SectionResult, SiteLayout } from './model'

export interface LaidModule { id: string; sectionId: string; rect: LatLng[]; custom: boolean; valid: boolean; tiltDeg: number; aspectDeg: number }
export interface YieldGroup { tiltDeg: number; aspectDeg: number; kWp: number }
export interface SectionLayout extends SectionResult { usable: LatLng[]; rowBearingDeg: number; rowGapM: number; tiltDeg: number; aspects: number[] }
export interface LayoutResult { origin: LatLng | null; sections: SectionLayout[]; modules: LaidModule[]; groups: YieldGroup[]; totals: { grossAreaM2: number; excludedAreaM2: number; usableAreaM2: number; panelCount: number; dcKWp: number } }

const ring = (pts: LatLng[]) => { const r = pts.map((p) => [p.lng, p.lat]); r.push(r[0]); return r }
const poly = (pts: LatLng[]): Feature<Polygon> => polygon([ring(pts)])
const areaOf = (f: Feature<Polygon | MultiPolygon> | null) => (f ? turfArea(f) : 0)
const r1 = (v: number) => Math.round(v * 10) / 10
const norm360 = (a: number) => ((a % 360) + 360) % 360
/** Compass direction → PVGIS aspect (degrees from south, positive west). */
export const aspectOf = (compass: number) => { let a = norm360(compass) - 180; if (a <= -180) a += 360; return Math.round(a * 10) / 10 }
const angleDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180)

/** Automatic row bearing: the roof edge direction closest to the ideal (E–W rows for equator-facing, N–S for east–west, along the eave for flush). */
export function autoRowBearing(s: RoofSection, xy: Poly): number {
  if (s.mount === 'flush') return norm360(s.facingDeg + 90) % 180
  const ideal = s.mount === 'east_west' ? 0 : 90
  const m = minBoundingRect(xy)
  const b1 = bearingOf(m.angle), b2 = (b1 + 90) % 180
  const d = (b: number) => Math.min(angleDiff(b, ideal), angleDiff(b + 180, ideal))
  // Snap to the roof when it is within 25° of the ideal; otherwise use the ideal (rows across an odd-angled roof).
  const best = d(b1) <= d(b2) ? b1 : b2
  return Math.round((d(best) <= 25 ? best : ideal) * 10) / 10
}

export function computeLayout(L: SiteLayout, fallbackLat = 20): LayoutResult {
  const valid = L.sections.filter((s) => s.outline.length >= 3)
  if (!valid.length) return { origin: null, sections: [], modules: [], groups: [], totals: { grossAreaM2: 0, excludedAreaM2: 0, usableAreaM2: 0, panelCount: 0, dcKWp: 0 } }
  const origin = centroidLL(valid.flatMap((s) => s.outline))
  const P = projector(origin)
  const lat = origin.lat ?? fallbackLat
  const obsXY = L.obstructions.filter((o) => o.outline.length >= 3).map((o) => ({ o, xy: outsetPolygon(o.outline.map(P.toXY), o.clearanceM) }))
  const removed = new Set(L.removed)
  const sections: SectionLayout[] = []
  const modules: LaidModule[] = []
  const groups = new Map<string, YieldGroup>()
  const addGroup = (tilt: number, aspect: number, kWp: number) => { const k = `${tilt}|${aspect}`; const g = groups.get(k) ?? { tiltDeg: tilt, aspectDeg: aspect, kWp: 0 }; g.kWp += kWp; groups.set(k, g) }
  const kWpPer = L.module.wp / 1000

  for (const s of valid) {
    const xy = s.outline.map(P.toXY)
    const usable = insetPolygon(xy, s.setbackM)
    const rowBearing = s.rowBearingDeg ?? autoRowBearing(s, xy)
    const rowAngle = ((90 - rowBearing) * Math.PI) / 180
    const flush = s.mount === 'flush'
    const tilt = flush ? s.pitchDeg : s.tiltDeg
    const upTilt = L.portrait ? L.module.lengthM : L.module.widthM
    const ew = s.mount === 'east_west'
    const autoGap = flush ? 0.02 : ew ? 0.3 : Math.max(0.02, interRowGap(lat, tilt, upTilt))
    const rowGap = L.rowGapAuto ? autoGap : L.rowGapM
    // Facings: flush follows the slope; tilted rows face the equator side of the row; east–west uses both sides.
    const sides = [norm360(rowBearing + 90), norm360(rowBearing + 270)]
    const equator = lat >= 0 ? 180 : 0
    const front = flush ? norm360(s.facingDeg) : [...sides].sort((a, b) => angleDiff(a, equator) - angleDiff(b, equator))[0]
    const aspects = ew ? [aspectOf(sides[0]), aspectOf(sides[1])] : [aspectOf(front)]
    // Obstructions that touch this section.
    const obs = obsXY.filter(({ xy: o }) => polygonsOverlap(o, xy)).map(({ xy: o }) => o)

    // Geodesic areas (Turf): gross, usable = inset minus obstructions (with clearance).
    const sectF = poly(s.outline)
    const gross = areaOf(sectF)
    let usableF: Feature<Polygon | MultiPolygon> | null = usable.length >= 3 ? poly(usable.map(P.toLatLng)) : null
    if (usableF && obs.length) {
      const obsF = obs.map((o) => poly(o.map(P.toLatLng)))
      const merged = obsF.length > 1 ? union(featureCollection(obsF)) : obsF[0]
      const clipped = merged ? intersect(featureCollection([merged, usableF])) : null
      if (clipped) usableF = difference(featureCollection([usableF, clipped]))
    }
    const usableArea = areaOf(usableF)

    let count = 0
    if (L.placed && usable.length >= 3) {
      const grid = placeGrid({ usable, obstacles: obs, moduleLength: L.module.lengthM, moduleWidth: L.module.widthM, portrait: L.portrait, tiltDeg: tilt, rowAngle, rowGap, colGap: L.colGapM,
        corridorEvery: L.corridorEvery, corridorM: L.corridorM, eastWest: ew })
      for (const m of grid) {
        const id = `${s.id}/${m.key}`
        if (removed.has(id)) continue
        // Front half of an east–west row faces the side the grid builds from (rowAngle normal = +90° of the bearing).
        const facing = ew ? (m.back ? sides[1] : sides[0]) : front
        modules.push({ id, sectionId: s.id, rect: m.rect.map(P.toLatLng), custom: false, valid: true, tiltDeg: tilt, aspectDeg: aspectOf(facing) })
        addGroup(tilt, aspectOf(facing), kWpPer); count++
      }
    }
    // User-added / moved panels: kept only where they fit, and never overlapping another module.
    for (const c of L.custom.filter((c) => c.sectionId === s.id)) {
      const along = L.portrait ? L.module.widthM : L.module.lengthM
      const depth = upTilt * Math.cos((tilt * Math.PI) / 180)
      const rect = moduleRect(P.toXY(c.center), along, depth, ((90 - c.bearingDeg) * Math.PI) / 180)
      const shrink = (r: Poly) => { const cx = r.reduce((a, p) => a + p.x, 0) / 4, cy = r.reduce((a, p) => a + p.y, 0) / 4; return r.map((p) => ({ x: p.x + Math.sign(cx - p.x) * 0.005, y: p.y + Math.sign(cy - p.y) * 0.005 })) }
      const probe = shrink(rect)
      const others = modules.filter((m) => m.sectionId === s.id).map((m) => m.rect.map(P.toXY))
      const ok = usable.length >= 3 && rectInside(probe, usable) && !obs.some((o) => polygonsOverlap(probe, o)) && !others.some((o) => polygonsOverlap(probe, o))
      const facing = ew ? (c.back ? sides[1] : sides[0]) : front
      modules.push({ id: `${s.id}/c:${c.id}`, sectionId: s.id, rect: rect.map(P.toLatLng), custom: true, valid: ok, tiltDeg: tilt, aspectDeg: aspectOf(facing) })
      if (ok) { addGroup(tilt, aspectOf(facing), kWpPer); count++ }
    }
    const slope = gross / Math.cos(((flush ? s.pitchDeg : 0) * Math.PI) / 180)
    sections.push({ id: s.id, grossAreaM2: r1(gross), slopeAreaM2: r1(slope), usableAreaM2: r1(usableArea), excludedAreaM2: r1(Math.max(0, gross - usableArea)), panelCount: count,
      dcKWp: Math.round(count * L.module.wp) / 1000, usable: usable.map(P.toLatLng), rowBearingDeg: rowBearing, rowGapM: Math.round(rowGap * 100) / 100, tiltDeg: tilt, aspects })
  }
  const sum = (k: keyof SectionResult) => r1(sections.reduce((a, s) => a + (s[k] as number), 0))
  const panelCount = sections.reduce((a, s) => a + s.panelCount, 0)
  return { origin, sections, modules, groups: [...groups.values()].map((g) => ({ ...g, kWp: Math.round(g.kWp * 1000) / 1000 })),
    totals: { grossAreaM2: sum('grossAreaM2'), excludedAreaM2: sum('excludedAreaM2'), usableAreaM2: sum('usableAreaM2'), panelCount, dcKWp: Math.round(panelCount * L.module.wp) / 1000 } }
}

/** Layout options for "Optimise layout": portrait / landscape × mounting, compared on modules, kWp and use of space. */
export interface LayoutOption { label: string; portrait: boolean; mount?: 'tilted' | 'east_west'; panelCount: number; dcKWp: number; groups: YieldGroup[]; usedPct: number }
export function layoutOptions(L: SiteLayout): LayoutOption[] {
  const tiltable = L.sections.some((s) => s.mount !== 'flush')
  const variants: { label: string; portrait: boolean; mount?: 'tilted' | 'east_west' }[] = [
    { label: 'Landscape', portrait: false }, { label: 'Portrait', portrait: true },
    ...(tiltable ? [{ label: 'Landscape, east–west', portrait: false, mount: 'east_west' as const }, { label: 'Landscape, equator-facing', portrait: false, mount: 'tilted' as const }] : []),
  ]
  const seen = new Set<string>()
  return variants.map((v) => {
    const sections = v.mount ? L.sections.map((s) => (s.mount === 'flush' ? s : { ...s, mount: v.mount!, tiltDeg: v.mount === 'east_west' ? Math.min(s.tiltDeg || 10, 15) : s.tiltDeg || 10, rowBearingDeg: undefined })) : L.sections
    const r = computeLayout({ ...L, sections, portrait: v.portrait, placed: true, removed: [], custom: [] })
    const modArea = r.totals.panelCount * L.module.lengthM * L.module.widthM
    return { ...v, panelCount: r.totals.panelCount, dcKWp: r.totals.dcKWp, groups: r.groups, usedPct: r.totals.usableAreaM2 ? Math.round((modArea / r.totals.usableAreaM2) * 100) : 0 }
  }).filter((o) => { const k = `${o.panelCount}|${o.label.split(',')[0]}|${o.mount ?? ''}`; if (seen.has(k)) return false; seen.add(k); return true })
}

export type { CustomPanel, Obstruction }
