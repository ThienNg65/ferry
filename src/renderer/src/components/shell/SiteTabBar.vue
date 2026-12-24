<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref } from 'vue'
import ContextMenu, { type ContextMenuItem } from '@nuxt/ui/components/ContextMenu.vue'
import type { DropdownMenuItem } from '@nuxt/ui/components/DropdownMenu.vue'
import { EVENT_CHANNELS, INVOKE_CHANNELS } from '@shared/contract'
import type { Site, SiteInput, WindowStateEvent, WindowStateResult } from '@shared/contract'
import { invoke, onEvent } from '../../api'
import { useCommandPalette } from '../../composables/useCommandPalette'
import { useDockState } from '../../composables/useDockState'
import { useGlobalActivity } from '../../composables/useGlobalActivity'
import { useHistoryDialog } from '../../composables/useHistoryDialog'
import { useSettingsDialog } from '../../composables/useSettingsDialog'
import { useUpgradeDialog } from '../../composables/useUpgradeDialog'
import { useHolidayPromo } from '../../composables/useHolidayPromo'
import { useNotify } from '../../composables/useNotify'
import { useScrollFade } from '../../composables/useScrollFade'
import { useTravelingIndicator } from '../../composables/useTravelingIndicator'
import { useViewportBreakpoint } from '../../composables/useViewportBreakpoint'
import { useLicenseStore } from '../../stores/license.store'
import { useRemoteFsStore } from '../../stores/remoteFs.store'
import { useSessionsStore, type SessionTab } from '../../stores/sessions.store'
import { useSitesStore } from '../../stores/sites.store'
import { useUiStore } from '../../stores/ui.store'
import { useUpdateStore } from '../../stores/update.store'
import { useCompanionStore } from '../../stores/companion.store'
import { ENVIRONMENT_DOT, ENVIRONMENT_LABEL } from '../../utils/environment'
import { onTablistKeydown, onTabStripWheel } from '../../utils/tablistKeys'
import FerryLogo from './FerryLogo.vue'
import ProBadge from './ProBadge.vue'
import CompanionTrigger from '../companion/CompanionTrigger.vue'
import FeatureTooltip from './FeatureTooltip.vue'
import NotificationBell from './NotificationBell.vue'

const SiteFormDialog = defineAsyncComponent(() => import('../sessions/SiteFormDialog.vue'))

const sessions = useSessionsStore()
const remoteFs = useRemoteFsStore()
const ui = useUiStore()
const sites = useSitesStore()
const updateStore = useUpdateStore()
const companion = useCompanionStore()
const settingsDialog = useSettingsDialog()
const upgradeDialog = useUpgradeDialog()
const holidayPromo = useHolidayPromo()
const license = useLicenseStore()
const historyDialog = useHistoryDialog()
const commandPalette = useCommandPalette()
const notify = useNotify()
const { isBusy, label: activityLabel } = useGlobalActivity()
const { openDock } = useDockState()
const { isCompact, isTablet } = useViewportBreakpoint()
const pillTabs = computed(() => !isCompact.value && (ui.showActivityRail || ui.glassUiEnabled))

const tabNavRef = ref<HTMLElement | null>(null)
const tabTrackRef = ref<HTMLElement | null>(null)
useScrollFade(tabNavRef, [() => sessions.tabs.length, () => sessions.activeTabId])
const tabIndicator = useTravelingIndicator({
  containerRef: tabTrackRef,
  activeSelector: '.ferry-site-tab[data-active="true"]',
  watchSource: [
    () => sessions.activeTabId,
    () => sessions.tabs.map((t) => `${t.tabId}:${t.label ?? ''}:${t.hostLabel ?? ''}:${t.status}:${t.connecting ? 1 : 0}`).join('|'),
    () => ui.glassUiEnabled,
    isCompact
  ],
  axis: 'x',
  mode: 'bar',
  inset: 14,
  disabled: () => isCompact.value
})

const activeTabIndicatorClass = computed(() => envIndicator(sessions.activeTab?.siteId ?? null, true) ?? 'bg-primary')

function onSiteTablistKeydown(event: KeyboardEvent): void {
  tabIndicator.onKeydown(event)
  onTablistKeydown(event, true)
}

const compactTabMenuItems = computed<DropdownMenuItem[][]>(() => {
  const switchItems: DropdownMenuItem[] = sessions.tabs.map((tab) => ({
    label: tab.label ?? tab.hostLabel ?? 'New Tab',
    icon: tab.status === 'connected' ? 'i-lucide-circle-dot' : tab.status === 'error' ? 'i-lucide-circle-alert' : 'i-lucide-server',
    onSelect: () => sessions.setActiveTab(tab.tabId)
  }))

  const actionItems: DropdownMenuItem[] = []
  if (sessions.status === 'connected') {
    actionItems.push({
      label: 'Disconnect',
      icon: 'i-lucide-unplug',
      onSelect: () => void sessions.requestDisconnectTabs([sessions.activeTabId])
    })
  }
  if (canSaveActiveQuickConnect.value) {
    actionItems.push({
      label: 'Save as site…',
      icon: 'i-lucide-bookmark-plus',
      onSelect: () => openSaveQuickSite()
    })
  }
  actionItems.push({
    label: 'Close tab',
    icon: 'i-lucide-x',
    onSelect: () => void sessions.requestCloseTab(sessions.activeTabId)
  })

  return [switchItems, actionItems]
})

const saveQuickOpen = ref(false)
const saveQuickTabId = ref<string | null>(null)
const saveQuickInitialValues = ref<Partial<SiteInput> | null>(null)

const canSaveActiveQuickConnect = computed(() =>
  Boolean(!sessions.activeTab.siteId && sessions.status === 'connected' && sessions.activeTab.quickConnectInput)
)

function openSaveQuickSite(targetTab: SessionTab = sessions.activeTab): void {
  const qc = targetTab.quickConnectInput
  if (!qc || targetTab.siteId) {
    return
  }
  const remotePath =
    targetTab.tabId === sessions.activeTabId
      ? remoteFs.currentPath
      : targetTab.sessionId
        ? remoteFs.bySession[targetTab.sessionId]?.currentPath
        : undefined
  saveQuickTabId.value = targetTab.tabId
  saveQuickInitialValues.value = {
    ...qc,
    name: `${qc.username}@${qc.host}`,
    remoteInitialPath: remotePath || undefined
  }
  saveQuickOpen.value = true
}

function tabMenuItems(tab: SessionTab): ContextMenuItem[] {
  const items: ContextMenuItem[] = [
    {
      label: 'Duplicate Tab',
      icon: 'i-lucide-copy',
      disabled: tab.connecting,
      onSelect: () => void sessions.duplicateTab(tab.tabId).catch(() => undefined)
    }
  ]
  if (tab.status === 'connected') {
    items.push({
      label: 'Disconnect',
      icon: 'i-lucide-unplug',
      onSelect: () => void sessions.requestDisconnectTabs([tab.tabId])
    })
  } else if (
    !tab.connecting &&
    (tab.status === 'error' || tab.status === 'disconnected' || tab.siteId !== null)
  ) {
    items.push({
      label: 'Reconnect',
      icon: 'i-lucide-refresh-cw',
      onSelect: () => void sessions.reconnectTab(tab.tabId).catch(() => undefined)
    })
  }
  if (!tab.siteId && tab.quickConnectInput) {
    items.push({
      label: 'Save as Site…',
      icon: 'i-lucide-bookmark-plus',
      onSelect: () => openSaveQuickSite(tab)
    })
  }
  items.push({ type: 'separator' })
  items.push({
    label: 'Close Tab',
    icon: 'i-lucide-x',
    onSelect: () => void sessions.requestCloseTab(tab.tabId)
  })
  items.push({
    label: 'Close Other Tabs',
    icon: 'i-lucide-list-x',
    disabled: sessions.tabs.length <= 1,
    onSelect: () => void sessions.closeOtherTabs(tab.tabId)
  })
  return items
}

async function onQuickSiteSaved(site: Site): Promise<void> {
  const tabId = saveQuickTabId.value
  if (!tabId) return
  try {
    await sessions.promoteTabToSite(tabId, site)
    notify.success('Site saved', site.name)
  } catch (error) {
    notify.error('Site saved, but bookmarks could not be copied', error instanceof Error ? error.message : String(error))
  }
}

const isFullScreen = ref(false)
let unsubscribeWindowState: (() => void) | null = null

onMounted(async () => {
  unsubscribeWindowState = onEvent<WindowStateEvent>(EVENT_CHANNELS.windowStateChange, (evt) => {
    if (typeof evt.isFullScreen === 'boolean') {
      isFullScreen.value = evt.isFullScreen
    }
  })
  try {
    const state = await invoke<WindowStateResult>(INVOKE_CHANNELS.windowGetState)
    isFullScreen.value = state.isFullScreen
  } catch {
    // Ignore in non-window test environments.
  }
})

onUnmounted(() => {
  unsubscribeWindowState?.()
})

function showActivity(): void {
  if (sessions.status === 'connected') {
    openDock('activity')
  }
}

function exitFullScreen(): void {
  void invoke(INVOKE_CHANNELS.windowFullScreenToggle)
}

function envIndicator(siteId: string | null, isActive = false): string | null {
  const env = siteId ? sites.sites.find((s) => s.id === siteId)?.environment : undefined
  if (env) return ENVIRONMENT_DOT[env]
  return isActive ? 'bg-primary' : null
}

function envLabel(siteId: string | null): string | null {
  const env = siteId ? sites.sites.find((s) => s.id === siteId)?.environment : undefined
  return env ? ENVIRONMENT_LABEL[env] : null
}

/** Hide `user@host` when the tab's label already is (or contains) the host, e.g. a site named after its IP. */
function showHost(label: string | null | undefined, hostLabel: string | null | undefined): boolean {
  return Boolean(label && hostLabel && !label.includes(hostLabel.split('@').pop() ?? hostLabel))
}

function onCloseTab(event: MouseEvent, tabId: string): void {
  event.stopPropagation()
  void sessions.requestCloseTab(tabId)
}
</script>

<template>
  <!-- The hairline is an inset shadow (not a border) so Classic's flush active tab paints over it, while Glass uses centered floating pills. -->
  <header
    class="relative flex shrink-0 justify-between gap-2"
    :class="
      !isCompact && ui.showActivityRail
        ? [isTablet ? 'px-1.5' : 'px-2', 'bg-transparent items-center py-1.5']
        : ui.glassUiEnabled
          ? 'ferry-glass-chrome items-center px-2 py-1.5 shadow-[inset_0_-1px_0_var(--ferry-glass-chrome-border)]'
          : 'bg-muted items-end px-2 pt-0.5 shadow-[inset_0_-1px_0_var(--ui-border-muted)]'
    "
  >
    <FerryLogo v-if="!isCompact && isFullScreen" :size="20" class="self-center ml-0.5 mr-0.5 shrink-0" decorative />
    <!-- Compact (< 768px) session switcher -->
    <div v-if="isCompact" class="flex min-w-0 flex-1 items-center gap-1.5">
      <UDropdownMenu :items="compactTabMenuItems">
        <button
          type="button"
          aria-label="Switch connection tab"
          class="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 text-left text-xs font-medium text-highlighted hover:bg-elevated/70 focus-visible:outline-2 focus-visible:outline-primary"
        >
          <span
            class="size-2 shrink-0 rounded-full"
            :class="sessions.activeTab.status === 'connected' ? 'bg-success' : sessions.activeTab.status === 'error' ? 'bg-error' : 'bg-inverted/50'"
            aria-hidden="true"
          />
          <span class="min-w-0 flex-1 truncate">
            {{ sessions.activeTab.label ?? sessions.activeTab.hostLabel ?? 'New Tab' }}
          </span>
          <span v-if="sessions.tabs.length > 1" class="shrink-0 font-mono text-2xs tabular-nums text-muted">
            {{ sessions.tabs.length }}
          </span>
          <UIcon name="i-lucide-chevron-down" class="size-3.5 shrink-0 text-muted" aria-hidden="true" />
        </button>
      </UDropdownMenu>
      <UTooltip text="New tab">
        <UButton
          icon="i-lucide-plus"
          class="min-h-11 min-w-11 shrink-0 justify-center"
          size="sm"
          variant="ghost"
          color="neutral"
          aria-label="New tab"
          @click="sessions.openNewTab()"
        />
      </UTooltip>
      <FeatureTooltip tooltip-id="commandPalette">
        <UButton
          icon="i-lucide-search"
          class="min-h-11 min-w-11 shrink-0 justify-center"
          size="sm"
          variant="ghost"
          color="neutral"
          aria-label="Open command palette"
          @click="commandPalette.open()"
        />
      </FeatureTooltip>
      <UTooltip v-if="license.loaded && !license.storeBuild && !license.isPro" text="Upgrade to Ferry Pro">
        <UButton
          icon="i-lucide-crown"
          class="min-h-11 min-w-11 shrink-0 justify-center text-warning"
          size="sm"
          variant="soft"
          color="warning"
          aria-label="Upgrade to Ferry Pro"
          data-compact-upgrade
          @click="upgradeDialog.open()"
        />
      </UTooltip>
      <UTooltip
        v-else-if="license.loaded && !license.storeBuild && license.status.tier === 'trial'"
        :text="`Pro Trial active${license.status.trialDaysLeft ? `, ${license.status.trialDaysLeft}d left` : ''}. Click to upgrade`"
      >
        <UButton
          icon="i-lucide-sparkles"
          class="min-h-11 min-w-11 shrink-0 justify-center"
          size="sm"
          variant="soft"
          color="primary"
          aria-label="Pro Trial status, open upgrade"
          data-compact-trial
          @click="upgradeDialog.open()"
        />
      </UTooltip>
      <UTooltip v-else-if="license.loaded && !license.storeBuild" text="Ferry Pro active. Open license settings">
        <UButton
          icon="i-lucide-crown"
          class="min-h-11 min-w-11 shrink-0 justify-center text-warning"
          size="sm"
          variant="ghost"
          color="neutral"
          aria-label="Ferry Pro license settings"
          data-compact-pro
          @click="settingsDialog.open('license')"
        />
      </UTooltip>
      <NotificationBell side="bottom" />
    </div>
    <div v-else class="flex min-w-0 flex-1 items-center gap-1">
      <UTooltip v-if="!ui.showActivityRail && ui.sitesSidebarEnabled" text="Toggle Sites sidebar (Ctrl+B)">
        <UButton
          icon="i-lucide-panel-left"
          class="ferry-pressable shrink-0"
          :class="ui.glassUiEnabled ? '' : 'mb-0.5'"
          size="xs"
          :variant="ui.sitesSidebarOpen ? 'soft' : 'ghost'"
          :color="ui.sitesSidebarOpen ? 'primary' : 'neutral'"
          aria-label="Toggle Sites sidebar"
          @click="ui.toggleSitesSidebar()"
        />
      </UTooltip>
      <nav
        ref="tabNavRef"
        class="ferry-scroll-fade-x scrollbar-none flex min-w-0 flex-initial touch-pan-x gap-1 overflow-x-auto"
        :class="pillTabs ? 'items-center' : 'items-end pb-px'"
        aria-label="Open connections"
        @wheel="onTabStripWheel"
      >
        <div ref="tabTrackRef" class="relative flex shrink-0 items-center">
          <TransitionGroup name="site-tab" tag="div" class="flex shrink-0 items-center gap-1" role="tablist" aria-label="Open sites" @keydown="onSiteTablistKeydown">
              <div
                v-for="tab in sessions.tabs"
                :key="tab.tabId"
                :data-active="tab.tabId === sessions.activeTabId ? 'true' : 'false'"
                class="ferry-site-tab group relative shrink-0 text-xs transition-colors"
                :class="[
                  sessions.tabs.length <= 3 ? 'max-w-72' : 'max-w-56',
                  pillTabs
                  ? [
                      'rounded-lg',
                      tab.tabId === sessions.activeTabId
                        ? 'ferry-tab-active ferry-glass-active-tab font-medium text-highlighted'
                        : 'ferry-tab-inactive ferry-glass-inactive-tab text-muted hover:text-default'
                    ]
                  : [
                      'rounded-t-md',
                      tab.tabId === sessions.activeTabId
                        ? 'bg-default font-medium text-highlighted'
                        : 'text-muted hover:bg-elevated hover:text-default'
                    ]
              ]"
              :title="tab.hostLabel ? `${tab.label ?? 'Tab'} (${tab.hostLabel})` : (tab.label ?? 'New Tab')"
              @mousedown.middle.prevent.stop
              @auxclick.middle.prevent.stop="onCloseTab($event, tab.tabId)"
            >
              <span
                v-if="tab.tabId !== sessions.activeTabId && envIndicator(tab.siteId, false)"
                aria-hidden="true"
                class="pointer-events-none absolute inset-x-3.5 bottom-0 h-0.5 rounded-full opacity-75"
                :class="envIndicator(tab.siteId, false)"
              />
              <ContextMenu :items="tabMenuItems(tab)">
                <div class="flex min-w-0 items-center">
                  <button
                    type="button"
                    role="tab"
                    :aria-selected="tab.tabId === sessions.activeTabId"
                    :tabindex="tab.tabId === sessions.activeTabId ? 0 : -1"
                    class="flex min-w-0 flex-1 cursor-pointer select-none items-center gap-1.5 pl-2.5 pr-1 text-left focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-primary"
                    :class="pillTabs ? 'rounded-l-lg py-1' : 'rounded-tl-md py-1.5'"
                    @click="sessions.setActiveTab(tab.tabId)"
                    @keydown.enter.self="sessions.setActiveTab(tab.tabId)"
                    @keydown.space.self.prevent="sessions.setActiveTab(tab.tabId)"
                  >
                    <UIcon v-if="tab.connecting" name="i-lucide-loader-2" class="size-3.5 shrink-0 animate-spin" />
                    <UIcon
                      v-else-if="tab.status === 'error'"
                      name="i-lucide-circle-alert"
                      class="size-3.5 shrink-0 text-error"
                    />
                    <span
                      v-else-if="tab.status === 'connected'"
                      class="size-2 shrink-0 rounded-full bg-success"
                    />
                    <UIcon
                      v-else-if="tab.siteId"
                      name="i-lucide-server"
                      class="size-3 shrink-0 text-muted"
                    />
                    <span class="truncate">{{ tab.label ?? tab.hostLabel ?? 'New Tab' }}</span>
                    <span
                      v-if="tab.tabId === sessions.activeTabId && showHost(tab.label, tab.hostLabel)"
                      class="min-w-0 truncate font-normal text-muted"
                    >
                      {{ tab.hostLabel }}
                    </span>
                    <span v-if="tab.connecting" class="sr-only">Connecting</span>
                    <span v-else-if="tab.status === 'error'" class="sr-only">Connection error</span>
                    <span v-else-if="tab.status === 'connected'" class="sr-only">Connected</span>
                    <span v-if="envLabel(tab.siteId)" class="sr-only">{{ envLabel(tab.siteId) }}</span>
                  </button>
                  <UTooltip text="Close tab (Middle-click)">
                    <button
                      type="button"
                      :aria-label="`Close ${tab.label ?? tab.hostLabel ?? 'New Tab'}`"
                      :tabindex="tab.tabId === sessions.activeTabId ? 0 : -1"
                      class="mr-1 flex size-5 shrink-0 items-center justify-center rounded-md transition-[opacity,background-color] focus-visible:opacity-100 focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-primary"
                      :class="[
                        ui.glassUiEnabled ? 'hover:bg-black/10 dark:hover:bg-white/15' : 'hover:bg-default',
                        tab.tabId === sessions.activeTabId
                          ? 'opacity-70 hover:opacity-100'
                          : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
                      ]"
                      @click="onCloseTab($event, tab.tabId)"
                    >
                      <UIcon name="i-lucide-x" class="size-3.5" />
                    </button>
                  </UTooltip>
                </div>
              </ContextMenu>
            </div>
          </TransitionGroup>
          <span
            aria-hidden="true"
            data-site-tab-indicator
            class="pointer-events-none absolute bottom-0 left-0 z-10 h-0.5 rounded-full"
            :class="activeTabIndicatorClass"
            :style="tabIndicator.indicatorStyle.value"
          />
        </div>
      </nav>
      <UTooltip text="New tab">
        <UButton
          icon="i-lucide-plus"
          class="ferry-pressable shrink-0"
          :class="ui.glassUiEnabled ? '' : 'mb-0.5'"
          size="xs"
          variant="ghost"
          color="neutral"
          aria-label="New tab"
          @click="sessions.openNewTab()"
        />
      </UTooltip>
    </div>

    <div v-if="!isCompact" class="flex shrink-0 items-center gap-1" :class="ui.glassUiEnabled ? '' : 'pb-0.5'">
      <UTooltip v-if="isBusy" :text="activityLabel">
        <button
          v-if="sessions.status === 'connected'"
          type="button"
          aria-label="Show activity"
          class="flex size-6 cursor-pointer items-center justify-center rounded-md hover:bg-accented focus-visible:outline-2 focus-visible:outline-primary"
          @click="showActivity"
        >
          <span class="ferry-delayed-reveal size-2 rounded-full bg-primary" aria-hidden="true" />
        </button>
        <div
          v-else
          role="status"
          :aria-label="activityLabel"
          class="flex size-6 items-center justify-center rounded-md"
        >
          <span class="ferry-delayed-reveal size-2 rounded-full bg-primary" aria-hidden="true" />
        </div>
      </UTooltip>
      <UTooltip
        v-if="updateStore.isDownloaded"
        :text="
          updateStore.availableVersion
            ? `Ferry v${updateStore.availableVersion} is ready. Click to restart`
            : 'Update ready. Click to restart'
        "
      >
        <button
          type="button"
          :disabled="updateStore.installing"
          :aria-label="updateStore.installing ? 'Installing update…' : 'Update ready, restart to update'"
          class="flex min-h-6 items-center gap-1 rounded bg-success/20 px-2 py-0.5 text-xs font-medium text-success transition-colors hover:bg-success/30 disabled:cursor-wait disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-primary"
          @click="updateStore.installNow()"
        >
          <UIcon
            :name="updateStore.installing ? 'i-lucide-loader-2' : 'i-lucide-arrow-up-circle'"
            class="size-3.5"
            :class="updateStore.installing ? 'animate-spin' : ''"
          />
          <span class="hidden md:inline">{{ updateStore.installing ? 'Restarting…' : 'Update ready' }}</span>
        </button>
      </UTooltip>
      <NotificationBell v-if="!ui.showActivityRail" side="bottom" />
      <span
        v-if="isBusy || updateStore.isDownloaded || !ui.showActivityRail"
        role="separator"
        aria-orientation="vertical"
        aria-hidden="true"
        class="mx-0.5 h-3.5 w-px shrink-0 bg-[var(--ui-border)]"
      />
      <FeatureTooltip tooltip-id="commandPalette">
        <button
          type="button"
          aria-label="Open command palette"
          class="ferry-pressable flex min-h-6 items-center gap-1.5 border border-[var(--ferry-panel-border)] bg-[var(--ferry-surface-recessed)] px-2.5 py-0.5 text-xs text-muted transition-colors hover:border-accented hover:bg-[var(--ferry-surface-elevated)] hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
          :class="pillTabs ? 'rounded-full' : 'rounded-md'"
          @click="commandPalette.open()"
        >
          <UIcon name="i-lucide-search" class="size-3.5" />
          <span class="hidden sm:inline">Search</span>
          <kbd class="rounded-md bg-muted px-1 py-0.5 font-mono text-3xs text-muted">Ctrl+K</kbd>
        </button>
      </FeatureTooltip>
      <UTooltip v-if="license.loaded && !license.storeBuild && !license.isPro" text="Upgrade to Ferry Pro">
        <button
          type="button"
          aria-label="Upgrade to Ferry Pro"
          data-topbar-upgrade
          class="ferry-pressable flex min-h-6 cursor-pointer items-center gap-1.5 border border-warning/50 bg-warning/15 px-2 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300 transition-colors hover:border-warning/70 hover:bg-warning/25 focus-visible:outline-2 focus-visible:outline-primary"
          :class="ui.glassUiEnabled ? 'rounded-lg' : 'rounded-md'"
          @click="upgradeDialog.open()"
        >
          <ProBadge />
          <span class="hidden lg:inline">Upgrade</span>
          <span
            v-if="holidayPromo.showBanner.value && holidayPromo.campaign.value"
            data-holiday-discount-pill
            class="rounded-full bg-emerald-700 px-1.5 py-0.25 text-3xs font-semibold tabular-nums text-white dark:bg-emerald-500/25 dark:text-emerald-300"
          >
            -{{ holidayPromo.campaign.value.percent }}%
          </span>
        </button>
      </UTooltip>
      <UTooltip
        v-else-if="license.loaded && !license.storeBuild && license.status.tier === 'trial'"
        :text="`Pro Trial active${license.status.trialDaysLeft ? `, ${license.status.trialDaysLeft}d left` : ''}. Click to upgrade`"
      >
        <button
          type="button"
          aria-label="Pro Trial status, open upgrade"
          data-topbar-trial
          class="ferry-pressable flex min-h-6 cursor-pointer items-center gap-1.5 border border-primary/35 bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary transition-colors hover:bg-primary/20 focus-visible:outline-2 focus-visible:outline-primary"
          :class="ui.glassUiEnabled ? 'rounded-lg' : 'rounded-md'"
          @click="upgradeDialog.open()"
        >
          <UIcon name="i-lucide-sparkles" class="size-3.5 shrink-0" />
          <span class="hidden lg:inline">Trial</span>
          <span v-if="license.status.trialDaysLeft" class="font-mono text-2xs tabular-nums">
            {{ license.status.trialDaysLeft }}d<span class="hidden lg:inline"> left</span>
          </span>
          <span
            v-if="holidayPromo.showBanner.value && holidayPromo.campaign.value"
            data-holiday-discount-pill
            class="rounded-full bg-emerald-700 px-1.5 py-0.25 text-3xs font-semibold tabular-nums text-white dark:bg-emerald-500/25 dark:text-emerald-300"
          >
            -{{ holidayPromo.campaign.value.percent }}%
          </span>
        </button>
      </UTooltip>
      <UTooltip v-else-if="license.loaded && !license.storeBuild" text="Ferry Pro active. Open license settings">
        <button
          type="button"
          aria-label="Ferry Pro license settings"
          data-topbar-pro
          class="ferry-pressable flex min-h-6 cursor-pointer items-center gap-1 border border-default/60 bg-default/40 px-2 py-0.5 text-xs font-medium text-muted transition-colors hover:border-accented hover:bg-default hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
          :class="ui.glassUiEnabled ? 'rounded-lg' : 'rounded-md'"
          @click="settingsDialog.open('license')"
        >
          <UIcon name="i-lucide-crown" class="size-3 shrink-0 text-warning" />
          <span class="hidden lg:inline">Pro</span>
        </button>
      </UTooltip>
      <CompanionTrigger
        v-if="!ui.showActivityRail"
        placement="header"
        :show-notice="sessions.status !== 'connected' || !companion.showInDock"
      />
      <span v-if="!ui.showActivityRail" role="separator" aria-orientation="vertical" aria-hidden="true" class="mx-0.5 h-3.5 w-px shrink-0 bg-[var(--ui-border)]" />
      <UTooltip v-if="canSaveActiveQuickConnect" text="Save as site">
        <UButton
          class="ferry-pressable"
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-bookmark-plus"
          aria-label="Save as site"
          @click="openSaveQuickSite()"
        />
      </UTooltip>
      <UTooltip v-if="!ui.showActivityRail" text="Transfer History">
        <UButton
          class="ferry-pressable"
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-history"
          aria-label="Transfer History"
          @click="historyDialog.open()"
        />
      </UTooltip>
      <UTooltip v-if="!ui.showActivityRail" text="Settings">
        <UButton
          class="ferry-pressable"
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-settings"
          aria-label="Settings"
          @click="settingsDialog.open()"
        />
      </UTooltip>
      <UTooltip v-if="isFullScreen" text="Exit full screen (F11)">
        <UButton
          class="ferry-pressable"
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-minimize-2"
          aria-label="Exit full screen"
          @click="exitFullScreen"
        />
      </UTooltip>
    </div>
    <SiteFormDialog
      v-model:open="saveQuickOpen"
      :site="null"
      :initial-values="saveQuickInitialValues"
      @saved="onQuickSiteSaved"
    />
  </header>
</template>
