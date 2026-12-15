import { onBeforeUnmount, watch, type Ref, type WatchSource } from 'vue'

const EDGE_EPSILON_PX = 2

/** Updates scroll-edge fade attributes based on real overflow and scroll position. */
export function updateScrollFadeAttributes(el: HTMLElement): void {
  const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth)
  if (maxScroll <= EDGE_EPSILON_PX) {
    el.removeAttribute('data-scroll-fade-start')
    el.removeAttribute('data-scroll-fade-end')
    return
  }
  const scrolledFromStart = Math.abs(el.scrollLeft)
  const remainingToEnd = Math.max(0, maxScroll - scrolledFromStart)
  if (scrolledFromStart > EDGE_EPSILON_PX) {
    el.setAttribute('data-scroll-fade-start', 'true')
  } else {
    el.removeAttribute('data-scroll-fade-start')
  }
  if (remainingToEnd > EDGE_EPSILON_PX) {
    el.setAttribute('data-scroll-fade-end', 'true')
  } else {
    el.removeAttribute('data-scroll-fade-end')
  }
}

/** Toggles horizontal edge fades only when the scroller overflows and has content beyond that edge. */
export function useScrollFade(
  elRef: Ref<HTMLElement | null>,
  watchSource?: WatchSource<unknown> | WatchSource<unknown>[]
): void {
  let activeCleanup: (() => void) | null = null

  function refresh(): void {
    const el = elRef.value
    if (el) updateScrollFadeAttributes(el)
  }

  watch(
    elRef,
    (el, _prev, onCleanup) => {
      activeCleanup?.()
      activeCleanup = null
      if (!el) return

      updateScrollFadeAttributes(el)
      const onScroll = (): void => updateScrollFadeAttributes(el)
      el.addEventListener('scroll', onScroll, { passive: true })

      let observer: ResizeObserver | null = null
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(() => updateScrollFadeAttributes(el))
        observer.observe(el)
        if (el.firstElementChild instanceof HTMLElement) {
          observer.observe(el.firstElementChild)
        }
      }

      const cleanup = (): void => {
        el.removeEventListener('scroll', onScroll)
        observer?.disconnect()
      }
      activeCleanup = cleanup
      onCleanup(cleanup)
    },
    { flush: 'post', immediate: true }
  )

  if (watchSource) {
    const sources = Array.isArray(watchSource) ? watchSource : [watchSource]
    if (sources.length > 0) {
      watch(sources, refresh, { flush: 'post' })
    }
  }

  onBeforeUnmount(() => {
    activeCleanup?.()
    activeCleanup = null
  })
}
