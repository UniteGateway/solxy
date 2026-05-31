import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { OutlineEffect } from 'three/examples/jsm/effects/OutlineEffect.js'
import { computeSun } from './sun'
import { buildBuilding, disposeBuilding } from './building'
import { buildSunPaths, disposeSunPaths } from './sunpath'
import { buildLandscape, disposeLandscape, computeGroundDrop } from './landscape'
import { setShadingMode } from './materials'
import { computeShading, disposeHeatmap, type ShadingTarget, type SlopeShadingScore } from './shading'
import { buildPanelArray, disposePanelArray, buildPanelRays, disposePanelRays } from './panels'
import { roofSlopes } from './roofs'
import { buildOsmReference, type OsmRefHandles, type OsmExclusions } from './osm'
import type { OsmOcclusion } from './landscape'
import type { Building, BuildingPanels, Neighbor } from '../stores/scene'

export interface SceneHandles {
  dispose: () => void
  update: (params: UpdateParams) => void
  computeShading: () => { ms: number; cells: number; perSlope: SlopeShadingScore[] }
  setShadingVisible: (v: boolean) => void
  clearShading: () => void
  resetCamera: () => void
}

export interface UpdateParams {
  date: Date
  latitude: number
  longitude: number
  northOffset: number
  house: Building
  garage: Building
  neighbors: Neighbor[]
  garagePanels: BuildingPanels
  housePanels: BuildingPanels
  showSunPath: boolean
  showSunRays: boolean
  showShadingMap: boolean
  showOsmReference: boolean
  osmRadius: number
  onOsmStatus?: (status: 'idle' | 'loading' | 'done' | 'error', error?: string) => void
  graphics: { cellShading: boolean; outlines: boolean }
}

export function createScene(container: HTMLElement): SceneHandles {
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x87ceeb)

  const INITIAL_CAMERA_POS = new THREE.Vector3(25, 18, 25)
  const INITIAL_CAMERA_TARGET = new THREE.Vector3(0, 2, 0)

  const camera = new THREE.PerspectiveCamera(
    50,
    container.clientWidth / container.clientHeight,
    0.1,
    500
  )
  camera.position.copy(INITIAL_CAMERA_POS)

  const renderer = new THREE.WebGLRenderer({ antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.setSize(container.clientWidth, container.clientHeight)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  // Toon shading wants sharp lighting bands — leave the colour pipeline linear-
  // ish so the discrete steps in the gradient ramp aren't smoothed back into a
  // continuous curve by tone-mapping.
  renderer.toneMapping = THREE.NoToneMapping
  renderer.outputColorSpace = THREE.SRGBColorSpace
  container.appendChild(renderer.domElement)

  // Cel outlines via inverted-hull rendering (extra pass per object).
  // Thickness is screen-space-ish, so it's tuned for the buildings & panels;
  // tiny instanced things (grass, flowers, sun arrows) opt out via
  // userData.outlineParameters (see panels.ts / landscape.ts).
  const outlineEffect = new OutlineEffect(renderer, {
    defaultThickness: 0.005,
    defaultColor: [0.0, 0.0, 0.0],
    defaultAlpha: 1.0,
    defaultKeepAlive: true
  })

  // Linear fog matched to the sky colour: distant forests fade gracefully
  // into the horizon instead of popping at the camera far plane.
  const DAY_SKY = new THREE.Color(0x9ed4f0)
  const NIGHT_SKY = new THREE.Color(0x0a1422)
  scene.fog = new THREE.Fog(DAY_SKY.clone(), 90, 480)
  scene.background = DAY_SKY.clone()

  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.target.copy(INITIAL_CAMERA_TARGET)
  controls.maxDistance = 300
  // Ground collision: keep the camera at-or-above the orbit-target's horizontal
  // plane so it never dips below the ground. Slightly less than π/2 so the
  // grazing-horizon case doesn't z-fight with the planet surface.
  controls.maxPolarAngle = Math.PI / 2 - 0.05

  // Ambient (skylight) and sun
  const ambient = new THREE.HemisphereLight(0xbfd4ff, 0x4a3a2a, 0.55)
  scene.add(ambient)

  const sun = new THREE.DirectionalLight(0xfff4e0, 1.6)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  const s = 30
  sun.shadow.camera.left = -s
  sun.shadow.camera.right = s
  sun.shadow.camera.top = s
  sun.shadow.camera.bottom = -s
  sun.shadow.camera.near = 0.5
  sun.shadow.camera.far = 200
  sun.shadow.bias = -0.0005
  scene.add(sun)
  scene.add(sun.target)

  // Ground: tiny-planet sphere + scattered trees/lakes/flowers/grass.
  // Top of the sphere is tangent to y=0, so all the existing flat-ground
  // assumptions (buildings on y=0, panel-pivot math, shading raycaster)
  // remain valid; only the far field curves away.
  // Rebuilt when the set of building positions changes (forests need to keep
  // a 50 m corridor around each user-placed building).
  let landscape: THREE.Group = buildLandscape()
  scene.add(landscape)
  let lastLandscapeKey = ''

  function buildingsForLandscape(p: UpdateParams): Array<{ x: number; z: number }> {
    const out: Array<{ x: number; z: number }> = []
    if (p.house.enabled !== false)  out.push({ x: p.house.x, z: p.house.z })
    if (p.garage.enabled !== false) out.push({ x: p.garage.x, z: p.garage.z })
    for (const n of p.neighbors) {
      out.push({ x: n.house.x, z: n.house.z })
      if (n.hasGarage) out.push({ x: n.garage.x, z: n.garage.z })
    }
    return out
  }
  function landscapeKey(p: UpdateParams): string {
    const base = buildingsForLandscape(p).map(b => `${b.x},${b.z}`).join(';')
    // When the OSM overlay is on, the set of trees/grass we want to rip
    // out depends on (a) which OSM data is loaded (version bump) and
    // (b) how it's rotated against the scene (northOffset). Folding both
    // into the key triggers a landscape rebuild when either moves.
    if (p.showOsmReference && osmExclusionsRaw) {
      return `${base}|osmv${osmExclusionsVersion}|n${p.northOffset}`
    }
    return `${base}|osmv${osmExclusionsVersion}`
  }
  function rebuildLandscape(p: UpdateParams) {
    scene.remove(landscape)
    disposeLandscape(landscape)
    const excl = p.showOsmReference
      ? rotatedOcclusion((p.northOffset * Math.PI) / 180)
      : null
    landscape = buildLandscape(buildingsForLandscape(p), excl)
    scene.add(landscape)
  }

  // Cardinal direction markers (N/E/S/W) — rotate with northOffset on update().
  function makeCardinalLabel(text: string, accent: boolean): THREE.Sprite {
    const c = document.createElement('canvas')
    c.width = 128; c.height = 128
    const ctx = c.getContext('2d')!
    ctx.fillStyle = 'rgba(255,255,255,0.94)'
    ctx.beginPath(); ctx.arc(64, 64, 56, 0, Math.PI * 2); ctx.fill()
    ctx.lineWidth = 4
    ctx.strokeStyle = accent ? '#ff6a1a' : '#666'
    ctx.beginPath(); ctx.arc(64, 64, 56, 0, Math.PI * 2); ctx.stroke()
    ctx.fillStyle = accent ? '#ff6a1a' : '#222'
    ctx.font = 'bold 64px ui-monospace, monospace'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, 64, 70)
    const tex = new THREE.CanvasTexture(c)
    tex.minFilter = THREE.LinearFilter
    tex.magFilter = THREE.LinearFilter
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false })
    const sprite = new THREE.Sprite(mat)
    sprite.scale.set(2.2, 2.2, 1)
    return sprite
  }
  // OSM reference layer. Same rotation pivot as the cardinals — projected
  // road geometry lives in real-world bearings, so spinning northOffset
  // moves the roads and the N/E/S/W markers together.
  const osmGroup = new THREE.Group()
  osmGroup.name = 'osm-ref-pivot'
  scene.add(osmGroup)
  let osmHandles: OsmRefHandles | null = null
  let osmFetchKey = ''
  let osmAbort: AbortController | null = null
  // Raw OSM exclusion data (in real-world projection) — kept around so we
  // can re-rotate it into scene space whenever northOffset moves. The
  // version counter ticks each time new data arrives so the landscape
  // rebuild key sees the change.
  let osmExclusionsRaw: OsmExclusions | null = null
  let osmExclusionsVersion = 0
  function disposeOsm() {
    if (osmHandles) {
      osmGroup.remove(osmHandles.group)
      osmHandles.dispose()
      osmHandles = null
    }
    osmExclusionsRaw = null
    osmExclusionsVersion++
  }
  // Rotate the OSM exclusion polylines / polygons into scene space.
  // The OSM mesh is parented under osmGroup which rotates +Y by northOffset,
  // so to compare against scene-space tree positions we apply the same
  // rotation here. θ in radians.
  function rotatedOcclusion(theta: number): OsmOcclusion | null {
    if (!osmExclusionsRaw) return null
    const c = Math.cos(theta), s = Math.sin(theta)
    const rot = (p: { x: number; z: number }) => ({ x: p.x * c + p.z * s, z: -p.x * s + p.z * c })
    return {
      roads: osmExclusionsRaw.roads.map(r => ({ pts: r.pts.map(rot), width: r.width })),
      buildings: osmExclusionsRaw.buildings.map(poly => poly.map(rot))
    }
  }

  const cardinalGroup = new THREE.Group()
  cardinalGroup.renderOrder = 999
  const CARDINAL_R = 25
  const CARDINAL_H = 1.2
  const cardinals = [
    { text: 'N', x: 0, z: CARDINAL_R, accent: true },
    { text: 'E', x: -CARDINAL_R, z: 0, accent: false },
    { text: 'S', x: 0, z: -CARDINAL_R, accent: false },
    { text: 'W', x: CARDINAL_R, z: 0, accent: false }
  ]
  for (const c of cardinals) {
    const s = makeCardinalLabel(c.text, c.accent)
    s.position.set(c.x, CARDINAL_H, c.z)
    cardinalGroup.add(s)
  }
  scene.add(cardinalGroup)

  // Buildings: rebuilt on each update because pitched-roof geometry can't be uniformly scaled.
  let houseGroup: THREE.Group | null = null
  let garageGroup: THREE.Group | null = null
  // Neighbor buildings (each entry contributes a house, optionally a garage).
  let neighborsGroup: THREE.Group | null = null
  let lastNeighborsKey = ''

  // Panel arrays — one slot per (building owner, slope.id). Each slot owns
  // a panel group + its sun-rays group + the geometry/rays cache keys. Slots
  // are created lazily when an array first appears for that key, and pruned
  // when the user removes the array (via roof-type change or per-slope toggle).
  interface PanelSlot {
    panels: THREE.Group | null
    rays: THREE.Group | null
    panelsKey: string
    raysKey: string
  }
  const slots = new Map<string, PanelSlot>()
  function getSlot(key: string): PanelSlot {
    let s = slots.get(key)
    if (!s) {
      s = { panels: null, rays: null, panelsKey: '', raysKey: '' }
      slots.set(key, s)
    }
    return s
  }
  function disposeSlot(s: PanelSlot) {
    if (s.panels) {
      scene.remove(s.panels)
      disposePanelArray(s.panels)
      s.panels = null
    }
    if (s.rays) {
      scene.remove(s.rays)
      disposePanelRays(s.rays)
      s.rays = null
    }
    s.panelsKey = ''
    s.raysKey = ''
  }

  // Sun-path overlay (rebuilt when location/north changes)
  let sunPathGroup: THREE.Group | null = null
  let lastSunPathKey = ''

  // Shading heatmap (built on demand)
  let shadingGroup: THREE.Group | null = null

  function rebuild(kind: 'house' | 'garage', b: Building) {
    if (kind === 'house') {
      if (houseGroup) {
        scene.remove(houseGroup)
        disposeBuilding(houseGroup)
        houseGroup = null
      }
      // Disabled buildings render no mesh (nor cast shadows).
      if (b.enabled === false) return
      houseGroup = buildBuilding(b, 'house')
      houseGroup.position.y = computeGroundDrop(b)
      scene.add(houseGroup)
    } else {
      if (garageGroup) {
        scene.remove(garageGroup)
        disposeBuilding(garageGroup)
        garageGroup = null
      }
      if (b.enabled === false) return
      garageGroup = buildBuilding(b, 'garage')
      garageGroup.position.y = computeGroundDrop(b)
      scene.add(garageGroup)
    }
  }

  function buildingKey(b: Building): string {
    // Include `enabled` so disabling/restoring triggers a rebuild.
    const apt = b.kind === 'apartment'
      ? [
          'apt',
          b.floors ?? '', b.floorHeight ?? '',
          (b.balconies ?? []).map(x => [
            x.id, x.side, x.widthFrac, x.offsetUFrac, x.depth, x.railHeight,
            (x.floors ?? []).join(',')
          ].join(',')).join(';')
        ].join('|')
      : 'house'
    return [
      b.enabled === false ? 'off' : 'on',
      b.kind ?? 'house',
      b.width, b.depth, b.height, b.x, b.z, b.rotationY,
      b.pitchDeg, b.overhang, b.ridgeAxis, b.roofType,
      b.hipInset ?? '', b.gambrelBreak ?? '', b.gambrelUpperPitchDeg ?? '', b.saltboxOffset ?? '',
      apt
    ].join('|')
  }
  function neighborsKey(list: Neighbor[]): string {
    return list.map(n => `${n.id}:${buildingKey(n.house)}:${n.hasGarage ? buildingKey(n.garage) : '-'}`).join(';')
  }
  function rebuildNeighbors(list: Neighbor[]) {
    if (neighborsGroup) {
      scene.remove(neighborsGroup)
      neighborsGroup.children.slice().forEach(c => disposeBuilding(c as THREE.Group))
    }
    neighborsGroup = new THREE.Group()
    for (const n of list) {
      const h = buildBuilding(n.house, 'house')
      h.position.y = computeGroundDrop(n.house)
      neighborsGroup.add(h)
      if (n.hasGarage) {
        const g = buildBuilding(n.garage, 'garage')
        g.position.y = computeGroundDrop(n.garage)
        neighborsGroup.add(g)
      }
    }
    scene.add(neighborsGroup)
  }
  // Sync every panel slot belonging to one building. Iterates the building's
  // current roof slopes and looks up an array per slope.id; creates / updates /
  // disposes slots so the live scene matches the latest config.
  function syncBuildingPanels(owner: string, b: Building, bp: BuildingPanels) {
    const slopes = roofSlopes(b)
    const slopesById = new Map(slopes.map(s => [s.id, s]))
    // Disabled building → no mesh, no panels. Drop every slot for this owner.
    const masterOn = bp.enabled && b.enabled !== false
    const liveKeys = new Set<string>()
    for (const slope of slopes) {
      const p = bp.bySlope[slope.id]
      const slotKey = `${owner}:${slope.id}`
      liveKeys.add(slotKey)
      const slot = getSlot(slotKey)
      const k = !masterOn || !p || !p.enabled
        ? 'off'
        : [
            buildingKey(b), slope.id,
            p.panelWidth, p.panelHeight,
            p.rows, p.cols, p.groupRows, p.groupCols,
            p.panelGap, p.groupGap,
            p.offsetU, p.offsetV,
            p.rotX, p.rotY, p.rotZ,
            p.pivotX, p.pivotY, p.pivotZ,
            p.mountLift
          ].join('|')
      if (k === slot.panelsKey) continue
      if (slot.panels) {
        scene.remove(slot.panels)
        disposePanelArray(slot.panels)
        slot.panels = null
      }
      if (k !== 'off' && p) {
        const g = buildPanelArray(b, slope, p)
        g.position.y = computeGroundDrop(b)
        scene.add(g)
        slot.panels = g
      }
      slot.panelsKey = k
    }
    // Garbage-collect slots for slope ids no longer present (e.g. user
    // switched roof types so `end-a` disappeared).
    for (const [key, s] of slots) {
      if (key.startsWith(owner + ':') && !liveKeys.has(key)) {
        disposeSlot(s)
        slots.delete(key)
      }
    }
    // Stash the slope index so syncBuildingRays can find each slope quickly.
    ;(b as any).__slopeIdx = slopesById
  }

  function syncBuildingRays(owner: string, b: Building, bp: BuildingPanels,
    sunDir: THREE.Vector3, sunIsUp: boolean, show: boolean) {
    const slopesById: Map<string, ReturnType<typeof roofSlopes>[number]> =
      (b as any).__slopeIdx ?? new Map(roofSlopes(b).map(s => [s.id, s]))
    const buildingOn = b.enabled !== false
    // Iterate the building's CURRENT slopes (not bp.bySlope keys) so that
    // when the panels are wiped (e.g. after `resetScene()` makes
    // `bp.bySlope` an empty `{}`), we still visit the existing slots and
    // dispose their leftover ray groups. Iterating bp.bySlope alone left
    // stale rays floating on the roof after a reset.
    for (const [id, slope] of slopesById) {
      const slot = slots.get(`${owner}:${id}`)
      if (!slot) continue
      const p = bp.bySlope[id]
      const visible = show && sunIsUp && buildingOn && bp.enabled && p?.enabled
      const k = visible
        ? [slot.panelsKey, sunDir.x.toFixed(4), sunDir.y.toFixed(4), sunDir.z.toFixed(4)].join('|')
        : 'off'
      if (k === slot.raysKey) continue
      if (slot.rays) {
        scene.remove(slot.rays)
        disposePanelRays(slot.rays)
        slot.rays = null
      }
      if (visible && p) {
        const r = buildPanelRays(b, slope, p, sunDir, sunIsUp)
        r.position.y = computeGroundDrop(b)
        scene.add(r)
        slot.rays = r
      }
      slot.raysKey = k
    }
  }
  let lastHouseKey = ''
  let lastGarageKey = ''

  // Resize
  const onResize = () => {
    const w = container.clientWidth
    const h = container.clientHeight
    renderer.setSize(w, h)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
  }
  const ro = new ResizeObserver(onResize)
  ro.observe(container)

  let current: UpdateParams | null = null

  function clearShading() {
    if (shadingGroup) {
      scene.remove(shadingGroup)
      disposeHeatmap(shadingGroup)
      shadingGroup = null
    }
  }

  let lastCellShading = true
  function update(params: UpdateParams) {
    current = params

    // React to graphics toggles before any geometry rebuild this tick.
    const wantToon = params.graphics.cellShading
    if (wantToon !== lastCellShading) {
      setShadingMode(scene, wantToon ? 'toon' : 'standard')
      // Toon needs sharp bands → no tone mapping. Standard PBR benefits from
      // ACES filmic so highlights don't blow out.
      renderer.toneMapping = wantToon ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping
      renderer.toneMappingExposure = wantToon ? 1.0 : 1.0
      lastCellShading = wantToon
    }
    outlinesEnabled = params.graphics.outlines

    const hk = buildingKey(params.house)
    if (hk !== lastHouseKey) {
      rebuild('house', params.house)
      lastHouseKey = hk
      clearShading()
    }
    const gk = buildingKey(params.garage)
    if (gk !== lastGarageKey) {
      rebuild('garage', params.garage)
      lastGarageKey = gk
      clearShading()
    }

    const nk = neighborsKey(params.neighbors)
    if (nk !== lastNeighborsKey) {
      rebuildNeighbors(params.neighbors)
      lastNeighborsKey = nk
      clearShading()
    }

    // Forests need a 50 m corridor around every user building, so rebuild
    // the landscape whenever any building's XZ position changes.
    const lk = landscapeKey(params)
    if (lk !== lastLandscapeKey) {
      rebuildLandscape(params)
      lastLandscapeKey = lk
    }

    // Per-slope panels for each user building.
    syncBuildingPanels('garage', params.garage, params.garagePanels)
    syncBuildingPanels('house', params.house, params.housePanels)

    // Sun-path overlay (depends on lat/lon/northOffset only)
    const sunPathKey = `${params.latitude}|${params.longitude}|${params.northOffset}`
    if (sunPathKey !== lastSunPathKey) {
      if (sunPathGroup) {
        scene.remove(sunPathGroup)
        disposeSunPaths(sunPathGroup)
      }
      sunPathGroup = buildSunPaths({
        latitude: params.latitude,
        longitude: params.longitude,
        northOffset: params.northOffset
      })
      scene.add(sunPathGroup)
      lastSunPathKey = sunPathKey
      clearShading()
    }
    if (sunPathGroup) sunPathGroup.visible = params.showSunPath
    if (shadingGroup) shadingGroup.visible = params.showShadingMap

    // Rotate cardinal markers so N/E/S/W show their REAL directions in the scene.
    // With +X = west convention, compass-clockwise from +Z goes toward -X, which
    // is negative Y rotation in Three.js — so the rotation sign for "real north
    // sits at compass bearing -northOffset CCW from scene +Z" comes out positive.
    cardinalGroup.rotation.y = (params.northOffset * Math.PI) / 180
    osmGroup.rotation.y = cardinalGroup.rotation.y

    // OSM reference layer: re-fetch when location/radius changes; toggle
    // visibility cheaply without re-fetching. A short string key covers both
    // axes so we re-enter the loader exactly when we need to.
    const wantOsm = params.showOsmReference
    const osmKey = wantOsm
      ? `${params.latitude.toFixed(5)}|${params.longitude.toFixed(5)}|${Math.round(params.osmRadius)}`
      : ''
    if (osmKey !== osmFetchKey) {
      osmFetchKey = osmKey
      if (osmAbort) osmAbort.abort()
      disposeOsm()
      if (wantOsm) {
        osmAbort = new AbortController()
        const signal = osmAbort.signal
        params.onOsmStatus?.('loading')
        buildOsmReference(
          { latitude: params.latitude, longitude: params.longitude, radius: params.osmRadius },
          signal
        ).then(
          (h) => {
            if (signal.aborted || osmFetchKey !== osmKey) {
              h.dispose()
              return
            }
            osmHandles = h
            osmGroup.add(h.group)
            osmExclusionsRaw = h.exclusions
            osmExclusionsVersion++
            // Force a landscape rebuild now — the watchEffect doesn't read
            // osmStatus directly, so without this it'd only refresh on the
            // next user interaction.
            if (current) {
              rebuildLandscape(current)
              lastLandscapeKey = landscapeKey(current)
            }
            params.onOsmStatus?.('done')
          },
          (err) => {
            if (signal.aborted) return
            console.warn('[solix] OSM reference fetch failed', err)
            params.onOsmStatus?.('error', err?.message ?? String(err))
          }
        )
      } else {
        params.onOsmStatus?.('idle')
      }
    }
    osmGroup.visible = wantOsm

    const info = computeSun(
      params.date,
      params.latitude,
      params.longitude,
      params.northOffset
    )

    const distance = 60
    const pos = info.position.clone().multiplyScalar(distance)
    sun.position.copy(pos)
    sun.target.position.set(0, 0, 0)
    sun.target.updateMatrixWorld()

    if (info.isUp) {
      sun.intensity = Math.max(0.2, Math.sin(info.altitude)) * 1.8
      ambient.intensity = 0.5
      ;(scene.background as THREE.Color).copy(DAY_SKY)
      scene.fog!.color.copy(DAY_SKY)
    } else {
      sun.intensity = 0
      ambient.intensity = 0.15
      ;(scene.background as THREE.Color).copy(NIGHT_SKY)
      scene.fog!.color.copy(NIGHT_SKY)
    }

    // Per-panel sun rays (parallel-ray model) for every populated slope.
    const sunDir = info.position.clone().normalize()
    syncBuildingRays('garage', params.garage, params.garagePanels, sunDir, info.isUp, params.showSunRays)
    syncBuildingRays('house', params.house, params.housePanels, sunDir, info.isUp, params.showSunRays)

  }

  // Toggled from update() based on the user's graphics preferences. When
  // outlines are off we fall back to a plain renderer.render() (no extra pass).
  let outlinesEnabled = true

  let raf = 0
  const tick = () => {
    controls.update()
    if (outlinesEnabled) outlineEffect.render(scene, camera)
    else renderer.render(scene, camera)
    raf = requestAnimationFrame(tick)
  }
  tick()

  function runShading(): { ms: number; cells: number; perSlope: SlopeShadingScore[] } {
    if (!current) return { ms: 0, cells: 0, perSlope: [] }
    clearShading()
    const obstacles: THREE.Object3D[] = []
    if (houseGroup) obstacles.push(houseGroup)
    if (garageGroup) obstacles.push(garageGroup)
    if (neighborsGroup) obstacles.push(neighborsGroup)

    // Collect every (building, slope) pair the user has enabled panels on.
    // Skipping any without panels keeps the heatmap focused on the surfaces
    // the user actually cares about, and avoids spending time scoring slopes
    // that won't carry an array.
    const targets: ShadingTarget[] = []
    function addTarget(b: Building, bp: BuildingPanels, owner: string) {
      if (b.enabled === false || !bp.enabled) return
      const ids = new Set<string>()
      for (const id of Object.keys(bp.bySlope)) {
        if (bp.bySlope[id]?.enabled) ids.add(id)
      }
      if (ids.size === 0) return
      targets.push({ building: b, groundDrop: computeGroundDrop(b), owner, slopeIds: ids })
    }
    addTarget(current.garage, current.garagePanels, 'garage')
    addTarget(current.house, current.housePanels, 'house')

    const result = computeShading({
      targets,
      obstacles,
      latitude: current.latitude,
      longitude: current.longitude,
      northOffset: current.northOffset
    })
    shadingGroup = result.mesh
    shadingGroup.visible = current.showShadingMap
    scene.add(shadingGroup)
    return { ms: result.durationMs, cells: result.cellCount, perSlope: result.perSlope }
  }

  return {
    update,
    computeShading: runShading,
    setShadingVisible(v: boolean) {
      if (shadingGroup) shadingGroup.visible = v
    },
    clearShading,
    resetCamera() {
      camera.position.copy(INITIAL_CAMERA_POS)
      controls.target.copy(INITIAL_CAMERA_TARGET)
      controls.update()
    },
    dispose() {
      cancelAnimationFrame(raf)
      ro.disconnect()
      controls.dispose()
      if (houseGroup) {
        scene.remove(houseGroup)
        disposeBuilding(houseGroup)
      }
      if (garageGroup) {
        scene.remove(garageGroup)
        disposeBuilding(garageGroup)
      }
      if (neighborsGroup) {
        scene.remove(neighborsGroup)
        neighborsGroup.children.slice().forEach(c => disposeBuilding(c as THREE.Group))
      }
      for (const slot of slots.values()) disposeSlot(slot)
      slots.clear()
      if (sunPathGroup) {
        scene.remove(sunPathGroup)
        disposeSunPaths(sunPathGroup)
      }
      if (osmAbort) osmAbort.abort()
      disposeOsm()
      scene.remove(osmGroup)
      scene.remove(landscape)
      disposeLandscape(landscape)
      clearShading()
      renderer.dispose()
      container.removeChild(renderer.domElement)
      void current
    }
  }
}
