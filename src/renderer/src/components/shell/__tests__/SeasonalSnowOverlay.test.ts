// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import SeasonalSnowOverlay from '../SeasonalSnowOverlay.vue'
import { useUiStore } from '../../../stores/ui.store'

describe('SeasonalSnowOverlay', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders 18 non-interactive aria-hidden flakes when Christmas season and Glass UI are active', () => {
    const ui = useUiStore()
    ui.setGlassUiEnabled(true)
    ui.initSeasonalTheme(Date.parse('2026-12-24T12:00:00Z'))

    const w = mount(SeasonalSnowOverlay)
    const layer = w.find('[data-seasonal-snow]')
    expect(layer.exists()).toBe(true)
    expect(layer.attributes('aria-hidden')).toBe('true')
    expect(layer.classes()).toContain('pointer-events-none')
    expect(w.findAll('[data-snow-flake]').length).toBe(18)
    w.unmount()
  })

  it('does not render when Reduce transparency (Classic mode) is active or seasonal theme is off', async () => {
    const ui = useUiStore()
    ui.initSeasonalTheme(Date.parse('2026-12-24T12:00:00Z'))
    ui.setGlassUiEnabled(false)

    const w = mount(SeasonalSnowOverlay)
    expect(w.find('[data-seasonal-snow]').exists()).toBe(false)

    ui.setGlassUiEnabled(true)
    ui.setSeasonalThemeEnabled(false)
    await w.vm.$nextTick()
    expect(w.find('[data-seasonal-snow]').exists()).toBe(false)
    w.unmount()
  })

  it('pauses animation when document becomes hidden and removes listener on unmount', async () => {
    const removeSpy = vi.spyOn(document, 'removeEventListener')
    const ui = useUiStore()
    ui.setGlassUiEnabled(true)
    ui.initSeasonalTheme(Date.parse('2026-12-24T12:00:00Z'))

    const w = mount(SeasonalSnowOverlay)
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
    await w.vm.$nextTick()
    expect(w.find('[data-seasonal-snow]').classes()).toContain('ferry-snow-paused')

    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    document.dispatchEvent(new Event('visibilitychange'))
    await w.vm.$nextTick()
    expect(w.find('[data-seasonal-snow]').classes()).not.toContain('ferry-snow-paused')

    w.unmount()
    expect(removeSpy).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
  })
})
