import * as THREE from 'three'
import type { Building } from '../stores/scene'
import { apartmentFloors, apartmentFloorHeight, apartmentTotalHeight, isApartment } from '../stores/scene'
import { toonGradient } from './toon'
import { registerMat, getMat } from './materials'
import { roofSlopes, type RoofSlope, gambrelBreakOf, gambrelUpperPitchOf, saltboxOffsetOf, hipInsetOf, ROOF_THICKNESS, balconyFaceGeom } from './roofs'

registerMat('wallHouse',
  new THREE.MeshToonMaterial({ color: 0xd9c8a8, gradientMap: toonGradient }),
  new THREE.MeshStandardMaterial({ color: 0xd9c8a8, roughness: 0.9 }))
registerMat('wallGarage',
  new THREE.MeshToonMaterial({ color: 0xc8c0b0, gradientMap: toonGradient }),
  new THREE.MeshStandardMaterial({ color: 0xc8c0b0, roughness: 0.9 }))
registerMat('roofHouse',
  new THREE.MeshToonMaterial({ color: 0x8a4a2a, gradientMap: toonGradient }),
  new THREE.MeshStandardMaterial({ color: 0x8a4a2a, roughness: 0.85 }))
registerMat('roofGarage',
  new THREE.MeshToonMaterial({ color: 0x556070, gradientMap: toonGradient }),
  new THREE.MeshStandardMaterial({ color: 0x556070, roughness: 0.85 }))
registerMat('wallApartment',
  new THREE.MeshToonMaterial({ color: 0xc3cad2, gradientMap: toonGradient }),
  new THREE.MeshStandardMaterial({ color: 0xc3cad2, roughness: 0.9 }))
registerMat('floorBand',
  new THREE.MeshToonMaterial({ color: 0x7d8590, gradientMap: toonGradient }),
  new THREE.MeshStandardMaterial({ color: 0x7d8590, roughness: 0.85 }))
registerMat('balconyRail',
  new THREE.MeshToonMaterial({ color: 0x4a5562, gradientMap: toonGradient }),
  new THREE.MeshStandardMaterial({ color: 0x4a5562, roughness: 0.6, metalness: 0.3 }))

export type BuildingKind = 'house' | 'garage'

// Build a thin solid slab matching a slope (rectangle / trapezoid / triangle).
// The top face lies on the slope plane; the bottom face is offset by
// `-thickness · normal` so the underside is visible.
function buildSlopeSlab(slope: RoofSlope, material: THREE.Material): THREE.Mesh {
  const u1 = slope.uHalfLen
  const u2 = slope.uHalfLenBottom ?? slope.uHalfLen
  // For flat tops the slab spans v ∈ [-vLen/2, +vLen/2] around the origin
  // (matches the centered panel layout); for everything else it spans
  // v ∈ [0, vLen] starting at the top edge / ridge.
  const v0 = slope.centered ? -slope.vLen / 2 : 0
  const v1 = slope.centered ? +slope.vLen / 2 : slope.vLen
  // For roof types whose vertical wall extensions reach the slope plane
  // (flat, skillion, butterfly), lift the slab ON TOP of the plane so the
  // wall tops can't poke through. For other pitched roofs (gable, hip,
  // saltbox, gambrel) keep the slab's TOP on the slope plane so adjacent
  // slabs share their top edges cleanly at hip ridges and the thickness
  // extrudes down — the realistic eave underside.
  const slabTop = slope.liftSlab ? ROOF_THICKNESS : 0
  const slabBot = slabTop - ROOF_THICKNESS
  const top: number[][] = [
    [-u1, slabTop, v0],
    [+u1, slabTop, v0],
    [+u2, slabTop, v1],
    [-u2, slabTop, v1]
  ]
  const bot: number[][] = top.map(([x, , z]) => [x, slabBot, z])
  const verts: number[] = []
  for (const v of top) verts.push(v[0], v[1], v[2])
  for (const v of bot) verts.push(v[0], v[1], v[2])
  const idx: number[] = []
  // top face (CCW from above, normal = +y)
  idx.push(0, 2, 1, 0, 3, 2)
  // bottom face (CCW from below)
  idx.push(4, 5, 6, 4, 6, 7)
  // 4 sides: indices wrap (i, i+1) on top to (i+4, i+1+4) on bottom
  for (let i = 0; i < 4; i++) {
    const a = i, b = (i + 1) % 4
    idx.push(a, a + 4, b + 4)
    idx.push(a, b + 4, b)
  }
  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
  geom.setIndex(idx)
  geom.computeVertexNormals()
  const mesh = new THREE.Mesh(geom, material)
  // Orient slope-local axes (x, y, z) into building-local (uAxis, normal, vAxis).
  const basis = new THREE.Matrix4().makeBasis(slope.uAxis, slope.normal, slope.vAxis)
  mesh.quaternion.setFromRotationMatrix(basis)
  mesh.position.copy(slope.origin)
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

// Filler triangle (gable end, between the rectangular wall top and the
// pitched roof's apex). Used by gable / saltbox / butterfly.
function buildTriangle(verts: [number, number, number][], outwardNormal: THREE.Vector3, material: THREE.Material): THREE.Mesh {
  // Make sure winding produces a normal in `outwardNormal` direction.
  const v0 = new THREE.Vector3(...verts[0])
  const v1 = new THREE.Vector3(...verts[1])
  const v2 = new THREE.Vector3(...verts[2])
  const n = new THREE.Vector3().subVectors(v1, v0).cross(new THREE.Vector3().subVectors(v2, v0))
  const indices = n.dot(outwardNormal) >= 0 ? [0, 1, 2] : [0, 2, 1]
  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(verts.flat(), 3))
  geom.setIndex(indices)
  geom.computeVertexNormals()
  const mesh = new THREE.Mesh(geom, material)
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

export function buildBuilding(b: Building, kind: BuildingKind): THREE.Group {
  if (isApartment(b)) return buildApartment(b)

  const group = new THREE.Group()
  const wallKey = kind === 'house' ? 'wallHouse' : 'wallGarage'
  const roofKey = kind === 'house' ? 'roofHouse' : 'roofGarage'
  const wm = getMat(wallKey)
  const rm = getMat(roofKey)
  const tagWall = (m: THREE.Mesh) => { m.userData.matKey = wallKey }
  const tagRoof = (m: THREE.Mesh) => { m.userData.matKey = roofKey }

  const w = b.width, d = b.depth, eh = b.height

  // Box walls up to eaves height. (Skillion / butterfly might want extra
  // wall extensions above eh; the slabs sit on top of these and the visual
  // gap is small for typical pitches.)
  const walls = new THREE.Mesh(new THREE.BoxGeometry(w, eh, d), wm)
  walls.position.y = eh / 2
  walls.castShadow = true
  walls.receiveShadow = true
  tagWall(walls)
  group.add(walls)

  // For skillion and butterfly we need a wall extension to close the shape.
  if (b.roofType === 'skillion') {
    const pitch = (b.pitchDeg * Math.PI) / 180
    const ridgeAlongWidth = b.ridgeAxis === 'width'
    const span = ridgeAlongWidth ? d : w
    const eaveLen = ridgeAlongWidth ? w : d
    const hi = span * Math.tan(pitch)            // extra height on the high eave
    if (hi > 0) {
      // Triangular wall extensions on the two gable-end sides — fill the
      // wedge between the box top (y=eh) and the slope underneath. The cross-
      // section axis runs −span/2 (low eave) to +span/2 (high eave); the
      // gable-end plane sits at the OTHER axis = ±eaveLen/2.
      const lowS = -span / 2
      const hiS = +span / 2
      for (const sideSign of [1, -1] as const) {
        const gable = ridgeAlongWidth ? sideSign * w / 2 : sideSign * d / 2
        const verts: [number, number, number][] = ridgeAlongWidth
          ? [
              [gable, eh, lowS],
              [gable, eh, hiS],
              [gable, eh + hi, hiS]
            ]
          : [
              [lowS, eh, gable],
              [hiS,  eh, gable],
              [hiS,  eh + hi, gable]
            ]
        const outward = ridgeAlongWidth ? new THREE.Vector3(sideSign, 0, 0) : new THREE.Vector3(0, 0, sideSign)
        const wedge = buildTriangle(verts, outward, wm)
        tagWall(wedge)
        group.add(wedge)
      }
      // Vertical wall on the high-eave side closing the span gap.
      if (ridgeAlongWidth) {
        const ext = new THREE.Mesh(new THREE.BoxGeometry(w, hi, 0.1), wm)
        ext.position.set(0, eh + hi / 2, span / 2 - 0.05)
        tagWall(ext); group.add(ext)
      } else {
        const ext = new THREE.Mesh(new THREE.BoxGeometry(0.1, hi, d), wm)
        ext.position.set(span / 2 - 0.05, eh + hi / 2, 0)
        tagWall(ext); group.add(ext)
      }
    }
  }

  // Roof geometry. Butterfly is a special case: built from 2 solid right-
  // angle triangular prisms (one per side) so the V volume is closed off.
  // For everything else, drop a thin slab onto each slope frame.
  if (b.roofType === 'butterfly') {
    addButterflyPrisms(group, b, wm, rm, wallKey, roofKey)
  } else {
    for (const slope of roofSlopes(b)) {
      if (slope.shape === 'rectangle' && slope.uHalfLen <= 0.001) continue
      const slab = buildSlopeSlab(slope, rm)
      tagRoof(slab)
      group.add(slab)
    }
  }

  // Gable end fillers — only for cross-section roofs that leave a triangular
  // gap above the rectangular walls (gable, saltbox, butterfly is handled
  // above, hip closes itself, gambrel needs a pentagonal gable).
  if (b.roofType === 'gable') {
    addGableTriangles(group, b, wm, tagWall)
  }
  if (b.roofType === 'saltbox') {
    addSaltboxGables(group, b, wm, tagWall)
  }
  if (b.roofType === 'gambrel') {
    addGambrelGables(group, b, wm, tagWall)
  }

  group.position.set(b.x, 0, b.z)
  group.rotation.y = (b.rotationY * Math.PI) / 180
  return group
}

// Butterfly = two solid right-angle triangular prisms (one per side). Each
// prism's hypotenuse face IS the slope (roof material); the other two
// rectangular faces and the two triangular ends are the wall material.
//
// Cross-section (right triangle) for sign=+1 side, in (cs=z, y) coords:
//   P1 = inner low ridge: (z=0, y=eh)
//   P2 = outer high eave: (z=+eaveOuter, y=eaveOuterY)   ← slope's high end
//   P3 = outer corner   : (z=+eaveOuter, y=eh)           ← right-angle vertex
// Hypotenuse P1→P2 is the slope; vertical leg P3→P2 is the outer wall
// extension; horizontal leg P3→P1 is the underside of the slope.
function addButterflyPrisms(
  group: THREE.Group, b: Building,
  wm: THREE.Material, rm: THREE.Material,
  wallKey: string, roofKey: string
): void {
  const w = b.width, d = b.depth, eh = b.height
  const pitch = (b.pitchDeg * Math.PI) / 180
  const oh = b.overhang
  const ridgeAlongWidth = b.ridgeAxis === 'width'
  const span = ridgeAlongWidth ? d : w
  const ridgeLen = ridgeAlongWidth ? w : d
  const u = ridgeLen / 2 + oh                  // half-length along the ridge axis
  const eaveOuter = span / 2 + oh
  const eaveOuterY = eh + eaveOuter * Math.tan(pitch)
  if (eaveOuterY <= eh) return                 // pitch=0 → no V

  const vert = (ridgePos: number, y: number, csPos: number): [number, number, number] =>
    ridgeAlongWidth ? [ridgePos, y, csPos] : [csPos, y, ridgePos]

  for (const sign of [1, -1] as const) {
    const csOuter = sign * eaveOuter
    // 6 prism vertices:
    //   0,1 = P1 (low-inner) at ridge-axis = -u, +u
    //   2,3 = P2 (outer-upper)
    //   4,5 = P3 (outer-lower, right angle)
    const verts: [number, number, number][] = [
      vert(-u, eh, 0),                  // 0 P1L
      vert(+u, eh, 0),                  // 1 P1R
      vert(-u, eaveOuterY, csOuter),    // 2 P2L
      vert(+u, eaveOuterY, csOuter),    // 3 P2R
      vert(-u, eh, csOuter),            // 4 P3L
      vert(+u, eh, csOuter)             // 5 P3R
    ]
    const positions: number[] = []
    for (const v of verts) positions.push(v[0], v[1], v[2])

    // Add a triangle whose normal must align with `expected` (outward). If
    // the natural (a, b, c) winding gives the opposite normal, flip to
    // (a, c, b). Lets the per-face winding pick itself based on `sign`.
    const indices: number[] = []
    function addTri(a: number, bI: number, c: number, expected: [number, number, number]) {
      const A = verts[a], B = verts[bI], C = verts[c]
      const ex = B[0] - A[0], ey = B[1] - A[1], ez = B[2] - A[2]
      const fx = C[0] - A[0], fy = C[1] - A[1], fz = C[2] - A[2]
      const nx = ey * fz - ez * fy
      const ny = ez * fx - ex * fz
      const nz = ex * fy - ey * fx
      const dot = nx * expected[0] + ny * expected[1] + nz * expected[2]
      if (dot >= 0) indices.push(a, bI, c)
      else indices.push(a, c, bI)
    }

    // ── 1) SLOPE face (hypotenuse, 2 triangles). MUST come first so the
    // material group below covers it as roof material.
    // Outward = up + INWARD (toward centre, i.e. opposite of csOuter).
    const slopeNormal: [number, number, number] = ridgeAlongWidth
      ? [0, +1, -sign]
      : [-sign, +1, 0]
    addTri(0, 2, 3, slopeNormal)
    addTri(0, 3, 1, slopeNormal)
    const slopeIndexCount = indices.length

    // ── 2) Outer vertical face (between P2 and P3). Outward = +csOuter.
    const outerNormal: [number, number, number] = ridgeAlongWidth ? [0, 0, sign] : [sign, 0, 0]
    addTri(2, 3, 5, outerNormal)
    addTri(2, 5, 4, outerNormal)

    // ── 3) Bottom horizontal face (between P1 and P3). Outward = -y (down).
    addTri(0, 1, 5, [0, -1, 0])
    addTri(0, 5, 4, [0, -1, 0])

    // ── 4) Left triangle end (at ridge=-u). Outward = -ridge.
    const leftEndN: [number, number, number] = ridgeAlongWidth ? [-1, 0, 0] : [0, 0, -1]
    addTri(0, 2, 4, leftEndN)

    // ── 5) Right triangle end (at ridge=+u). Outward = +ridge.
    const rightEndN: [number, number, number] = ridgeAlongWidth ? [+1, 0, 0] : [0, 0, +1]
    addTri(1, 3, 5, rightEndN)

    const indexed = new THREE.BufferGeometry()
    indexed.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    indexed.setIndex(indices)
    // Two material groups: slope face (roof material) + everything else (wall).
    indexed.addGroup(0, slopeIndexCount, 0)
    indexed.addGroup(slopeIndexCount, indices.length - slopeIndexCount, 1)
    // Non-indexed → each face has its own vertex copies → vertex normals
    // match the face normal exactly, so the prism faces shade flat instead
    // of bleeding light across shared corners. Groups are remapped by
    // toNonIndexed() to the new vertex layout.
    const geom = indexed.toNonIndexed()
    geom.computeVertexNormals()
    indexed.dispose()

    const mesh = new THREE.Mesh(geom, [rm, wm])
    mesh.castShadow = true
    mesh.receiveShadow = true
    // matKey is an array for multi-material meshes — setShadingMode swaps
    // each entry against its registered (toon, standard) pair.
    mesh.userData.matKey = [roofKey, wallKey]
    group.add(mesh)
  }
}

function addGableTriangles(group: THREE.Group, b: Building, wm: THREE.Material, tag: (m: THREE.Mesh) => void): void {
  const w = b.width, d = b.depth, eh = b.height
  const pitch = (b.pitchDeg * Math.PI) / 180
  if (pitch <= 0) return
  const ridgeAlongWidth = b.ridgeAxis === 'width'
  const span = ridgeAlongWidth ? d : w
  const ridgeY = eh + (span / 2) * Math.tan(pitch)
  for (const sign of [1, -1] as const) {
    const verts: [number, number, number][] = ridgeAlongWidth
      ? [
          [sign * w / 2, eh, -d / 2],
          [sign * w / 2, eh, +d / 2],
          [sign * w / 2, ridgeY, 0]
        ]
      : [
          [-w / 2, eh, sign * d / 2],
          [+w / 2, eh, sign * d / 2],
          [0, ridgeY, sign * d / 2]
        ]
    const outward = ridgeAlongWidth ? new THREE.Vector3(sign, 0, 0) : new THREE.Vector3(0, 0, sign)
    const tri = buildTriangle(verts, outward, wm)
    tag(tri)
    group.add(tri)
  }
}

function addSaltboxGables(group: THREE.Group, b: Building, wm: THREE.Material, tag: (m: THREE.Mesh) => void): void {
  const w = b.width, d = b.depth, eh = b.height
  const pitch = (b.pitchDeg * Math.PI) / 180
  if (pitch <= 0) return
  const ridgeAlongWidth = b.ridgeAxis === 'width'
  const span = ridgeAlongWidth ? d : w
  const offsetFrac = saltboxOffsetOf(b)
  const ridgeOffset = offsetFrac * (span / 2)
  const ridgeY = eh + (span / 2 + Math.abs(ridgeOffset)) * Math.tan(pitch)
  for (const sign of [1, -1] as const) {
    const verts: [number, number, number][] = ridgeAlongWidth
      ? [
          [sign * w / 2, eh, -d / 2],
          [sign * w / 2, eh, +d / 2],
          [sign * w / 2, ridgeY, ridgeOffset]
        ]
      : [
          [-w / 2, eh, sign * d / 2],
          [+w / 2, eh, sign * d / 2],
          [ridgeOffset, ridgeY, sign * d / 2]
        ]
    const outward = ridgeAlongWidth ? new THREE.Vector3(sign, 0, 0) : new THREE.Vector3(0, 0, sign)
    const tri = buildTriangle(verts, outward, wm)
    tag(tri)
    group.add(tri)
  }
}

function addGambrelGables(group: THREE.Group, b: Building, wm: THREE.Material, tag: (m: THREE.Mesh) => void): void {
  // Pentagonal gable at each end: 5 vertices forming the cross-section.
  // Heights MUST match roofs.ts → gambrelSlopes (lower covers (span/2 − breakX)
  // horizontally, upper covers breakX).
  const w = b.width, d = b.depth, eh = b.height
  const pitchLower = (b.pitchDeg * Math.PI) / 180
  const pitchUpper = (gambrelUpperPitchOf(b) * Math.PI) / 180
  const ridgeAlongWidth = b.ridgeAxis === 'width'
  const span = ridgeAlongWidth ? d : w
  const breakFrac = gambrelBreakOf(b)
  const breakX = (span / 2) * breakFrac
  const breakY = eh + (span / 2 - breakX) * Math.tan(pitchLower)
  const ridgeY = breakY + breakX * Math.tan(pitchUpper)
  for (const sign of [1, -1] as const) {
    const x = ridgeAlongWidth ? sign * w / 2 : sign * d / 2
    const verts: [number, number, number][] = ridgeAlongWidth
      ? [
          [x, eh, -span / 2],
          [x, breakY, -breakX],
          [x, ridgeY, 0],
          [x, breakY, +breakX],
          [x, eh, +span / 2]
        ]
      : [
          [-span / 2, eh, x],
          [-breakX, breakY, x],
          [0, ridgeY, x],
          [+breakX, breakY, x],
          [+span / 2, eh, x]
        ]
    // Triangulate the pentagon into 3 triangles fanning from vertex 0.
    const outward = ridgeAlongWidth ? new THREE.Vector3(sign, 0, 0) : new THREE.Vector3(0, 0, sign)
    const positions: number[] = []
    for (const v of verts) positions.push(...v)
    // Determine winding once with one triangle.
    const v0 = new THREE.Vector3(...verts[0])
    const v1 = new THREE.Vector3(...verts[1])
    const v2 = new THREE.Vector3(...verts[2])
    const n = new THREE.Vector3().subVectors(v1, v0).cross(new THREE.Vector3().subVectors(v2, v0))
    const flip = n.dot(outward) < 0
    const indices: number[] = []
    for (let i = 1; i < verts.length - 1; i++) {
      indices.push(0, flip ? i + 1 : i, flip ? i : i + 1)
    }
    const geom = new THREE.BufferGeometry()
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geom.setIndex(indices)
    geom.computeVertexNormals()
    const gable = new THREE.Mesh(geom, wm)
    gable.castShadow = true
    gable.receiveShadow = true
    tag(gable)
    group.add(gable)
  }
  // Suppress unused-import-style warnings for hipInsetOf in this module.
  void hipInsetOf
}

// Apartment block: a solid box for the walls (full height = floors × floorHeight),
// thin floor bands between levels, a flat roof slab on top, and for each
// balcony × enabled floor a cantilever floor slab + outer railing. The
// railing's outer face is what panels mount on — see balconySlopes() for
// the matching panel-placement frames.
function buildApartment(b: Building): THREE.Group {
  const group = new THREE.Group()
  const wallKey = 'wallApartment'
  const roofKey = 'roofGarage'   // grey-blue reads well as a flat roof slab
  const wm = getMat(wallKey)
  const rm = getMat(roofKey)
  const railMat = getMat('balconyRail')
  const floorMat = getMat('floorBand')

  const w = b.width, d = b.depth
  const floors = apartmentFloors(b)
  const fh = apartmentFloorHeight(b)
  const totalH = apartmentTotalHeight(b)

  // Solid box for the building shell.
  const shell = new THREE.Mesh(new THREE.BoxGeometry(w, totalH, d), wm)
  shell.position.y = totalH / 2
  shell.castShadow = true
  shell.receiveShadow = true
  shell.userData.matKey = wallKey
  group.add(shell)

  // Thin floor bands so the user can see the floor breaks. Skip the ground
  // and the very top (the roof slab handles the top).
  const BAND_T = 0.15
  const BAND_OUT = 0.04
  for (let f = 1; f < floors; f++) {
    const y = f * fh
    const band = new THREE.Mesh(
      new THREE.BoxGeometry(w + 2 * BAND_OUT, BAND_T, d + 2 * BAND_OUT),
      floorMat
    )
    band.position.y = y
    band.castShadow = true
    band.receiveShadow = true
    band.userData.matKey = 'floorBand'
    group.add(band)
  }

  // Flat-roof slab on top, matching what flatSlopes() puts in the panel
  // frame: top at totalH + ROOF_THICKNESS, bottom at totalH.
  const roofSlab = new THREE.Mesh(
    new THREE.BoxGeometry(w, ROOF_THICKNESS, d),
    rm
  )
  roofSlab.position.y = totalH + ROOF_THICKNESS / 2
  roofSlab.castShadow = true
  roofSlab.receiveShadow = true
  roofSlab.userData.matKey = roofKey
  group.add(roofSlab)

  // Balconies — one cantilever floor slab + outer railing per (balcony, floor).
  for (const bal of b.balconies ?? []) {
    const geom = balconyFaceGeom(b, bal.side)
    const widthFrac = Math.max(0.05, Math.min(1, bal.widthFrac))
    const balLen = geom.faceLen * widthFrac
    const halfWidth = balLen / 2
    const offsetMax = geom.faceLen / 2 - halfWidth
    const offsetU = Math.max(-offsetMax, Math.min(offsetMax, (bal.offsetUFrac ?? 0) * (geom.faceLen / 2)))
    const depth = Math.max(0.4, bal.depth)
    const railH = Math.max(0.4, bal.railHeight)
    const allFloors = !bal.floors || bal.floors.length === 0

    // Orientation matrix mapping the rectangle's local (x=u, y=up, z=outward)
    // into building-local coords.
    const upAxis = new THREE.Vector3(0, 1, 0)
    const basis = new THREE.Matrix4().makeBasis(geom.uAxis.clone(), upAxis, geom.outward.clone())
    const quat = new THREE.Quaternion().setFromRotationMatrix(basis)

    // Centre point of the balcony in building-local XZ at y=0.
    const centreXZ = geom.faceCentre.clone()
      .add(geom.uAxis.clone().multiplyScalar(offsetU))
      .add(geom.outward.clone().multiplyScalar(depth / 2))   // cantilever centre is depth/2 out from wall

    const SLAB_T = 0.14
    const RAIL_T = 0.08

    for (let f = 0; f < floors; f++) {
      if (!allFloors && !bal.floors!.includes(f)) continue
      const floorY = f * fh   // top of the balcony floor slab

      // Cantilever floor slab: balLen × SLAB_T × depth, top at floorY.
      const slab = new THREE.Mesh(
        new THREE.BoxGeometry(balLen, SLAB_T, depth),
        floorMat
      )
      slab.position.set(centreXZ.x, floorY - SLAB_T / 2, centreXZ.z)
      slab.quaternion.copy(quat)
      slab.castShadow = true
      slab.receiveShadow = true
      slab.userData.matKey = 'floorBand'
      group.add(slab)

      // Outer railing: thin vertical slab at the outer edge of the cantilever.
      // Its outer face is the panel-mounting surface (see balconySlopes()).
      const railCentre = geom.faceCentre.clone()
        .add(geom.uAxis.clone().multiplyScalar(offsetU))
        .add(geom.outward.clone().multiplyScalar(depth - RAIL_T / 2))
      const rail = new THREE.Mesh(
        new THREE.BoxGeometry(balLen, railH, RAIL_T),
        railMat
      )
      rail.position.set(railCentre.x, floorY + railH / 2, railCentre.z)
      rail.quaternion.copy(quat)
      rail.castShadow = true
      rail.receiveShadow = true
      rail.userData.matKey = 'balconyRail'
      group.add(rail)

      // Side panels (left & right end of the cantilever). Short visual cue
      // so the balcony reads as a real enclosed space rather than a floating
      // slab; they don't carry panels.
      for (const sideSign of [-1, 1] as const) {
        const sideCentre = geom.faceCentre.clone()
          .add(geom.uAxis.clone().multiplyScalar(offsetU + sideSign * (halfWidth - RAIL_T / 2)))
          .add(geom.outward.clone().multiplyScalar(depth / 2))
        const side = new THREE.Mesh(
          new THREE.BoxGeometry(RAIL_T, railH, depth),
          railMat
        )
        side.position.set(sideCentre.x, floorY + railH / 2, sideCentre.z)
        side.quaternion.copy(quat)
        side.castShadow = true
        side.receiveShadow = true
        side.userData.matKey = 'balconyRail'
        group.add(side)
      }
    }
  }

  group.position.set(b.x, 0, b.z)
  group.rotation.y = (b.rotationY * Math.PI) / 180
  return group
}

export function disposeBuilding(group: THREE.Group) {
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose()
    }
  })
}
