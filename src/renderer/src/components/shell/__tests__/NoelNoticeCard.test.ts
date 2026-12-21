// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import NoelNoticeCard from '../NoelNoticeCard.vue'
import { useUiStore } from '../../../stores/ui.store'
import { openExternal } from '../../../bridge/neutralinoApi'

vi.mock('../../../composables/useNotify', () => ({
  NOTIFY_LIVE_REGION_ID: 'ferry-notify-live',
  announce: vi.fn(),
  useNotify: () => ({ success: vi.fn(), error: vi.fn(), prompt: vi.fn() })
}))

vi.mock('../../../bridge/neutralinoApi', () => ({
  openExternal: vi.fn(async () => {}),
  isNeutralinoRuntime: () => false,
  registerBeforeWindowClose: () => () => {}
}))

const stubs = {
  UIcon: true,
  UButton: {
    props: ['label', 'disabled', 'loading'],
    template: '<button type="button" v-bind="$attrs"><slot>{{ label }}</slot></button>'
  }
}

describe('NoelNoticeCard', () => {
  const wrappers: VueWrapper[] = []

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 24, 12))
    setActivePinia(createPinia())
    localStorage.clear()
    vi.clearAllMocks()
  })

  afterEach(() => {
    while (wrappers.length > 0) wrappers.pop()?.unmount()
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  function render() {
    const w = mount(NoelNoticeCard, { attachTo: document.body, global: { stubs } })
    wrappers.push(w)
    return w
  }

  function buttonByText(w: VueWrapper, text: string) {
    const button = w.findAll('button').find((b) => b.text().includes(text))
    if (!button) throw new Error(`button not found: ${text}`)
    return button
  }

  it('shows the holiday message and discounted price', async () => {
    const w = render()
    await nextTick()
    expect(w.text()).toContain('Christmas is almost here')
    expect(w.text()).toContain('$29.25')
  })

  it('opens the pricing page and dismisses', async () => {
    const ui = useUiStore()
    const w = render()
    await nextTick()
    await buttonByText(w, 'View 25% off').trigger('click')
    expect(openExternal).toHaveBeenCalledWith('https://www.ferryssh.com/pricing')
    expect(ui.noelNoticeDismissed).toBe(true)
  })

  it('turns the theme off and dismisses', async () => {
    const ui = useUiStore()
    const w = render()
    await nextTick()
    await buttonByText(w, 'Turn off theme').trigger('click')
    expect(ui.noelThemeEnabled).toBe(false)
    expect(ui.noelNoticeDismissed).toBe(true)
  })

  it('dismisses on Escape and keeps the theme on', async () => {
    const ui = useUiStore()
    const w = render()
    await nextTick()
    await w.find('[tabindex="-1"]').trigger('keydown', { key: 'Escape' })
    expect(ui.noelNoticeDismissed).toBe(true)
    expect(ui.noelThemeEnabled).toBe(true)
  })
})
