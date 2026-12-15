<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import '@xterm/xterm/css/xterm.css'
import { useCompanionStore } from '../../stores/companion.store'
import { useSessionsStore } from '../../stores/sessions.store'
import {
  TERMINAL_QUICK_BAR_EVENT,
  TERMINAL_SEARCH_EVENT,
  useTerminalStreamsStore
} from '../../stores/terminalStreams.store'
import { useUiStore } from '../../stores/ui.store'
import { DEFAULT_WEBGL_POOL_SIZE, TerminalWebglPool } from '../../utils/terminalWebglPool'
import LogSearchBar from '../logs/LogSearchBar.vue'
import TerminalCommandBar from './TerminalCommandBar.vue'

/**
 * `active` is true only when the Terminal dock tab is the one currently
 * selected AND the dock isn't collapsed — this component itself stays
 * mounted regardless (see BottomDock.vue), so switching away/back never
 * destroys the underlying xterm instances or their scrollback.
 */
const props = defineProps<{ active: boolean }>()

const companion = useCompanionStore()
const sessions = useSessionsStore()
const terminalStreams = useTerminalStreamsStore()
const ui = useUiStore()

const quickBarOpen = ref(false)
const quickBarInitialPrompt = ref('')

function openQuickBar(initialPrompt = ''): void {
  if (!props.active || !sessions.activeSessionId) return
  quickBarInitialPrompt.value = initialPrompt
  quickBarOpen.value = true
}

function closeQuickBar(): void {
  quickBarOpen.value = false
  quickBarInitialPrompt.value = ''
  if (sessions.activeSessionId) {
    terminalStreams.focus(sessions.activeSessionId)
  }
}

function onTerminalQuickBarEvent(): void {
  if (!props.active) return
  if (quickBarOpen.value) {
    closeQuickBar()
  } else {
    openQuickBar()
  }
}

function onFixLastCommand(): void {
  const sid = sessions.activeSessionId
  if (!sid) return
  const err = terminalStreams.lastErrorBySession[sid]
  terminalStreams.dismissLastError(sid)
  companion.openPanel('chat')
  void companion.ask(
    err?.exitCode
      ? `Fix my last terminal command (exited with code ${err.exitCode}).`
      : 'Fix my last failed terminal command.'
  )
}

const webglPool = new TerminalWebglPool(DEFAULT_WEBGL_POOL_SIZE)
let webglAddonCtor: typeof import('@xterm/addon-webgl').WebglAddon | null = null
let zoomPillTimer: ReturnType<typeof setTimeout> | null = null
let zoomResizeTimer: ReturnType<typeof setTimeout> | null = null
const zoomPillVisible = ref(false)
let lastObservedFontSize = ui.effectiveTerminalFontSize

function activateWebglForSession(sessionId: string): void {
  const inst = terminalStreams.getInstance(sessionId)
  if (!inst || !attachedSessions.has(sessionId)) {
    return
  }
  const Ctor = inst.WebglAddonCtor ?? webglAddonCtor
  if (Ctor) {
    webglPool.activate(sessionId, () => {
      try {
        const webgl = new Ctor()
        inst.term.loadAddon(webgl)
        return webgl
      } catch {
        return null
      }
    })
    return
  }
  void import('@xterm/addon-webgl')
    .then(({ WebglAddon }) => {
      webglAddonCtor = WebglAddon
      if (unmounted || isStale(sessionId) || terminalStreams.getInstance(sessionId) !== inst) {
        return
      }
      webglPool.activate(sessionId, () => {
        try {
          const webgl = new WebglAddon()
          inst.term.loadAddon(webgl)
          return webgl
        } catch {
          return null
        }
      })
    })
    .catch(() => undefined)
}

function onTerminalWheel(e: WheelEvent): void {
  if (!props.active || (!e.ctrlKey && !e.metaKey)) {
    return
  }
  e.preventDefault()
  if (e.deltaY < 0) {
    ui.zoomTerminalIn()
  } else if (e.deltaY > 0) {
    ui.zoomTerminalOut()
  }
}

watch(
  () => JSON.stringify(ui.terminalAppearance),
  () => {
    const sessionId = sessions.activeSessionId
    terminalStreams.applyAppearance(sessionId ?? undefined)
    const nextFontSize = ui.effectiveTerminalFontSize
    const fontSizeChanged = nextFontSize !== lastObservedFontSize
    lastObservedFontSize = nextFontSize
    if (fontSizeChanged && props.active) {
      zoomPillVisible.value = true
      if (zoomPillTimer !== null) clearTimeout(zoomPillTimer)
      zoomPillTimer = setTimeout(() => {
        zoomPillTimer = null
        zoomPillVisible.value = false
      }, 900)
    }
    if (props.active && sessionId) {
      if (fontSizeChanged) {
        if (zoomResizeTimer !== null) clearTimeout(zoomResizeTimer)
        zoomResizeTimer = setTimeout(() => {
          zoomResizeTimer = null
          if (!unmounted && props.active && sessions.activeSessionId === sessionId) {
            void fitAndResize(sessionId)
          }
        }, 120)
      } else {
        void nextTick(() => fitAndResize(sessionId))
      }
    }
  },
  { immediate: true }
)

watch(
  () => [...terminalStreams.knownSessionIds],
  (ids) => {
    const activeSet = new Set(ids)
    for (const id of webglPool.activeIds()) {
      if (!activeSet.has(id)) {
        webglPool.release(id)
      }
    }
  }
)

watch(
  () => ui.terminalPredictiveEcho,
  () => {
    terminalStreams.syncPredictiveEchoSetting()
  }
)

/** Session ids whose container `<div>` has already had `term.open()` called on it — never call it twice. */
const attachedSessions = new Set<string>()

function attachContainer(sessionId: string, el: Element | null): void {
  if (!el) {
    attachedSessions.delete(sessionId)
    return
  }
  if (attachedSessions.has(sessionId)) {
    return
  }
  const inst = terminalStreams.getInstance(sessionId)
  if (!inst) {
    return
  }
  inst.term.open(el as HTMLElement)
  attachedSessions.add(sessionId)
  // Terminal convention: right-click copies the selection if there is one,
  // otherwise pastes. The listener lives exactly as long as the container div.
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault()
    void terminalStreams.copyOrPaste(sessionId)
  })
}

async function fitAndResize(sessionId: string): Promise<void> {
  const inst = terminalStreams.getInstance(sessionId)
  const container = containerRef.value
  if (!inst || !container || container.clientWidth === 0 || container.clientHeight === 0) {
    return
  }
  await terminalStreams.flushPredictions(sessionId)
  const latestInst = terminalStreams.getInstance(sessionId)
  const latestContainer = containerRef.value
  if (
    unmounted ||
    isStale(sessionId) ||
    latestInst !== inst ||
    !latestContainer ||
    latestContainer.clientWidth === 0 ||
    latestContainer.clientHeight === 0
  ) {
    return
  }
  inst.fit.fit()
  terminalStreams.resize(sessionId, inst.term.cols, inst.term.rows)
}

/** True once the active session/tab-visibility has changed since `sessionId` was captured — an
 * overlapping call for a session the user has since switched away from must not touch it. */
function isStale(sessionId: string): boolean {
  return sessionId !== sessions.activeSessionId || !props.active
}

/** Opens (once) and fits the terminal for whichever session is active, but only while this tab is actually visible. */
async function syncActiveTerminal(): Promise<void> {
  if (!props.active) {
    return
  }
  const sessionId = sessions.activeSessionId
  if (!sessionId || sessions.status !== 'connected') {
    return
  }
  await terminalStreams.ensureTerminal(sessionId)
  if (isStale(sessionId)) {
    return
  }
  // A freshly-created terminal's v-for container hasn't rendered yet at this
  // point (ensureTerminal only just pushed to knownSessionIds) — wait a tick so
  // attachContainer's term.open() has run before fitting.
  await nextTick()
  if (isStale(sessionId)) {
    return
  }
  terminalStreams.syncAppearance(sessionId)
  activateWebglForSession(sessionId)
  await fitAndResize(sessionId)
  // Focus so keystrokes land in the shell immediately — without this the user
  // has to click inside the terminal before any key (incl. Ctrl+C) works.
  if (!isStale(sessionId)) {
    terminalStreams.focus(sessionId)
  }
}

watch(() => [props.active, sessions.activeSessionId] as const, () => void syncActiveTerminal(), {
  immediate: true
})

let resizeTimer: ReturnType<typeof setTimeout> | null = null
let remoteResizeTimer: ReturnType<typeof setTimeout> | null = null
let unmounted = false

function onWindowResize(): void {
  if (resizeTimer !== null) {
    clearTimeout(resizeTimer)
  }
  if (remoteResizeTimer !== null) {
    clearTimeout(remoteResizeTimer)
  }
  resizeTimer = setTimeout(() => {
    resizeTimer = null
    const sessionId = sessions.activeSessionId
    const inst = sessionId ? terminalStreams.getInstance(sessionId) : undefined
    const container = containerRef.value
    if (!props.active || !sessionId || !inst || !container || container.clientWidth === 0 || container.clientHeight === 0) {
      return
    }
    void terminalStreams.flushPredictions(sessionId).then(() => {
      const latestInst = terminalStreams.getInstance(sessionId)
      const latestContainer = containerRef.value
      if (
        unmounted ||
        !props.active ||
        sessionId !== sessions.activeSessionId ||
        latestInst !== inst ||
        !latestContainer ||
        latestContainer.clientWidth === 0 ||
        latestContainer.clientHeight === 0
      ) {
        return
      }
      inst.fit.fit()
      if (remoteResizeTimer !== null) {
        clearTimeout(remoteResizeTimer)
      }
      remoteResizeTimer = setTimeout(() => {
        remoteResizeTimer = null
        const activeId = sessions.activeSessionId
        const activeInst = activeId ? terminalStreams.getInstance(activeId) : undefined
        if (!unmounted && props.active && activeId && activeInst) {
          terminalStreams.resize(activeId, activeInst.term.cols, activeInst.term.rows)
        }
      }, 150)
    })
  }, 50)
}

const searchOpen = ref(false)
const searchBarRef = ref<InstanceType<typeof LogSearchBar> | null>(null)
const searchQuery = ref('')
const caseSensitive = ref(false)
const isRegex = ref(false)
const matchCount = ref(0)
const currentMatch = ref(0)
let resultsSub: { dispose: () => void } | null = null

const SEARCH_DECORATIONS = {
  matchOverviewRuler: '#d29922',
  activeMatchColorOverviewRuler: '#f2cc60',
  matchBackground: '#5a4a1a',
  activeMatchBackground: '#9e6a03'
}

function activeInstance(): ReturnType<typeof terminalStreams.getInstance> {
  const sessionId = sessions.activeSessionId
  return sessionId ? terminalStreams.getInstance(sessionId) : undefined
}

function runSearch(forward: boolean): void {
  const inst = activeInstance()
  if (!inst) {
    return
  }
  if (!searchQuery.value) {
    inst.search.clearDecorations()
    matchCount.value = 0
    currentMatch.value = 0
    return
  }
  const options = { caseSensitive: caseSensitive.value, regex: isRegex.value, decorations: SEARCH_DECORATIONS }
  if (forward) {
    inst.search.findNext(searchQuery.value, options)
  } else {
    inst.search.findPrevious(searchQuery.value, options)
  }
}

function openSearch(): void {
  if (!props.active) {
    return
  }
  const inst = activeInstance()
  if (!inst) {
    return
  }
  searchOpen.value = true
  resultsSub?.dispose()
  resultsSub = inst.search.onDidChangeResults(({ resultIndex, resultCount }) => {
    matchCount.value = resultCount
    currentMatch.value = resultCount > 0 && resultIndex >= 0 ? resultIndex + 1 : 0
  })
  runSearch(true)
  searchBarRef.value?.focusInput()
}

function onTerminalSearchEvent(event: Event): void {
  const detail = event instanceof CustomEvent ? (event.detail as { toggle?: boolean } | undefined) : undefined
  if (detail?.toggle && searchOpen.value) {
    closeSearch()
    return
  }
  openSearch()
}

function closeSearch(): void {
  searchOpen.value = false
  resultsSub?.dispose()
  resultsSub = null
  activeInstance()?.search.clearDecorations()
  const sessionId = sessions.activeSessionId
  if (sessionId) {
    terminalStreams.focus(sessionId)
  }
}

watch(
  () => sessions.activeSessionId,
  (_nextId, prevId) => {
    if (!searchOpen.value) {
      return
    }
    if (prevId) {
      terminalStreams.getInstance(prevId)?.search.clearDecorations()
    }
    resultsSub?.dispose()
    resultsSub = null
    const nextInst = activeInstance()
    if (!nextInst) {
      searchOpen.value = false
      matchCount.value = 0
      currentMatch.value = 0
      return
    }
    resultsSub = nextInst.search.onDidChangeResults(({ resultIndex, resultCount }) => {
      matchCount.value = resultCount
      currentMatch.value = resultCount > 0 && resultIndex >= 0 ? resultIndex + 1 : 0
    })
    runSearch(true)
  }
)

watch([searchQuery, caseSensitive, isRegex], () => {
  if (searchOpen.value) {
    runSearch(true)
  }
})

const containerRef = ref<HTMLElement | null>(null)
let resizeObserver: ResizeObserver | null = null
let resizeRaf = 0

onMounted(() => {
  window.addEventListener('resize', onWindowResize)
  window.addEventListener(TERMINAL_SEARCH_EVENT, onTerminalSearchEvent)
  window.addEventListener(TERMINAL_QUICK_BAR_EVENT, onTerminalQuickBarEvent)
  
  resizeObserver = new ResizeObserver(() => {
    if (resizeRaf) cancelAnimationFrame(resizeRaf)
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = 0
      onWindowResize()
    })
  })
  if (containerRef.value) {
    resizeObserver.observe(containerRef.value)
  }
})

onBeforeUnmount(() => {
  unmounted = true
  attachedSessions.clear()
  webglPool.disposeAll()
  window.removeEventListener('resize', onWindowResize)
  window.removeEventListener(TERMINAL_SEARCH_EVENT, onTerminalSearchEvent)
  window.removeEventListener(TERMINAL_QUICK_BAR_EVENT, onTerminalQuickBarEvent)
  resultsSub?.dispose()
  resizeObserver?.disconnect()
  if (resizeRaf) {
    cancelAnimationFrame(resizeRaf)
    resizeRaf = 0
  }
  if (resizeTimer !== null) {
    clearTimeout(resizeTimer)
  }
  if (remoteResizeTimer !== null) {
    clearTimeout(remoteResizeTimer)
  }
  if (zoomPillTimer !== null) {
    clearTimeout(zoomPillTimer)
  }
  if (zoomResizeTimer !== null) {
    clearTimeout(zoomResizeTimer)
  }
})
</script>

<template>
  <div class="flex h-full w-full flex-col">
    <div ref="containerRef" class="relative min-h-0 flex-1" @wheel="onTerminalWheel">
      <div
        v-if="zoomPillVisible"
        class="ferry-glass-menu pointer-events-none absolute right-3 top-2 z-20 rounded-full border border-[var(--ferry-panel-border)] px-2.5 py-0.5 font-mono text-2xs font-medium tabular-nums text-default shadow-sm"
      >
        {{ ui.effectiveTerminalFontSize }}px
      </div>
      <div
        v-if="
          sessions.activeSessionId &&
          !companion.quietMode &&
          !quickBarOpen &&
          terminalStreams.lastErrorBySession[sessions.activeSessionId] &&
          !terminalStreams.exitedSessionIds.includes(sessions.activeSessionId)
        "
        data-fix-last-command-chip
        class="absolute bottom-3 right-3 z-10 flex items-center gap-1 rounded-full border border-[var(--ferry-panel-border)] bg-default p-0.5 pl-2 shadow-md"
      >
        <UButton
          icon="i-lucide-sparkles"
          color="neutral"
          variant="ghost"
          size="xs"
          :ui="{ leadingIcon: 'text-primary' }"
          @click="onFixLastCommand"
        >
          Fix last command
        </UButton>
        <UTooltip text="Dismiss suggestion">
          <UButton
            icon="i-lucide-x"
            color="neutral"
            variant="ghost"
            size="xs"
            aria-label="Dismiss error suggestion"
            @click="terminalStreams.dismissLastError(sessions.activeSessionId)"
          />
        </UTooltip>
      </div>
      <TerminalCommandBar
        :open="quickBarOpen"
        :initial-prompt="quickBarInitialPrompt"
        @close="closeQuickBar"
      />
      <div
        v-if="sessions.activeSessionId && terminalStreams.exitedSessionIds.includes(sessions.activeSessionId)"
        class="absolute bottom-3 right-3 z-10"
      >
        <UButton icon="i-lucide-rotate-cw" size="sm" @click="terminalStreams.restart(sessions.activeSessionId)">
          Restart shell
        </UButton>
      </div>
      <div v-if="searchOpen" class="absolute right-3 top-1 z-10 rounded-md border border-muted bg-default shadow-md">
        <LogSearchBar
          ref="searchBarRef"
          v-model="searchQuery"
          v-model:case-sensitive="caseSensitive"
          v-model:is-regex="isRegex"
          :match-count="matchCount"
          :current-match="currentMatch"
          :show-log-controls="false"
          :show-close="true"
          placeholder="Find in terminal…"
          @next="runSearch(true)"
          @prev="runSearch(false)"
          @close="closeSearch"
        />
      </div>
      <p v-if="!sessions.activeSessionId" class="px-3 py-6 text-center text-xs text-muted">
        No active site connection
      </p>
      <p
        v-else-if="!terminalStreams.knownSessionIds.includes(sessions.activeSessionId)"
        class="px-3 py-6 text-center text-xs text-muted"
      >
        Opening terminal…
      </p>
      <div
        v-for="sessionId in terminalStreams.knownSessionIds"
        :key="sessionId"
        v-show="sessionId === sessions.activeSessionId"
        class="h-full w-full px-4 py-3"
        :style="{ backgroundColor: ui.terminalAppearance.theme.background }"
      >
        <div
          class="h-full w-full"
          :ref="(el) => attachContainer(sessionId, el as Element | null)"
        />
      </div>
    </div>
  </div>
</template>
