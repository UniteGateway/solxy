import * as THREE from 'three'
import type { Building, RoofType, BalconySide } from '../stores/scene'
import { apartmentFloors, apartmentFloorHeight, apartmentTotalHeight, isApartment } from '../stores/scene'

// Single source of truth for the solid-roof slab thickness. Slab geometry,
// panel placement, and shading raycasts all need to agree on this so panels
// & rays sit ON TOP of the slab (not embedded in it or floating above).
export const ROOF_THICKNESS = 0.12

/**
 * One panel-placeable surface on a roof.
 *
 *   origin          midpoint of the slope's *top* edge in building-local space
 *                   (or geometric centre for flat tops, see `centered`)
 *   uAxis           along the top edge
 *   vAxis           from origin down/across to the far edge (unit)
 *   normal          outward roof normal (unit, +y component)
 *   uHalfLen        panels lay out in u ∈ [-uHalfLen, +uHalfLen]
 *   vLen            full length along v from origin to the far edge
 *   centered        when true, panel layout centres along v around origin too
 *                   (used for flat tops). When false (the usual case), panels
 *                   start at v=0 (the top edge / ridge) and extend down.
 *   shape           hint for the geometry pass — rectangle / trapezoid (hip
 *                   main slope) / triangle (hip end). Panels still treat each
 *                   slope as a rectangle and the user trims via cols/offset.
 *   uHalfLenBottom  for a trapezoid: half-length of the bottom (eave) edge.
 *                   Same as uHalfLen for rectangles; ignored for triangles.
 */
export interface RoofSlope {
  id: string
  label: string
  origin: THREE.Vector3
  uAxis: THREE.Vector3
  vAxis: THREE.Vector3
  normal: THREE.Vector3
  uHalfLen: number
  vLen: number
  centered?: boolean
  // When true, the solid slab is lifted ON TOP of the slope plane (slab
  // bottom on the plane, top at +ROOF_THICKNESS) — used for roof types
  // whose vertical wall extensions reach right up to the slope plane and
  // would otherwise poke through the slab (flat, skillion, butterfly).
  // For other roofs we leave the slab top on the slope plane and let the
  // thickness extrude downward (the realistic eave underside).
  liftSlab?: boolean
  shape?: 'rectangle' | 'trapezoid' | 'triangle'
  uHalfLenBottom?: number
}

// ───── Per-type defaults ────────────────────────────────────────────────
export function hipInsetOf(b: Building): number {
  if (b.hipInset != null) return Math.max(0, b.hipInset)
  return Math.min(b.width, b.depth) / 4
}
// breakFrac is clamped to [0.60, 0.95]. The lower bound keeps the upper
// (shallow) section dominant and prevents the slope from collapsing into a
// near-gable shape; the upper bound keeps the lower (steep) section non-zero.
export function gambrelBreakOf(b: Building): number {
  return Math.max(0.60, Math.min(0.95, b.gambrelBreak ?? 0.65))
}
// Conventional gambrel: the LOWER section is steeper, the UPPER section is
// shallower. We force the upper pitch to be at least 5° SHALLOWER than the
// lower so the "knuckle" between the two stays visually distinct in the
// expected direction (steep flanks below, gentle cap above).
export function gambrelUpperPitchOf(b: Building): number {
  const maxUpper = Math.max(0, b.pitchDeg - 5)
  const requested = b.gambrelUpperPitchDeg ?? Math.max(5, b.pitchDeg / 2)
  return Math.min(maxUpper, Math.max(0, requested))
}
export function saltboxOffsetOf(b: Building): number {
  return Math.max(-0.45, Math.min(0.45, b.saltboxOffset ?? 0.2))
}

// Quick utility: build a (uAxis, vAxisRaw → vAxis, normal) consistent with the
// right-handed convention used in panels.ts (u × n = v on every slope).
//
// IMPORTANT: after the up-flip on `normal`, the basis (u, n, v) is sometimes
// LEFT-handed (skillion's high-along-width case is the canonical example: the
// negate doesn't fire because the raw normal already points up, and the basis
// stays mirrored). three.js's setFromRotationMatrix only handles proper
// rotations, so a left-handed basis silently produces a wrong quaternion
// → the slab gets drawn at the wrong orientation/position. We detect that
// case and flip uAxis to restore right-handedness.
function frame(
  origin: THREE.Vector3,
  uAxis: THREE.Vector3,
  vRaw: THREE.Vector3
): { origin: THREE.Vector3; uAxis: THREE.Vector3; vAxis: THREE.Vector3; normal: THREE.Vector3; vLen: number } {
  let u = uAxis
  const vLen = vRaw.length()
  const vAxis = vRaw.clone().normalize()
  const normal = new THREE.Vector3().crossVectors(u, vAxis).normalize()
  if (normal.y < 0) normal.negate()
  // Right-handed (u, n, v) requires u × n = +v. If it's −v, flip u.
  const uCrossN = new THREE.Vector3().crossVectors(u, normal)
  if (uCrossN.dot(vAxis) < 0) u = u.clone().negate()
  return { origin, uAxis: u, vAxis, normal, vLen }
}

// ───── Slope generators ─────────────────────────────────────────────────
function flatSlopes(b: Building): RoofSlope[] {
  return [{
    id: 'top',
    label: 'Top',
    origin: new THREE.Vector3(0, b.height, 0),
    uAxis: new THREE.Vector3(1, 0, 0),
    vAxis: new THREE.Vector3(0, 0, 1),
    normal: new THREE.Vector3(0, 1, 0),
    uHalfLen: b.width / 2,
    vLen: b.depth,
    centered: true,
    liftSlab: true,
    shape: 'rectangle',
    uHalfLenBottom: b.width / 2
  }]
}

function gableSlopes(b: Building): RoofSlope[] {
  const w = b.width, d = b.depth, eh = b.height
  const pitch = (b.pitchDeg * Math.PI) / 180
  const oh = b.overhang
  const ridgeAlongWidth = b.ridgeAxis === 'width'
  const span = ridgeAlongWidth ? d : w
  const ridgeLen = ridgeAlongWidth ? w : d
  const ridgeY = eh + (span / 2) * Math.tan(pitch)
  const eaveOuterY = eh - oh * Math.tan(pitch)
  const halfRidge = ridgeLen / 2 + oh
  const eaveOuter = span / 2 + oh
  const slopeLen = (span / 2 + oh) / Math.cos(pitch)
  const out: RoofSlope[] = []
  for (const sign of [1, -1] as const) {
    const uAxis = ridgeAlongWidth
      ? new THREE.Vector3(sign, 0, 0)
      : new THREE.Vector3(0, 0, sign)
    const vRaw = ridgeAlongWidth
      ? new THREE.Vector3(0, eaveOuterY - ridgeY, sign * eaveOuter)
      : new THREE.Vector3(sign * eaveOuter, eaveOuterY - ridgeY, 0)
    const f = frame(new THREE.Vector3(0, ridgeY, 0), uAxis, vRaw)
    out.push({
      id: sign === 1 ? 'a' : 'b',
      label: sign === 1 ? 'Slope A (+)' : 'Slope B (−)',
      ...f,
      uHalfLen: halfRidge,
      vLen: slopeLen,
      shape: 'rectangle',
      uHalfLenBottom: halfRidge
    })
  }
  return out
}

function skillionSlopes(b: Building): RoofSlope[] {
  // Single mono-pitch. Reuse ridgeAxis = direction the high eave runs; the
  // slope rises from the −axis side (low eave at eh) to the +axis side
  // (high eave at eh + span·tan(pitch)).
  const w = b.width, d = b.depth, eh = b.height
  const pitch = (b.pitchDeg * Math.PI) / 180
  const oh = b.overhang
  const ridgeAlongWidth = b.ridgeAxis === 'width'
  const span = ridgeAlongWidth ? d : w
  const eaveLen = ridgeAlongWidth ? w : d
  const hi = eh + span * Math.tan(pitch)
  const slopeLen = (span + 2 * oh) / Math.cos(pitch)
  const uAxis = ridgeAlongWidth ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1)
  // vRaw: from high eave centre to low eave centre, plus the OH on both ends.
  const vRaw = ridgeAlongWidth
    ? new THREE.Vector3(0, eh - hi - oh * Math.tan(pitch) - oh * Math.tan(pitch), -span - 2 * oh)
    : new THREE.Vector3(-span - 2 * oh, eh - hi - oh * Math.tan(pitch) - oh * Math.tan(pitch), 0)
  // Origin is the high eave centre (at the very top of the slope, including overhang).
  const origin = ridgeAlongWidth
    ? new THREE.Vector3(0, hi + oh * Math.tan(pitch), span / 2 + oh)
    : new THREE.Vector3(span / 2 + oh, hi + oh * Math.tan(pitch), 0)
  const f = frame(origin, uAxis, vRaw)
  return [{
    id: 'top',
    label: 'Slope',
    ...f,
    uHalfLen: eaveLen / 2 + oh,
    vLen: slopeLen,
    liftSlab: true,                  // wall extension reaches the slope plane
    shape: 'rectangle',
    uHalfLenBottom: eaveLen / 2 + oh
  }]
}

function saltboxSlopes(b: Building): RoofSlope[] {
  // Same pitch on both sides, ridge offset off-centre along the cross-section
  // axis. Side toward +sign is shorter (steeper-looking), other is longer.
  const w = b.width, d = b.depth, eh = b.height
  const pitch = (b.pitchDeg * Math.PI) / 180
  const oh = b.overhang
  const ridgeAlongWidth = b.ridgeAxis === 'width'
  const span = ridgeAlongWidth ? d : w
  const ridgeLen = ridgeAlongWidth ? w : d
  const offsetFrac = saltboxOffsetOf(b)
  const ridgeOffset = offsetFrac * (span / 2)
  // Use the LARGER side's pitch to set ridge height (so neither eave goes
  // above the wall top by more than the overhang amount).
  const ridgeY = eh + (span / 2 + Math.abs(ridgeOffset)) * Math.tan(pitch)
  const halfRidge = ridgeLen / 2 + oh
  const eaveOuterY = eh - oh * Math.tan(pitch)
  const out: RoofSlope[] = []
  for (const sign of [1, -1] as const) {
    const sideOffset = sign === 1 ? -ridgeOffset : ridgeOffset
    const sideSpan = (span / 2) + sideOffset + oh   // distance from ridge to outer eave
    const slopeLen = sideSpan / Math.cos(Math.atan2(ridgeY - eaveOuterY, sideSpan))
    const uAxis = ridgeAlongWidth
      ? new THREE.Vector3(sign, 0, 0)
      : new THREE.Vector3(0, 0, sign)
    const vRaw = ridgeAlongWidth
      ? new THREE.Vector3(0, eaveOuterY - ridgeY, sign * sideSpan)
      : new THREE.Vector3(sign * sideSpan, eaveOuterY - ridgeY, 0)
    const origin = ridgeAlongWidth
      ? new THREE.Vector3(0, ridgeY, ridgeOffset)
      : new THREE.Vector3(ridgeOffset, ridgeY, 0)
    const f = frame(origin, uAxis, vRaw)
    out.push({
      id: sign === 1 ? 'a' : 'b',
      label: sign === 1 ? 'Side A (+)' : 'Side B (−)',
      ...f,
      uHalfLen: halfRidge,
      vLen: slopeLen,
      shape: 'rectangle',
      uHalfLenBottom: halfRidge
    })
  }
  return out
}

function butterflySlopes(b: Building): RoofSlope[] {
  // Inverted gable. Eaves are HIGH on the outside; ridge is LOW in the middle
  // (at b.height). Slopes go from the ridge UPWARD-and-out to the eaves.
  const w = b.width, d = b.depth, eh = b.height
  const pitch = (b.pitchDeg * Math.PI) / 180
  const oh = b.overhang
  const ridgeAlongWidth = b.ridgeAxis === 'width'
  const span = ridgeAlongWidth ? d : w
  const ridgeLen = ridgeAlongWidth ? w : d
  const eaveOuter = span / 2 + oh
  const eaveOuterY = eh + eaveOuter * Math.tan(pitch)
  const halfRidge = ridgeLen / 2 + oh
  const slopeLen = eaveOuter / Math.cos(pitch)
  const out: RoofSlope[] = []
  for (const sign of [1, -1] as const) {
    const uAxis = ridgeAlongWidth
      ? new THREE.Vector3(sign, 0, 0)
      : new THREE.Vector3(0, 0, sign)
    // From ridge UP and OUT toward the high outer eave.
    const vRaw = ridgeAlongWidth
      ? new THREE.Vector3(0, eaveOuterY - eh, sign * eaveOuter)
      : new THREE.Vector3(sign * eaveOuter, eaveOuterY - eh, 0)
    const f = frame(new THREE.Vector3(0, eh, 0), uAxis, vRaw)
    out.push({
      id: sign === 1 ? 'a' : 'b',
      label: sign === 1 ? 'Slope A (+)' : 'Slope B (−)',
      ...f,
      uHalfLen: halfRidge,
      vLen: slopeLen,
      // Butterfly is built in building.ts as a solid right-angle prism per
      // side (the prism's hypotenuse face IS the slope); panels just need
      // the small FRAME_LIFT clearance, no slab lift.
      shape: 'rectangle',
      uHalfLenBottom: halfRidge
    })
  }
  return out
}

function hipSlopes(b: Building): RoofSlope[] {
  // Main slopes (along ridge): trapezoidal, top edge = ridge, bottom edge =
  // full eave. End slopes: triangular, apex at ridge end, base at building
  // end-eave.
  const w = b.width, d = b.depth, eh = b.height
  const pitch = (b.pitchDeg * Math.PI) / 180
  const oh = b.overhang
  const ridgeAlongWidth = b.ridgeAxis === 'width'
  const span = ridgeAlongWidth ? d : w
  const ridgeLen = ridgeAlongWidth ? w : d
  const inset = Math.min(hipInsetOf(b), ridgeLen / 2 - 0.1)
  const halfRidgeShort = ridgeLen / 2 - inset
  const ridgeY = eh + (span / 2) * Math.tan(pitch)
  const eaveOuterY = eh - oh * Math.tan(pitch)
  const eaveOuter = span / 2 + oh
  const halfRidgeLong = ridgeLen / 2 + oh    // bottom edge half-length
  const slopeLen = (span / 2 + oh) / Math.cos(pitch)
  const out: RoofSlope[] = []
  // Two main trapezoidal slopes
  for (const sign of [1, -1] as const) {
    const uAxis = ridgeAlongWidth
      ? new THREE.Vector3(sign, 0, 0)
      : new THREE.Vector3(0, 0, sign)
    const vRaw = ridgeAlongWidth
      ? new THREE.Vector3(0, eaveOuterY - ridgeY, sign * eaveOuter)
      : new THREE.Vector3(sign * eaveOuter, eaveOuterY - ridgeY, 0)
    const f = frame(new THREE.Vector3(0, ridgeY, 0), uAxis, vRaw)
    out.push({
      id: sign === 1 ? 'main-a' : 'main-b',
      label: sign === 1 ? 'Main slope A' : 'Main slope B',
      ...f,
      uHalfLen: halfRidgeShort,
      vLen: slopeLen,
      shape: 'trapezoid',
      uHalfLenBottom: halfRidgeLong
    })
  }
  // Two triangular end slopes. The end slope's pitch is STEEPER than the
  // main slope's `pitch` (its horizontal run is just `inset + oh`, not
  // `span/2 + oh`), so its slope length comes out of vRaw.length() inside
  // `frame(...)` — don't override it with a `pitch`-based formula.
  const apexHorizRun = (ridgeLen / 2 + oh) - halfRidgeShort   // inset + oh
  for (const sign of [1, -1] as const) {
    // End "ridge" is the single ridge-end point. We treat it as a degenerate
    // top edge of length 0. uAxis points along the end-eave.
    const uAxis = ridgeAlongWidth
      ? new THREE.Vector3(0, 0, -sign)
      : new THREE.Vector3(-sign, 0, 0)
    const vRaw = ridgeAlongWidth
      ? new THREE.Vector3(sign * apexHorizRun, eaveOuterY - ridgeY, 0)
      : new THREE.Vector3(0, eaveOuterY - ridgeY, sign * apexHorizRun)
    const origin = ridgeAlongWidth
      ? new THREE.Vector3(sign * halfRidgeShort, ridgeY, 0)
      : new THREE.Vector3(0, ridgeY, sign * halfRidgeShort)
    const f = frame(origin, uAxis, vRaw)
    out.push({
      id: sign === 1 ? 'end-a' : 'end-b',
      label: sign === 1 ? 'End slope A' : 'End slope B',
      ...f,                                  // includes the CORRECT vLen
      uHalfLen: 0.01,                        // degenerate top edge
      shape: 'triangle',
      uHalfLenBottom: span / 2 + oh
    })
  }
  return out
}

function gambrelSlopes(b: Building): RoofSlope[] {
  // 4 sub-slopes: lower (steep) and upper (shallow) on each side.
  const w = b.width, d = b.depth, eh = b.height
  const pitchLower = (b.pitchDeg * Math.PI) / 180
  const pitchUpper = (gambrelUpperPitchOf(b) * Math.PI) / 180
  const oh = b.overhang
  const ridgeAlongWidth = b.ridgeAxis === 'width'
  const span = ridgeAlongWidth ? d : w
  const ridgeLen = ridgeAlongWidth ? w : d
  const halfRidge = ridgeLen / 2 + oh
  // Cross-section, going from outer eave (z=±span/2) inward to the centre:
  //   • LOWER (steep) slope: outer eave → break point.
  //     z-extent = (span/2 − breakX), pitch = pitchLower
  //   • UPPER (shallow) slope: break point → ridge at centre.
  //     z-extent = breakX, pitch = pitchUpper
  // breakX is the absolute z-position of the break point (and breakFrac is the
  // fraction of (span/2) — small breakFrac = break near centre = small upper +
  // big lower; large breakFrac = break near eave = big upper + small lower).
  const breakFrac = gambrelBreakOf(b)
  const breakX = (span / 2) * breakFrac
  const lowerHorizRun = (span / 2) - breakX
  const upperHorizRun = breakX
  const lowerRise = lowerHorizRun * Math.tan(pitchLower)
  const upperRise = upperHorizRun * Math.tan(pitchUpper)
  const breakY = eh + lowerRise                 // height at the break point
  const ridgeY = breakY + upperRise             // ridge height
  const eaveOuterY = eh - oh * Math.tan(pitchLower)
  const out: RoofSlope[] = []
  for (const sign of [1, -1] as const) {
    const uAxis = ridgeAlongWidth
      ? new THREE.Vector3(sign, 0, 0)
      : new THREE.Vector3(0, 0, sign)
    // UPPER (shallow) slope: ridge (origin) → break point.
    const vRawU = ridgeAlongWidth
      ? new THREE.Vector3(0, breakY - ridgeY, sign * upperHorizRun)
      : new THREE.Vector3(sign * upperHorizRun, breakY - ridgeY, 0)
    const fU = frame(new THREE.Vector3(0, ridgeY, 0), uAxis, vRawU)
    out.push({
      id: sign === 1 ? 'upper-a' : 'upper-b',
      label: sign === 1 ? 'Upper A (shallow)' : 'Upper B (shallow)',
      ...fU,                                    // includes the CORRECT vLen
      uHalfLen: halfRidge,
      shape: 'rectangle',
      uHalfLenBottom: halfRidge
    })
    // LOWER (steep) slope: break point (origin) → outer eave (with overhang).
    const breakOrigin = ridgeAlongWidth
      ? new THREE.Vector3(0, breakY, sign * breakX)
      : new THREE.Vector3(sign * breakX, breakY, 0)
    const vRawL = ridgeAlongWidth
      ? new THREE.Vector3(0, eaveOuterY - breakY, sign * (lowerHorizRun + oh))
      : new THREE.Vector3(sign * (lowerHorizRun + oh), eaveOuterY - breakY, 0)
    const fL = frame(breakOrigin, uAxis, vRawL)
    out.push({
      id: sign === 1 ? 'lower-a' : 'lower-b',
      label: sign === 1 ? 'Lower A (steep)' : 'Lower B (steep)',
      ...fL,
      uHalfLen: halfRidge,
      shape: 'rectangle',
      uHalfLenBottom: halfRidge
    })
  }
  return out
}

const dispatch: Record<RoofType, (b: Building) => RoofSlope[]> = {
  flat: flatSlopes,
  gable: gableSlopes,
  hip: hipSlopes,
  gambrel: gambrelSlopes,
  skillion: skillionSlopes,
  saltbox: saltboxSlopes,
  butterfly: butterflySlopes
}

// ───── Balcony faces (apartments only) ───────────────────────────────────
//
// For each balcony × floor pair we generate a vertical "slope" representing
// the outer railing of the balcony — the surface panels actually mount on.
// Using the existing RoofSlope shape lets panels.ts / shading.ts / power.ts
// reuse all of their slope-aware code paths unchanged.
//
// Slope-local convention matches the rest of the file:
//   • origin  = midpoint of the TOP edge of the rail face
//   • uAxis   = horizontal along the face
//   • vAxis   = straight down to the rail base
//   • normal  = outward (horizontal, away from the building)

interface BalconyFaceGeom {
  /** Local axis basis of the building face the balcony hangs off. */
  uAxis: THREE.Vector3       // along the face
  outward: THREE.Vector3     // outward normal of the face
  faceCentre: THREE.Vector3  // building-local centre point of the face at y=0
  faceLen: number            // total length of the face along uAxis
}

// IMPORTANT: the (uAxis, +Y, outward) basis MUST be right-handed for
// rendering — `THREE.Quaternion.setFromRotationMatrix` silently collapses to
// the identity quaternion on a left-handed basis (its algorithm assumes a
// proper rotation), which made the ±X balcony slabs come out axis-aligned
// instead of rotated onto the face. The uAxis values below are chosen so
// `uAxis × (0,1,0) = outward` on every face.
export function balconyFaceGeom(b: Building, side: BalconySide): BalconyFaceGeom {
  const w = b.width, d = b.depth
  switch (side) {
    case '+x': return {
      uAxis: new THREE.Vector3(0, 0, -1),
      outward: new THREE.Vector3(1, 0, 0),
      faceCentre: new THREE.Vector3(w / 2, 0, 0),
      faceLen: d
    }
    case '-x': return {
      uAxis: new THREE.Vector3(0, 0, 1),
      outward: new THREE.Vector3(-1, 0, 0),
      faceCentre: new THREE.Vector3(-w / 2, 0, 0),
      faceLen: d
    }
    case '+z': return {
      uAxis: new THREE.Vector3(1, 0, 0),
      outward: new THREE.Vector3(0, 0, 1),
      faceCentre: new THREE.Vector3(0, 0, d / 2),
      faceLen: w
    }
    case '-z': return {
      uAxis: new THREE.Vector3(-1, 0, 0),
      outward: new THREE.Vector3(0, 0, -1),
      faceCentre: new THREE.Vector3(0, 0, -d / 2),
      faceLen: w
    }
  }
}

const SIDE_LABEL: Record<BalconySide, string> = {
  '+x': 'East',
  '-x': 'West',
  '+z': 'North',
  '-z': 'South'
}

// Note: the directional labels above are LOCAL to the building's footprint
// (+x = "east face", etc.) — they ignore the building's own yaw and the
// scene's northOffset. They're just for UI orientation hints; the actual
// compass bearing is computed from the rotated slope normal at yield time.

function balconySlopes(b: Building): RoofSlope[] {
  if (!isApartment(b) || !b.balconies?.length) return []
  const out: RoofSlope[] = []
  const floors = apartmentFloors(b)
  const fh = apartmentFloorHeight(b)
  for (const bal of b.balconies) {
    const geom = balconyFaceGeom(b, bal.side)
    const widthFrac = Math.max(0.05, Math.min(1, bal.widthFrac))
    const halfWidth = (geom.faceLen * widthFrac) / 2
    // Keep the balcony fully on the face: clamp the centre offset so the
    // rectangle never extends past either end of the face.
    const offsetMax = geom.faceLen / 2 - halfWidth
    const offsetU = Math.max(-offsetMax, Math.min(offsetMax, (bal.offsetUFrac ?? 0) * (geom.faceLen / 2)))
    const depth = Math.max(0.4, bal.depth)
    const railH = Math.max(0.4, bal.railHeight)
    const allFloors = !bal.floors || bal.floors.length === 0
    for (let f = 0; f < floors; f++) {
      if (!allFloors && !bal.floors!.includes(f)) continue
      const floorY = f * fh                 // top of this floor's slab (balcony floor level)
      const topY = floorY + railH          // top edge of the rail face
      // Build origin = midpoint of the top edge of the rail face, at distance
      // `depth` out from the building wall.
      const along = geom.uAxis.clone().multiplyScalar(offsetU)
      const out_ = geom.outward.clone().multiplyScalar(depth)
      const origin = geom.faceCentre.clone().add(along).add(out_)
      origin.y = topY
      // Build the slope frame directly instead of going through frame() —
      // we already know the outward normal, and frame() computes normal
      // from u × v which would point INWARD for two of the four faces.
      // (u, n=outward, v=down) is right-handed by construction with the
      // right-handed face basis chosen in balconyFaceGeom.
      out.push({
        id: `bal-${bal.id}-f${f}`,
        label: `Balcony ${SIDE_LABEL[bal.side]} · F${f + 1}`,
        origin,
        uAxis: geom.uAxis.clone(),
        vAxis: new THREE.Vector3(0, -1, 0),
        normal: geom.outward.clone(),
        uHalfLen: halfWidth,
        vLen: railH,
        shape: 'rectangle',
        uHalfLenBottom: halfWidth
      })
    }
  }
  return out
}

export function roofSlopes(b: Building): RoofSlope[] {
  // Apartments have a flat top; the existing flat-roof slope generator works
  // as-is. On top of that, every balcony × floor contributes one vertical
  // face slope so panels can be mounted on the rail.
  if (isApartment(b)) {
    // Sync derived height so flatSlopes() puts the slab at the right Y.
    const synced: Building = { ...b, height: apartmentTotalHeight(b) }
    return [...flatSlopes(synced), ...balconySlopes(synced)]
  }
  const fn = dispatch[b.roofType] ?? gableSlopes
  return fn(b)
}
