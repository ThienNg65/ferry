import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  toValue,
  watch,
  type ComputedRef,
  type MaybeRefOrGetter,
  type Ref,
  type WatchSource
} from 'vue'
import { FERRY_MOTION_TOKENS, prefersReducedMotion } from '../utils/motionTokens'
import {
  HIDDEN_INDICATOR_GEOMETRY,
  buildIndicatorStyle,
  computeIndicatorGeometry,
  isSameIndicatorGeometry,
  type IndicatorAxis,
  type IndicatorGeometry,
  type IndicatorMode
} from '../utils/travelingIndicator'

export interface UseTravelingIndicatorOptions {
  containerRef: Ref<HTMLElement | null>
  activeSelector?: string
  watchSource?: WatchSource<unknown> | WatchSource<unknown>[]
  axis?: IndicatorAxis
  mode?: IndicatorMode
  inset?: number
  pillRadius?: string
  disabled?: MaybeRefOrGetter<boolean>
}

export interface UseTravelingIndicatorReturn {
  indicatorStyle: ComputedRef<Record<string, string>>
  visible: ComputedRef<boolean>
  measure: (instant?: boolean) => void
  snapNext: () => void
  onKeydown: (event: KeyboardEvent) => void
}

const NAVIGATION_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End'
])

export function useTravelingIndicator(
  options: UseTravelingIndicatorOptions
): UseTravelingIndicatorReturn {
  const axis: IndicatorAxis = options.axis ?? 'x'
  const mode: IndicatorMode = options.mode ?? 'bar'
  const activeSelector = options.activeSelector ?? '[aria-selected="true"]'
  const inset = options.inset ?? 0

  let currentGeometry: IndicatorGeometry = HIDDEN_INDICATOR_GEOMETRY
  let previousVisibleGeometry: IndicatorGeometry | null = null
  let lastCrossOffset: number | null = null
  let hasMeasured = false
  let pendingSnap = false
  let pendingSnapTimer: ReturnType<typeof setTimeout> | null = null
  let isMoving = false
  let moveTimer: ReturnType<typeof setTimeout> | null = null
  let disposed = false
  let resizeObserver: ResizeObserver | null = null
  let observedContainer: HTMLElement | null = null
  let observedTarget: HTMLElement | null = null

  const visibleRef = ref(false)
  const styleRef = ref<Record<string, string>>(
    buildIndicatorStyle({
      geometry: HIDDEN_INDICATOR_GEOMETRY,
      previousGeometry: null,
      axis,
      mode,
      snapPosition: true,
      snapOpacity: true
    })
  )

  function clearPendingSnap(): void {
    pendingSnap = false
    if (pendingSnapTimer !== null) {
      clearTimeout(pendingSnapTimer)
      pendingSnapTimer = null
    }
  }

  function clearMoveTracking(): void {
    isMoving = false
    if (moveTimer !== null) {
      clearTimeout(moveTimer)
      moveTimer = null
    }
  }

  function markMoveStarted(): void {
    clearMoveTracking()
    isMoving = true
    moveTimer = setTimeout(() => {
      isMoving = false
      moveTimer = null
    }, FERRY_MOTION_TOKENS.duration.spring)
  }

  function consumePendingSnap(): boolean {
    const value = pendingSnap
    clearPendingSnap()
    return value
  }

  function syncObservedTarget(target: HTMLElement | null): void {
    if (!resizeObserver || target === observedTarget) return
    if (observedTarget && observedTarget !== observedContainer) {
      resizeObserver.unobserve(observedTarget)
    }
    observedTarget = target
    if (target && target !== observedContainer) {
      resizeObserver.observe(target)
    }
  }

  function disconnectObserver(): void {
    resizeObserver?.disconnect()
    resizeObserver = null
    observedContainer = null
    observedTarget = null
  }

  function attachObserver(container: HTMLElement | null): void {
    if (container && container === observedContainer && resizeObserver) return
    disconnectObserver()
    if (!container || typeof ResizeObserver === 'undefined') return
    observedContainer = container
    resizeObserver = new ResizeObserver(() => {
      if (!disposed) {
        measureInternal(true, true)
      }
    })
    resizeObserver.observe(container)
  }

  function commitHidden(instant: boolean, resetAnchor: boolean): void {
    const reduced = prefersReducedMotion()
    const snapOpacity = instant || !hasMeasured || reduced || resetAnchor
    const preserveMoveTransition = isMoving && !snapOpacity && !resetAnchor
    if (snapOpacity || resetAnchor) {
      clearMoveTracking()
    }
    if (resetAnchor) {
      hasMeasured = false
      previousVisibleGeometry = null
    }
    lastCrossOffset = null
    currentGeometry = HIDDEN_INDICATOR_GEOMETRY
    visibleRef.value = false
    styleRef.value = buildIndicatorStyle({
      geometry: HIDDEN_INDICATOR_GEOMETRY,
      previousGeometry: previousVisibleGeometry,
      axis,
      mode,
      snapPosition: true,
      snapOpacity,
      preserveMoveTransition
    })
  }

  function measureInternal(instant: boolean, skipIfUnchanged: boolean): void {
    if (disposed) return
    const container = options.containerRef.value
    const isDisabled = options.disabled !== undefined && Boolean(toValue(options.disabled))
    if (!container || isDisabled) {
      syncObservedTarget(null)
      if (skipIfUnchanged && !currentGeometry.visible && !hasMeasured) return
      commitHidden(true, true)
      return
    }

    const target = container.querySelector<HTMLElement>(activeSelector)
    syncObservedTarget(target)

    const containerRect = container.getBoundingClientRect()
    const targetRect = target ? target.getBoundingClientRect() : null
    const boxWidth = Math.max(container.scrollWidth, container.clientWidth)
    const boxHeight = Math.max(container.scrollHeight, container.clientHeight)

    const nextGeometry = computeIndicatorGeometry({
      containerRect,
      targetRect,
      scrollOffset: { left: container.scrollLeft, top: container.scrollTop },
      borderOffset: { left: container.clientLeft, top: container.clientTop },
      containerContentSize: {
        width: boxWidth > 0 ? boxWidth : containerRect.width,
        height: boxHeight > 0 ? boxHeight : containerRect.height
      },
      axis,
      mode,
      inset,
      pillRadius: options.pillRadius,
      previousCrossOffset: lastCrossOffset
    })

    if (skipIfUnchanged && isSameIndicatorGeometry(nextGeometry, currentGeometry)) {
      return
    }

    const wasVisible = currentGeometry.visible
    if (!nextGeometry.visible) {
      commitHidden(instant, false)
      return
    }

    const reduced = prefersReducedMotion()
    const reappearing = !wasVisible && hasMeasured
    const snapOpacity = instant || !hasMeasured || reduced
    const snapPosition = snapOpacity || nextGeometry.rowChanged || reappearing
    const movedSpatially = !snapPosition && !isSameIndicatorGeometry(nextGeometry, currentGeometry)
    if (movedSpatially) {
      markMoveStarted()
    } else if (snapPosition) {
      clearMoveTracking()
    }

    currentGeometry = nextGeometry
    previousVisibleGeometry = nextGeometry
    lastCrossOffset = nextGeometry.crossOffset
    hasMeasured = true
    visibleRef.value = true
    styleRef.value = buildIndicatorStyle({
      geometry: nextGeometry,
      previousGeometry: previousVisibleGeometry,
      axis,
      mode,
      snapPosition,
      snapOpacity
    })
  }

  function measure(instant = false): void {
    const shouldSnap = consumePendingSnap() || instant
    measureInternal(shouldSnap, false)
  }

  function snapNext(): void {
    pendingSnap = true
    if (pendingSnapTimer !== null) {
      clearTimeout(pendingSnapTimer)
    }
    pendingSnapTimer = setTimeout(() => {
      pendingSnap = false
      pendingSnapTimer = null
    }, 0)
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.repeat && NAVIGATION_KEYS.has(event.key)) {
      snapNext()
    } else if (!event.repeat) {
      clearPendingSnap()
    }
  }

  watch(
    options.containerRef,
    (container) => {
      attachObserver(container)
      measureInternal(true, false)
    },
    { flush: 'post' }
  )

  const sources = Array.isArray(options.watchSource)
    ? options.watchSource
    : options.watchSource
      ? [options.watchSource]
      : []

  if (sources.length > 0) {
    watch(
      sources,
      () => {
        measureInternal(consumePendingSnap(), false)
      },
      { flush: 'post' }
    )
  }

  if (options.disabled !== undefined) {
    watch(
      () => Boolean(toValue(options.disabled)),
      () => {
        measureInternal(true, false)
      },
      { flush: 'post' }
    )
  }

  onMounted(() => {
    attachObserver(options.containerRef.value)
    measureInternal(true, false)
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!disposed) {
          measureInternal(true, true)
        }
      })
    }
  })

  onBeforeUnmount(() => {
    disposed = true
    clearPendingSnap()
    clearMoveTracking()
    disconnectObserver()
  })

  return {
    indicatorStyle: computed(() => styleRef.value),
    visible: computed(() => visibleRef.value),
    measure,
    snapNext,
    onKeydown
  }
}
