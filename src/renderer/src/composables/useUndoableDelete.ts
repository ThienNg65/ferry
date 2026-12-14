import { getCurrentInstance, onBeforeUnmount, reactive, ref } from 'vue'
import { FERRY_INTERACTION_LIMITS } from '../utils/motionTokens'

export interface PendingUndoEntry<T> {
  id: string
  item: T
  originalIndex: number
  timerId: ReturnType<typeof setTimeout>
  commit: () => Promise<void> | void
  restore: (item: T, index: number) => void
  onError?: (error: unknown, entry: PendingUndoEntry<T>) => void
  dismissToast?: () => void
}

export function useUndoableDelete<T>(windowMs = FERRY_INTERACTION_LIMITS.undoWindowMs) {
  const pendingIds = reactive(new Set<string>())
  const restoredIds = reactive(new Set<string>())
  const restoredId = ref<string | null>(null)
  const pendingMap = new Map<string, PendingUndoEntry<T>>()
  const highlightTimers = new Map<string, ReturnType<typeof setTimeout>>()

  function clearHighlight(id?: string): void {
    if (id !== undefined) {
      const timer = highlightTimers.get(id)
      if (timer !== undefined) {
        clearTimeout(timer)
        highlightTimers.delete(id)
      }
      restoredIds.delete(id)
      if (restoredId.value === id) restoredId.value = null
      return
    }
    for (const timer of highlightTimers.values()) {
      clearTimeout(timer)
    }
    highlightTimers.clear()
    restoredIds.clear()
    restoredId.value = null
  }

  function scheduleDelete(params: {
    id: string
    item: T
    originalIndex: number
    commit: () => Promise<void> | void
    restore: (item: T, index: number) => void
    onError?: (error: unknown, entry: PendingUndoEntry<T>) => void
    dismissToast?: () => void
  }): void {
    const existing = pendingMap.get(params.id)
    if (existing) {
      clearTimeout(existing.timerId)
      existing.dismissToast?.()
      pendingMap.delete(params.id)
    }
    pendingIds.add(params.id)
    const timerId = setTimeout(() => {
      void flushOne(params.id)
    }, windowMs)
    pendingMap.set(params.id, { ...params, timerId })
  }

  function undo(id: string): boolean {
    const entry = pendingMap.get(id)
    if (!entry) return false
    clearTimeout(entry.timerId)
    pendingMap.delete(id)
    pendingIds.delete(id)
    entry.dismissToast?.()
    entry.restore(entry.item, entry.originalIndex)
    clearHighlight(id)
    restoredIds.add(id)
    restoredId.value = id
    const timer = setTimeout(() => {
      highlightTimers.delete(id)
      restoredIds.delete(id)
      if (restoredId.value === id) restoredId.value = null
    }, 450)
    highlightTimers.set(id, timer)
    return true
  }

  async function flushOne(id: string): Promise<void> {
    const entry = pendingMap.get(id)
    if (!entry) return
    clearTimeout(entry.timerId)
    pendingMap.delete(id)
    pendingIds.delete(id)
    entry.dismissToast?.()
    try {
      await entry.commit()
    } catch (err) {
      entry.onError?.(err, entry)
    }
  }

  function invalidate(id: string): boolean {
    const entry = pendingMap.get(id)
    if (!entry) return false
    clearTimeout(entry.timerId)
    pendingMap.delete(id)
    pendingIds.delete(id)
    entry.dismissToast?.()
    return true
  }

  function invalidateAll(): void {
    for (const id of Array.from(pendingMap.keys())) {
      invalidate(id)
    }
  }

  async function flushAll(): Promise<void> {
    const ids = Array.from(pendingMap.keys())
    await Promise.allSettled(ids.map((id) => flushOne(id)))
  }

  if (getCurrentInstance()) onBeforeUnmount(() => {
    clearHighlight()
    void flushAll()
  })

  return {
    pendingIds,
    restoredIds,
    restoredId,
    scheduleDelete,
    undo,
    flushOne,
    flushAll,
    invalidate,
    invalidateAll
  }
}
