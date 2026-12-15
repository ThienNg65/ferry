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
    const undoable = useUndoableDelete<string>(1000)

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

    vi.advanceTimersByTime(1500)
    expect(commit).not.toHaveBeenCalled()
    expect(undoable.restoredIds.size).toBe(0)
    expect(undoable.restoredId.value).toBeNull()
  })

  it('commits remaining pending deletes even if one commit rejects during flushAll', async () => {
    const failingCommit = vi.fn().mockRejectedValue(new Error('ipc error'))
    const secondCommit = vi.fn().mockResolvedValue(undefined)
    const undoable = useUndoableDelete<string>(1000)

    undoable.scheduleDelete({ id: 'x', item: 'x', originalIndex: 0, commit: failingCommit, restore: vi.fn() })
    undoable.scheduleDelete({ id: 'y', item: 'y', originalIndex: 1, commit: secondCommit, restore: vi.fn() })

    await undoable.flushAll()
    expect(failingCommit).toHaveBeenCalledTimes(1)
    expect(secondCommit).toHaveBeenCalledTimes(1)
    expect(undoable.pendingIds.size).toBe(0)
  })

  it('invokes onError when commit rejects', async () => {
    const u = useUndoableDelete<string>(1000)
    const err = new Error('delete failed')
    const onError = vi.fn()
    u.scheduleDelete({
      id: 'a',
      item: 'A',
      originalIndex: 0,
      commit: () => Promise.reject(err),
      restore: vi.fn(),
      onError
    })
    await u.flushOne('a')
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError.mock.calls[0]?.[0]).toBe(err)
  })

  it('invalidateAll cancels pending deletes without committing or restoring', () => {
    const u = useUndoableDelete<string>(1000)
    const commit = vi.fn()
    const restore = vi.fn()
    const dismissToast = vi.fn()
    u.scheduleDelete({ id: 'a', item: 'A', originalIndex: 0, commit, restore, dismissToast })
    u.invalidateAll()
    vi.advanceTimersByTime(1500)
    expect(dismissToast).toHaveBeenCalledTimes(1)
    expect(commit).not.toHaveBeenCalled()
    expect(restore).not.toHaveBeenCalled()
    expect(u.undo('a')).toBe(false)
  })
})
