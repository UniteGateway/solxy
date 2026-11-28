// State for the site workspace: the layout being edited (with undo/redo), the selection, roof detection awaiting the
// user's confirmation, and the generation analysis. Saving goes through the projects store / repository.
import { defineStore } from 'pinia'
import type { LatLng } from '../solbid/site/geometry'
import { computeLayout, layoutOptions, type LayoutResult } from '../solbid/site/layout'
import { emptyLayout, kindForSite, migrateSite, newSection, OBSTRUCTIONS, SECTION_KINDS, uid, type GoogleReference, type ObstructionKind, type RoofSection, type RoofSource, type SectionKind, type SiteLayout } from '../solbid/site/model'
import { estimateLayoutYield, type YieldEstimate } from '../solbid/site/yield'

export type Selection = { type: 'section' | 'obstruction' | 'panel'; id: string } | null
export interface Candidate { outline: LatLng[]; source: RoofSource; note: string; heightM?: number; kind?: SectionKind; pitchDeg?: number; facingDeg?: number; quality?: string; imageryDate?: string }

const snap = (L: SiteLayout) => JSON.stringify(L)

export const useSiteStore = defineStore('site', {
  state: () => ({
    projectId: '' as string,
    siteType: 'rcc_roof' as string,
    latHint: 20 as number,
    layout: emptyLayout() as SiteLayout,
    past: [] as string[],
    future: [] as string[],
    selected: null as Selection,
    candidate: null as Candidate | null,
    google: null as null | Record<string, any>,
    analysis: null as YieldEstimate | null,
    analysisStale: true,
    analysing: false,
    dirty: false,
  }),
  getters: {
    result(s): LayoutResult { return computeLayout(s.layout, s.latHint) },
    canUndo: (s) => s.past.length > 0,
    canRedo: (s) => s.future.length > 0,
    section: (s) => (id?: string) => s.layout.sections.find((x) => x.id === id),
  },
  actions: {
    open(projectId: string, siteType: string, raw: unknown, lat?: number) {
      this.projectId = projectId; this.siteType = siteType; this.latHint = lat ?? 20
      this.layout = migrateSite(raw, siteType) ?? emptyLayout()
      this.past = []; this.future = []; this.selected = null; this.candidate = null; this.google = null
      const r = this.layout.results
      this.analysis = r?.annualKWh != null ? { source: r.yieldSource ?? 'clear-sky', annualKWh: r.annualKWh, specificYield: r.specificYield ?? 0, monthlyKWh: r.monthlyKWh ?? [], exposureKWhM2: r.exposureKWhM2 ?? 0, deratePct: r.deratePct ?? this.layout.deratePct } : null
      this.analysisStale = !this.analysis
      this.dirty = false
    },
    /** Every edit goes through here so it can be undone. */
    edit(fn: (L: SiteLayout) => void) {
      this.past.push(snap(this.layout)); if (this.past.length > 60) this.past.shift()
      this.future = []
      fn(this.layout)
      this.analysisStale = true; this.dirty = true
    },
    /** Start of a drag: record one undo step for the whole drag. */
    checkpoint() { this.past.push(snap(this.layout)); this.future = []; this.analysisStale = true; this.dirty = true },
    undo() { const p = this.past.pop(); if (!p) return; this.future.push(snap(this.layout)); this.layout = JSON.parse(p); this.analysisStale = true; this.dirty = true; this.selected = null },
    redo() { const n = this.future.pop(); if (!n) return; this.past.push(snap(this.layout)); this.layout = JSON.parse(n); this.analysisStale = true; this.dirty = true; this.selected = null },

    addSection(outline: LatLng[], source: RoofSource, extra: Partial<RoofSection> = {}) {
      const kind = extra.kind ?? kindForSite(this.siteType)
      const s = { ...newSection(kind, outline, source, this.layout.sections.length + 1), ...extra }
      this.edit((L) => { L.sections.push(s) })
      this.selected = { type: 'section', id: s.id }
      return s
    },
    updateSection(id: string, patch: Partial<RoofSection>) {
      this.edit((L) => {
        const s = L.sections.find((x) => x.id === id); if (!s) return
        if (patch.kind && patch.kind !== s.kind) { const d = SECTION_KINDS[patch.kind]; Object.assign(s, { mount: d.mount, tiltDeg: d.tiltDeg, pitchDeg: d.pitchDeg, setbackM: d.setbackM }) }
        Object.assign(s, patch)
        // Panels placed on a section whose geometry changed are re-placed; deletions / custom panels there stay valid by id.
      })
    },
    addObstruction(kind: ObstructionKind, outline: LatLng[]) {
      const m = OBSTRUCTIONS[kind]
      const o = { id: uid(), kind, outline, clearanceM: m.clearanceM, heightM: m.heightM }
      this.edit((L) => { L.obstructions.push(o) })
      this.selected = { type: 'obstruction', id: o.id }
    },
    deleteSelected() {
      const sel = this.selected; if (!sel) return
      this.edit((L) => {
        if (sel.type === 'section') { L.sections = L.sections.filter((s) => s.id !== sel.id); L.custom = L.custom.filter((c) => c.sectionId !== sel.id); L.removed = L.removed.filter((r) => !r.startsWith(`${sel.id}/`)) }
        if (sel.type === 'obstruction') L.obstructions = L.obstructions.filter((o) => o.id !== sel.id)
        if (sel.type === 'panel') {
          const cid = sel.id.split('/c:')[1]
          if (cid) L.custom = L.custom.filter((c) => c.id !== cid)
          else L.removed.push(sel.id)
        }
      })
      this.selected = null
    },
    reset() { this.edit((L) => { Object.assign(L, { ...emptyLayout(), module: L.module, units: L.units }) }); this.selected = null },

    /** Turns the selected auto-placed panel into an editable one (moved / rotated), or edits a custom one. */
    transformPanel(id: string, move: { dx?: number; dy?: number; rotate?: boolean }) {
      const m = this.result.modules.find((x) => x.id === id); if (!m) return
      const sectionId = m.sectionId
      const sl = this.result.sections.find((s) => s.id === sectionId)!
      const c = { lat: m.rect.reduce((a, p) => a + p.lat, 0) / 4, lng: m.rect.reduce((a, p) => a + p.lng, 0) / 4 }
      const dLat = (move.dy ?? 0) / 110_574, dLng = (move.dx ?? 0) / (111_320 * Math.cos((c.lat * Math.PI) / 180))
      this.edit((L) => {
        const cid = id.split('/c:')[1]
        let cp = cid ? L.custom.find((x) => x.id === cid) : undefined
        if (!cp) { L.removed.push(id); cp = { id: uid(), sectionId, center: c, bearingDeg: sl.rowBearingDeg, back: id.endsWith('b') }; L.custom.push(cp) }
        cp.center = { lat: cp.center.lat + dLat, lng: cp.center.lng + dLng }
        if (move.rotate) cp.bearingDeg = (cp.bearingDeg + 90) % 180
        this.selected = { type: 'panel', id: `${sectionId}/c:${cp.id}` }
      })
    },
    addPanel(sectionId: string, at: LatLng) {
      const sl = this.result.sections.find((s) => s.id === sectionId); if (!sl) return
      const id = uid()
      this.edit((L) => { L.custom.push({ id, sectionId, center: at, bearingDeg: sl.rowBearingDeg }) })
      this.selected = { type: 'panel', id: `${sectionId}/c:${id}` }
    },
    autoPlace() { this.edit((L) => { L.placed = true; L.removed = []; L.custom = [] }) },
    options() { return layoutOptions(this.layout) },
    applyOption(o: { portrait: boolean; mount?: 'tilted' | 'east_west' }) {
      this.edit((L) => {
        L.portrait = o.portrait; L.placed = true; L.removed = []; L.custom = []
        if (o.mount) for (const s of L.sections) if (s.mount !== 'flush') { s.mount = o.mount; s.rowBearingDeg = undefined; if (o.mount === 'east_west') s.tiltDeg = Math.min(s.tiltDeg || 10, 15) }
      })
    },

    async runAnalysis(fetchImpl: typeof fetch = fetch) {
      const R = this.result
      if (!R.origin || !R.groups.length) { this.analysis = null; return }
      this.analysing = true
      try { this.analysis = await estimateLayoutYield(R.origin.lat, R.origin.lng, R.groups, this.layout.deratePct, fetchImpl); this.analysisStale = false; this.dirty = true }
      finally { this.analysing = false }
    },
    setGoogle(g: Record<string, any> | null) {
      this.google = g
      if (g) {
        const best = (g.configs ?? []).at(-1)
        const ref: GoogleReference = { quality: g.quality, imageryDate: g.imageryDate, roofAreaM2: g.roofAreaM2, maxPanels: g.maxPanels, panelCapacityW: g.panelCapacityW,
          maxSunshineHoursPerYear: g.maxSunshineHoursPerYear, segments: g.segments?.length ?? 0, bestConfigKWh: best?.yearlyEnergyDcKwh, bestConfigPanels: best?.panelsCount, fetchedAt: new Date().toISOString() }
        this.layout.google = ref
      }
    },
    /** Layout with results, ready to save. Results are only attached once panels are placed. */
    snapshot(): SiteLayout {
      const R = this.result, A = !this.analysisStale ? this.analysis : null
      const results = this.layout.placed || this.layout.custom.length ? {
        grossAreaM2: R.totals.grossAreaM2, excludedAreaM2: R.totals.excludedAreaM2, usableAreaM2: R.totals.usableAreaM2, panelCount: R.totals.panelCount, moduleWp: this.layout.module.wp, dcKWp: R.totals.dcKWp,
        annualKWh: A?.annualKWh, specificYield: A?.specificYield, monthlyKWh: A?.monthlyKWh, exposureKWhM2: A?.exposureKWhM2, yieldSource: A?.source, deratePct: A?.deratePct,
        perSection: R.sections.map(({ id, grossAreaM2, slopeAreaM2, excludedAreaM2, usableAreaM2, panelCount, dcKWp }) => ({ id, grossAreaM2, slopeAreaM2, excludedAreaM2, usableAreaM2, panelCount, dcKWp })),
        computedAt: new Date().toISOString() } : undefined
      return JSON.parse(JSON.stringify({ ...this.layout, results }))
    },
  },
})
