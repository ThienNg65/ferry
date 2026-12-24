import { useNotificationsStore, type NotificationAction } from '../stores/notifications.store'
import { useReviewPromptStore } from '../stores/reviewPrompt.store'
import { flashCopied, showCopyConfirmation } from './useCopyConfirmation'

export const NOTIFY_LIVE_REGION_ID = 'ferry-notify-live'
const TRANSIENT_ERROR_MS = 5000

export interface SuccessOptions {
  log?: boolean
  unread?: boolean
  copyKey?: string
  action?: NotificationAction
}

export interface ErrorOptions {
  transient?: boolean
  action?: NotificationAction
  toast?: boolean
}

let lastAnnouncement = ''

export function announce(text: string): void {
  const doc = document as Document & { ariaNotify?: (message: string) => void }
  if (typeof doc.ariaNotify === 'function') {
    doc.ariaNotify(text)
    return
  }
  const region = document.getElementById(NOTIFY_LIVE_REGION_ID)
  if (!region) return
  const message = text === lastAnnouncement ? text + '\u00A0' : text
  lastAnnouncement = message
  region.textContent = ''
  requestAnimationFrame(() => {
    region.textContent = message
  })
}

export function useNotify() {
  const toast = useToast()
  const history = useNotificationsStore()
  return {
    success(title: string, description?: string, opts: SuccessOptions = {}): void {
      if (opts.log === false) {
        if (opts.copyKey) {
          flashCopied(opts.copyKey)
          announce(title)
        } else {
          showCopyConfirmation(title)
        }
        return
      }
      history.add({ kind: 'success', title, description, unread: opts.unread === true })
      const action = opts.action
      if (action) {
        const shown = toast.add({
          title,
          description,
          color: 'success',
          icon: 'i-lucide-circle-check',
          ui: { title: 'break-words', description: 'break-words' },
          duration: 10_000,
          actions: [{
            label: action.label,
            color: 'neutral' as const,
            variant: 'outline' as const,
            onClick: () => {
              toast.remove(shown.id)
              action.onClick()
            }
          }]
        })
      }
      announce(description ? `${title}. ${description}` : title)
    },
    error(title: string, description?: string, opts: ErrorOptions = {}): void {
      const copy = {
        label: 'Copy',
        color: 'neutral' as const,
        variant: 'outline' as const,
        onClick: (e?: Event) => {
          e?.stopPropagation()
          void navigator.clipboard.writeText(description ? `${title}: ${description}` : title).catch(() => {})
        }
      }
      const extra = opts.action
        ? [
            {
              label: opts.action.label,
              color: 'neutral' as const,
              variant: 'outline' as const,
              onClick: () => opts.action?.onClick()
            }
          ]
        : []
      if (opts.toast !== false) {
        toast.add({
          id: `notify:error:${title}`,
          title,
          description,
          color: 'error',
          icon: 'i-lucide-alert-circle',
          ui: { title: 'break-words', description: 'break-words' },
          duration: opts.transient ? TRANSIENT_ERROR_MS : 0,
          actions: [copy, ...extra]
        })
      }
      if (!opts.transient) {
        history.add({ kind: 'error', title, description, unread: true, action: opts.action })
        try {
          useReviewPromptStore().recordTechnicalError()
        } catch {
        }
      }
    },
    dismiss(title: string): void {
      toast.remove(`notify:error:${title}`)
    },
    warn(title: string, description?: string, opts: { transient?: boolean } = {}): void {
      toast.add({
        id: `notify:warn:${title}`,
        title,
        description,
        color: 'warning',
        icon: 'i-lucide-triangle-alert',
        ui: { title: 'break-words', description: 'break-words' },
        duration: opts.transient === false ? 0 : TRANSIENT_ERROR_MS
      })
      announce(description ? `${title}. ${description}` : title)
    },
    prompt(title: string, description: string, actions: Array<{ label: string; onClick: () => void }>): void {
      const { id } = toast.add({
        title,
        description,
        color: 'warning',
        icon: 'i-lucide-triangle-alert',
        duration: 0,
        actions: actions.map((a) => ({
          label: a.label,
          color: 'neutral' as const,
          variant: 'outline' as const,
          onClick: () => {
            toast.remove(id)
            a.onClick()
          }
        }))
      })
      history.add({ kind: 'prompt', title, description, unread: true })
    }
  }
}
