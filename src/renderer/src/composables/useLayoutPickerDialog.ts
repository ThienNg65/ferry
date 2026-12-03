import { ref } from 'vue'

/** Singleton open/close state for the Layout Picker dialog — shared by App.vue, BottomStatusBar, SettingsDialog, and CommandPalette. */
const isOpen = ref(false)

export function useLayoutPickerDialog(): { isOpen: typeof isOpen; open: () => void; close: () => void } {
  return {
    isOpen,
    open: () => {
      isOpen.value = true
    },
    close: () => {
      isOpen.value = false
    }
  }
}
