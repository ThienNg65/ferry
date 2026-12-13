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

  it('restores item to originalIndex when undone before timeout and tracks restoredIds independently', () => {
    const items = ['a', 'b', 'c']
    const commit = vi.fn()
    const dismissToast = vi.fn()
    const undoable = useUndoableDelete<string>(5000)

    const [removedB] = items.splice(1, 1)
    undoable.scheduleDelete({
      id: 'b',
      item: removedB!,
      originalIndex: 1,
      commit,
      dismissToast,
      restore: (item, idx) => items.splice(idx, 0, item)
    })
    const [removedA] = items.splice(0, 1)
    undoable.scheduleDelete({
      id: 'a',
      item: removedA!,
      originalIndex: 0,
      commit,
      restore: (item, idx) => items.splice(idx, 0, item)
    })

    expect(undoable.undo('a')).toBe(true)
    expect(undoable.undo('b')).toBe(true)
    expect(items).toEqual(['a', 'b', 'c'])
    expect(undoable.restoredIds.has('a')).toBe(true)
    expect(undoable.restoredIds.has('b')).toBe(true)
    expect(dismissToast).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(6000)
    expect(commit).not.toHaveBeenCalled()
    expect(undoable.restoredIds.size).toBe(0)
    expect(undoable.restoredId.value).toBeNull()
  })

  it('commits remaining pending deletes even if one commit rejects during flushAll', async () => {
    const failingCommit = vi.fn().mockRejectedValue(new Error('ipc error'))
    const secondCommit = vi.fn().mockResolvedValue(undefined)
    const undoable = useUndoableDelete<string>(5000)

    undoable.scheduleDelete({ id: 'x', item: 'x', originalIndex: 0, commit: failingCommit, restore: vi.fn() })
    undoable.scheduleDelete({ id: 'y', item: 'y', originalIndex: 1, commit: secondCommit, restore: vi.fn() })

    await undoable.flushAll()
    expect(failingCommit).toHaveBeenCalledTimes(1)
    expect(secondCommit).toHaveBeenCalledTimes(1)
    expect(undoable.pendingIds.size).toBe(0)
  })
})
