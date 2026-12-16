// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { INVOKE_CHANNELS } from '@shared/contract'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { invoke } from '../../../api'
import { useLicenseStore } from '../../../stores/license.store'
import { useSettingsDialog } from '../../../composables/useSettingsDialog'
import SettingsDialog from '../SettingsDialog.vue'

vi.mock('../../../api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../api')>(),
  invoke: vi.fn(),
  onEvent: vi.fn(() => () => {})
}))

vi.mock('../../../composables/useNotify', () => ({
  useNotify: () => ({ success: vi.fn(), error: vi.fn(), prompt: vi.fn() })
}))

vi.mock('../../../composables/useConfirm', () => ({
  useConfirm: () => vi.fn().mockResolvedValue(true)
}))

vi.mock('@nuxt/ui/components/ColorPicker.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@nuxt/ui/components/Switch.vue', () => ({
  default: { props: ['modelValue'], template: '<input type="checkbox" :checked="modelValue" />' }
}))

const stubs = {
  UModal: {
    props: ['open'],
    template: '<div v-if="open"><slot name="header" /><slot name="body" /><slot name="footer" /></div>'
  },
  UButton: { props: ['label'], template: '<button type="button">{{ label }}<slot /></button>' },
  UInput: { props: ['modelValue'], template: '<input :value="modelValue" />' },
  USelect: { props: ['modelValue', 'items'], template: '<select :value="modelValue"><option v-for="item in items" :key="item.value" :value="item.value">{{ item.label }}</option></select>' },
  URadioGroup: true,
  UBadge: true,
  UAlert: true,
  UIcon: true,
  UTooltip: { template: '<div><slot /></div>' },
  UPopover: { template: '<div><slot /><slot name="content" /></div>' },
  TerminalAppearanceSettings: true,
  PasswordInput: true
}

describe('SettingsDialog Mac App Store licensing visibility', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.resetAllMocks()
    useSettingsDialog().close()
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }))
    vi.mocked(invoke).mockImplementation(async (channel) => {
      if (channel === INVOKE_CHANNELS.settingsGet) {
        return { openTabSiteIds: [], bandwidthLimitKBps: null, defaultProxy: null, autoCheckUpdates: true, historyRetentionDays: 90 } as never
      }
      if (channel === INVOKE_CHANNELS.knownHostsList) return [] as never
      if (channel === INVOKE_CHANNELS.companionAiGetConfig) return { provider: 'none', endpoint: '', model: '', hasApiKey: false } as never
      if (channel === INVOKE_CHANNELS.updateGetStatus) {
        return { status: 'idle', currentVersion: '1.9.1', availableVersion: null, progress: null, error: null, lastCheckedAt: null, managedBy: null } as never
      }
      return undefined as never
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('falls back to Appearance and never renders License & Plan when a hidden license tab is requested', async () => {
    useLicenseStore().status = {
      ...useLicenseStore().status,
      storeBuild: true,
      tier: 'commercial',
      isPro: true
    }
    useSettingsDialog().open('license')

    const wrapper = mount(SettingsDialog, {
      attachTo: document.body,
      props: { open: true },
      global: { stubs }
    })
    await flushPromises()

    expect(wrapper.find('#settings-tab-license').exists()).toBe(false)
    expect(wrapper.find('#settings-panel-license').exists()).toBe(false)
    expect(wrapper.get('#settings-panel-appearance').isVisible()).toBe(true)
    wrapper.unmount()
  })
})
