<script setup lang="ts">
import { computed } from 'vue'
import CopyIcon from '../shell/CopyIcon.vue'
import { useNotify } from '../../composables/useNotify'
import {
  extractJsonPayload,
  extractLogSource,
  getLogLevelStyles,
  parseTimestampPrefix,
  type LogLevel
} from '../../utils/logParser'

const props = defineProps<{
  lineNumber: number
  text: string
  level: LogLevel
  pinned: boolean
  hasPrev: boolean
  hasNext: boolean
}>()

const emit = defineEmits<{
  prev: []
  next: []
  togglePin: []
  explain: []
  close: []
}>()

const notify = useNotify()

const levelStyles = computed(() => getLogLevelStyles(props.level))
const tsParsed = computed(() => parseTimestampPrefix(props.text))
const jsonPayload = computed(() => extractJsonPayload(props.text))
const parts = computed(() => extractLogSource(props.text))
const LEVEL_LABELS: Record<LogLevel, string> = { error: 'Error', warn: 'Warning', info: 'Info', debug: 'Debug', default: 'Unclassified' }

const formattedJson = computed(() => {
  if (!jsonPayload.value) return ''
  try {
    return JSON.stringify(jsonPayload.value.data, null, 2)
  } catch {
    return jsonPayload.value.rawJson
  }
})

const MAX_FLAT_FIELDS = 40
const MAX_FLAT_DEPTH = 3

function flattenFields(
  value: unknown,
  prefix: string,
  depth: number,
  out: Array<{ key: string; value: string }>,
  state: { truncated: boolean }
): void {
  if (out.length >= MAX_FLAT_FIELDS) {
    state.truncated = true
    return
  }
  if (value === null || typeof value !== 'object') {
    out.push({ key: prefix, value: String(value) })
    return
  }
  if (depth >= MAX_FLAT_DEPTH) {
    state.truncated = true
    out.push({ key: prefix, value: JSON.stringify(value) })
    return
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      out.push({ key: prefix, value: '[]' })
      return
    }
    const limit = Math.min(value.length, 5)
    for (let i = 0; i < limit; i++) {
      if (out.length >= MAX_FLAT_FIELDS) {
        state.truncated = true
        break
      }
      flattenFields(value[i], `${prefix}[${i}]`, depth + 1, out, state)
    }
    if (value.length > limit) {
      state.truncated = true
      if (out.length < MAX_FLAT_FIELDS) {
        out.push({ key: `${prefix}[…]`, value: `${value.length - limit} more items` })
      }
    }
    return
  }
  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.length === 0) {
    out.push({ key: prefix, value: '{}' })
    return
  }
  for (const [k, v] of entries) {
    if (out.length >= MAX_FLAT_FIELDS) {
      state.truncated = true
      break
    }
    flattenFields(v, prefix ? `${prefix}.${k}` : k, depth + 1, out, state)
  }
}

const flattenedJson = computed<{ fields: Array<{ key: string; value: string }>; truncated: boolean }>(() => {
  const data = jsonPayload.value?.data
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { fields: [], truncated: false }
  }
  const fields: Array<{ key: string; value: string }> = []
  const state = { truncated: false }
  flattenFields(data, '', 0, fields, state)
  return { fields, truncated: state.truncated }
})

async function copyValue(value: string, label: string, copyKey: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value)
    notify.success(label, undefined, { log: false, copyKey })
  } catch (e) {
    notify.error('Copy failed', e instanceof Error ? e.message : String(e))
  }
}
</script>

<template>
  <aside
    aria-label="Log line inspector"
    class="absolute inset-y-0 right-0 z-30 flex w-80 max-w-[92%] flex-col overflow-hidden border-l border-muted bg-default shadow-xl lg:w-96"
  >
    <!-- Inspector Header -->
    <div class="flex h-8 shrink-0 items-center justify-between gap-1.5 border-b border-muted bg-muted/30 px-2.5 select-none">
      <div class="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
        <span class="truncate font-mono text-xs font-semibold text-default tabular-nums">Line #{{ lineNumber }}</span>
        <span
          v-if="levelStyles.badgeText"
          class="inline-block shrink-0 rounded px-1 py-0.2 text-2xs font-bold leading-none"
          :class="levelStyles.badgeClass"
        >
          {{ levelStyles.badgeText }}
        </span>
        <span
          v-if="jsonPayload"
          class="inline-block shrink-0 rounded bg-primary/10 px-1 py-0.2 font-mono text-2xs font-semibold text-primary ring-1 ring-primary/20"
        >
          JSON
        </span>
      </div>

      <div class="flex items-center gap-0.5 shrink-0">
        <UTooltip text="Previous line (↑)">
          <UButton
            aria-label="Previous line"
            icon="i-lucide-chevron-up"
            size="xs"
            color="neutral"
            variant="ghost"
            :disabled="!hasPrev"
            @click="emit('prev')"
          />
        </UTooltip>
        <UTooltip text="Next line (↓)">
          <UButton
            aria-label="Next line"
            icon="i-lucide-chevron-down"
            size="xs"
            color="neutral"
            variant="ghost"
            :disabled="!hasNext"
            @click="emit('next')"
          />
        </UTooltip>
        <UTooltip text="Close inspector (Esc)">
          <UButton
            aria-label="Close inspector"
            icon="i-lucide-x"
            size="xs"
            color="neutral"
            variant="ghost"
            @click="emit('close')"
          />
        </UTooltip>
      </div>
    </div>

    <!-- Inspector Body -->
    <div class="min-h-0 flex-1 overflow-y-auto p-3 space-y-3 text-xs">
      <!-- Fields: time, level, source -->
      <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-md border border-muted bg-muted/20 px-2.5 py-2 text-meta">
        <template v-if="tsParsed.timestamp">
          <dt class="text-muted">Time</dt>
          <dd class="min-w-0 truncate font-mono text-default select-text tabular-nums" :title="tsParsed.timestamp">{{ tsParsed.timestamp }}</dd>
        </template>
        <dt class="text-muted">Level</dt>
        <dd class="text-default">{{ LEVEL_LABELS[level] }}</dd>
        <template v-if="parts.source">
          <dt class="text-muted">Source</dt>
          <dd class="min-w-0 truncate font-mono text-default select-text">{{ parts.source }}</dd>
        </template>
        <dt class="text-muted">Length</dt>
        <dd class="font-mono tabular-nums text-muted">{{ text.length.toLocaleString() }} chars</dd>
      </dl>

      <!-- Message (JSON lines show their text before the payload instead) -->
      <div v-if="!jsonPayload && parts.message" class="space-y-1">
        <div class="text-2xs font-medium text-muted">Message</div>
        <div class="rounded-md border border-muted bg-muted/20 px-2.5 py-1.5 font-mono text-row text-default break-words select-text">
          {{ parts.message }}
        </div>
      </div>

      <!-- Extracted Prefix (if line has text before JSON) -->
      <div v-if="jsonPayload && jsonPayload.prefix" class="space-y-1">
        <div class="text-2xs font-medium text-muted">Message</div>
        <div class="rounded-md border border-muted bg-muted/20 px-2.5 py-1.5 font-mono text-row text-default break-words select-text">
          {{ jsonPayload.prefix }}
        </div>
      </div>

      <!-- Structured JSON Fields -->
      <div v-if="flattenedJson.fields.length > 0" class="space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <span class="text-2xs font-medium text-muted">
            Fields ({{ flattenedJson.fields.length }}{{ flattenedJson.truncated ? '+' : '' }})
          </span>
          <span v-if="flattenedJson.truncated" class="text-2xs text-warning">
            Truncated (max {{ MAX_FLAT_FIELDS }} fields / depth {{ MAX_FLAT_DEPTH }})
          </span>
        </div>
        <div class="divide-y divide-muted rounded-md border border-muted overflow-hidden">
          <div
            v-for="field in flattenedJson.fields"
            :key="field.key"
            class="group/field flex items-start gap-2 px-2.5 py-1.5 hover:bg-muted/30 transition-colors"
          >
            <span class="w-28 shrink-0 truncate font-mono text-2xs text-muted select-text" :title="field.key">
              {{ field.key }}
            </span>
            <span class="min-w-0 flex-1 font-mono text-2xs text-default break-all select-text">
              {{ field.value }}
            </span>
            <UTooltip text="Copy value">
              <button
                type="button"
                :aria-label="`Copy ${field.key}`"
                class="shrink-0 rounded p-0.5 text-muted opacity-60 transition-opacity hover:bg-muted hover:text-default group-hover/field:opacity-100 focus-visible:opacity-100 cursor-pointer"
                @click="copyValue(field.value, `Copied ${field.key}`, `field-${field.key}`)"
              >
                <CopyIcon :copy-key="`field-${field.key}`" />
              </button>
            </UTooltip>
          </div>
        </div>
      </div>

      <!-- Pretty-Printed JSON -->
      <div v-if="jsonPayload" class="space-y-1">
        <div class="flex items-center justify-between">
          <span class="text-2xs font-medium text-muted">JSON payload</span>
          <UButton
            label="Copy JSON"
            size="xs"
            color="neutral"
            variant="ghost"
            @click="copyValue(formattedJson, 'Formatted JSON copied', 'json')"
          >
            <template #leading>
              <CopyIcon copy-key="json" icon-class="size-4" />
            </template>
          </UButton>
        </div>
        <pre class="overflow-x-auto rounded-md border border-muted bg-muted/40 p-2.5 font-mono text-meta leading-relaxed text-default select-text">{{ formattedJson }}</pre>
      </div>

      <!-- Raw Line -->
      <div class="space-y-1">
        <div class="flex items-center justify-between">
          <span class="text-2xs font-medium text-muted">Raw line</span>
        </div>
        <div class="rounded-md border border-muted bg-muted/20 p-2.5 font-mono text-row leading-relaxed text-default whitespace-pre-wrap break-all select-text">
          {{ text }}
        </div>
      </div>
    </div>

    <!-- Actions -->
    <div class="flex shrink-0 items-center gap-1.5 border-t border-muted bg-muted/20 px-3 py-2">
      <UButton
        label="Copy"
        size="xs"
        color="neutral"
        variant="outline"
        aria-label="Copy raw line"
        @click="copyValue(text, 'Line copied', 'line')"
      >
        <template #leading>
          <CopyIcon copy-key="line" icon-class="size-4" />
        </template>
      </UButton>
      <UButton
        :label="pinned ? 'Unpin' : 'Pin'"
        icon="i-lucide-bookmark"
        size="xs"
        color="neutral"
        :variant="pinned ? 'soft' : 'outline'"
        :aria-label="pinned ? 'Unpin line' : 'Pin line'"
        :aria-pressed="pinned"
        @click="emit('togglePin')"
      />
      <UButton
        label="Ask Companion"
        icon="i-lucide-sparkles"
        size="xs"
        color="neutral"
        variant="ghost"
        class="ml-auto"
        :ui="{ leadingIcon: 'text-primary' }"
        aria-label="Explain this log with Companion"
        @click="emit('explain')"
      />
    </div>
  </aside>
</template>
