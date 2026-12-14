<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useSessionsStore } from '../../stores/sessions.store'
import {
  clampSitesSidebarWidth,
  DEFAULT_SITES_SIDEBAR_WIDTH,
  MAX_SITES_SIDEBAR_WIDTH,
  MIN_SITES_SIDEBAR_WIDTH,
  useUiStore
} from '../../stores/ui.store'
import { trapTabWithinElement } from '../../composables/useDialogFocusTrap'
import { useViewportBreakpoint } from '../../composables/useViewportBreakpoint'
import SitesListPanel from './SitesListPanel.vue'

const props = withDefaults(
  defineProps<{
    selectedSiteId?: string | null
    isConnected: boolean
    overlay?: boolean
  }>(),
  {
    selectedSiteId: null,
    overlay: false
  }
)

const emit = defineEmits<{
  'update:selectedSiteId': [id: string | null]
  close: []
}>()

const ui = useUiStore()
const sessions = useSessionsStore()
const { isTablet } = useViewportBreakpoint()
const listPanelRef = ref<InstanceType<typeof SitesListPanel> | null>(null)
const overlayAsideRef = ref<HTMLElement | null>(null)
let previouslyFocusedEl: HTMLElement | null = null
const dragging = ref(false)
const liveWidth = ref(ui.sitesSidebarWidth)

watch(
  () => ui.sitesSidebarWidth,
  (w) => {
    if (!dragging.value) liveWidth.value = w
  }
)

let dragStartX = 0
let dragStartWidth = 0
let latestPointerX = 0
let dragRaf: number | null = null

function onResizeMove(e: PointerEvent): void {
  if (!dragging.value) return
  latestPointerX = e.clientX
  if (dragRaf !== null) return
  dragRaf = requestAnimationFrame(() => {
    dragRaf = null
    if (!dragging.value) return
    liveWidth.value = clampSitesSidebarWidth(dragStartWidth + (latestPointerX - dragStartX))
  })
}

function detachResizeListeners(): void {
  delete document.documentElement.dataset.resizing
  window.removeEventListener('pointermove', onResizeMove)
  window.removeEventListener('pointerup', onResizeEnd)
  window.removeEventListener('pointercancel', onResizeEnd)
}

function restoreBodyDragStyles(): void {
  document.body.style.userSelect = ''
  document.body.style.cursor = ''
}

function onResizeEnd(): void {
  if (!dragging.value) return
  if (dragRaf !== null) {
    cancelAnimationFrame(dragRaf)
    dragRaf = null
  }
  dragging.value = false
  detachResizeListeners()
  restoreBodyDragStyles()
  liveWidth.value = clampSitesSidebarWidth(dragStartWidth + (latestPointerX - dragStartX))
  ui.setSitesSidebarWidth(liveWidth.value)
}

function onResizePointerDown(event: PointerEvent): void {
  if (props.overlay || event.button !== 0) return
  event.preventDefault()
  dragging.value = true
  document.documentElement.dataset.resizing = 'true'
  dragStartX = event.clientX
  latestPointerX = event.clientX
  dragStartWidth = liveWidth.value
  document.body.style.userSelect = 'none'
  document.body.style.cursor = 'col-resize'
  window.addEventListener('pointermove', onResizeMove)
  window.addEventListener('pointerup', onResizeEnd)
  window.addEventListener('pointercancel', onResizeEnd)
}

function onResizeKeydown(event: KeyboardEvent): void {
  if (event.key === 'ArrowRight') {
    event.preventDefault()
    ui.setSitesSidebarWidth(ui.sitesSidebarWidth + 16)
    liveWidth.value = ui.sitesSidebarWidth
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault()
    ui.setSitesSidebarWidth(ui.sitesSidebarWidth - 16)
    liveWidth.value = ui.sitesSidebarWidth
  }
}

function resetWidth(): void {
  ui.setSitesSidebarWidth(DEFAULT_SITES_SIDEBAR_WIDTH)
}

function handleTogglePin(): void {
  const nextPinned = !ui.sitesSidebarPinned
  ui.setSitesSidebarMode(nextPinned ? 'pinned' : 'auto', ui.layoutPreset === 'custom')
}

function restorePreviousFocus(): void {
  const target = previouslyFocusedEl
  previouslyFocusedEl = null
  if (target && target.isConnected) {
    void nextTick(() => target.focus())
  }
}

function handleCloseSidebar(): void {
  ui.setSitesSidebarOpen(false)
  emit('close')
  restorePreviousFocus()
}

function onOverlayTabKeydown(event: KeyboardEvent): void {
  if (!props.overlay) return
  trapTabWithinElement(event, overlayAsideRef.value)
}

function onOverlayKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.defaultPrevented || !props.overlay) return
  if (listPanelRef.value?.hasOpenModal()) return
  const openDialogs = Array.from(document.querySelectorAll('[role="dialog"]:not([data-state="closed"])'))
  if (openDialogs.some((el) => el !== overlayAsideRef.value && !overlayAsideRef.value?.contains(el))) return
  event.preventDefault()
  event.stopPropagation()
  handleCloseSidebar()
}

watch(
  () => props.overlay,
  (isOverlay) => {
    if (isOverlay) {
      previouslyFocusedEl = document.activeElement instanceof HTMLElement ? document.activeElement : null
      window.addEventListener('keydown', onOverlayKeydown)
      void nextTick(() => overlayAsideRef.value?.focus())
    } else {
      window.removeEventListener('keydown', onOverlayKeydown)
      restorePreviousFocus()
    }
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  if (dragRaf !== null) {
    cancelAnimationFrame(dragRaf)
    dragRaf = null
  }
  if (dragging.value) {
    dragging.value = false
    restoreBodyDragStyles()
  }
  detachResizeListeners()
  window.removeEventListener('keydown', onOverlayKeydown)
})

defineExpose({
  listPanelRef
})
</script>

<template>
  <div
    v-if="overlay"
    class="absolute inset-0 z-30 flex"
    :class="ui.showActivityRail ? 'left-[50px]' : 'left-0'"
  >
    <Transition name="fade" appear>
      <div
        data-sites-backdrop
        class="absolute inset-0 bg-black/35"
        aria-hidden="true"
        @click="handleCloseSidebar"
      />
    </Transition>
    <Transition name="slide-left" appear>
      <aside
        ref="overlayAsideRef"
        role="dialog"
        aria-modal="true"
        aria-label="Saved sites"
        tabindex="-1"
        class="ferry-overlay relative z-10 flex h-full w-72 max-w-[85vw] flex-col rounded-l-none border-l-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
        @keydown.esc.stop="handleCloseSidebar"
        @keydown.tab="onOverlayTabKeydown"
      >
        <SitesListPanel
          ref="listPanelRef"
          variant="sidebar"
          :selected-site-id="selectedSiteId"
          :single-click-connect="isConnected"
          :show-quick-connect-action="isConnected"
          :pinned="ui.sitesSidebarPinned"
          :show-pin-controls="isConnected"
          @update:selected-site-id="(id) => emit('update:selectedSiteId', id)"
          @quick-connect="sessions.openNewTab()"
          @toggle-pin="handleTogglePin"
          @close-sidebar="handleCloseSidebar"
        />
      </aside>
    </Transition>
  </div>

  <aside
    v-else
    aria-label="Saved sites"
    class="relative flex h-full shrink-0"
    :style="{ width: `${liveWidth}px` }"
  >
    <div
      class="flex h-full w-full flex-col"
      :class="ui.showActivityRail ? 'ferry-panel ferry-panel-soft' : 'border-r border-muted bg-[var(--ferry-panel-bg)]'"
    >
      <SitesListPanel
        ref="listPanelRef"
        variant="sidebar"
        :selected-site-id="selectedSiteId"
        :single-click-connect="isConnected"
        :show-quick-connect-action="isConnected"
        :pinned="ui.sitesSidebarPinned"
        :show-pin-controls="isConnected"
        @update:selected-site-id="(id) => emit('update:selectedSiteId', id)"
        @quick-connect="sessions.openNewTab()"
        @toggle-pin="handleTogglePin"
        @close-sidebar="handleCloseSidebar"
      />
    </div>
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize Sites sidebar"
      :aria-valuemin="MIN_SITES_SIDEBAR_WIDTH"
      :aria-valuemax="MAX_SITES_SIDEBAR_WIDTH"
      :aria-valuenow="liveWidth"
      tabindex="0"
      :data-active="dragging ? 'true' : undefined"
      class="ferry-gutter-resizer absolute top-0 bottom-0 z-20 cursor-col-resize"
      :class="!ui.showActivityRail ? '-right-1 w-2' : isTablet ? '-right-1.5 w-1.5' : '-right-2 w-2'"
      @pointerdown="onResizePointerDown"
      @keydown="onResizeKeydown"
      @dblclick="resetWidth"
    />
  </aside>
</template>
