<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch, nextTick } from 'vue'
import { storeToRefs } from 'pinia'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useSceneStore } from '../../stores/scene'

// Inline OSM "satellite-style" tile reference for the inset: shows the user
// where on the map the simulated property sits, and provides a draggable
// compass indicator so they can spin the scene's `northOffset` until the
// house's drawn front matches the real-world orientation on the map.
//
// The same component also drives an enlarged modal version (native
// <dialog>) for users who need a more comfortable picker — both share the
// store so they stay in sync, and either can pan/click to move the
// property and rotate to set north offset.

const store = useSceneStore()
const { latitude, longitude, northOffset, showOsmReference, osmRadius } = storeToRefs(store)

const mapEl = ref<HTMLDivElement | null>(null)
const indicatorEl = ref<HTMLDivElement | null>(null)
const dialogEl = ref<HTMLDialogElement | null>(null)
const dialogMapEl = ref<HTMLDivElement | null>(null)
const dialogIndicatorEl = ref<HTMLDivElement | null>(null)
const enlarged = ref(false)

// A single Leaflet "instance" — small map, indicator, watchers — shared
// between inset and dialog. Both instances live independently but read
// from / write to the same Pinia store, so changes in one mirror to the
// other for free.
interface MapInstance {
  map: L.Map
  centerDot: L.CircleMarker
  radiusCircle: L.Circle
  detachIndicator: () => void
  resizeObs: ResizeObserver
}
let inset: MapInstance | null = null
let dialogInst: MapInstance | null = null
// Suppress the `moveend` writeback while we're programmatically recentring
// the map in response to lat/lng changes from elsewhere.
let suppressMoveWriteback = false

const ZOOM = 18

// Create one map+indicator pair against the given DOM nodes. Returns a
// handle the caller can dispose when the host element goes away (e.g.
// when the enlarged dialog closes).
function createInstance(container: HTMLElement, indicator: HTMLElement | null): MapInstance {
  const map = L.map(container, {
    center: [latitude.value, longitude.value],
    zoom: ZOOM,
    minZoom: 14,
    maxZoom: 19,
    zoomControl: true,
    attributionControl: true,
    keyboard: false,
    dragging: true
  })

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a>',
    maxZoom: 19
  }).addTo(map)

  const centerDot = L.circleMarker([latitude.value, longitude.value], {
    radius: 4,
    color: '#ff6a1a',
    weight: 2,
    fillColor: '#ff6a1a',
    fillOpacity: 1,
    interactive: false
  }).addTo(map)

  const radiusCircle = L.circle([latitude.value, longitude.value], {
    radius: osmRadius.value,
    color: '#ff6a1a',
    weight: 1,
    opacity: 0.7,
    fillColor: '#ff6a1a',
    fillOpacity: 0.06,
    interactive: false
  }).addTo(map)
  if (!showOsmReference.value) map.removeLayer(radiusCircle)

  map.on('click', (e: L.LeafletMouseEvent) => {
    latitude.value = +e.latlng.lat.toFixed(6)
    longitude.value = +e.latlng.lng.toFixed(6)
  })

  map.on('moveend', () => {
    if (suppressMoveWriteback) return
    const c = map.getCenter()
    if (Math.abs(c.lat - latitude.value) < 1e-7 && Math.abs(c.lng - longitude.value) < 1e-7) return
    latitude.value = +c.lat.toFixed(6)
    longitude.value = +c.lng.toFixed(6)
  })

  const detachIndicator = indicator ? attachRotateHandle(indicator) : () => {}

  // Same Leaflet 0×0 trap as before: parent starts collapsed (sidebar
  // inset) or hidden (closed dialog), so invalidate whenever the container
  // gets a real size.
  const resizeObs = new ResizeObserver(() => {
    if (container.clientWidth === 0 || container.clientHeight === 0) return
    map.invalidateSize({ animate: false })
  })
  resizeObs.observe(container)

  return { map, centerDot, radiusCircle, detachIndicator, resizeObs }
}

function destroyInstance(inst: MapInstance | null) {
  if (!inst) return
  inst.resizeObs.disconnect()
  inst.detachIndicator()
  inst.map.remove()
}

function syncInstance(inst: MapInstance, lat: number, lon: number) {
  suppressMoveWriteback = true
  inst.map.setView([lat, lon], inst.map.getZoom(), { animate: false })
  inst.centerDot.setLatLng([lat, lon])
  inst.radiusCircle.setLatLng([lat, lon])
  setTimeout(() => { suppressMoveWriteback = false }, 0)
}

onMounted(() => {
  if (mapEl.value) inset = createInstance(mapEl.value, indicatorEl.value)
})

watch([latitude, longitude], ([lat, lon]) => {
  if (inset) syncInstance(inset, lat, lon)
  if (dialogInst) syncInstance(dialogInst, lat, lon)
})

watch(osmRadius, (r) => {
  inset?.radiusCircle.setRadius(r)
  dialogInst?.radiusCircle.setRadius(r)
})

watch(showOsmReference, (on) => {
  const toggle = (inst: MapInstance | null) => {
    if (!inst) return
    if (on) inst.radiusCircle.addTo(inst.map)
    else inst.map.removeLayer(inst.radiusCircle)
  }
  toggle(inset)
  toggle(dialogInst)
})

// ── Enlarge dialog ────────────────────────────────────────────────────
function openEnlarged() {
  enlarged.value = true
  // Wait for the v-if'd <dialog> to mount before showing modally and
  // spinning up its Leaflet instance.
  nextTick(() => {
    const dlg = dialogEl.value
    if (!dlg) return
    if (typeof dlg.showModal === 'function') {
      try { dlg.showModal() } catch { /* already open — ignore */ }
    }
    if (dialogMapEl.value && !dialogInst) {
      dialogInst = createInstance(dialogMapEl.value, dialogIndicatorEl.value)
      // Browsers need a frame to lay out the freshly-opened dialog before
      // Leaflet can measure it correctly.
      requestAnimationFrame(() => dialogInst?.map.invalidateSize({ animate: false }))
    }
  })
}

function closeEnlarged() {
  const dlg = dialogEl.value
  if (dlg && typeof dlg.close === 'function') {
    try { dlg.close() } catch { /* not open — ignore */ }
  }
  destroyInstance(dialogInst)
  dialogInst = null
  enlarged.value = false
}

// Native <dialog> emits `close` when the user hits Esc or the form's
// close button. Keep the Vue state synced.
function onDialogClose() {
  destroyInstance(dialogInst)
  dialogInst = null
  enlarged.value = false
}

function attachRotateHandle(el: HTMLElement): () => void {
  let dragging = false
  let startPointerAngle = 0
  let startNorthOffset = 0

  const stop = (e: Event) => { e.stopPropagation(); e.preventDefault() }

  const centerOf = (target: HTMLElement) => {
    const r = target.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }
  // CSS rotate(Xdeg) rotates clockwise. We want the indicator's pointer to
  // match the scene's compass behaviour: positive northOffset turns the
  // facade toward real-east, which on a north-up map = clockwise from N.
  const pointerAngleDeg = (cx: number, cy: number, px: number, py: number) =>
    (Math.atan2(px - cx, cy - py) * 180) / Math.PI

  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    const c = centerOf(el)
    startPointerAngle = pointerAngleDeg(c.x, c.y, e.clientX, e.clientY)
    startNorthOffset = northOffset.value
    dragging = true
    el.setPointerCapture(e.pointerId)
    el.classList.add('dragging')
    stop(e)
  }
  const onMove = (e: PointerEvent) => {
    if (!dragging) return
    const c = centerOf(el)
    const a = pointerAngleDeg(c.x, c.y, e.clientX, e.clientY)
    let delta = a - startPointerAngle
    if (delta > 180) delta -= 360
    if (delta < -180) delta += 360
    let next = startNorthOffset + delta
    // Wrap into [-180, 180] to match the slider range.
    while (next > 180) next -= 360
    while (next < -180) next += 360
    northOffset.value = Math.round(next)
    stop(e)
  }
  const onUp = (e: PointerEvent) => {
    if (!dragging) return
    dragging = false
    el.releasePointerCapture(e.pointerId)
    el.classList.remove('dragging')
    stop(e)
  }
  el.addEventListener('pointerdown', onDown)
  el.addEventListener('pointermove', onMove)
  el.addEventListener('pointerup', onUp)
  el.addEventListener('pointercancel', onUp)
  // Also swallow click + dblclick so the map's click handler doesn't
  // re-centre when the user releases over the indicator.
  el.addEventListener('click', stop)
  el.addEventListener('dblclick', stop)

  return () => {
    el.removeEventListener('pointerdown', onDown)
    el.removeEventListener('pointermove', onMove)
    el.removeEventListener('pointerup', onUp)
    el.removeEventListener('pointercancel', onUp)
    el.removeEventListener('click', stop)
    el.removeEventListener('dblclick', stop)
  }
}

onBeforeUnmount(() => {
  destroyInstance(inset); inset = null
  destroyInstance(dialogInst); dialogInst = null
})
</script>

<template>
  <div class="map-inset" data-tour="map-inset">
    <div class="map-inset__leaflet" ref="mapEl"></div>
    <!-- Indicator is a sibling absolutely positioned over the map centre.
         CSS rotation = northOffset (clockwise from N). Drag to twist. -->
    <div
      class="map-inset__indicator"
      ref="indicatorEl"
      :style="{ transform: `translate(-50%, -50%) rotate(${northOffset}deg)` }"
      :title="`North offset: ${northOffset}° — drag to rotate`"
      aria-label="House orientation indicator. Drag to set north offset."
    >
      <svg viewBox="-50 -50 100 100" width="64" height="64" aria-hidden="true">
        <polygon
          points="-20,-15 0,-30 20,-15 20,20 -20,20"
          fill="rgba(255,106,26,0.18)"
          stroke="#ff6a1a"
          stroke-width="2.5"
          stroke-linejoin="round"
        />
        <line x1="0" y1="0" x2="0" y2="-38" stroke="#ff6a1a" stroke-width="3" stroke-linecap="round" />
        <polygon points="0,-42 -5,-32 5,-32" fill="#ff6a1a" />
      </svg>
    </div>
    <button
      type="button"
      class="map-inset__enlarge"
      @click="openEnlarged"
      title="Open in a larger view"
      aria-label="Enlarge map"
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polyline points="15 3 21 3 21 9" />
        <polyline points="9 21 3 21 3 15" />
        <line x1="21" y1="3" x2="14" y2="10" />
        <line x1="3" y1="21" x2="10" y2="14" />
      </svg>
    </button>
    <div class="map-inset__hint">
      <span>Click map or drag pin to move&nbsp;·&nbsp;Drag arrow to rotate</span>
    </div>
  </div>

  <!-- Enlarged picker. Uses native <dialog> for built-in modality and Esc
       to close. Sized responsively against the viewport so it works on a
       phone and on a big monitor without extra breakpoints. -->
  <Teleport to="body">
    <dialog
      v-if="enlarged"
      ref="dialogEl"
      class="map-dialog"
      @close="onDialogClose"
      @click.self="closeEnlarged"
    >
      <div class="map-dialog__inner" @click.stop>
        <div class="map-dialog__head">
          <span class="map-dialog__title">Locate &amp; orient property</span>
          <span class="map-dialog__coords">{{ latitude.toFixed(5) }}, {{ longitude.toFixed(5) }} · {{ northOffset }}°</span>
          <button
            type="button"
            class="map-dialog__close"
            @click="closeEnlarged"
            title="Close (Esc)"
            aria-label="Close map"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="6" y1="6" x2="18" y2="18" />
              <line x1="18" y1="6" x2="6" y2="18" />
            </svg>
          </button>
        </div>
        <div class="map-dialog__body">
          <div class="map-dialog__leaflet" ref="dialogMapEl"></div>
          <div
            class="map-dialog__indicator"
            ref="dialogIndicatorEl"
            :style="{ transform: `translate(-50%, -50%) rotate(${northOffset}deg)` }"
            :title="`North offset: ${northOffset}° — drag to rotate`"
            aria-label="House orientation indicator. Drag to set north offset."
          >
            <svg viewBox="-50 -50 100 100" width="96" height="96" aria-hidden="true">
              <polygon
                points="-20,-15 0,-30 20,-15 20,20 -20,20"
                fill="rgba(255,106,26,0.22)"
                stroke="#ff6a1a"
                stroke-width="2.5"
                stroke-linejoin="round"
              />
              <line x1="0" y1="0" x2="0" y2="-38" stroke="#ff6a1a" stroke-width="3" stroke-linecap="round" />
              <polygon points="0,-42 -5,-32 5,-32" fill="#ff6a1a" />
            </svg>
          </div>
        </div>
      </div>
    </dialog>
  </Teleport>
</template>

<style scoped>
.map-inset {
  position: relative;
  width: 100%;
  height: 220px;
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
  background: var(--panel-elev);
  box-shadow: var(--shadow-sm);
  margin-bottom: 10px;
}
.map-inset__leaflet {
  position: absolute;
  inset: 0;
}
.map-inset__indicator {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 64px;
  height: 64px;
  cursor: grab;
  touch-action: none;
  user-select: none;
  z-index: 500;
  filter: drop-shadow(0 1px 3px rgba(0, 0, 0, 0.35));
  transition: filter 0.15s;
}
.map-inset__indicator:hover { filter: drop-shadow(0 2px 5px rgba(0, 0, 0, 0.45)); }
.map-inset__indicator.dragging { cursor: grabbing; }
.map-inset__enlarge {
  position: absolute;
  top: 6px;
  right: 6px;
  width: 26px;
  height: 26px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--hud-bg);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 4px;
  cursor: pointer;
  z-index: 500;
  padding: 0;
  box-shadow: var(--shadow-sm);
  transition: background 0.15s, color 0.15s, border-color 0.15s;
}
.map-inset__enlarge:hover {
  background: var(--accent);
  color: #fff;
  border-color: var(--accent);
}
.map-inset__hint {
  position: absolute;
  bottom: 4px;
  left: 50%;
  transform: translateX(-50%);
  background: var(--hud-bg);
  color: var(--text);
  font-family: var(--mono);
  font-size: 10px;
  padding: 2px 8px;
  border-radius: 4px;
  border: 1px solid var(--border);
  white-space: nowrap;
  pointer-events: none;
  z-index: 500;
  letter-spacing: 0.02em;
}
:root[data-theme="dark"] .leaflet-tile-pane {
  filter: brightness(0.85) contrast(1.05);
}

/* ── Enlarge dialog ────────────────────────────────────────────────────
 * Native <dialog>. Sized against the viewport with a sensible cap so a
 * giant monitor doesn't end up with a wall-of-map; min sizes keep it
 * usable on a phone. ::backdrop styles the modal dimmer.
 */
.map-dialog {
  border: none;
  padding: 0;
  /* `margin: auto` is what centers a top-layer <dialog> when used with
   * showModal() — explicit `margin: 0` would pin it to the top-left.
   * `inset: 0` makes the auto-margin resolve against the full viewport. */
  margin: auto;
  inset: 0;
  background: transparent;
  width: min(92vw, 1200px);
  height: min(88vh, 900px);
  max-width: none;
  max-height: none;
  min-width: 280px;
  min-height: 280px;
  overflow: hidden;
}
.map-dialog::backdrop {
  background: rgba(8, 12, 18, 0.6);
  backdrop-filter: blur(2px);
}
.map-dialog__inner {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  background: var(--panel);
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  box-shadow: var(--shadow-md);
  overflow: hidden;
}
.map-dialog__head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--panel-elev);
  flex: 0 0 auto;
}
.map-dialog__title {
  font-family: var(--mono);
  text-transform: uppercase;
  letter-spacing: 0.06em;
  font-size: 12px;
  color: var(--text);
  font-weight: 600;
}
.map-dialog__coords {
  font-family: var(--mono);
  font-size: 11px;
  color: var(--muted);
  margin-left: auto;
}
.map-dialog__close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  background: transparent;
  color: var(--muted);
  border: 1px solid transparent;
  border-radius: 6px;
  cursor: pointer;
  padding: 0;
  transition: background 0.15s, color 0.15s, border-color 0.15s;
}
.map-dialog__close:hover {
  background: var(--accent-soft);
  color: var(--accent);
  border-color: var(--accent-line);
}
.map-dialog__body {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  background: var(--panel-elev);
}
.map-dialog__leaflet {
  position: absolute;
  inset: 0;
}
.map-dialog__indicator {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 96px;
  height: 96px;
  cursor: grab;
  touch-action: none;
  user-select: none;
  z-index: 500;
  filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.4));
}
.map-dialog__indicator.dragging { cursor: grabbing; }
</style>
