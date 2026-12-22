<script setup lang="ts">
import ErrorDetail from '../shell/ErrorDetail.vue'
import { computed, ref, watch } from 'vue'
import type { HistoryEntry } from '@shared/contract'
import { useHistoryStore } from '../../stores/history.store'
import { useConfirm } from '../../composables/useConfirm'
import { formatBytes, formatDateTime, formatElapsed } from '../../utils/format'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ 'update:open': [value: boolean] }>()

const history = useHistoryStore()
const search = ref('')
const statusFilter = ref<'all' | HistoryEntry['status']>('all')

const statusOptions: { label: string; value: 'all' | HistoryEntry['status'] }[] = [
  { label: 'All', value: 'all' },
  { label: 'Done', value: 'done' },
  { label: 'Error', value: 'error' },
  { label: 'Cancelled', value: 'cancelled' }
]

async function refresh(): Promise<void> {
  await history.list({
    search: search.value.trim() || undefined,
    status: statusFilter.value === 'all' ? undefined : statusFilter.value,
    limit: 500
  })
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      search.value = ''
      statusFilter.value = 'all'
      void refresh()
    }
  },
  { immediate: true }
)

watch([search, statusFilter], () => {
  if (props.open) {
    void refresh()
  }
})

function iconFor(entry: HistoryEntry): string {
  if (entry.kind === 'transfer') {
    return entry.direction === 'upload' ? 'i-lucide-upload' : 'i-lucide-download'
  }
  if (entry.operationKind === 'copy-local' || entry.operationKind === 'copy-remote') {
    return 'i-lucide-copy'
  }
  if (entry.operationKind === 'delete-remote' || entry.operationKind === 'delete-remote-batch') {
    return 'i-lucide-trash-2'
  }
  if (entry.operationKind === 'extract-remote') {
    return 'i-lucide-package-open'
  }
  if (entry.operationKind === 'sync') {
    return 'i-lucide-refresh-cw'
  }
  return 'i-lucide-archive'
}

const statusColor: Record<HistoryEntry['status'], 'success' | 'error' | 'neutral'> = {
  done: 'success',
  error: 'error',
  cancelled: 'neutral'
}

const entries = computed(() => history.entries)

const confirm = useConfirm()

async function openClearConfirm(): Promise<void> {
  await confirm({
    title: 'Clear history',
    body: 'Clear all history? This cannot be undone.',
    confirmLabel: 'Clear',
    confirmColor: 'error',
    destructive: true,
    action: () => history.clear()
  })
}

function close(): void {
  emit('update:open', false)
}
const expandedId = ref<string | null>(null)
</script>

<template>
  <UModal
    :open="open"
    title="History"
    description="Completed transfers and operations."
    :ui="{ content: 'max-w-2xl' }"
    @update:open="(v: boolean) => { if (!v) close() }"
  >
    <template #body>
      <div class="flex flex-col gap-3">
        <div class="flex items-center gap-2">
          <UInput v-model="search" icon="i-lucide-search" placeholder="Filter…" class="flex-1" />
          <URadioGroup v-model="statusFilter" :items="statusOptions" orientation="horizontal" />
          <UButton color="error" variant="ghost" size="xs" icon="i-lucide-trash-2" @click="openClearConfirm">
            Clear
          </UButton>
        </div>
        <div class="max-h-96 overflow-y-auto rounded-md border border-muted">
          <div v-if="history.loading" class="p-4 text-center text-sm text-muted">Loading…</div>
          <div v-else-if="entries.length === 0" class="p-4 text-center text-sm text-muted">No history yet.</div>
          <div v-else class="flex flex-col divide-y divide-muted">
            <div v-for="entry in entries" :key="entry.id" class="flex items-center gap-2 px-3 py-2 text-sm">
              <UIcon :name="iconFor(entry)" class="size-4 shrink-0 text-muted" />
              <div class="min-w-0 flex-1">
                <div class="truncate">{{ entry.label }}</div>
                <div class="truncate text-meta text-toned tabular-nums">
                  <span v-if="entry.siteName">{{ entry.siteName }} · </span>
                  {{ formatDateTime(entry.finishedAt) }}
                  <span v-if="entry.bytes"> · {{ formatBytes(entry.bytes) }}</span>
                  <span> · {{ formatElapsed(entry.finishedAt - entry.startedAt) }}</span>
                </div>
                <template v-if="entry.error">
                  <button
                    type="button"
                    class="block max-w-full truncate text-left text-meta text-error"
                    :aria-expanded="expandedId === entry.id"
                    @click="expandedId = expandedId === entry.id ? null : entry.id"
                  >
                    {{ entry.error }}
                  </button>
                  <ErrorDetail v-if="expandedId === entry.id" :text="entry.error" />
                </template>
              </div>
              <UBadge :color="statusColor[entry.status]" variant="subtle" size="sm">{{ entry.status }}</UBadge>
            </div>
          </div>
        </div>
      </div>
    </template>
  </UModal>
</template>
