import { ref } from 'vue'

export type SettingsTabId = 'appearance' | 'companion' | 'terminal' | 'network' | 'license' | 'privacy' | 'updates'
export type SettingsSectionId = 'highlight'

const isOpen = ref(false)
const requestedTab = ref<SettingsTabId | null>(null)
const requestedSection = ref<SettingsSectionId | null>(null)

export function useSettingsDialog(): {
  isOpen: typeof isOpen
  open: (tab?: SettingsTabId, section?: SettingsSectionId) => void
  close: () => void
  consumeRequestedTab: () => SettingsTabId | null
  consumeRequestedSection: () => SettingsSectionId | null
} {
  return {
    isOpen,
    open: (tab?: SettingsTabId, section?: SettingsSectionId) => {
      requestedTab.value = tab ?? null
      requestedSection.value = section ?? null
      isOpen.value = true
    },
    close: () => {
      isOpen.value = false
    },
    consumeRequestedTab: () => {
      const tab = requestedTab.value
      requestedTab.value = null
      return tab
    },
    consumeRequestedSection: () => {
      const section = requestedSection.value
      requestedSection.value = null
      return section
    }
  }
}
