import * as THREE from 'three'
import type { Building } from '../stores/scene'
import type { RoofSlope } from './roofs'

/**
 * Compute the (rotX, rotZ) Euler angles in degrees that, combined with the
 * user's existing rotY (yaw), best orient a panel group on `slope` so its
 * face normal points at the sun. Only tilt (X) and roll (Z) are derived —
 * yaw stays as the user set it.
 *
 * Math: panels use Three.js Euler order 'YXZ' (intrinsic: yaw first, then
 * tilt on yawed X, then roll on yawed Z). Applying that to panel-local +Y
 * gives:
 *   target.x = −cos(y)·sin(z) + sin(y)·cos(z)·sin(x)
 *   target.y =  cos(z)·cos(x)
 *   target.z =  sin(y)·sin(z) + cos(y)·cos(z)·sin(x)
 *
 * Two linear combinations isolate the unknowns:
 *   A =  sin(y)·target.x + cos(y)·target.z  =  cos(z)·sin(x)
 *   B =  target.y                            =  cos(z)·cos(x)
 *   C = −cos(y)·target.x + sin(y)·target.z  =  sin(z)
 * → z = atan2(C, sqrt(A² + B²)),  x = atan2(A, B).
 */
export function computeSunTrackingRotation(
  b: Building,
  slope: RoofSlope,
  sunDirWorld: THREE.Vector3,
  fixedRotYDeg: number
): { rotX: number; rotZ: number } {
  // baseQuat takes panel-local axes (X=u, Y=normal, Z=v) into building-local.
  const basis = new THREE.Matrix4().makeBasis(slope.uAxis, slope.normal, slope.vAxis)
  const baseQuat = new THREE.Quaternion().setFromRotationMatrix(basis)

  // Building yaw rotates building-local into world.
  const bldQuat = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    (b.rotationY * Math.PI) / 180
  )

  // We want: bldQuat * baseQuat * userQuat * (0,1,0) = sunDirWorld.
  // → userQuat * (0,1,0) = (bldQuat * baseQuat)^-1 * sunDirWorld = target.
  const inv = new THREE.Quaternion()
    .multiplyQuaternions(bldQuat, baseQuat)
    .invert()
  const target = sunDirWorld.clone().applyQuaternion(inv).normalize()

  const beta = (fixedRotYDeg * Math.PI) / 180
  const cy = Math.cos(beta)
  const sy = Math.sin(beta)

  const A = sy * target.x + cy * target.z
  const B = target.y
  const C = Math.max(-1, Math.min(1, -cy * target.x + sy * target.z))

  // cos(z) is non-negative — equivalent to sqrt(1 − C²) for a unit target.
  const cosZ = Math.sqrt(Math.max(0, 1 - C * C))

  const alpha = Math.atan2(A, B)
  const gamma = Math.atan2(C, cosZ)

  return {
    rotX: (alpha * 180) / Math.PI,
    rotZ: (gamma * 180) / Math.PI
  }
}
