import { ref } from 'vue'

export type PendingTailTarget =
  | { kind: 'open'; sessionId: string; remotePath: string }
  | { kind: 'restart'; tailId: string; sessionId: string; remotePath: string }

const isOpen = ref(false)
const pendingTarget = ref<PendingTailTarget | null>(null)
const sidecarMessage = ref<string | null>(null)

/** Singleton dialog state for the Free 3-live-log limit prompt. */
export function useTailLimitDialog(): {
  isOpen: typeof isOpen
  pendingTarget: typeof pendingTarget
  sidecarMessage: typeof sidecarMessage
  open: (target?: PendingTailTarget | null, message?: string | null) => void
  close: () => void
} {
  return {
    isOpen,
    pendingTarget,
    sidecarMessage,
    open: (target, message) => {
      if (target !== undefined) {
        pendingTarget.value = target
      }
      if (message !== undefined) {
        sidecarMessage.value = message
      }
      isOpen.value = true
    },
    close: () => {
      isOpen.value = false
      pendingTarget.value = null
      sidecarMessage.value = null
    }
  }
}
