// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useUndoableDelete } from '../useUndoableDelete'

describe('useUndoableDelete', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('restores item to originalIndex when undone before timeout', () => {
    const items = ['a', 'b', 'c']
    const commit = vi.fn()
    const dismissToast = vi.fn()
    const undoable = useUndoableDelete<string>(5000)

    const [removed] = items.splice(1, 1)
    undoable.scheduleDelete({
      id: 'b',
      item: removed!,
      originalIndex: 1,
      commit,
      dismissToast,
      restore: (item, idx) => items.splice(idx, 0, item)
    })

    expect(items).toEqual(['a', 'c'])
    expect(undoable.pendingIds.has('b')).toBe(true)

    const restored = undoable.undo('b')
    expect(restored).toBe(true)
    expect(items).toEqual(['a', 'b', 'c'])
    expect(undoable.restoredId.value).toBe('b')
    expect(dismissToast).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(6000)
    expect(commit).not.toHaveBeenCalled()
    expect(undoable.restoredId.value).toBeNull()
  })

  it('commits deletion after undo window expires', async () => {
    const commit = vi.fn()
    const undoable = useUndoableDelete<string>(5000)
    undoable.scheduleDelete({
      id: 'x',
      item: 'x',
      originalIndex: 0,
      commit,
      restore: vi.fn()
    })

    await vi.advanceTimersByTimeAsync(5000)
    expect(commit).toHaveBeenCalledTimes(1)
    expect(undoable.pendingIds.has('x')).toBe(false)
  })
})
