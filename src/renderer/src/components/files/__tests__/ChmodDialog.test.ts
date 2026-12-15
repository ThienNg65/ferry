// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import type { FileEntry } from '@shared/contract'
import { describe, expect, it, vi } from 'vitest'
import ChmodDialog from '../ChmodDialog.vue'

vi.mock('@nuxt/ui/components/Checkbox.vue', () => ({
  default: {
    inheritAttrs: false,
    props: ['modelValue', 'label', 'description'],
    emits: ['update:modelValue'],
    template:
      '<input type="checkbox" :checked="modelValue" v-bind="$attrs" @change="$emit(\'update:modelValue\', $event.target.checked)" />'
  }
}))

const stubs = {
  UModal: {
    props: ['open'],
    template: '<div v-if="open"><slot name="body" /><slot name="footer" /></div>'
  },
  UFormField: { template: '<div><slot name="label" /><slot /></div>' },
  UInput: { props: ['modelValue'], template: '<input :value="modelValue" />' },
  UButton: { template: '<button type="button"><slot /></button>' },
  HelpTooltip: true
}

const sampleFile: FileEntry = {
  name: 'deploy.sh',
  path: '/srv/app/deploy.sh',
  isDir: false,
  size: 128,
  modifiedAt: null,
  permissions: '0755',
  isSymlink: false
}

describe('ChmodDialog permission matrix accessibility', () => {
  it('assigns distinct aria-labels to all nine permission checkboxes', () => {
    const wrapper = mount(ChmodDialog, {
      props: { open: true, entry: sampleFile },
      global: { stubs }
    })

    const checkboxes = wrapper.findAll('tbody input[type="checkbox"]')
    const labels = checkboxes.map((el) => el.attributes('aria-label'))

    expect(labels).toEqual([
      'Owner read',
      'Owner write',
      'Owner execute',
      'Group read',
      'Group write',
      'Group execute',
      'Other read',
      'Other write',
      'Other execute'
    ])
    expect(checkboxes.map((el) => (el.element as HTMLInputElement).checked)).toEqual([
      true, true, true,
      true, false, true,
      true, false, true
    ])

    wrapper.unmount()
  })
})
