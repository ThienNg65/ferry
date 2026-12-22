<script setup lang="ts">
import { computed, ref } from 'vue'
import type { TransferKind, TransferState } from '@shared/contract'
import { formatBytes, formatSpeed, formatTimeLeft } from '../../utils/format'
import ErrorDetail from '../shell/ErrorDetail.vue'

const props = defineProps<{
  kind: TransferKind
  state: TransferState
  localPath: string
  remotePath: string
  bytesTransferred: number
  totalBytes: number
  bytesPerSec?: number
  etaMs: number
  error?: string
  reconnectRequired?: boolean
  restartRequired?: boolean
}>()

const emit = defineEmits<{ cancel: []; retry: []; pause: []; troubleshoot: [] }>()

const percent = computed(() =>
  props.totalBytes > 0 ? Math.min(100, Math.round((props.bytesTransferred / props.totalBytes) * 100)) : 0
)

const targetPath = computed(() => (props.kind === 'upload' ? props.remotePath : props.localPath))

const fileName = computed(() => {
  const p = targetPath.value.replace(/[/\\]+$/, '')
  const idx = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))
  return idx >= 0 ? p.slice(idx + 1) : p
})

const dirPath = computed(() => {
  const p = targetPath.value.replace(/[/\\]+$/, '')
  const idx = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))
  return idx > 0 ? p.slice(0, idx) : idx === 0 ? '/' : ''
})

const statusColor = computed(() => {
  switch (props.state) {
    case 'done':
      return 'success' as const
    case 'error':
      return 'error' as const
    case 'cancelled':
      return 'neutral' as const
    default:
      return 'primary' as const
  }
})

const cancellable = computed(
  () => props.state === 'queued' || props.state === 'started' || props.state === 'progress' || props.state === 'paused'
)
const pausable = computed(() => props.state === 'queued' || props.state === 'started' || props.state === 'progress')
const retryable = computed(() => props.state === 'error' || props.state === 'paused' || props.state === 'cancelled')
const retryLabel = computed(() => {
  if (props.restartRequired) return 'Restart transfer'
  return props.state === 'paused' ? 'Resume transfer' : 'Retry transfer'
})

const expanded = ref(false)

function toggle(): void {
  if (props.error) expanded.value = !expanded.value
}

const interrupted = computed(() => props.state === 'paused' && Boolean(props.error))

const progressRightLabel = computed(() => {
  if (interrupted.value) return ''
  if (props.state !== 'progress') {
    return props.state
  }
  const parts: string[] = []
  if (props.bytesPerSec && props.bytesPerSec > 0) {
    parts.push(formatSpeed(props.bytesPerSec))
  }
  const eta = formatTimeLeft(props.etaMs)
  if (eta) {
    parts.push(eta)
  }
  return parts.length > 0 ? parts.join(' · ') : 'progress'
})
</script>

<template>
  <div class="@container border-b border-muted text-xs" :class="error ? 'cursor-pointer' : ''" @click="toggle">
    <div class="relative flex h-9 items-center gap-2 px-3 @max-xl:h-auto @max-xl:flex-wrap @max-xl:justify-end @max-xl:py-1">
      <span
        class="flex min-w-0 flex-1 items-center gap-1.5 @max-xl:basis-full"
        :title="kind === 'upload' ? `${localPath} → ${remotePath}` : `${remotePath} → ${localPath}`"
      >
        <UIcon
          :name="kind === 'upload' ? 'i-lucide-upload' : 'i-lucide-download'"
          class="size-3.5 shrink-0 text-muted"
        />
        <span class="min-w-0 shrink truncate font-medium text-highlighted">{{ fileName }}</span>
        <span v-if="dirPath" class="min-w-0 shrink-[9999] truncate text-muted">in {{ dirPath }}</span>
      </span>
      <button
        v-if="error && !interrupted"
        type="button"
        class="min-w-0 max-w-[45%] shrink truncate text-meta text-error @max-xl:max-w-none @max-xl:flex-1 @max-xl:text-right"
        :aria-expanded="expanded"
        @click.stop="toggle"
      >
        {{ error }}
      </button>
      <component
        :is="interrupted ? 'button' : 'span'"
        v-else
        :type="interrupted ? 'button' : undefined"
        class="shrink-0 whitespace-nowrap text-meta tabular-nums text-toned"
        :title="error"
        :aria-expanded="interrupted ? expanded : undefined"
        @click.stop="toggle"
      >{{ interrupted ? 'Interrupted · ' : '' }}{{ formatBytes(bytesTransferred) }} / {{ formatBytes(totalBytes) }} ({{ percent }}%)</component>
      <span v-if="reconnectRequired" class="shrink-0 text-meta text-toned">Reconnect to continue</span>
      <span v-else-if="progressRightLabel" class="shrink-0 font-mono text-meta tabular-nums text-toned">{{ progressRightLabel }}</span>
      <div class="flex shrink-0 items-center gap-1" @click.stop>
        <UTooltip v-if="pausable" text="Pause transfer">
          <UButton icon="i-lucide-pause" color="neutral" variant="ghost" size="xs" aria-label="Pause transfer" @click="emit('pause')" />
        </UTooltip>
        <UTooltip v-if="cancellable" text="Cancel transfer">
          <UButton icon="i-lucide-x" color="neutral" variant="ghost" size="xs" aria-label="Cancel transfer" @click="emit('cancel')" />
        </UTooltip>
        <UTooltip v-if="state === 'error'" text="Troubleshoot with Ferry Companion">
          <UButton
            icon="i-lucide-sparkles"
            color="neutral"
            variant="ghost"
            size="xs"
            :ui="{ leadingIcon: 'text-primary' }"
            aria-label="Troubleshoot transfer"
            data-troubleshoot-transfer
            @click="emit('troubleshoot')"
          />
        </UTooltip>
        <UTooltip v-if="retryable" :text="reconnectRequired ? 'Reconnect to the original server' : retryLabel">
          <UButton
            :icon="state === 'paused' && !restartRequired ? 'i-lucide-play' : 'i-lucide-rotate-cw'"
            :label="restartRequired ? retryLabel : undefined"
            :aria-label="retryLabel"
            :disabled="reconnectRequired"
            color="neutral" variant="ghost" size="xs"
            @click="emit('retry')"
          />
        </UTooltip>
      </div>
      <UProgress :model-value="percent" :color="statusColor" size="2xs" class="pointer-events-none absolute inset-x-3 bottom-0 w-auto" />
    </div>
    <ErrorDetail v-if="expanded && error" :text="error" class="px-3 py-1" @click.stop />
  </div>
</template>
