import * as THREE from 'three'

// Discrete lighting ramp for MeshToonMaterial — 4 hard bands give the classic
// cel look (deep shadow → mid → light → highlight). Nearest-filter so the
// transitions stay sharp. Single shared instance across every toon material.
const ramp = new Uint8Array([0, 110, 190, 255])
export const toonGradient = new THREE.DataTexture(ramp, ramp.length, 1, THREE.RedFormat)
toonGradient.needsUpdate = true
toonGradient.minFilter = THREE.NearestFilter
toonGradient.magFilter = THREE.NearestFilter
