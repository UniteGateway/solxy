import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { applyConfig, serializeConfig, useSceneStore } from '../src/stores/scene'

// The project binding stores serializeConfig() per project and restores it with applyConfig().
describe('design snapshot round trip (existing SolXY store)', () => {
  it('restores a project design exactly after switching away to another scene', () => {
    setActivePinia(createPinia())
    const s = useSceneStore()
    s.latitude = 17.385; s.longitude = 78.4867
    s.house.width = 24.5
    const snap = JSON.parse(JSON.stringify(serializeConfig(s)))
    s.resetScene()
    expect(s.latitude).not.toBe(17.385)
    applyConfig(s, snap)
    expect(s.latitude).toBe(17.385); expect(s.longitude).toBe(78.4867); expect(s.house.width).toBe(24.5)
    expect(JSON.parse(JSON.stringify(serializeConfig(s)))).toEqual(snap)
  })
})
