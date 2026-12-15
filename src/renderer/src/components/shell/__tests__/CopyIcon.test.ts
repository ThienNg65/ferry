// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import CopyIcon from '../CopyIcon.vue'
import { copiedKey, flashCopied } from '../../../composables/useCopyConfirmation'

describe('CopyIcon', () => {
  afterEach(() => {
    vi.runAllTimers?.()
    copiedKey.value = null
    vi.useRealTimers()
  })

  it('swaps to the check icon for its own key only, then back', async () => {
    vi.useFakeTimers()
    const mine = mount(CopyIcon, { props: { copyKey: 'a' }, global: { stubs: { UIcon: true } } })
    const other = mount(CopyIcon, { props: { copyKey: 'b' }, global: { stubs: { UIcon: true } } })
    expect(mine.attributes('data-copied')).toBeUndefined()
    flashCopied('a')
    await nextTick()
    expect(mine.attributes('data-copied')).toBeDefined()
    expect(other.attributes('data-copied')).toBeUndefined()
    vi.advanceTimersByTime(2000)
    await nextTick()
    expect(mine.attributes('data-copied')).toBeUndefined()
  })
})
