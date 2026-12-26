<script setup lang="ts">
import { isRpcTimeout, longOperationError } from '../../utils/longOperation'
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { INVOKE_CHANNELS } from '@shared/contract'
import type {
  CopyManyResult,
  FileEntry,
  FileListResult,
  LocalCopyRequest,
  RecursiveChmodScope,
  RemoteCopyRequest,
  StageDropBeginResult,
  StageDropEntryInput,
  UnzipResult
} from '@shared/contract'
import { collectDroppedEntry, recordCollectedDropEntry } from '../../utils/osDrop'
import type { CollectedDropEntry, DropCollectionState, MinimalFsEntry } from '../../utils/osDrop'
import { invoke, IpcError } from '../../api'
import { useLocalFsStore } from '../../stores/localFs.store'
import { useRemoteFsStore } from '../../stores/remoteFs.store'
import { useSessionsStore } from '../../stores/sessions.store'
import { useSitesStore } from '../../stores/sites.store'
import { formatCopiedPaths, type CopyPathMode, type SftpTargetInfo } from '../../utils/copyPath'
import { useBookmarksStore } from '../../stores/bookmarks.store'
import { useTransferQueueStore } from '../../stores/transferQueue.store'
import { useTailStreamsStore } from '../../stores/tailStreams.store'
import { UNMEASURED_PANE_WIDTH, useUiStore } from '../../stores/ui.store'
import { OPEN_REMOTE_EDITOR_EVENT, useCompanionStore } from '../../stores/companion.store'
import { useFileClipboardStore } from '../../stores/fileClipboard.store'
import { useSyncBrowsingStore } from '../../stores/syncBrowsing.store'
import { resolveConnectionFilterKey, resolveLegacyConnectionFilterKey, useFileFiltersStore } from '../../stores/fileFilters.store'
import { useDragAndDrop } from '../../composables/useDragAndDrop'
import { useNotify } from '../../composables/useNotify'
import { useIpcActivityStore } from '../../stores/ipcActivity.store'
import { useConfirm } from '../../composables/useConfirm'
import { registerPaneActions } from '../../composables/usePaneActions'
import { useDockState } from '../../composables/useDockState'
import { useViewportBreakpoint } from '../../composables/useViewportBreakpoint'
import { archiveBaseName, isArchive, isTextPreviewable } from '../../utils/fileTypes'
import { formatBytes } from '../../utils/format'
import FeatureTooltip from '../shell/FeatureTooltip.vue'
import {
  combineOsDropEntries,
  moveAndCleanupStagedDrop,
  type ResolvedOsDropEntries
} from '../../utils/stagedDrop'
import {
  composePaneEntries,
  type FileVisibilityFilter
} from '../../utils/fileVisibilityFilter'
import type { TransferIntent } from '../../composables/useTransferIntents'
import { useTransferIntents } from '../../composables/useTransferIntents'
import { usePaneKeyboard } from '../../composables/usePaneKeyboard'
import { useDebouncedRef } from '../../composables/useDebouncedRef'
import { useEditorDialog } from '../../composables/useEditorDialog'
import FileToolbar from './FileToolbar.vue'
import { useLicenseStore } from '../../stores/license.store'
import PathBreadcrumb from './PathBreadcrumb.vue'
import FileList from './FileList.vue'
import TransferConflictDialog from './TransferConflictDialog.vue'

const FilePreviewDialog = defineAsyncComponent(() => import('./FilePreviewDialog.vue'))
const ChmodDialog = defineAsyncComponent(() => import('./ChmodDialog.vue'))
const PropertiesDialog = defineAsyncComponent(() => import('./PropertiesDialog.vue'))
const SyncDialog = defineAsyncComponent(() => import('./SyncDialog.vue'))
const CompareDialog = defineAsyncComponent(() => import('./CompareDialog.vue'))
const FileDiffModal = defineAsyncComponent(() => import('./FileDiffModal.vue'))

const props = defineProps<{ side: 'local' | 'remote' }>()

const localFs = useLocalFsStore()
const remoteFs = useRemoteFsStore()
const sessions = useSessionsStore()
const license = useLicenseStore()
const companion = useCompanionStore()
const bookmarks = useBookmarksStore()
const transfers = useTransferQueueStore()
const tailStreams = useTailStreamsStore()
const ui = useUiStore()
const clipboard = useFileClipboardStore()
const syncBrowsing = useSyncBrowsingStore()
const fileFilters = useFileFiltersStore()
const { getDragPayload, clearDrag } = useDragAndDrop()
const notify = useNotify()
const confirm = useConfirm()
const {
  transferConflict,
  buildTransferIntent,
  checkAndQueueTransfers,
  enqueueIntents,
  dismissTransferConflict,
  resolveTransferConflict,
  withStartReport,
  transferEntries
} = useTransferIntents()

const store = props.side === 'local' ? localFs : remoteFs

const paneEl = ref<HTMLElement | null>(null)
const toolbarRef = ref<InstanceType<typeof FileToolbar> | null>(null)
// Feeds ui.compactHeader: the narrower pane decides the header layout for both panes.
const headerRef = ref<HTMLElement | null>(null)
let headerObserver: ResizeObserver | null = null
watch(headerRef, (el) => {
  headerObserver?.disconnect()
  headerObserver = null
  if (!el) {
    if (collapsedRail.value) ui.setPaneWidth(props.side, UNMEASURED_PANE_WIDTH)
    return
  }
  headerObserver = new ResizeObserver(([entry]) => ui.setPaneWidth(props.side, entry.contentRect.width))
  headerObserver.observe(el)
}, { flush: 'post' })
onBeforeUnmount(() => headerObserver?.disconnect())
const fileListRef = ref<InstanceType<typeof FileList> | null>(null)
const breadcrumbRef = ref<{ startEdit: () => void } | null>(null)
const showNewFolder = ref(false)
const newEntryError = ref('')
const creatingEntry = ref(false)
const newEntryKind = ref<'folder' | 'file'>('folder')
const newFolderName = ref('')
const isDropTarget = ref(false)
const filterText = ref('')
const filterExpanded = ref(false)
const showFilterInput = computed(() => filterExpanded.value || Boolean(filterText.value))
type FilterInputRef = { inputRef?: HTMLInputElement } | HTMLInputElement | null
const filterInputRef = ref<FilterInputRef>(null)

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

function clearAndCollapseFilter(restorePaneFocus = false): void {
  filterText.value = ''
  filterExpanded.value = false
  if (restorePaneFocus) {
    paneEl.value?.focus({ preventScroll: true })
  }
}
const { debounced: debouncedFilter } = useDebouncedRef(filterText, 120)
const connectionFilterKey = computed(() =>
  props.side === 'remote' ? resolveConnectionFilterKey(sessions.activeTab) : 'local'
)
const activeVisibilityFilter = computed<FileVisibilityFilter>(() =>
  props.side === 'remote'
    ? fileFilters.getFilter(connectionFilterKey.value, resolveLegacyConnectionFilterKey(sessions.activeTab))
    : fileFilters.getFilter('local')
)
const paneEntriesResult = computed(() =>
  composePaneEntries(store.entries, {
    showHidden: ui.showHidden,
    visibilityFilter: activeVisibilityFilter.value,
    searchQuery: debouncedFilter.value
  })
)
const isVisibilityFiltered = computed(() => paneEntriesResult.value.visibilityActive)
const isSearchFiltered = computed(() => paneEntriesResult.value.searchActive)
const isFiltered = computed(() => isVisibilityFiltered.value || isSearchFiltered.value)
const filteredEntries = computed(() => paneEntriesResult.value.entries)

function updateVisibilityFilter(next: FileVisibilityFilter): void {
  fileFilters.setFilter(connectionFilterKey.value, next)
}

function clearVisibilityFilter(): void {
  fileFilters.clearFilter(connectionFilterKey.value)
}

const paneSummary = computed(() => {
  const { entries: list, totalFiles, visibleFiles, visibilityActive, searchActive } = paneEntriesResult.value
  let folders = 0
  for (const e of list) {
    if (e.isDir) folders++
  }
  const parts: string[] = []
  if (folders > 0) parts.push(`${folders} ${folders === 1 ? 'folder' : 'folders'}`)
  if (visibilityActive) {
    parts.push(`${visibleFiles} of ${totalFiles} ${totalFiles === 1 ? 'file' : 'files'}`)
  } else if (visibleFiles > 0) {
    parts.push(`${visibleFiles} ${visibleFiles === 1 ? 'file' : 'files'}`)
  }
  const base = parts.length > 0 ? parts.join(', ') : '0 items'
  if (visibilityActive && searchActive) return `${base} (search active)`
  if (!visibilityActive && searchActive) return `${base} (filtered from ${store.entries.length})`
  return base
})

const visibleSelectedEntries = computed(() =>
  filteredEntries.value.filter((e) => store.selected.has(e.path))
)

const selectionSummary = computed(() => {
  const selected = visibleSelectedEntries.value
  const count = selected.length
  if (count === 0) return ''
  let bytes = 0
  for (const e of selected) {
    if (!e.isDir) {
      bytes += e.size
    }
  }
  return bytes > 0 ? `${count} selected (${formatBytes(bytes)})` : `${count} selected`
})

const previewOpen = ref(false)
const previewEntry = ref<FileEntry | null>(null)
const extractConflict = ref<{
  entry: FileEntry
  baseName: string
  suggestedName: string
  sessionId: string
  targetParentPath: string
} | null>(null)
const renamingPath = ref<string | null>(null)
let renameInFlight = false
const chmodOpen = ref(false)
const chmodTarget = ref<FileEntry | null>(null)
const propertiesOpen = ref(false)
const propertiesTarget = ref<FileEntry | null>(null)
const editorDialog = useEditorDialog()
const diffOpen = ref(false)
const diffState = ref<{ sessionId: string; localPath: string; remotePath: string } | null>(null)

/** Navigating away mid-rename would otherwise leave a stale edit box pointing at a path that's no longer listed. */
watch(
  () => [store.currentPath, props.side === 'remote' ? sessions.activeSessionId : null],
  () => {
    renamingPath.value = null
    filterText.value = ''
    filterExpanded.value = false
  }
)

/** Filtering out the row currently being renamed unmounts its input without firing blur/escape —
 * clear renamingPath so it doesn't get stuck (which would also block every pane shortcut, see onKeydown). */
watch(filteredEntries, (entries) => {
  if (renamingPath.value !== null && !entries.some((e) => e.path === renamingPath.value)) {
    renamingPath.value = null
  }
})

const { isCompact } = useViewportBreakpoint()

/** Slim always-visible rail when Local is hidden in Classic mode. Workbench hides Local completely (`0px`) and shows a header button on Remote. */
const hideCompletely = computed(() => props.side === 'local' && !ui.showLocalPane && ui.showActivityRail && !isCompact.value)
const collapsedRail = computed(() => props.side === 'local' && !ui.showLocalPane && !ui.showActivityRail && !isCompact.value)
const showBody = computed(() => props.side !== 'local' || ui.showLocalPane)
const showActiveHighlight = computed(() => ui.activePane === props.side && ui.showLocalPane && !isCompact.value)

watch(
  hideCompletely,
  (hidden) => {
    if (hidden) ui.setPaneWidth(props.side, UNMEASURED_PANE_WIDTH)
  },
  { immediate: true }
)

function onToggleLocalPaneFromHeader(): void {
  const wasShowingLocal = ui.showLocalPane
  ui.toggleLocalPane()
  const targetSide = wasShowingLocal ? 'remote' : 'local'
  void nextTick(() => {
    document.querySelector<HTMLElement>(`[data-pane="${targetSide}"]`)?.focus({ preventScroll: true })
  })
}

const canPaste = computed(
  () =>
    Boolean(store.currentPath) &&
    clipboard.canPasteInto(props.side, sessions.activeSessionId, sessions.status === 'connected')
)

function onCopyEntries(entries: FileEntry[]): void {
  if (entries.length === 0) return
  clipboard.copy(props.side, entries, props.side === 'remote' ? sessions.activeSessionId : null)
}

function onCopySelected(): void {
  onCopyEntries(visibleSelectedEntries.value)
}

const sitesStore = useSitesStore()

const activeRemoteSite = computed(() => {
  if (props.side !== 'remote' || !sessions.activeTab.siteId) return null
  return sitesStore.sites.find((s) => s.id === sessions.activeTab.siteId) ?? null
})

const sftpTargetInfo = computed<SftpTargetInfo | undefined>(() => {
  if (props.side !== 'remote') return undefined
  if (activeRemoteSite.value) {
    return {
      host: activeRemoteSite.value.host,
      port: activeRemoteSite.value.port,
      username: activeRemoteSite.value.username
    }
  }
  const qc = sessions.activeTab.quickConnectInput
  if (qc) {
    return { host: qc.host, port: qc.port, username: qc.username }
  }
  const hostLabel = sessions.activeTab.hostLabel
  if (!hostLabel) return undefined
  const atIdx = hostLabel.lastIndexOf('@')
  if (atIdx > 0) {
    return { username: hostLabel.slice(0, atIdx), host: hostLabel.slice(atIdx + 1) }
  }
  return { host: hostLabel }
})

function actionTargets(entry: FileEntry): FileEntry[] {
  return store.selected.has(entry.path) && visibleSelectedEntries.value.length > 1 ? visibleSelectedEntries.value : [entry]
}

function onCopyFromRow(entry: FileEntry): void {
  onCopyEntries(actionTargets(entry))
}

async function onCopyPath(mode: CopyPathMode, entry: FileEntry): Promise<void> {
  const targets = actionTargets(entry)
  const text = formatCopiedPaths(targets, mode, {
    sftp: sftpTargetInfo.value,
    web: {
      webBaseUrl: activeRemoteSite.value?.webBaseUrl,
      webRootPath: activeRemoteSite.value?.webRootPath
    }
  })
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    const label = targets.length > 1 ? `${targets.length} paths copied` : 'Path copied'
    notify.success(label, text, { log: false })
  } catch (e) {
    notify.error('Could not copy path', e instanceof Error ? e.message : String(e))
  }
}

async function onPaste(): Promise<void> {
  if (!canPaste.value || !clipboard.payload) return
  const { side: sourceSide, entries } = clipboard.payload
  const targetDir = store.currentPath
  const sessionId = sessions.activeSessionId
  const refreshTarget = (): Promise<void> =>
    props.side === 'local'
      ? localFs.refreshIfViewing(targetDir)
      : sessionId
        ? remoteFs.refreshSessionIfViewing(sessionId, targetDir)
        : Promise.resolve()

  try {
    if (sourceSide !== props.side) {
      if (!sessionId) return
      const intents: TransferIntent[] = []
      for (const entry of entries) {
        const intent = buildTransferIntent(sourceSide, entry, sessionId, targetDir)
        if (intent) intents.push(intent)
      }
      if (intents.length > 0) {
        await checkAndQueueTransfers(intents, store)
      }
      return
    }
    const sourcePaths = entries.map((e) => e.path)
    let res: CopyManyResult
    if (props.side === 'local') {
      const req: LocalCopyRequest = { sourcePaths, targetDir }
      res = await invoke<CopyManyResult>(INVOKE_CHANNELS.fsLocalCopy, req)
    } else {
      if (!sessionId) return
      const req: RemoteCopyRequest = { sessionId, sourcePaths, targetDir }
      res = await invoke<CopyManyResult>(INVOKE_CHANNELS.fsRemoteCopy, req)
    }
    await refreshTarget()
    if (res.copied.length > 0) {
      notify.success('Pasted', res.copied.length === 1 ? res.copied[0].targetPath : `${res.copied.length} items`)
    }
    if (res.failures.length > 0) {
      notify.error('Some items could not be copied', res.failures.map((f) => f.error).join('; '))
    }
  } catch (e) {
    await refreshTarget().catch(() => undefined)
    if (e instanceof IpcError && e.code === 'CANCELLED') {
      return
    }
    notify.error('Paste failed', longOperationError(e))
  }
}

const unregisterPaneActions = registerPaneActions(props.side, {
  selectedCount: () => visibleSelectedEntries.value.length,
  rename: () => {
    if (visibleSelectedEntries.value.length === 1) {
      const target = visibleSelectedEntries.value[0]
      const idx = filteredEntries.value.findIndex((e) => e.path === target.path)
      if (idx >= 0) {
        fileListRef.value?.scrollToIndex(idx)
        renamingPath.value = target.path
      }
    }
  },
  remove: () => void confirmDeleteEntries(visibleSelectedEntries.value),
  transfer: () => void onTransferSelected(),
  edit: () => {
    const entry = visibleSelectedEntries.value.length === 1 ? visibleSelectedEntries.value[0] : undefined
    if (entry && !entry.isDir) {
      void onEdit(entry)
    }
  },
  copy: () => onCopySelected(),
  paste: () => void onPaste(),
  canPaste: () => canPaste.value,
  newFolder: () => onMkdirClick(),
  newFile: () => onTouchClick(),
  goToPath: () => breadcrumbRef.value?.startEdit(),
  refresh: () => void store.load(store.currentPath, { forceRefresh: true }),
  bookmark: () => void onBookmarkFolder()
})
onBeforeUnmount(unregisterPaneActions)

function onNavigateDir(path: string): void {
  void syncBrowsing.openDir(props.side, path)
}

function onGoBack(): Promise<void> {
  return syncBrowsing.goBack(props.side)
}

function onGoForward(): Promise<void> {
  return syncBrowsing.goForward(props.side)
}

function onGoUp(): Promise<void> {
  return syncBrowsing.goUp(props.side)
}

const onKeydown = usePaneKeyboard({
  side: props.side,
  store,
  renamingPath,
  filterText,
  filteredEntries,
  toolbarRef,
  fileListRef,
  onTransferSelected,
  onOpen,
  confirmDeleteEntries,
  onCopySelected,
  onPaste,
  canPaste: () => canPaste.value,
  isSearchOpen: () => showFilterInput.value,
  onClearSearch: () => clearAndCollapseFilter(true),
  onGoBack,
  onGoForward,
  onGoUp
})

function onWindowKeydownFallback(event: KeyboardEvent): void {
  if (ui.activePane !== props.side || sessions.status !== 'connected' || collapsedRail.value) return
  if (event.defaultPrevented) return
  if (document.querySelector('[role="dialog"]:not([data-state="closed"]), [role="menu"]:not([data-state="closed"]), [role="listbox"]:not([data-state="closed"])')) return
  const target = event.target as HTMLElement | null
  if (target?.closest('[data-pane], .xterm, [role="menu"], [role="listbox"], [data-reka-popper-content-wrapper]')) return
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target?.isContentEditable
  ) {
    return
  }
  void onKeydown(event)
}

async function onOpenRemoteEditorEvent(event: Event): Promise<void> {
  if (props.side !== 'remote' || sessions.status !== 'connected') return
  const remotePath = (event as CustomEvent<{ remotePath?: string }>).detail?.remotePath?.trim()
  const sessionId = sessions.activeSessionId
  if (!remotePath || !sessionId) return
  try {
    const res = await invoke<{ editId: string; localTempPath: string }>(INVOKE_CHANNELS.editOpenRemote, {
      sessionId,
      path: remotePath,
      builtin: true,
      viaSudo: false
    })
    editorDialog.openFile({ editId: res.editId, localTempPath: res.localTempPath, remotePath, viaSudo: false })
  } catch (e) {
    notify.error('Could not open for editing', e instanceof Error ? e.message : String(e))
  }
}

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydownFallback)
  if (props.side === 'remote') {
    window.addEventListener(OPEN_REMOTE_EDITOR_EVENT, onOpenRemoteEditorEvent)
  }
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydownFallback)
  if (props.side === 'remote') {
    window.removeEventListener(OPEN_REMOTE_EDITOR_EVENT, onOpenRemoteEditorEvent)
  }
})

void bookmarks.ensureLoaded()

/** Saved sites retain their IDs; Quick Connect uses the port-aware endpoint key. */
const currentSiteId = computed(() =>
  props.side === 'remote'
    ? (sessions.activeTab.siteId ?? resolveConnectionFilterKey(sessions.activeTab))
    : null
)
const canBookmark = computed(
  () => props.side === 'local' || (sessions.status === 'connected' && Boolean(currentSiteId.value))
)
const currentBookmarks = computed(() => {
  if (props.side === 'local') {
    return bookmarks.localBookmarks
  }
  // The old username@host key cannot identify which SSH port owned a bookmark.
  return currentSiteId.value ? bookmarks.forSite(currentSiteId.value) : []
})

/** Last path segment, for a bookmark's default label — falls back to the whole path for a root/drive path with no separator. */
function basename(fullPath: string): string {
  const trimmed = fullPath.replace(/[/\\]+$/, '')
  const idx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return idx >= 0 && idx < trimmed.length - 1 ? trimmed.slice(idx + 1) : fullPath
}

async function onBookmarkFolder(): Promise<void> {
  const path = store.currentPath
  try {
    await bookmarks.create({
      scope: props.side,
      siteId: currentSiteId.value ?? undefined,
      path,
      label: basename(path)
    })
    notify.success('Bookmarked', path)
  } catch (e) {
    notify.error('Could not bookmark folder', e instanceof Error ? e.message : String(e))
  }
}

async function onJumpBookmark(path: string): Promise<void> {
  await syncBrowsing.openDir(props.side, path)
}

async function onRemoveBookmark(id: string): Promise<void> {
  try {
    await bookmarks.remove(id)
  } catch (e) {
    notify.error('Could not remove bookmark', e instanceof Error ? e.message : String(e))
  }
}

if (props.side === 'local') {
  onMounted(() => {
    if (!store.currentPath && !store.loading && !store.error) {
      void store.load()
    }
  })
} else {
  // One remote FilePane instance is shared by every open site tab — load lazily
  // per-session the first time a tab's session becomes active (remoteFs.store.ts
  // caches each session's listing, so switching back to an already-loaded tab
  // is instant and re-fetches nothing).
  watch(
    () => (sessions.status === 'connected' ? sessions.activeSessionId : null),
    (id) => {
      filterText.value = ''
      filterExpanded.value = false
      if (id && remoteFs.needsLoad(id)) {
        void remoteFs.loadForSession(id)
      }
    },
    { immediate: true }
  )
}

// Collapsing the rail no longer unmounts this pane, so restore the safety
// property the old v-if gave for free: close any stranded preview dialog.
watch(
  () => ui.showLocalPane,
  (visible) => {
    if (!visible && props.side === 'local') {
      previewOpen.value = false
      diffOpen.value = false
    }
  }
)

watch(
  () => [sessions.status, sessions.activeSessionId] as const,
  ([status]) => {
    if (status !== 'connected') {
      diffOpen.value = false
    }
  }
)

const transferIcon = computed(() => {
  if (sessions.status !== 'connected') {
    return undefined
  }
  return props.side === 'local' ? 'i-lucide-upload' : 'i-lucide-download'
})

const showTail = computed(() => props.side === 'remote' && sessions.status === 'connected')
const showSyncBrowsing = computed(
  () => props.side === 'local' && sessions.status === 'connected' && ui.showLocalPane && !isCompact.value
)
const canCompare = computed(() => sessions.status === 'connected' && Boolean(sessions.activeSessionId))
const syncDialogOpen = ref(false)
const compareDialogOpen = ref(false)

function onDiffWithOpposite(entry: FileEntry): void {
  if (entry.isDir || entry.symlinkBroken) return
  const sessionId = sessions.activeSessionId
  if (!sessionId || sessions.status !== 'connected') {
    notify.error('Not connected', 'Connect to a server to compare local and remote files.', { transient: true })
    return
  }
  const oppositeEntries = props.side === 'local' ? remoteFs.entries : localFs.entries
  const oppositeSelected = props.side === 'local' ? remoteFs.selected : localFs.selected
  const selectedOppositeFiles = oppositeEntries.filter(
    (e) => !e.isDir && !e.symlinkBroken && oppositeSelected.has(e.path)
  )
  const counterpart =
    selectedOppositeFiles.length === 1
      ? selectedOppositeFiles[0]
      : oppositeEntries.find((e) => !e.isDir && !e.symlinkBroken && e.name === entry.name)
  if (!counterpart) {
    notify.error(
      'No matching file in opposite pane',
      `Select a file in the opposite pane or open a folder containing "${entry.name}".`
    )
    return
  }
  diffState.value =
    props.side === 'local'
      ? { sessionId, localPath: entry.path, remotePath: counterpart.path }
      : { sessionId, localPath: counterpart.path, remotePath: entry.path }
  diffOpen.value = true
}

function onOpen(entry: FileEntry): void {
  if (entry.isDir) {
    void syncBrowsing.openDir(props.side, entry.path)
    return
  }
  previewEntry.value = entry
  previewOpen.value = true
}

function onHoverDir(path: string): void {
  if (props.side === 'remote') {
    void remoteFs.prefetchDir(path)
  }
}

/** Plain click selects only this row; Ctrl/Cmd toggles it; Shift extends from the last-clicked row. */
function onSelect(path: string, event: MouseEvent): void {
  if (event.shiftKey) {
    store.selectRange(path, filteredEntries.value)
  } else if (event.ctrlKey || event.metaKey) {
    store.toggleSelect(path)
  } else {
    store.selectOnly(path)
  }
  paneEl.value?.focus({ preventScroll: true })
}

function onMkdirClick(): void {
  newEntryKind.value = 'folder'
  newFolderName.value = ''
  newEntryError.value = ''
  showNewFolder.value = true
}

function onTouchClick(): void {
  newEntryKind.value = 'file'
  newFolderName.value = ''
  newEntryError.value = ''
  showNewFolder.value = true
}

async function submitMkdir(): Promise<void> {
  const name = newFolderName.value.trim()
  const kind = newEntryKind.value
  if (!name) {
    showNewFolder.value = false
    return
  }
  if (creatingEntry.value) return
  creatingEntry.value = true
  newEntryError.value = ''
  try {
    store.setError(null)
    await (kind === 'file' ? store.touch(name) : store.mkdir(name))
    showNewFolder.value = false
  } catch (e) {
    newEntryError.value = e instanceof Error ? e.message : String(e)
  } finally {
    creatingEntry.value = false
  }
}

async function onTransfer(entry: FileEntry): Promise<void> {
  await transferEntries(props.side, actionTargets(entry))
}

/** Toolbar "Upload/Download N selected" — enqueues every selected row (files and folders alike). */
async function onTransferSelected(): Promise<void> {
  await transferEntries(props.side, visibleSelectedEntries.value)
}

async function onTail(entry: FileEntry): Promise<void> {
  const sessionId = sessions.activeSessionId
  if (!sessionId) {
    return
  }
  const dock = useDockState()
  dock.openDock('tail')
  try {
    await tailStreams.open(sessionId, entry.path)
  } catch (e) {
    notify.error('Could not open log tail', e instanceof Error ? e.message : String(e))
  }
}

async function onEdit(entry: FileEntry): Promise<void> {
  const isLarge = entry.size > 5 * 1024 * 1024 // 5MB
  if (isArchive(entry.name) || isLarge) {
    const archive = isArchive(entry.name)
    const proceed = await confirm({
      title: archive ? 'Edit an archive?' : 'Edit a large file?',
      body: archive
        ? `${entry.name} is an archive. Editing it in a text editor can corrupt it.`
        : `${entry.name} is ${formatBytes(entry.size)}. Editing downloads the whole file first, which may take a while.`,
      confirmLabel: 'Edit anyway',
      secondaryLabel: 'Download instead',
      secondaryAction: () => transferEntries(props.side, [entry])
    })
    if (!proceed) {
      return
    }
  }
  await performEdit(entry)
}

async function performEdit(entry: FileEntry, viaSudo = false): Promise<void> {
  try {
    if (props.side === 'local') {
      if (isTextPreviewable(entry.name) && entry.size <= 5 * 1024 * 1024) {
        editorDialog.openFile({ editId: null, localTempPath: entry.path, remotePath: null })
        return
      }
      await invoke<void>(INVOKE_CHANNELS.editOpenLocal, entry.path)
      notify.success('Opened in external editor', entry.name)
      return
    }
    const sessionId = sessions.activeSessionId
    if (!sessionId) {
      return
    }
    const res = await invoke<{ editId: string; localTempPath: string }>(INVOKE_CHANNELS.editOpenRemote, { sessionId, path: entry.path, builtin: true, viaSudo })
    editorDialog.openFile({ editId: res.editId, localTempPath: res.localTempPath, remotePath: entry.path, viaSudo })
  } catch (e) {
    notify.error('Could not open for editing', e instanceof Error ? e.message : String(e))
  }
}

async function onEditAsRoot(entry: FileEntry): Promise<void> {
  await performEdit(entry, true)
}

/** First name not already present in the current remote listing — `report`, `report (1)`, `report (2)`, ... */
function firstAvailableName(base: string): string {
  const existing = new Set(remoteFs.entries.map((e) => e.name))
  if (!existing.has(base)) {
    return base
  }
  let i = 1
  while (existing.has(`${base} (${i})`)) {
    i += 1
  }
  return `${base} (${i})`
}

/** First archive name not already present in `store`'s current listing — `report.zip`, `report (1).zip`, ... */
function firstAvailableZipName(baseZipName: string): string {
  const existing = new Set(store.entries.map((e) => e.name))
  if (!existing.has(baseZipName)) {
    return baseZipName
  }
  const dot = baseZipName.lastIndexOf('.')
  const stem = dot > 0 ? baseZipName.slice(0, dot) : baseZipName
  const ext = dot > 0 ? baseZipName.slice(dot) : ''
  let i = 1
  while (existing.has(`${stem} (${i})${ext}`)) {
    i += 1
  }
  return `${stem} (${i})${ext}`
}

/** Zips `entry` in place (same directory), local or remote depending on this pane's side — no download/upload round-trip. */
async function onCompress(entry: FileEntry): Promise<void> {
  const zipName = firstAvailableZipName(`${entry.name}.zip`)
  try {
    if (props.side === 'local') {
      const targetDir = localFs.currentPath
      const sep = targetDir.includes('\\') ? '\\' : '/'
      await invoke<void>(INVOKE_CHANNELS.archiveCompressLocal, {
        sourcePath: entry.path,
        destPath: `${targetDir.replace(/[/\\]+$/, '')}${sep}${zipName}`
      })
      await localFs.refreshIfViewing(targetDir)
    } else {
      const sessionId = sessions.activeSessionId
      if (!sessionId) {
        return
      }
      const targetDir = remoteFs.currentPath
      await invoke<UnzipResult>(INVOKE_CHANNELS.archiveCompressRemote, {
        sessionId,
        sourcePath: entry.path,
        destPath: `${targetDir.replace(/\/$/, '')}/${zipName}`
      })
      await remoteFs.refreshSessionIfViewing(sessionId, targetDir)
    }
    notify.success('Compressed', `${entry.name} → ${zipName}`)
  } catch (e) {
    notify.error('Compress failed', longOperationError(e))
  }
}

async function performExtract(
  entry: FileEntry,
  folderName: string,
  sessionId: string,
  targetParentPath: string
): Promise<void> {
  try {
    await invoke<UnzipResult>(INVOKE_CHANNELS.unzipRun, {
      sessionId,
      archivePath: entry.path,
      targetDir: `${targetParentPath.replace(/\/$/, '')}/${folderName}`
    })
    await remoteFs.refreshSessionIfViewing(sessionId, targetParentPath)
    notify.success('Extracted', `${entry.name} → ${folderName}`)
  } catch (e) {
    const message = longOperationError(e)
    if (sessions.activeSessionId === sessionId) {
      remoteFs.setError(message)
    }
    notify.error('Extract failed', message)
  }
}

/** Extracts into a folder named after the archive (not the current directory) — prompts if that folder already exists. */
async function onExtract(entry: FileEntry): Promise<void> {
  const sessionId = sessions.activeSessionId
  if (!sessionId) {
    return
  }
  const targetParentPath = remoteFs.currentPath
  const baseName = archiveBaseName(entry.name)
  const exists = remoteFs.entries.some((e) => e.name === baseName)
  if (!exists) {
    await performExtract(entry, baseName, sessionId, targetParentPath)
    return
  }
  extractConflict.value = {
    entry,
    baseName,
    suggestedName: firstAvailableName(baseName),
    sessionId,
    targetParentPath
  }
}

async function resolveExtractConflict(choice: 'overwrite' | 'newFolder'): Promise<void> {
  const conflict = extractConflict.value
  if (!conflict) {
    return
  }
  extractConflict.value = null
  await performExtract(
    conflict.entry,
    choice === 'overwrite' ? conflict.baseName : conflict.suggestedName,
    conflict.sessionId,
    conflict.targetParentPath
  )
}

/** True for a native OS drag (from Explorer/Finder, or from a local row's native drag — see FileRow.vue) — never for our in-app pane-to-pane drag, which only ever carries `text/plain`. */
function isOsFileDrag(event: DragEvent): boolean {
  return Boolean(event.dataTransfer?.types.includes('Files'))
}

function onDragOver(event: DragEvent): void {
  if (isOsFileDrag(event)) {
    if (props.side === 'remote' && sessions.status === 'connected') {
      event.preventDefault()
      isDropTarget.value = true
    }
    return
  }
  const payload = getDragPayload()
  if (payload && payload.side !== props.side && sessions.status === 'connected') {
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    isDropTarget.value = true
  }
}

function onDragLeave(): void {
  isDropTarget.value = false
}

const MAX_STAGE_DROP_BYTES = 16 * 1024 * 1024
const STAGE_STREAM_CONCURRENCY = 4
const LARGE_DROP_BUSY_BYTES = 32 * 1024 * 1024

function dedupRelativeName(rawName: string, seen: Set<string>): string {
  const key = rawName.toLowerCase()
  if (!seen.has(key)) {
    seen.add(key)
    return rawName
  }
  const dot = rawName.lastIndexOf('.')
  const stem = dot > 0 ? rawName.slice(0, dot) : rawName
  const ext = dot > 0 ? rawName.slice(dot) : ''
  let n = 2
  while (seen.has(`${stem} (${n})${ext}`.toLowerCase())) {
    n += 1
  }
  const unique = `${stem} (${n})${ext}`
  seen.add(unique.toLowerCase())
  return unique
}

async function stageCollectedEntriesStreaming(
  collected: CollectedDropEntry[],
  totalBytes: number,
  stageDroppedFile: NonNullable<Window['api']['stageDroppedFile']>
): Promise<FileEntry[]> {
  const dirs = collected.filter((e) => e.isDir).map((e) => e.relativePath)
  const files = collected.filter((e): e is CollectedDropEntry & { file: File } => !e.isDir && Boolean(e.file))
  const { stageId } = await invoke<StageDropBeginResult>(INVOKE_CHANNELS.fsLocalStageDropBegin, { dirs })
  const ipcActivity = useIpcActivityStore()
  const stagingToken = totalBytes > LARGE_DROP_BUSY_BYTES ? ipcActivity.beginStagingDrop(totalBytes) : null

  const controller = new AbortController()
  let firstError: unknown = null
  try {
    let cursor = 0
    const workerCount = Math.min(STAGE_STREAM_CONCURRENCY, files.length)
    const workers = Array.from({ length: workerCount }, async () => {
      while (!controller.signal.aborted && cursor < files.length) {
        const item = files[cursor++]
        try {
          await stageDroppedFile(stageId, item.relativePath, item.file, item.modifiedAt, controller.signal)
        } catch (err) {
          if (firstError === null) {
            firstError = err
            controller.abort()
          }
          throw err
        }
      }
    })
    await Promise.allSettled(workers)
    if (firstError !== null) {
      throw firstError
    }
    return await invoke<FileEntry[]>(INVOKE_CHANNELS.fsLocalStageDropFinish, { stageId })
  } catch (err) {
    await invoke<void>(INVOKE_CHANNELS.fsLocalStageDropAbort, { stageId }).catch(() => undefined)
    throw err
  } finally {
    if (stagingToken !== null) ipcActivity.endStagingDrop(stagingToken)
  }
}

/**
 * Resolves external OS drops to real local `FileEntry` items, streaming dropped
 * files/folders over authenticated localhost HTTP when WebView2 hides host paths.
 */
async function resolveOsDroppedEntries(dataTransfer: DataTransfer): Promise<ResolvedOsDropEntries> {
  const direct: FileEntry[] = []
  const unresolved: Array<{ file: File; fsEntry: MinimalFsEntry | null }> = []

  // Snapshot DataTransferItemList synchronously before any await clears it.
  for (const item of dataTransfer.items) {
    if (item.kind !== 'file') continue
    const file = item.getAsFile()
    if (!file) continue
    const fsEntry = (item.webkitGetAsEntry?.() as MinimalFsEntry | null) ?? null
    const localPath = window.api.getPathForFile(file)
    if (localPath) {
      direct.push({
        name: file.name,
        path: localPath,
        isDir: fsEntry?.isDirectory ?? false,
        size: file.size,
        modifiedAt: new Date(file.lastModified).toISOString(),
        isSymlink: false
      })
    } else {
      unresolved.push({ file, fsEntry })
    }
  }

  if (unresolved.length === 0) {
    return combineOsDropEntries(direct, [])
  }

  const collected: CollectedDropEntry[] = []
  const seenTopNames = new Set<string>()
  const state: DropCollectionState = { entryCount: 0, totalBytes: 0 }
  for (const { file, fsEntry } of unresolved) {
    if (fsEntry) {
      const topName = dedupRelativeName(fsEntry.name, seenTopNames)
      await collectDroppedEntry(fsEntry, topName, collected, state)
    } else {
      recordCollectedDropEntry(state, 0)
      state.totalBytes += file.size
      collected.push({
        relativePath: dedupRelativeName(file.name, seenTopNames),
        isDir: false,
        file,
        modifiedAt: new Date(file.lastModified).toISOString()
      })
    }
  }

  if (collected.length === 0) {
    return combineOsDropEntries(direct, [])
  }

  const streamUpload = window.api.stageDroppedFile
  if (streamUpload) {
    const staged = await stageCollectedEntriesStreaming(collected, state.totalBytes, streamUpload)
    return combineOsDropEntries(direct, staged)
  }

  if (state.totalBytes > MAX_STAGE_DROP_BYTES) {
    throw new Error('Dropped files exceed 16 MB WebView drop limit. Use the Local pane for larger transfers.')
  }
  const stageInputs: StageDropEntryInput[] = await Promise.all(
    collected.map(async (item) => ({
      relativePath: item.relativePath,
      isDir: item.isDir,
      ...(item.isDir || !item.file ? {} : { data: new Uint8Array(await item.file.arrayBuffer()) }),
      modifiedAt: item.modifiedAt
    }))
  )
  const staged = await invoke<FileEntry[]>(INVOKE_CHANNELS.fsLocalStageDrop, { entries: stageInputs })
  return combineOsDropEntries(direct, staged)
}

/** Uploads every file/folder dropped from the OS straight into the remote pane's current directory. */
async function onOsDrop(event: DragEvent): Promise<void> {
  const sessionId = sessions.activeSessionId
  if (!sessionId || !event.dataTransfer) return
  let stagedPaths: ReadonlySet<string> = new Set()
  let handedOffToQueue = false
  try {
    const resolved = await resolveOsDroppedEntries(event.dataTransfer)
    stagedPaths = resolved.stagedPaths
    const intents: TransferIntent[] = []
    const unusedStagedPaths: string[] = []
    for (const entry of resolved.entries) {
      const intent = buildTransferIntent('local', entry, sessionId)
      if (intent) {
        intent.staged = stagedPaths.has(entry.path)
        intents.push(intent)
      } else if (stagedPaths.has(entry.path)) {
        unusedStagedPaths.push(entry.path)
      }
    }
    if (unusedStagedPaths.length > 0) {
      await invoke<void>(INVOKE_CHANNELS.fsLocalCleanupStagedDrop, { paths: unusedStagedPaths }).catch(() => undefined)
    }
    if (intents.length > 0) {
      handedOffToQueue = true
      await checkAndQueueTransfers(intents, remoteFs)
    }
  } catch (e) {
    if (!handedOffToQueue && stagedPaths.size > 0) {
      await invoke<void>(INVOKE_CHANNELS.fsLocalCleanupStagedDrop, { paths: [...stagedPaths] }).catch(() => undefined)
    }
    notify.error('External file drop failed', e instanceof Error ? e.message : String(e))
  }
}

async function onDrop(event: DragEvent): Promise<void> {
  event.preventDefault()
  isDropTarget.value = false
  if (isOsFileDrag(event)) {
    await onOsDrop(event)
    return
  }
  const payload = getDragPayload()
  clearDrag()
  if (!payload || payload.side === props.side) {
    return
  }
  await transferEntries(payload.side, payload.entries)
}

function pathInside(folder: FileEntry, name: string): string {
  const sep = folder.path.includes('\\') ? '\\' : '/'
  return `${folder.path.replace(/[/\\]$/, '')}${sep}${name}`
}

async function moveInto(folder: FileEntry, fromPath: string, name: string, sessionId = sessions.activeSessionId): Promise<boolean> {
  if (fromPath === folder.path || name === '' || name.includes('/') || name.includes('\\')) return false
  const toPath = pathInside(folder, name)
  if (props.side === 'remote') {
    await invoke<void>(INVOKE_CHANNELS.fsRemoteRename, sessionId, fromPath, toPath, false)
  } else {
    const listing = await invoke<FileListResult>(INVOKE_CHANNELS.fsLocalList, folder.path)
    if (listing.entries.some((e) => e.name.toLowerCase() === name.toLowerCase())) {
      throw new Error(`"${name}" already exists in ${folder.name}`)
    }
    await invoke<void>(INVOKE_CHANNELS.fsLocalRename, fromPath, toPath)
  }
  return true
}

async function movePaneItems(folder: FileEntry, entries: FileEntry[]): Promise<void> {
  if (entries.some((entry) => entry.path === folder.path)) {
    if (entries.length > 1) notify.error('Move failed', `"${folder.name}" is part of the selection.`, { transient: true })
    return
  }
  const remote = props.side === 'remote'
  const sessionId = sessions.activeSessionId
  if (remote && !sessionId) return
  const sourceDir = store.currentPath

  const refresh = async (): Promise<void> => {
    for (const dir of [sourceDir, folder.path]) {
      if (remote) await remoteFs.refreshSessionIfViewing(sessionId!, dir)
      else await localFs.refreshIfViewing(dir)
    }
  }

  const each = async (items: FileEntry[], step: (entry: FileEntry) => Promise<unknown>) => {
    const done: FileEntry[] = []
    const failures: string[] = []
    for (const entry of items) {
      try {
        if ((await step(entry)) !== false) done.push(entry)
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e)
        failures.push(items.length > 1 ? `${entry.name}: ${message}` : message)
      }
    }
    return { done, failures }
  }

  const undo = async (moved: FileEntry[]): Promise<void> => {
    const { failures } = await each(moved, (entry) => {
      const from = pathInside(folder, entry.name)
      return remote
        ? invoke<void>(INVOKE_CHANNELS.fsRemoteRename, sessionId, from, entry.path, false)
        : invoke<void>(INVOKE_CHANNELS.fsLocalRename, from, entry.path, false)
    })
    if (failures.length) {
      notify.error(`${failures.length} of ${moved.length} items could not be moved back`, failures.join('; '))
    }
    await refresh()
  }

  const move = async (): Promise<void> => {
    const { done, failures } = await each(entries, (entry) => moveInto(folder, entry.path, entry.name, sessionId))
    if (failures.length) {
      notify.error(
        entries.length === 1 ? 'Move failed' : `${failures.length} of ${entries.length} items could not be moved`,
        failures.join('; ')
      )
    }
    if (!done.length) return
    notify.success(`Moved ${done.length === 1 ? done[0].name : `${done.length} items`} to ${folder.name}/`, undefined, {
      action: remote && companion.isProd ? undefined : { label: 'Undo', onClick: () => void undo(done) }
    })
    await refresh()
  }

  if (remote && companion.isProd) {
    const what = entries.length === 1 ? entries[0].name : `${entries.length} items`
    await confirm({
      title: `Move ${what} to ${folder.name}/?`,
      prodWarning: `Connected to ${companion.prodSiteLabel}. Moving files on Production takes effect at once.`,
      body: `Move into ${folder.path}.`,
      items: entries.map((entry) => entry.path),
      confirmLabel: 'Move',
      action: move
    })
    return
  }
  await move()
}

async function queueIntoFolder(folder: FileEntry, intents: TransferIntent[], sessionId: string, onQueued?: () => void): Promise<void> {
  if (intents.length === 0) return
  let targetEntries: FileEntry[] = []
  try {
    const listing =
      props.side === 'remote'
        ? await invoke<FileListResult>(INVOKE_CHANNELS.fsRemoteList, sessionId, folder.path, true)
        : await invoke<FileListResult>(INVOKE_CHANNELS.fsLocalList, folder.path)
    targetEntries = listing.entries
  } catch (e) {
    if (!(e instanceof IpcError && e.code === 'NOT_FOUND')) {
      const stagedPaths = intents
        .filter((i) => i.direction === 'upload' && i.staged === true)
        .map((i) => i.localPath)
      if (stagedPaths.length > 0) {
        await invoke<void>(INVOKE_CHANNELS.fsLocalCleanupStagedDrop, { paths: stagedPaths }).catch(() => undefined)
      }
      throw e
    }
  }
  await checkAndQueueTransfers(intents, { entries: targetEntries }, onQueued)
}

async function onDropOnFolder(folder: FileEntry, event: DragEvent): Promise<void> {
  isDropTarget.value = false
  const sessionId = sessions.activeSessionId
  let moved = false
  let cleanupFailed = false
  let stagedToCleanupOnError: string[] = []
  try {
    if (isOsFileDrag(event) && event.dataTransfer) {
      const { entries, stagedPaths } = await resolveOsDroppedEntries(event.dataTransfer)
      stagedToCleanupOnError = [...stagedPaths]
      const intents: TransferIntent[] = []
      const unusedStagedPaths: string[] = []
      for (const entry of entries) {
        if (props.side === 'local') {
          stagedToCleanupOnError = stagedToCleanupOnError.filter((p) => p !== entry.path)
          let didMove = false
          const result = await moveAndCleanupStagedDrop(
            entry.path,
            stagedPaths,
            async () => {
              didMove = await moveInto(folder, entry.path, entry.name)
              return didMove
            },
            (stagedPath) => invoke<void>(INVOKE_CHANNELS.fsLocalCleanupStagedDrop, { paths: [stagedPath] })
          )
          if (didMove) moved = true
          if (result.cleanupError !== null) cleanupFailed = true
        } else if (sessionId) {
          const intent = buildTransferIntent('local', entry, sessionId, folder.path)
          if (intent) {
            intent.staged = stagedPaths.has(entry.path)
            intents.push(intent)
          } else if (stagedPaths.has(entry.path)) {
            unusedStagedPaths.push(entry.path)
            stagedToCleanupOnError = stagedToCleanupOnError.filter((p) => p !== entry.path)
          }
        } else if (stagedPaths.has(entry.path)) {
          unusedStagedPaths.push(entry.path)
          stagedToCleanupOnError = stagedToCleanupOnError.filter((p) => p !== entry.path)
        }
      }
      if (unusedStagedPaths.length > 0) {
        await invoke<void>(INVOKE_CHANNELS.fsLocalCleanupStagedDrop, { paths: unusedStagedPaths }).catch(() => undefined)
      }
      if (intents.length > 0 && sessionId) {
        stagedToCleanupOnError = []
        await queueIntoFolder(folder, intents, sessionId)
      }
      if (moved) await store.load(store.currentPath, { forceRefresh: true })
      if (cleanupFailed) {
        notify.error('Temporary drop cleanup failed', 'The item was moved, but its temporary staging folder could not be removed.')
      }
      return
    }
    const payload = getDragPayload()
    clearDrag()
    if (!payload) return
    if (payload.side === props.side) {
      await movePaneItems(folder, payload.entries)
    } else if (sessionId) {
      const intents: TransferIntent[] = []
      for (const entry of payload.entries) {
        const intent = buildTransferIntent(payload.side, entry, sessionId, folder.path)
        if (intent) intents.push(intent)
      }
      await withStartReport(intents.length, (onQueued) => queueIntoFolder(folder, intents, sessionId, onQueued))
    }
  } catch (e) {
    if (stagedToCleanupOnError.length > 0) {
      await invoke<void>(INVOKE_CHANNELS.fsLocalCleanupStagedDrop, { paths: stagedToCleanupOnError }).catch(() => undefined)
    }
    if (moved) {
      await store.load(store.currentPath, { forceRefresh: true }).catch(() => undefined)
    }
    notify.error('Move failed', e instanceof Error ? e.message : String(e))
    if (cleanupFailed) {
      notify.error('Temporary drop cleanup failed', 'The item was moved, but its temporary staging folder could not be removed.')
    }
  }
}

async function onRename(entry: FileEntry, newName: string): Promise<void> {
  if (renameInFlight || renamingPath.value !== entry.path) return
  const target = { ...entry }
  const local = props.side === 'local'
  const windows = local && (/^[A-Za-z]:/.test(entry.path) || entry.path.startsWith('\\\\'))
  if (!newName.trim() || newName === '.' || newName === '..' || /[/\\]/.test(newName) || newName.includes('\0')) {
    notify.error('Enter a single file or folder name', 'Use a name without path separators.', { transient: true })
    return
  }
  if (windows && (/[<>:"|?*\x00-\x1f]|[. ]$/.test(newName) ||
    /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(newName))) {
    notify.error(
      'Invalid Windows filename',
      'Choose a name without reserved characters, device names, or a trailing space or period.',
      { transient: true }
    )
    return
  }

  const sessionId = sessions.activeSessionId
  const rename = (replace: boolean): Promise<void> => {
    if (renamingPath.value !== target.path) throw new Error('Select the item and start the rename again.')
    if (local) return localFs.rename(target, newName, replace)
    if (!sessionId || sessions.activeSessionId !== sessionId || sessions.status !== 'connected') {
      throw new Error('Return to the original server and start the rename again.')
    }
    return remoteFs.rename(target, newName, replace, sessionId)
  }

  renameInFlight = true
  try {
    try {
      await rename(false)
    } catch (e) {
      if (!(e instanceof IpcError) || e.code !== 'ALREADY_EXISTS') throw e
      const destination = target.path.slice(0, target.path.length - target.name.length) + newName
      const replaced = await confirm({
        title: 'Replace existing item?',
        prodWarning:
          !local && companion.isProd
            ? `Connected to ${companion.prodSiteLabel}. Replacing an existing file on Production cannot be undone.`
            : undefined,
        body: 'Renaming will replace the item at this path.',
        items: [destination],
        confirmLabel: 'Replace',
        confirmColor: 'error',
        destructive: true,
        action: () => rename(true)
      })
      if (!replaced) return
    }
    if (renamingPath.value === target.path && (local || sessions.activeSessionId === sessionId)) {
      renamingPath.value = null
      paneEl.value?.focus()
    }
  } catch (e) {
    notify.error('Rename failed', e instanceof Error ? e.message : String(e))
  } finally {
    renameInFlight = false
  }
}

function onCancelRename(): void {
  renamingPath.value = null
}

/** Triggered from a row's context menu — renames that row regardless of the current selection. */
function onStartRename(entry: FileEntry): void {
  store.selectOnly(entry.path)
  renamingPath.value = entry.path
}

/** Context-menu/hover-icon delete on a row that's part of a larger multi-selection removes the whole
 * selection (matching the keyboard Delete path); otherwise it removes just that one row. Unlike the
 * keyboard shortcut, this path always confirms first — it's a deliberate click, not a fast-path key. */
function onRemoveEntry(entry: FileEntry): void {
  void confirmDeleteEntries(actionTargets(entry))
}

async function confirmDeleteEntries(entries: FileEntry[]): Promise<void> {
  if (entries.length === 0) return
  const targets = entries.map((entry) => ({ ...entry }))
  const single = targets.length === 1 ? targets[0] : null
  const sessionId = props.side === 'remote' ? sessions.activeSessionId : null
  if (props.side === 'remote' && !sessionId) return
  const server = sessionId ? sessions.activeTab.hostLabel || sessions.activeTab.label : null
  await confirm({
    title: 'Delete',
    prodWarning:
      sessionId && companion.isProd
        ? `Connected to ${companion.prodSiteLabel}. Double-check remote paths before deleting from Production.`
        : undefined,
    body: single
      ? `Delete this ${single.isDir ? 'folder and everything inside it' : 'item'}${server ? ` on ${server}` : ''}? This cannot be undone.`
      : `Delete these ${targets.length} items${server ? ` on ${server}` : ''}? This cannot be undone.`,
    items: targets.map((entry) => entry.path),
    confirmLabel: 'Delete',
    confirmColor: 'error',
    destructive: true,
    action: async () => {
      try {
        if (sessionId) {
          if (!sessions.tabs.some((tab) => tab.sessionId === sessionId && tab.status === 'connected')) {
            throw new Error('The original server connection ended. Reconnect and select the items again.')
          }
          if (single) await remoteFs.remove(single, sessionId)
          else await remoteFs.removeMany(targets, sessionId)
        } else if (single) {
          await localFs.remove(single)
        } else {
          await localFs.removeMany(targets)
        }
      } catch (e) {
        throw isRpcTimeout(e) ? new Error(longOperationError(e)) : e
      }
    }
  })
}

function onOpenProperties(entry: FileEntry): void {
  propertiesTarget.value = entry
  propertiesOpen.value = true
}

function onOpenChmod(entry: FileEntry): void {
  chmodTarget.value = entry
  chmodOpen.value = true
}

async function onSubmitChmod(entry: FileEntry, mode: string, extras: { recursive: boolean; recursiveScope: RecursiveChmodScope; owner: string; group: string }): Promise<void> {
  try {
    if (extras.recursive || extras.owner || extras.group) {
      await remoteFs.admin(entry, { mode, ...extras })
    } else {
      await remoteFs.chmod(entry, mode)
    }
  } catch (e) {
    notify.error('Could not change permissions', e instanceof Error ? e.message : String(e))
  }
}
</script>

<template>
  <div
    ref="paneEl"
    v-show="!hideCompletely"
    class="flex h-full flex-col overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
    :class="[
      collapsedRail ? 'w-9 shrink-0' : side === 'local' ? 'min-w-0' : 'min-w-0 flex-1',
      !isCompact && !collapsedRail && ui.showActivityRail
        ? ['ferry-panel', showActiveHighlight ? 'ferry-panel-active' : '']
        : [
            'border-r last:border-r-0',
            ui.glassUiEnabled ? 'bg-transparent border-[var(--ferry-glass-chrome-border)]' : 'border-muted'
          ],
      isDropTarget ? 'bg-primary/5 ring-2 ring-primary ring-inset' : ''
    ]"
    tabindex="0"
    :data-pane="side"
    @focusin="ui.activePane = side"
    @pointerdown="ui.activePane = side"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
    @keydown="onKeydown"
  >
    <button
      v-if="collapsedRail"
      type="button"
      aria-label="Show Local pane"
      title="Show Local pane"
      class="flex h-full w-full flex-col items-center gap-3 py-2.5 text-muted transition-colors hover:bg-muted hover:text-highlighted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
      :class="ui.glassUiEnabled ? 'ferry-glass-chrome' : 'bg-muted/40'"
      @click="onToggleLocalPaneFromHeader()"
    >
      <UIcon name="i-lucide-panel-left-open" class="size-4 shrink-0" />
      <span class="select-none text-3xs font-semibold uppercase tracking-widest [writing-mode:vertical-rl] rotate-180">
        Local
      </span>
    </button>
    <template v-else>
      <div
        ref="headerRef"
        role="toolbar"
        :aria-label="`${side === 'local' ? 'Local' : 'Remote'} file actions`"
        class="@container grid min-h-9 min-w-0 shrink-0 items-center border-b border-[var(--ferry-panel-border)] px-2.5 py-1.5"
        :class="[
          ui.compactHeader
            ? 'grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1.5'
            : 'grid-cols-[auto_minmax(0,1fr)_auto] gap-x-2',
          !isCompact && ui.showActivityRail
            ? (showActiveHighlight ? 'bg-primary/[0.04]' : 'bg-transparent')
            : ui.glassUiEnabled
              ? 'ferry-glass-chrome'
              : ui.activePane === side
                ? 'bg-elevated'
                : 'bg-default'
        ]"
      >
        <div
          class="flex shrink-0 items-center gap-1"
          :class="ui.compactHeader ? 'row-start-2 col-start-1' : 'col-start-1'"
        >
          <FeatureTooltip
            v-if="side === 'remote' && !ui.showLocalPane && ui.showActivityRail && !isCompact"
            tooltip-id="showLocalPane"
          >
            <UButton
              class="ferry-pressable"
              icon="i-lucide-panel-left-open"
              color="neutral"
              variant="ghost"
              size="xs"
              aria-label="Show Local pane"
              @click="onToggleLocalPaneFromHeader()"
            />
          </FeatureTooltip>
          <UTooltip v-if="side === 'local'" text="Hide Local pane">
            <UButton
              class="ferry-pressable"
              icon="i-lucide-panel-left-close"
              color="neutral"
              variant="ghost"
              size="xs"
              aria-label="Hide Local pane"
              @click="onToggleLocalPaneFromHeader()"
            />
          </UTooltip>
          <div role="group" aria-label="Navigation" class="flex shrink-0 items-center gap-0.5">
            <UTooltip text="Back (Alt+Left)">
              <UButton class="ferry-pressable" icon="i-lucide-arrow-left" color="neutral" variant="ghost" size="xs" aria-label="Back" :disabled="!store.canGoBack" @click="onGoBack()" />
            </UTooltip>
            <UTooltip text="Forward (Alt+Right)">
              <UButton class="ferry-pressable" icon="i-lucide-arrow-right" color="neutral" variant="ghost" size="xs" aria-label="Forward" :disabled="!store.canGoForward" @click="onGoForward()" />
            </UTooltip>
            <UTooltip text="Go up one level (Backspace)">
              <UButton class="ferry-pressable" icon="i-lucide-arrow-up" color="neutral" variant="ghost" size="xs" aria-label="Go up one level" @click="onGoUp()" />
            </UTooltip>
            <UTooltip text="Refresh (Ctrl+R)">
              <UButton
                class="ferry-pressable"
                icon="i-lucide-refresh-cw"
                color="neutral"
                variant="ghost"
                size="xs"
                aria-label="Refresh"
                :ui="{ leadingIcon: store.loading ? 'animate-spin' : '' }"
                @click="store.load(store.currentPath, { forceRefresh: true })"
              />
            </UTooltip>
          </div>
        </div>
        <div
          class="flex h-7 min-w-0 items-center gap-1.5 rounded-[var(--ferry-radius-control)] border border-[var(--ferry-panel-border)] bg-[var(--ferry-surface-recessed)] pl-2 pr-1 transition-colors hover:bg-[var(--ui-bg)]/60 focus-within:border-[var(--ui-primary)]/50 focus-within:bg-[var(--ui-bg)]"
          :class="ui.compactHeader ? 'row-start-1 col-span-full' : 'col-start-2'"
        >
          <UIcon
            :name="side === 'local' ? 'i-lucide-monitor' : 'i-lucide-server'"
            class="size-3.5 shrink-0"
            :class="showActiveHighlight || (!ui.showLocalPane && side === 'remote') ? 'text-primary' : 'text-muted'"
            :title="side === 'local' ? 'Local' : 'Remote'"
          />
          <PathBreadcrumb ref="breadcrumbRef" :path="store.currentPath" @navigate="onNavigateDir" />
        </div>
        <FileToolbar
          ref="toolbarRef"
          :side="side"
          :selected-count="visibleSelectedEntries.length"
          :transfer-icon="transferIcon"
          :search-open="showFilterInput"
          :visibility-filter="activeVisibilityFilter"
          :bookmarks="currentBookmarks"
          :can-bookmark="canBookmark"
          :show-sync="showTail"
          :show-hidden="ui.showHidden"
          :show-sync-browsing="showSyncBrowsing"
          :sync-browsing-enabled="syncBrowsing.isEnabled"
          :sync-browsing-disabled="!syncBrowsing.isEnabled && !syncBrowsing.canEnable"
          :class="ui.compactHeader ? 'row-start-2 col-start-2 justify-self-end' : 'col-start-3'"
          @open-search="focusFilter"
          @toggle-search="showFilterInput ? clearAndCollapseFilter(true) : focusFilter()"
          @update:visibility-filter="updateVisibilityFilter"
          @clear-visibility-filter="clearVisibilityFilter"
          @mkdir="onMkdirClick"
          @touch="onTouchClick"
          @toggle-hidden="ui.toggleShowHidden()"
          @toggle-permissions="ui.togglePermissionsDisplay()"
          @transfer-selected="onTransferSelected"
          @bookmark="onBookmarkFolder"
          @jump-bookmark="onJumpBookmark"
          @remove-bookmark="onRemoveBookmark"
          @sync-folder="license.guard('folder_sync') && (syncDialogOpen = true)"
          @compare-folder="license.guard('folder_sync') && (compareDialogOpen = true)"
          @toggle-sync-browsing="syncBrowsing.toggle()"
        />
      </div>
      <Transition name="slide-down">
        <div
          v-if="showFilterInput"
          class="flex shrink-0 items-center gap-2 border-b border-[var(--ferry-panel-border)] px-2.5 py-1.5"
          :class="ui.glassUiEnabled ? 'ferry-glass-well' : ''"
        >
          <UInput
            ref="filterInputRef"
            :model-value="filterText"
            icon="i-lucide-search"
            placeholder="Search…"
            size="xs"
            class="w-full"
            :ui="{ trailing: 'pointer-events-auto' }"
            @update:model-value="(v: string | number) => (filterText = String(v))"
            @keydown.ctrl.f.prevent="focusFilter"
            @keydown.meta.f.prevent="focusFilter"
            @keydown.esc.stop="clearAndCollapseFilter(true)"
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
                  @click="clearAndCollapseFilter(true)"
                />
              </UTooltip>
            </template>
          </UInput>
        </div>
      </Transition>
      <Transition name="slide-down">
        <div
          v-if="showNewFolder"
          class="flex flex-wrap items-center gap-2 border-b border-muted px-3 py-1.5"
          :class="ui.glassUiEnabled ? 'ferry-glass-well' : ''"
        >
          <UInput
            v-model="newFolderName"
            size="xs"
            :placeholder="newEntryKind === 'file' ? 'New file name' : 'New folder name'"
            class="flex-1"
            autofocus
            @keyup.enter="submitMkdir"
            @keyup.esc="showNewFolder = false"
          />
          <UButton size="xs" :loading="creatingEntry" @click="submitMkdir">Create</UButton>
          <p v-if="newEntryError" role="alert" class="w-full break-words text-meta text-error">{{ newEntryError }}</p>
        </div>
      </Transition>
      <Transition name="slide-down">
        <div
          v-if="store.error"
          role="alert"
          class="flex shrink-0 items-center gap-2 px-3 py-1 text-xs text-error"
          :class="ui.glassUiEnabled ? 'ferry-glass-well' : ''"
        >
          <span class="min-w-0 flex-1 break-all">
            <template v-if="store.failedPath !== null">Could not open {{ store.failedPath || 'the starting folder' }}. </template>
            {{ store.error }}
          </span>
          <button
            type="button"
            class="shrink-0 font-medium hover:underline focus-visible:outline-2 focus-visible:outline-primary rounded-xs"
            @click="store.retryDirectory()"
          >
            {{ store.failedPath !== null ? 'Retry folder' : 'Retry' }}
          </button>
        </div>
      </Transition>
      <FileList
        ref="fileListRef"
        :entries="filteredEntries"
        :directory-path="store.currentPath"
        :selected="store.selected"
        :side="side"
        :active="ui.activePane === side"
        :loading="store.loading"
        :filtered="isFiltered"
        :visibility-filtered="isVisibilityFiltered"
        :search-filtered="isSearchFiltered"
        :transfer-icon="transferIcon"
        :show-tail="showTail"
        :allow-extract="showTail"
        :can-compare="canCompare"
        :renaming-path="renamingPath"
        :sort-column="store.sortColumn"
        :sort-direction="store.sortDirection"
        :can-paste="canPaste"
        :has-sftp-target="Boolean(sftpTargetInfo?.host)"
        :web-base-url="activeRemoteSite?.webBaseUrl"
        :web-root-path="activeRemoteSite?.webRootPath"
        @select="onSelect"
        @select-many="(paths: string[]) => store.selectPaths(paths)"
        @open="onOpen"
        @remove="onRemoveEntry"
        :action-targets="actionTargets"
        @transfer="onTransfer"
        @tail="onTail"
        @rename="onRename"
        @cancel-rename="onCancelRename"
        @start-rename="onStartRename"
        @sort="store.setSort"
        @extract="onExtract"
        @compress="onCompress"
        @chmod="onOpenChmod"
        @properties="onOpenProperties"
        @edit="onEdit"
        @hover-dir="onHoverDir"
        @drop-on="onDropOnFolder"
        @edit-root="onEditAsRoot"
        @diff="onDiffWithOpposite"
        @copy="onCopyFromRow"
        @paste="onPaste"
        @copy-path="onCopyPath"
        @clear-filter="clearAndCollapseFilter(true)"
        @clear-visibility-filter="clearVisibilityFilter"
      />
      <div
        class="flex h-6 shrink-0 select-none items-center justify-between gap-2 border-t border-[var(--ferry-panel-border)] bg-transparent px-3 text-2xs text-muted"
      >
        <div class="flex min-w-0 items-center gap-2">
          <span class="truncate tabular-nums">{{ paneSummary }}</span>
          <button
            v-if="isVisibilityFiltered"
            type="button"
            class="shrink-0 rounded-xs text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
            @click="clearVisibilityFilter"
          >
            Clear filters
          </button>
          <button
            v-if="filterText"
            type="button"
            class="shrink-0 rounded-xs text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
            @click="clearAndCollapseFilter(true)"
          >
            Clear search
          </button>
          <button
            v-if="!ui.showHidden"
            type="button"
            class="shrink-0 rounded-xs text-muted hover:text-default hover:underline focus-visible:outline-2 focus-visible:outline-primary"
            @click="ui.toggleShowHidden()"
          >
            Hidden off
          </button>
          <button
            v-if="syncBrowsing.isEnabled && sessions.status === 'connected'"
            type="button"
            data-sync-browsing-indicator
            title="Synchronized browsing is active (click to turn off)"
            class="inline-flex shrink-0 items-center gap-1 rounded-xs text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
            @click="syncBrowsing.toggle()"
          >
            <UIcon name="i-lucide-link-2" class="size-3" aria-hidden="true" />
            <span>Synced</span>
          </button>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <div v-if="clipboard.hasItems && clipboard.sourceSide === side" class="flex items-center gap-1.5">
            <span class="text-primary tabular-nums">Copied: {{ clipboard.count }}</span>
            <button
              type="button"
              aria-label="Clear clipboard"
              class="text-muted hover:text-default hover:underline focus-visible:outline-2 focus-visible:outline-primary rounded-xs"
              @click="clipboard.clear()"
            >
              Clear
            </button>
          </div>
          <div v-if="selectionSummary" class="flex items-center gap-1.5">
            <span class="font-medium text-default tabular-nums">{{ selectionSummary }}</span>
            <button
              type="button"
              aria-label="Clear selection"
              class="text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary rounded-xs"
              @click="store.selectAll([])"
            >
              Clear
            </button>
          </div>
        </div>
      </div>
      <FilePreviewDialog
        v-model:open="previewOpen"
        :entry="previewEntry"
        :side="side"
        @tail="onTail"
        @download="(entry: FileEntry) => transferEntries(props.side, [entry])"
        @edit="onEdit"
      />
      <ChmodDialog v-model:open="chmodOpen" :entry="chmodTarget" @submit="onSubmitChmod" />
      <PropertiesDialog
        v-model:open="propertiesOpen"
        :entry="propertiesTarget"
        :side="side"
        :session-id="sessions.activeSessionId"
      />
      <CompareDialog
        v-if="side === 'remote'"
        v-model:open="compareDialogOpen"
        :session-id="sessions.activeSessionId"
        :initial-local-path="localFs.currentPath"
        :initial-remote-path="remoteFs.currentPath"
      />
      <SyncDialog
        v-if="side === 'remote'"
        v-model:open="syncDialogOpen"
        :session-id="sessions.activeSessionId"
        :initial-local-path="localFs.currentPath"
        :initial-remote-path="remoteFs.currentPath"
      />
      <FileDiffModal
        v-model:open="diffOpen"
        :session-id="diffState?.sessionId ?? null"
        :local-path="diffState?.localPath ?? null"
        :remote-path="diffState?.remotePath ?? null"
      />
      <UModal
        :open="Boolean(extractConflict)"
        title="Folder already exists"
        :ui="{ footer: 'justify-end' }"
        @update:open="(v: boolean) => { if (!v) extractConflict = null }"
      >
        <template #body>
          <p class="text-sm text-default">
            A folder named <span class="font-medium">{{ extractConflict?.baseName }}</span> already exists here.
            Extract into it anyway, or use
            <span class="font-medium">{{ extractConflict?.suggestedName }}</span> instead?
          </p>
        </template>
        <template #footer>
          <UButton color="neutral" variant="outline" @click="extractConflict = null">Cancel</UButton>
          <UButton color="neutral" variant="outline" @click="resolveExtractConflict('newFolder')">
            Use "{{ extractConflict?.suggestedName }}"
          </UButton>
          <UButton color="primary" @click="resolveExtractConflict('overwrite')">Extract here</UButton>
        </template>
      </UModal>
      <TransferConflictDialog
        :conflicts="transferConflict?.conflicts ?? []"
        @dismiss="dismissTransferConflict"
        @resolve="resolveTransferConflict"
      />
    </template>
  </div>
</template>
