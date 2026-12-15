// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { INVOKE_CHANNELS } from '@shared/contract'
import { invoke } from '../../../api'
import { useCompanionStore } from '../../../stores/companion.store'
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
  default: {
    props: ['modelValue', 'ariaLabel'],
    emits: ['update:modelValue'],
    template: '<input type="checkbox" :aria-label="ariaLabel" :checked="modelValue" />'
  }
}))

const stubs = {
  UModal: {
    props: ['open'],
    template: '<div v-if="open"><slot name="header" /><slot name="body" /><slot name="footer" /></div>'
  },
  UButton: { props: ['label'], template: '<button type="button">{{ label }}<slot /></button>' },
  UInput: { props: ['modelValue'], template: '<input :value="modelValue" />' },
  USelect: {
    props: ['modelValue', 'items'],
    template: '<select :value="modelValue"><option v-for="i in items" :key="i.value" :value="i.value">{{ i.label }}</option></select>'
  },
  URadioGroup: {
    props: ['modelValue', 'items'],
    template: '<div data-ai-provider-options><span v-for="i in items" :key="i.value" :data-provider-option="i.value">{{ i.label }}</span></div>'
  },
  UBadge: true,
  UAlert: true,
  UIcon: true,
  UTooltip: { template: '<div><slot /></div>' },
  UPopover: { template: '<div><slot /><slot name="content" /></div>' },
  TerminalAppearanceSettings: true,
  PasswordInput: true
}

const mockUpdateState = {
  status: 'idle',
  currentVersion: '1.9.1',
  availableVersion: null,
  progress: null,
  error: null,
  lastCheckedAt: null,
  managedBy: null
}

describe('SettingsDialog AI provider options', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.resetAllMocks()
  })

  it('hides ferry-pro when not saved and shows built-in and unlimited Gemini labels', async () => {
    vi.mocked(invoke).mockImplementation(async (channel) => {
      if (channel === INVOKE_CHANNELS.companionAiGetConfig) {
        return { provider: 'none', endpoint: '', model: '', hasApiKey: false }
      }
      if (channel === INVOKE_CHANNELS.updateGetStatus) {
        return mockUpdateState
      }
      return undefined
    })

    const w = mount(SettingsDialog, { props: { open: true }, global: { stubs } })
    await flushPromises()
    const options = w.find('#settings-panel-companion [data-ai-provider-options]')
    expect(options.find('[data-provider-option="gemini"]').text()).toBe('Google Gemini (BYO Key, Unlimited)')
    expect(options.find('[data-provider-option="ferry-pro"]').exists()).toBe(false)
    w.unmount()
  })

  it('keeps ferry-pro selectable as legacy when already saved', async () => {
    vi.mocked(invoke).mockImplementation(async (channel) => {
      if (channel === INVOKE_CHANNELS.companionAiGetConfig) {
        return { provider: 'ferry-pro', endpoint: 'https://proxy.example.com', model: 'gemini-4-hydrogen', hasApiKey: true }
      }
      if (channel === INVOKE_CHANNELS.updateGetStatus) {
        return mockUpdateState
      }
      return undefined
    })

    const companion = useCompanionStore()
    companion.aiConfig = { provider: 'ferry-pro', endpoint: 'https://proxy.example.com', model: 'gemini-4-hydrogen', hasApiKey: true }
    companion.aiConfigFetched = true

    const w = mount(SettingsDialog, { props: { open: true }, global: { stubs } })
    await flushPromises()
    const legacy = w.find('#settings-panel-companion [data-provider-option="ferry-pro"]')
    expect(legacy.exists()).toBe(true)
    expect(legacy.text()).toBe('Ferry Pro Managed AI (legacy)')
    w.unmount()
  })

  it('hides saved legacy ferry-pro when the build does not offer it', async () => {
    const config = { provider: 'ferry-pro', endpoint: 'https://proxy.example.com', model: 'gemini-4-hydrogen', hasApiKey: true, availableProviders: ['none', 'gemini'] }
    vi.mocked(invoke).mockImplementation(async (channel) => {
      if (channel === INVOKE_CHANNELS.companionAiGetConfig) return config
      if (channel === INVOKE_CHANNELS.updateGetStatus) return mockUpdateState
      return undefined
    })

    const companion = useCompanionStore()
    companion.aiConfig = config as typeof companion.aiConfig
    companion.aiConfigFetched = true

    const w = mount(SettingsDialog, { props: { open: true }, global: { stubs } })
    await flushPromises()
    const options = w.find('#settings-panel-companion [data-ai-provider-options]')
    expect(options.find('[data-provider-option="gemini"]').exists()).toBe(true)
    expect(options.find('[data-provider-option="ferry-pro"]').exists()).toBe(false)
    w.unmount()
  })
})
