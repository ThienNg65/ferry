<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref } from 'vue'
import type { TunnelRule } from '@shared/contract'
import { useTunnelsStore } from '../../stores/tunnels.store'
import { useSessionsStore } from '../../stores/sessions.store'
import { useSitesStore } from '../../stores/sites.store'
import { useLicenseStore } from '../../stores/license.store'
import CopyIcon from '../shell/CopyIcon.vue'
import { useNotify } from '../../composables/useNotify'
import FeatureTooltip from '../shell/FeatureTooltip.vue'
import ProBadge from '../shell/ProBadge.vue'

const SiteFormDialog = defineAsyncComponent(() => import('../sessions/SiteFormDialog.vue'))

const tunnels = useTunnelsStore()
const sessions = useSessionsStore()
const sites = useSitesStore()
const license = useLicenseStore()
const notify = useNotify()

onMounted(() => {
  tunnels.ensureSubscription()
})

const activeSessionId = computed(() => sessions.activeTab?.sessionId ?? '')
const activeSessionConnected = computed(() => sessions.status === 'connected')

const activeSite = computed(() => sites.sites.find((s) => s.id === sessions.activeTab?.siteId) ?? null)
const siteFormOpen = ref(false)

const activeSiteRules = computed<TunnelRule[]>(() => {
  const siteId = sessions.activeTab?.siteId
  if (!siteId) return []
  const site = sites.sites.find((s) => s.id === siteId)
  return site?.tunnels ?? []
})

interface TunnelRow {
  sessionId: string
  ruleId: string
  name: string
  type: 'local' | 'remote'
  bindHost: string
  bindPort: number
  targetHost: string
  targetPort: number
  status: 'active' | 'starting' | 'error' | 'stopped'
  localAddress?: string
  exposedExternally: boolean
  lastError?: string
  rule?: TunnelRule
}

const rows = computed<TunnelRow[]>(() => {
  const byKey = new Map<string, TunnelRow>()

  for (const active of tunnels.tunnels) {
    const key = `${active.sessionId}:${active.ruleId}`
    byKey.set(key, {
      sessionId: active.sessionId,
      ruleId: active.ruleId,
      name: active.name,
      type: active.type,
      bindHost: active.bindHost,
      bindPort: active.bindPort,
      targetHost: active.targetHost,
      targetPort: active.targetPort,
      status: active.status,
      localAddress: active.localAddress,
      exposedExternally: active.exposedExternally,
      lastError: active.lastError ?? tunnels.errorFor(active.sessionId, active.ruleId)
    })
  }

  if (activeSessionId.value) {
    for (const rule of activeSiteRules.value) {
      const key = `${activeSessionId.value}:${rule.id}`
      const existing = byKey.get(key)
      if (existing) {
        existing.rule = rule
        continue
      }
      const bindHost = rule.bindHost?.trim() || '127.0.0.1'
      const pending = tunnels.isPending(activeSessionId.value, rule.id)
      const err = tunnels.errorFor(activeSessionId.value, rule.id)
      byKey.set(key, {
        sessionId: activeSessionId.value,
        ruleId: rule.id,
        name: rule.name?.trim() || `${rule.type === 'local' ? 'L' : 'R'} ${rule.bindPort} -> ${rule.targetHost}:${rule.targetPort}`,
        type: rule.type,
        bindHost,
        bindPort: rule.bindPort,
        targetHost: rule.targetHost,
        targetPort: rule.targetPort,
        status: pending ? 'starting' : err ? 'error' : 'stopped',
        exposedExternally: !['127.0.0.1', 'localhost', '::1'].includes(bindHost.toLowerCase()),
        lastError: err,
        rule
      })
    }
  }

  return Array.from(byKey.values())
})

function sessionLabel(sessionId: string): string {
  const tab = sessions.tabs.find((t) => t.sessionId === sessionId)
  return tab?.label ?? tab?.hostLabel ?? sessionId
}

function specLabel(row: TunnelRow): string {
  const flag = row.type === 'local' ? '-L' : '-R'
  return `${flag} ${row.bindHost}:${row.bindPort} -> ${row.targetHost}:${row.targetPort}`
}

async function copyAddress(address: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(address)
    notify.success('Copied', address, { log: false, copyKey: `tunnel-${address}` })
  } catch {
    notify.error('Copy failed', `Could not copy ${address}`)
  }
}

async function toggleTunnel(row: TunnelRow): Promise<void> {
  if (row.status === 'active' || row.status === 'starting') {
    await tunnels.stop(row.sessionId, row.ruleId)
    return
  }
  if (!row.rule) return
  await tunnels.start(row.sessionId, row.rule)
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <div v-if="rows.length > 0" class="flex flex-wrap items-center gap-1.5 px-2.5 py-2">
      <div
        v-for="row in rows"
        :key="`${row.sessionId}:${row.ruleId}`"
        class="flex items-center gap-2 rounded-md border border-default bg-muted/60 px-2.5 py-1.5 text-xs"
      >
        <UIcon
          v-if="row.status === 'starting' || tunnels.isPending(row.sessionId, row.ruleId)"
          name="i-lucide-loader-2"
          class="size-3 shrink-0 animate-spin text-primary"
        />
        <FeatureTooltip
          v-else
          tooltip-id="tunnelStatus"
          :description="
            row.lastError
              ? row.lastError
              : row.status === 'active'
                ? 'Active: listening and forwarding connections.'
                : 'Stopped: click Start to open this tunnel.'
          "
        >
          <span
            class="size-2 shrink-0 rounded-full"
            :class="
              row.status === 'active'
                ? 'bg-success'
                : row.status === 'error'
                  ? 'bg-error'
                  : 'bg-muted-foreground/50'
            "
          />
        </FeatureTooltip>

        <div class="flex min-w-0 flex-col">
          <div class="flex items-center gap-1.5">
            <span class="truncate font-medium text-default">{{ row.name }}</span>
            <span class="rounded bg-default px-1 py-0.2 font-mono text-2xs text-muted">
              {{ specLabel(row) }}
            </span>
            <FeatureTooltip v-if="row.exposedExternally" tooltip-id="tunnelExposedWarning">
              <UIcon name="i-lucide-shield-alert" class="size-3.5 shrink-0 text-warning" />
            </FeatureTooltip>
            <span
              v-if="sessions.tabs.length > 1"
              class="truncate rounded bg-default/70 px-1 py-0.2 font-mono text-2xs text-muted"
            >
              {{ sessionLabel(row.sessionId) }}
            </span>
          </div>
          <span v-if="row.lastError" class="truncate text-2xs text-error">{{ row.lastError }}</span>
        </div>

        <div class="flex shrink-0 items-center gap-1">
          <UTooltip v-if="row.status === 'active' && row.localAddress" :text="`Copy ${row.localAddress}`">
            <UButton
              color="neutral"
              variant="ghost"
              size="xs"
              :aria-label="`Copy ${row.localAddress}`"
              @click="copyAddress(row.localAddress)"
            >
              <template #leading>
                <CopyIcon :copy-key="`tunnel-${row.localAddress}`" icon-class="size-4" />
              </template>
              {{ row.localAddress }}
            </UButton>
          </UTooltip>

          <UTooltip :text="row.status === 'active' ? 'Stop tunnel' : 'Start tunnel'">
            <UButton
              :icon="row.status === 'active' ? 'i-lucide-square' : 'i-lucide-play'"
              :color="row.status === 'active' ? 'error' : 'primary'"
              variant="soft"
              size="xs"
              :disabled="
                tunnels.isPending(row.sessionId, row.ruleId) ||
                (row.status !== 'active' && (!activeSessionConnected || !row.rule))
              "
              :aria-label="row.status === 'active' ? `Stop ${row.name}` : `Start ${row.name}`"
              @click="toggleTunnel(row)"
            >
              <template v-if="row.status !== 'active' && !license.isPro" #trailing><ProBadge /></template>
            </UButton>
          </UTooltip>
        </div>
      </div>
    </div>

    <div v-else class="flex h-full flex-col items-center justify-center gap-1.5 px-3 py-6 text-center select-none">
      <div class="rounded-full bg-muted/50 p-2.5 ring-1 ring-default/15">
        <UIcon name="i-lucide-network" class="size-8 text-muted" />
      </div>
      <p class="text-xs font-medium text-default">No port-forwarding tunnels configured</p>
      <p class="max-w-sm text-2xs text-muted">
        Add Local (-L) or Remote (-R) rules in a saved site's Tunnels tab to manage and copy bindings here.
      </p>
      <UButton v-if="activeSite" size="xs" icon="i-lucide-plus" @click="siteFormOpen = true">Add tunnel</UButton>
      <p v-else-if="activeSessionConnected" class="text-2xs font-medium text-default">Save as site first</p>
    </div>
  </div>
  <SiteFormDialog v-if="siteFormOpen" v-model:open="siteFormOpen" :site="activeSite" initial-tab="tunnels" />
</template>
