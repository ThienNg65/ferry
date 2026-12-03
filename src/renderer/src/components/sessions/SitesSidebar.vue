<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { useSessionsStore } from '../../stores/sessions.store'
import {
  DEFAULT_SITES_SIDEBAR_WIDTH,
  MAX_SITES_SIDEBAR_WIDTH,
  MIN_SITES_SIDEBAR_WIDTH,
  useUiStore
} from '../../stores/ui.store'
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
const listPanelRef = ref<InstanceType<typeof SitesListPanel> | null>(null)
const dragging = ref(false)

function onResizePointerDown(event: PointerEvent): void {
  if (props.overlay) return
  event.preventDefault()
  dragging.value = true
  const startX = event.clientX
  const startWidth = ui.sitesSidebarWidth

  const onMove = (e: PointerEvent) => {
    ui.setSitesSidebarWidth(startWidth + (e.clientX - startX))
  }
  const onUp = () => {
    dragging.value = false
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
}

function onResizeKeydown(event: KeyboardEvent): void {
  if (event.key === 'ArrowRight') {
    event.preventDefault()
    ui.setSitesSidebarWidth(ui.sitesSidebarWidth + 16)
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault()
    ui.setSitesSidebarWidth(ui.sitesSidebarWidth - 16)
  }
}

function resetWidth(): void {
  ui.setSitesSidebarWidth(DEFAULT_SITES_SIDEBAR_WIDTH)
}

function handleTogglePin(): void {
  const nextPinned = !ui.sitesSidebarPinned
  ui.setSitesSidebarMode(nextPinned ? 'pinned' : 'auto', ui.layoutPreset === 'custom')
}

function handleCloseSidebar(): void {
  ui.setSitesSidebarOpen(false)
  emit('close')
}

onBeforeUnmount(() => {
  dragging.value = false
})

defineExpose({
  listPanelRef
})
</script>

<template>
  <div v-if="overlay" class="fixed inset-0 z-30 flex">
    <div
      data-sites-backdrop
      class="absolute inset-0 bg-black/35"
      aria-hidden="true"
      @click="handleCloseSidebar"
    />
    <aside
      aria-label="Saved sites"
      class="relative z-10 flex h-full w-72 max-w-[85vw] flex-col border-r"
      :class="
        ui.glassUiEnabled
          ? 'ferry-glass-well border-[var(--ferry-glass-chrome-border)]'
          : 'border-muted bg-default'
      "
      @keydown.esc.stop="handleCloseSidebar"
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
  </div>

  <aside
    v-else
    aria-label="Saved sites"
    class="relative flex h-full shrink-0 flex-col border-r"
    :class="
      ui.glassUiEnabled
        ? 'ferry-glass-well border-[var(--ferry-glass-chrome-border)]'
        : 'border-muted bg-default'
    "
    :style="{ width: `${ui.sitesSidebarWidth}px` }"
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
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize Sites sidebar"
      :aria-valuemin="MIN_SITES_SIDEBAR_WIDTH"
      :aria-valuemax="MAX_SITES_SIDEBAR_WIDTH"
      :aria-valuenow="ui.sitesSidebarWidth"
      tabindex="0"
      class="absolute top-0 right-0 bottom-0 w-1 cursor-col-resize transition-colors hover:bg-primary/40 focus-visible:bg-primary focus-visible:outline-none"
      :class="dragging ? 'bg-primary/50' : ''"
      @pointerdown="onResizePointerDown"
      @keydown="onResizeKeydown"
      @dblclick="resetWidth"
    />
  </aside>
</template>
