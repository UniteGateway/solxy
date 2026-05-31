import * as THREE from 'three'

// Pair of (toon, standard) variants for a single logical material. Each
// builder defines both up front and tags every mesh it produces with
// userData.matKey = '<key>'. setShadingMode() then swaps the live material
// reference on every tagged mesh in one scene traversal — no geometry
// rebuild needed when the user flips cel shading on/off.

export type ShadingMode = 'toon' | 'standard'

interface MatPair {
  toon: THREE.Material
  standard: THREE.Material
}

const registry = new Map<string, MatPair>()
let activeMode: ShadingMode = 'toon'

export function registerMat(key: string, toon: THREE.Material, standard: THREE.Material): void {
  registry.set(key, { toon, standard })
}

export function getMat(key: string): THREE.Material {
  const pair = registry.get(key)
  if (!pair) throw new Error(`[solix] unknown material key: ${key}`)
  return pair[activeMode]
}

export function getActiveMode(): ShadingMode {
  return activeMode
}

export function setShadingMode(root: THREE.Object3D, mode: ShadingMode): void {
  if (mode === activeMode) return
  activeMode = mode
  root.traverse((obj) => {
    const m = obj as THREE.Mesh
    if (!(m.isMesh || (m as unknown as THREE.InstancedMesh).isInstancedMesh)) return
    const key = m.userData?.matKey
    if (!key) return
    if (Array.isArray(key)) {
      // Multi-material mesh (e.g. butterfly prism): swap each entry against
      // its own registered pair.
      const cur = m.material as THREE.Material[]
      m.material = key.map((k, i) => {
        const pair = registry.get(k)
        return pair ? pair[mode] : cur[i]
      })
    } else {
      const pair = registry.get(key)
      if (pair) m.material = pair[mode]
    }
  })
}
