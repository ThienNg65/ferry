<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { FREE_MAX_ACTIVE_TAILS } from '@shared/license'
import { useTailLimitDialog } from '../../composables/useTailLimitDialog'
import { useUpgradeDialog } from '../../composables/useUpgradeDialog'
import { useTailStreamsStore } from '../../stores/tailStreams.store'
import { useSessionsStore } from '../../stores/sessions.store'
import { useDockState } from '../../composables/useDockState'
import { useNotify } from '../../composables/useNotify'
import { onDialogTabKeydown } from '../../composables/useDialogFocusTrap'

const dialog = useTailLimitDialog()
const upgradeDialog = useUpgradeDialog()
const tailStreams = useTailStreamsStore()
const sessions = useSessionsStore()
const dock = useDockState()
const notify = useNotify()

const stoppingIds = ref<Set<string>>(new Set())
const busy = ref(false)
const pendingStopPromises = new Set<Promise<void>>()

watch(dialog.isOpen, (open) => {
  if (!open) {
    stoppingIds.value = new Set()
    busy.value = false
  }
})

const liveTabs = computed(() => tailStreams.liveTabs)

const otherSiteLiveTabs = computed(() => {
  const target = dialog.pendingTarget.value
  if (!target) return []
  return liveTabs.value.filter((t) => t.sessionId !== target.sessionId)
})

const hasFreeSlot = computed(() => liveTabs.value.length < FREE_MAX_ACTIVE_TAILS)

function basename(path: string): string {
  return path.split(/[\\/]/).pop() || path
}

function siteLabel(sessionId: string): string {
  const tab = sessions.tabs.find((t) => t.sessionId === sessionId)
  return tab?.label ?? tab?.hostLabel ?? sessionId
}

async function stopRow(tailId: string): Promise<void> {
  if (stoppingIds.value.has(tailId)) return
  const next = new Set(stoppingIds.value)
  next.add(tailId)
  stoppingIds.value = next

  const p = tailStreams.stop(tailId).finally(() => {
    pendingStopPromises.delete(p)
    const after = new Set(stoppingIds.value)
    after.delete(tailId)
    stoppingIds.value = after
  })
  pendingStopPromises.add(p)
  await p
}

async function retryPending(): Promise<void> {
  const target = dialog.pendingTarget.value
  if (!target) {
    dialog.close()
    return
  }
  dialog.close()
  try {
    const ok =
      target.kind === 'open'
        ? await tailStreams.open(target.sessionId, target.remotePath)
        : await tailStreams.restart(target.tailId)
    if (ok) {
      dock.openDock('tail')
    }
  } catch (e) {
    notify.error('Could not open log tail', e instanceof Error ? e.message : String(e))
  }
}

async function openThisLog(): Promise<void> {
  if (busy.value || !hasFreeSlot.value) return
  busy.value = true
  try {
    if (pendingStopPromises.size > 0) {
      await Promise.all(Array.from(pendingStopPromises))
    }
    if (tailStreams.liveTabs.length >= FREE_MAX_ACTIVE_TAILS) return
    await retryPending()
  } finally {
    busy.value = false
  }
}

async function stopOtherSitesAndOpen(): Promise<void> {
  const target = dialog.pendingTarget.value
  if (busy.value || !target) return
  busy.value = true
  try {
    if (pendingStopPromises.size > 0) {
      await Promise.all(Array.from(pendingStopPromises))
    }
    await tailStreams.stopOtherSessions(target.sessionId)
    if (tailStreams.liveTabs.length >= FREE_MAX_ACTIVE_TAILS) return
    await retryPending()
  } finally {
    busy.value = false
  }
}

function unlockPro(): void {
  dialog.close()
  upgradeDialog.open('log_tail')
}
</script>

<template>
  <UModal
    :open="dialog.isOpen.value"
    :title="`You're following ${FREE_MAX_ACTIVE_TAILS} live logs (Free limit)`"
    :description="
      dialog.pendingTarget.value
        ? `Stop a live log below to open ${dialog.pendingTarget.value.remotePath}, or unlock Pro for unlimited logs.`
        : 'Stop a live log below to free a slot, or unlock Pro for unlimited logs.'
    "
    :ui="{ overlay: 'z-[55]', content: 'z-[55] max-w-lg' }"
    @update:open="(v: boolean) => { if (!v) dialog.close() }"
  >
    <template #body>
      <div class="flex flex-col gap-3" @keydown.tab="onDialogTabKeydown">
        <p v-if="dialog.pendingTarget.value" class="truncate rounded-md bg-muted/60 px-2.5 py-1.5 font-mono text-xs text-default">
          {{ dialog.pendingTarget.value.remotePath }}
        </p>

        <p
          v-if="dialog.sidecarMessage.value"
          role="alert"
          data-tail-limit-sidecar-msg
          class="rounded-md border border-warning/30 bg-warning/10 px-2.5 py-1.5 text-xs text-warning"
        >
          {{ dialog.sidecarMessage.value }}
        </p>

        <div v-if="liveTabs.length > 0" class="flex flex-col divide-y divide-default rounded-md border border-default">
          <div
            v-for="tab in liveTabs"
            :key="tab.tailId"
            class="flex items-center justify-between gap-2 px-3 py-2 text-xs"
            :data-live-tail-row="tab.tailId"
          >
            <div class="flex min-w-0 flex-col">
              <span class="truncate font-medium text-highlighted" :title="tab.remotePath">{{ basename(tab.remotePath) }}</span>
              <span class="truncate text-2xs text-muted">{{ siteLabel(tab.sessionId) }}</span>
            </div>
            <UButton
              size="xs"
              color="neutral"
              variant="outline"
              :loading="stoppingIds.has(tab.tailId)"
              :disabled="busy"
              @click="stopRow(tab.tailId)"
            >
              Stop
            </UButton>
          </div>
        </div>
        <p v-else-if="!dialog.sidecarMessage.value" class="text-xs text-muted">
          Slot freed, ready to open.
        </p>

        <p class="text-2xs text-muted">
          Stopped tabs stay open with their lines so you can restart them later.
        </p>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full flex-wrap items-center justify-between gap-2" @keydown.tab="onDialogTabKeydown">
        <UButton color="warning" variant="soft" icon="i-lucide-crown" :disabled="busy" @click="unlockPro">
          Unlock Pro for unlimited
        </UButton>
        <div class="flex flex-wrap items-center gap-2">
          <UButton color="neutral" variant="ghost" :disabled="busy" @click="dialog.close()">Cancel</UButton>
          <UButton
            v-if="otherSiteLiveTabs.length > 0 && dialog.pendingTarget.value"
            color="neutral"
            variant="outline"
            :loading="busy"
            @click="stopOtherSitesAndOpen"
          >
            Stop all on other sites &amp; open
          </UButton>
          <UButton
            v-if="dialog.pendingTarget.value"
            color="primary"
            :disabled="!hasFreeSlot || busy"
            :loading="busy"
            @click="openThisLog"
          >
            Open this log
          </UButton>
        </div>
      </div>
    </template>
  </UModal>
</template>
