import { computed, ref } from 'vue'

export type ViewportTier = 'desktop' | 'tablet' | 'compact'

const width = ref(typeof window !== 'undefined' && Number.isFinite(window.innerWidth) ? window.innerWidth : 1280)
let listenerAttached = false

function attachListener(): void {
  if (listenerAttached || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return
  listenerAttached = true
  window.addEventListener('resize', () => {
    if (Number.isFinite(window.innerWidth)) width.value = window.innerWidth
  })
}

export function useViewportBreakpoint() {
  attachListener()
  const tier = computed<ViewportTier>(() => {
    if (width.value >= 1024) return 'desktop'
    if (width.value >= 768) return 'tablet'
    return 'compact'
  })
  const isDesktop = computed(() => tier.value === 'desktop')
  const isTablet = computed(() => tier.value === 'tablet')
  const isCompact = computed(() => tier.value === 'compact')
  return { width, tier, isDesktop, isTablet, isCompact }
}
