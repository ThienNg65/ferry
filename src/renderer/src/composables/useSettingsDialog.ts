import { ref } from 'vue'

export type SettingsTabId = 'appearance' | 'companion' | 'terminal' | 'network' | 'license' | 'privacy' | 'updates'

/** Singleton open/close state for the Settings dialog — shared by the title bar's gear button and the command palette. */
const isOpen = ref(false)
const requestedTab = ref<SettingsTabId | null>(null)

export function useSettingsDialog(): {
  isOpen: typeof isOpen
  open: (tab?: SettingsTabId) => void
  close: () => void
  consumeRequestedTab: () => SettingsTabId | null
} {
  return {
    isOpen,
    open: (tab?: SettingsTabId) => {
      requestedTab.value = tab ?? null
      isOpen.value = true
    },
    close: () => {
      isOpen.value = false
    },
    consumeRequestedTab: () => {
      const tab = requestedTab.value
      requestedTab.value = null
      return tab
    }
  }
}
