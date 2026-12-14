import { getCurrentInstance, onBeforeUnmount, ref } from 'vue'
import { FERRY_INTERACTION_LIMITS, prefersReducedMotion } from '../utils/motionTokens'

export interface SortableDragOptions {
  axis?: 'x' | 'y'
  thresholdPx?: number
  itemSelector?: string
  onReorder: (fromIndex: number, toIndex: number) => void
}

export function computeDisplacedIndex(
  draggedIndex: number,
  targetIndex: number,
  itemIndex: number
): number {
  if (itemIndex === draggedIndex) return 0
  if (draggedIndex < targetIndex && itemIndex > draggedIndex && itemIndex <= targetIndex) {
    return -1
  }
  if (draggedIndex > targetIndex && itemIndex >= targetIndex && itemIndex < draggedIndex) {
    return 1
  }
  return 0
}

export function useSortableDrag(options: SortableDragOptions) {
  const axis = options.axis ?? 'x'
  const thresholdPx = options.thresholdPx ?? FERRY_INTERACTION_LIMITS.dragThresholdPx
  const itemSelector = options.itemSelector
  const draggingIndex = ref<number | null>(null)
  const overIndex = ref<number | null>(null)
  const dragOffset = ref(0)
  const draggedSize = ref(0)

  let startCoord = 0
  let pointerId: number | null = null
  let pendingIndex: number | null = null
  let itemCenters: number[] = []
  let active = false
  let rafId: number | null = null
  let pendingClientCoord = 0

  function cleanupListeners(): void {
    window.removeEventListener('pointermove', onPointerMove)
    window.removeEventListener('pointerup', onPointerUp)
    window.removeEventListener('pointercancel', onPointerCancel)
    window.removeEventListener('keydown', onEscapeKey)
  }

  function reset(): void {
    if (rafId !== null) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
    cleanupListeners()
    delete document.documentElement.dataset.dragging
    draggingIndex.value = null
    overIndex.value = null
    dragOffset.value = 0
    draggedSize.value = 0
    pendingIndex = null
    pointerId = null
    itemCenters = []
    active = false
  }

  function measureSiblings(container: HTMLElement | null): void {
    itemCenters = []
    if (!container) return
    const children = itemSelector
      ? (Array.from(container.querySelectorAll(itemSelector)) as HTMLElement[])
      : (Array.from(container.children) as HTMLElement[])
    for (const child of children) {
      const rect = child.getBoundingClientRect()
      itemCenters.push(axis === 'x' ? rect.left + rect.width / 2 : rect.top + rect.height / 2)
    }
  }

  function updateOverIndex(clientCoord: number): void {
    if (pendingIndex === null || itemCenters.length === 0) return
    let next = pendingIndex
    if (clientCoord > startCoord) {
      for (let i = pendingIndex + 1; i < itemCenters.length; i++) {
        if (clientCoord > itemCenters[i]!) next = i
      }
    } else if (clientCoord < startCoord) {
      for (let i = pendingIndex - 1; i >= 0; i--) {
        if (clientCoord < itemCenters[i]!) next = i
      }
    }
    overIndex.value = next
  }

  function onPointerMove(event: PointerEvent): void {
    if (pointerId !== null && event.pointerId !== pointerId) return
    const coord = axis === 'x' ? event.clientX : event.clientY
    const delta = coord - startCoord
    if (!active) {
      if (Math.abs(delta) < thresholdPx) return
      active = true
      draggingIndex.value = pendingIndex
      overIndex.value = pendingIndex
      document.documentElement.dataset.dragging = 'true'
    }
    pendingClientCoord = coord
    if (rafId === null) {
      let ranSync = false
      const id = requestAnimationFrame(() => {
        ranSync = true
        rafId = null
        if (!active) return
        dragOffset.value = pendingClientCoord - startCoord
        updateOverIndex(pendingClientCoord)
      })
      if (!ranSync) rafId = id
    }
  }

  function onPointerUp(event: PointerEvent): void {
    if (pointerId !== null && event.pointerId !== pointerId) return
    if (active) {
      const releaseCoord = axis === 'x' ? event.clientX : event.clientY
      updateOverIndex(releaseCoord)
    }
    const from = draggingIndex.value
    const to = overIndex.value
    reset()
    if (from !== null && to !== null && from !== to) {
      options.onReorder(from, to)
    }
  }

  function onPointerCancel(): void {
    reset()
  }

  function onEscapeKey(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      reset()
    }
  }

  function onPointerDown(index: number, event: PointerEvent, container: HTMLElement | null): void {
    if (event.button !== 0) return
    reset()
    pendingIndex = index
    pointerId = event.pointerId
    startCoord = axis === 'x' ? event.clientX : event.clientY
    const target = event.currentTarget as HTMLElement | null
    if (target) {
      const rect = target.getBoundingClientRect()
      draggedSize.value = axis === 'x' ? rect.width + 4 : rect.height + 4
    }
    measureSiblings(container)
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerCancel)
    window.addEventListener('keydown', onEscapeKey)
  }

  function itemStyle(index: number): Record<string, string> {
    if (draggingIndex.value === null || overIndex.value === null || prefersReducedMotion()) return {}
    if (index === draggingIndex.value) {
      const tx = axis === 'x' ? `${dragOffset.value}px` : '0px'
      const ty = axis === 'y' ? `${dragOffset.value}px` : '0px'
      return { transform: `translate3d(${tx}, ${ty}, 0)` }
    }
    const shiftDir = computeDisplacedIndex(draggingIndex.value, overIndex.value, index)
    if (shiftDir === 0) return {}
    const px = shiftDir * draggedSize.value
    const tx = axis === 'x' ? `${px}px` : '0px'
    const ty = axis === 'y' ? `${px}px` : '0px'
    return { transform: `translate3d(${tx}, ${ty}, 0)` }
  }

  function itemClass(index: number): string {
    if (draggingIndex.value === null) return ''
    return index === draggingIndex.value ? 'ferry-drag-active' : 'ferry-drag-sibling'
  }

  if (getCurrentInstance()) onBeforeUnmount(reset)

  return {
    draggingIndex,
    overIndex,
    onPointerDown,
    itemStyle,
    itemClass,
    cancel: reset
  }
}
