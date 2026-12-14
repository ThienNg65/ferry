<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, reactive, ref } from 'vue'
import { INVOKE_CHANNELS } from '@shared/contract'
import type { Site } from '@shared/contract'
import { invoke } from '../../api'
import { useSessionsStore } from '../../stores/sessions.store'
import { useSitesStore } from '../../stores/sites.store'
import { useUiStore } from '../../stores/ui.store'
import { useNotify } from '../../composables/useNotify'
import { useConfirm } from '../../composables/useConfirm'
import { useUndoableDelete } from '../../composables/useUndoableDelete'
import { useAnimatedNumber } from '../../composables/useAnimatedNumber'
import MorphIcon from '../shell/MorphIcon.vue'
import { FERRY_INTERACTION_LIMITS } from '../../utils/motionTokens'
import { useDebouncedRef } from '../../composables/useDebouncedRef'
import { useViewportBreakpoint } from '../../composables/useViewportBreakpoint'
import { onTablistKeydown } from '../../utils/tablistKeys'
import { ENVIRONMENT_LABEL } from '../../utils/environment'
import SiteRow from './SiteRow.vue'
import FeatureTooltip from '../shell/FeatureTooltip.vue'
import { FREE_MAX_SAVED_SITES } from '@shared/license'
import { useLicenseStore } from '../../stores/license.store'
const SiteFormDialog = defineAsyncComponent(() => import('./SiteFormDialog.vue'))
const ImportSessionsDialog = defineAsyncComponent(() => import('./ImportSessionsDialog.vue'))
const ExportSshConfigDialog = defineAsyncComponent(() => import('./ExportSshConfigDialog.vue'))
import ContextMenu, { type ContextMenuItem } from '@nuxt/ui/components/ContextMenu.vue'
import type { DropdownMenuItem } from '@nuxt/ui/components/DropdownMenu.vue'

const props = withDefaults(
  defineProps<{
    variant?: 'sidebar' | 'card'
    selectedSiteId?: string | null
    singleClickConnect?: boolean
    showQuickConnectAction?: boolean
    pinned?: boolean
    showPinControls?: boolean
  }>(),
  {
    variant: 'card',
    selectedSiteId: null,
    singleClickConnect: false,
    showQuickConnectAction: false,
    pinned: false,
    showPinControls: false
  }
)

const emit = defineEmits<{
  'update:selectedSiteId': [id: string | null]
  connect: [site: Site, options?: { newTabIfBusy?: boolean; forceNewTab?: boolean }]
  disconnect: [site: Site]
  quickConnect: []
  togglePin: []
  closeSidebar: []
}>()

const sessions = useSessionsStore()
const sites = useSitesStore()
const ui = useUiStore()
const notify = useNotify()
const confirm = useConfirm()
const undoableDelete = useUndoableDelete<Site>()
const visibleSites = computed(() => sites.sites.filter((s) => !undoableDelete.pendingIds.has(s.id)))
const animatedSiteCount = useAnimatedNumber(() => visibleSites.value.length)
const { isCompact } = useViewportBreakpoint()

onMounted(() => {
  void sites.fetchSites()
})

const noSites = computed(() => !sites.loading && visibleSites.value.length === 0)
const activeTabSiteId = computed(() => sessions.activeTab?.siteId ?? null)

function isSiteOpenInTab(siteId: string): boolean {
  return sessions.tabs.some((t) => t.siteId === siteId && t.status === 'connected')
}

function isSiteConnecting(siteId: string): boolean {
  return sessions.tabs.some((t) => t.siteId === siteId && t.connecting)
}

async function onConnectSite(site: Site, options?: { newTabIfBusy?: boolean; forceNewTab?: boolean }): Promise<void> {
  emit('connect', site, options)
  if (sessions.connecting) return
  try {
    await sessions.connectToSite(site, options)
  } catch {
    // Surfaced via sessions.status/statusMessage.
  }
}

async function disconnectSite(site: Site): Promise<void> {
  emit('disconnect', site)
  const openTabs = sessions.tabs.filter((t) => t.siteId === site.id && (t.status === 'connected' || t.connecting))
  for (const tab of openTabs) {
    await sessions.disconnectTab(tab.tabId)
  }
}

const formOpen = ref(false)
const editingSite = ref<Site | null>(null)
const importOpen = ref(false)
const exportSshOpen = ref(false)
const exportSshInitialIds = ref<string[] | undefined>(undefined)
const duplicatingId = ref<string | null>(null)

function openCreateDialog(): void {
  if (sites.sites.length >= FREE_MAX_SAVED_SITES && !useLicenseStore().guard('sites_limit')) return
  editingSite.value = null
  formOpen.value = true
}

function openEditDialog(site: Site): void {
  editingSite.value = site
  formOpen.value = true
}

function openExportSshDialog(siteIds?: string[]): void {
  exportSshInitialIds.value = siteIds && siteIds.length > 0 ? [...siteIds] : undefined
  exportSshOpen.value = true
}

function onSitesListKeydown(event: KeyboardEvent): void {
  onTablistKeydown(event, !selectMode.value, true, '[data-site-row]')
}

function focusSiteRow(siteId: string | null): void {
  void nextTick(() => {
    const row = siteId ? document.querySelector<HTMLElement>(`[data-site-row][data-site-id="${siteId}"]`) : null
    if (row) {
      row.focus()
    } else {
      document.querySelector<HTMLElement>('[data-site-row]')?.focus()
    }
  })
}

async function copySiteAddress(site: Site): Promise<void> {
  try {
    await navigator.clipboard.writeText(`${site.username}@${site.host}`)
    notify.success('Copied', `${site.username}@${site.host}`, { log: false })
  } catch (e) {
    notify.error('Could not copy address', e instanceof Error ? e.message : String(e))
  }
}

async function onDuplicate(site: Site): Promise<void> {
  if (duplicatingId.value === site.id) return
  if (sites.sites.length >= FREE_MAX_SAVED_SITES && !useLicenseStore().guard('sites_limit')) return
  duplicatingId.value = site.id
  try {
    await sites.duplicateSite(site.id)
  } finally {
    duplicatingId.value = null
  }
}

async function confirmDelete(site: Site): Promise<void> {
  const hasOpenTab = sessions.tabs.some((t) => t.siteId === site.id && (t.status === 'connected' || t.connecting))
  if (!hasOpenTab) {
    const originalIndex = sites.sites.findIndex((s) => s.id === site.id)
    if (originalIndex !== -1) {
      const followingIds = sites.sites.slice(originalIndex + 1).map((s) => s.id)
      sites.sites.splice(originalIndex, 1)
      if (props.selectedSiteId === site.id) {
        emit('update:selectedSiteId', null)
        focusSiteRow(null)
      } else {
        focusSiteRow(props.selectedSiteId ?? null)
      }
      const dismissToast = notify.undo(
        'Site removed',
        site.name,
        () => {
          undoableDelete.undo(site.id)
        }
      )
      undoableDelete.scheduleDelete({
        id: site.id,
        item: site,
        originalIndex,
        dismissToast,
        commit: async () => {
          await sites.deleteSite(site.id)
          await sessions.unlinkDeletedSites([site.id])
        },
        onError: (err) => {
          notify.error('Failed to delete site', err instanceof Error ? err.message : String(err))
          void sites.fetchSites(true)
        },
        restore: (restored, idx) => {
          if (sites.sites.some((s) => s.id === restored.id)) return
          const anchorIdx = followingIds.reduce((found, id) => {
            if (found !== -1) return found
            return sites.sites.findIndex((s) => s.id === id)
          }, -1)
          const insertAt = anchorIdx !== -1 ? anchorIdx : Math.min(idx, sites.sites.length)
          sites.sites.splice(insertAt, 0, restored)
        }
      })
      return
    }
  }
  const deleted = await confirm({
    title: 'Delete site',
    body: hasOpenTab
      ? `Delete ${site.name}? Its active connection tab will be unlinked from this site. This cannot be undone.`
      : `Delete ${site.name}? This cannot be undone.`,
    confirmLabel: 'Delete',
    confirmColor: 'error',
    destructive: true,
    action: async () => {
      await sites.deleteSite(site.id)
      await sessions.unlinkDeletedSites([site.id])
    }
  })
  if (deleted) {
    if (props.selectedSiteId === site.id) {
      emit('update:selectedSiteId', null)
      focusSiteRow(null)
    } else {
      focusSiteRow(props.selectedSiteId ?? null)
    }
  }
}

function siteMenuItems(site: Site): ContextMenuItem[] {
  const connected = isSiteOpenInTab(site.id)
  const connecting = isSiteConnecting(site.id)
  const items: ContextMenuItem[] = [
    {
      label: connected || connecting ? 'Switch to tab' : 'Connect',
      icon: 'i-lucide-play',
      disabled: sessions.connecting && !connected && !connecting,
      onSelect: () => void onConnectSite(site)
    }
  ]
  if (connected || connecting) {
    items.push({
      label: 'Open in new tab',
      icon: 'i-lucide-plus-square',
      disabled: sessions.connecting,
      onSelect: () => void onConnectSite(site, { forceNewTab: true })
    })
    items.push({
      label: 'Disconnect',
      icon: 'i-lucide-unplug',
      onSelect: () => void disconnectSite(site)
    })
  }
  items.push(
    {
      label: 'Copy user@host',
      icon: 'i-lucide-clipboard-copy',
      onSelect: () => void copySiteAddress(site)
    },
    { type: 'separator' },
    {
      label: 'Duplicate',
      icon: 'i-lucide-copy',
      disabled: duplicatingId.value === site.id,
      onSelect: () => void onDuplicate(site)
    },
    { label: 'Edit', icon: 'i-lucide-pencil', onSelect: () => openEditDialog(site) },
    { label: 'Delete', icon: 'i-lucide-trash-2', color: 'error', onSelect: () => void confirmDelete(site) }
  )
  return items
}

const importExportMenuItems = computed<DropdownMenuItem[][]>(() => [
  [
    {
      label: 'Import from WinSCP / PuTTY / SSH…',
      icon: 'i-lucide-import',
      onSelect: () => {
        importOpen.value = true
      }
    },
    {
      label: 'Import sites backup (.json)…',
      icon: 'i-lucide-upload',
      onSelect: () => void onImportSitesJson()
    }
  ],
  [
    {
      label: 'Export sites backup (.json)',
      icon: 'i-lucide-download',
      disabled: sites.sites.length === 0,
      onSelect: () => void onExportSites()
    },
    {
      label: 'Export as OpenSSH config…',
      icon: 'i-lucide-file-code-2',
      disabled: sites.sites.length === 0,
      onSelect: () => openExportSshDialog()
    }
  ]
])

const selectMode = ref(false)
const selectedIds = reactive(new Set<string>())
const animatedSelectedCount = useAnimatedNumber(() => selectedIds.size)
const selectedSiteIds = selectedIds

async function onExportSites(): Promise<void> {
  if (sites.sites.length === 0) return
  try {
    const jsonStr = await invoke<string>(INVOKE_CHANNELS.sitesExport)
    const blob = new Blob([jsonStr], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'ferry-sites-backup.json'
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    notify.success('Sites exported', 'Saved to ferry-sites-backup.json')
  } catch (e) {
    notify.error('Export failed', e instanceof Error ? e.message : String(e))
  }
}

async function onImportSitesJson(): Promise<void> {
  try {
    const result = await invoke<{ imported: number; skipped: number; skippedPro: number } | null>(INVOKE_CHANNELS.sitesImportJson)
    if (!result) return
    await sites.fetchSites()
    const proNote = result.skippedPro > 0 ? `, ${result.skippedPro} skipped (jump host/proxy needs Pro)` : ''
    notify.success('Sites imported', `${result.imported} added, ${result.skipped} already saved${proNote}`)
  } catch (e) {
    notify.error('Import failed', e instanceof Error ? e.message : String(e))
  }
}

function toggleSelectMode(): void {
  selectMode.value = !selectMode.value
  emit('update:selectedSiteId', null)
  selectedIds.clear()
}

function toggleSelected(id: string, checked: boolean | 'indeterminate'): void {
  if (checked === true) selectedIds.add(id)
  else selectedIds.delete(id)
}

const searchQuery = ref('')
const { debounced: debouncedSearch } = useDebouncedRef(searchQuery, 120)
type SearchInputRef = { inputRef?: HTMLInputElement; $el?: HTMLElement }
const sidebarSearchInputRef = ref<SearchInputRef | null>(null)
const cardSearchInputRef = ref<SearchInputRef | null>(null)

function clearSearch(): void {
  searchQuery.value = ''
  void nextTick(() => {
    const field = props.variant === 'sidebar' ? sidebarSearchInputRef.value : cardSearchInputRef.value
    const target =
      field?.inputRef ??
      (field?.$el instanceof HTMLInputElement ? field.$el : field?.$el?.querySelector('input'))
    target?.focus()
  })
}

function onSearchEsc(event: KeyboardEvent): void {
  if (!searchQuery.value) return
  event.stopPropagation()
  clearSearch()
}

const filteredSites = computed(() => {
  const q = debouncedSearch.value.trim().toLowerCase()
  if (!q) return visibleSites.value
  return visibleSites.value.filter(
    (s) =>
      s.name.toLowerCase().includes(q) ||
      s.host.toLowerCase().includes(q) ||
      s.username.toLowerCase().includes(q) ||
      (s.group ?? '').toLowerCase().includes(q) ||
      (s.environment ? ENVIRONMENT_LABEL[s.environment].toLowerCase().includes(q) || s.environment.toLowerCase().includes(q) : false)
  )
})

const selectedSites = computed(() => sites.sites.filter((s) => selectedIds.has(s.id)))
const allFilteredSelected = computed(
  () => filteredSites.value.length > 0 && filteredSites.value.every((s) => selectedIds.has(s.id))
)

function toggleSelectAllFiltered(): void {
  if (allFilteredSelected.value) {
    for (const s of filteredSites.value) selectedIds.delete(s.id)
  } else {
    for (const s of filteredSites.value) selectedIds.add(s.id)
  }
}

async function openBulkDeleteConfirm(): Promise<void> {
  if (selectedIds.size === 0) return
  const targets = selectedSites.value
  const hasActive = targets.some((s) =>
    sessions.tabs.some((t) => t.siteId === s.id && (t.status === 'connected' || t.connecting))
  )
  const confirmed = await confirm({
    title: 'Delete selected sites',
    body: `${
      targets.length === 1 ? 'Delete this 1 site?' : `Delete these ${targets.length} sites?`
    }${hasActive ? ' Active connections will be unlinked.' : ''} This cannot be undone.`,
    items: targets.map((s) => `${s.name} (${s.username}@${s.host}:${s.port})`),
    confirmLabel: `Delete ${targets.length}`,
    confirmColor: 'error',
    destructive: true,
    action: async () => {
      const ids = Array.from(selectedIds)
      try {
        await sites.deleteSites(ids)
        await sessions.unlinkDeletedSites(ids)
        selectedIds.clear()
        selectMode.value = false
      } catch (e) {
        await sites.fetchSites()
        const deletedIds: string[] = []
        for (const id of Array.from(selectedIds)) {
          if (!sites.sites.some((s) => s.id === id)) {
            selectedIds.delete(id)
            deletedIds.push(id)
          }
        }
        await sessions.unlinkDeletedSites(deletedIds)
        throw e
      }
    }
  })
  if (confirmed) focusSiteRow(null)
}

interface SiteGroupSection {
  name: string | null
  sites: Site[]
}

const groupedSites = computed<SiteGroupSection[]>(() => {
  if (!filteredSites.value.some((s) => s.group)) {
    return [{ name: null, sites: filteredSites.value }]
  }
  const byGroup = new Map<string, Site[]>()
  const ungrouped: Site[] = []
  for (const site of filteredSites.value) {
    if (site.group) {
      const list = byGroup.get(site.group) ?? []
      list.push(site)
      byGroup.set(site.group, list)
    } else {
      ungrouped.push(site)
    }
  }
  const sections = Array.from(byGroup.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, list]) => ({ name, sites: list }))
  if (ungrouped.length > 0) sections.push({ name: 'Ungrouped', sites: ungrouped })
  return sections
})

function hasOpenModal(): boolean {
  return formOpen.value || importOpen.value || exportSshOpen.value
}

defineExpose({
  openEditDialog,
  onDuplicate,
  confirmDelete,
  disconnectSite,
  onConnectSite,
  focusSiteRow,
  hasOpenModal,
  duplicatingId
})
</script>

<template>
  <div v-if="variant === 'sidebar'" class="flex h-full min-h-0 flex-col">
    <div
      class="flex shrink-0 items-center justify-between gap-1.5 border-b px-3 py-2.5"
      :class="ui.glassUiEnabled ? 'border-[var(--ferry-glass-chrome-border)]' : 'border-muted'"
    >
      <div class="flex min-w-0 items-center gap-1.5">
        <h2 id="sites-heading" class="truncate text-xs font-semibold tracking-[-0.01em] text-highlighted">Sites</h2>
        <span v-if="sites.sites.length > 0" class="font-mono text-2xs tabular-nums text-muted">
          {{ Math.round(animatedSiteCount) }}
        </span>
      </div>
      <div class="flex shrink-0 items-center" :class="isCompact ? 'gap-1' : 'gap-0.5'">
        <UTooltip v-if="showQuickConnectAction" text="Quick Connect (new tab)">
          <UButton
            icon="i-lucide-plug"
            size="xs"
            variant="ghost"
            color="neutral"
            aria-label="Quick Connect"
            class="ferry-pressable" :class="isCompact ? 'min-h-11 min-w-11 justify-center' : ''"
            @click="emit('quickConnect')"
          />
        </UTooltip>
        <UTooltip v-if="sites.sites.length > 0" :text="selectMode ? 'Cancel selection' : 'Select sites'">
          <UButton
            class="ferry-pressable"
            size="xs"
            variant="ghost"
            :color="selectMode ? 'primary' : 'neutral'"
            :aria-label="selectMode ? 'Cancel selection' : 'Select sites'"
            :class="isCompact ? 'min-h-11 min-w-11 justify-center' : ''"
            @click="toggleSelectMode"
          >
            <MorphIcon :active="selectMode" from-icon="i-lucide-check-square" to-icon="i-lucide-x" icon-class="size-3.5" />
          </UButton>
        </UTooltip>
        <UDropdownMenu :items="importExportMenuItems">
          <FeatureTooltip tooltip-id="sitesImportExport">
            <UButton
              aria-label="Import or export sites"
              icon="i-lucide-folder-down"
              size="xs"
              variant="ghost"
              color="neutral"
              class="ferry-pressable" :class="isCompact ? 'min-h-11 min-w-11 justify-center' : ''"
            />
          </FeatureTooltip>
        </UDropdownMenu>
        <UTooltip text="Add site">
          <UButton
            icon="i-lucide-plus"
            size="xs"
            variant="ghost"
            color="neutral"
            aria-label="Add site"
            class="ferry-pressable" :class="isCompact ? 'min-h-11 min-w-11 justify-center' : ''"
            @click="openCreateDialog"
          />
        </UTooltip>
        <template v-if="showPinControls">
          <span
            class="mx-1 h-3.5 w-px shrink-0 border-l border-muted/70"
            aria-hidden="true"
          />
          <UTooltip :text="pinned ? 'Unpin Sites sidebar' : 'Pin Sites sidebar'">
            <UButton
              icon="i-lucide-pin"
              size="xs"
              :variant="pinned ? 'soft' : 'ghost'"
              :color="pinned ? 'primary' : 'neutral'"
              aria-label="Pin Sites sidebar"
              :aria-pressed="pinned"
              class="ferry-pressable" :class="isCompact ? 'min-h-11 min-w-11 justify-center' : ''"
              @click="emit('togglePin')"
            />
          </UTooltip>
          <UTooltip text="Close Sites sidebar (Ctrl+B)">
            <UButton
              icon="i-lucide-panel-left-close"
              size="xs"
              variant="ghost"
              color="neutral"
              aria-label="Close Sites sidebar"
              class="ferry-pressable" :class="isCompact ? 'min-h-11 min-w-11 justify-center' : ''"
              @click="emit('closeSidebar')"
            />
          </UTooltip>
        </template>
      </div>
    </div>

    <div class="flex min-h-0 flex-1 flex-col overflow-y-auto p-2">
      <div v-if="sites.loading" role="status" aria-label="Loading sites" class="flex flex-col gap-2 py-2">
        <div v-for="i in 4" :key="i" class="flex items-center gap-2.5 rounded-md px-2 py-1.5">
          <USkeleton class="size-4 shrink-0 rounded-xs" />
          <div class="flex flex-1 flex-col gap-1.5">
            <USkeleton class="h-3.5 w-32" />
            <USkeleton class="h-2.5 w-40" />
          </div>
        </div>
      </div>
      <div v-else-if="sites.error && sites.sites.length === 0" class="flex flex-col gap-3 p-2">
        <UAlert role="alert" color="error" variant="soft" title="Could not load saved sites" :description="sites.error" />
        <div class="flex justify-end">
          <UButton size="sm" variant="outline" icon="i-lucide-refresh-cw" class="ferry-pressable" :class="isCompact ? 'min-h-11 px-3' : ''" @click="sites.fetchSites()">Retry</UButton>
        </div>
      </div>
      <div v-else-if="sites.sites.length === 0" class="flex flex-1 flex-col items-center justify-center gap-3 px-3 py-6 text-center">
        <div class="rounded-full bg-muted/60 p-2.5 ring-1 ring-default/15">
          <UIcon name="i-lucide-server" class="size-4 text-muted" aria-hidden="true" />
        </div>
        <div class="space-y-1">
          <p class="text-sm font-medium text-default">No saved sites yet</p>
          <p class="text-xs text-muted">Save a server or import from WinSCP, PuTTY, or ~/.ssh/config.</p>
        </div>
        <div class="flex flex-wrap items-center justify-center gap-1.5">
          <UButton icon="i-lucide-plus" :size="isCompact ? 'sm' : 'xs'" class="ferry-pressable" :class="isCompact ? 'min-h-11 px-3' : ''" @click="openCreateDialog">Add site</UButton>
          <UButton icon="i-lucide-import" :size="isCompact ? 'sm' : 'xs'" class="ferry-pressable" :class="isCompact ? 'min-h-11 px-3' : ''" color="neutral" variant="outline" @click="importOpen = true">Import</UButton>
        </div>
      </div>
      <template v-else>
        <div role="search" class="mb-2 block shrink-0">
          <UInput
            ref="sidebarSearchInputRef"
            v-model="searchQuery"
            icon="i-lucide-search"
            placeholder="Filter sites…"
            aria-label="Search saved sites"
            autocorrect="off"
            autocapitalize="none"
            spellcheck="false"
            enterkeyhint="search"
            size="xs"
            class="w-full"
            :ui="{ trailing: 'pe-1' }"
            @keydown.esc="onSearchEsc"
          >
            <template v-if="searchQuery.length > 0" #trailing>
              <UTooltip text="Clear search">
                <UButton
                  type="button"
                  icon="i-lucide-x"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  aria-label="Clear search"
                  class="ferry-pressable" :class="isCompact ? 'min-h-11 min-w-11 justify-center' : ''"
                  @click="clearSearch"
                />
              </UTooltip>
            </template>
          </UInput>
        </div>
        <div v-if="filteredSites.length === 0" role="status" aria-live="polite" class="flex flex-col items-center gap-2 py-4 text-center">
          <p class="text-xs text-muted">No sites match "{{ debouncedSearch }}".</p>
          <UButton :size="isCompact ? 'sm' : 'xs'" :class="isCompact ? 'min-h-11 px-3' : ''" color="neutral" variant="outline" @click="clearSearch">Clear</UButton>
        </div>
        <div
          v-if="selectMode"
          class="mb-2 flex flex-wrap items-center justify-between gap-1.5 rounded-[var(--ferry-radius-control)] bg-muted px-2 py-1.5 text-xs text-default"
        >
          <div class="flex items-center gap-1.5">
            <span role="status" aria-live="polite" class="tabular-nums">{{ Math.round(animatedSelectedCount) }} selected</span>
            <UButton class="ferry-pressable"
              v-if="filteredSites.length > 0"
              :label="allFilteredSelected ? 'None' : 'All'"
              size="xs"
              color="neutral"
              variant="ghost"
              :class="isCompact ? 'min-h-11 px-3' : ''"
              @click="toggleSelectAllFiltered"
            />
          </div>
          <div class="flex items-center gap-1">
            <UTooltip text="Export SSH config">
              <UButton
                icon="i-lucide-file-code-2"
                size="xs"
                color="neutral"
                variant="soft"
                aria-label="Export SSH config"
                class="ferry-pressable" :class="isCompact ? 'min-h-11 min-w-11 justify-center' : ''"
                :disabled="selectedSiteIds.size === 0"
                @click="openExportSshDialog(Array.from(selectedSiteIds))"
              />
            </UTooltip>
            <UTooltip text="Delete selected">
              <UButton
                icon="i-lucide-trash-2"
                size="xs"
                color="error"
                variant="soft"
                aria-label="Delete selected"
                class="ferry-pressable" :class="isCompact ? 'min-h-11 min-w-11 justify-center' : ''"
                :disabled="selectedSiteIds.size === 0"
                @click="openBulkDeleteConfirm"
              />
            </UTooltip>
          </div>
        </div>
        <div
          class="flex flex-col gap-1"
          @keydown="onSitesListKeydown"
        >
          <div v-for="section in groupedSites" :key="section.name ?? ''" class="flex flex-col gap-1">
            <div v-if="section.name" class="mt-2.5 flex items-center justify-between px-2 first:mt-0">
              <h3 class="text-2xs font-medium text-muted">{{ section.name }}</h3>
              <span class="font-mono text-3xs tabular-nums text-muted">{{ section.sites.length }}</span>
            </div>
            <TransitionGroup :name="section.sites.length <= FERRY_INTERACTION_LIMITS.maxFlipListItems ? 'ferry-list' : undefined" tag="ul" class="flex flex-col gap-0.5">
              <ContextMenu v-for="site in section.sites" :key="site.id" :items="siteMenuItems(site)">
                <SiteRow
                  :class="undoableDelete.restoredIds.has(site.id) ? 'ferry-undo-highlight' : ''"
                  :site="site"
                  :selected="selectedSiteId === site.id"
                  :select-mode="selectMode"
                  :checked="selectedIds.has(site.id)"
                  :connected="isSiteOpenInTab(site.id)"
                  :connecting="isSiteConnecting(site.id)"
                  :active="activeTabSiteId === site.id"
                  :busy="duplicatingId === site.id"
                  :menu-items="siteMenuItems(site)"
                  :single-click-connect="singleClickConnect"
                  @select="emit('update:selectedSiteId', site.id)"
                  @connect="onConnectSite(site)"
                  @connect-new-tab="onConnectSite(site, { newTabIfBusy: true })"
                  @toggle="(v) => toggleSelected(site.id, v)"
                  @delete="confirmDelete(site)"
                />
              </ContextMenu>
            </TransitionGroup>
          </div>
        </div>
      </template>
    </div>

    <SiteFormDialog
      v-model:open="formOpen"
      :site="editingSite"
      @saved-and-connect="(site) => void onConnectSite(site)"
    />
    <ImportSessionsDialog v-model:open="importOpen" />
    <ExportSshConfigDialog v-model:open="exportSshOpen" :initial-site-ids="exportSshInitialIds" />
  </div>

  <UCard
    v-else
    :class="ui.glassUiEnabled ? 'ferry-glass-card' : ''"
    :ui="noSites ? { root: 'h-full flex flex-col', body: 'flex flex-1 flex-col justify-center' } : { root: 'h-full flex flex-col', body: 'flex-1 flex flex-col min-h-0' }"
  >
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <h1 id="sites-heading" class="text-base font-semibold tracking-[-0.015em] text-highlighted">Sites</h1>
          <span v-if="sites.sites.length > 0" class="font-mono text-2xs tabular-nums text-muted">
            {{ Math.round(animatedSiteCount) }}
          </span>
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <UButton
            v-if="sites.sites.length > 0"
            :label="selectMode ? 'Cancel' : 'Select'"
            size="sm"
            variant="ghost"
            color="neutral"
            class="ferry-pressable max-md:min-h-11"
            @click="toggleSelectMode"
          />
          <UDropdownMenu :items="importExportMenuItems">
            <FeatureTooltip tooltip-id="sitesImportExport">
              <UButton
                aria-label="Import or export sites"
                icon="i-lucide-folder-down"
                trailing-icon="i-lucide-chevron-down"
                size="sm"
                variant="ghost"
                color="neutral"
                class="ferry-pressable max-md:min-h-11"
              >
                <span class="sr-only sm:not-sr-only">Import / Export</span>
              </UButton>
            </FeatureTooltip>
          </UDropdownMenu>
          <UButton v-if="sites.sites.length > 0" icon="i-lucide-plus" size="sm" class="ferry-pressable max-md:min-h-11" @click="openCreateDialog">
            Add site
          </UButton>
        </div>
      </div>
    </template>

    <div v-if="sites.loading" role="status" aria-label="Loading sites" class="flex flex-col gap-2 py-2">
      <div v-for="i in 4" :key="i" class="flex items-center gap-2.5 rounded-md px-2 py-1.5">
        <USkeleton class="size-4 shrink-0 rounded-xs" />
        <div class="flex flex-1 flex-col gap-1.5">
          <USkeleton class="h-3.5 w-36" />
          <USkeleton class="h-2.5 w-48" />
        </div>
      </div>
    </div>
    <div v-else-if="sites.error && sites.sites.length === 0" class="flex flex-col gap-3 py-2">
      <UAlert role="alert" color="error" variant="soft" title="Could not load saved sites" :description="sites.error" />
      <div class="flex justify-end">
        <UButton size="sm" variant="outline" icon="i-lucide-refresh-cw" class="ferry-pressable max-md:min-h-11" @click="sites.fetchSites()">Retry</UButton>
      </div>
    </div>
    <div v-else-if="sites.sites.length === 0" class="flex flex-col items-center gap-3 py-7 text-center">
      <div class="rounded-full bg-muted/60 p-3 ring-1 ring-default/15">
        <UIcon name="i-lucide-server" class="size-8 text-muted" aria-hidden="true" />
      </div>
      <div class="space-y-1">
        <p class="text-balance text-sm font-medium text-default">No saved sites yet</p>
        <p class="text-pretty max-w-xs text-xs text-muted">
          Save a server for one-click access, import existing sessions from WinSCP, PuTTY, or ~/.ssh/config, or use Quick Connect.
        </p>
      </div>
      <div class="flex flex-wrap items-center justify-center gap-2 pt-0.5">
        <UButton icon="i-lucide-plus" size="sm" class="ferry-pressable max-md:min-h-11" @click="openCreateDialog">Add site</UButton>
        <UButton icon="i-lucide-import" size="sm" color="neutral" variant="outline" class="ferry-pressable max-md:min-h-11" @click="importOpen = true">
          Import sessions
        </UButton>
      </div>
    </div>
    <template v-else>
      <div role="search" class="mb-2.5 block">
        <UInput
          ref="cardSearchInputRef"
          v-model="searchQuery"
          icon="i-lucide-search"
          placeholder="Search sites by name, host, user, or group…"
          aria-label="Search saved sites"
          autocorrect="off"
          autocapitalize="none"
          spellcheck="false"
          enterkeyhint="search"
          size="sm"
          class="w-full"
          :ui="{ trailing: 'pe-1' }"
          @keydown.esc="onSearchEsc"
        >
          <template v-if="searchQuery.length > 0" #trailing>
            <UTooltip text="Clear search">
              <UButton
                type="button"
                icon="i-lucide-x"
                size="xs"
                color="neutral"
                variant="ghost"
                class="ferry-pressable max-md:min-h-11 max-md:min-w-11 max-md:justify-center"
                aria-label="Clear search"
                @click="clearSearch"
              />
            </UTooltip>
          </template>
        </UInput>
      </div>
      <div v-if="filteredSites.length === 0" role="status" aria-live="polite" class="flex flex-col items-center gap-2 py-4 text-center">
        <p class="text-xs text-muted">No sites match "{{ debouncedSearch }}".</p>
        <UButton size="xs" color="neutral" variant="outline" class="max-md:min-h-11 max-md:px-3" @click="clearSearch">Clear search</UButton>
      </div>
      <div
        v-if="selectMode"
        class="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-[var(--ferry-radius-control)] bg-muted px-2.5 py-1.5 text-xs text-default"
      >
        <div class="flex items-center gap-2">
          <span role="status" aria-live="polite" class="tabular-nums">{{ Math.round(animatedSelectedCount) }} selected</span>
          <UButton
            v-if="filteredSites.length > 0"
            :label="allFilteredSelected ? 'Deselect all' : 'Select all'"
            size="xs"
            color="neutral"
            variant="ghost"
            class="ferry-pressable max-md:min-h-11 max-md:px-3"
            @click="toggleSelectAllFiltered"
          />
        </div>
        <div class="flex items-center gap-1.5">
          <UButton
            label="Export SSH config"
            icon="i-lucide-file-code-2"
            size="xs"
            color="neutral"
            variant="soft"
            class="ferry-pressable max-md:min-h-11 max-md:px-3"
            :disabled="selectedSiteIds.size === 0"
            @click="openExportSshDialog(Array.from(selectedSiteIds))"
          />
          <UButton
            label="Delete selected"
            icon="i-lucide-trash-2"
            size="xs"
            color="error"
            variant="soft"
            class="ferry-pressable max-md:min-h-11 max-md:px-3"
            :disabled="selectedSiteIds.size === 0"
            @click="openBulkDeleteConfirm"
          />
        </div>
      </div>
      <div
        class="flex flex-col gap-1 pr-0.5 @[860px]:max-h-[58vh] @[860px]:overflow-y-auto"
        @keydown="onSitesListKeydown"
      >
        <div v-for="section in groupedSites" :key="section.name ?? ''" class="flex flex-col gap-1">
          <div v-if="section.name" class="mt-2.5 flex items-center justify-between px-2 first:mt-0">
            <h2 class="text-xs font-medium text-muted">{{ section.name }}</h2>
            <span class="font-mono text-3xs tabular-nums text-muted">{{ section.sites.length }}</span>
          </div>
          <TransitionGroup
            :name="filteredSites.length <= FERRY_INTERACTION_LIMITS.maxFlipListItems ? 'ferry-list' : undefined"
            tag="ul"
            class="flex flex-col gap-1"
          >
            <ContextMenu v-for="site in section.sites" :key="site.id" :items="siteMenuItems(site)">
              <SiteRow
                :site="site"
                :selected="selectedSiteId === site.id"
                :select-mode="selectMode"
                :checked="selectedIds.has(site.id)"
                :connected="isSiteOpenInTab(site.id)"
                :connecting="isSiteConnecting(site.id)"
                :active="activeTabSiteId === site.id"
                :busy="duplicatingId === site.id"
                :menu-items="siteMenuItems(site)"
                :single-click-connect="singleClickConnect"
                :class="undoableDelete.restoredIds.has(site.id) ? 'ferry-undo-highlight' : ''"
                @select="emit('update:selectedSiteId', site.id)"
                @connect="onConnectSite(site)"
                @connect-new-tab="onConnectSite(site, { newTabIfBusy: true })"
                @toggle="(v) => toggleSelected(site.id, v)"
                @delete="confirmDelete(site)"
              />
            </ContextMenu>
          </TransitionGroup>
        </div>
      </div>
    </template>

    <SiteFormDialog
      v-model:open="formOpen"
      :site="editingSite"
      @saved-and-connect="(site) => void onConnectSite(site)"
    />
    <ImportSessionsDialog v-model:open="importOpen" />
    <ExportSshConfigDialog v-model:open="exportSshOpen" :initial-site-ids="exportSshInitialIds" />
  </UCard>
</template>
