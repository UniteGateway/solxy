import * as THREE from 'three'
import { computeSun } from './sun'

const KEY_DAYS = [
  { name: 'summer',  dayOfYear: 172, color: 0xff6a1a }, // Jun 21
  { name: 'equinox', dayOfYear:  80, color: 0xcccccc }, // Mar 20
  { name: 'winter',  dayOfYear: 355, color: 0x4a90e2 }  // Dec 21
]

const SAMPLE_RADIUS = 30
const STEP_HOURS = 1 / 6  // 10 minutes

export interface SunPathOptions {
  latitude: number
  longitude: number
  northOffset: number
  year?: number
}

export function buildSunPaths(opts: SunPathOptions): THREE.Group {
  const group = new THREE.Group()
  const year = opts.year ?? new Date().getFullYear()

  for (const d of KEY_DAYS) {
    const points: THREE.Vector3[] = []
    const date = new Date(year, 0, 1, 0, 0, 0)
    date.setDate(d.dayOfYear)

    for (let h = 0; h <= 24; h += STEP_HOURS) {
      const hh = Math.floor(h)
      const mm = Math.floor((h - hh) * 60)
      date.setHours(hh, mm, 0, 0)
      const info = computeSun(date, opts.latitude, opts.longitude, opts.northOffset)
      if (!info.isUp) continue
      points.push(info.position.clone().multiplyScalar(SAMPLE_RADIUS))
    }
    if (points.length < 2) continue

    const geom = new THREE.BufferGeometry().setFromPoints(points)
    const mat = new THREE.LineBasicMaterial({
      color: d.color,
      transparent: true,
      opacity: 0.85,
      depthWrite: false
    })
    const line = new THREE.Line(geom, mat)
    line.userData.kind = d.name
    group.add(line)
  }

  return group
}

export function disposeSunPaths(group: THREE.Group): void {
  group.traverse((o) => {
    const m = o as THREE.Mesh | THREE.Line
    if ((m as any).geometry) (m as any).geometry.dispose()
    if ((m as any).material) {
      const mat = (m as any).material
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose())
      else mat.dispose()
    }
  })
}
