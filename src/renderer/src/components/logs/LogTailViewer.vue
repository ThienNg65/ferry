<script lang="ts">
const RETIRED_FONT_SIZE_KEY = 'ferry:tail:fontSize'
const WRAP_LINES_KEY = 'ferry:tail:wrapLines'

try {
  localStorage.removeItem(RETIRED_FONT_SIZE_KEY)
} catch {
}

function loadDefaultWrapLines(): boolean {
  try {
    return localStorage.getItem(WRAP_LINES_KEY) === 'true'
  } catch {
    return false
  }
}
</script>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch, type ComponentPublicInstance } from 'vue'
import { useVirtualizer } from '@tanstack/vue-virtual'
import type { TailLogLevelFilter, TailSliceItem } from '@shared/contract'
import { MAX_TAIL_LINES, useTailStreamsStore } from '../../stores/tailStreams.store'
import { useCompanionStore } from '../../stores/companion.store'
import { useUiStore } from '../../stores/ui.store'
import { useNotify } from '../../composables/useNotify'
import { tailControls } from '../../composables/useTailControls'
import { parseAnsiLine, type AnsiRenderedLine } from '../../utils/ansiSgr'
import { parseLogLevel } from '../../utils/logParser'
import { formatCount } from '../../utils/format'
import LogLineInspector from './LogLineInspector.vue'

const SLICE_FETCH_SIZE = 600
const SLICE_OVERSCAN_BEFORE = 200
const MAX_DISPLAY_CHARS = 12_288

const props = withDefaults(defineProps<{ tailId: string; active?: boolean }>(), { active: true })
const isActive = computed(() => props.active)

const tailStreams = useTailStreamsStore()
const companion = useCompanionStore()
const ui = useUiStore()
const notify = useNotify()

const rootEl = ref<HTMLDivElement | null>(null)
const scrollEl = ref<HTMLDivElement | null>(null)
const searchInputEl = ref<HTMLInputElement | null>(null)

const wrapLines = ref(loadDefaultWrapLines())
const tintLevelToken = ref(true)
const autoScroll = ref(true)
const newLinesCount = ref(0)
const restarting = ref(false)
const evictedNotice = ref(false)
const zoomPillVisible = ref(false)

const searchOpen = ref(false)
const searchQuery = ref('')
const caseSensitive = ref(false)
const isRegex = ref(false)
const grepMode = ref(false)
const levelFilter = ref<TailLogLevelFilter>('all')
const searchPending = ref(false)
const regexError = ref<string | null>(null)
const matchOffsets = ref<number[]>([])
const matchCount = ref(0)
const currentMatchIdx = ref(0)
const filteredTotal = ref(0)

const selectionAnchorSeq = ref<number | null>(null)
const selectionFocusSeq = ref<number | null>(null)
const inspectedItem = ref<TailSliceItem | null>(null)
const contextMenu = ref<{ x: number; y: number; item: TailSliceItem } | null>(null)

const windowVersion = ref(0)
const sliceWindow = new Map<number, TailSliceItem>()
let fetchedRangeStart = -1
let fetchedRangeEnd = -1
let fetchInFlight: Promise<void> | null = null
let pendingFetchStart: number | null = null
let searchGen = 0
let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null
let zoomPillTimer: ReturnType<typeof setTimeout> | null = null
let lastSeqStart = 0
let lastNextSeq = 0
let anchorSeq: number | null = null

const meta = computed(() => tailStreams.metaMap[props.tailId] ?? { total: 0, seqStart: 0, nextSeq: 0, dropped: 0 })
const ended = computed(() => tailStreams.endedMap[props.tailId] || false)
const error = computed(() => tailStreams.errorMap[props.tailId])
const streamStatus = computed<'connecting' | 'streaming' | 'ended' | 'error'>(() => {
  if (error.value) return 'error'
  if (ended.value) return 'ended'
  return tailStreams.statusMap?.[props.tailId] ?? (meta.value.total > 0 ? 'streaming' : 'connecting')
})

const filterActive = computed(() => grepMode.value || levelFilter.value !== 'all')
const rowCount = computed(() => (filterActive.value ? filteredTotal.value : meta.value.total))

const appearance = computed(() => ui.terminalAppearance)
const estimatedRowHeight = computed(() => Math.max(16, Math.round(appearance.value.fontSize * appearance.value.lineHeight) + 2))

const virtualizer = useVirtualizer(
  computed(() => ({
    count: rowCount.value,
    getScrollElement: () => scrollEl.value,
    estimateSize: () => estimatedRowHeight.value,
    overscan: 20
  }))
)

const virtualItems = computed(() => virtualizer.value.getVirtualItems())
const totalSize = computed(() => virtualizer.value.getTotalSize())

function measureRowEl(el: Element | ComponentPublicInstance | null): void {
  if (wrapLines.value && el instanceof HTMLElement) {
    virtualizer.value.measureElement(el)
  }
}

function getRowItem(offset: number): TailSliceItem | undefined {
  void windowVersion.value
  const cached = sliceWindow.get(offset)
  if (cached) return cached
  if (!filterActive.value) {
    return tailStreams.getCachedItem(props.tailId, meta.value.seqStart + offset)
  }
  return undefined
}

const parsedCache = new Map<string, AnsiRenderedLine>()
watch([appearance, tintLevelToken], () => {
  parsedCache.clear()
})

function renderItem(item: TailSliceItem): AnsiRenderedLine {
  const key = `${item.seq}:${tintLevelToken.value ? 1 : 0}:${appearance.value.theme.background}`
  let parsed = parsedCache.get(key)
  if (!parsed) {
    parsed = parseAnsiLine(item.raw, appearance.value.theme, {
      tintLevelToken: tintLevelToken.value,
      maxDisplayChars: MAX_DISPLAY_CHARS
    })
    if (parsedCache.size > 1200) {
      parsedCache.clear()
    }
    parsedCache.set(key, parsed)
  }
  return parsed
}

async function ensureWindowForOffset(targetOffset: number): Promise<void> {
  if (rowCount.value === 0) return
  const clamped = Math.max(0, Math.min(rowCount.value - 1, targetOffset))
  if (clamped >= fetchedRangeStart && clamped < fetchedRangeEnd && sliceWindow.has(clamped)) {
    return
  }
  if (fetchInFlight) {
    pendingFetchStart = clamped
    return
  }
  const start = Math.max(0, clamped - SLICE_OVERSCAN_BEFORE)
  fetchInFlight = (async () => {
    try {
      const res = await tailStreams.fetchSlice(props.tailId, start, SLICE_FETCH_SIZE, filterActive.value)
      if (sliceWindow.size > 1800) {
        sliceWindow.clear()
      }
      for (let i = 0; i < res.items.length; i++) {
        sliceWindow.set(start + i, res.items[i])
      }
      fetchedRangeStart = start
      fetchedRangeEnd = start + res.items.length
      if (filterActive.value) {
        filteredTotal.value = res.filteredTotal
      }
      windowVersion.value += 1
    } finally {
      fetchInFlight = null
      if (pendingFetchStart !== null) {
        const next = pendingFetchStart
        pendingFetchStart = null
        void ensureWindowForOffset(next)
      }
    }
  })()
  await fetchInFlight
}

watch(
  () => virtualItems.value,
  (items) => {
    if (!isActive.value || items.length === 0) return
    const first = items[0].index
    const last = items[items.length - 1].index
    if (!sliceWindow.has(first) || !sliceWindow.has(last)) {
      void ensureWindowForOffset(first)
    }
  },
  { immediate: true }
)

function pauseAutoScroll(): void {
  if (!autoScroll.value) return
  autoScroll.value = false
  const firstVisible = virtualItems.value[0]?.index ?? 0
  anchorSeq = meta.value.seqStart + firstVisible
}

function resumeAutoScroll(): void {
  autoScroll.value = true
  newLinesCount.value = 0
  evictedNotice.value = false
  anchorSeq = null
  scrollToBottom()
}

function toggleAutoScroll(): void {
  if (autoScroll.value) {
    pauseAutoScroll()
  } else {
    resumeAutoScroll()
  }
}

function scrollToBottom(): void {
  if (rowCount.value === 0) return
  void nextTick(() => {
    const el = scrollEl.value
    if (!el) return
    const bottomOffset = Math.max(0, rowCount.value - 1)
    void ensureWindowForOffset(bottomOffset).then(() => {
      virtualizer.value.scrollToIndex(bottomOffset, { align: 'end' })
    })
  })
}

function onScroll(): void {
  const el = scrollEl.value
  if (!el) return
  const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
  const threshold = estimatedRowHeight.value + 4
  if (distanceFromBottom <= threshold) {
    if (!autoScroll.value) {
      autoScroll.value = true
      newLinesCount.value = 0
      evictedNotice.value = false
      anchorSeq = null
    }
  }
}

function onWheel(e: WheelEvent): void {
  if (e.ctrlKey || e.metaKey) {
    e.preventDefault()
    if (e.deltaY < 0) ui.zoomTerminalIn()
    else if (e.deltaY > 0) ui.zoomTerminalOut()
    return
  }
  if (e.deltaY < 0) {
    pauseAutoScroll()
  }
}

watch(
  () => meta.value,
  (nextMeta) => {
    const evicted = Math.max(0, nextMeta.seqStart - lastSeqStart)
    const added = Math.max(0, nextMeta.nextSeq - lastNextSeq)
    lastSeqStart = nextMeta.seqStart
    lastNextSeq = nextMeta.nextSeq

    if (evicted > 0) {
      sliceWindow.clear()
      fetchedRangeStart = -1
      fetchedRangeEnd = -1
    }

    if (filterActive.value && (searchQuery.value || levelFilter.value !== 'all')) {
      scheduleSearch()
    }

    if (autoScroll.value) {
      if (added > 0 && isActive.value) {
        scrollToBottom()
      }
    } else {
      if (added > 0) {
        newLinesCount.value += added
      }
      if (evicted > 0 && scrollEl.value) {
        scrollEl.value.scrollTop = Math.max(0, scrollEl.value.scrollTop - evicted * estimatedRowHeight.value)
        if (anchorSeq !== null && anchorSeq < nextMeta.seqStart) {
          evictedNotice.value = true
        }
      }
    }
  },
  { deep: true }
)

watch(isActive, (active) => {
  if (active) {
    void nextTick(() => {
      const first = virtualItems.value[0]?.index ?? Math.max(0, rowCount.value - 30)
      void ensureWindowForOffset(first)
      if (autoScroll.value) scrollToBottom()
      rootEl.value?.focus()
    })
  }
})

let lastZoomSize = ui.effectiveTerminalFontSize
watch(
  () => ui.effectiveTerminalFontSize,
  (nextSize) => {
    if (nextSize === lastZoomSize) return
    const topOffset = virtualItems.value[0]?.index ?? 0
    lastZoomSize = nextSize
    if (isActive.value) {
      zoomPillVisible.value = true
      if (zoomPillTimer !== null) clearTimeout(zoomPillTimer)
      zoomPillTimer = setTimeout(() => {
        zoomPillTimer = null
        zoomPillVisible.value = false
      }, 900)
      void nextTick(() => {
        virtualizer.value.measure()
        if (autoScroll.value) {
          scrollToBottom()
        } else {
          virtualizer.value.scrollToIndex(topOffset, { align: 'start' })
        }
      })
    }
  }
)

function scheduleSearch(): void {
  if (searchDebounceTimer !== null) clearTimeout(searchDebounceTimer)
  searchDebounceTimer = setTimeout(() => {
    searchDebounceTimer = null
    void runSearchNow()
  }, 45)
}

async function runSearchNow(): Promise<void> {
  const gen = ++searchGen
  if (!searchQuery.value && levelFilter.value === 'all') {
    searchPending.value = false
    regexError.value = null
    matchOffsets.value = []
    matchCount.value = 0
    currentMatchIdx.value = 0
    filteredTotal.value = 0
    sliceWindow.clear()
    fetchedRangeStart = -1
    fetchedRangeEnd = -1
    if (rowCount.value > 0) {
      void ensureWindowForOffset(autoScroll.value ? Math.max(0, rowCount.value - 30) : (virtualItems.value[0]?.index ?? 0))
    }
    return
  }

  searchPending.value = true
  try {
    const res = await tailStreams.search({
      tailId: props.tailId,
      query: searchQuery.value,
      caseSensitive: caseSensitive.value,
      isRegex: isRegex.value,
      grepMode: grepMode.value,
      levelFilter: levelFilter.value,
      searchGen: gen
    })
    if (res.searchGen !== searchGen) return
    regexError.value = res.regexError ?? null
    matchOffsets.value = res.matchOffsets
    matchCount.value = res.matchCount
    filteredTotal.value = res.filteredCount
    currentMatchIdx.value = res.matchOffsets.length > 0 ? 1 : 0
    sliceWindow.clear()
    fetchedRangeStart = -1
    fetchedRangeEnd = -1
    const jumpTarget = res.matchOffsets[0] ?? 0
    void ensureWindowForOffset(jumpTarget).then(() => {
      if (res.matchOffsets.length > 0 && !autoScroll.value) {
        virtualizer.value.scrollToIndex(res.matchOffsets[0], { align: 'center' })
      }
    })
  } finally {
    if (gen === searchGen) {
      searchPending.value = false
    }
  }
}

watch([searchQuery, caseSensitive, isRegex, grepMode, levelFilter], () => {
  scheduleSearch()
})

function jumpMatch(delta: 1 | -1): void {
  const list = matchOffsets.value
  if (list.length === 0) return
  pauseAutoScroll()
  const next = (currentMatchIdx.value - 1 + delta + list.length) % list.length
  currentMatchIdx.value = next + 1
  const targetOffset = list[next]
  void ensureWindowForOffset(targetOffset).then(() => {
    virtualizer.value.scrollToIndex(targetOffset, { align: 'center' })
  })
}

async function showInFullLog(): Promise<void> {
  const selectedSeq = selectionFocusSeq.value ?? getRowItem(matchOffsets.value[Math.max(0, currentMatchIdx.value - 1)] ?? 0)?.seq
  grepMode.value = false
  levelFilter.value = 'all'
  pauseAutoScroll()
  await nextTick()
  sliceWindow.clear()
  fetchedRangeStart = -1
  fetchedRangeEnd = -1
  const targetOffset = selectedSeq !== undefined ? Math.max(0, selectedSeq - meta.value.seqStart) : 0
  await ensureWindowForOffset(targetOffset)
  virtualizer.value.scrollToIndex(targetOffset, { align: 'center' })
}

function openSearch(): void {
  searchOpen.value = true
  void nextTick(() => {
    searchInputEl.value?.focus()
    searchInputEl.value?.select()
  })
}

function closeSearch(): void {
  searchOpen.value = false
  rootEl.value?.focus()
}

function selectionBounds(): { lo: number; hi: number } | null {
  if (selectionAnchorSeq.value === null && selectionFocusSeq.value === null) return null
  const a = selectionAnchorSeq.value ?? selectionFocusSeq.value!
  const b = selectionFocusSeq.value ?? selectionAnchorSeq.value!
  return { lo: Math.min(a, b), hi: Math.max(a, b) }
}

function isSeqSelected(seq: number): boolean {
  const bounds = selectionBounds()
  return bounds !== null && seq >= bounds.lo && seq <= bounds.hi
}

function onSelectLine(item: TailSliceItem, e: MouseEvent): void {
  pauseAutoScroll()
  if (e.shiftKey && selectionAnchorSeq.value !== null) {
    selectionFocusSeq.value = item.seq
  } else {
    selectionAnchorSeq.value = item.seq
    selectionFocusSeq.value = item.seq
  }
}

async function copySelection(stripAnsi = true): Promise<void> {
  const nativeSel = window.getSelection()?.toString()
  if (nativeSel && stripAnsi) {
    await navigator.clipboard.writeText(nativeSel)
    notify.success('Copied selection', undefined, { log: false })
    return
  }
  const bounds = selectionBounds()
  if (!bounds) return
  const res = await tailStreams.copyRange(props.tailId, bounds.lo, bounds.hi, stripAnsi)
  await navigator.clipboard.writeText(res.text)
  notify.success(`Copied ${res.lineCount} ${res.lineCount === 1 ? 'line' : 'lines'}`, undefined, { log: false })
}

function openInspectorForItem(item: TailSliceItem): void {
  pauseAutoScroll()
  selectionAnchorSeq.value = item.seq
  selectionFocusSeq.value = item.seq
  inspectedItem.value = item
}

function stepInspector(delta: -1 | 1): void {
  if (!inspectedItem.value) return
  const currentOffset = inspectedItem.value.seq - meta.value.seqStart
  const targetOffset = Math.max(0, Math.min(rowCount.value - 1, currentOffset + delta))
  void ensureWindowForOffset(targetOffset).then(() => {
    const next = getRowItem(targetOffset)
    if (next) openInspectorForItem(next)
  })
}

function explainLine(item: TailSliceItem): void {
  const tab = tailStreams.tabs.find((t) => t.tailId === props.tailId)
  if (!tab) return
  const plain = parseAnsiLine(item.raw, appearance.value.theme).plainText
  companion.openPanel('chat')
  void companion.ask(`Explain this log line from ${tab.remotePath}:\n\`\`\`\n${plain}\n\`\`\``)
}

function onRowContextMenu(item: TailSliceItem, e: MouseEvent): void {
  e.preventDefault()
  if (!isSeqSelected(item.seq)) {
    selectionAnchorSeq.value = item.seq
    selectionFocusSeq.value = item.seq
  }
  contextMenu.value = { x: e.clientX, y: e.clientY, item }
}

function onKeydown(e: KeyboardEvent): void {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f') {
    e.preventDefault()
    openSearch()
    return
  }
  if ((e.ctrlKey || e.metaKey) && !e.altKey) {
    if (e.key === '=' || e.key === '+' || e.code === 'Equal' || e.code === 'NumpadAdd') {
      e.preventDefault()
      ui.zoomTerminalIn()
      return
    }
    if (e.key === '-' || e.code === 'Minus' || e.code === 'NumpadSubtract') {
      e.preventDefault()
      ui.zoomTerminalOut()
      return
    }
    if (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0') {
      e.preventDefault()
      ui.resetTerminalZoom()
      return
    }
    if (e.key.toLowerCase() === 'c') {
      const bounds = selectionBounds()
      const nativeSel = window.getSelection()?.toString()
      if (bounds || nativeSel) {
        e.preventDefault()
        void copySelection(true)
      }
      return
    }
  }

  const target = e.target as HTMLElement | null
  const inInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA'
  if (inInput) return

  if (e.key === 'Escape') {
    if (contextMenu.value) {
      contextMenu.value = null
      return
    }
    if (inspectedItem.value) {
      inspectedItem.value = null
      return
    }
    if (searchOpen.value) {
      closeSearch()
      return
    }
  } else if (e.key === ' ') {
    e.preventDefault()
    toggleAutoScroll()
  } else if (e.key === 'End') {
    e.preventDefault()
    resumeAutoScroll()
  } else if (e.key === 'PageUp' || e.key === 'ArrowUp') {
    pauseAutoScroll()
  } else if ((e.key === 'Enter' || e.key.toLowerCase() === 'i') && selectionFocusSeq.value !== null) {
    const item = getRowItem(selectionFocusSeq.value - meta.value.seqStart)
    if (item) {
      e.preventDefault()
      openInspectorForItem(item)
    }
  }
}

function toggleWrap(): void {
  wrapLines.value = !wrapLines.value
  try {
    localStorage.setItem(WRAP_LINES_KEY, String(wrapLines.value))
  } catch {
  }
  void nextTick(() => virtualizer.value.measure())
}

async function restartTail(): Promise<void> {
  if (restarting.value) return
  restarting.value = true
  try {
    await tailStreams.restart(props.tailId)
  } finally {
    restarting.value = false
  }
}

const menuItems = computed(() => [
  [
    {
      label: wrapLines.value ? 'Disable line wrap' : 'Wrap long lines',
      icon: 'i-lucide-wrap-text',
      onSelect: toggleWrap
    },
    {
      label: tintLevelToken.value ? 'Pure monochrome (raw)' : 'Tint level token',
      icon: 'i-lucide-palette',
      onSelect: () => {
        tintLevelToken.value = !tintLevelToken.value
      }
    },
    {
      label: 'Find / Filter (Ctrl+F)',
      icon: 'i-lucide-search',
      onSelect: openSearch
    }
  ],
  [
    {
      label: 'Clear log buffer',
      icon: 'i-lucide-trash-2',
      onSelect: () => {
        sliceWindow.clear()
        selectionAnchorSeq.value = null
        selectionFocusSeq.value = null
        inspectedItem.value = null
        void tailStreams.clear(props.tailId)
      }
    }
  ]
])

watch(
  () => [
    isActive.value,
    props.tailId,
    streamStatus.value,
    ended.value,
    error.value,
    autoScroll.value,
    newLinesCount.value,
    rowCount.value,
    meta.value.total,
    restarting.value,
    wrapLines.value,
    tintLevelToken.value
  ],
  () => {
    if (!isActive.value) {
      if (tailControls.value?.tailId === props.tailId) {
        tailControls.value = null
      }
      return
    }
    tailControls.value = {
      tailId: props.tailId,
      status: streamStatus.value,
      ended: ended.value,
      error: error.value,
      autoScroll: autoScroll.value,
      newLinesCount: newLinesCount.value,
      linesPerSec: 0,
      visibleCount: rowCount.value,
      totalCount: meta.value.total,
      bufferPct: Math.min(100, Math.round((meta.value.total / MAX_TAIL_LINES) * 100)),
      maxLines: MAX_TAIL_LINES,
      restarting: restarting.value,
      menuItems: menuItems.value,
      toggleAutoScroll,
      restart: () => void restartTail()
    }
  },
  { immediate: true }
)

function closeContextMenuOnOutsideClick(): void {
  if (contextMenu.value) contextMenu.value = null
}

onMounted(() => {
  window.addEventListener('click', closeContextMenuOnOutsideClick)
  if (meta.value.total > 0) {
    void ensureWindowForOffset(Math.max(0, meta.value.total - 40)).then(() => {
      if (autoScroll.value) scrollToBottom()
    })
  }
})

onUnmounted(() => {
  window.removeEventListener('click', closeContextMenuOnOutsideClick)
  if (searchDebounceTimer !== null) clearTimeout(searchDebounceTimer)
  if (zoomPillTimer !== null) clearTimeout(zoomPillTimer)
  if (tailControls.value?.tailId === props.tailId) {
    tailControls.value = null
  }
})
</script>

<template>
  <div
    ref="rootEl"
    tabindex="0"
    class="relative flex h-full w-full flex-col overflow-hidden outline-none"
    :style="{
      backgroundColor: appearance.theme.background,
      color: appearance.theme.foreground,
      fontFamily: appearance.fontFamily,
      fontSize: `${appearance.fontSize}px`,
      lineHeight: String(appearance.lineHeight)
    }"
    @keydown="onKeydown"
  >
    <div
      v-if="zoomPillVisible"
      class="ferry-glass-menu pointer-events-none absolute right-3 top-2 z-20 rounded-full border border-[var(--ferry-panel-border)] px-2.5 py-0.5 font-mono text-2xs font-medium tabular-nums text-default shadow-sm"
    >
      {{ ui.effectiveTerminalFontSize }}px
    </div>

    <div
      v-if="searchOpen"
      class="ferry-glass-menu absolute right-3 top-2 z-20 flex w-[420px] max-w-[calc(100%-24px)] flex-col gap-1.5 rounded-lg border border-[var(--ferry-panel-border)] p-2 text-xs text-default shadow-lg"
    >
      <div class="flex items-center gap-1">
        <UInput
          ref="searchInputEl"
          v-model="searchQuery"
          size="xs"
          icon="i-lucide-search"
          placeholder="Find or grep log (Ctrl+F)"
          class="min-w-0 flex-1"
          :color="regexError ? 'error' : 'neutral'"
          @keydown.enter.exact.prevent="jumpMatch(1)"
          @keydown.shift.enter.prevent="jumpMatch(-1)"
          @keydown.escape.prevent="closeSearch"
        />
        <button
          type="button"
          aria-label="Match case"
          :aria-pressed="caseSensitive"
          class="h-6 min-w-6 cursor-pointer rounded px-1 font-mono text-2xs"
          :class="caseSensitive ? 'bg-primary/15 text-primary' : 'text-muted hover:bg-muted/60 hover:text-default'"
          @click="caseSensitive = !caseSensitive"
        >
          Aa
        </button>
        <button
          type="button"
          aria-label="Regex"
          :aria-pressed="isRegex"
          class="h-6 min-w-6 cursor-pointer rounded px-1 font-mono text-2xs"
          :class="isRegex ? 'bg-primary/15 text-primary' : 'text-muted hover:bg-muted/60 hover:text-default'"
          @click="isRegex = !isRegex"
        >
          .*
        </button>
        <span class="px-1 font-mono text-2xs tabular-nums text-muted">
          {{ regexError ? 'Invalid' : matchCount > 0 ? `${currentMatchIdx}/${formatCount(matchCount)}` : searchQuery ? '0' : '' }}
        </span>
        <UButton icon="i-lucide-chevron-up" size="xs" color="neutral" variant="ghost" :disabled="matchCount === 0" @click="jumpMatch(-1)" />
        <UButton icon="i-lucide-chevron-down" size="xs" color="neutral" variant="ghost" :disabled="matchCount === 0" @click="jumpMatch(1)" />
        <UButton icon="i-lucide-x" size="xs" color="neutral" variant="ghost" @click="closeSearch" />
      </div>

      <div class="flex flex-wrap items-center justify-between gap-1.5">
        <div class="flex items-center gap-1">
          <UButton
            label="Filter"
            icon="i-lucide-filter"
            size="xs"
            :color="grepMode ? 'primary' : 'neutral'"
            :variant="grepMode ? 'soft' : 'ghost'"
            @click="grepMode = !grepMode"
          />
          <div class="flex items-center rounded-md border border-muted/60 p-0.5">
            <button
              v-for="lvl in (['all', 'error', 'warn'] as const)"
              :key="lvl"
              type="button"
              class="cursor-pointer rounded px-1.5 py-0.5 text-2xs font-medium capitalize"
              :class="levelFilter === lvl ? 'bg-primary/15 text-primary' : 'text-muted hover:text-default'"
              @click="levelFilter = lvl"
            >
              {{ lvl === 'warn' ? 'Warn+' : lvl }}
            </button>
          </div>
        </div>
        <UButton
          v-if="filterActive"
          label="Show in full log"
          size="xs"
          color="neutral"
          variant="outline"
          @click="showInFullLog"
        />
      </div>
    </div>

    <div
      ref="scrollEl"
      class="min-h-0 flex-1 overflow-y-auto px-3 py-2 select-text"
      @scroll="onScroll"
      @wheel="onWheel"
    >
      <div
        v-if="rowCount === 0"
        class="flex h-full items-center justify-center text-xs opacity-60"
      >
        <span v-if="streamStatus === 'connecting'">Connecting to log stream...</span>
        <span v-else-if="filterActive">No matching log lines</span>
        <span v-else>Waiting for log output...</span>
      </div>

      <div v-else class="relative w-full" :style="{ height: `${totalSize}px` }">
        <div
          v-for="vRow in virtualItems"
          :key="vRow.index"
          :ref="measureRowEl"
          :data-index="vRow.index"
          class="group absolute left-0 right-0 flex items-baseline gap-3 px-1"
          :style="{ transform: `translateY(${vRow.start}px)` }"
          :class="[
            getRowItem(vRow.index) && isSeqSelected(getRowItem(vRow.index)!.seq) ? 'bg-white/10' : '',
            wrapLines ? 'whitespace-pre-wrap break-all' : 'whitespace-pre overflow-hidden'
          ]"
          @contextmenu="getRowItem(vRow.index) && onRowContextMenu(getRowItem(vRow.index)!, $event)"
        >
          <template v-if="getRowItem(vRow.index)?.marker === 'rotated'">
            <div class="my-1 flex w-full items-center justify-center py-0.5 text-2xs opacity-60 select-none">
              --- File rotated / truncated ---
            </div>
          </template>
          <template v-else-if="getRowItem(vRow.index)">
            <button
              type="button"
              class="w-14 shrink-0 cursor-pointer text-right font-mono text-2xs opacity-45 hover:opacity-90 select-none tabular-nums"
              @click="onSelectLine(getRowItem(vRow.index)!, $event)"
            >
              {{ getRowItem(vRow.index)!.seq + 1 }}
            </button>
            <div class="min-w-0 flex-1">
              <template v-for="(span, sIdx) in renderItem(getRowItem(vRow.index)!).spans" :key="sIdx">
                <span
                  :style="{
                    color: span.fg,
                    backgroundColor: span.bg,
                    fontWeight: span.bold ? '600' : undefined,
                    opacity: span.dim ? '0.65' : undefined,
                    fontStyle: span.italic ? 'italic' : undefined,
                    textDecoration: span.underline ? 'underline' : undefined
                  }"
                >{{ span.text }}</span>
              </template>
              <button
                v-if="renderItem(getRowItem(vRow.index)!).visuallyTruncated"
                type="button"
                class="ml-1 cursor-pointer underline opacity-75 hover:opacity-100"
                @click="openInspectorForItem(getRowItem(vRow.index)!)"
              >
                [truncated, inspect]
              </button>
            </div>
            <button
              type="button"
              aria-label="Inspect line"
              class="shrink-0 cursor-pointer rounded p-0.5 opacity-0 transition-opacity group-hover:opacity-70 hover:!opacity-100"
              @click="openInspectorForItem(getRowItem(vRow.index)!)"
            >
              <UIcon name="i-lucide-panel-right-open" class="size-3.5" />
            </button>
          </template>
        </div>
      </div>
    </div>

    <div
      v-if="!autoScroll || filterActive || evictedNotice || error"
      class="flex h-6 shrink-0 items-center justify-between border-t border-white/10 px-3 font-sans text-2xs select-none"
    >
      <div class="flex items-center gap-2">
        <span v-if="error" class="text-error">{{ error }}</span>
        <span v-else-if="evictedNotice" class="opacity-70">Earlier lines evicted from 100k buffer</span>
        <span v-else-if="filterActive" class="opacity-75 tabular-nums">
          Filtered: {{ formatCount(filteredTotal) }} of {{ formatCount(meta.total) }} lines
        </span>
      </div>
      <div class="flex items-center gap-2">
        <span class="font-mono opacity-60 tabular-nums">{{ formatCount(meta.total) }} lines</span>
        <button
          v-if="!autoScroll"
          type="button"
          class="cursor-pointer rounded bg-primary/20 px-2 py-0.5 font-medium text-primary hover:bg-primary/30 tabular-nums"
          @click="resumeAutoScroll"
        >
          Resume{{ newLinesCount > 0 ? ` (+${formatCount(newLinesCount)} new)` : '' }}
        </button>
      </div>
    </div>

    <LogLineInspector
      v-if="inspectedItem"
      :line-number="inspectedItem.seq + 1"
      :text="inspectedItem.raw"
      :level="parseLogLevel(inspectedItem.raw)"
      :has-prev="inspectedItem.seq > meta.seqStart"
      :has-next="inspectedItem.seq < meta.nextSeq - 1"
      @prev="stepInspector(-1)"
      @next="stepInspector(1)"
      @explain="explainLine(inspectedItem!)"
      @close="inspectedItem = null"
    />

    <div
      v-if="contextMenu"
      class="ferry-glass-menu fixed z-40 min-w-44 rounded-lg border border-[var(--ferry-panel-border)] p-1 text-xs text-default shadow-lg"
      :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }"
      @click.stop
    >
      <button
        type="button"
        class="flex w-full cursor-pointer items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-muted/60"
        @click="void copySelection(true); contextMenu = null"
      >
        Copy plain
      </button>
      <button
        type="button"
        class="flex w-full cursor-pointer items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-muted/60"
        @click="void copySelection(false); contextMenu = null"
      >
        Copy raw (with ANSI)
      </button>
      <button
        type="button"
        class="flex w-full cursor-pointer items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-muted/60"
        @click="openInspectorForItem(contextMenu!.item); contextMenu = null"
      >
        Inspect line
      </button>
      <button
        type="button"
        class="flex w-full cursor-pointer items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-muted/60"
        @click="explainLine(contextMenu!.item); contextMenu = null"
      >
        Explain with Companion
      </button>
    </div>
  </div>
</template>
