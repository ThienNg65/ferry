<script setup lang="ts">
import { computed } from 'vue'
import { EDITOR_LANGUAGES, getEditorLanguage } from '../../../utils/editorLanguages'
import { formatBytes } from '../../../utils/format'
import FeatureTooltip from '../../shell/FeatureTooltip.vue'

export type EditorSyncStatus =
  | 'local'
  | 'virtual'
  | 'synced'
  | 'unsaved'
  | 'reuploading'
  | 'conflict'
  | 'session-closed'

const props = defineProps<{
  line: number
  col: number
  selectionLength: number
  languageId: string
  indentMode: 'spaces' | 'tabs'
  tabSize: number
  lineEnding: 'LF' | 'CRLF' | 'Mixed'
  hasBom?: boolean
  fileSize: number | null
  errorCount: number
  warningCount: number
  syncStatus: EditorSyncStatus
  viaSudo: boolean
}>()

const emit = defineEmits<{
  goToLine: []
  nextDiagnostic: []
  toggleIndentMode: []
  toggleLineEnding: []
  toggleBom: []
  selectLanguage: [languageId: string]
}>()

const languageLabel = computed(() => getEditorLanguage(props.languageId).label)

const languageMenuItems = computed(() => [
  EDITOR_LANGUAGES.map((lang) => ({
    label: lang.label,
    icon: lang.id === props.languageId ? 'i-lucide-check' : undefined,
    onSelect: () => emit('selectLanguage', lang.id)
  }))
])

const statusPill = computed(() => {
  switch (props.syncStatus) {
    case 'conflict':
      return { label: 'Conflict', dot: 'bg-error', text: 'text-error' }
    case 'session-closed':
      return { label: 'Session closed', dot: 'bg-error', text: 'text-error' }
    case 'reuploading':
      return { label: 'Syncing…', dot: 'bg-primary', text: 'text-primary' }
    case 'unsaved':
      return { label: 'Unsaved', dot: 'bg-warning', text: 'text-warning' }
    case 'synced':
      return { label: 'Synced', dot: 'bg-success', text: 'text-muted' }
    case 'virtual':
      return { label: 'Live Config', dot: 'bg-primary', text: 'text-primary' }
    default:
      return { label: 'Local', dot: 'bg-muted', text: 'text-muted' }
  }
})
</script>

<template>
  <div
    class="flex h-[26px] shrink-0 select-none items-center justify-between gap-2 border-t border-muted bg-muted/35 px-3 text-2xs text-muted tabular-nums"
  >
    <div class="flex min-w-0 items-center gap-3">
      <span class="flex items-center gap-1.5 font-medium" :class="statusPill.text">
        <span class="size-1.5 shrink-0 rounded-full" :class="statusPill.dot" />
        {{ statusPill.label }}
        <span v-if="viaSudo" class="text-warning">(sudo)</span>
      </span>

      <FeatureTooltip tooltip-id="editorDiagnostics">
        <button
          type="button"
          class="flex items-center gap-1.5 rounded-xs px-1 hover:bg-muted hover:text-default focus-visible:outline-2 focus-visible:outline-primary"
          :class="errorCount > 0 ? 'text-error' : warningCount > 0 ? 'text-warning' : 'text-muted'"
          aria-label="Jump to next diagnostic"
          @click="emit('nextDiagnostic')"
        >
          <UIcon
            :name="errorCount > 0 ? 'i-lucide-circle-x' : warningCount > 0 ? 'i-lucide-triangle-alert' : 'i-lucide-circle-check'"
            class="size-3"
          />
          <span>{{ errorCount }}E · {{ warningCount }}W</span>
        </button>
      </FeatureTooltip>
    </div>

    <div class="flex shrink-0 items-center gap-2.5">
      <FeatureTooltip tooltip-id="editorGoToLine">
        <button
          type="button"
          class="rounded-xs px-1 font-mono hover:bg-muted hover:text-default focus-visible:outline-2 focus-visible:outline-primary"
          aria-label="Go to Line (Ctrl+G)"
          @click="emit('goToLine')"
        >
          Ln {{ line }}, Col {{ col }}
          <span v-if="selectionLength > 0" class="text-primary">({{ selectionLength }} sel)</span>
        </button>
      </FeatureTooltip>

      <FeatureTooltip tooltip-id="editorIndentMode">
        <button
          type="button"
          class="rounded-xs px-1 hover:bg-muted hover:text-default focus-visible:outline-2 focus-visible:outline-primary"
          aria-label="Toggle Spaces or Tabs"
          @click="emit('toggleIndentMode')"
        >
          {{ indentMode === 'spaces' ? `Spaces: ${tabSize}` : `Tabs: ${tabSize}` }}
        </button>
      </FeatureTooltip>

      <FeatureTooltip tooltip-id="editorLineEnding">
        <button
          type="button"
          class="rounded-xs px-1 font-mono hover:bg-muted hover:text-default focus-visible:outline-2 focus-visible:outline-primary"
          aria-label="Convert line endings (LF or CRLF)"
          @click="emit('toggleLineEnding')"
        >
          {{ lineEnding }}
        </button>
      </FeatureTooltip>

      <button
        type="button"
        class="hidden rounded-xs px-1 font-mono hover:bg-muted hover:text-default focus-visible:outline-2 focus-visible:outline-primary sm:inline"
        aria-label="Toggle UTF-8 BOM"
        @click="emit('toggleBom')"
      >
        {{ hasBom ? 'UTF-8 BOM' : 'UTF-8' }}
      </button>

      <UDropdownMenu :items="languageMenuItems">
        <button
          type="button"
          class="rounded-xs px-1 font-medium text-default hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
          aria-label="Select language mode"
        >
          {{ languageLabel }}
        </button>
      </UDropdownMenu>

      <span v-if="fileSize !== null" class="hidden md:inline font-mono">
        {{ formatBytes(fileSize) }}
      </span>
    </div>
  </div>
</template>
