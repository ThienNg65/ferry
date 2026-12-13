export const FERRY_MOTION_TOKENS = {
  duration: {
    instant: 100,
    fast: 120,
    exit: 140,
    standard: 170,
    panel: 210,
    considered: 360,
    spring: 440
  },
  ease: {
    emphasized: 'cubic-bezier(0.16, 1, 0.3, 1)',
    standard: 'cubic-bezier(0.22, 1, 0.36, 1)',
    out: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
    exit: 'cubic-bezier(0.7, 0, 0.84, 0)',
    inOut: 'cubic-bezier(0.65, 0, 0.35, 1)',
    spring:
      'linear(0, 0.0213, 0.0739, 0.1443, 0.2235, 0.305, 0.3849, 0.4606, 0.5305, 0.594, 0.6508, 0.7011, 0.7452, 0.7836, 0.8168, 0.8454, 0.8699, 0.8907, 0.9084, 0.9234, 0.9361, 0.9467, 0.9557, 0.9632, 0.9694, 0.9747, 0.979, 0.9826, 0.9857, 0.9882, 0.9902, 0.992, 0.9934, 0.9946, 0.9955, 0.9963, 1)'
  }
} as const

export const FERRY_INTERACTION_LIMITS = {
  maxFlipListItems: 60,
  magneticMaxPx: 3,
  undoWindowMs: 5000,
  dragThresholdPx: 4
} as const

const activeElementAnimations = new WeakMap<HTMLElement, Animation>()

export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function prefersFinePointer(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches
}

export function cancelActiveAnimation(el: HTMLElement | null | undefined): void {
  if (!el) return
  const existing = activeElementAnimations.get(el)
  if (!existing) return
  try {
    existing.cancel()
  } catch {
  }
  activeElementAnimations.delete(el)
}

export function animateInterruptible(
  el: HTMLElement | null | undefined,
  keyframes: Keyframe[] | PropertyIndexedKeyframes,
  options: KeyframeAnimationOptions
): Animation | null {
  if (!el) return null
  cancelActiveAnimation(el)
  if (prefersReducedMotion() || typeof el.animate !== 'function') {
    return null
  }
  const anim = el.animate(keyframes, options)
  activeElementAnimations.set(el, anim)
  const cleanup = () => {
    if (activeElementAnimations.get(el) === anim) {
      activeElementAnimations.delete(el)
    }
  }
  anim.onfinish = cleanup
  anim.oncancel = cleanup
  return anim
}

export function getDirectoryDepth(path: string): number {
  const normalized = path.trim().replace(/\\+/g, '/').replace(/\/+$/, '')
  if (!normalized || normalized === '/') return 0
  const withoutDrive = normalized.replace(/^[A-Za-z]:/, '')
  const segments = withoutDrive.split('/').filter(Boolean)
  return segments.length
}

export function getDirectoryTransitionOffsetY(previousPath: string, nextPath: string): number {
  return getDirectoryDepth(nextPath) < getDirectoryDepth(previousPath) ? -6 : 6
}

export function getDirectionalSlideX(direction: 'forward' | 'back', distance = 12): number {
  return direction === 'back' ? -Math.abs(distance) : Math.abs(distance)
}
