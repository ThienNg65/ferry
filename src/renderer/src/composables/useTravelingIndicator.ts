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
  let observedTargetParent: HTMLElement | null = null
  let postLayoutRaf: number | null = null
  let listeningFonts = false

  function onFontsLoadingDone(): void {
    if (!disposed) {
      measureInternal(true, true)
    }
  }

  function measureTargetLayoutRect(
    container: HTMLElement,
    target: HTMLElement
  ): { left: number; top: number; width: number; height: number } | null {
    if (target.offsetWidth <= 0 && target.offsetHeight <= 0) return null
    let left = 0
    let top = 0
    let current: HTMLElement | null = target
    while (current && current !== container) {
      left += current.offsetLeft
      top += current.offsetTop
      const parent = current.offsetParent as HTMLElement | null
      if (!parent) return null
      if (parent === container) {
        return { left, top, width: target.offsetWidth, height: target.offsetHeight }
      }
      if (!container.contains(parent)) return null
      left += parent.clientLeft
      top += parent.clientTop
      current = parent
    }
    return null
  }

  function clearPostLayoutRaf(): void {
    if (postLayoutRaf !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(postLayoutRaf)
    }
    postLayoutRaf = null
  }

  function schedulePostLayoutMeasure(): void {
    clearPostLayoutRaf()
    if (typeof requestAnimationFrame !== 'function') return
    postLayoutRaf = requestAnimationFrame(() => {
      postLayoutRaf = null
      if (!disposed) {
        measureInternal(true, true)
      }
    })
  }

  function onTargetTransitionEnd(event: TransitionEvent): void {
    if (event.target !== observedTarget) return
    if (event.propertyName === 'transform' || event.propertyName === 'width' || event.propertyName === 'scale') {
      if (!disposed) {
        measureInternal(true, true)
      }
    }
  }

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
    const nextParent =
      target && observedContainer && target.parentElement && target.parentElement !== observedContainer && observedContainer.contains(target.parentElement)
        ? target.parentElement
        : null
    if (target === observedTarget && nextParent === observedTargetParent) return
    if (observedTarget) {
      observedTarget.removeEventListener('transitionend', onTargetTransitionEnd)
      if (resizeObserver && observedTarget !== observedContainer) {
        resizeObserver.unobserve(observedTarget)
      }
    }
    if (observedTargetParent && resizeObserver && observedTargetParent !== observedContainer) {
      resizeObserver.unobserve(observedTargetParent)
    }
    observedTarget = target
    observedTargetParent = nextParent
    if (target) {
      target.addEventListener('transitionend', onTargetTransitionEnd)
      if (resizeObserver && target !== observedContainer) {
        resizeObserver.observe(target)
      }
    }
    if (nextParent && resizeObserver && nextParent !== observedContainer) {
      resizeObserver.observe(nextParent)
    }
  }

  function disconnectObserver(): void {
    if (observedTarget) {
      observedTarget.removeEventListener('transitionend', onTargetTransitionEnd)
    }
    resizeObserver?.disconnect()
    resizeObserver = null
    observedContainer = null
    observedTarget = null
    observedTargetParent = null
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
    const boxWidth = Math.max(container.scrollWidth, container.clientWidth)
    const boxHeight = Math.max(container.scrollHeight, container.clientHeight)
    const contentWidth = boxWidth > 0 ? boxWidth : containerRect.width
    const contentHeight = boxHeight > 0 ? boxHeight : containerRect.height
    const layoutTargetRect = target && container.contains(target) ? measureTargetLayoutRect(container, target) : null

    const nextGeometry = computeIndicatorGeometry({
      containerRect: layoutTargetRect
        ? { left: 0, top: 0, width: contentWidth, height: contentHeight }
        : containerRect,
      targetRect: layoutTargetRect ?? (target ? target.getBoundingClientRect() : null),
      scrollOffset: layoutTargetRect ? { left: 0, top: 0 } : { left: container.scrollLeft, top: container.scrollTop },
      borderOffset: layoutTargetRect ? { left: 0, top: 0 } : { left: container.clientLeft, top: container.clientTop },
      containerContentSize: {
        width: contentWidth,
        height: contentHeight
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
        schedulePostLayoutMeasure()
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
    if (typeof document !== 'undefined' && document.fonts) {
      if (document.fonts.ready) {
        void document.fonts.ready.then(() => {
          if (!disposed) {
            measureInternal(true, true)
          }
        })
      }
      if (typeof document.fonts.addEventListener === 'function') {
        document.fonts.addEventListener('loadingdone', onFontsLoadingDone)
        listeningFonts = true
      }
    }
  })

  onBeforeUnmount(() => {
    disposed = true
    clearPendingSnap()
    clearMoveTracking()
    clearPostLayoutRaf()
    disconnectObserver()
    if (listeningFonts && typeof document !== 'undefined' && typeof document.fonts?.removeEventListener === 'function') {
      document.fonts.removeEventListener('loadingdone', onFontsLoadingDone)
      listeningFonts = false
    }
  })

  return {
    indicatorStyle: computed(() => styleRef.value),
    visible: computed(() => visibleRef.value),
    measure,
    snapNext,
    onKeydown
  }
}
