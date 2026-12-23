import { describe, expect, it } from 'vitest'
import { clampDockHeight, clampDockWidth, COMPACT_HEADER_PX, DEFAULT_DOCK_WIDTH, MIN_DOCK_HEIGHT, MIN_DOCK_WIDTH, UNMEASURED_PANE_WIDTH } from './ui.store'

describe('clampDockHeight', () => {
  it('floors a too-small value at MIN_DOCK_HEIGHT', () => {
    expect(clampDockHeight(0, 1200)).toBe(MIN_DOCK_HEIGHT)
    expect(clampDockHeight(-50, 1200)).toBe(MIN_DOCK_HEIGHT)
  })

  it('caps at 70% of window height when that is the tighter bound', () => {
    // 70% of 2000 = 1400, which is well under (2000 - 260) = 1740.
    expect(clampDockHeight(5000, 2000)).toBe(1400)
  })

  it('caps at (window - reserved chrome) when that is the tighter bound', () => {
    // At a small window, window - 224 is tighter than 70% of window.
    // 600 - 224 = 376 < 600 * 0.7 = 420.
    expect(clampDockHeight(5000, 600)).toBe(376)
  })

  it('still yields at least MIN_DOCK_HEIGHT even at a tiny window', () => {
    expect(clampDockHeight(5000, 100)).toBe(MIN_DOCK_HEIGHT)
  })

  it('passes through an in-range value unchanged', () => {
    expect(clampDockHeight(300, 1200)).toBe(300)
  })
})

describe('clampDockWidth', () => {
  it('floors a too-small value at MIN_DOCK_WIDTH', () => {
    expect(clampDockWidth(0, 1400)).toBe(MIN_DOCK_WIDTH)
    expect(clampDockWidth(-50, 1400)).toBe(MIN_DOCK_WIDTH)
  })

  it('caps at 60% of window width', () => {
    expect(clampDockWidth(2000, 1500)).toBe(900)
  })

  it('still yields at least MIN_DOCK_WIDTH on a narrow window', () => {
    expect(clampDockWidth(500, 400)).toBe(MIN_DOCK_WIDTH)
  })

  it('passes through an in-range value unchanged', () => {
    expect(clampDockWidth(DEFAULT_DOCK_WIDTH, 1400)).toBe(DEFAULT_DOCK_WIDTH)
  })
})

describe('ui store layout state', () => {
  async function freshStore(stored: Record<string, string> = {}) {
    const { vi } = await import('vitest')
    const { createPinia, setActivePinia } = await import('pinia')
    const data = new Map(Object.entries(stored))
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      clear: () => data.clear()
    })
    vi.stubGlobal('window', { innerHeight: 900 })
    ;(await import('../utils/uiPref')).clearDirtyUiPrefs()
    setActivePinia(createPinia())
    const { useUiStore } = await import('./ui.store')
    return { ui: useUiStore(), data }
  }

  it('defaults activePane to remote and does not persist it', async () => {
    const { ui, data } = await freshStore()
    expect(ui.activePane).toBe('remote')
    ui.activePane = 'local'
    expect(data.size).toBe(0)
  })

  it('switches both pane headers to the compact layout when either pane is narrow', async () => {
    const { ui } = await freshStore()
    expect(ui.compactHeader).toBe(false)
    ui.setPaneWidth('local', COMPACT_HEADER_PX + 20)
    ui.setPaneWidth('remote', COMPACT_HEADER_PX + 40)
    expect(ui.compactHeader).toBe(false)
    ui.setPaneWidth('local', COMPACT_HEADER_PX - 1)
    expect(ui.compactHeader).toBe(true)
    ui.setPaneWidth('local', UNMEASURED_PANE_WIDTH)
    expect(ui.compactHeader).toBe(false)
  })

  it('ignores a narrow local pane width when the Local pane is hidden and syncs activePane on compact file side switch', async () => {
    const { ui } = await freshStore()
    ui.setPaneWidth('local', COMPACT_HEADER_PX - 1)
    ui.setPaneWidth('remote', COMPACT_HEADER_PX + 40)
    expect(ui.compactHeader).toBe(true)
    ui.toggleLocalPane()
    expect(ui.showLocalPane).toBe(false)
    expect(ui.compactHeader).toBe(false)

    ui.setCompactFileSide('local')
    expect(ui.compactFileSide).toBe('local')
    expect(ui.activePane).toBe('local')
  })

  it('hiding the Local pane hands the active pane to Remote so pane shortcuts keep working', async () => {
    const { ui, data } = await freshStore()
    ui.activePane = 'local'
    ui.toggleLocalPane()
    expect(ui.showLocalPane).toBe(false)
    expect(ui.activePane).toBe('remote')
    expect(data.get('ferry:ui:showLocalPane')).toBe('false')
    ui.toggleLocalPane()
    expect(ui.showLocalPane).toBe(true)
    expect(ui.activePane).toBe('remote')
  })

  it('ignores a zero width from a hidden pane', async () => {
    const { ui } = await freshStore()
    ui.setPaneWidth('remote', 0)
    expect(ui.compactHeader).toBe(false)
  })

  it('defaults density to comfortable and persists setDensity', async () => {
    const { ui, data } = await freshStore()
    expect(ui.density).toBe('comfortable')
    ui.setDensity('compact')
    expect(data.get('ferry:ui:density')).toBe('compact')
  })

  it('restores a stored compact density', async () => {
    const { ui } = await freshStore({ 'ferry:ui:density': 'compact' })
    expect(ui.density).toBe('compact')
  })

  it('defaults shortenPath to false and persists setShortenPath', async () => {
    const { ui, data } = await freshStore()
    expect(ui.shortenPath).toBe(false)
    ui.setShortenPath(true)
    expect(ui.shortenPath).toBe(true)
    expect(data.get('ferry:ui:shortenPath')).toBe('true')
  })

  it('defaults terminal appearance and persists setters', async () => {
    const { ui, data } = await freshStore()
    expect(ui.terminalScheme).toBe('ferry')
    expect(ui.terminalFont).toBe('default')
    expect(ui.terminalFontSize).toBe(14)
    ui.setTerminalScheme('nord')
    ui.setTerminalFontSize(99)
    expect(data.get('ferry:ui:terminalScheme')).toBe('nord')
    expect(ui.terminalFontSize).toBe(24)
    expect(data.get('ferry:ui:terminalFontSize')).toBe('24')
  })

  it('falls back to defaults for invalid stored terminal values', async () => {
    const { ui } = await freshStore({
      'ferry:ui:terminalScheme': 'bogus',
      'ferry:ui:terminalFont': 'bogus',
      'ferry:ui:terminalFontSize': 'abc',
      'ferry:ui:terminalLineHeight': '9'
    })
    expect(ui.terminalScheme).toBe('ferry')
    expect(ui.terminalFont).toBe('default')
    expect(ui.terminalFontSize).toBe(14)
    expect(ui.terminalLineHeight).toBe(1.5)
  })

  it('migrates legacy jetbrains-mono terminalFont preference to noto-sans-mono', async () => {
    const { ui, data } = await freshStore({ 'ferry:ui:terminalFont': 'jetbrains-mono' })
    expect(ui.terminalFont).toBe('noto-sans-mono')
    expect(data.get('ferry:ui:terminalFont')).toBe('noto-sans-mono')
  })

  it('keeps spaces typed into the custom font name', async () => {
    const { ui } = await freshStore()
    ui.setTerminalFont('custom')
    ui.setTerminalFontCustom('Fira ')
    expect(ui.terminalFontCustom).toBe('Fira ')
    ui.setTerminalFontCustom('Fira Code')
    expect(ui.terminalAppearance.fontFamily).toBe("'Fira Code', monospace")
  })

  it('treats an empty stored size or line height as the default', async () => {
    const { ui } = await freshStore({ 'ferry:ui:terminalFontSize': '', 'ferry:ui:terminalLineHeight': ' ' })
    expect(ui.terminalFontSize).toBe(14)
    expect(ui.terminalLineHeight).toBe(1)
  })

  it('terminalAppearance follows the app theme for the ferry scheme and resets', async () => {
    const { ui } = await freshStore({ 'ferry:ui:theme': 'dark' })
    const dark = ui.terminalAppearance.theme.background
    ui.theme = 'light'
    expect(ui.terminalAppearance.theme.background).not.toBe(dark)
    ui.setTerminalFontSize(18)
    ui.resetTerminalAppearance()
    expect(ui.terminalFontSize).toBe(14)
  })

  it('syncs theme and fallback Win32 captionColor via window:syncTheme', async () => {
    const { vi } = await import('vitest')
    const { INVOKE_CHANNELS } = await import('@shared/contract')
    const invokeMock = vi.fn().mockResolvedValue({ ok: true, data: undefined })
    const toggleMock = vi.fn()
    vi.stubGlobal('document', {
      documentElement: {
        classList: { toggle: toggleMock, contains: () => false },
        style: { setProperty: vi.fn() }
      }
    })
    const { ui } = await freshStore({ 'ferry:ui:theme': 'dark' })
    vi.stubGlobal('window', { innerHeight: 900, api: { invoke: invokeMock } })
    await ui.initTheme()
    expect(toggleMock).toHaveBeenCalledWith('dark', true)
    expect(invokeMock).toHaveBeenCalledWith(INVOKE_CHANNELS.windowSyncTheme, { theme: 'dark', captionColor: 0x0d0a09 })
  })

  it('defaults dockPosition to bottom and dockWidth to 460, and persists toggles and clamped widths', async () => {
    const { vi } = await import('vitest')
    const { ui, data } = await freshStore()
    expect(ui.dockPosition).toBe('bottom')
    expect(ui.dockWidth).toBe(DEFAULT_DOCK_WIDTH)

    ui.toggleDockPosition()
    expect(ui.dockPosition).toBe('right')
    expect(data.get('ferry:ui:dockPosition')).toBe('right')

    ui.toggleDockPosition()
    expect(ui.dockPosition).toBe('bottom')
    expect(data.get('ferry:ui:dockPosition')).toBe('bottom')

    vi.stubGlobal('window', { innerHeight: 900, innerWidth: 1000 })
    ui.setDockWidth(800)
    expect(ui.dockWidth).toBe(600)
    expect(data.get('ferry:ui:dockWidth')).toBe('600')

    ui.setDockWidth(100)
    expect(ui.dockWidth).toBe(MIN_DOCK_WIDTH)
    expect(data.get('ferry:ui:dockWidth')).toBe(String(MIN_DOCK_WIDTH))
  })

  it('restores persisted dockPosition and clamped dockWidth on startup', async () => {
    const { vi } = await import('vitest')
    const { createPinia, setActivePinia } = await import('pinia')
    const data = new Map<string, string>([
      ['ferry:ui:dockPosition', 'right'],
      ['ferry:ui:dockWidth', '950']
    ])
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      clear: () => data.clear()
    })
    vi.stubGlobal('window', { innerHeight: 900, innerWidth: 1000 })
    setActivePinia(createPinia())
    const { useUiStore } = await import('./ui.store')
    const ui = useUiStore()
    expect(ui.dockPosition).toBe('right')
    expect(ui.dockWidth).toBe(600)
  })

  it('defaults terminalPredictiveEcho to true and persists setTerminalPredictiveEcho', async () => {
    const { ui, data } = await freshStore()
    expect(ui.terminalPredictiveEcho).toBe(true)
    ui.setTerminalPredictiveEcho(false)
    expect(ui.terminalPredictiveEcho).toBe(false)
    expect(data.get('ferry:ui:terminalPredictiveEcho')).toBe('false')
  })

  it('restores stored false terminalPredictiveEcho', async () => {
    const { ui } = await freshStore({ 'ferry:ui:terminalPredictiveEcho': 'false' })
    expect(ui.terminalPredictiveEcho).toBe(false)
  })

  it('resetTerminalAppearance leaves terminalPredictiveEcho unchanged', async () => {
    const { ui } = await freshStore()
    ui.setTerminalPredictiveEcho(false)
    ui.resetTerminalAppearance()
    expect(ui.terminalPredictiveEcho).toBe(false)
  })

  it('defaults glassUiEnabled to true (new installs), respects a stored false, and keeps promoDismissed false by default', async () => {
    const { ui: defaults } = await freshStore()
    expect(defaults.glassUiEnabled).toBe(true)
    expect(defaults.glassUiPromoDismissed).toBe(false)

    const { ui: optedOut } = await freshStore({ 'ferry:ui:glassUi': 'false' })
    expect(optedOut.glassUiEnabled).toBe(false)

    const { ui: restored } = await freshStore({
      'ferry:ui:glassUi': 'true',
      'ferry:ui:glassUiPromoDismissed': 'true'
    })
    expect(restored.glassUiEnabled).toBe(true)
    expect(restored.glassUiPromoDismissed).toBe(true)
  })

  it('initGlassUi and setGlassUiEnabled toggle ferry-glass class, persist, and sync DWM caption color', async () => {
    const { vi } = await import('vitest')
    const { INVOKE_CHANNELS } = await import('@shared/contract')
    const classes = new Set<string>()
    const invokeMock = vi.fn().mockResolvedValue({ ok: true, data: undefined })
    vi.stubGlobal('document', {
      documentElement: {
        classList: {
          toggle: (cls: string, force?: boolean) => {
            const on = force === undefined ? !classes.has(cls) : force
            if (on) classes.add(cls)
            else classes.delete(cls)
            return on
          },
          contains: (cls: string) => classes.has(cls)
        },
        style: { setProperty: vi.fn() }
      }
    })
    const { ui, data } = await freshStore({ 'ferry:ui:theme': 'dark', 'ferry:ui:glassUi': 'false' })
    vi.stubGlobal('window', { innerHeight: 900, api: { invoke: invokeMock } })

    ui.initGlassUi()
    expect(classes.has('ferry-glass')).toBe(false)

    ui.setGlassUiEnabled(true)
    expect(ui.glassUiEnabled).toBe(true)
    expect(data.get('ferry:ui:glassUi')).toBe('true')
    expect(classes.has('ferry-glass')).toBe(true)
    expect(invokeMock).toHaveBeenCalledWith(INVOKE_CHANNELS.windowSyncTheme, {
      theme: 'dark',
      captionColor: 0x0d0a09
    })

    ui.setGlassUiEnabled(false)
    expect(ui.glassUiEnabled).toBe(false)
    expect(data.get('ferry:ui:glassUi')).toBe('false')
    expect(classes.has('ferry-glass')).toBe(false)
    expect(invokeMock).toHaveBeenLastCalledWith(INVOKE_CHANNELS.windowSyncTheme, {
      theme: 'dark',
      captionColor: 0x0d0a09
    })
  })

  it('reads --ferry-caption-bg when ferry-glass is active and debounces accent theme sync', async () => {
    const { vi } = await import('vitest')
    const { INVOKE_CHANNELS } = await import('@shared/contract')
    vi.useFakeTimers()
    try {
      const classes = new Set<string>(['ferry-glass', 'dark'])
      const invokeMock = vi.fn().mockResolvedValue({ ok: true, data: undefined })
      vi.stubGlobal('CSS', { supports: () => true })
      vi.stubGlobal('getComputedStyle', () => ({
        getPropertyValue: (prop: string) => (prop === '--ferry-caption-bg' ? '#112233' : '')
      }))
      vi.stubGlobal('document', {
        documentElement: {
          classList: {
            toggle: (cls: string, force?: boolean) => {
              const on = force === undefined ? !classes.has(cls) : force
              if (on) classes.add(cls)
              else classes.delete(cls)
              return on
            },
            contains: (cls: string) => classes.has(cls)
          },
          style: { setProperty: vi.fn() }
        },
        createElement: () => ({
          width: 0,
          height: 0,
          getContext: () => ({
            fillStyle: '',
            fillRect: vi.fn(),
            getImageData: () => ({ data: new Uint8ClampedArray([0x11, 0x22, 0x33, 255]) })
          })
        })
      })

      const { ui } = await freshStore({ 'ferry:ui:theme': 'dark', 'ferry:ui:glassUi': 'false' })
      vi.stubGlobal('window', { innerHeight: 900, api: { invoke: invokeMock } })

      ui.setAccentColor('#8b5cf6')
      vi.advanceTimersByTime(300)
      expect(invokeMock).toHaveBeenCalledWith(INVOKE_CHANNELS.windowSyncTheme, expect.objectContaining({ theme: 'dark' }))

      // Glass mode: rapid accent changes debounce to a single window:syncTheme after 250ms
      ui.setGlassUiEnabled(true)
      invokeMock.mockClear()
      ui.setAccentColor('#22c55e')
      ui.setAccentColor('#f97316')
      expect(invokeMock).not.toHaveBeenCalledWith(INVOKE_CHANNELS.windowSyncTheme, expect.anything())
      vi.advanceTimersByTime(249)
      expect(invokeMock).not.toHaveBeenCalledWith(INVOKE_CHANNELS.windowSyncTheme, expect.anything())
      vi.advanceTimersByTime(1)
      expect(invokeMock.mock.calls.filter(([ch]) => ch === INVOKE_CHANNELS.windowSyncTheme)).toHaveLength(1)
      expect(invokeMock).toHaveBeenCalledWith(INVOKE_CHANNELS.windowSyncTheme, {
        theme: 'dark',
        captionColor: 0x332211
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('persists dismissGlassUiPromo, harmonizes terminalAppearance, syncs favicon, and resets cleanly on resetGlassUi', async () => {
    const { vi } = await import('vitest')
    const classes = new Set<string>()
    const faviconLink = { type: 'image/x-icon', href: './favicon.ico' }
    vi.stubGlobal('document', {
      documentElement: {
        classList: {
          toggle: (cls: string, force?: boolean) => {
            const on = force === undefined ? !classes.has(cls) : force
            if (on) classes.add(cls)
            else classes.delete(cls)
            return on
          },
          contains: (cls: string) => classes.has(cls)
        },
        style: { setProperty: vi.fn() }
      },
      querySelector: (sel: string) => (sel === 'link[rel="icon"]' ? faviconLink : null)
    })
    const { ui, data } = await freshStore({ 'ferry:ui:theme': 'dark' })
    ui.setGlassUiEnabled(true)
    ui.dismissGlassUiPromo()
    expect(ui.glassUiPromoDismissed).toBe(true)
    expect(data.get('ferry:ui:glassUiPromoDismissed')).toBe('true')
    expect(ui.terminalAppearance.theme.background).toBe('#121419')
    expect(faviconLink).toEqual({ type: 'image/svg+xml', href: './ferry-glass.svg' })

    data.clear()
    ui.resetGlassUi()
    expect(ui.glassUiEnabled).toBe(false)
    expect(ui.glassUiPromoDismissed).toBe(false)
    expect(classes.has('ferry-glass')).toBe(false)
    expect(data.size).toBe(0)
    expect(ui.terminalAppearance.theme.background).toBe('#121419')
    expect(faviconLink).toEqual({ type: 'image/x-icon', href: './favicon-classic.ico' })
  })

  it('persists Glass UI choices via settings:setUiPref and hydrates from sidecar prefs when localStorage is empty', async () => {
    const { vi } = await import('vitest')
    const { INVOKE_CHANNELS } = await import('@shared/contract')
    const classes = new Set<string>()
    const faviconLink = { type: 'image/x-icon', href: './favicon.ico' }
    const invokeMock = vi.fn().mockResolvedValue({ ok: true, data: undefined })
    vi.stubGlobal('document', {
      documentElement: {
        classList: {
          toggle: (cls: string, force?: boolean) => {
            const on = force === undefined ? !classes.has(cls) : force
            if (on) classes.add(cls)
            else classes.delete(cls)
            return on
          },
          contains: (cls: string) => classes.has(cls)
        },
        style: { setProperty: vi.fn() }
      },
      querySelector: (sel: string) => (sel === 'link[rel="icon"]' ? faviconLink : null)
    })

    const { ui, data } = await freshStore({ 'ferry:ui:glassUi': 'false' })
    vi.stubGlobal('window', { innerHeight: 900, api: { invoke: invokeMock } })

    ui.setGlassUiEnabled(true)
    ui.dismissGlassUiPromo()
    expect(invokeMock).toHaveBeenCalledWith(INVOKE_CHANNELS.settingsSetUiPref, {
      key: 'ferry:ui:glassUi',
      value: 'true'
    })
    expect(invokeMock).toHaveBeenCalledWith(INVOKE_CHANNELS.settingsSetUiPref, {
      key: 'ferry:ui:glassUiPromoDismissed',
      value: 'true'
    })

    // Simulate a fresh Neutralino launch on a new port where localStorage is empty
    data.clear()
    classes.clear()
    const { ui: restarted } = await freshStore({ 'ferry:ui:glassUi': 'false' })
    expect(restarted.glassUiEnabled).toBe(false)
    expect(restarted.glassUiPromoDismissed).toBe(false)

    restarted.hydrateFromPrefs({
      'ferry:ui:glassUi': 'true',
      'ferry:ui:glassUiPromoDismissed': 'true'
    })
    expect(restarted.glassUiEnabled).toBe(true)
    expect(restarted.glassUiPromoDismissed).toBe(true)
    expect(classes.has('ferry-glass')).toBe(true)
    expect(faviconLink).toEqual({ type: 'image/svg+xml', href: './ferry-glass.svg' })
  })

  it('resolves --ferry-caption-bg via DOM probe for Light Glass and falls back instead of sending black when canvas rejects fillStyle', async () => {
    const { vi } = await import('vitest')
    const { INVOKE_CHANNELS } = await import('@shared/contract')
    const classes = new Set<string>(['ferry-glass'])
    const invokeMock = vi.fn().mockResolvedValue({ ok: true, data: undefined })
    const probe = { style: { color: '', display: '' }, remove: vi.fn() }
    vi.stubGlobal('CSS', { supports: () => true })
    vi.stubGlobal('getComputedStyle', (el: unknown) =>
      el === probe
        ? { color: 'rgb(240, 244, 251)', getPropertyValue: () => '' }
        : { getPropertyValue: () => 'color-mix(in srgb, var(--ui-color-primary-500) 6%, #f4f6fb)' }
    )
    vi.stubGlobal('document', {
      documentElement: {
        classList: {
          toggle: (cls: string, force?: boolean) => {
            const on = force === undefined ? !classes.has(cls) : force
            if (on) classes.add(cls)
            else classes.delete(cls)
            return on
          },
          contains: (cls: string) => classes.has(cls)
        },
        style: { setProperty: vi.fn() },
        appendChild: vi.fn()
      },
      createElement: (tag: string) =>
        tag === 'span'
          ? probe
          : {
              width: 0,
              height: 0,
              getContext: () => ({
                fillStyle: '',
                fillRect: vi.fn(),
                getImageData: () => ({ data: new Uint8ClampedArray([240, 244, 251, 255]) })
              })
            }
    })

    const { ui } = await freshStore({ 'ferry:ui:theme': 'light', 'ferry:ui:glassUi': 'true' })
    vi.stubGlobal('window', { innerHeight: 900, api: { invoke: invokeMock } })

    await ui.initTheme()
    expect(probe.style.color).toBe('var(--ferry-caption-bg)')
    expect(probe.remove).toHaveBeenCalled()
    expect(invokeMock).toHaveBeenCalledWith(INVOKE_CHANNELS.windowSyncTheme, {
      theme: 'light',
      captionColor: 0xfbf4f0
    })

    // Simulate Canvas 2D rejecting an unparseable fillStyle (keeps sentinel instead of setting color)
    invokeMock.mockClear()
    vi.stubGlobal('getComputedStyle', () => ({
      color: 'color-mix(in srgb, var(--missing) 6%, #f4f6fb)',
      getPropertyValue: () => 'color-mix(in srgb, var(--missing) 6%, #f4f6fb)'
    }))
    vi.stubGlobal('document', {
      documentElement: {
        classList: {
          toggle: (cls: string, force?: boolean) => {
            const on = force === undefined ? !classes.has(cls) : force
            if (on) classes.add(cls)
            else classes.delete(cls)
            return on
          },
          contains: (cls: string) => classes.has(cls)
        },
        style: { setProperty: vi.fn() },
        appendChild: vi.fn()
      },
      createElement: (tag: string) => {
        if (tag === 'span') return probe
        let currentFill = '#000000'
        return {
          width: 0,
          height: 0,
          getContext: () => ({
            get fillStyle() {
              return currentFill
            },
            set fillStyle(val: string) {
              if (val.startsWith('#')) currentFill = val
            },
            fillRect: vi.fn(),
            getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, 255]) })
          })
        }
      }
    })

    await ui.initTheme()
    expect(invokeMock).toHaveBeenCalledWith(INVOKE_CHANNELS.windowSyncTheme, {
      theme: 'light',
      captionColor: 0xf2eeec
    })
  })

  it('protects locally modified preferences from being overwritten by delayed hydrateFromPrefs', async () => {
    const { ui, data } = await freshStore()
    ui.setGlassUiEnabled(true)

    ui.hydrateFromPrefs({
      'ferry:ui:glassUi': 'false',
      'ferry:ui:glassUiPromoDismissed': 'true'
    })

    expect(ui.glassUiEnabled).toBe(true)
    expect(data.get('ferry:ui:glassUi')).toBe('true')
    expect(ui.glassUiPromoDismissed).toBe(true)
    expect(data.get('ferry:ui:glassUiPromoDismissed')).toBe('true')
  })

  it('does not overwrite a pref written through the shared helper before hydration', async () => {
    const { ui, data } = await freshStore()
    const { writeStored } = await import('../utils/uiPref')
    writeStored('ferry:ui:monitorIntervalMs', '5000')

    ui.hydrateFromPrefs({ 'ferry:ui:monitorIntervalMs': '1000' })

    expect(data.get('ferry:ui:monitorIntervalMs')).toBe('5000')
  })

  it('defaults fresh installs to workbench preset with layoutPickerSeen false', async () => {
    const { ui } = await freshStore()
    expect(ui.layoutPreset).toBe('workbench')
    expect(ui.showActivityRail).toBe(true)
    expect(ui.sitesSidebarEnabled).toBe(true)
    expect(ui.sitesSidebarPinned).toBe(false)
    expect(ui.showLocalPane).toBe(true)
    expect(ui.toolPlacement).toBe('bottom')
    expect(ui.layoutPickerSeen).toBe(false)
  })

  it('preserves upgrading users existing showLocalPane and dockPosition on boot', async () => {
    const { ui } = await freshStore({
      'ferry:ui:showLocalPane': 'false',
      'ferry:ui:dockPosition': 'right'
    })
    expect(ui.layoutPreset).toBe('workbench')
    expect(ui.showLocalPane).toBe(false)
    expect(ui.dockPosition).toBe('right')
    expect(ui.toolPlacement).toBe('right')
  })

  it('applyLayoutPreset switches atomically between workbench and classic, and custom setters flip preset to custom', async () => {
    const { ui } = await freshStore()
    ui.applyLayoutPreset('classic')
    expect(ui.layoutPreset).toBe('classic')
    expect(ui.showActivityRail).toBe(false)
    expect(ui.sitesSidebarEnabled).toBe(false)

    ui.setToolPlacement('full', true)
    expect(ui.layoutPreset).toBe('custom')
    expect(ui.toolPlacement).toBe('full')
    expect(ui.dockPosition).toBe('bottom')
  })

  it('everyday toggleLocalPane and toggleDockPosition do not overwrite layoutPreset', async () => {
    const { ui } = await freshStore()
    expect(ui.layoutPreset).toBe('workbench')
    ui.toggleLocalPane()
    expect(ui.showLocalPane).toBe(false)
    expect(ui.layoutPreset).toBe('workbench')
    ui.toggleDockPosition()
    expect(ui.dockPosition).toBe('right')
    expect(ui.toolPlacement).toBe('right')
    expect(ui.layoutPreset).toBe('workbench')
  })

  it('snapshotLayout and restoreLayoutSnapshot round-trip all layout fields cleanly', async () => {
    const { ui } = await freshStore()
    ui.applyLayoutPreset('classic')
    const snap = ui.snapshotLayout()
    ui.applyLayoutPreset('workbench')
    ui.setSitesSidebarMode('pinned', true)
    ui.setToolPlacement('full', true)
    ui.restoreLayoutSnapshot(snap)
    expect(ui.snapshotLayout()).toEqual(snap)
  })

  it('hydrateFromPrefs restores persisted layout keys and clamps sitesSidebarWidth', async () => {
    const { ui } = await freshStore()
    ui.hydrateFromPrefs({
      'ferry:ui:layoutPreset': 'custom',
      'ferry:ui:showActivityRail': 'false',
      'ferry:ui:sitesSidebarEnabled': 'true',
      'ferry:ui:sitesSidebarPinned': 'true',
      'ferry:ui:sitesSidebarWidth': '999',
      'ferry:ui:toolPlacement': 'full',
      'ferry:ui:layoutPickerSeen': 'true'
    })
    expect(ui.layoutPreset).toBe('custom')
    expect(ui.showActivityRail).toBe(false)
    expect(ui.sitesSidebarMode).toBe('pinned')
    expect(ui.sitesSidebarWidth).toBe(420)
    expect(ui.toolPlacement).toBe('full')
    expect(ui.layoutPickerSeen).toBe(true)
  })

  it('sets --ferry-ambient-strength to 0.68 for warm accents and 1 for cool accents', async () => {
    const { vi } = await import('vitest')
    const setProperty = vi.fn()
    vi.stubGlobal('document', {
      documentElement: {
        classList: { toggle: vi.fn(), contains: () => false },
        style: { setProperty }
      }
    })
    const { ui } = await freshStore()

    for (const hex of ['#ef4444', '#f97316']) {
      setProperty.mockClear()
      ui.setAccentColor(hex)
      expect(setProperty).toHaveBeenCalledWith('--ferry-ambient-strength', '0.68')
      expect(setProperty).toHaveBeenCalledWith('--ferry-accent-analog', expect.stringMatching(/^#[0-9a-f]{6}$/i))
    }

    for (const hex of ['#0a84ff', '#14b8a6', '#8b5cf6']) {
      setProperty.mockClear()
      ui.setAccentColor(hex)
      expect(setProperty).toHaveBeenCalledWith('--ferry-ambient-strength', '1')
      expect(setProperty).toHaveBeenCalledWith('--ferry-accent-analog', expect.stringMatching(/^#[0-9a-f]{6}$/i))
    }

    ui.setAccentColor('#ef4444')
    setProperty.mockClear()
    ui.resetGlassUi()
    expect(ui.accentColor).toBe('#0a84ff')
    expect(setProperty).toHaveBeenCalledWith('--ferry-ambient-strength', '1')
    expect(setProperty).toHaveBeenCalledWith('--ferry-accent-analog', expect.stringMatching(/^#[0-9a-f]{6}$/i))
  })
})

describe('seasonal theme preference', () => {
  it('defaults seasonalThemeEnabled to true and applies ferry-season-christmas within active window', async () => {
    const { vi } = await import('vitest')
    const { createPinia, setActivePinia } = await import('pinia')
    const { useUiStore } = await import('./ui.store')
    const classes = new Set<string>(['ferry-glass'])
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => { storage.set(k, v) },
      removeItem: (k: string) => { storage.delete(k) },
      clear: () => { storage.clear() }
    })
    vi.stubGlobal('document', {
      documentElement: {
        classList: {
          toggle: (cls: string, force?: boolean) => {
            const on = force === undefined ? !classes.has(cls) : force
            if (on) classes.add(cls)
            else classes.delete(cls)
            return on
          },
          contains: (cls: string) => classes.has(cls)
        },
        style: { setProperty: vi.fn() }
      }
    })
    vi.stubGlobal('window', { innerHeight: 900, innerWidth: 1280 })

    setActivePinia(createPinia())
    const ui = useUiStore()
    expect(ui.seasonalThemeEnabled).toBe(true)

    ui.initSeasonalTheme(Date.parse('2026-12-24T12:00:00Z'))
    expect(ui.activeSeasonId).toBe('christmas')
    expect(classes.has('ferry-season-christmas')).toBe(true)
    expect(classes.has('ferry-glass')).toBe(true)

    ui.setSeasonalThemeEnabled(false)
    expect(storage.get('ferry:ui:seasonalTheme')).toBe('false')
    expect(ui.activeSeasonId).toBeNull()
    expect(classes.has('ferry-season-christmas')).toBe(false)
    expect(classes.has('ferry-glass')).toBe(true)

    ui.toggleSeasonalTheme()
    expect(storage.get('ferry:ui:seasonalTheme')).toBe('true')
    expect(ui.activeSeasonId).toBe('christmas')
    expect(classes.has('ferry-season-christmas')).toBe(true)
    vi.unstubAllGlobals()
  })

  it('never applies ferry-season-christmas outside the active window even when enabled', async () => {
    const { vi } = await import('vitest')
    const { createPinia, setActivePinia } = await import('pinia')
    const { useUiStore } = await import('./ui.store')
    const classes = new Set<string>(['ferry-glass'])
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => { storage.set(k, v) },
      removeItem: (k: string) => { storage.delete(k) },
      clear: () => { storage.clear() }
    })
    vi.stubGlobal('document', {
      documentElement: {
        classList: {
          toggle: (cls: string, force?: boolean) => {
            const on = force === undefined ? !classes.has(cls) : force
            if (on) classes.add(cls)
            else classes.delete(cls)
            return on
          },
          contains: (cls: string) => classes.has(cls)
        },
        style: { setProperty: vi.fn() }
      }
    })
    vi.stubGlobal('window', { innerHeight: 900, innerWidth: 1280 })

    setActivePinia(createPinia())
    const ui = useUiStore()
    expect(ui.seasonalThemeEnabled).toBe(true)
    ui.initSeasonalTheme(Date.parse('2027-01-03T00:00:00Z'))
    expect(ui.activeSeasonId).toBeNull()
    expect(classes.has('ferry-season-christmas')).toBe(false)
    vi.unstubAllGlobals()
  })

  it('defaults corrupted ferry:ui:seasonalTheme localStorage values safely to true', async () => {
    const { vi } = await import('vitest')
    const { createPinia, setActivePinia } = await import('pinia')
    const { useUiStore } = await import('./ui.store')
    const storage = new Map<string, string>([['ferry:ui:seasonalTheme', 'corrupted-value']])
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => { storage.set(k, v) },
      removeItem: (k: string) => { storage.delete(k) },
      clear: () => { storage.clear() }
    })
    vi.stubGlobal('window', { innerHeight: 900, innerWidth: 1280 })

    setActivePinia(createPinia())
    const ui = useUiStore()
    expect(ui.seasonalThemeEnabled).toBe(true)
    vi.unstubAllGlobals()
  })
})
