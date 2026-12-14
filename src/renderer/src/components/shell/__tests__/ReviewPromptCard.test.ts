// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import ReviewPromptCard from '../ReviewPromptCard.vue'
import { useReviewPromptStore } from '../../../stores/reviewPrompt.store'

const announceMock = vi.fn()

vi.mock('../../../composables/useNotify', () => ({
  NOTIFY_LIVE_REGION_ID: 'ferry-notify-live',
  announce: (...args: unknown[]) => announceMock(...args),
  useNotify: () => ({
    success: vi.fn(),
    error: vi.fn(),
    prompt: vi.fn()
  })
}))

vi.mock('../../../bridge/neutralinoApi', () => ({
  openExternal: vi.fn(async () => {}),
  openMicrosoftStoreReview: vi.fn(async () => {}),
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

describe('ReviewPromptCard', () => {
  const wrappers: VueWrapper[] = []

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    vi.clearAllMocks()
    Object.defineProperty(window.navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      configurable: true
    })
  })

  afterEach(() => {
    while (wrappers.length > 0) {
      wrappers.pop()?.unmount()
    }
    document.body.innerHTML = ''
  })

  it('renders non-blocking card, announces via ariaNotify without stealing focus, and supports actions', async () => {
    const triggerBtn = document.createElement('button')
    document.body.appendChild(triggerBtn)
    triggerBtn.focus()

    const store = useReviewPromptStore()
    store.visible = true

    const w = mount(ReviewPromptCard, {
      attachTo: document.body,
      global: { stubs }
    })
    wrappers.push(w)
    await nextTick()

    expect(w.text()).toContain('Finding Ferry useful?')
    expect(document.activeElement).toBe(triggerBtn)
    expect(announceMock).toHaveBeenCalledWith(expect.stringContaining('Actions available'))

    const rateBtn = w.findAll('button').find((b) => b.text().includes('Rate on Microsoft Store'))!
    const rateSpy = vi.spyOn(store, 'acceptRate').mockResolvedValue()
    await rateBtn.trigger('click')
    expect(rateSpy).toHaveBeenCalledOnce()

    triggerBtn.focus()
    const laterBtn = w.findAll('button').find((b) => b.text().includes('Later'))!
    const laterEl = laterBtn.element as HTMLElement
    laterEl.focus()
    await laterBtn.trigger('click')
    expect(store.visible).toBe(false)
    expect(store.persisted.status).toBe('snoozed')
    expect(document.activeElement).toBe(triggerBtn)
  })

  it('supports Escape key inside card and permanent opt-out', async () => {
    const store = useReviewPromptStore()
    store.visible = true

    const w = mount(ReviewPromptCard, {
      attachTo: document.body,
      global: { stubs }
    })
    wrappers.push(w)
    await nextTick()

    const optOutBtn = w.findAll('button').find((b) => b.text().includes("Don't ask again"))!
    await optOutBtn.trigger('click')
    expect(store.persisted.status).toBe('opted_out')
    expect(store.visible).toBe(false)

    store.visible = true
    store.persisted.status = 'eligible'
    await nextTick()
    await w.get('[tabindex="-1"]').trigger('keydown', { key: 'Escape' })
    expect(store.visible).toBe(false)
    expect(store.persisted.status).toBe('snoozed')
  })
})
