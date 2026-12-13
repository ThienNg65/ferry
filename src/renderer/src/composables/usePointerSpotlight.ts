import { getCurrentInstance, onBeforeUnmount } from 'vue'
import { prefersFinePointer, prefersReducedMotion } from '../utils/motionTokens'

export function usePointerSpotlight() {
  let rafId: number | null = null
  let activeEl: HTMLElement | null = null
  let cachedRect: DOMRect | null = null
  let pendingX = -999
  let pendingY = -999

  function clear(el?: HTMLElement | null): void {
    if (rafId !== null) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
    const target = el ?? activeEl
    if (target) {
      target.removeAttribute('data-spotlight-active')
    }
    if (!el || el === activeEl) {
      activeEl = null
      cachedRect = null
    }
  }

  function isBlocked(): boolean {
    if (prefersReducedMotion() || !prefersFinePointer()) return true
    return document.documentElement.dataset.dragging === 'true'
  }

  function onPointerEnter(event: PointerEvent): void {
    const el = event.currentTarget as HTMLElement | null
    if (!el || isBlocked()) return
    activeEl = el
    cachedRect = el.getBoundingClientRect()
    el.setAttribute('data-spotlight-active', 'true')
    onPointerMove(event)
  }

  function onPointerMove(event: PointerEvent): void {
    const el = event.currentTarget as HTMLElement | null
    if (!el || isBlocked()) {
      clear(el)
      return
    }
    if (activeEl !== el || !cachedRect) {
      activeEl = el
      cachedRect = el.getBoundingClientRect()
      el.setAttribute('data-spotlight-active', 'true')
    }
    pendingX = event.clientX - cachedRect.left
    pendingY = event.clientY - cachedRect.top
    if (rafId === null) {
      rafId = requestAnimationFrame(() => {
        rafId = null
        if (!activeEl) return
        activeEl.style.setProperty('--ferry-spot-x', `${Math.round(pendingX)}px`)
        activeEl.style.setProperty('--ferry-spot-y', `${Math.round(pendingY)}px`)
      })
    }
  }

  function onPointerLeave(event: PointerEvent): void {
    clear(event.currentTarget as HTMLElement | null)
  }

  if (getCurrentInstance()) onBeforeUnmount(() => clear())

  return {
    handlers: {
      onPointerenter: onPointerEnter,
      onPointermove: onPointerMove,
      onPointerleave: onPointerLeave,
      onPointercancel: onPointerLeave
    },
    clear
  }
}
