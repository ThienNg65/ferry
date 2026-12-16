import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { tailDockHeight, useDockState } from './useDockState'
import { useUiStore } from '../stores/ui.store'

describe('useDockState', () => {
  beforeEach(() => {
    const data = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      clear: () => data.clear()
    })
    vi.stubGlobal('window', { innerHeight: 900 })
    setActivePinia(createPinia())
  })

  it('starts collapsed and openDock expands onto the requested tab', () => {
    const dock = useDockState()
    expect(dock.collapsed.value).toBe(true)
    dock.openDock('tail')
    expect(dock.collapsed.value).toBe(false)
    expect(dock.tab.value).toBe('tail')
  })

  it('opening the tail tab grows a short bottom dock but never shrinks a tall one', () => {
    const ui = useUiStore()
    ui.setDockHeight(224)
    useDockState().openDock('tail')
    expect(ui.dockHeight).toBe(tailDockHeight(224, 900))
    expect(ui.dockHeight).toBeGreaterThan(224)
    ui.setDockHeight(ui.dockHeight + 40)
    const tall = ui.dockHeight
    useDockState().openDock('tail')
    expect(ui.dockHeight).toBe(tall)
  })
})

describe('tailDockHeight', () => {
  it('opens at half the window, or the current height when that is larger', () => {
    expect(tailDockHeight(224, 900)).toBe(450)
    expect(tailDockHeight(500, 900)).toBe(500)
  })
})
