<script setup lang="ts">
import { onMounted } from 'vue'
import { storeToRefs } from 'pinia'
import { useSceneStore } from '../../stores/scene'
import { FEATURES } from '../../config/features'
import ConfigGroup from '../ConfigGroup.vue'

const store = useSceneStore()
const {
  showSunPath, showSunRays, showShadingMap,
  shadingStatus, shadingMs, shadingStale,
  panelRatingWp, systemDeratePct, powerSourceMode,
  powerStatus, powerStale, powerError, powerWarnings,
  powerSourceUsed, powerTotalKWp, powerTotalKWh, powerPerSlope
} = storeToRefs(store)

// When PVGIS is disabled at build time, force the persisted source mode
// down to "offline". A saved scene from a dev build (where the user picked
// "auto") would otherwise leave the store with sourceMode='auto' even
// though the UI doesn't surface the choice — the compute would then still
// try to fetch PVGIS at runtime.
onMounted(() => {
  if (!FEATURES.pvgis && store.powerSourceMode !== 'offline') {
    store.powerSourceMode = 'offline'
  }
})

function requestShading() {
  store.computeShadingRequest++
}

function requestPower() {
  store.computePowerRequest++
}

function fmtKWh(n: number): string {
  if (n >= 10000) return `${(n / 1000).toFixed(1)} MWh`
  if (n >= 100) return `${Math.round(n)} kWh`
  return `${n.toFixed(1)} kWh`
}
function fmtKWp(n: number): string {
  return `${n.toFixed(2)} kWp`
}
function fmtAz(deg: number): string {
  // Translate PVGIS azimuth (0=south) into a compass-relative tag.
  if (Math.abs(deg) < 10) return 'S'
  if (Math.abs(deg) > 170) return 'N'
  if (deg < 0) return deg > -100 ? `S${Math.abs(deg).toFixed(0)}°E` : `N${(180 - Math.abs(deg)).toFixed(0)}°E`
  return deg < 100 ? `S${deg.toFixed(0)}°W` : `N${(180 - deg).toFixed(0)}°W`
}
</script>

<template>
  <div data-tour="analysis">
  <ConfigGroup title="Sun rays on panels">
    <template #head>
      <label class="switch">
        <input type="checkbox" v-model="showSunRays" />
        <span class="track"><span class="thumb"></span></span>
      </label>
    </template>
    <p class="hint">
      One arrow per panel along the current sun direction (parallel-ray model).
      Brightness scales with cosine of incidence; hidden when sun is below the
      horizon or behind the panels.
    </p>
  </ConfigGroup>

  <ConfigGroup title="Sun paths">
    <template #head>
      <label class="switch">
        <input type="checkbox" v-model="showSunPath" />
        <span class="track"><span class="thumb"></span></span>
      </label>
    </template>
    <p class="hint">
      Solstice + equinox arcs around the scene for the current location.
      <span class="legend">
        <span class="dot" style="background:#ff6a1a"></span>Jun 21
        <span class="dot" style="background:#cccccc"></span>Mar/Sep
        <span class="dot" style="background:#4a90e2"></span>Dec 21
      </span>
    </p>
  </ConfigGroup>

  <ConfigGroup title="Shading map">
    <template #head>
      <label class="switch">
        <input type="checkbox" v-model="showShadingMap" :disabled="shadingStatus !== 'done'" />
        <span class="track"><span class="thumb"></span></span>
      </label>
    </template>
    <button
      class="action-btn full"
      :disabled="shadingStatus === 'computing'"
      @click="requestShading"
    >
      <span v-if="shadingStatus === 'computing'">Computing…</span>
      <span v-else-if="shadingStatus === 'done' && !shadingStale">Recompute</span>
      <span v-else-if="shadingStale && shadingStatus === 'idle'">Compute (stale)</span>
      <span v-else>Compute shading map</span>
    </button>
    <p class="hint">
      <template v-if="shadingStatus === 'done' && !shadingStale">
        Last run: {{ shadingMs }} ms. Green = high yearly sun, red = mostly shaded.
      </template>
      <template v-else-if="shadingStale">
        Geometry or location changed — recompute to refresh.
      </template>
      <template v-else>
        Samples 12 days × every 30&nbsp;min, raycasts each ~0.4&nbsp;m cell of every
        slope where you have panels enabled (house + garage).
      </template>
    </p>
  </ConfigGroup>

  <ConfigGroup title="Power yield">
    <div class="row">
      <div class="field">
        <label>Panel rating (Wp)</label>
        <input v-numeric step="10" v-model.number="panelRatingWp" />
      </div>
      <div class="field">
        <label>System derate (%)</label>
        <input v-numeric step="1" v-model.number="systemDeratePct" />
      </div>
    </div>
    <div v-if="FEATURES.pvgis" class="field">
      <label>Data source</label>
      <select v-model="powerSourceMode">
        <option value="auto">Auto (PVGIS, fall back to analytical)</option>
        <option value="offline">Offline (analytical only)</option>
      </select>
    </div>
    <button
      class="action-btn full"
      :disabled="powerStatus === 'computing'"
      @click="requestPower"
    >
      <span v-if="powerStatus === 'computing'">Computing…</span>
      <span v-else-if="powerStatus === 'done' && !powerStale">Recompute yield</span>
      <span v-else-if="powerStale && powerStatus === 'done'">Compute (stale)</span>
      <span v-else-if="powerStatus === 'error'">Retry</span>
      <span v-else>Compute power yield</span>
    </button>

    <p v-if="powerStatus === 'error'" class="hint err">
      {{ powerError || 'Compute failed.' }}
    </p>

    <div v-if="powerStatus === 'done' && powerPerSlope.length" class="yield-result">
      <div class="yield-totals">
        <div>
          <span class="yield-label">System</span>
          <span class="yield-val">{{ fmtKWp(powerTotalKWp) }}</span>
        </div>
        <div>
          <span class="yield-label">Annual</span>
          <span class="yield-val">{{ fmtKWh(powerTotalKWh) }}</span>
        </div>
        <div>
          <span class="yield-label">Specific</span>
          <span class="yield-val">{{ powerTotalKWp ? Math.round(powerTotalKWh / powerTotalKWp) : 0 }} kWh/kWp</span>
        </div>
      </div>
      <table class="yield-table">
        <thead>
          <tr>
            <th>Slope</th>
            <th>kWp</th>
            <th>Tilt / Az</th>
            <th>Sun</th>
            <th>Annual</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in powerPerSlope" :key="row.key">
            <td>
              <span class="row-owner">{{ row.ownerLabel }}</span>
              <span class="row-slope">{{ row.slopeLabel }}</span>
            </td>
            <td>{{ row.systemKWp.toFixed(2) }}</td>
            <td>{{ row.tiltDeg.toFixed(0) }}° {{ fmtAz(row.azimuthDeg) }}</td>
            <td>{{ Math.round(row.shadingFactor * 100) }}%</td>
            <td>{{ fmtKWh(row.annualKWh) }}</td>
          </tr>
        </tbody>
      </table>
      <p class="hint">
        Source: <strong>{{ powerSourceUsed === 'pvgis' ? 'PVGIS' : powerSourceUsed === 'analytical' ? 'analytical clear-sky model' : 'PVGIS + analytical fallback' }}</strong>.
        Sun column = fraction of clear-sky irradiance reaching the slope after shading.
      </p>
      <p v-if="powerWarnings.length" class="hint">
        <span v-for="(w, i) in powerWarnings" :key="i">{{ w }} </span>
      </p>
    </div>

    <p v-else-if="powerStatus !== 'error'" class="hint">
      Estimates annual energy production for every enabled panel array, using
      its tilt &amp; azimuth, the simulated shading, and a system derate (inverter,
      cabling, soiling, mismatch).
      <template v-if="FEATURES.pvgis">
        PVGIS uses real climate data for sites in Europe / Africa / most of
        Asia; the offline model is a clear-sky approximation that tends to
        over-estimate by ~10–25%.
      </template>
      <template v-else>
        Uses a clear-sky analytical model — gives a roof-shape-aware ballpark
        but tends to over-estimate annual yield by ~10–25% vs. real climate
        data.
      </template>
    </p>
  </ConfigGroup>
  </div>

  <!-- Support / donate prompt anchored to the end of the Analysis tab.
       Outside the data-tour wrapper so the coachmark spotlight on
       "Analysis" doesn't include it. Gated on FEATURES.donate so it
       can be turned off for sponsored / corporate distributions. -->
  <section v-if="FEATURES.donate" class="donate-card">
    <div class="donate-head">
      <svg class="donate-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M17 8h1a4 4 0 0 1 0 8h-1" />
        <path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z" />
        <line x1="6" y1="2" x2="6" y2="4" />
        <line x1="10" y1="2" x2="10" y2="4" />
        <line x1="14" y1="2" x2="14" y2="4" />
      </svg>
      <div>
        <h3>Found this useful?</h3>
        <p>
          SolXY is free. If it helped you plan your installation, you can
          support the work with a coffee.
        </p>
      </div>
    </div>
    <a
      class="action-btn primary full"
      href="https://www.paypal.com/donate/?hosted_button_id=AUHR6XYUBVQWL"
      target="_blank"
      rel="noopener noreferrer"
    >Donate via PayPal</a>
  </section>
</template>
