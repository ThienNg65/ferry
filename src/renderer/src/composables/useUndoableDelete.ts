import { getCurrentInstance, onBeforeUnmount, reactive, ref } from 'vue'
import { FERRY_INTERACTION_LIMITS } from '../utils/motionTokens'

export interface PendingUndoEntry<T> {
  id: string
  item: T
  originalIndex: number
  timerId: ReturnType<typeof setTimeout>
  commit: () => Promise<void> | void
  restore: (item: T, index: number) => void
  dismissToast?: () => void
}

export function useUndoableDelete<T>(windowMs = FERRY_INTERACTION_LIMITS.undoWindowMs) {
  const pendingIds = reactive(new Set<string>())
  const restoredId = ref<string | null>(null)
  const pendingMap = new Map<string, PendingUndoEntry<T>>()
  let restoreHighlightTimer: ReturnType<typeof setTimeout> | null = null

  function clearHighlight(): void {
    if (restoreHighlightTimer !== null) {
      clearTimeout(restoreHighlightTimer)
      restoreHighlightTimer = null
    }
  }

  function scheduleDelete(params: {
    id: string
    item: T
    originalIndex: number
    commit: () => Promise<void> | void
    restore: (item: T, index: number) => void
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
    restoredId.value = id
    clearHighlight()
    restoreHighlightTimer = setTimeout(() => {
      if (restoredId.value === id) restoredId.value = null
    }, 450)
    return true
  }

  async function flushOne(id: string): Promise<void> {
    const entry = pendingMap.get(id)
    if (!entry) return
    clearTimeout(entry.timerId)
    pendingMap.delete(id)
    pendingIds.delete(id)
    entry.dismissToast?.()
    await entry.commit()
  }

  async function flushAll(): Promise<void> {
    const ids = Array.from(pendingMap.keys())
    for (const id of ids) {
      await flushOne(id)
    }
  }

  if (getCurrentInstance()) onBeforeUnmount(() => {
    clearHighlight()
    void flushAll()
  })

  return {
    pendingIds,
    restoredId,
    scheduleDelete,
    undo,
    flushOne,
    flushAll
  }
}
