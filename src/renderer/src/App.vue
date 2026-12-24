<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, onScopeDispose, onUnmounted, ref, watch } from 'vue'
import { en } from '@nuxt/ui/locale'
import { extendLocale } from '@nuxt/ui/composables'
import { EVENT_CHANNELS, INVOKE_CHANNELS, LEGAL_POLICY_VERSION } from '@shared/contract'
import type { UpdateAvailableEvent, UpdateDownloadedEvent } from '@shared/contract'
import { invoke, onEvent } from './api'
import { useSessionsStore } from './stores/sessions.store'
import { useOperationsStore } from './stores/operations.store'
import { useTransferQueueStore } from './stores/transferQueue.store'
import { useEditSessionsStore } from './stores/editSessions.store'
import { useTunnelsStore } from './stores/tunnels.store'
import { useSettingsStore } from './stores/settings.store'
import { useSitesStore } from './stores/sites.store'
import { useTerminalStreamsStore } from './stores/terminalStreams.store'
import { useMonitorStore } from './stores/monitor.store'
import { useSyncBrowsingStore } from './stores/syncBrowsing.store'
import { DEFAULT_LOCAL_PANE_WIDTH, useUiStore } from './stores/ui.store'
import { clampLocalPaneWidth, computeLocalPanePercent } from './utils/paneColumns'
import { initWindowBoundsPersistence } from './utils/windowBounds'
import { useGlobalActivity } from './composables/useGlobalActivity'
import { useSettingsDialog } from './composables/useSettingsDialog'
import { useHistoryDialog } from './composables/useHistoryDialog'
import { useShortcutsDialog } from './composables/useShortcutsDialog'
import { useEditorDialog } from './composables/useEditorDialog'
import { useTransferTitle } from './composables/useTransferTitle'
import { registerWindowCloseGuard } from './bridge/neutralinoApi'
import { confirmWindowClose } from './utils/windowCloseGuard'
import { useLayoutPickerDialog } from './composables/useLayoutPickerDialog'
import { useViewportBreakpoint } from './composables/useViewportBreakpoint'
import { useDockState } from './composables/useDockState'
import { NOTIFY_LIVE_REGION_ID, useNotify } from './composables/useNotify'
import { useUpdateStore } from './stores/update.store'
import { useReviewPromptStore } from './stores/reviewPrompt.store'
import CopyConfirmation from './components/shell/CopyConfirmation.vue'
import { useLicenseStore } from './stores/license.store'
import { useUpgradeDialog } from './composables/useUpgradeDialog'
import UpgradeProDialog from './components/shell/UpgradeProDialog.vue'
import TailLimitDialog from './components/shell/TailLimitDialog.vue'
import { useCompanionStore } from './stores/companion.store'
import SiteTabBar from './components/shell/SiteTabBar.vue'
import SeasonalSnowOverlay from './components/shell/SeasonalSnowOverlay.vue'
import HolidayPromoBanner from './components/shell/HolidayPromoBanner.vue'
import ActivityRail from './components/shell/ActivityRail.vue'
import BottomStatusBar from './components/shell/BottomStatusBar.vue'
import SitesSidebar from './components/sessions/SitesSidebar.vue'
import SitesListPanel from './components/sessions/SitesListPanel.vue'
import ConnectWorkspacePanel from './components/sessions/ConnectWorkspacePanel.vue'
import ReconnectBanner from './components/sessions/ReconnectBanner.vue'
import CompanionTrigger from './components/companion/CompanionTrigger.vue'

const SessionManagerView = defineAsyncComponent(() => import('./components/sessions/SessionManagerView.vue'))
const ConnectionModals = defineAsyncComponent(() => import('./components/sessions/ConnectionModals.vue'))
const SettingsDialog = defineAsyncComponent(() => import('./components/shell/SettingsDialog.vue'))
const HistoryDialog = defineAsyncComponent(() => import('./components/history/HistoryDialog.vue'))
const ShortcutsDialog = defineAsyncComponent(() => import('./components/shell/ShortcutsDialog.vue'))
const LayoutPickerDialog = defineAsyncComponent(() => import('./components/shell/LayoutPickerDialog.vue'))
const MobileBottomNav = defineAsyncComponent(() => import('./components/shell/MobileBottomNav.vue'))
const CommandPalette = defineAsyncComponent(() => import('./components/shell/CommandPalette.vue'))
const LegalConsentDialog = defineAsyncComponent(() => import('./components/shell/LegalConsentDialog.vue'))
const CompanionPanel = defineAsyncComponent(() => import('./components/companion/CompanionPanel.vue'))
const EditorDialog = defineAsyncComponent(() => import('./components/files/EditorDialog.vue'))
const ReviewPromptCard = defineAsyncComponent(() => import('./components/shell/ReviewPromptCard.vue'))

// Only ever rendered once connected — deferring these keeps their whole
// subtree (FileList/FileRow/FilePreviewDialog/TransferQueue/TerminalView/...)
// off the cold-start bundle-eval path.
const FilePane = defineAsyncComponent(() => import('./components/files/FilePane.vue'))
const BottomDock = defineAsyncComponent(() => import('./components/shell/BottomDock.vue'))

const sessions = useSessionsStore()
const sitesStore = useSitesStore()
const settingsStore = useSettingsStore()
const updateStore = useUpdateStore()
const reviewPrompt = useReviewPromptStore()
const licenseStore = useLicenseStore()
const upgradeDialog = useUpgradeDialog()
const companion = useCompanionStore()
const transferQueue = useTransferQueueStore()
const syncBrowsing = useSyncBrowsingStore()
const ui = useUiStore()
const { width: viewportWidth, isCompact, isTablet } = useViewportBreakpoint()

watch(
  () => ui.showLocalPane,
  (visible) => {
    if (!visible && !isCompact.value) {
      syncBrowsing.clearAll()
    }
  }
)
watch(
  () => licenseStore.isPro || licenseStore.storeBuild,
  (suppressed) => {
    if (suppressed) {
      upgradeDialog.close()
    }
  }
)
const layoutPickerDialog = useLayoutPickerDialog()
const selectedSiteId = ref<string | null>(null)
const selectedSite = computed(() => sitesStore.sites.find((s) => s.id === selectedSiteId.value) ?? null)
const compactShowConnect = ref(false)
const sidebarRef = ref<InstanceType<typeof SitesSidebar> | null>(null)
const compactSitesRef = ref<InstanceType<typeof SitesListPanel> | null>(null)
const panesContainerRef = ref<HTMLElement | null>(null)
const needsLegalConsent = computed(
  () =>
    settingsStore.loaded &&
    (!settingsStore.termsAcceptance || settingsStore.termsAcceptance.version !== LEGAL_POLICY_VERSION)
)
const isConnected = computed(() => sessions.status === 'connected')
const workspaceAvailable = computed(() => sessions.workspaceAvailable)
const workspaceOffline = computed(() => workspaceAvailable.value && !isConnected.value)
const isConnecting = computed(
  () => sessions.connecting && sessions.status === 'connecting' && !workspaceAvailable.value
)
const showPicker = computed(() => !isConnecting.value && (!workspaceAvailable.value || sessions.status === null))

function reconnectActiveTab(): void {
  void sessions.reconnectTab(sessions.activeTabId).catch(() => {})
}

function showReconnectForm(): void {
  sessions.activeTab.status = null
}
const showSitesSidebar = computed(() => ui.sitesSidebarEnabled && (!workspaceAvailable.value || ui.sitesSidebarOpen))

function closeSiteDetails(): void {
  const prevId = selectedSiteId.value
  selectedSiteId.value = null
  if (isCompact.value) {
    compactShowConnect.value = false
    compactSitesRef.value?.focusSiteRow(prevId)
  } else {
    sidebarRef.value?.listPanelRef?.focusSiteRow(prevId)
  }
}

function onWorkbenchPickerEsc(event: KeyboardEvent): void {
  if (workspaceAvailable.value || isConnecting.value || !ui.sitesSidebarEnabled) return
  if (document.querySelector('[role="dialog"]:not([data-state="closed"]), [role="menu"]:not([data-state="closed"]), [data-reka-popper-content-wrapper]')) {
    return
  }
  if (sidebarRef.value?.listPanelRef?.hasOpenModal() || compactSitesRef.value?.hasOpenModal() || !selectedSiteId.value) return
  event.stopPropagation()
  closeSiteDetails()
}

watch(
  () => [sessions.activeTabId, workspaceAvailable.value] as const,
  ([tabId, connected], prev) => {
    if (!prev || prev[0] !== tabId || (connected && !prev[1])) {
      selectedSiteId.value = null
    }
    if (connected) {
      ui.setSitesSidebarOpen(ui.sitesSidebarPinned)
      compactShowConnect.value = false
      if (!prev || !prev[1]) {
        ui.setCompactSurface('files')
      }
    } else {
      ui.setCompactSurface('sites')
    }
  }
)
const connectionPhase = computed(() => {
  if (sessions.pendingHostKeyPrompt) return 'Waiting for host-key confirmation…'
  if (sessions.pendingKeyboardPrompt) return 'Waiting for authentication…'
  const messages = sessions.activeTab.progressMessages
  return messages[messages.length - 1] ?? 'Opening SSH connection…'
})
const isResizingPane = ref(false)
const panesContainerWidth = ref(0)
let panesContainerObserver: ResizeObserver | null = null
watch(
  panesContainerRef,
  (el) => {
    panesContainerObserver?.disconnect()
    panesContainerObserver = null
    if (!el) {
      panesContainerWidth.value = 0
      return
    }
    if (typeof ResizeObserver !== 'undefined') {
      panesContainerObserver = new ResizeObserver(([entry]) => {
        const width = entry.contentRect.width
        if (width > 0) panesContainerWidth.value = width
      })
      panesContainerObserver.observe(el)
    }
  },
  { flush: 'post' }
)
const paneGutterPx = computed(() => (!isCompact.value && ui.showActivityRail ? (isTablet.value ? 6 : 8) : 0))
const liveLocalWidth = ref<number | null>(null)
const effectiveLocalWidth = computed(() => {
  const rawWidth = panesContainerWidth.value > 0 ? panesContainerWidth.value : viewportWidth.value
  const containerWidth = Math.max(0, rawWidth - paneGutterPx.value)
  return clampLocalPaneWidth(liveLocalWidth.value ?? ui.localPaneWidth, containerWidth)
})
const effectiveCompanionMode = computed<'split' | 'overlay'>(() =>
  ui.companionLayoutMode === 'split' && viewportWidth.value >= 1280 && !companion.forceOverlay ? 'split' : 'overlay'
)
let disposeWindowBounds: (() => void) | null = null
onUnmounted(() => {
  disposeWindowBounds?.()
  companion.disposeTimers()
  unsubscribeUpdateAvailable()
  unsubscribeUpdateDownloaded()
  window.removeEventListener('keydown', onCloseTabShortcut, true)
  window.removeEventListener('keydown', onTabShortcut)
  panesContainerObserver?.disconnect()
  panesContainerObserver = null
  detachPaneResizeListeners()
  activePanePointerId = null
  if (paneResizeRaf !== null) {
    cancelAnimationFrame(paneResizeRaf)
    paneResizeRaf = null
  }
})
// Gates the connected subtree's FIRST mount only, so FilePane/BottomDock stay off the
// cold-start bundle-eval path until the user actually connects — v-show (not this flag) handles
// every subsequent disconnect/reconnect, so the subtree (and TerminalView's xterm.js instances)
// is never unmounted again once created. See the template comment for why remounting is unsafe.
const hasConnectedOnce = ref(false)
watch(
  isConnected,
  (connected) => {
    if (connected) {
      hasConnectedOnce.value = true
    }
  },
  { immediate: true }
)
const { isBusy } = useGlobalActivity()
const { collapsed: dockCollapsed, tab: dockTab, isMaximized: dockMaximized, openDock, collapseDock } = useDockState()
const isDockFullHeight = computed(() => !isCompact.value && !dockCollapsed.value && dockMaximized.value)
const toasterViewportClass = computed(() => 'top-12')
const settingsDialog = useSettingsDialog()
const historyDialog = useHistoryDialog()
const shortcutsDialog = useShortcutsDialog()
const editorDialog = useEditorDialog()
const notify = useNotify()

ui.initGlassUi()
ui.initSeasonalTheme()
ui.initAccentColor()
const initialThemeSync = ui.initTheme()

sessions.ensureSidecarLifecycleSubscription()

function reloadWindow(): void {
  window.location.reload()
}

function quitApp(): void {
  void invoke<void>(INVOKE_CHANNELS.windowClose).catch(() => {})
}

// Defer non-essential tab restoration and IPC subscriptions until after initial paint frame
if (typeof requestAnimationFrame === 'function') {
  requestAnimationFrame(() => {
    setTimeout(() => {
      void sessions.restoreOpenTabs()
      useOperationsStore().ensureSubscription()
      useTransferQueueStore().ensureSubscription()
      useEditSessionsStore().ensureSubscription()
      useMonitorStore().ensureSubscription()
      useTunnelsStore().ensureSubscription()
    }, 0)
  })
} else {
  setTimeout(() => {
    void sessions.restoreOpenTabs()
    useOperationsStore().ensureSubscription()
    useTransferQueueStore().ensureSubscription()
    useEditSessionsStore().ensureSubscription()
    useMonitorStore().ensureSubscription()
    useTunnelsStore().ensureSubscription()
  }, 0)
}

let paneResizeRaf: number | null = null
let activePanePointerId: number | null = null
let dragRectLeft = 0
let dragRectWidth = 0
let latestPanePointerX = 0

function onPaneResizerPointerDown(e: PointerEvent) {
  if (e.button !== 0 || activePanePointerId !== null) return
  const rect = panesContainerRef.value?.getBoundingClientRect()
  activePanePointerId = e.pointerId
  dragRectLeft = (rect?.left ?? 0) + paneGutterPx.value / 2
  dragRectWidth = Math.max(1, (rect?.width || window.innerWidth) - paneGutterPx.value)
  latestPanePointerX = e.clientX
  isResizingPane.value = true
  document.documentElement.dataset.resizing = 'true'
  liveLocalWidth.value = effectiveLocalWidth.value
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  window.addEventListener('pointermove', onPaneResizerPointerMove)
  window.addEventListener('pointerup', onPaneResizerPointerUp)
  window.addEventListener('pointercancel', onPaneResizerPointerUp)
}

function onPaneResizerPointerMove(e: PointerEvent) {
  if (!isResizingPane.value || e.pointerId !== activePanePointerId) return
  latestPanePointerX = e.clientX
  if (paneResizeRaf !== null) return
  paneResizeRaf = requestAnimationFrame(() => {
    paneResizeRaf = null
    if (!isResizingPane.value) return
    liveLocalWidth.value = computeLocalPanePercent(latestPanePointerX, dragRectLeft, dragRectWidth)
  })
}

function detachPaneResizeListeners(): void {
  delete document.documentElement.dataset.resizing
  window.removeEventListener('pointermove', onPaneResizerPointerMove)
  window.removeEventListener('pointerup', onPaneResizerPointerUp)
  window.removeEventListener('pointercancel', onPaneResizerPointerUp)
}

function onPaneResizerKeyDown(e: KeyboardEvent): void {
  const step = e.key === 'ArrowLeft' ? -2 : e.key === 'ArrowRight' ? 2 : 0
  if (!step) return
  e.preventDefault()
  const containerWidth = panesContainerWidth.value > 0 ? panesContainerWidth.value : viewportWidth.value
  ui.setLocalPaneWidth(clampLocalPaneWidth(effectiveLocalWidth.value + step, containerWidth))
  ui.saveLocalPaneWidth()
}

function resetPaneWidth(): void {
  ui.setLocalPaneWidth(DEFAULT_LOCAL_PANE_WIDTH)
  ui.saveLocalPaneWidth()
}

function onPaneResizerPointerUp(e: PointerEvent) {
  if (!isResizingPane.value || e.pointerId !== activePanePointerId) return
  if (paneResizeRaf !== null) {
    cancelAnimationFrame(paneResizeRaf)
    paneResizeRaf = null
  }
  activePanePointerId = null
  isResizingPane.value = false
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
  detachPaneResizeListeners()
  const finalWidth = computeLocalPanePercent(latestPanePointerX, dragRectLeft, dragRectWidth)
  liveLocalWidth.value = null
  ui.setLocalPaneWidth(finalWidth)
  ui.saveLocalPaneWidth()
}

/** Intercept only tab close in capture phase; leave other shortcuts' bubbling behavior unchanged. */
function onCloseTabShortcut(event: KeyboardEvent): void {
  if (
    !(event.ctrlKey || event.metaKey) ||
    event.altKey ||
    event.shiftKey ||
    event.key.toLowerCase() !== 'w'
  ) {
    return
  }
  // Ctrl+W deletes a word in the embedded SSH terminal; do not steal it.
  if (event.target instanceof HTMLElement && event.target.closest('.xterm')) {
    return
  }
  // Block the browser/WebView close even when a modal is open or the key repeats.
  event.preventDefault()
  if (event.repeat || document.querySelector('[role="dialog"]')) {
    return
  }
  void sessions.requestCloseTab(sessions.activeTabId)
}

function onTabShortcut(event: KeyboardEvent): void {
  if (event.key === 'F11' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
    event.preventDefault()
    void invoke<void>(INVOKE_CHANNELS.windowFullScreenToggle)
    return
  }
  if (event.key === '?' && !event.ctrlKey && !event.metaKey && !event.altKey) {
    const target = event.target
    const typing =
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLElement && (target.isContentEditable || target.closest('.xterm') !== null))
    if (!typing) {
      event.preventDefault()
      shortcutsDialog.open()
    }
    return
  }
  if (!(event.ctrlKey || event.metaKey) || event.altKey) {
    return
  }
  if (!event.shiftKey && event.key.toLowerCase() === 'b') {
    if (!ui.sitesSidebarEnabled || document.querySelector('[role="dialog"]:not([data-state="closed"])')) {
      return
    }
    const target = event.target
    const typing =
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLElement && (target.isContentEditable || target.closest('.xterm') !== null))
    if (typing) {
      return
    }
    event.preventDefault()
    ui.toggleSitesSidebar()
    return
  }
  if (event.ctrlKey && !event.metaKey && !event.shiftKey && event.code === 'Space') {
    const target = event.target
    const typing =
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLElement && (target.isContentEditable || target.closest('.xterm') !== null))
    const inCompanion =
      companion.open && target instanceof HTMLElement && target.closest('[data-companion-panel]') !== null
    if ((typing && !inCompanion) || document.querySelector('[role="dialog"]:not([data-state="closed"])')) {
      return
    }
    event.preventDefault()
    companion.togglePanel()
    return
  }
  if (!event.shiftKey && event.code === 'Backquote') {
    if (!isConnected.value || document.querySelector('[role="dialog"]')) {
      return
    }
    event.preventDefault()
    if (!dockCollapsed.value && dockTab.value === 'terminal') {
      collapseDock()
      const pane = ui.activePane === 'local' && ui.showLocalPane ? 'local' : 'remote'
      document.querySelector<HTMLElement>(`[data-pane="${pane}"]`)?.focus()
    } else {
      openDock('terminal')
      void nextTick(() => {
        if (sessions.activeSessionId) {
          useTerminalStreamsStore().focus(sessions.activeSessionId)
        }
      })
    }
    return
  }
  if (event.key === 'Tab') {
    const tabs = sessions.tabs
    const index = tabs.findIndex((t) => t.tabId === sessions.activeTabId)
    if (index === -1 || tabs.length < 2) {
      return
    }
    event.preventDefault()
    const step = event.shiftKey ? -1 : 1
    sessions.setActiveTab(tabs[(index + step + tabs.length) % tabs.length].tabId)
  }
}

onScopeDispose(registerWindowCloseGuard(confirmWindowClose))
useTransferTitle()

onMounted(() => {
  const settingsReady = settingsStore.fetch().catch((err) => {
    notify.prompt(
      'Failed to load settings',
      err instanceof Error ? err.message : String(err),
      [
        {
          label: 'Retry',
          onClick: () => {
            void settingsStore.fetch(true).catch((retryErr) => {
              notify.error(
                'Failed to load settings',
                retryErr instanceof Error ? retryErr.message : String(retryErr)
              )
            })
          }
        }
      ]
    )
  })
  disposeWindowBounds = initWindowBoundsPersistence({
    beforeShow: Promise.all([initialThemeSync, settingsReady])
      .then(() => ui.initTheme())
      .catch(() => {})
  })
  window.addEventListener('keydown', onCloseTabShortcut, true)
  window.addEventListener('keydown', onTabShortcut)
  void updateStore.init()
  licenseStore.subscribe()
  void licenseStore.load()
  void companion.loadAiConfig()
  const mountTime = performance.now()
  const mountTimeOrigin = performance.timeOrigin
  requestAnimationFrame(() => {
    const firstPaintTime = performance.now()
    const preloadInfo = window.api?.getPreloadTime ? window.api.getPreloadTime() : { start: 0, timeOrigin: mountTimeOrigin }
    const rendererInfo = (window as unknown as { __FERRY_RENDERER_TIME__?: { start: number; timeOrigin: number } }).__FERRY_RENDERER_TIME__ || { start: 0, timeOrigin: mountTimeOrigin }

    void invoke(INVOKE_CHANNELS.profileReport, {
      preloadStart: preloadInfo.start,
      preloadTimeOrigin: preloadInfo.timeOrigin,
      rendererStart: rendererInfo.start,
      rendererTimeOrigin: rendererInfo.timeOrigin,
      rendererMount: mountTime,
      firstPaint: firstPaintTime,
      rendererMountTimeOrigin: mountTimeOrigin
    })
  })
})

// Only ever fires in a packaged build — see AutoUpdater.ts's app.isPackaged guard.
const appLocale = extendLocale(en, {
  messages: {
    modal: {
      close: 'Close dialog'
    }
  }
})
const unsubscribeUpdateAvailable = onEvent<UpdateAvailableEvent>(EVENT_CHANNELS.updateAvailable, (evt) => {
  notify.success('Update available', `Ferry v${evt.version} is downloading in the background`)
})
const unsubscribeUpdateDownloaded = onEvent<UpdateDownloadedEvent>(EVENT_CHANNELS.updateDownloaded, (evt) => {
  notify.success('Update ready', `Restart Ferry to install v${evt.version}`)
})

// The Companion notice waits for the first successful connect plus a quiet moment, so it never
// stacks on the legal consent and host-key prompts.
const NOTICE_IDLE_MS = 8000
companion.noticeReady = false
let noticeIdleTimer: ReturnType<typeof setTimeout> | undefined
function armNoticeIdle(): void {
  clearTimeout(noticeIdleTimer)
  noticeIdleTimer = setTimeout(() => {
    companion.noticeReady = true
    window.removeEventListener('keydown', armNoticeIdle)
    window.removeEventListener('pointerdown', armNoticeIdle)
  }, NOTICE_IDLE_MS)
}
watch(
  () => sessions.status,
  (status) => {
    if (status !== 'connected' || companion.noticeReady) return
    window.addEventListener('keydown', armNoticeIdle)
    window.addEventListener('pointerdown', armNoticeIdle)
    armNoticeIdle()
  }
)
onUnmounted(() => {
  clearTimeout(noticeIdleTimer)
  window.removeEventListener('keydown', armNoticeIdle)
  window.removeEventListener('pointerdown', armNoticeIdle)
})

// Initialize Ferry Companion lifecycle after legal consent and settings hydration
// so currentVersion populates immediately on boot.
watch(
  [() => settingsStore.loaded, needsLegalConsent],
  ([loaded, consentNeeded]) => {
    if (!loaded || consentNeeded || companion.lifecycleInitialized) return
    const resolveAndInit = async (): Promise<void> => {
      let version = updateStore.currentVersion
      if (!version) {
        try {
          const res = await invoke<string | { version?: string }>(INVOKE_CHANNELS.systemGetAppVersion)
          version = typeof res === 'string' ? res : (res?.version ?? '')
        } catch {
          version = ''
        }
      }
      if (version) {
        companion.initLifecycle(version)
      }
    }
    setTimeout(() => {
      void resolveAndInit()
    }, 0)
  },
  { immediate: true }
)

// Offer optional, rate-limited troubleshooting help when a transfer transitions into error.
const transferStateById = new Map<string, string>()
watch(
  () => transferQueue.list.map((i) => `${i.transferId}\0${i.state}\0${i.error ?? ''}`),
  () => {
    const activeIds = new Set<string>()
    for (const item of transferQueue.list) {
      activeIds.add(item.transferId)
      const prevState = transferStateById.get(item.transferId)
      transferStateById.set(item.transferId, item.state)
      if (item.state === 'error' && prevState !== 'error' && item.error) {
        companion.notifyTransferFailure({
          sessionId: item.sessionId,
          direction: item.kind,
          localPath: item.localPath,
          remotePath: item.remotePath,
          error: item.error
        })
      }
    }
    for (const id of transferStateById.keys()) {
      if (!activeIds.has(id)) transferStateById.delete(id)
    }
  }
)
</script>

<template>
  <UApp
    :locale="appLocale"
    :tooltip="{ delayDuration: 250, skipDelayDuration: 300, ignoreNonKeyboardFocus: true }"
    :toaster="{
      position: 'top-center',
      duration: 3500,
      max: 3,
      expand: false,
      ui: { viewport: toasterViewportClass }
    }"
  >
    <div :id="NOTIFY_LIVE_REGION_ID" class="sr-only" aria-live="polite" />
    <CopyConfirmation />
    <div v-if="ui.glassUiEnabled" class="ferry-ambient-canvas" aria-hidden="true" />
    <SeasonalSnowOverlay />
    <div
      class="relative z-10 flex h-full flex-col text-default"
      :class="ui.glassUiEnabled ? 'bg-transparent' : !isCompact && ui.showActivityRail ? 'bg-[var(--ferry-tray-base)]' : 'bg-[var(--ferry-panel-bg)]'"
    >
      <SiteTabBar />
      <HolidayPromoBanner :suppressed="needsLegalConsent" />
      <UAlert
        v-if="sessions.sidecarDisconnectedReason"
        color="error"
        variant="soft"
        icon="i-lucide-triangle-alert"
        title="Background service disconnected"
        :description="sessions.sidecarDisconnectedReason"
        class="mx-2 mt-2 shrink-0"
        :actions="[
          { label: 'Reload Window', color: 'error', variant: 'solid', onClick: reloadWindow },
          { label: 'Quit Ferry', color: 'neutral', variant: 'outline', onClick: quitApp }
        ]"
      />
      <div
        class="relative flex min-h-0 flex-1 overflow-hidden"
        :class="!isCompact && ui.showActivityRail ? (isTablet ? 'px-1.5 gap-1.5' : 'px-2 gap-2') : ''"
        @keydown.esc="onWorkbenchPickerEsc"
      >
        <Transition name="slide-left">
          <ActivityRail v-if="!isCompact && ui.showActivityRail" />
        </Transition>
        <Transition :name="isTablet && workspaceAvailable ? '' : 'slide-left'">
          <SitesSidebar
            v-if="!isCompact && showSitesSidebar"
            ref="sidebarRef"
            v-model:selected-site-id="selectedSiteId"
            :is-connected="workspaceAvailable"
            :overlay="isTablet && workspaceAvailable"
            @close="ui.setSitesSidebarOpen(false)"
          />
        </Transition>
        <main class="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <!--
          The connected view is hoisted out of the Transition/v-if instead of toggling with
          v-if/v-else — BottomDock renders TerminalView, which owns long-lived xterm.js
          `Terminal` instances (see terminalStreams.store.ts); unmounting and remounting it on
          every disconnect/reconnect cycle would call `term.open()` a second time on the same
          instance, which xterm.js does not support (see PROJECT_MAP.md Gotcha #9). v-show only
          toggles CSS display, so the subtree — and its terminal containers — never unmounts.
        -->
        <Transition name="surface-settle">
        <section
          v-if="isConnecting"
          aria-label="Connection progress"
          class="absolute inset-0 z-10 flex items-center justify-center p-6"
        >
          <div
            class="ferry-panel w-full max-w-sm p-4"
          >
            <div role="status" aria-live="polite" aria-atomic="true" class="flex items-start gap-3">
              <UIcon name="i-lucide-loader-circle" aria-hidden="true" class="mt-0.5 size-5 shrink-0 animate-spin text-primary motion-reduce:animate-none" />
              <div class="min-w-0">
                <p class="break-words text-sm font-medium">Connecting to {{ sessions.activeTab.label || sessions.activeTab.hostLabel || 'server' }}</p>
                <p class="mt-1 text-xs text-muted">{{ connectionPhase }}</p>
              </div>
            </div>
            <UButton size="sm" color="neutral" variant="outline" class="mt-4" @click="sessions.cancelConnect(sessions.activeTabId)">
              Cancel
            </UButton>
          </div>
        </section>
        </Transition>
        <Transition name="surface-settle">
          <div
            v-if="showPicker"
            key="picker"
            class="absolute inset-0 z-10 overflow-y-auto"
          >
            <template v-if="isCompact">
              <div v-show="compactShowConnect || selectedSite" class="p-3">
                <ConnectWorkspacePanel
                  :selected-site="selectedSite"
                  :duplicating-id="compactSitesRef?.duplicatingId ?? null"
                  :show-back-button="true"
                  heading-tag="h1"
                  @back-to-sites="closeSiteDetails"
                  @close-details="closeSiteDetails"
                  @edit-site="(site) => compactSitesRef?.openEditDialog(site)"
                  @duplicate-site="(site) => compactSitesRef?.onDuplicate(site)"
                  @delete-site="(site) => compactSitesRef?.confirmDelete(site)"
                  @connect-site="(site, opts) => compactSitesRef?.onConnectSite(site, opts)"
                  @disconnect-site="(site) => compactSitesRef?.disconnectSite(site)"
                />
              </div>
              <SitesListPanel
                ref="compactSitesRef"
                v-show="!(compactShowConnect || selectedSite)"
                :selected-site-id="selectedSiteId"
                variant="sidebar"
                :show-quick-connect-action="true"
                @update:selected-site-id="(id) => { selectedSiteId = id; if (id) compactShowConnect = true }"
                @quick-connect="selectedSiteId = null; compactShowConnect = true"
              />
            </template>
            <div v-else-if="ui.sitesSidebarEnabled" class="flex min-h-full items-start justify-center px-5 py-6 sm:px-6 sm:py-8">
              <div class="my-auto w-full max-w-[520px]">
                <ConnectWorkspacePanel
                  :selected-site="selectedSite"
                  :duplicating-id="sidebarRef?.listPanelRef?.duplicatingId ?? null"
                  heading-tag="h1"
                  @close-details="closeSiteDetails"
                  @edit-site="(site) => sidebarRef?.listPanelRef?.openEditDialog(site)"
                  @duplicate-site="(site) => sidebarRef?.listPanelRef?.onDuplicate(site)"
                  @delete-site="(site) => sidebarRef?.listPanelRef?.confirmDelete(site)"
                  @connect-site="(site, opts) => sidebarRef?.listPanelRef?.onConnectSite(site, opts)"
                  @disconnect-site="(site) => sidebarRef?.listPanelRef?.disconnectSite(site)"
                />
              </div>
            </div>
            <SessionManagerView v-else />
          </div>
        </Transition>
        <ReconnectBanner
          v-if="workspaceOffline && !showPicker"
          class="mb-2 shrink-0"
          @connect-site="reconnectActiveTab"
          @edit-quick-connect="showReconnectForm"
        />
        <div
          v-if="hasConnectedOnce"
          v-show="workspaceAvailable && !showPicker"
          class="flex min-h-0 flex-1"
          :class="isCompact || ui.dockPosition !== 'right' ? 'flex-col' : 'flex-row'"
        >
          <div
            v-if="isCompact && ui.compactSurface === 'files'"
            role="group"
            aria-label="Active file pane"
            class="flex shrink-0 items-center gap-1.5 border-b px-2 py-1"
            :class="ui.glassUiEnabled ? 'ferry-glass-chrome border-[var(--ferry-glass-chrome-border)]' : 'border-muted bg-muted'"
          >
            <div
              class="relative grid flex-1 grid-cols-2 rounded-md p-0.5"
              :class="ui.glassUiEnabled ? 'bg-black/5 dark:bg-white/10' : 'bg-elevated/70'"
            >
              <span
                aria-hidden="true"
                data-compact-file-indicator
                class="pointer-events-none absolute inset-y-0.5 left-0.5 w-[calc(50%-0.125rem)] rounded-md bg-primary transition-transform duration-[var(--ferry-motion-spring)] ease-[var(--ferry-motion-ease-spring)]"
                :style="{ transform: ui.compactFileSide === 'remote' ? 'translate3d(100%, 0, 0)' : 'translate3d(0, 0, 0)' }"
              />
              <button
                type="button"
                :aria-pressed="ui.compactFileSide === 'local'"
                class="relative z-10 min-h-11 cursor-pointer rounded-md text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary"
                :class="ui.compactFileSide === 'local' ? 'text-inverted' : 'text-muted hover:text-highlighted'"
                @click="ui.setCompactFileSide('local')"
              >
                Local
              </button>
              <button
                type="button"
                :aria-pressed="ui.compactFileSide === 'remote'"
                class="relative z-10 min-h-11 cursor-pointer rounded-md text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary"
                :class="ui.compactFileSide === 'remote' ? 'text-inverted' : 'text-muted hover:text-highlighted'"
                @click="ui.setCompactFileSide('remote')"
              >
                Remote
              </button>
            </div>
            <UTooltip
              v-if="isConnected"
              :text="syncBrowsing.isEnabled ? 'Disable synchronized browsing' : 'Enable synchronized browsing'"
            >
              <button
                type="button"
                data-sync-browsing-toggle
                :disabled="!syncBrowsing.isEnabled && !syncBrowsing.canEnable"
                :aria-label="syncBrowsing.isEnabled ? 'Disable synchronized browsing' : 'Enable synchronized browsing'"
                :aria-pressed="syncBrowsing.isEnabled"
                class="inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40"
                :class="syncBrowsing.isEnabled ? 'bg-primary/15 text-primary' : 'text-muted hover:bg-elevated/70 hover:text-highlighted'"
                @click="syncBrowsing.toggle()"
              >
                <UIcon name="i-lucide-link-2" class="size-4" aria-hidden="true" />
              </button>
            </UTooltip>
          </div>
          <!-- Not v-show: the dock animates to full height/width and squeezes this area, so it must stay laid out. -->
          <div
            ref="panesContainerRef"
            v-show="!isCompact || ui.compactSurface === 'files'"
            :inert="isDockFullHeight"
            class="flex min-h-0 min-w-0 flex-1 relative overflow-hidden"
          >
            <FilePane
              v-show="!isCompact || ui.compactFileSide === 'local'"
              side="local"
              :style="!isCompact && ui.showLocalPane ? { width: paneGutterPx > 0 ? `calc(${effectiveLocalWidth}% - ${paneGutterPx / 2}px)` : `${effectiveLocalWidth}%` } : isCompact ? { width: '100%' } : undefined"
              :class="isResizingPane ? '!transition-none' : ''"
            />

            <div
              v-if="!isCompact && ui.showLocalPane && ui.showActivityRail"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize panes"
              tabindex="0"
              :aria-valuenow="Math.round(effectiveLocalWidth)"
              aria-valuemin="0"
              aria-valuemax="100"
              :data-active="isResizingPane ? 'true' : undefined"
              class="ferry-gutter-resizer cursor-col-resize"
              :class="isTablet ? 'w-1.5' : 'w-2'"
              @pointerdown.prevent="onPaneResizerPointerDown"
              @keydown="onPaneResizerKeyDown"
              @dblclick="resetPaneWidth"
            />
            <div
              v-else-if="!isCompact && ui.showLocalPane"
              class="relative w-0 z-50 shrink-0"
            >
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize panes"
                tabindex="0"
                :aria-valuenow="Math.round(effectiveLocalWidth)"
                aria-valuemin="0"
                aria-valuemax="100"
                class="absolute top-0 bottom-0 -ml-1 w-2 touch-none select-none cursor-col-resize outline-none transition-colors hover:bg-primary/50 focus-visible:bg-primary"
                :class="isResizingPane ? 'bg-primary' : ''"
                @pointerdown.prevent="onPaneResizerPointerDown"
                @keydown="onPaneResizerKeyDown"
                @dblclick="resetPaneWidth"
              />
            </div>

            <FilePane
              v-show="!isCompact || ui.compactFileSide === 'remote'"
              side="remote"
              class="flex-1"
              :class="workspaceOffline ? 'opacity-60' : ''"
              :inert="workspaceOffline || undefined"
            />
          </div>
          <Transition name="dock-fade">
            <BottomDock />
          </Transition>
        </div>
        <!-- Compact (< 768px) Sites surface when connected -->
        <div
          v-if="isCompact && workspaceAvailable && ui.compactSurface === 'sites'"
          class="absolute inset-0 z-20 overflow-y-auto"
          :class="ui.glassUiEnabled ? 'ferry-glass-well' : 'bg-default'"
        >
          <SitesListPanel
            v-model:selected-site-id="selectedSiteId"
            variant="sidebar"
            :single-click-connect="true"
            :show-quick-connect-action="true"
            @quick-connect="sessions.openNewTab()"
          />
        </div>
      </main>
      <CompanionPanel v-if="companion.hasOpenedOnce && effectiveCompanionMode === 'split'" mode="split" />
      </div>
      <Transition name="dock-fade">
        <BottomStatusBar v-if="!isCompact && ui.showActivityRail" />
      </Transition>
      <MobileBottomNav v-if="isCompact" />
      <CompanionTrigger v-if="isCompact" placement="compact-banner" :show-notice="true" />
    </div>
    <SettingsDialog v-model:open="settingsDialog.isOpen.value" />
    <HistoryDialog v-model:open="historyDialog.isOpen.value" />
    <ShortcutsDialog v-model:open="shortcutsDialog.isOpen.value" />
    <UpgradeProDialog v-if="licenseStore.loaded && !licenseStore.storeBuild" />
    <TailLimitDialog />
    <LayoutPickerDialog v-model:open="layoutPickerDialog.isOpen.value" :first-run="!ui.layoutPickerSeen" />
    <EditorDialog
      v-model:open="editorDialog.isOpen.value"
      :edit-id="null"
      :local-temp-path="null"
      :remote-path="null"
    />
    <LegalConsentDialog :open="needsLegalConsent" />
    <CommandPalette />
    <ConnectionModals />
    <CompanionPanel v-if="companion.hasOpenedOnce && effectiveCompanionMode === 'overlay'" mode="overlay" />
    <ReviewPromptCard v-if="reviewPrompt.hasShownOnce || reviewPrompt.visible" />
  </UApp>
</template>
