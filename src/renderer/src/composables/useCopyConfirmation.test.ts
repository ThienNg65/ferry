// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { copyConfirmation, showCopyConfirmation } from './useCopyConfirmation'

describe('useCopyConfirmation', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 0
    })
  })

  afterEach(() => {
    vi.runAllTimers()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('shows the message and hides it again after a short delay', () => {
    showCopyConfirmation('Path copied')
    expect(copyConfirmation.visible).toBe(true)
    expect(copyConfirmation.message).toBe('Path copied')
    vi.advanceTimersByTime(2000)
    expect(copyConfirmation.visible).toBe(false)
    expect(copyConfirmation.message).toBe('')
  })

  it('restarts the timer on a repeat and makes the repeated text differ', () => {
    showCopyConfirmation('Copied PID')
    vi.advanceTimersByTime(1500)
    const first = copyConfirmation.message
    showCopyConfirmation('Copied PID')
    expect(copyConfirmation.message).not.toBe(first)
    vi.advanceTimersByTime(1500)
    expect(copyConfirmation.visible).toBe(true)
    vi.advanceTimersByTime(400)
    expect(copyConfirmation.visible).toBe(false)
  })
})
