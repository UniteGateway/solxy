import * as THREE from 'three'
import type { Building } from '../stores/scene'
import { type RoofSlope, ROOF_THICKNESS } from './roofs'
import { toonGradient } from './toon'
import { registerMat, getMat } from './materials'

export interface PanelArrayConfig {
  enabled: boolean
  panelWidth: number   // m, along the slope's u-axis (top edge)
  panelHeight: number  // m, along the slope's v-axis (top → far edge)
  rows: number         // group rows down v
  cols: number         // group cols along u
  groupRows: number    // panels per group along v
  groupCols: number    // panels per group along u
  panelGap: number     // gap between panels inside a group
  groupGap: number     // gap between groups
  offsetU: number      // shift array along u
  offsetV: number      // shift array along v (from top edge)
  rotX: number         // per-group tilt (deg, around panel-local u)
  rotY: number         // per-group yaw  (deg, around panel-local normal)
  rotZ: number         // per-group roll (deg, around panel-local v)
  pivotX: number       // pivot offset along panel-local u (m)
  pivotY: number       // pivot offset along panel-local normal (m)
  pivotZ: number       // pivot offset along panel-local v (m)
  mountLift: number    // extra lift above the roof plane (m), for scaffolding
}

// Both shading variants registered for runtime swapping; only the active one
// is used at any time. Standard variant brings back metalness for the
// non-toon look.
registerMat('panel',
  new THREE.MeshToonMaterial({ color: 0x3a5278, gradientMap: toonGradient }),
  new THREE.MeshStandardMaterial({ color: 0x3a5278, roughness: 0.6, metalness: 0.15 }))
registerMat('panelFrame',
  new THREE.MeshToonMaterial({ color: 0xb8b8bc, gradientMap: toonGradient }),
  new THREE.MeshStandardMaterial({ color: 0xb8b8bc, roughness: 0.55, metalness: 0.5 }))

const PANEL_THICKNESS = 0.04
const FRAME_LIFT = 0.06 // raise array slightly off the roof to avoid z-fighting

export function buildPanelArray(b: Building, slope: RoofSlope, cfg: PanelArrayConfig): THREE.Group {
  const group = new THREE.Group()
  if (!cfg.enabled) return group
  layArray(group, slope, cfg)
  group.position.set(b.x, 0, b.z)
  group.rotation.y = (b.rotationY * Math.PI) / 180
  return group
}

function layArray(parent: THREE.Group, f: RoofSlope, cfg: PanelArrayConfig): void {
  const flatTop = !!f.centered
  const groupU = cfg.groupCols * cfg.panelWidth + (cfg.groupCols - 1) * cfg.panelGap
  const groupV = cfg.groupRows * cfg.panelHeight + (cfg.groupRows - 1) * cfg.panelGap
  // Yaw rotates each group in the slope plane, so the GRID slot it occupies
  // must rotate with it — otherwise a group rotated 90° still claims the
  // unrotated u-extent and we get huge gaps between rotated panels.
  const yawRad = (cfg.rotY * Math.PI) / 180
  const cosY = Math.abs(Math.cos(yawRad))
  const sinY = Math.abs(Math.sin(yawRad))
  const slotU = cosY * groupU + sinY * groupV
  const slotV = sinY * groupU + cosY * groupV
  const arrayU = cfg.cols * slotU + (cfg.cols - 1) * cfg.groupGap
  const startU = -arrayU / 2 + cfg.offsetU
  const startV = (flatTop ? -cfg.rows * slotV / 2 - (cfg.rows - 1) * cfg.groupGap / 2 + cfg.offsetV : cfg.offsetV)

  // Basis matrix mapping group-local (x=u, y=normal, z=v) into building-local space.
  const basis = new THREE.Matrix4().makeBasis(f.uAxis, f.normal, f.vAxis)
  const baseQuat = new THREE.Quaternion().setFromRotationMatrix(basis)

  // User-defined rotation: intrinsic YXZ — yaw (rotY) is applied first around
  // panel-local Y (normal), then tilt (rotX) around the yawed panel's X
  // (its width axis), then roll (rotZ) around the yawed-and-tilted Z (its
  // height axis). Order chosen so the middle rotation is rotX rather than
  // rotY — gimbal lock now requires rotX = ±90° (vertical panel) instead of
  // rotY = ±90° (a common yaw value for pitched roofs).
  const userQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(
    (cfg.rotX * Math.PI) / 180,
    (cfg.rotY * Math.PI) / 180,
    (cfg.rotZ * Math.PI) / 180,
    'YXZ'
  ))
  // Final group orientation: rotate in panel-local first, then place on the roof.
  const finalQuat = baseQuat.clone().multiply(userQuat)

  // Rotation pivot offset: rotating around (pivotX, pivotY, pivotZ) in
  // panel-local space is equivalent to standard rotation through the origin
  // plus a translation of (Pl - userQuat·Pl), then transformed to building-
  // local via baseQuat.
  const pivotPL = new THREE.Vector3(cfg.pivotX, cfg.pivotY, cfg.pivotZ)
  const pivotAdjBL = pivotPL.clone()
    .sub(pivotPL.clone().applyQuaternion(userQuat))
    .applyQuaternion(baseQuat)

  // Lift the group along the slope normal so the lowest panel corner clears
  // the roof. Project each rotated corner onto the slope normal and find the
  // most-negative projection.
  const halfU = groupU / 2
  const halfV = groupV / 2
  const yLow = -0.01                          // bottom of backing plate
  const yHigh = PANEL_THICKNESS + 0.024       // top of panel face
  const localCorners: THREE.Vector3[] = []
  for (const sx of [-halfU, halfU]) {
    for (const sy of [yLow, yHigh]) {
      for (const sz of [-halfV, halfV]) {
        localCorners.push(new THREE.Vector3(sx, sy, sz))
      }
    }
  }
  let minProj = Infinity
  for (const c of localCorners) {
    const r = c.clone().applyQuaternion(finalQuat)
    const p = r.dot(f.normal)
    if (p < minProj) minProj = p
  }
  // When the slab is lifted ON TOP of the slope plane (flat / skillion /
  // butterfly), panels need an extra ROOF_THICKNESS lift to ride on its
  // top face. Other pitched slopes have their slab top ON the plane, so
  // panels just need the small visual FRAME_LIFT clearance.
  const slabLift = f.liftSlab ? ROOF_THICKNESS : 0
  // mountLift simulates user-built scaffolding/standoffs between the roof
  // and the panels — applied uniformly to every group in this array.
  const lift = slabLift + FRAME_LIFT + Math.max(0, -minProj) + Math.max(0, cfg.mountLift)

  for (let gi = 0; gi < cfg.cols; gi++) {
    for (let gj = 0; gj < cfg.rows; gj++) {
      const u0 = startU + gi * (slotU + cfg.groupGap)
      const v0 = startV + gj * (slotV + cfg.groupGap)
      const cu = u0 + slotU / 2
      const cv = v0 + slotV / 2

      const center = f.origin.clone()
        .add(f.uAxis.clone().multiplyScalar(cu))
        .add(f.vAxis.clone().multiplyScalar(cv))
        .add(f.normal.clone().multiplyScalar(lift))
        .add(pivotAdjBL)

      const groupMesh = new THREE.Group()
      groupMesh.position.copy(center)
      groupMesh.quaternion.copy(finalQuat)

      // Backing frame plate, slightly larger than the panel cluster.
      const pad = 0.04
      const back = new THREE.Mesh(
        new THREE.BoxGeometry(groupU + pad * 2, 0.02, groupV + pad * 2),
        getMat('panelFrame')
      )
      back.position.set(0, 0, 0)
      back.castShadow = true
      back.receiveShadow = true
      back.userData.matKey = 'panelFrame'
      groupMesh.add(back)

      for (let pi = 0; pi < cfg.groupCols; pi++) {
        for (let pj = 0; pj < cfg.groupRows; pj++) {
          const pu = -groupU / 2 + pi * (cfg.panelWidth + cfg.panelGap) + cfg.panelWidth / 2
          const pv = -groupV / 2 + pj * (cfg.panelHeight + cfg.panelGap) + cfg.panelHeight / 2
          const panel = new THREE.Mesh(
            new THREE.BoxGeometry(cfg.panelWidth, PANEL_THICKNESS, cfg.panelHeight),
            getMat('panel')
          )
          panel.position.set(pu, PANEL_THICKNESS / 2 + 0.012, pv)
          panel.castShadow = true
          panel.receiveShadow = true
          panel.userData.matKey = 'panel'
          groupMesh.add(panel)
        }
      }
      parent.add(groupMesh)
    }
  }
}

export function disposePanelArray(group: THREE.Group): void {
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose()
      // Materials are shared module-level — do not dispose.
    }
  })
}

export function buildPanelRays(
  b: Building,
  slope: RoofSlope,
  cfg: PanelArrayConfig,
  sunDir: THREE.Vector3,
  sunIsUp: boolean
): THREE.Group {
  const group = new THREE.Group()
  if (!cfg.enabled || !sunIsUp) return group
  const f = slope
  const flatTop = !!slope.centered

  const groupU = cfg.groupCols * cfg.panelWidth + (cfg.groupCols - 1) * cfg.panelGap
  const groupV = cfg.groupRows * cfg.panelHeight + (cfg.groupRows - 1) * cfg.panelGap
  // Match layArray's yaw-aware grid spacing so the rays stay attached to panels.
  const yawRad = (cfg.rotY * Math.PI) / 180
  const cosY = Math.abs(Math.cos(yawRad))
  const sinY = Math.abs(Math.sin(yawRad))
  const slotU = cosY * groupU + sinY * groupV
  const slotV = sinY * groupU + cosY * groupV
  const arrayU = cfg.cols * slotU + (cfg.cols - 1) * cfg.groupGap
  const startU = -arrayU / 2 + cfg.offsetU
  const startV = (flatTop ? -cfg.rows * slotV / 2 - (cfg.rows - 1) * cfg.groupGap / 2 + cfg.offsetV : cfg.offsetV)

  const basis = new THREE.Matrix4().makeBasis(f.uAxis, f.normal, f.vAxis)
  const baseQuat = new THREE.Quaternion().setFromRotationMatrix(basis)
  // Must match the order used in buildPanelArray above (YXZ).
  const userQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(
    (cfg.rotX * Math.PI) / 180,
    (cfg.rotY * Math.PI) / 180,
    (cfg.rotZ * Math.PI) / 180,
    'YXZ'
  ))
  const finalQuat = baseQuat.clone().multiply(userQuat)

  const pivotPL = new THREE.Vector3(cfg.pivotX, cfg.pivotY, cfg.pivotZ)
  const pivotAdjBL = pivotPL.clone()
    .sub(pivotPL.clone().applyQuaternion(userQuat))
    .applyQuaternion(baseQuat)

  const halfU = groupU / 2
  const halfV = groupV / 2
  const yLow = -0.01
  const yHigh = PANEL_THICKNESS + 0.024
  let minProj = Infinity
  for (const sx of [-halfU, halfU]) {
    for (const sy of [yLow, yHigh]) {
      for (const sz of [-halfV, halfV]) {
        const r = new THREE.Vector3(sx, sy, sz).applyQuaternion(finalQuat)
        const p = r.dot(f.normal)
        if (p < minProj) minProj = p
      }
    }
  }
  // When the slab is lifted ON TOP of the slope plane (flat / skillion /
  // butterfly), panels need an extra ROOF_THICKNESS lift to ride on its
  // top face. Other pitched slopes have their slab top ON the plane, so
  // panels just need the small visual FRAME_LIFT clearance.
  const slabLift = f.liftSlab ? ROOF_THICKNESS : 0
  // mountLift simulates user-built scaffolding/standoffs between the roof
  // and the panels — applied uniformly to every group in this array.
  const lift = slabLift + FRAME_LIFT + Math.max(0, -minProj) + Math.max(0, cfg.mountLift)

  const bldQuat = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0), (b.rotationY * Math.PI) / 180
  )
  const bldPos = new THREE.Vector3(b.x, 0, b.z)

  // Panel face normal in world space → cosine of incidence with the sun.
  // We only render rays for panels whose face is actually catching light
  // (cosInc > 0). Panels whose normal points away from the sun get
  // nothing — drawing rays on them is misleading because no direct
  // sunlight reaches that surface.
  const panelNormalWorld = new THREE.Vector3(0, 1, 0)
    .applyQuaternion(finalQuat)
    .applyQuaternion(bldQuat)
  const cosInc = panelNormalWorld.dot(sunDir)
  if (cosInc <= 0) return group

  // Color: bright orange when more perpendicular to sun.
  const t = Math.max(0, Math.min(1, cosInc))
  const color = new THREE.Color(1.0, 0.42 + 0.45 * t, 0.10 + 0.05 * (1 - t)).getHex()
  const RAY_LEN = 2.5
  const arrowDir = sunDir.clone().negate().normalize()

  for (let gi = 0; gi < cfg.cols; gi++) {
    for (let gj = 0; gj < cfg.rows; gj++) {
      const u0 = startU + gi * (slotU + cfg.groupGap)
      const v0 = startV + gj * (slotV + cfg.groupGap)
      const cu = u0 + slotU / 2
      const cv = v0 + slotV / 2
      const groupCenterBld = f.origin.clone()
        .add(f.uAxis.clone().multiplyScalar(cu))
        .add(f.vAxis.clone().multiplyScalar(cv))
        .add(f.normal.clone().multiplyScalar(lift))
        .add(pivotAdjBL)

      for (let pi = 0; pi < cfg.groupCols; pi++) {
        for (let pj = 0; pj < cfg.groupRows; pj++) {
          const pu = -groupU / 2 + pi * (cfg.panelWidth + cfg.panelGap) + cfg.panelWidth / 2
          const pv = -groupV / 2 + pj * (cfg.panelHeight + cfg.panelGap) + cfg.panelHeight / 2
          // Point on the panel's top face
          const panelLocal = new THREE.Vector3(pu, PANEL_THICKNESS + 0.024, pv)
          const panelBld = panelLocal.clone().applyQuaternion(finalQuat).add(groupCenterBld)
          const panelWorld = panelBld.clone().applyQuaternion(bldQuat).add(bldPos)

          const start = panelWorld.clone().add(sunDir.clone().multiplyScalar(RAY_LEN))
          const arrow = new THREE.ArrowHelper(arrowDir, start, RAY_LEN, color, 0.18, 0.10)
          group.add(arrow)
        }
      }
    }
  }
  // Skip cel outlines on the analytic sun-ray arrows — they should read as
  // overlay graphics, not scene objects.
  group.traverse((obj) => {
    obj.userData.outlineParameters = { visible: false }
  })
  return group
}

export function disposePanelRays(group: THREE.Group): void {
  group.traverse((obj) => {
    const m = obj as THREE.Mesh
    if (m.geometry) m.geometry.dispose()
    if ((m as any).material) {
      const mat = (m as any).material
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose())
      else mat.dispose()
    }
  })
}
