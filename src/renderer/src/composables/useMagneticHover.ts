import { getCurrentInstance, onBeforeUnmount } from 'vue'
import { FERRY_INTERACTION_LIMITS, prefersFinePointer, prefersReducedMotion } from '../utils/motionTokens'

export interface MagneticHoverOptions {
  maxPx?: number
  strength?: number
}

export function clampMagneticOffset(delta: number, maxPx: number): number {
  if (!Number.isFinite(delta) || maxPx <= 0) return 0
  return Math.max(-maxPx, Math.min(maxPx, delta))
}

export function useMagneticHover(options: MagneticHoverOptions = {}) {
  const maxPx = options.maxPx ?? FERRY_INTERACTION_LIMITS.magneticMaxPx
  const strength = options.strength ?? 0.18
  let rafId: number | null = null
  let activeEl: HTMLElement | null = null
  let pendingX = 0
  let pendingY = 0
  let appliedX = 0
  let appliedY = 0

  function reset(el?: HTMLElement | null): void {
    if (rafId !== null) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
    const target = el ?? activeEl
    if (target) {
      target.style.setProperty('--ferry-mag-x', '0px')
      target.style.setProperty('--ferry-mag-y', '0px')
      target.removeAttribute('data-magnetic-active')
    }
    if (!el || el === activeEl) {
      activeEl = null
      appliedX = 0
      appliedY = 0
      pendingX = 0
      pendingY = 0
    }
  }

  function isBlocked(el: HTMLElement): boolean {
    if (prefersReducedMotion() || !prefersFinePointer()) return true
    if (document.documentElement.dataset.dragging === 'true' || document.documentElement.dataset.resizing === 'true') return true
    if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return true
    if (el.hasAttribute('aria-haspopup')) return true
    return false
  }

  function onPointerMove(event: PointerEvent): void {
    const el = event.currentTarget as HTMLElement | null
    if (!el || isBlocked(el)) {
      reset(el)
      return
    }
    if (activeEl !== el) {
      if (activeEl) reset(activeEl)
      appliedX = 0
      appliedY = 0
    }
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const cx = rect.left - appliedX + rect.width / 2
    const cy = rect.top - appliedY + rect.height / 2
    pendingX = clampMagneticOffset((event.clientX - cx) * strength, maxPx)
    pendingY = clampMagneticOffset((event.clientY - cy) * strength, maxPx)
    activeEl = el
    el.setAttribute('data-magnetic-active', 'true')
    if (rafId === null) {
      let ranSync = false
      const id = requestAnimationFrame(() => {
        ranSync = true
        rafId = null
        if (!activeEl) return
        appliedX = pendingX
        appliedY = pendingY
        activeEl.style.setProperty('--ferry-mag-x', `${pendingX.toFixed(2)}px`)
        activeEl.style.setProperty('--ferry-mag-y', `${pendingY.toFixed(2)}px`)
      })
      if (!ranSync) rafId = id
    }
  }

  function onPointerLeave(event: PointerEvent): void {
    reset(event.currentTarget as HTMLElement | null)
  }

  if (getCurrentInstance()) onBeforeUnmount(() => reset())

  return {
    handlers: {
      onPointermove: onPointerMove,
      onPointerleave: onPointerLeave,
      onPointercancel: onPointerLeave
    },
    reset
  }
}
