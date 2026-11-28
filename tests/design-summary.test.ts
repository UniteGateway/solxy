import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useSceneStore } from '../src/stores/scene'
import { arrayCount, moduleCount, summarise } from '../src/solbid/designSummary'

describe('design summary', () => {
  it('counts modules with the same rules as the yield engine', () => {
    setActivePinia(createPinia())
    const s = useSceneStore()
    const sets = () => [{ building: s.garage, bp: s.garagePanels }, { building: s.house, bp: s.housePanels }]
    const before = moduleCount(sets())
    expect(before).toBeGreaterThan(0)
    const first = Object.values(s.housePanels.bySlope).find((a) => a.enabled)!
    const n = arrayCount(first)
    first.enabled = false
    expect(moduleCount(sets())).toBe(before - n)
    s.housePanels.enabled = false
    expect(moduleCount(sets())).toBeLessThan(before - n + 1)
  })

  it('DC size is live; generation figures appear only with a current analysis; unknowns stay empty with a reason', () => {
    const none = summarise({ modules: 36, panelRatingWp: 550 })
    expect(none).toMatchObject({ dcKWp: 19.8, annualKWh: null, specificYield: null, energyOffsetPct: null })
    expect(none.pending.inverters).toMatch(/inverter/)
    const done = summarise({ modules: 36, panelRatingWp: 550, analysis: { totalKWp: 19.8, totalKWh: 29700 }, monthlyUnitsKWh: 3000 })
    expect(done).toMatchObject({ annualKWh: 29700, specificYield: 1500, energyOffsetPct: 82.5 })
    expect(summarise({ modules: 36, panelRatingWp: 550, analysis: { totalKWp: 19.8, totalKWh: 29700 } }).energyOffsetPct).toBeNull()
  })
})
