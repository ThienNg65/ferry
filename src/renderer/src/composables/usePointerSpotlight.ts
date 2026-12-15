import { getCurrentInstance, onBeforeUnmount } from 'vue'
import { prefersFinePointer, prefersReducedMotion } from '../utils/motionTokens'

export function usePointerSpotlight() {
  let rafId: number | null = null
  let activeEl: HTMLElement | null = null
  let pendingClientX = 0
  let pendingClientY = 0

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
    }
  }

  function isBlocked(): boolean {
    if (prefersReducedMotion() || !prefersFinePointer()) return true
    return document.documentElement.dataset.dragging === 'true' || document.documentElement.dataset.resizing === 'true'
  }

  function onPointerEnter(event: PointerEvent): void {
    const el = event.currentTarget as HTMLElement | null
    if (!el || isBlocked()) return
    if (activeEl && activeEl !== el) {
      activeEl.removeAttribute('data-spotlight-active')
    }
    activeEl = el
    el.setAttribute('data-spotlight-active', 'true')
    onPointerMove(event)
  }

  function onPointerMove(event: PointerEvent): void {
    const el = event.currentTarget as HTMLElement | null
    if (!el || isBlocked()) {
      clear(el)
      return
    }
    if (activeEl !== el) {
      if (activeEl) activeEl.removeAttribute('data-spotlight-active')
      activeEl = el
      el.setAttribute('data-spotlight-active', 'true')
    }
    pendingClientX = event.clientX
    pendingClientY = event.clientY
    if (rafId === null) {
      let ranSync = false
      const id = requestAnimationFrame(() => {
        ranSync = true
        rafId = null
        if (!activeEl) return
        const rect = activeEl.getBoundingClientRect()
        activeEl.style.setProperty('--ferry-spot-x', `${Math.round(pendingClientX - rect.left)}px`)
        activeEl.style.setProperty('--ferry-spot-y', `${Math.round(pendingClientY - rect.top)}px`)
      })
      if (!ranSync) rafId = id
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
