<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useNotificationsStore, type NotificationKind } from '../../stores/notifications.store'
import { FERRY_INTERACTION_LIMITS } from '../../utils/motionTokens'

defineProps<{ side: 'top' | 'bottom' }>()

const store = useNotificationsStore()
const open = ref(false)
const now = ref(Date.now())

const ariaLabel = computed(() =>
  store.unreadCount > 0 ? `Notifications, ${store.unreadCount} unread` : 'Notifications'
)

const kindIcon: Record<NotificationKind, string> = {
  success: 'i-lucide-check-circle',
  error: 'i-lucide-alert-circle',
  prompt: 'i-lucide-triangle-alert'
}

const kindClass: Record<NotificationKind, string> = {
  success: 'text-success',
  error: 'text-error',
  prompt: 'text-warning'
}

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto', style: 'short' })

function runAction(action: { onClick: () => void }): void {
  action.onClick()
  open.value = false
}

function relativeTime(at: number): string {
  const seconds = Math.round((now.value - at) / 1000)
  if (seconds < 60) return 'now'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return rtf.format(-minutes, 'minute')
  const hours = Math.round(minutes / 60)
  if (hours < 24) return rtf.format(-hours, 'hour')
  return rtf.format(-Math.round(hours / 24), 'day')
}

watch(open, (isOpen) => {
  if (!isOpen) return
  now.value = Date.now()
  store.markAllRead()
})

watch(
  () => store.unreadCount,
  (count) => {
    if (open.value && count > 0) store.markAllRead()
  }
)
</script>

<template>
  <UPopover v-model:open="open" :content="{ side, align: 'end' }">
    <button
      type="button"
      :aria-label="ariaLabel"
      class="ferry-pressable relative inline-flex h-5 cursor-pointer items-center rounded px-1.5 text-muted transition-colors max-md:min-h-11 max-md:min-w-11 max-md:justify-center hover:bg-elevated/70 hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
    >
      <UIcon name="i-lucide-bell" class="size-3" aria-hidden="true" />
      <span
        v-if="store.unreadCount > 0"
        :data-unread="store.hasUnreadError ? 'error' : 'info'"
        class="absolute right-0.5 top-0 size-1.5 rounded-full"
        :class="store.hasUnreadError ? 'bg-error' : 'bg-primary'"
        aria-hidden="true"
      />
    </button>

    <template #content>
      <div class="flex max-h-96 w-80 flex-col text-xs">
        <div class="flex items-center justify-between border-b border-muted px-3 py-2">
          <span class="font-semibold text-highlighted">Notifications</span>
          <button
            v-if="store.entries.length > 0"
            type="button"
            data-clear-notifications
            class="ferry-pressable cursor-pointer rounded px-1.5 py-0.5 text-2xs font-medium text-muted hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
            @click="store.clear()"
          >
            Clear all
          </button>
        </div>
        <p v-if="store.entries.length === 0" class="px-3 py-6 text-center text-muted">No notifications yet</p>
        <TransitionGroup v-else :name="store.entries.length <= FERRY_INTERACTION_LIMITS.maxFlipListItems ? 'ferry-list' : undefined" tag="ul" class="min-h-0 flex-1 overflow-y-auto">
          <li
            v-for="entry in store.entries"
            :key="entry.id"
            data-notification-entry
            class="flex items-start gap-2 border-b border-muted/50 px-3 py-2 last:border-b-0"
          >
            <UIcon :name="kindIcon[entry.kind]" class="mt-0.5 size-3.5 shrink-0" :class="kindClass[entry.kind]" aria-hidden="true" />
            <div class="min-w-0 flex-1">
              <div class="flex items-baseline gap-1.5">
                <span class="min-w-0 break-words font-medium text-highlighted">{{ entry.title }}</span>
                <span v-if="entry.count > 1" class="shrink-0 font-mono text-2xs text-muted">×{{ entry.count }}</span>
                <span class="ml-auto shrink-0 text-2xs text-muted">{{ relativeTime(entry.at) }}</span>
              </div>
              <p v-if="entry.description" class="mt-0.5 break-words text-muted">{{ entry.description }}</p>
              <button
                v-if="entry.action"
                type="button"
                data-notification-action
                class="ferry-pressable mt-1 cursor-pointer rounded border border-muted px-1.5 py-0.5 text-2xs font-medium text-default hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
                @click="runAction(entry.action)"
              >
                {{ entry.action.label }}
              </button>
            </div>
          </li>
        </TransitionGroup>
      </div>
    </template>
  </UPopover>
</template>
