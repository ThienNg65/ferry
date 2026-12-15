<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { useScrollFade } from '../../../composables/useScrollFade'
import { useTravelingIndicator } from '../../../composables/useTravelingIndicator'
import { colorForFile, iconForFile } from '../../../utils/fileTypes'

export interface EditorTabBarItem {
  key: string
  title: string
  kind: 'local' | 'remote' | 'virtual'
  viaSudo?: boolean
  dirty: boolean
  conflict: boolean
  sessionClosed: boolean
}

const props = defineProps<{
  tabs: EditorTabBarItem[]
  activeKey: string | null
}>()

const emit = defineEmits<{
  select: [key: string]
  close: [key: string]
  quickOpen: []
}>()

const tablistRef = ref<HTMLElement | null>(null)
useScrollFade(tablistRef, [() => props.tabs.length, () => props.activeKey])
const tabIndicator = useTravelingIndicator({
  containerRef: tablistRef,
  activeSelector: '[data-editor-tab][data-active="true"]',
  watchSource: [() => props.activeKey, () => props.tabs.length],
  axis: 'x',
  mode: 'bar',
  inset: 8
})

watch(
  () => props.activeKey,
  async () => {
    await nextTick()
    const activeEl = tablistRef.value?.querySelector<HTMLElement>('[aria-selected="true"]')
    activeEl?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
)

function tabIcon(item: EditorTabBarItem): string {
  if (item.kind === 'virtual') return 'i-lucide-sliders-horizontal'
  return iconForFile(item.title, false)
}

function tabIconColor(item: EditorTabBarItem): string {
  if (item.kind === 'virtual') return 'text-primary'
  return colorForFile(item.title, false)
}
</script>

<template>
  <div class="flex h-8 shrink-0 items-center justify-between gap-1 border-b border-muted bg-muted/40 px-2">
    <div
      ref="tablistRef"
      role="tablist"
      aria-label="Open editor files"
      class="ferry-scroll-fade-x scrollbar-none relative flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
      @keydown="tabIndicator.onKeydown($event)"
    >
      <div
        v-for="tab in tabs"
        :key="tab.key"
        data-editor-tab
        :data-active="tab.key === activeKey ? 'true' : 'false'"
        class="group flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors"
        :class="
          tab.key === activeKey
            ? 'min-w-max border-accented bg-default font-medium text-highlighted'
            : 'min-w-[100px] max-w-[190px] border-transparent text-muted hover:bg-muted/70 hover:text-default'
        "
      >
        <button
          type="button"
          role="tab"
          :aria-selected="tab.key === activeKey"
          class="flex min-w-0 flex-1 items-center gap-1.5 text-left focus-visible:outline-2 focus-visible:outline-primary rounded-xs"
          @click="emit('select', tab.key)"
          @auxclick.middle.prevent="emit('close', tab.key)"
        >
          <UIcon :name="tabIcon(tab)" class="size-3.5 shrink-0" :class="tabIconColor(tab)" />
          <span class="truncate">{{ tab.title }}</span>
          <UBadge v-if="tab.viaSudo" color="warning" variant="subtle" size="xs" class="shrink-0">sudo</UBadge>
          <span
            v-if="tab.conflict"
            title="Modified on server"
            class="size-1.5 shrink-0 rounded-full bg-error"
          />
          <span
            v-else-if="tab.dirty"
            title="Unsaved changes"
            class="size-1.5 shrink-0 rounded-full bg-warning"
          />
          <span
            v-else-if="tab.sessionClosed"
            title="SSH session closed"
            class="size-1.5 shrink-0 rounded-full bg-muted"
          />
        </button>
        <UTooltip :text="`Close ${tab.title}`">
          <button
            type="button"
            :aria-label="`Close ${tab.title}`"
            class="flex size-4 shrink-0 items-center justify-center rounded-xs text-muted opacity-70 hover:bg-muted hover:text-default hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-primary"
            @click.stop="emit('close', tab.key)"
          >
            <UIcon name="i-lucide-x" class="size-3" />
          </button>
        </UTooltip>
      </div>
      <span
        aria-hidden="true"
        data-editor-tab-indicator
        class="pointer-events-none absolute bottom-0 left-0 z-10 h-0.5 rounded-full bg-primary"
        :style="tabIndicator.indicatorStyle.value"
      />
    </div>

    <UTooltip text="Quick Open (Ctrl+P)">
      <UButton
        icon="i-lucide-search"
        size="xs"
        color="neutral"
        variant="ghost"
        aria-label="Quick Open"
        @click="emit('quickOpen')"
      />
    </UTooltip>
  </div>
</template>
