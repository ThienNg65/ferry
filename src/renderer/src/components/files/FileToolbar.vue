<script setup lang="ts">
import ProBadge from '../shell/ProBadge.vue'
import { computed, nextTick, ref } from 'vue'
import Popover from '@nuxt/ui/components/Popover.vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import type { Bookmark } from '@shared/contract'
import type { FileVisibilityFilter } from '../../utils/fileVisibilityFilter'
import { NARROW_TOOLBAR_PX, useUiStore } from '../../stores/ui.store'
import FileVisibilityPopover from './FileVisibilityPopover.vue'
import FeatureTooltip from '../shell/FeatureTooltip.vue'

const props = defineProps<{
  side: 'local' | 'remote'
  selectedCount?: number
  transferIcon?: string
  searchOpen?: boolean
  visibilityFilter?: FileVisibilityFilter
  bookmarks?: Bookmark[]
  /** False hides the bookmark button entirely — e.g. a quick-connect tab with no saved site to attach a remote bookmark to. */
  canBookmark?: boolean
  /** Shows the "Sync this folder" button — only meaningful on the remote pane while connected. */
  showSync?: boolean
  showHidden?: boolean
  showSyncBrowsing?: boolean
  syncBrowsingEnabled?: boolean
  syncBrowsingDisabled?: boolean
}>()

const emit = defineEmits<{
  mkdir: []
  touch: []
  'toggle-hidden': []
  'toggle-permissions': []
  'transfer-selected': []
  'open-search': []
  'toggle-search': []
  'update:visibilityFilter': [value: FileVisibilityFilter]
  'clear-visibility-filter': []
  bookmark: []
  'jump-bookmark': [path: string]
  'remove-bookmark': [id: string]
  'sync-folder': []
  'compare-folder': []
  'toggle-sync-browsing': []
}>()

const ui = useUiStore()
const moreOpen = ref(false)
const bookmarksOpen = ref(false)
const isNarrowToolbar = computed(() => ui.paneWidth[props.side] < NARROW_TOOLBAR_PX)

function emitAfterMenuClose(eventName: 'sync-folder' | 'compare-folder'): void {
  moreOpen.value = false
  void nextTick(() => {
    if (eventName === 'sync-folder') emit('sync-folder')
    else emit('compare-folder')
  })
}

function onSelectBookmark(path: string): void {
  bookmarksOpen.value = false
  emit('jump-bookmark', path)
}

const moreItems = computed<DropdownMenuItem[]>(() => {
  const items: DropdownMenuItem[] = []
  if (isNarrowToolbar.value) {
    items.push({ label: 'New folder', icon: 'i-lucide-folder-plus', onSelect: () => emit('mkdir') })
    if (props.canBookmark !== false) {
      items.push({
        label: 'Bookmarks',
        icon: 'i-lucide-bookmark',
        children: [
          { label: 'Bookmark this folder', icon: 'i-lucide-bookmark-plus', onSelect: () => emit('bookmark') },
          ...(props.bookmarks ?? []).map((b) => ({
            label: b.label,
            icon: 'i-lucide-folder',
            onSelect: () => emit('jump-bookmark', b.path)
          }))
        ]
      })
    }
  }
  items.push({ label: 'New file', icon: 'i-lucide-file-plus', onSelect: () => emit('touch') })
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

defineExpose({ focusFilter: () => emit('open-search') })
</script>

<template>
  <div
    role="group"
    aria-label="File actions"
    class="flex min-w-0 shrink-0 flex-nowrap items-center gap-0.5"
  >
    <UTooltip
      v-if="selectedCount && transferIcon"
      :text="side === 'local' ? `Upload ${selectedCount} selected` : `Download ${selectedCount} selected`"
    >
      <UButton
        :icon="transferIcon"
        color="primary"
        :variant="ui.activePane === side ? 'solid' : 'soft'"
        size="xs"
        class="ferry-pressable rounded-[var(--ferry-radius-micro)] tabular-nums"
        :aria-label="side === 'local' ? `Upload ${selectedCount} selected` : `Download ${selectedCount} selected`"
        @click="emit('transfer-selected')"
      >
        <span class="hidden @[460px]:inline">{{ side === 'local' ? 'Upload' : 'Download' }}</span>
        {{ selectedCount }}
      </UButton>
    </UTooltip>
    <UTooltip :text="searchOpen ? 'Close search (Esc)' : 'Search (Ctrl+F)'">
      <UButton
        icon="i-lucide-search"
        :color="searchOpen ? 'primary' : 'neutral'"
        :variant="searchOpen ? 'soft' : 'ghost'"
        size="xs"
        aria-label="Search files"
        :aria-pressed="Boolean(searchOpen)"
        class="ferry-pressable"
        @mousedown.prevent
        @click="emit('toggle-search')"
      />
    </UTooltip>
    <FileVisibilityPopover
      v-if="visibilityFilter"
      :model-value="visibilityFilter"
      @update:model-value="emit('update:visibilityFilter', $event)"
      @clear="emit('clear-visibility-filter')"
    />
    <span
      v-if="!isNarrowToolbar"
      role="separator"
      aria-orientation="vertical"
      class="mx-1 h-3.5 w-px shrink-0 border-l border-muted/70"
      aria-hidden="true"
    />
    <UTooltip v-if="!isNarrowToolbar" text="New folder">
      <UButton class="ferry-pressable" icon="i-lucide-folder-plus" color="neutral" variant="ghost" size="xs" aria-label="New folder" @click="emit('mkdir')" />
    </UTooltip>
    <Popover v-if="!isNarrowToolbar && canBookmark !== false" v-model:open="bookmarksOpen">
      <FeatureTooltip tooltip-id="fileBookmarks">
        <UButton
          class="ferry-pressable"
          icon="i-lucide-bookmark"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Bookmarks"
          aria-haspopup="dialog"
          :aria-expanded="bookmarksOpen"
        />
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
          <div class="my-1 border-t border-muted"></div>
          <p v-if="!bookmarks || bookmarks.length === 0" class="px-2 py-1.5 text-2xs text-muted">
            No bookmarks saved for this pane yet.
          </p>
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
              @click="onSelectBookmark(b.path)"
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
                class="opacity-100 [@media(hover:hover)]:opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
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
        <UButton
          class="ferry-pressable"
          icon="i-lucide-ellipsis"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="More actions"
          aria-haspopup="menu"
          :aria-expanded="moreOpen"
        />
      </FeatureTooltip>
    </UDropdownMenu>
    <template v-if="showSyncBrowsing">
      <span
        role="separator"
        aria-orientation="vertical"
        class="mx-1 h-3.5 w-px shrink-0 border-l border-muted/70"
        aria-hidden="true"
      />
      <FeatureTooltip tooltip-id="syncBrowsing">
        <UButton
          data-sync-browsing-toggle
          class="ferry-pressable"
          icon="i-lucide-link-2"
          :color="syncBrowsingEnabled ? 'primary' : 'neutral'"
          :variant="syncBrowsingEnabled ? 'soft' : 'ghost'"
          size="xs"
          :disabled="syncBrowsingDisabled"
          :aria-label="syncBrowsingEnabled ? 'Disable synchronized browsing' : 'Enable synchronized browsing'"
          :aria-pressed="Boolean(syncBrowsingEnabled)"
          @click="emit('toggle-sync-browsing')"
        />
      </FeatureTooltip>
    </template>
  </div>
</template>
