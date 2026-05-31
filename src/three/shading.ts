import * as THREE from 'three'
import type { Building } from '../stores/scene'
import { computeSun } from './sun'
import { roofSlopes, ROOF_THICKNESS } from './roofs'

// One building to score, plus the optional subset of its slopes to score.
// `groundDrop` mirrors the per-building drop applied at render time so the
// heatmap mesh sits flush with the actual roof in the scene. `owner` is a
// short tag ("house" / "garage") that's threaded through the per-slope
// aggregates so power.ts can match each score back to its panel array.
export interface ShadingTarget {
  building: Building
  groundDrop: number
  owner: string
  slopeIds?: Set<string>  // when present, only these slope ids are scored
}

export interface ShadingOptions {
  targets: ShadingTarget[]
  obstacles: THREE.Object3D[]
  latitude: number
  longitude: number
  northOffset: number
  year?: number
  cellSize?: number
  daysPerYear?: number
  hourStep?: number
}

export interface SlopeShadingScore {
  owner: string       // 'house' | 'garage' | …
  slopeId: string     // matches RoofSlope.id
  avgScore: number    // 0..1, mean across cells (0 = always shaded, 1 = full sun)
  cellCount: number
}

export interface ShadingResult {
  mesh: THREE.Group
  cellCount: number
  durationMs: number
  perSlope: SlopeShadingScore[]
}

interface Patch {
  corners: THREE.Vector3[]  // 4 world-space corners (A, B=along-ridge, C, D=down-slope)
  normal: THREE.Vector3
  liftSlab: boolean         // mirrors RoofSlope.liftSlab — slab sits ABOVE the plane
  owner: string             // building tag, threaded into the per-slope aggregate
  slopeId: string           // slope.id, ditto
}

// Map a building-local point (with optional vertical drop) into world XZ.
function toWorld(b: Building, local: THREE.Vector3, dy: number): THREE.Vector3 {
  const r = (b.rotationY * Math.PI) / 180
  const c = Math.cos(r), s = Math.sin(r)
  return new THREE.Vector3(
    local.x * c + local.z * s + b.x,
    local.y + dy,
    -local.x * s + local.z * c + b.z
  )
}

// Rotate a building-local direction (no translation, no drop) into world.
// Needed for slope normals so the raycast direction & heatmap lift point
// in the correct world-space direction once the building is rotated.
function rotateDir(b: Building, dir: THREE.Vector3): THREE.Vector3 {
  const r = (b.rotationY * Math.PI) / 180
  const c = Math.cos(r), s = Math.sin(r)
  return new THREE.Vector3(
    dir.x * c + dir.z * s,
    dir.y,
    -dir.x * s + dir.z * c
  )
}

// Build one Patch per slope of the building (works for every roof type via
// `roofSlopes`). The 4 patch corners are: top-left, top-right, bottom-right,
// bottom-left in slope-local frame, then transformed to world. When
// `slopeIds` is provided, slopes not in the set are skipped.
function patchesFor(b: Building, dy: number, owner: string, slopeIds?: Set<string>): Patch[] {
  const out: Patch[] = []
  for (const slope of roofSlopes(b)) {
    if (slopeIds && !slopeIds.has(slope.id)) continue
    if (slope.uHalfLen <= 0.001 && (slope.uHalfLenBottom ?? 0) <= 0.001) continue
    const u1 = slope.uHalfLen
    const u2 = slope.uHalfLenBottom ?? slope.uHalfLen
    const v0 = slope.centered ? -slope.vLen / 2 : 0
    const v1 = slope.centered ? +slope.vLen / 2 : slope.vLen
    // Slope-local corners in (u, n=0, v) coords.
    const slopeLocal = [
      new THREE.Vector3(-u1, 0, v0),
      new THREE.Vector3(+u1, 0, v0),
      new THREE.Vector3(+u2, 0, v1),
      new THREE.Vector3(-u2, 0, v1)
    ]
    // Map slope-local → building-local via the (u, n, v) basis.
    const basis = new THREE.Matrix4().makeBasis(slope.uAxis, slope.normal, slope.vAxis)
    const buildingLocal = slopeLocal.map(p => p.applyMatrix4(basis).add(slope.origin))
    const worldCorners = buildingLocal.map(p => toWorld(b, p, dy))
    // Rotate the slope normal into world space so the raycaster (origin /
    // direction) and the heatmap mesh's lift offset are correct for any
    // building rotation.
    out.push({
      corners: worldCorners,
      normal: rotateDir(b, slope.normal),
      liftSlab: !!slope.liftSlab,
      owner,
      slopeId: slope.id
    })
  }
  return out
}

function scoreToColor(s: number): THREE.Color {
  // 0 → red, 0.5 → amber, 1 → green; gamma-ish smoothstep
  const t = Math.max(0, Math.min(1, s))
  const r = t < 0.5 ? 1.0 : 1.0 - (t - 0.5) * 2 * 0.85
  const g = t < 0.5 ? t * 2 * 0.85 : 0.85
  const b = 0.15
  return new THREE.Color(r, g, b)
}

function buildHeatmapMesh(patch: Patch, scores: number[], nu: number, nv: number): THREE.Mesh {
  const A = patch.corners[0]
  const u = patch.corners[1].clone().sub(A)
  const v = patch.corners[3].clone().sub(A)
  // Lift the heatmap mesh just above the slab's TOP face. For lifted slabs
  // (flat / skillion / butterfly) that's the slope plane + ROOF_THICKNESS;
  // otherwise the slab top is on the plane.
  const slabLift = patch.liftSlab ? ROOF_THICKNESS : 0
  const offset = patch.normal.clone().multiplyScalar(slabLift + 0.025)

  const positions: number[] = []
  const colors: number[] = []
  const indices: number[] = []
  let vi = 0
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const score = scores[j * nu + i]
      const c = scoreToColor(score)
      const u0 = i / nu, u1 = (i + 1) / nu
      const v0 = j / nv, v1 = (j + 1) / nv
      const corners = [
        A.clone().add(u.clone().multiplyScalar(u0)).add(v.clone().multiplyScalar(v0)).add(offset),
        A.clone().add(u.clone().multiplyScalar(u1)).add(v.clone().multiplyScalar(v0)).add(offset),
        A.clone().add(u.clone().multiplyScalar(u1)).add(v.clone().multiplyScalar(v1)).add(offset),
        A.clone().add(u.clone().multiplyScalar(u0)).add(v.clone().multiplyScalar(v1)).add(offset)
      ]
      for (const p of corners) positions.push(p.x, p.y, p.z)
      for (let k = 0; k < 4; k++) colors.push(c.r, c.g, c.b)
      indices.push(vi, vi + 1, vi + 2, vi, vi + 2, vi + 3)
      vi += 4
    }
  }

  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geom.setIndex(indices)
  geom.computeVertexNormals()

  const mat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.92
  })
  return new THREE.Mesh(geom, mat)
}

export function computeShading(opts: ShadingOptions): ShadingResult {
  const t0 = performance.now()
  const cellSize = opts.cellSize ?? 0.4
  const days = opts.daysPerYear ?? 12
  const hourStep = opts.hourStep ?? 0.5
  const year = opts.year ?? new Date().getFullYear()

  // Pre-compute sun directions for the sample grid
  const sunDirs: { dir: THREE.Vector3 }[] = []
  for (let dIdx = 0; dIdx < days; dIdx++) {
    const dayOfYear = Math.round(((dIdx + 0.5) / days) * 365)
    const date = new Date(year, 0, 1)
    date.setDate(dayOfYear)
    for (let h = 0; h < 24; h += hourStep) {
      const hh = Math.floor(h)
      const mm = Math.floor((h - hh) * 60)
      date.setHours(hh, mm, 0, 0)
      const info = computeSun(date, opts.latitude, opts.longitude, opts.northOffset)
      if (!info.isUp) continue
      sunDirs.push({ dir: info.position.clone().normalize() })
    }
  }

  const raycaster = new THREE.Raycaster()
  raycaster.far = 200
  const group = new THREE.Group()
  let totalCells = 0

  // Aggregate every patch from every requested (building, slopeIds) pair
  // and run the same scoring loop on each.
  const allPatches: Patch[] = []
  for (const t of opts.targets) {
    allPatches.push(...patchesFor(t.building, t.groundDrop, t.owner, t.slopeIds))
  }

  const perSlope: SlopeShadingScore[] = []

  for (const patch of allPatches) {
    const u = patch.corners[1].clone().sub(patch.corners[0])
    const v = patch.corners[3].clone().sub(patch.corners[0])
    const nu = Math.max(2, Math.round(u.length() / cellSize))
    const nv = Math.max(2, Math.round(v.length() / cellSize))
    const scores = new Float32Array(nu * nv)

    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        const tu = (i + 0.5) / nu
        const tv = (j + 0.5) / nv
        const center = patch.corners[0].clone()
          .add(u.clone().multiplyScalar(tu))
          .add(v.clone().multiplyScalar(tv))
        // Cast from just above the slab's TOP face so we don't immediately
        // self-hit the building we're scoring.
        const slabLift = patch.liftSlab ? ROOF_THICKNESS : 0
        const origin = center.clone().add(patch.normal.clone().multiplyScalar(slabLift + 0.05))

        let lit = 0
        let max = 0
        for (const s of sunDirs) {
          const cosInc = patch.normal.dot(s.dir)
          if (cosInc <= 0) continue
          max += cosInc
          raycaster.set(origin, s.dir)
          const hits = raycaster.intersectObjects(opts.obstacles, true)
          if (hits.length === 0) lit += cosInc
        }
        scores[j * nu + i] = max > 0 ? lit / max : 0
      }
    }

    group.add(buildHeatmapMesh(patch, Array.from(scores), nu, nv))
    totalCells += nu * nv

    // Aggregate the cell scores into a single per-slope number that
    // power.ts can use as the "fraction of available irradiance that
    // reaches this surface". Plain mean across cells — cells are
    // ~uniform area so weighting adds nothing here.
    let sum = 0
    for (const s of scores) sum += s
    perSlope.push({
      owner: patch.owner,
      slopeId: patch.slopeId,
      avgScore: scores.length ? sum / scores.length : 0,
      cellCount: scores.length
    })
  }

  return {
    mesh: group,
    cellCount: totalCells,
    durationMs: performance.now() - t0,
    perSlope
  }
}

export function disposeHeatmap(group: THREE.Group): void {
  group.traverse((o) => {
    const m = o as THREE.Mesh
    if ((m as any).geometry) (m as any).geometry.dispose()
    if ((m as any).material) {
      const mat = (m as any).material
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose())
      else mat.dispose()
    }
  })
}
