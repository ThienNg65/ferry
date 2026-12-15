// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import ConnectWorkspacePanel from '../ConnectWorkspacePanel.vue'

vi.mock('@nuxt/ui/components/Checkbox.vue', () => ({
  default: {
    props: ['modelValue', 'label'],
    emits: ['update:modelValue'],
    template:
      '<label><input type="checkbox" :checked="modelValue" @change="$emit(\'update:modelValue\', $event.target.checked)" />{{ label }}</label>'
  }
}))

vi.mock('../../../api', () => ({
  invoke: vi.fn().mockResolvedValue({ version: '1.4.0' }),
  onEvent: vi.fn(() => () => {})
}))

vi.mock('../../../composables/useNotify', () => ({
  useNotify: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() })
}))

const UInputStub = {
  props: ['modelValue', 'type', 'inputmode', 'placeholder'],
  emits: ['update:modelValue'],
  template:
    '<input :value="modelValue" :type="type || \'text\'" :inputmode="inputmode" :placeholder="placeholder" @input="$emit(\'update:modelValue\', $event.target.value)" />'
}

const UFormFieldStub = {
  props: ['label', 'error'],
  template:
    '<div class="form-field"><label>{{ label }}</label><slot /><p v-if="error" class="field-error">{{ error }}</p></div>'
}

function mountPanel(props: Record<string, unknown> = {}) {
  return mount(ConnectWorkspacePanel, {
    props: { selectedSite: null, ...props },
    attachTo: document.body,
    global: {
      stubs: {
        UCard: { template: '<div><slot name="header" /><slot /><slot name="footer" /></div>' },
        UFormField: UFormFieldStub,
        UInput: UInputStub,
        PasswordInput: {
          props: ['modelValue', 'label'],
          emits: ['update:modelValue'],
          template:
            '<input type="password" :data-password-label="label" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />'
        },
        UCheckbox: {
          props: ['modelValue', 'label'],
          emits: ['update:modelValue'],
          template:
            '<label><input type="checkbox" :checked="modelValue" @change="$emit(\'update:modelValue\', $event.target.checked)" />{{ label }}</label>'
        },
        UButton: {
          props: ['type', 'label', 'disabled'],
          template: '<button :type="type || \'button\'" :disabled="disabled"><slot>{{ label }}</slot></button>'
        },
        UDropdownMenu: { template: '<div><slot /></div>' },
        UAlert: { props: ['title'], template: '<div role="alert">{{ title }}</div>' },
        HelpTooltip: true,
        ReconnectBanner: true,
        SiteDetailsPanel: { props: ['closeLabel'], template: '<div :data-close-label="closeLabel" />' },
        UIcon: true
      }
    }
  })
}

describe('ConnectWorkspacePanel', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it('switches auth fields via the 3-way segmented radiogroup', async () => {
    const w = mountPanel()
    const radiogroup = w.get('[role="radiogroup"]')
    expect(radiogroup.findAll('input[type="radio"]')).toHaveLength(3)
    expect(w.find('[data-password-label="password"]').exists()).toBe(true)

    await w.get('input[type="radio"][value="privateKey"]').setValue(true)
    expect(w.text()).toContain('Private key file')
    expect(w.find('[data-password-label="password"]').exists()).toBe(false)
    expect(w.find('[data-password-label="passphrase"]').exists()).toBe(true)

    await w.get('input[type="radio"][value="agent"]').setValue(true)
    expect(w.text()).not.toContain('Private key file')
    expect(w.find('[data-password-label="passphrase"]').exists()).toBe(false)
    w.unmount()
  })

  it('uses inputmode="numeric" on Port and rejects 0, >65535, and non-numeric values', async () => {
    const w = mountPanel()
    const portInput = w.get('input[inputmode="numeric"]')
    expect(portInput.attributes('type')).toBe('text')

    for (const bad of ['0', '70000', 'abc']) {
      await portInput.setValue(bad)
      await portInput.trigger('blur')
      expect(w.text()).toContain('Port must be between 1 and 65535')
    }

    await portInput.setValue('2222')
    await portInput.trigger('blur')
    expect(w.text()).not.toContain('Port must be between 1 and 65535')
    w.unmount()
  })

  it('progressively discloses "Also save the password" only when password is non-empty', async () => {
    const w = mountPanel()
    expect(w.text()).not.toContain('Also save the password when saving as a site')

    const pwInput = w.get('[data-password-label="password"]')
    await pwInput.setValue('s3cret')
    expect(w.text()).toContain('Also save the password when saving as a site')

    await pwInput.setValue('')
    expect(w.text()).not.toContain('Also save the password when saving as a site')
    w.unmount()
  })

  it('routes focus to the first invalid field (Host) on invalid submit', async () => {
    const w = mountPanel()
    const hostInput = w.get('input[placeholder="example.com"]').element as HTMLInputElement
    expect(document.activeElement).not.toBe(hostInput)

    await w.get('form#ferry-quick-connect-form').trigger('submit')
    expect(w.text()).toContain('Host is required')
    expect(document.activeElement).toBe(hostInput)
    w.unmount()
  })

  it('passes close-label="Back to Sites" to SiteDetailsPanel in compact mode', () => {
    const selectedSite = {
      id: 's1',
      name: 'Prod',
      host: '127.0.0.1',
      port: 2299,
      username: 'ferrytest',
      authMethod: 'password' as const,
      hasPassword: true,
      hasPassphrase: false,
      createdAt: '',
      updatedAt: ''
    }
    const desktop = mountPanel({ selectedSite, showBackButton: false })
    expect(desktop.get('[data-close-label]').attributes('data-close-label')).toBe('Back to Quick Connect')
    desktop.unmount()

    const compact = mountPanel({ selectedSite, showBackButton: true })
    expect(compact.get('[data-close-label]').attributes('data-close-label')).toBe('Back to Sites')
    compact.unmount()
  })

  it('supports headingTag="h1" and hiding version footer for SessionManagerView', async () => {
    const w = mountPanel({ headingTag: 'h1', showVersionFooter: false })
    await Promise.resolve()
    expect(w.find('h1#connect-panel-heading').exists()).toBe(true)
    expect(w.text()).not.toContain('Ferry v1.4.0')
    w.unmount()
  })
})
