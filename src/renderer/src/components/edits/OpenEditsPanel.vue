<script setup lang="ts">
import { computed } from 'vue'
import { useEditorDialog } from '../../composables/useEditorDialog'
import { useEditSessionsStore, type OpenEdit } from '../../stores/editSessions.store'
import { useSessionsStore } from '../../stores/sessions.store'
import FeatureTooltip from '../shell/FeatureTooltip.vue'
import { usePointerSpotlight } from '../../composables/usePointerSpotlight'
import { FERRY_INTERACTION_LIMITS } from '../../utils/motionTokens'

const editSessions = useEditSessionsStore()
const sessions = useSessionsStore()
const editorDialog = useEditorDialog()
const spotlight = usePointerSpotlight()

function openInEditor(edit: OpenEdit): void {
  editorDialog.openFile({
    editId: edit.editId,
    localTempPath: edit.localTempPath,
    remotePath: edit.remotePath,
    viaSudo: edit.viaSudo
  })
}

function basename(path: string): string {
  return path.split(/[\\/]/).pop() || path
}

function sessionLabel(sessionId: string): string {
  const tab = sessions.tabs.find((t) => t.sessionId === sessionId)
  return tab?.label ?? tab?.hostLabel ?? sessionId
}

const edits = computed(() => editSessions.edits)
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <TransitionGroup
      v-if="edits.length > 0"
      :name="edits.length <= FERRY_INTERACTION_LIMITS.maxFlipListItems ? 'ferry-list' : undefined"
      tag="div"
      class="flex flex-wrap items-center gap-1 px-2 py-1.5"
    >
      <div
        v-for="edit in edits"
        :key="edit.editId"
        v-bind="spotlight.handlers"
        class="ferry-spotlight flex items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-xs"
      >
        <FeatureTooltip
          tooltip-id="openEditsSync"
          :title="edit.sessionClosed ? 'Session closed' : edit.dirty ? 'Unsaved changes' : 'Synced'"
          :description="
            edit.sessionClosed
              ? 'The SSH session is closed, so further changes will not upload automatically.'
              : edit.dirty
                ? 'Local changes are waiting to be saved and uploaded to the server.'
                : 'Synced with the server. Ferry watches this file and uploads automatically on save.'
          "
        >
          <span
            class="size-1.5 shrink-0 rounded-full"
            :class="edit.sessionClosed ? 'bg-error' : edit.dirty ? 'bg-warning' : 'bg-success'"
          />
        </FeatureTooltip>
        <button
          type="button"
          class="ferry-pressable flex min-w-0 items-center gap-1.5 rounded-xs text-left hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"
          @click="openInEditor(edit)"
        >
          <span class="truncate font-medium">{{ basename(edit.remotePath) }}</span>
          <span class="truncate text-muted">{{ sessionLabel(edit.sessionId) }}</span>
        </button>
        <UTooltip text="Close edit">
          <UButton
            aria-label="Close edit"
            icon="i-lucide-x"
            color="neutral"
            variant="ghost"
            size="xs"
            class="ferry-pressable"
            @click="editSessions.close(edit.editId)"
          />
        </UTooltip>
      </div>
    </TransitionGroup>
    <div v-else class="flex h-full flex-col items-center justify-center gap-1.5 px-3 py-6 text-center select-none">
      <div class="rounded-full bg-muted/50 p-2.5 ring-1 ring-default/15">
        <UIcon name="i-lucide-file-pen-line" class="size-8 text-muted" />
      </div>
      <p class="text-xs font-medium text-default">No open edits</p>
      <p class="max-w-sm text-2xs text-muted">Files opened for editing appear here. The dot shows sync status.</p>
    </div>
  </div>
</template>
