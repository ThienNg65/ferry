import { defineStore } from 'pinia'

export type NotificationKind = 'success' | 'error' | 'prompt'

export interface NotificationAction {
  label: string
  onClick: () => void
}

export interface NotificationEntry {
  id: string
  kind: NotificationKind
  title: string
  description?: string
  count: number
  at: number
  unread: boolean
  action?: NotificationAction
}

export interface NotificationInput {
  kind: NotificationKind
  title: string
  description?: string
  unread: boolean
  action?: NotificationAction
}

export const NOTIFICATION_HISTORY_LIMIT = 100

export const useNotificationsStore = defineStore('notifications', {
  state: () => ({ entries: [] as NotificationEntry[] }),

  getters: {
    unreadCount: (state): number => state.entries.filter((e) => e.unread).length,
    hasUnreadError: (state): boolean => state.entries.some((e) => e.unread && e.kind === 'error')
  },

  actions: {
    add(input: NotificationInput): void {
      const newest = this.entries[0]
      if (newest && input.kind !== 'prompt' && newest.kind === input.kind && newest.title === input.title) {
        newest.count += 1
        newest.at = Date.now()
        newest.description = input.description
        newest.unread = newest.unread || input.unread
        newest.action = input.action
        return
      }
      this.entries.unshift({
        id: crypto.randomUUID(),
        kind: input.kind,
        title: input.title,
        description: input.description,
        count: 1,
        at: Date.now(),
        unread: input.unread,
        action: input.action
      })
      if (this.entries.length > NOTIFICATION_HISTORY_LIMIT) this.entries.length = NOTIFICATION_HISTORY_LIMIT
    },
    markAllRead(): void {
      for (const e of this.entries) e.unread = false
    },
    clear(): void {
      this.entries = []
    }
  }
})
