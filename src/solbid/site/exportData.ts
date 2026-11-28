// JSON export of the user's design. Third-party data: only derived, user-confirmed geometry and the figures computed
// from it are exported, with their sources; no Google imagery, rasters or raw API responses.
import type { Project, SiteLayout } from '../types'

export const DISCLAIMER = 'Preliminary design. Subject to a physical site survey, structural verification and detailed electrical engineering. Generation figures are estimates before shading.'

export function designData(p: Project, site: SiteLayout, customerName: string) {
  return {
    format: 'solbid.site-design', formatVersion: 2, exportedAt: new Date().toISOString(),
    project: { id: p.id, code: p.code, name: p.name, customer: customerName, siteType: p.siteType, address: p.address, latitude: p.latitude, longitude: p.longitude, revision: p.revision ?? 1 },
    layout: { sections: site.sections, obstructions: site.obstructions, module: site.module, portrait: site.portrait, rowGap: site.rowGapAuto ? 'auto (winter solstice 09:00–15:00)' : site.rowGapM,
      colGapM: site.colGapM, corridorEvery: site.corridorEvery, corridorM: site.corridorM, removedModules: site.removed, customModules: site.custom, deratePct: site.deratePct },
    results: site.results,
    sources: {
      outlines: [...new Set(site.sections.map((s) => s.source))].map((s) => ({ osm: 'OpenStreetMap contributors (ODbL)', google_mask: 'Derived from Google Solar API building mask, confirmed by the user', google_solar: 'Google Solar API bounding box, edited by the user', drawn: 'Drawn by the user' })[s]),
      generation: site.results?.yieldSource === 'pvgis' ? 'PVGIS © European Union' : site.results?.yieldSource === 'clear-sky' ? 'Clear-sky model (upper limit)' : 'not run',
    },
    disclaimer: DISCLAIMER,
  }
}

export function downloadJson(p: Project, site: SiteLayout, customerName: string) {
  const blob = new Blob([JSON.stringify(designData(p, site, customerName), null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `${p.code}-v${p.revision ?? 1}-site-design.json`
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
