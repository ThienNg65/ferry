<script setup lang="ts">
import { computed } from 'vue'
import type { Site } from '@shared/contract'
import { useSessionsStore } from '../../stores/sessions.store'
import { useSitesStore } from '../../stores/sites.store'
import { useUiStore } from '../../stores/ui.store'

const emit = defineEmits<{
  connectSite: [site: Site]
  editQuickConnect: []
}>()

const sessions = useSessionsStore()
const sites = useSitesStore()
const ui = useUiStore()

const activeTabSite = computed<Site | null>(() => {
  const siteId = sessions.activeTab?.siteId
  if (!siteId) return null
  return sites.sites.find((s) => s.id === siteId) ?? null
})

const activeTabQuickConnect = computed(() => {
  if (activeTabSite.value) return null
  return sessions.activeTab?.quickConnectInput ?? null
})

const showQuickConnectBanner = computed(() =>
  Boolean(
    activeTabQuickConnect.value &&
      (sessions.activeTab.workspaceRetained ||
        sessions.status === 'disconnected' ||
        (sessions.status === 'error' && sessions.activeTab.hadConnected))
  )
)

async function onReconnectQuickConnect(): Promise<void> {
  try {
    await sessions.reconnectTab(sessions.activeTabId)
  } catch {
    // Surfaced via sessions.status/statusMessage.
  }
}
</script>

<template>
  <UCard
    v-if="!sessions.sidecarDisconnectedReason && (activeTabSite || showQuickConnectBanner)"
    :class="[
      ui.glassUiEnabled ? 'ferry-glass-card' : '',
      sessions.status === 'error'
        ? ui.glassUiEnabled ? 'border-error/45' : 'border-error/40 bg-error/5'
        : ui.glassUiEnabled ? 'border-primary/40' : 'border-primary/40 bg-primary/5'
    ]"
  >
    <div class="flex flex-wrap items-center justify-between gap-4">
      <div class="flex min-w-0 items-center gap-3">
        <UIcon
          name="i-lucide-plug-zap"
          class="size-5 shrink-0"
          :class="sessions.status === 'error' ? 'text-error' : 'text-primary'"
          aria-hidden="true"
        />
        <div class="min-w-0">
          <div class="truncate text-row font-medium text-highlighted" role="status">
            {{
              sessions.connecting && sessions.status === 'connecting'
                ? 'Reconnecting…'
                : sessions.status === 'error'
                ? sessions.activeTab.hadConnected
                  ? 'Connection lost:'
                  : 'Connection failed:'
                : sessions.status === 'disconnected'
                  ? 'Disconnected:'
                  : 'Tab site:'
            }}
            {{ activeTabSite ? activeTabSite.name : (sessions.activeTab.label || activeTabQuickConnect?.host) }}
          </div>
          <div class="break-words [overflow-wrap:anywhere] font-mono text-2xs tabular-nums text-muted">
            <template v-if="activeTabSite">
              {{ activeTabSite.username }}@{{ activeTabSite.host }}:{{ activeTabSite.port }}
            </template>
            <template v-else-if="activeTabQuickConnect">
              {{ activeTabQuickConnect.username }}@{{ activeTabQuickConnect.host }}:{{ activeTabQuickConnect.port }}
            </template>
            <span v-if="sessions.statusMessage" role="alert" class="font-sans text-error">: {{ sessions.statusMessage }}</span>
          </div>
        </div>
      </div>
      <div class="flex shrink-0 flex-wrap items-center gap-2">
        <UButton
          v-if="sessions.activeTab.workspaceRetained && sessions.status === 'connecting'"
          size="sm"
          color="neutral"
          variant="outline"
          class="max-md:min-h-11"
          @click="sessions.cancelConnect(sessions.activeTabId)"
        >
          Cancel
        </UButton>
        <template v-if="activeTabSite">
          <UButton
            v-if="sessions.restoredSiteTabs.length > 1"
            icon="i-lucide-plug-zap"
            size="sm"
            color="neutral"
            variant="outline"
            class="max-md:min-h-11"
            :disabled="sessions.connecting"
            @click="sessions.reconnectAll()"
          >
            Reconnect all ({{ sessions.restoredSiteTabs.length }})
          </UButton>
          <UButton
            icon="i-lucide-play"
            size="sm"
            class="max-md:min-h-11"
            :loading="sessions.connecting"
            :aria-busy="sessions.connecting || undefined"
            @click="emit('connectSite', activeTabSite)"
          >
            {{ sessions.status === 'error' || sessions.status === 'disconnected' ? 'Reconnect' : 'Connect' }}
          </UButton>
        </template>
        <template v-else>
          <UButton
            icon="i-lucide-pencil"
            size="sm"
            color="neutral"
            variant="outline"
            class="max-md:min-h-11"
            :disabled="sessions.connecting"
            @click="emit('editQuickConnect')"
          >
            Edit Quick Connect
          </UButton>
          <UButton
            icon="i-lucide-play"
            size="sm"
            class="max-md:min-h-11"
            :loading="sessions.connecting"
            :aria-busy="sessions.connecting || undefined"
            @click="onReconnectQuickConnect"
          >
            Reconnect
          </UButton>
        </template>
      </div>
    </div>
  </UCard>
</template>
