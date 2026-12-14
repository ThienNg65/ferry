import { getCurrentInstance, onBeforeUnmount, ref, watch, type MaybeRefOrGetter, toValue } from 'vue'
import { prefersReducedMotion } from '../utils/motionTokens'

export interface AnimatedNumberOptions {
  duration?: number
  decimals?: number
  resetKey?: MaybeRefOrGetter<unknown>
}

export function useAnimatedNumber(
  source: MaybeRefOrGetter<number>,
  options: AnimatedNumberOptions = {}
) {
  const duration = options.duration ?? 240
  const decimals = options.decimals ?? 0
  const initial = Number.isFinite(toValue(source)) ? toValue(source) : 0
  const display = ref<number>(initial)
  let rafId: number | null = null
  let lastResetKey = options.resetKey !== undefined ? toValue(options.resetKey) : undefined

  function roundValue(value: number): number {
    if (decimals <= 0) return Math.round(value)
    const factor = 10 ** decimals
    return Math.round(value * factor) / factor
  }

  function stop(): void {
    if (rafId !== null) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
  }

  watch(
    () => [toValue(source), options.resetKey !== undefined ? toValue(options.resetKey) : undefined] as const,
    ([next, nextResetKey]) => {
      stop()
      const target = Number.isFinite(next) ? next : 0
      const resetChanged = options.resetKey !== undefined && !Object.is(nextResetKey, lastResetKey)
      lastResetKey = nextResetKey
      const startValue = display.value
      if (
        resetChanged ||
        startValue === target ||
        duration <= 0 ||
        prefersReducedMotion() ||
        (typeof document !== 'undefined' && document.hidden) ||
        typeof requestAnimationFrame !== 'function'
      ) {
        display.value = roundValue(target)
        return
      }
      const startTime = performance.now()
      const step = (now: number) => {
        const t = Math.min(1, (now - startTime) / duration)
        const eased = 1 - (1 - t) ** 3
        display.value = roundValue(startValue + (target - startValue) * eased)
        if (t < 1) {
          rafId = requestAnimationFrame(step)
        } else {
          rafId = null
          display.value = roundValue(target)
        }
      }
      rafId = requestAnimationFrame(step)
    }
  )

  if (getCurrentInstance()) onBeforeUnmount(stop)

  return display
}
