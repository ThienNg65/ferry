import { ref } from 'vue'

export type PendingTailTarget =
  | { kind: 'open'; sessionId: string; remotePath: string }
  | { kind: 'restart'; tailId: string; sessionId: string; remotePath: string }

const isOpen = ref(false)
const pendingTarget = ref<PendingTailTarget | null>(null)

/** Singleton dialog state for the Free 3-live-log limit prompt. */
export function useTailLimitDialog(): {
  isOpen: typeof isOpen
  pendingTarget: typeof pendingTarget
  open: (target?: PendingTailTarget | null) => void
  close: () => void
} {
  return {
    isOpen,
    pendingTarget,
    open: (target) => {
      if (target !== undefined) {
        pendingTarget.value = target
      }
      isOpen.value = true
    },
    close: () => {
      isOpen.value = false
      pendingTarget.value = null
    }
  }
}
