<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue'

type TourSection = 'location' | 'buildings' | 'panels' | 'analysis'

interface TourStep {
  title: string
  body: string            // allows inline HTML
  target?: string         // CSS selector of the control group to highlight
  section?: TourSection   // section/tab to open before this step
}

const TOUR: TourStep[] = [
  {
    title: 'Welcome to SOLBID Solar Designer',
    body: 'A 3D solar-shadow &amp; panel-placement simulator. This tour walks through each group of controls. Use Next / Back or the dots to navigate — and you can keep clicking around the app while it runs.'
  },
  {
    target: '[data-tour="location"]',
    section: 'location',
    title: 'Location',
    body: 'Type an address and tap <strong>Search</strong>, or hit <strong>📍 Use my location</strong> for a GPS fix — both fill in the coordinates. Tweak lat / long manually if needed. Set <strong>North offset</strong> — or drag the arrow on the inset map — to orient the scene. Toggle <strong>Show OSM roads</strong> to overlay nearby streets and buildings as a 3D reference.'
  },
  {
    target: '[data-tour="buildings"]',
    section: 'buildings',
    title: 'Buildings',
    body: 'Your main building, an optional garage, and shadow-casting neighbours. Each building has a footprint (W × D × H) and a <strong>type</strong>: <em>House</em> (one of 7 roof shapes — flat, gable, hip, gambrel, skillion, saltbox, butterfly) or <em>Apartment</em> (multi-floor block with configurable balconies). Click a sub-header to collapse it.'
  },
  {
    target: '[data-tour="buildings"]',
    section: 'buildings',
    title: 'Apartments &amp; balconies',
    body: 'Switch a building\'s <strong>Type</strong> to <em>Apartment</em> for flats. Set the number of <strong>levels</strong> and the <strong>floor height</strong>, then add <strong>balconies</strong> on any face (N / S / E / W). For each balcony pick the <em>width</em>, <em>offset along the face</em>, <em>cantilever depth</em>, and <em>rail height</em>, then toggle which floors carry it. Each balcony × floor exposes a vertical rail face you can mount panels on.'
  },
  {
    target: '[data-tour="panels-master"]',
    section: 'panels',
    title: 'Panels — master toggles',
    body: 'Each building has a panels master switch. Turning it off hides all that building\'s slope chips below.'
  },
  {
    target: '[data-tour="slope-picker"]',
    section: 'panels',
    title: 'Slope picker',
    body: 'Each enabled building shows every roof slope as a chip — and for apartments, one chip per <strong>balcony × floor</strong> (labelled <em>Balcony &lt;Side&gt; · F&lt;n&gt;</em>). <strong>Tap a chip</strong> to select that surface — the orange one is active. <em>PNL</em> = panel count on it.'
  },
  {
    target: '[data-tour="panel-size-array"]',
    section: 'panels',
    title: 'Size, array &amp; position',
    body: 'Physical <strong>panel size</strong>, grid of <strong>groups</strong> (Rows × Cols) and <strong>panels per group</strong> (Group rows × Group cols). Gaps and offsets fine-tune spacing. <strong>Lift</strong> raises the array above the roof for mounting frames.'
  },
  {
    target: '[data-tour="panel-rotation"]',
    section: 'panels',
    title: 'Orientation &amp; sun tracking',
    body: '<strong>Yaw</strong> rotates the array in-plane. <strong>Tilt</strong> lifts the leading edge. <strong>Roll</strong> tips sideways. <strong>Pivots</strong> shift the rotation centre. <strong>Track sun</strong> auto-rotates the panel face toward the sun each frame.'
  },
  {
    target: '[data-tour="analysis"]',
    section: 'analysis',
    title: 'Analysis',
    body: 'Toggle <strong>sun rays</strong> / <strong>shading map</strong>, then <strong>compute</strong> annual energy yield. Uses PVGIS-derived irradiance, your panel specs, and per-slope shading.'
  },
  {
    title: 'Tips',
    body: 'Navigate the 3D scene: <strong>drag</strong> to orbit, <strong>pinch or scroll</strong> to zoom, <strong>two-finger drag (or right-click drag)</strong> to pan. Scrub date and hour with the control panel sliders at the bottom. <strong>Settings ⚙</strong> — theme, save / load, replay this tour.'
  }
]
const TOTAL = TOUR.length

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'focus-section', section: TourSection): void
  (e: 'collapse-all'): void
}>()

const step = ref(0)
const targetRect = ref<DOMRect | null>(null)
const balloonEl = ref<HTMLElement | null>(null)
const placement = ref<'right' | 'below' | 'above' | 'left' | 'center'>('center')

const current = computed(() => TOUR[step.value])

function clearHighlight() {
  document.querySelectorAll('.tour-highlight').forEach(el => el.classList.remove('tour-highlight'))
}

function updateTarget() {
  const t = TOUR[step.value]
  clearHighlight()
  if (!t.target) {
    targetRect.value = null
    return
  }
  const el = document.querySelector(t.target) as HTMLElement | null
  if (!el) {
    targetRect.value = null
    return
  }
  el.classList.add('tour-highlight')
  el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' })
  // After scroll settles, read the rect. Use rAF + small delay so the
  // smooth-scroll animation has actually moved the element.
  setTimeout(() => {
    if (!el.isConnected) return
    targetRect.value = el.getBoundingClientRect()
  }, 380)
}

watch(step, () => {
  const sec = TOUR[step.value]?.section
  if (sec) emit('focus-section', sec)
  // Final "Tips" step has no section to focus on, and its body points the
  // user at the Settings menu — collapse the sidebar groups so they end
  // the tour with a clean panel rather than every section left open.
  if (step.value === TOTAL - 1) emit('collapse-all')
  // Give the focused section animation time to expand before we measure.
  setTimeout(updateTarget, 300)
})

function onResize() {
  const t = TOUR[step.value]
  if (!t.target) {
    targetRect.value = null
    return
  }
  const el = document.querySelector(t.target) as HTMLElement | null
  if (!el) return
  targetRect.value = el.getBoundingClientRect()
}

function next() {
  if (step.value >= TOTAL - 1) emit('close')
  else step.value += 1
}
function prev() { if (step.value > 0) step.value -= 1 }
function jumpTo(i: number) { if (i >= 0 && i < TOTAL) step.value = i }

function onKey(ev: KeyboardEvent) {
  if (ev.key === 'Escape') emit('close')
  else if (ev.key === 'ArrowRight') next()
  else if (ev.key === 'ArrowLeft') prev()
}

onMounted(() => {
  document.addEventListener('keydown', onKey)
  window.addEventListener('resize', onResize)
  const sec = TOUR[0].section
  if (sec) emit('focus-section', sec)
  // First-step target lookup runs after Vue paints the teleported card.
  setTimeout(updateTarget, 100)
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKey)
  window.removeEventListener('resize', onResize)
  clearHighlight()
})

const balloonStyle = computed(() => {
  const r = targetRect.value
  // Approximate balloon size — used to pick a placement before the card has
  // actually rendered. The real size is read on the next computed pass.
  const balloonW = balloonEl.value?.offsetWidth ?? 340
  const balloonH = balloonEl.value?.offsetHeight ?? 240
  const margin = 16
  const arrow = 14
  const vw = window.innerWidth
  const vh = window.innerHeight
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))

  if (!r) {
    placement.value = 'center'
    return {
      top: `${Math.max(margin, vh / 2 - balloonH / 2)}px`,
      left: `${Math.max(margin, vw / 2 - balloonW / 2)}px`
    }
  }

  const spaceRight = vw - r.right
  const spaceBelow = vh - r.bottom
  const spaceLeft  = r.left
  const spaceAbove = r.top

  if (spaceRight >= balloonW + arrow + margin) {
    placement.value = 'right'
    return {
      top: `${clamp(r.top + r.height / 2 - balloonH / 2, margin, vh - balloonH - margin)}px`,
      left: `${r.right + arrow}px`
    }
  }
  if (spaceBelow >= balloonH + arrow + margin) {
    placement.value = 'below'
    return {
      top: `${r.bottom + arrow}px`,
      left: `${clamp(r.left + r.width / 2 - balloonW / 2, margin, vw - balloonW - margin)}px`
    }
  }
  if (spaceAbove >= balloonH + arrow + margin) {
    placement.value = 'above'
    return {
      top: `${r.top - balloonH - arrow}px`,
      left: `${clamp(r.left + r.width / 2 - balloonW / 2, margin, vw - balloonW - margin)}px`
    }
  }
  if (spaceLeft >= balloonW + arrow + margin) {
    placement.value = 'left'
    return {
      top: `${clamp(r.top + r.height / 2 - balloonH / 2, margin, vh - balloonH - margin)}px`,
      left: `${r.left - balloonW - arrow}px`
    }
  }
  // Nothing fits — fall back to centred.
  placement.value = 'center'
  return {
    top: `${Math.max(margin, vh / 2 - balloonH / 2)}px`,
    left: `${Math.max(margin, vw / 2 - balloonW / 2)}px`
  }
})
</script>

<template>
  <Teleport to="body">
    <aside
      ref="balloonEl"
      class="tutorial-card"
      :data-placement="placement"
      :style="balloonStyle"
      role="dialog"
      aria-label="SOLBID Solar Designer tour"
    >
      <header class="tutorial-header">
        <span class="tutorial-brand">
          <span class="n-sol">SOLBID</span> <span class="n-xy">Designer</span>
        </span>
        <span class="tutorial-step-counter">{{ step + 1 }} / {{ TOTAL }}</span>
        <button class="tutorial-close" @click="emit('close')" aria-label="Close tour">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M18 6L6 18M6 6l12 12" />
          </svg>
        </button>
      </header>

      <div class="tutorial-body">
        <h2>{{ current.title }}</h2>
        <p v-html="current.body"></p>
      </div>

      <footer class="tutorial-footer">
        <div class="tutorial-dots" role="tablist" aria-label="Tour progress">
          <button
            v-for="i in TOTAL"
            :key="i"
            class="tutorial-dot"
            :class="{ active: step === i - 1 }"
            role="tab"
            :aria-selected="step === i - 1"
            :aria-label="`Go to step ${i}`"
            @click="jumpTo(i - 1)"
          ></button>
        </div>
        <div class="tutorial-actions">
          <button v-if="step > 0" class="action-btn" @click="prev">Back</button>
          <button v-else class="action-btn ghost" @click="emit('close')">Skip</button>
          <button class="action-btn primary" @click="next">
            {{ step === TOTAL - 1 ? 'Got it' : 'Next' }}
          </button>
        </div>
      </footer>
    </aside>
  </Teleport>
</template>
