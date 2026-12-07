// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { INVOKE_CHANNELS } from '@shared/contract'
import * as api from '../../../api'
import { useSessionsStore } from '../../../stores/sessions.store'

vi.mock('@nuxt/ui/components/Checkbox.vue', () => ({
  default: {
    name: 'UCheckbox',
    props: { modelValue: Boolean, label: String },
    emits: ['update:modelValue'],
    template:
      '<label><input type="checkbox" :checked="modelValue" @change="$emit(\'update:modelValue\', $event.target.checked)" /><span>{{ label }}</span></label>'
  }
}))

import ConnectionModals from '../ConnectionModals.vue'

vi.mock('../../../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api')>()
  return {
    ...actual,
    invoke: vi.fn(),
    onEvent: vi.fn(() => () => {})
  }
})

const UModalStub = defineComponent({
  name: 'UModal',
  props: { open: Boolean, title: String, content: Object },
  emits: ['update:open'],
  template: '<div v-if="open" data-testid="modal" :data-title="title"><slot name="body" /><slot name="footer" /></div>'
})

const UButtonStub = defineComponent({
  name: 'UButton',
  props: { disabled: Boolean, loading: Boolean },
  emits: ['click'],
  template: '<button :disabled="disabled || loading" @click="$emit(\'click\', $event)"><slot /></button>'
})

const UInputStub = defineComponent({
  name: 'UInput',
  props: { modelValue: String },
  emits: ['update:modelValue', 'keyup'],
  template: '<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />'
})

const UCheckboxStub = defineComponent({
  name: 'UCheckbox',
  props: { modelValue: Boolean, label: String },
  emits: ['update:modelValue'],
  template: '<label><input type="checkbox" :checked="modelValue" @change="$emit(\'update:modelValue\', $event.target.checked)" /><span>{{ label }}</span></label>'
})

const stubs = {
  UModal: UModalStub,
  UCheckbox: UCheckboxStub,
  UButton: UButtonStub,
  UInput: UInputStub,
  UBadge: { template: '<span><slot /></span>' },
  UAlert: { template: '<div />' },
  UFormField: { template: '<div><slot /></div>' },
  PasswordInput: UInputStub
}

describe('ConnectionModals (P3-4)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('pins host-key & 2FA responses to requestId, initializes keyboardAnswers immediately, and disables submit while IPC is in flight', async () => {
    const store = useSessionsStore()
    store.activeTab.sessionId = 'sess-1'
    store.pendingHostKeyPrompts.push({
      requestId: 'hk-1',
      sessionId: 'sess-1',
      host: 'example.com',
      port: 22,
      fingerprint: 'SHA256:abc'
    })
    store.pendingKeyboardPrompts.push({
      requestId: 'kbi-1',
      sessionId: 'sess-1',
      name: '2FA',
      instructions: 'Enter OTP',
      prompts: [{ prompt: 'Code:', echo: true }]
    })

    let resolveHk!: () => void
    let resolveKbi!: () => void
    vi.mocked(api.invoke).mockImplementation((channel) => {
      if (channel === INVOKE_CHANNELS.sessionHostKeyRespond) {
        return new Promise<void>((r) => { resolveHk = r })
      }
      if (channel === INVOKE_CHANNELS.sessionKeyboardInteractiveRespond) {
        return new Promise<void>((r) => { resolveKbi = r })
      }
      return Promise.resolve(undefined)
    })

    const wrapper = mount(ConnectionModals, { global: { stubs } })
    await flushPromises()

    // Immediate watcher initialized keyboardAnswers for kbi-1
    const input = wrapper.find('input')
    expect(input.exists()).toBe(true)
    await input.setValue('654321')

    const trustBtn = wrapper.findAll('button').find((b) => b.text().includes('Trust & connect'))!
    const submitBtn = wrapper.findAll('button').find((b) => b.text().includes('Submit'))!

    await trustBtn.trigger('click')
    await submitBtn.trigger('click')

    // Disabled while IPC in flight, and clicking again does not fire duplicate IPC
    expect(trustBtn.attributes('disabled')).toBeDefined()
    expect(submitBtn.attributes('disabled')).toBeDefined()
    await trustBtn.trigger('click')
    await submitBtn.trigger('click')

    expect(api.invoke).toHaveBeenCalledTimes(2)
    expect(api.invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.sessionHostKeyRespond, { requestId: 'hk-1', accept: true })
    expect(api.invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.sessionKeyboardInteractiveRespond, {
      requestId: 'kbi-1',
      responses: ['654321']
    })

    resolveHk()
    resolveKbi()
    await flushPromises()
    expect(store.pendingHostKeyPrompts).toEqual([])
    expect(store.pendingKeyboardPrompts).toEqual([])
  })

  it('renders side-by-side fingerprints, copy buttons, initial Cancel focus, and requires explicit confirmation on host-key mismatch', async () => {
    const store = useSessionsStore()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true
    })

    store.activeTab.pendingHostKeyMismatch = {
      message: 'Host key changed',
      request: { siteId: 'site-1' },
      label: 'Prod',
      hostLabel: 'deploy@prod.example.com',
      siteId: 'site-1',
      hostKey: {
        host: 'bastion.example.com',
        port: 2222,
        expectedFingerprint: 'SHA256:old-trusted',
        presentedFingerprint: 'SHA256:new-incoming',
        expectedAlgorithm: 'ssh-ed25519',
        presentedAlgorithm: 'rsa-sha2-512',
        expectedRecordedAt: '2026-11-01T00:00:00.000Z',
        role: 'jump',
        hopIndex: 0
      }
    }

    const wrapper = mount(ConnectionModals, { global: { stubs } })
    await flushPromises()

    expect(wrapper.text()).toContain('Jump host #1')
    expect(wrapper.text()).toContain('bastion.example.com:2222')
    expect(wrapper.text()).toContain('Previous (Trusted)')
    expect(wrapper.text()).toContain('Incoming (New)')
    expect(wrapper.text()).toContain('SHA256:old-trusted')
    expect(wrapper.text()).toContain('SHA256:new-incoming')
    expect(wrapper.text()).toContain('ssh-ed25519')
    expect(wrapper.text()).toContain('rsa-sha2-512')

    const copyPrev = wrapper.find('button[aria-label="Copy previous fingerprint"]')
    const copyNew = wrapper.find('button[aria-label="Copy incoming fingerprint"]')
    await copyPrev.trigger('click')
    await copyNew.trigger('click')
    expect(writeText).toHaveBeenNthCalledWith(1, 'SHA256:old-trusted')
    expect(writeText).toHaveBeenNthCalledWith(2, 'SHA256:new-incoming')

    const replaceBtn = wrapper.findAll('button').find((b) => b.text().includes('Replace key & connect'))!
    expect(replaceBtn.attributes('disabled')).toBeDefined()

    const checkbox = wrapper.find('input[type="checkbox"]')
    await checkbox.setValue(true)
    expect(replaceBtn.attributes('disabled')).toBeUndefined()

    const cancelBtn = wrapper.findAll('button').find((b) => b.text().trim() === 'Cancel')!
    const focusSpy = vi.spyOn(cancelBtn.element as HTMLElement, 'focus')
    const modal = wrapper.findComponent(UModalStub)
    const content = modal.props('content') as { onOpenAutoFocus?: (event: Event) => void } | undefined
    const preventDefault = vi.fn()
    content?.onOpenAutoFocus?.({ preventDefault } as unknown as Event)
    await flushPromises()
    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(focusSpy).toHaveBeenCalledTimes(1)

    await cancelBtn.trigger('click')
    expect(store.pendingHostKeyMismatch).toBeNull()
  })
})
