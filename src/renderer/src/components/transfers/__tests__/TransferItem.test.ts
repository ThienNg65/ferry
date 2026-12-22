// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import TransferItem from '../TransferItem.vue'

const stubs = {
  UButton: { props: ['disabled', 'ariaLabel'], template: '<button :disabled="disabled" :aria-label="ariaLabel" />' },
  UTooltip: { template: '<div><slot /></div>' },
  UIcon: true,
  UProgress: true
}

const paused = {
  kind: 'download' as const,
  state: 'paused' as const,
  localPath: '/local/big.bin',
  remotePath: '/remote/big.bin',
  bytesTransferred: 512,
  totalBytes: 1024,
  etaMs: 0
}

describe('an interrupted transfer', () => {
  it('says so, keeps the byte count and waits for a reconnect', () => {
    const wrapper = mount(TransferItem, {
      props: { ...paused, error: 'Connection lost', reconnectRequired: true },
      global: { stubs }
    })
    expect(wrapper.text()).toContain('Interrupted · 512 B / 1.0 KB (50%)')
    expect(wrapper.text()).toContain('Reconnect to continue')
    expect(wrapper.get('[aria-label="Resume transfer"]').attributes('disabled')).toBeDefined()
  })

  it('leaves a transfer the user paused as it was', () => {
    const wrapper = mount(TransferItem, { props: paused, global: { stubs } })
    expect(wrapper.text()).not.toContain('Interrupted')
    expect(wrapper.text()).toContain('paused')
    expect(wrapper.get('[aria-label="Resume transfer"]').attributes('disabled')).toBeUndefined()
  })
})
