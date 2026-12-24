import type { Ref } from 'vue'
import type { FileEntry } from '@shared/contract'
import { useLocalFsStore } from '../stores/localFs.store'
import { useRemoteFsStore } from '../stores/remoteFs.store'
import { useUiStore } from '../stores/ui.store'

export interface PaneKeyboardContext {
  side: 'local' | 'remote'
  store: ReturnType<typeof useLocalFsStore> | ReturnType<typeof useRemoteFsStore>
  renamingPath: Ref<string | null>
  filterText: Ref<string>
  filteredEntries: Ref<FileEntry[]>
  toolbarRef: Ref<{ focusFilter: () => void } | null>
  fileListRef: Ref<{ scrollToIndex: (index: number) => void } | null>
  onTransferSelected: () => Promise<void>
  onOpen: (entry: FileEntry) => void
  confirmDeleteEntries: (entries: FileEntry[]) => Promise<void>
  onCopySelected?: () => void
  onPaste?: () => Promise<void>
  canPaste?: () => boolean
  isSearchOpen?: () => boolean
  onClearSearch?: () => void
  onGoBack?: () => Promise<void>
  onGoForward?: () => Promise<void>
  onGoUp?: () => Promise<void>
}

const TYPE_AHEAD_MS = 800

export function usePaneKeyboard(ctx: PaneKeyboardContext): (event: KeyboardEvent) => Promise<void> {
  const ui = useUiStore()
  let focusPath: string | null = null
  let typed = ''
  let typedAt = 0
  const getVisibleSelected = (): FileEntry[] =>
    ctx.filteredEntries.value.filter((e) => ctx.store.selected.has(e.path))
  return async function onKeydown(event: KeyboardEvent): Promise<void> {
    // Typing in the filter box or the new-folder box must never fall through to pane shortcuts
    // (Delete/Ctrl+A/F2/Ctrl+R) — neither input stops keydown propagation like the rename row does.
    const target = event.target
    if (
      (typeof HTMLInputElement !== 'undefined' && target instanceof HTMLInputElement) ||
      (typeof HTMLTextAreaElement !== 'undefined' && target instanceof HTMLTextAreaElement) ||
      (typeof HTMLSelectElement !== 'undefined' && target instanceof HTMLSelectElement) ||
      (typeof HTMLButtonElement !== 'undefined' && target instanceof HTMLButtonElement) ||
      (typeof HTMLAnchorElement !== 'undefined' && target instanceof HTMLAnchorElement) ||
      (typeof HTMLElement !== 'undefined' &&
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          Boolean(
            target.closest?.('.xterm, [role="dialog"], [role="menu"], [role="listbox"], [role="toolbar"], button, a[href], [role="button"]')
          )))
    ) {
      return
    }
    // While a row is mid-rename, its own input owns keyboard input (it stops keydown propagation) —
    // this guard is a second line of defense so a stray bubble never triggers delete/refresh.
    if (ctx.renamingPath.value !== null) {
      return
    }
    // F6 hops to the other pane (the Windows Explorer convention); Tab stays native so keyboard
    // users can still reach the toolbar, the ⋯ menu and the dock.
    if (event.key === 'F6' && !event.shiftKey && !event.ctrlKey && !event.altKey) {
      const other = ctx.side === 'local' ? 'remote' : 'local'
      const el = document.querySelector<HTMLElement>(`[data-pane="${other}"]`)
      if (el && !(other === 'local' && !ui.showLocalPane)) {
        event.preventDefault()
        el.focus()
      }
      return
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'r') {
      event.preventDefault()
      await ctx.store.load(ctx.store.currentPath, { forceRefresh: true })
      return
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'h') {
      event.preventDefault()
      ui.toggleShowHidden()
      return
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault()
      ctx.toolbarRef.value?.focusFilter()
      return
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault()
      ctx.store.selectAll(ctx.filteredEntries.value)
      return
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'c') {
      const selectedText = typeof window !== 'undefined' ? window.getSelection?.()?.toString() : ''
      if (selectedText) return
      if (getVisibleSelected().length === 0) return
      event.preventDefault()
      ctx.onCopySelected?.()
      return
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'v') {
      if (!ctx.canPaste?.()) return
      event.preventDefault()
      await ctx.onPaste?.()
      return
    }
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      const target = getVisibleSelected()[0]
      if (!target) return
      const row = [...document.querySelectorAll<HTMLElement>(`[data-pane="${ctx.side}"] [data-row-path]`)].find((el) => el.dataset.rowPath === target.path)
      if (row) {
        event.preventDefault()
        const rect = row.getBoundingClientRect()
        row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rect.left + 24, clientY: rect.bottom }))
      }
      return
    }
    if (event.key === 'F5') {
      event.preventDefault()
      await ctx.onTransferSelected()
      return
    }
    if (event.key === 'F2') {
      event.preventDefault()
      const visibleSelected = getVisibleSelected()
      if (visibleSelected.length === 1) {
        const path = visibleSelected[0].path
        const idx = ctx.filteredEntries.value.findIndex((e) => e.path === path)
        if (idx >= 0) {
          ctx.fileListRef.value?.scrollToIndex(idx)
          ctx.renamingPath.value = path
        }
      }
      return
    }
    if (event.key === 'Escape') {
      if (ctx.filterText.value || ctx.isSearchOpen?.()) {
        event.preventDefault()
        if (ctx.onClearSearch) {
          ctx.onClearSearch()
        } else {
          ctx.filterText.value = ''
        }
      } else if (ctx.store.selected.size > 0) {
        event.preventDefault()
        focusPath = null
        ctx.store.selectAll([])
      }
      return
    }
    if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault()
      await (
        event.key === 'ArrowLeft'
          ? (ctx.onGoBack ? ctx.onGoBack() : ctx.store.goBack())
          : (ctx.onGoForward ? ctx.onGoForward() : ctx.store.goForward())
      )
      return
    }
    if (event.key === 'Backspace') {
      event.preventDefault()
      await (ctx.onGoUp ? ctx.onGoUp() : ctx.store.goUp())
      return
    }
    if (
      event.key === 'ArrowDown' ||
      event.key === 'ArrowUp' ||
      event.key === 'Home' ||
      event.key === 'End' ||
      event.key === 'PageDown' ||
      event.key === 'PageUp'
    ) {
      const list = ctx.filteredEntries.value
      if (list.length === 0) return
      event.preventDefault()
      const visiblePaths = new Set(list.map((e) => e.path))
      const selectedPaths = Array.from(ctx.store.selected).filter((p) => visiblePaths.has(p))
      const anchorOrLast =
        focusPath && ctx.store.selected.has(focusPath) && visiblePaths.has(focusPath)
          ? focusPath
          : selectedPaths[selectedPaths.length - 1]
      const currentIdx = anchorOrLast ? list.findIndex((e) => e.path === anchorOrLast) : -1
      const pageStep = 10
      let nextIdx = 0
      if (event.key === 'Home') {
        nextIdx = 0
      } else if (event.key === 'End') {
        nextIdx = list.length - 1
      } else if (event.key === 'PageDown') {
        nextIdx = Math.min(list.length - 1, (currentIdx < 0 ? 0 : currentIdx) + pageStep)
      } else if (event.key === 'PageUp') {
        nextIdx = Math.max(0, (currentIdx < 0 ? 0 : currentIdx) - pageStep)
      } else if (event.key === 'ArrowDown') {
        nextIdx = Math.min(list.length - 1, currentIdx + 1)
      } else {
        nextIdx = currentIdx <= 0 ? 0 : currentIdx - 1
      }
      const nextPath = list[nextIdx].path
      focusPath = nextPath
      if (event.shiftKey) {
        ctx.store.selectRange(nextPath, ctx.filteredEntries.value)
      } else {
        ctx.store.selectOnly(nextPath)
      }
      ctx.fileListRef.value?.scrollToIndex(nextIdx)
      return
    }
    if (event.key === 'Enter') {
      const visibleSelected = getVisibleSelected()
      if (visibleSelected.length === 1) {
        event.preventDefault()
        ctx.onOpen(visibleSelected[0])
      }
      return
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (event.timeStamp - typedAt > TYPE_AHEAD_MS) typed = ''
      if (!typed && event.key === ' ') return
      typedAt = event.timeStamp
      typed += event.key.toLowerCase()
      const index = ctx.filteredEntries.value.findIndex((e) => e.name.toLowerCase().startsWith(typed))
      if (index < 0) return
      event.preventDefault()
      focusPath = ctx.filteredEntries.value[index].path
      ctx.store.selectOnly(focusPath)
      ctx.fileListRef.value?.scrollToIndex(index)
      return
    }
    if (event.key !== 'Delete') {
      return
    }
    const visibleSelected = getVisibleSelected()
    if (visibleSelected.length === 0) {
      return
    }
    event.preventDefault()
    void ctx.confirmDeleteEntries(visibleSelected)
  }
}
