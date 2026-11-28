// Design summary figures for the SOLBID designer panel, computed from the live design.
// Module count follows exactly the rules the yield engine uses (src/three/power.ts): a slope counts when its building
// and panel set are enabled and its array is enabled. Nothing is estimated: fields that need data the app does not
// have yet (inverters, strings, plane-of-array irradiance) are returned as null with the reason.
import { roofSlopes } from '../three/roofs'
import type { Building, BuildingPanels, PanelArray } from '../stores/scene'

export const arrayCount = (p: PanelArray) => p.rows * p.cols * p.groupRows * p.groupCols

export function moduleCount(sets: { building: Building; bp: BuildingPanels }[]): number {
  let n = 0
  for (const { building, bp } of sets) {
    if (building.enabled === false || !bp.enabled) continue
    for (const slope of roofSlopes(building)) {
      const arr = bp.bySlope[slope.id]
      if (arr?.enabled) n += arrayCount(arr)
    }
  }
  return n
}

export interface SummaryInput {
  modules: number
  panelRatingWp: number
  /** Present only when the yield analysis is current for this design. */
  analysis?: { totalKWp: number; totalKWh: number } | null
  /** Customer's monthly consumption from the project, if entered. */
  monthlyUnitsKWh?: number | null
}

export interface DesignSummary {
  modules: number
  dcKWp: number
  annualKWh: number | null
  specificYield: number | null      // kWh per kWp per year
  energyOffsetPct: number | null    // share of annual consumption covered
  pending: Record<'acKW' | 'inverters' | 'dcAcRatio' | 'stringedDc' | 'optimizers' | 'performanceRatio', string>
}

export function summarise(i: SummaryInput): DesignSummary {
  const dcKWp = Math.round(((i.modules * i.panelRatingWp) / 1000) * 100) / 100
  const a = i.analysis && i.analysis.totalKWp > 0 ? i.analysis : null
  const annualKWh = a ? Math.round(a.totalKWh) : null
  const specificYield = a ? Math.round(a.totalKWh / a.totalKWp) : null
  const yearly = i.monthlyUnitsKWh ? i.monthlyUnitsKWh * 12 : 0
  const energyOffsetPct = a && yearly > 0 ? Math.round((a.totalKWh / yearly) * 1000) / 10 : null
  const inv = 'Select an inverter (phase 4)'
  return {
    modules: i.modules, dcKWp, annualKWh, specificYield, energyOffsetPct,
    pending: { acKW: inv, inverters: inv, dcAcRatio: inv, stringedDc: 'String design (phase 4)', optimizers: 'Optional, with inverter selection (phase 4)', performanceRatio: 'Needs plane-of-array irradiance (phase 3)' },
  }
}
