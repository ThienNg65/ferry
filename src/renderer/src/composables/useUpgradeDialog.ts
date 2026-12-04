import { ref } from 'vue'
import type { ProFeatureId } from '@shared/license'

const isOpen = ref(false)
const feature = ref<ProFeatureId | null>(null)

/** Singleton state for the contextual "Upgrade to Ferry Pro" dialog. */
export function useUpgradeDialog(): {
  isOpen: typeof isOpen
  feature: typeof feature
  open: (feature?: ProFeatureId | null) => void
  close: () => void
} {
  return {
    isOpen,
    feature,
    open: (f = null) => {
      feature.value = f
      isOpen.value = true
    },
    close: () => {
      isOpen.value = false
    }
  }
}
