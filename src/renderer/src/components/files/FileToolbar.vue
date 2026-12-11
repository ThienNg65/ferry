<script setup lang="ts">
import ProBadge from '../shell/ProBadge.vue'
import { computed, nextTick, ref } from 'vue'
import Popover from '@nuxt/ui/components/Popover.vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import type { Bookmark } from '@shared/contract'
import type { FileVisibilityFilter } from '../../utils/fileVisibilityFilter'
import { useUiStore } from '../../stores/ui.store'
import FileVisibilityPopover from './FileVisibilityPopover.vue'
import FeatureTooltip from '../shell/FeatureTooltip.vue'

const props = defineProps<{
  side: 'local' | 'remote'
  loading?: boolean
  selectedCount?: number
  transferIcon?: string
  filterText?: string
  visibilityFilter?: FileVisibilityFilter
  bookmarks?: Bookmark[]
  /** False hides the bookmark button entirely — e.g. a quick-connect tab with no saved site to attach a remote bookmark to. */
  canBookmark?: boolean
  /** Shows the "Sync this folder" button — only meaningful on the remote pane while connected. */
  showSync?: boolean
  canGoBack?: boolean
  showHidden?: boolean
  canGoForward?: boolean
}>()

const emit = defineEmits<{
  back: []
  forward: []
  up: []
  refresh: []
  mkdir: []
  touch: []
  'toggle-hidden': []
  'toggle-permissions': []
  'transfer-selected': []
  'update:filterText': [value: string]
  'update:visibilityFilter': [value: FileVisibilityFilter]
  'clear-visibility-filter': []
  bookmark: []
  'jump-bookmark': [path: string]
  'remove-bookmark': [id: string]
  'sync-folder': []
  'compare-folder': []
  'hide-pane': []
}>()

const ui = useUiStore()
const moreOpen = ref(false)

function emitAfterMenuClose(eventName: 'sync-folder' | 'compare-folder'): void {
  moreOpen.value = false
  void nextTick(() => {
    if (eventName === 'sync-folder') emit('sync-folder')
    else emit('compare-folder')
  })
}

const moreItems = computed<DropdownMenuItem[]>(() => {
  const items: DropdownMenuItem[] = [
    { label: 'New file', icon: 'i-lucide-file-plus', onSelect: () => emit('touch') }
  ]
  if (props.showSync) {
    items.push({ label: 'Sync this folder…', icon: 'i-lucide-folder-sync', slot: 'pro' as const, onSelect: () => emitAfterMenuClose('sync-folder') })
    items.push({ label: 'Compare with local folder…', icon: 'i-lucide-columns-2', slot: 'pro' as const, onSelect: () => emitAfterMenuClose('compare-folder') })
  }
  items.push({
    label: props.showHidden ? 'Hide hidden files (Ctrl+H)' : 'Show hidden files (Ctrl+H)',
    icon: props.showHidden ? 'i-lucide-eye-off' : 'i-lucide-eye',
    onSelect: () => emit('toggle-hidden')
  })
  if (props.side === 'remote') {
    items.push({ label: 'Switch permissions display', icon: 'i-lucide-shield', onSelect: () => emit('toggle-permissions') })
  }
  return items
})

const filterExpanded = ref(false)
const showFilterInput = computed(() => filterExpanded.value || Boolean(props.filterText))
type InputRef = { inputRef?: HTMLInputElement } | HTMLInputElement | null
const filterInputRef = ref<InputRef>(null)

function focusFilter(): void {
  filterExpanded.value = true
  void nextTick(() => {
    const candidate = filterInputRef.value
    const el =
      candidate && 'inputRef' in candidate
        ? (candidate.inputRef ?? null)
        : (candidate as HTMLInputElement | null)
    if (el) {
      el.focus()
      el.select()
    }
  })
}

function clearAndCollapseFilter(): void {
  emit('update:filterText', '')
  filterExpanded.value = false
}

defineExpose({ focusFilter })

function onFilterInput(value: string | number): void {
  emit('update:filterText', String(value))
}
</script>

<template>
  <div
    role="toolbar"
    :aria-label="`${side === 'local' ? 'Local' : 'Remote'} file actions`"
    class="flex min-w-0 shrink-0 items-center"
    :class="ui.compactHeader ? 'basis-full flex-wrap justify-between gap-1' : 'flex-nowrap gap-0.5'"
  >
    <div role="group" aria-label="Navigation" class="flex shrink-0 items-center gap-0.5">
      <UTooltip text="Back (Alt+Left)">
        <UButton class="ferry-pressable" icon="i-lucide-arrow-left" color="neutral" variant="ghost" size="xs" aria-label="Back" :disabled="!canGoBack" @click="emit('back')" />
      </UTooltip>
      <UTooltip text="Forward (Alt+Right)">
        <UButton class="ferry-pressable" icon="i-lucide-arrow-right" color="neutral" variant="ghost" size="xs" aria-label="Forward" :disabled="!canGoForward" @click="emit('forward')" />
      </UTooltip>
      <UTooltip text="Go up one level (Backspace)">
        <UButton class="ferry-pressable" icon="i-lucide-arrow-up" color="neutral" variant="ghost" size="xs" aria-label="Go up one level" @click="emit('up')" />
      </UTooltip>
      <UTooltip text="Refresh (Ctrl+R)">
        <UButton
          class="ferry-pressable"
          icon="i-lucide-refresh-cw"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Refresh"
          :ui="{ leadingIcon: loading ? 'animate-spin' : '' }"
          @click="emit('refresh')"
        />
      </UTooltip>
    </div>
    <span
      role="separator"
      aria-orientation="vertical"
      class="mx-1 h-3.5 w-px shrink-0 border-l border-muted/70"
      :class="ui.compactHeader ? 'hidden' : 'inline-block'"
      aria-hidden="true"
    />
    <div role="group" aria-label="File actions" class="flex shrink-0 items-center gap-0.5">
      <UTooltip text="New folder">
        <UButton class="ferry-pressable" icon="i-lucide-folder-plus" color="neutral" variant="ghost" size="xs" aria-label="New folder" @click="emit('mkdir')" />
      </UTooltip>
      <UTooltip :text="showFilterInput ? 'Close search (Esc)' : 'Search (Ctrl+F)'">
        <UButton
          icon="i-lucide-search"
          :color="showFilterInput ? 'primary' : 'neutral'"
          :variant="showFilterInput ? 'soft' : 'ghost'"
          size="xs"
          aria-label="Search files"
          :aria-pressed="showFilterInput"
          class="ferry-pressable"
          @mousedown.prevent
          @click="showFilterInput ? clearAndCollapseFilter() : focusFilter()"
        />
      </UTooltip>
      <FileVisibilityPopover
        v-if="visibilityFilter"
        :model-value="visibilityFilter"
        @update:model-value="emit('update:visibilityFilter', $event)"
        @clear="emit('clear-visibility-filter')"
      />
      <UTooltip
        v-if="selectedCount && transferIcon"
        :text="side === 'local' ? `Upload ${selectedCount} selected` : `Download ${selectedCount} selected`"
      >
        <UButton :icon="transferIcon" color="primary" variant="soft" size="xs" class="ferry-pressable tabular-nums" @click="emit('transfer-selected')">
          {{ selectedCount }}
        </UButton>
      </UTooltip>
      <Popover v-if="canBookmark !== false">
        <FeatureTooltip tooltip-id="fileBookmarks">
          <UButton class="ferry-pressable" icon="i-lucide-bookmark" color="neutral" variant="ghost" size="xs" aria-label="Bookmarks" />
        </FeatureTooltip>
        <template #content>
          <div class="flex w-64 flex-col gap-1 p-2">
            <UButton
              icon="i-lucide-bookmark-plus"
              color="neutral"
              variant="ghost"
              size="xs"
              class="justify-start"
              @click="emit('bookmark')"
            >
              Bookmark this folder
            </UButton>
            <div v-if="bookmarks && bookmarks.length > 0" class="my-1 border-t border-muted"></div>
            <div
              v-for="b in bookmarks"
              :key="b.id"
              class="group flex items-center gap-1 rounded-md px-2 py-1 hover:bg-muted"
            >
              <UButton
                icon="i-lucide-folder"
                color="neutral"
                variant="ghost"
                size="xs"
                class="min-w-0 flex-1 justify-start truncate"
                :title="b.path"
                @click="emit('jump-bookmark', b.path)"
              >
                <span class="truncate">{{ b.label }}</span>
              </UButton>
              <UTooltip text="Remove bookmark">
                <UButton
                  icon="i-lucide-x"
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  aria-label="Remove bookmark"
                  class="opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
                  @click="emit('remove-bookmark', b.id)"
                />
              </UTooltip>
            </div>
          </div>
        </template>
      </Popover>
      <UDropdownMenu v-model:open="moreOpen" :items="moreItems">
        <template #pro-trailing><ProBadge /></template>
        <FeatureTooltip tooltip-id="fileMoreActions">
          <UButton class="ferry-pressable" icon="i-lucide-ellipsis" color="neutral" variant="ghost" size="xs" aria-label="More actions" />
        </FeatureTooltip>
      </UDropdownMenu>
      <UTooltip v-if="side === 'local'" text="Hide Local pane">
        <UButton class="ferry-pressable" icon="i-lucide-panel-left-close" color="neutral" variant="ghost" size="xs" aria-label="Hide Local pane" @click="emit('hide-pane')" />
      </UTooltip>
    </div>
    <div v-if="showFilterInput" :class="ui.compactHeader ? 'basis-full pt-0.5' : 'basis-auto'">
      <UInput
        ref="filterInputRef"
        :model-value="filterText ?? ''"
        icon="i-lucide-search"
        placeholder="Search…"
        size="xs"
        :class="ui.compactHeader ? 'w-full' : 'w-40'"
        :ui="{ trailing: 'pointer-events-auto' }"
        @update:model-value="onFilterInput"
        @keydown.esc.stop="clearAndCollapseFilter"
      >
        <template v-if="filterText" #trailing>
          <UTooltip text="Clear search">
            <UButton
              icon="i-lucide-x"
              color="neutral"
              variant="link"
              size="xs"
              aria-label="Clear search"
              :padded="false"
              @mousedown.prevent
              @click="clearAndCollapseFilter"
            />
          </UTooltip>
        </template>
      </UInput>
    </div>
  </div>
</template>
