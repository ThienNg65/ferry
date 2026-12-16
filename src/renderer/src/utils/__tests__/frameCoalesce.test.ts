import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFrameCoalescer } from '../frameCoalesce'

describe('createFrameCoalescer', () => {
  let frames: Array<() => void>

  beforeEach(() => {
    frames = []
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => frames.push(cb))
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      frames[id - 1] = () => {}
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('applies only the latest value once per frame', () => {
    const apply = vi.fn()
    const c = createFrameCoalescer<number>(apply)
    c.push(1)
    c.push(2)
    c.push(3)
    expect(apply).not.toHaveBeenCalled()
    frames.forEach((f) => f())
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenCalledWith(3)
  })

  it('schedules a new frame after one has run', () => {
    const apply = vi.fn()
    const c = createFrameCoalescer<number>(apply)
    c.push(1)
    frames[0]()
    c.push(2)
    frames[1]()
    expect(apply.mock.calls).toEqual([[1], [2]])
  })

  it('cancel drops the pending write', () => {
    const apply = vi.fn()
    const c = createFrameCoalescer<number>(apply)
    c.push(1)
    c.cancel()
    frames.forEach((f) => f())
    expect(apply).not.toHaveBeenCalled()
  })
})
