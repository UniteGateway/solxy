import SunCalc from 'suncalc'
import * as THREE from 'three'

export interface SunInfo {
  altitude: number // radians, 0 = horizon, pi/2 = zenith
  azimuth: number // radians, SunCalc: 0 = south, measured westward
  position: THREE.Vector3 // unit vector pointing from origin toward sun
  isUp: boolean
}

/**
 * Compute sun direction in scene coordinates.
 * Convention: +Y up, +Z = north (so sun travels through +X = east at sunrise).
 * northOffset is the real compass bearing (clockwise from true north) that the
 * scene's +Z axis represents. Set to 0 if your model is already north-aligned;
 * set to e.g. 90° if you placed your buildings such that the model's "north"
 * actually faces east in the real world.
 */
export function computeSun(
  date: Date,
  lat: number,
  lng: number,
  northOffsetDeg = 0
): SunInfo {
  const { altitude, azimuth } = SunCalc.getPosition(date, lat, lng)

  // SunCalc azimuth: 0 = south, positive westward.
  // Convert to compass bearing (0 = north, clockwise) then to scene yaw.
  // Scene yaw is the bearing relative to the scene's +Z (which represents
  // real compass bearing = northOffsetDeg).
  const bearing = azimuth + Math.PI // 0 = north, increasing clockwise (east)
  const yaw = bearing - (northOffsetDeg * Math.PI) / 180

  const r = Math.cos(altitude)
  // +X = west, +Z = north. With default Three.js +Y up, this makes E appear on
  // the right and W on the left in normal map-style camera views.
  const x = -r * Math.sin(yaw)
  const z = r * Math.cos(yaw)
  const y = Math.sin(altitude)

  return {
    altitude,
    azimuth,
    position: new THREE.Vector3(x, y, z).normalize(),
    isUp: altitude > 0
  }
}
