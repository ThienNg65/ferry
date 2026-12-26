// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { INVOKE_CHANNELS } from '@shared/contract'
import { invoke } from '../../../api'
import { useLicenseStore } from '../../../stores/license.store'
import { useTerminalHighlightStore } from '../../../stores/terminalHighlight.store'
import TerminalHighlightSettings from '../TerminalHighlightSettings.vue'

vi.mock('../../../api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../api')>(),
  invoke: vi.fn(),
  onEvent: vi.fn(() => () => {})
}))

vi.mock('../../../composables/useNotify', () => ({
  useNotify: () => ({ success: vi.fn(), error: vi.fn(), prompt: vi.fn() })
}))

const stubs = {
  USwitch: {
    props: ['modelValue', 'ariaLabel'],
    emits: ['update:modelValue'],
    template:
      '<input type="checkbox" :aria-label="ariaLabel" :checked="modelValue" @change="$emit(\'update:modelValue\', $event.target.checked)" />'
  },
  SettingsRow: { props: ['label', 'description'], template: '<div><slot /></div>' },
  ProBadge: { template: '<span data-pro-badge />' },
  UIcon: { template: '<span />' },
  UInput: {
    props: ['modelValue', 'placeholder', 'ariaLabel'],
    emits: ['update:modelValue'],
    template:
      '<input :aria-label="ariaLabel" :placeholder="placeholder" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />'
  },
  UButton: {
    props: ['disabled', 'loading', 'ariaLabel'],
    emits: ['click'],
    template:
      '<button type="button" :aria-label="ariaLabel" :disabled="disabled || loading" @click="$emit(\'click\', $event)"><slot /></button>'
  }
}

describe('TerminalHighlightSettings', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    vi.mocked(invoke).mockImplementation(async (channel, payload) => {
      if (channel === INVOKE_CHANNELS.terminalHighlightGetConfig) {
        return { defaultProfile: 'sysadmin', customRules: [] }
      }
      if (channel === INVOKE_CHANNELS.terminalHighlightValidateRule) {
        return { valid: true }
      }
      if (channel === INVOKE_CHANNELS.terminalHighlightSetConfig) {
        return payload
      }
      if (channel === INVOKE_CHANNELS.terminalHighlightExportJson) {
        return JSON.stringify({ schemaVersion: 1, exportedAt: '2026-12-26T00:00:00Z', rules: [] })
      }
      if (channel === INVOKE_CHANNELS.terminalHighlightImportJson) {
        return {
          imported: 1,
          skipped: 0,
          config: {
            defaultProfile: 'sysadmin',
            customRules: [
              {
                id: 'imp-1',
                name: 'Imported Trace',
                pattern: 'trace-\\d+',
                caseInsensitive: false,
                color: '#29b8db',
                enabled: true
              }
            ]
          }
        }
      }
      if (channel === INVOKE_CHANNELS.dialogPickSaveFile) {
        return 'C:\\temp\\rules.json'
      }
      return undefined
    })
  })

  it('creates, reorders, exports, and imports custom rules for Pro users and renders live preview', async () => {
    const license = useLicenseStore()
    license.status.isPro = true
    const store = useTerminalHighlightStore()

    const wrapper = mount(TerminalHighlightSettings, { global: { stubs } })
    await flushPromises()

    expect(wrapper.find('[data-highlight-preview]').text()).toContain('ERROR')

    await wrapper.find('[data-add-highlight-rule]').trigger('click')
    expect(wrapper.find('[data-highlight-rule-editor]').exists()).toBe(true)

    const inputs = wrapper.find('[data-highlight-rule-editor]').findAll('input')
    await inputs[0].setValue('Request ID')
    await inputs[1].setValue('req-[0-9]+')
    await wrapper.find('[data-save-highlight-rule]').trigger('click')
    await flushPromises()

    expect(store.customRules).toHaveLength(1)
    expect(store.customRules[0].name).toBe('Request ID')

    await wrapper.find('[data-export-highlight-rules]').trigger('click')
    await flushPromises()
    expect(invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.terminalHighlightExportJson)
    expect(invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.fsLocalWriteFile, {
      path: 'C:\\temp\\rules.json',
      content: expect.any(String)
    })

    await wrapper.find('[data-import-highlight-rules]').trigger('click')
    await flushPromises()
    expect(invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.terminalHighlightImportJson, { mode: 'merge' })
    expect(store.customRules).toHaveLength(1)
    expect(store.customRules[0].name).toBe('Imported Trace')
    wrapper.unmount()
  })
})
