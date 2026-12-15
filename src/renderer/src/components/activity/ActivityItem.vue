<script setup lang="ts">
import { computed, ref } from 'vue'
import type { OperationKind, OperationState } from '@shared/contract'
import { formatBytes, formatElapsed } from '../../utils/format'

const props = defineProps<{
  kind: OperationKind
  state: OperationState
  label: string
  startedAt: number
  cancellable: boolean
  progressCurrent?: number
  progressTotal?: number
  progressUnit?: 'bytes' | 'items'
  error?: string
  summary?: string
  /** Shared 1s tick from ActivityPanel — one interval drives the whole list, never per-row. */
  now: number
}>()

const emit = defineEmits<{ cancel: []; troubleshoot: [] }>()
const errorExpanded = ref(false)

const KIND_ICONS: Record<OperationKind, string> = {
  'extract-remote': 'i-lucide-package-open',
  'compress-remote': 'i-lucide-archive',
  'compress-local': 'i-lucide-archive',
  'copy-local': 'i-lucide-copy',
  'copy-remote': 'i-lucide-copy',
  'delete-remote': 'i-lucide-trash-2',
  'delete-remote-batch': 'i-lucide-trash-2',
  'chmod-remote': 'i-lucide-shield',
  'edit-download': 'i-lucide-file-pen',
  'edit-reupload': 'i-lucide-upload-cloud',
  sync: 'i-lucide-refresh-cw'
}

const running = computed(() => props.state === 'started' || props.state === 'progress')
const determinate = computed(() => props.progressTotal !== undefined && props.progressTotal > 0)

const percent = computed(() => {
  if (!determinate.value) {
    return 0
  }
  return Math.min(100, Math.round(((props.progressCurrent ?? 0) / (props.progressTotal ?? 1)) * 100))
})

const progressText = computed(() => {
  if (!determinate.value) {
    return ''
  }
  const current = props.progressCurrent ?? 0
  const total = props.progressTotal ?? 0
  if (props.progressUnit === 'items') {
    return `${current} / ${total} items`
  }
  return `${formatBytes(current)} / ${formatBytes(total)}`
})

const elapsed = computed(() => formatElapsed(props.now - props.startedAt))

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

// Full literal class strings (never built dynamically) so Tailwind's source
// scanner picks them up.
const statusIcon = computed(() => {
  switch (props.state) {
    case 'done':
      return { name: 'i-lucide-check', class: 'text-success' }
    case 'error':
      return { name: 'i-lucide-circle-alert', class: 'text-error' }
    case 'cancelled':
      return { name: 'i-lucide-ban', class: 'text-muted' }
    default:
      return null
  }
})
</script>

<template>
  <div class="flex flex-col gap-1 border-b border-muted px-3 py-2 text-xs">
    <div class="flex items-center justify-between gap-2">
      <span class="flex min-w-0 items-center gap-1.5">
        <UIcon :name="KIND_ICONS[kind]" class="size-3.5 shrink-0 text-muted" />
        <span class="truncate">{{ label }}</span>
      </span>
      <div class="flex shrink-0 items-center gap-1">
        <UTooltip v-if="cancellable && running" text="Cancel">
          <UButton aria-label="Cancel" icon="i-lucide-x" color="neutral" variant="ghost" size="xs" class="ferry-pressable" @click="emit('cancel')" />
        </UTooltip>
        <UTooltip v-if="state === 'error'" text="Troubleshoot with Ferry Companion">
          <UButton
            aria-label="Troubleshoot operation"
            icon="i-lucide-sparkles"
            color="neutral"
            variant="ghost"
            size="xs"
            class="ferry-pressable"
            :ui="{ leadingIcon: 'text-primary' }"
            data-troubleshoot-operation
            @click="emit('troubleshoot')"
          />
        </UTooltip>
        <UIcon v-if="statusIcon" :name="statusIcon.name" class="size-3.5 shrink-0" :class="statusIcon.class" />
      </div>
    </div>
    <!-- Determinate when the op reports totals; indeterminate (animated) otherwise. -->
    <UProgress v-if="determinate" :model-value="percent" :color="statusColor" size="xs" />
    <UProgress v-else-if="running" :model-value="null" color="primary" size="xs" />
    <div class="flex items-center justify-between text-meta text-toned">
      <button
        v-if="error && kind !== 'sync'"
        type="button"
        class="min-w-0 cursor-pointer truncate text-left text-error hover:underline focus-visible:outline-2 focus-visible:outline-primary"
        :aria-expanded="errorExpanded"
        @click="errorExpanded = !errorExpanded"
      >
        {{ error }}
      </button>
      <span v-else-if="error" class="max-h-32 overflow-auto whitespace-pre-wrap break-words text-error">{{ error }}</span>
      <span v-else-if="summary">{{ summary }}</span>
      <span v-else-if="progressText">{{ progressText }}</span>
      <span v-else>{{ state }}</span>
      <span v-if="running">{{ elapsed }}</span>
    </div>
    <div
      v-if="error && kind !== 'sync'"
      class="grid transition-[grid-template-rows,opacity] duration-[var(--ferry-motion-standard)] ease-[var(--ferry-motion-ease-emphasized)] motion-reduce:transition-none"
      :class="errorExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'"
    >
      <div class="overflow-hidden">
        <p class="mt-1 rounded bg-error/10 px-2 py-1 font-mono text-2xs break-all text-error">{{ error }}</p>
      </div>
    </div>
  </div>
</template>
