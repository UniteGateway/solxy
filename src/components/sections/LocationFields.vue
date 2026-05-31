<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue'
import { storeToRefs } from 'pinia'
import { useSceneStore } from '../../stores/scene'
import { FEATURES } from '../../config/features'
import { geocodeAddress, getCurrentLocation } from '../../services/location'
import MapInset from './MapInset.vue'

const store = useSceneStore()
const { latitude, longitude, northOffset, showOsmReference, osmRadius, osmStatus, osmError } = storeToRefs(store)

// ── Online status tracking ───────────────────────────────────────────
// OSM tiles (Leaflet) and the Overpass road overlay both require network
// access. When offline we hide the map preview + overlay controls so the
// user doesn't see broken tiles or a "Failed to fetch" error — and so the
// overlay also auto-disables if they go offline mid-session.
const online = ref(typeof navigator === 'undefined' ? true : navigator.onLine)
function setOnline() { online.value = true }
function setOffline() {
  online.value = false
  // Don't keep trying to fetch roads while we're offline — the scene
  // watcher will clean up any current overlay.
  showOsmReference.value = false
}
onMounted(() => {
  window.addEventListener('online', setOnline)
  window.addEventListener('offline', setOffline)
})
onBeforeUnmount(() => {
  window.removeEventListener('online', setOnline)
  window.removeEventListener('offline', setOffline)
})

function applyCoords(lat: number, lon: number) {
  latitude.value = +lat.toFixed(6)
  longitude.value = +lon.toFixed(6)
  // Whenever the user pulls in a new location (geocode result or GPS fix),
  // turn the OSM road overlay on by default — it's almost always what they
  // want as the next step (align north against a real street). Manual
  // lat/lng edits are left alone since the user might just be tweaking.
  showOsmReference.value = true
}

// ── Address → lat/lon (Nominatim) ─────────────────────────────────────────
const addressInput = ref('')
const addressBusy = ref(false)
const addressError = ref('')
const addressHint = ref('')

async function searchAddress() {
  const q = addressInput.value.trim()
  if (!q || addressBusy.value) return
  addressBusy.value = true
  addressError.value = ''
  addressHint.value = ''
  try {
    const hit = await geocodeAddress(q)
    applyCoords(hit.lat, hit.lon)
    addressHint.value = `Found: ${hit.displayName}`
  } catch (err) {
    addressError.value = err instanceof Error ? err.message : 'Lookup failed'
  } finally {
    addressBusy.value = false
  }
}

// ── "Use my location" ─────────────────────────────────────────────────────
const gpsBusy = ref(false)
const gpsError = ref('')
const gpsHint = ref('')

async function useMyLocation() {
  if (gpsBusy.value) return
  gpsBusy.value = true
  gpsError.value = ''
  gpsHint.value = ''
  try {
    const loc = await getCurrentLocation()
    applyCoords(loc.lat, loc.lon)
    const label =
      loc.source === 'gps'     ? `GPS · ±${Math.round(loc.accuracyMeters ?? 0)} m` :
      loc.source === 'browser' ? `Browser · ±${Math.round(loc.accuracyMeters ?? 0)} m` :
                                 'Approximate (IP-based, city level)'
    gpsHint.value = `Set from ${label}.`
  } catch (err) {
    // Capacitor surfaces denial as a generic error; the UA-level message is
    // usually clear enough ("User denied", "Position unavailable", etc.).
    gpsError.value = err instanceof Error ? err.message : 'Could not get location'
  } finally {
    gpsBusy.value = false
  }
}
</script>

<template>
  <div class="loc-stack" data-tour="location">

    <!-- ── Address lookup (Nominatim) ─────────────────────────────────── -->
    <div v-if="FEATURES.geocode" class="field">
      <label>Find by address</label>
      <div class="paste-row">
        <input
          type="text"
          v-model="addressInput"
          placeholder="e.g. Margit körút 105, Budapest"
          :disabled="addressBusy"
          @keyup.enter="searchAddress"
        />
        <button class="action-btn" :disabled="addressBusy || !addressInput.trim()" @click="searchAddress">
          {{ addressBusy ? '…' : 'Search' }}
        </button>
      </div>
      <p v-if="addressError" class="hint err">{{ addressError }}</p>
      <p v-else-if="addressHint" class="hint">{{ addressHint }}</p>
    </div>

    <!-- ── "Use my location" ──────────────────────────────────────────── -->
    <div v-if="FEATURES.gps" class="field">
      <button class="action-btn full" :disabled="gpsBusy" @click="useMyLocation">
        <span aria-hidden="true" style="margin-right: 6px;">📍</span>
        {{ gpsBusy ? 'Locating…' : 'Use my location' }}
      </button>
      <p v-if="gpsError" class="hint err">{{ gpsError }}</p>
      <p v-else-if="gpsHint" class="hint">{{ gpsHint }}</p>
    </div>

    <div class="row">
      <div class="field">
        <label>Latitude</label>
        <input v-numeric step="0.0001" v-model.number="latitude" />
      </div>
      <div class="field">
        <label>Longitude</label>
        <input v-numeric step="0.0001" v-model.number="longitude" />
      </div>
    </div>
    <div class="field">
      <label>
        North offset
        <span>{{ northOffset }}°</span>
      </label>
      <input type="range" min="-180" max="180" step="1" v-model.number="northOffset" />
    </div>

    <!-- Map inset + OSM overlay controls only make sense online. When the
         device drops to offline we hide both rather than showing broken
         tiles or a "Failed to fetch" error in the overlay status. -->
    <template v-if="online">
      <MapInset />

      <div class="field osm-ref-row">
        <label class="osm-ref-label">
          <input type="checkbox" v-model="showOsmReference" />
          <span>Show OSM roads in 3D scene</span>
        </label>
        <p v-if="osmStatus === 'loading'" class="hint">Fetching roads…</p>
        <p v-else-if="osmStatus === 'error'" class="hint err">OSM fetch failed: {{ osmError || 'unknown error' }}</p>
        <p v-else-if="showOsmReference && osmStatus === 'done'" class="hint">Roads loaded around the property — rotate north until they line up.</p>
        <p v-else class="hint">Overlays nearby roads at ground level so you can align the scene with reality.</p>
      </div>
      <div v-if="showOsmReference" class="field">
        <label>
          Reference radius
          <span>{{ osmRadius }} m</span>
        </label>
        <input type="range" min="80" max="400" step="20" v-model.number="osmRadius" />
      </div>
    </template>
    <p v-else class="hint offline-hint">
      Map preview and OSM road overlay need an internet connection — they'll
      come back when the device is online.
    </p>
  </div>
</template>

<style scoped>
.osm-ref-row .osm-ref-label {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  font-family: var(--mono);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text);
}
.osm-ref-row .osm-ref-label input { margin: 0; }
.offline-hint {
  border-left: 2px solid var(--border-strong);
  padding-left: 8px;
  margin-top: 6px;
  font-style: italic;
}
</style>
