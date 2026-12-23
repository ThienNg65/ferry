// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it, vi } from 'vitest'
import { useLocalFsStore } from '../../../stores/localFs.store'
import FilePane from '../FilePane.vue'

vi.mock('../../../composables/useConfirm', () => ({ useConfirm: () => vi.fn() }))
vi.mock('../../../composables/useNotify', () => ({ useNotify: () => ({ success: vi.fn(), error: vi.fn(), prompt: vi.fn() }) }))
vi.mock('../../../api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../api')>(),
  invoke: vi.fn(async () => []),
  invokeQuiet: vi.fn(),
  onEvent: vi.fn(() => () => {})
}))
vi.mock('../FileList.vue', () => ({ default: { template: '<div />' } }))
vi.mock('../PathBreadcrumb.vue', () => ({ default: { template: '<div />' } }))
vi.mock('../FileToolbar.vue', () => ({
  default: { emits: ['mkdir'], template: '<button data-new-folder @click="$emit(\'mkdir\')" />' }
}))

describe('new folder', () => {
  it('keeps the typed name and shows why it failed', async () => {
    setActivePinia(createPinia())
    const localFs = useLocalFsStore()
    localFs.currentPath = 'C:\\work'
    vi.spyOn(localFs, 'mkdir').mockRejectedValue(new Error('You do not have permission'))
    const wrapper = mount(FilePane, {
      props: { side: 'local' },
      global: {
        stubs: {
          UButton: { template: '<button><slot /></button>' },
          UTooltip: { template: '<div><slot /></div>' },
          UDropdownMenu: { template: '<div><slot /></div>' },
          UInput: {
            props: ['modelValue', 'placeholder'],
            emits: ['update:modelValue'],
            template: '<input :value="modelValue" :placeholder="placeholder" @input="$emit(\'update:modelValue\', $event.target.value)" />'
          },
          UIcon: true,
          UModal: true
        }
      }
    })

    await wrapper.get('[data-new-folder]').trigger('click')
    const input = wrapper.get('input[placeholder="New folder name"]')
    await input.setValue('reports')
    await input.trigger('keyup.enter')
    await flushPromises()

    expect((wrapper.get('input[placeholder="New folder name"]').element as HTMLInputElement).value).toBe('reports')
    expect(wrapper.text()).toContain('You do not have permission')
    wrapper.unmount()
  })
})
