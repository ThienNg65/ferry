// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { INVOKE_CHANNELS } from '@shared/contract'
import { invoke } from '../../../api'
import { useLicenseStore } from '../../../stores/license.store'
import { useSessionsStore } from '../../../stores/sessions.store'
import { useTerminalHighlightStore } from '../../../stores/terminalHighlight.store'
import { useTerminalStreamsStore } from '../../../stores/terminalStreams.store'
import { useSettingsDialog } from '../../../composables/useSettingsDialog'
import TerminalHighlighterMenu from '../TerminalHighlighterMenu.vue'

vi.mock('../../../api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../api')>(),
  invoke: vi.fn(),
  onEvent: vi.fn(() => () => {})
}))

const stubs = {
  USwitch: {
    props: ['modelValue', 'ariaLabel'],
    emits: ['update:modelValue'],
    template:
      '<input type="checkbox" :aria-label="ariaLabel" :checked="modelValue" @change="$emit(\'update:modelValue\', $event.target.checked)" />'
  },
  UPopover: {
    props: ['open'],
    emits: ['update:open'],
    template: '<div><slot /><slot name="content" /></div>'
  },
  UTooltip: { template: '<div><slot /></div>' },
  UButton: {
    props: ['ariaLabel', 'icon'],
    emits: ['click'],
    template: '<button type="button" :aria-label="ariaLabel" @click="$emit(\'click\', $event)"><slot /></button>'
  },
  UIcon: { template: '<span />' },
  ProBadge: { template: '<span data-pro-badge />' }
}

describe('TerminalHighlighterMenu', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    useSettingsDialog().close()
    vi.mocked(invoke).mockImplementation(async (channel, payload) => {
      if (channel === INVOKE_CHANNELS.terminalHighlightSetConfig) return payload
      return undefined
    })
  })

  it('toggles Sysadmin / Linux live and shows alt-screen pause banner', async () => {
    const sessions = useSessionsStore()
    sessions.tabs[0].sessionId = 'sess-1'
    const streams = useTerminalStreamsStore()
    const highlightStore = useTerminalHighlightStore()

    const wrapper = mount(TerminalHighlighterMenu, { global: { stubs } })

    await wrapper.find('[data-highlight-profile="sysadmin"]').trigger('click')
    await flushPromises()
    expect(highlightStore.effectiveProfileForSession('sess-1')).toBe('sysadmin')
    expect(wrapper.find('[data-highlighter-alt-paused]').exists()).toBe(false)

    streams.setAlternateScreen('sess-1', true)
    await flushPromises()
    expect(wrapper.find('[data-highlighter-alt-paused]').exists()).toBe(true)

    await wrapper.find('[data-open-highlight-settings]').trigger('click')
    const dlg = useSettingsDialog()
    expect(dlg.isOpen.value).toBe(true)
    expect(dlg.consumeRequestedTab()).toBe('terminal')
    expect(dlg.consumeRequestedSection()).toBe('highlight')
    wrapper.unmount()
  })

  it('gates Network / Cisco profile on Free and allows it on Pro', async () => {
    const license = useLicenseStore()
    const sessions = useSessionsStore()
    sessions.tabs[0].sessionId = 'sess-1'
    const highlightStore = useTerminalHighlightStore()

    const wrapper = mount(TerminalHighlighterMenu, { global: { stubs } })

    license.status.isPro = false
    await wrapper.find('[data-highlight-profile="network"]').trigger('click')
    await flushPromises()
    expect(highlightStore.effectiveProfileForSession('sess-1')).toBe('off')

    license.status.isPro = true
    await wrapper.find('[data-highlight-profile="network"]').trigger('click')
    await flushPromises()
    expect(highlightStore.effectiveProfileForSession('sess-1')).toBe('network')
    wrapper.unmount()
  })
})
