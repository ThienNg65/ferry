<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { INVOKE_CHANNELS, type DirectorySizeResult, type FileEntry } from '@shared/contract'
import { invoke } from '../../api'
import { formatBytes, formatDateTime } from '../../utils/format'
import { toTechnical } from '../../utils/permissions'

const props = defineProps<{
  open: boolean
  entry: FileEntry | null
  side: 'local' | 'remote'
  sessionId: string | null
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
}>()

const calculating = ref(false)
const calcError = ref<string | null>(null)
const calcResult = ref<DirectorySizeResult | null>(null)
const activeRequestId = ref<string | null>(null)

const isRemoteDir = computed(() => props.side === 'remote' && Boolean(props.entry?.isDir))

const entryTypeLabel = computed(() => {
  const e = props.entry
  if (!e) return '—'
  if (e.isSymlink) {
    if (e.symlinkBroken) return 'Broken symbolic link'
    return e.isDir ? 'Symbolic link (folder)' : 'Symbolic link (file)'
  }
  return e.isDir ? 'Folder' : 'File'
})

function cancelCalculation(): void {
  if (!activeRequestId.value) return
  const reqId = activeRequestId.value
  activeRequestId.value = null
  calculating.value = false
  void invoke<void>(INVOKE_CHANNELS.fsRemoteCancelCalculateSize, reqId).catch(() => undefined)
}

async function calculateSize(): Promise<void> {
  if (!props.entry || !isRemoteDir.value || !props.sessionId || calculating.value) return
  const reqId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  activeRequestId.value = reqId
  calculating.value = true
  calcError.value = null
  try {
    const res = await invoke<DirectorySizeResult>(
      INVOKE_CHANNELS.fsRemoteCalculateSize,
      props.sessionId,
      props.entry.path,
      reqId
    )
    if (activeRequestId.value === reqId) {
      calcResult.value = res
    }
  } catch (e) {
    if (activeRequestId.value === reqId) {
      calcError.value = e instanceof Error ? e.message : String(e)
    }
  } finally {
    if (activeRequestId.value === reqId) {
      activeRequestId.value = null
      calculating.value = false
    }
  }
}

watch(
  () => [props.open, props.entry?.path] as const,
  ([isOpen]) => {
    cancelCalculation()
    calcError.value = null
    calcResult.value = null
    if (!isOpen) return
  }
)

onBeforeUnmount(() => cancelCalculation())
</script>

<template>
  <UModal
    :open="open"
    :title="entry ? `Properties — ${entry.name}` : 'Properties'"
    :ui="{ content: 'max-w-md' }"
    @update:open="emit('update:open', $event)"
  >
    <template #body>
      <div v-if="entry" class="flex flex-col gap-3 text-sm">
        <div class="grid grid-cols-[110px_1fr] gap-y-2 gap-x-3 items-baseline">
          <span class="text-muted">Name</span>
          <span class="font-medium text-highlighted break-all">{{ entry.name }}</span>

          <span class="text-muted">Type</span>
          <span class="text-highlighted">{{ entryTypeLabel }}</span>

          <span class="text-muted">Path</span>
          <span class="font-mono text-xs text-highlighted break-all">{{ entry.path }}</span>

          <template v-if="entry.isSymlink && entry.symlinkTarget">
            <span class="text-muted">Links to</span>
            <span class="font-mono text-xs text-highlighted break-all">{{ entry.symlinkTarget }}</span>
          </template>

          <span class="text-muted">Size</span>
          <div>
            <template v-if="!entry.isDir">
              <span class="text-highlighted">{{ formatBytes(entry.size) }}</span>
              <span class="ml-1.5 text-xs text-muted">({{ entry.size.toLocaleString() }} bytes)</span>
            </template>
            <template v-else-if="isRemoteDir">
              <div v-if="calcResult" class="flex flex-col gap-1">
                <div>
                  <span class="font-medium text-highlighted">{{ formatBytes(calcResult.totalBytes) }}</span>
                  <span class="ml-1.5 text-xs text-muted">({{ calcResult.totalBytes.toLocaleString() }} bytes)</span>
                </div>
                <div class="text-xs text-muted">
                  {{ calcResult.fileCount.toLocaleString() }} files, {{ calcResult.dirCount.toLocaleString() }} subfolders
                </div>
              </div>
              <div v-else-if="calculating" class="flex items-center gap-2">
                <UIcon name="i-lucide-loader-2" class="size-4 animate-spin text-primary" />
                <span class="text-xs text-muted">Calculating…</span>
                <UButton size="xs" color="neutral" variant="soft" @click="cancelCalculation">
                  Cancel
                </UButton>
              </div>
              <div v-else class="flex items-center gap-2">
                <span class="text-xs text-muted">Not calculated</span>
                <UButton size="xs" variant="soft" icon="i-lucide-calculator" @click="calculateSize">
                  Calculate
                </UButton>
              </div>
              <p v-if="calcError" class="mt-1 text-xs text-error">{{ calcError }}</p>
            </template>
            <span v-else class="text-muted">—</span>
          </div>

          <template v-if="entry.permissions">
            <span class="text-muted">Permissions</span>
            <span class="font-mono text-xs text-highlighted">{{ toTechnical(entry.permissions) }} ({{ entry.permissions }})</span>
          </template>

          <span class="text-muted">Modified</span>
          <span class="text-highlighted">{{ entry.modifiedAt ? formatDateTime(entry.modifiedAt) : '—' }}</span>
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2 w-full">
        <UButton color="neutral" variant="ghost" @click="emit('update:open', false)">Close</UButton>
      </div>
    </template>
  </UModal>
</template>
