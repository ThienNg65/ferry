import { FERRY_MOTION_TOKENS, prefersReducedMotion } from './motionTokens'

export interface FlipRect {
  left: number
  top: number
  width: number
  height: number
}

export interface FlipTransform {
  dx: number
  dy: number
  scaleX: number
  scaleY: number
  transform: string
}

export interface SharedElementFlipOptions {
  duration?: number
  easing?: string
  maxAgeMs?: number
}

interface PendingFlip {
  key: string
  rect: FlipRect
  capturedAt: number
}

const DEFAULT_MAX_AGE_MS = 350
const POSITION_EPSILON_PX = 0.5
const SCALE_EPSILON = 0.01

let pendingFlip: PendingFlip | null = null
const activeAnimations = new WeakMap<HTMLElement, Animation>()

function isValidRect(rect: FlipRect | null | undefined): rect is FlipRect {
  if (!rect) return false
  return (
    Number.isFinite(rect.left) &&
    Number.isFinite(rect.top) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width > 0 &&
    rect.height > 0
  )
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

export function siteIconFlipKey(siteId: string): string {
  return `site-icon:${siteId}`
}

export function computeFlipTransform(fromRect: FlipRect, toRect: FlipRect): FlipTransform | null {
  if (!isValidRect(fromRect) || !isValidRect(toRect)) return null

  const dx = fromRect.left - toRect.left
  const dy = fromRect.top - toRect.top
  const scaleX = fromRect.width / toRect.width
  const scaleY = fromRect.height / toRect.height

  if (
    Math.abs(dx) < POSITION_EPSILON_PX &&
    Math.abs(dy) < POSITION_EPSILON_PX &&
    Math.abs(scaleX - 1) < SCALE_EPSILON &&
    Math.abs(scaleY - 1) < SCALE_EPSILON
  ) {
    return null
  }

  return {
    dx,
    dy,
    scaleX,
    scaleY,
    transform: `translate3d(${dx}px, ${dy}px, 0) scale(${scaleX}, ${scaleY})`
  }
}

export function captureSharedElement(key: string, element: HTMLElement | null): void {
  pendingFlip = null
  if (!element || prefersReducedMotion()) return

  const rect = element.getBoundingClientRect()
  const snapshot: FlipRect = {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height
  }
  if (!isValidRect(snapshot)) return

  pendingFlip = {
    key,
    rect: snapshot,
    capturedAt: nowMs()
  }
}

export function clearPendingSharedElementFlip(key?: string): void {
  if (!pendingFlip) return
  if (key === undefined || pendingFlip.key === key) {
    pendingFlip = null
  }
}

export function cancelSharedElementFlip(target: HTMLElement | null): void {
  if (!target) return
  const running = activeAnimations.get(target)
  if (running) {
    activeAnimations.delete(target)
    running.cancel()
  }
}

export function playSharedElementFlip(
  target: HTMLElement | null,
  fromRect: FlipRect,
  options: Omit<SharedElementFlipOptions, 'maxAgeMs'> = {}
): Animation | null {
  cancelSharedElementFlip(target)
  if (!target || prefersReducedMotion() || typeof target.animate !== 'function') {
    return null
  }

  const rect = target.getBoundingClientRect()
  const delta = computeFlipTransform(fromRect, {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height
  })
  if (!delta) return null

  const animation = target.animate(
    [
      { transform: delta.transform, transformOrigin: 'top left' },
      { transform: 'translate3d(0, 0, 0) scale(1, 1)', transformOrigin: 'top left' }
    ],
    {
      duration: options.duration ?? FERRY_MOTION_TOKENS.duration.panel,
      easing: options.easing ?? FERRY_MOTION_TOKENS.ease.emphasized
    }
  )

  activeAnimations.set(target, animation)
  const cleanup = (): void => {
    if (activeAnimations.get(target) === animation) {
      activeAnimations.delete(target)
    }
  }
  animation.onfinish = cleanup
  animation.oncancel = cleanup

  return animation
}

export function consumeSharedElementFlip(
  key: string,
  target: HTMLElement | null,
  options: SharedElementFlipOptions = {}
): Animation | null {
  cancelSharedElementFlip(target)
  const entry = pendingFlip
  pendingFlip = null
  if (!entry || entry.key !== key) return null

  const maxAgeMs = options.maxAgeMs ?? DEFAULT_MAX_AGE_MS
  if (nowMs() - entry.capturedAt > maxAgeMs) return null

  return playSharedElementFlip(target, entry.rect, {
    duration: options.duration,
    easing: options.easing
  })
}

export function captureCardFlip(key: string, source: HTMLElement | null): FlipRect | null {
  if (!source) return null
  const rect = source.getBoundingClientRect()
  const flipRect: FlipRect = {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height
  }
  if (!isValidRect(flipRect)) return null
  pendingFlip = {
    key: `card:${key}`,
    rect: flipRect,
    capturedAt: nowMs()
  }
  return flipRect
}

export function playCardFlip(
  key: string,
  target: HTMLElement | null,
  options: SharedElementFlipOptions = {}
): Animation | null {
  return consumeSharedElementFlip(`card:${key}`, target, {
    duration: options.duration ?? FERRY_MOTION_TOKENS.duration.panel,
    easing: options.easing ?? FERRY_MOTION_TOKENS.ease.emphasized,
    maxAgeMs: options.maxAgeMs
  })
}
