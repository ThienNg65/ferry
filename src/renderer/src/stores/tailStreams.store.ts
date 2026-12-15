import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { EVENT_CHANNELS, INVOKE_CHANNELS, SEND_CHANNELS } from '@shared/contract'
import type {
  TailAckEvent,
  TailClearResult,
  TailEndEvent,
  TailMetaEvent,
  TailNoticeEvent,
  TailRangeResult,
  TailReadyEvent,
  TailSearchRequest,
  TailSearchResult,
  TailSliceItem,
  TailSliceResult,
  TailStartResult
} from '@shared/contract'
import { FREE_MAX_ACTIVE_TAILS } from '@shared/license'
import { IpcError, invoke, onEvent } from '../api'
import { useLicenseStore } from './license.store'
import { useTailLimitDialog } from '../composables/useTailLimitDialog'

export interface OpenTail {
  tailId: string
  sessionId: string
  remotePath: string
}

export interface TailStreamMeta {
  total: number
  seqStart: number
  nextSeq: number
  dropped: number
}

export type TailStreamStatus = 'connecting' | 'streaming' | 'ended' | 'error'

export const MAX_TAIL_LINES = 100_000
const MAX_OVERSCAN_CACHE_ENTRIES = 1_200
const MAX_CLOSED_TOMBSTONES = 500

const overscanCache = new Map<string, Map<number, TailSliceItem>>()
const recentLinesCache = new Map<string, string[]>()

export const useTailStreamsStore = defineStore('tailStreams', () => {
  const tabs = ref<OpenTail[]>([])
  const activeTailId = ref<string | null>(null)

  const metaMap = ref<Record<string, TailStreamMeta>>({})
  const statusMap = ref<Record<string, TailStreamStatus>>({})
  const endedMap = ref<Record<string, boolean>>({})
  const errorMap = ref<Record<string, string | undefined>>({})
  const unreadMap = ref<Record<string, number>>({})
  const startedAtMap = ref<Record<string, number>>({})
  const droppedCountMap = ref<Record<string, number>>({})
  const receivedCountMap = ref<Record<string, number>>({})
  const openingCount = ref(0)

  const liveTabs = computed(() =>
    tabs.value.filter((t) => {
      const s = statusMap.value[t.tailId]
      return s === 'connecting' || s === 'streaming'
    })
  )

  function activeSlotCount(excludeTailId?: string): number {
    let live = 0
    for (const tab of liveTabs.value) {
      if (tab.tailId !== excludeTailId) live += 1
    }
    return live + openingCount.value
  }

  watch(activeTailId, (newId) => {
    if (newId && unreadMap.value[newId]) {
      unreadMap.value = { ...unreadMap.value, [newId]: 0 }
    }
  })

  const openingPromises = new Map<string, Promise<void>>()
  const restartingPromises = new Map<string, Promise<void>>()
  const closedIds = new Set<string>()
  const sessionCloseCounts = new Map<string, number>()

  function markClosed(tailId: string): void {
    closedIds.add(tailId)
    if (closedIds.size > MAX_CLOSED_TOMBSTONES) {
      const oldest = closedIds.values().next().value
      if (oldest !== undefined) {
        closedIds.delete(oldest)
      }
    }
  }

  function sendAck(tailId: string, bytes: number): void {
    if (bytes > 0 && typeof window !== 'undefined' && typeof window.api?.send === 'function') {
      const ack: TailAckEvent = { tailId, bytes }
      window.api.send(SEND_CHANNELS.tailAck, ack)
    }
  }

  function markStreaming(tailId: string): void {
    const current = statusMap.value[tailId]
    if (current !== 'ended' && current !== 'error') {
      statusMap.value[tailId] = 'streaming'
    }
  }

  onEvent<TailReadyEvent>(EVENT_CHANNELS.tailReady, (evt) => {
    if (closedIds.has(evt.tailId)) return
    markStreaming(evt.tailId)
  })

  onEvent<TailMetaEvent>(EVENT_CHANNELS.tailMeta, (evt) => {
    const bytes = typeof evt.bytes === 'number' && evt.bytes > 0 ? evt.bytes : 0
    if (closedIds.has(evt.tailId)) {
      sendAck(evt.tailId, bytes)
      return
    }
    metaMap.value = {
      ...metaMap.value,
      [evt.tailId]: {
        total: evt.total,
        seqStart: evt.seqStart,
        nextSeq: evt.nextSeq,
        dropped: evt.dropped
      }
    }
    if (evt.added > 0) {
      receivedCountMap.value = {
        ...receivedCountMap.value,
        [evt.tailId]: (receivedCountMap.value[evt.tailId] || 0) + evt.added
      }
      if (activeTailId.value !== evt.tailId) {
        unreadMap.value = {
          ...unreadMap.value,
          [evt.tailId]: (unreadMap.value[evt.tailId] || 0) + evt.added
        }
      }
    }
    if (evt.dropped > 0) {
      droppedCountMap.value = {
        ...droppedCountMap.value,
        [evt.tailId]: (droppedCountMap.value[evt.tailId] || 0) + evt.dropped
      }
      const cached = overscanCache.get(evt.tailId)
      if (cached && cached.size > 0) {
        for (const seq of cached.keys()) {
          if (seq < evt.seqStart) cached.delete(seq)
        }
      }
    }
    if (evt.recentLines && evt.recentLines.length > 0) {
      recentLinesCache.set(evt.tailId, evt.recentLines)
    }
    markStreaming(evt.tailId)
    sendAck(evt.tailId, bytes)
  })

  onEvent<TailNoticeEvent>(EVENT_CHANNELS.tailNotice, (evt) => {
    if (closedIds.has(evt.tailId)) return
    markStreaming(evt.tailId)
  })

  onEvent<TailEndEvent>(EVENT_CHANNELS.tailEnd, (evt) => {
    if (closedIds.has(evt.tailId)) return
    endedMap.value[evt.tailId] = true
    if (evt.error) {
      errorMap.value[evt.tailId] = evt.error
      statusMap.value[evt.tailId] = 'error'
    } else {
      statusMap.value[evt.tailId] = 'ended'
    }
  })

  onEvent(EVENT_CHANNELS.sidecarDisconnected, () => {
    openingCount.value = 0
    for (const tab of tabs.value) {
      const status = statusMap.value[tab.tailId]
      if (status === 'connecting' || status === 'streaming') {
        endedMap.value[tab.tailId] = true
        errorMap.value[tab.tailId] = 'Background service disconnected'
        statusMap.value[tab.tailId] = 'error'
      }
    }
  })

  function initTailState(tailId: string): void {
    closedIds.delete(tailId)
    const preEnded = endedMap.value[tailId] === true
    const preError = errorMap.value[tailId]
    const preStatus = statusMap.value[tailId]

    metaMap.value = {
      ...metaMap.value,
      [tailId]: metaMap.value[tailId] ?? { total: 0, seqStart: 0, nextSeq: 0, dropped: 0 }
    }
    endedMap.value[tailId] = preEnded
    errorMap.value[tailId] = preError
    statusMap.value[tailId] = preEnded
      ? preError
        ? 'error'
        : 'ended'
      : preStatus === 'streaming'
        ? 'streaming'
        : 'connecting'
    unreadMap.value = { ...unreadMap.value, [tailId]: unreadMap.value[tailId] ?? 0 }
    startedAtMap.value = { ...startedAtMap.value, [tailId]: startedAtMap.value[tailId] ?? Date.now() }
    droppedCountMap.value = { ...droppedCountMap.value, [tailId]: droppedCountMap.value[tailId] ?? 0 }
    receivedCountMap.value = { ...receivedCountMap.value, [tailId]: receivedCountMap.value[tailId] ?? 0 }
  }

  function cleanupTailState(tailId: string): void {
    const nextMeta = { ...metaMap.value }
    delete nextMeta[tailId]
    metaMap.value = nextMeta

    delete statusMap.value[tailId]
    delete endedMap.value[tailId]
    delete errorMap.value[tailId]

    const nextUnread = { ...unreadMap.value }
    delete nextUnread[tailId]
    unreadMap.value = nextUnread

    const nextStarted = { ...startedAtMap.value }
    delete nextStarted[tailId]
    startedAtMap.value = nextStarted

    const nextDropped = { ...droppedCountMap.value }
    delete nextDropped[tailId]
    droppedCountMap.value = nextDropped

    const nextReceived = { ...receivedCountMap.value }
    delete nextReceived[tailId]
    receivedCountMap.value = nextReceived

    overscanCache.delete(tailId)
    recentLinesCache.delete(tailId)
  }

  function getLineCount(tailId: string): number {
    return metaMap.value[tailId]?.total ?? 0
  }

  function getRecentLines(tailId: string, limit = 15): string[] {
    const list = recentLinesCache.get(tailId) ?? []
    return list.slice(-limit)
  }

  function getCachedItem(tailId: string, seq: number): TailSliceItem | undefined {
    return overscanCache.get(tailId)?.get(seq)
  }

  async function fetchSlice(
    tailId: string,
    startOffset: number,
    count: number,
    filtered = false
  ): Promise<TailSliceResult> {
    const result = await invoke<TailSliceResult>(INVOKE_CHANNELS.tailSlice, {
      tailId,
      startOffset,
      count,
      filtered
    })
    if (!filtered && result.items.length > 0) {
      let cache = overscanCache.get(tailId)
      if (!cache) {
        cache = new Map()
        overscanCache.set(tailId, cache)
      }
      if (cache.size + result.items.length > MAX_OVERSCAN_CACHE_ENTRIES) {
        cache.clear()
      }
      for (const item of result.items) {
        cache.set(item.seq, item)
      }
    }
    return result
  }

  async function search(req: TailSearchRequest): Promise<TailSearchResult> {
    return invoke<TailSearchResult>(INVOKE_CHANNELS.tailSearch, req)
  }

  async function copyRange(
    tailId: string,
    startSeq: number,
    endSeq: number,
    stripAnsi = true
  ): Promise<TailRangeResult> {
    return invoke<TailRangeResult>(INVOKE_CHANNELS.tailRange, {
      tailId,
      startSeq,
      endSeq,
      stripAnsi
    })
  }

  async function open(sessionId: string, remotePath: string): Promise<boolean> {
    const existing = tabs.value.find((t) => t.sessionId === sessionId && t.remotePath === remotePath)
    if (existing) {
      activeTailId.value = existing.tailId
      unreadMap.value = { ...unreadMap.value, [existing.tailId]: 0 }
      return true
    }

    const key = `${sessionId}\0${remotePath}`
    const inFlight = openingPromises.get(key)
    if (inFlight) {
      await inFlight
      return tabs.value.some((t) => t.sessionId === sessionId && t.remotePath === remotePath)
    }

    if (!useLicenseStore().isPro && activeSlotCount() >= FREE_MAX_ACTIVE_TAILS) {
      useTailLimitDialog().open({ kind: 'open', sessionId, remotePath })
      return false
    }

    const closeCountAtStart = sessionCloseCounts.get(sessionId) ?? 0
    let opened = false
    const attempt = (async () => {
      openingCount.value += 1
      try {
        const result = await invoke<TailStartResult>(INVOKE_CHANNELS.tailStart, { sessionId, remotePath })
        if ((sessionCloseCounts.get(sessionId) ?? 0) !== closeCountAtStart) {
          markClosed(result.tailId)
          cleanupTailState(result.tailId)
          await invoke<void>(INVOKE_CHANNELS.tailStop, { tailId: result.tailId, discardBuffer: true }).catch(() => {})
          return
        }
        initTailState(result.tailId)
        tabs.value.push({ tailId: result.tailId, sessionId, remotePath })
        activeTailId.value = result.tailId
        unreadMap.value = { ...unreadMap.value, [result.tailId]: 0 }
        opened = true
      } catch (e) {
        if (e instanceof IpcError && e.code === 'PRO_REQUIRED' && e.proFeature === 'log_tail') {
          useTailLimitDialog().open({ kind: 'open', sessionId, remotePath }, e.message)
          return
        }
        throw e
      } finally {
        openingCount.value = Math.max(0, openingCount.value - 1)
        openingPromises.delete(key)
      }
    })()

    openingPromises.set(key, attempt)
    await attempt
    return opened
  }

  async function restart(tailId: string): Promise<boolean> {
    const existingRestart = restartingPromises.get(tailId)
    if (existingRestart) {
      await existingRestart
      return tabs.value.some((t) => t.tailId === tailId && (statusMap.value[t.tailId] === 'connecting' || statusMap.value[t.tailId] === 'streaming'))
    }
    const tab = tabs.value.find((t) => t.tailId === tailId)
    if (!tab) return false

    if (!useLicenseStore().isPro && activeSlotCount(tailId) >= FREE_MAX_ACTIVE_TAILS) {
      useTailLimitDialog().open({ kind: 'restart', tailId, sessionId: tab.sessionId, remotePath: tab.remotePath })
      return false
    }

    let restarted = false
    const run = (async () => {
      const wasEnded = endedMap.value[tailId] === true
      statusMap.value[tailId] = 'connecting'
      endedMap.value[tailId] = false
      errorMap.value[tailId] = undefined

      if (!wasEnded) {
        markClosed(tailId)
        try {
          await invoke<void>(INVOKE_CHANNELS.tailStop, tailId)
        } catch {
        }
      }

      const liveTab = tabs.value.find((t) => t.tailId === tailId)
      if (!liveTab) {
        return
      }
      statusMap.value[tailId] = 'connecting'
      endedMap.value[tailId] = false
      errorMap.value[tailId] = undefined

      const closeCountAtStart = sessionCloseCounts.get(liveTab.sessionId) ?? 0
      let result: TailStartResult
      try {
        result = await invoke<TailStartResult>(INVOKE_CHANNELS.tailStart, {
          sessionId: liveTab.sessionId,
          remotePath: liveTab.remotePath
        })
      } catch (e) {
        if (e instanceof IpcError && e.code === 'PRO_REQUIRED' && e.proFeature === 'log_tail') {
          if (tabs.value.some((t) => t.tailId === tailId)) {
            endedMap.value[tailId] = true
            statusMap.value[tailId] = 'ended'
          }
          useTailLimitDialog().open({ kind: 'restart', tailId, sessionId: liveTab.sessionId, remotePath: liveTab.remotePath }, e.message)
          return
        }
        if (tabs.value.some((t) => t.tailId === tailId)) {
          const msg = e instanceof Error ? e.message : String(e)
          endedMap.value[tailId] = true
          errorMap.value[tailId] = msg
          statusMap.value[tailId] = 'error'
        }
        throw e
      }

      const currentIndex = tabs.value.findIndex((t) => t.tailId === tailId)
      const currentTab = currentIndex >= 0 ? tabs.value[currentIndex] : null
      if (
        !currentTab ||
        (sessionCloseCounts.get(currentTab.sessionId) ?? 0) !== closeCountAtStart
      ) {
        markClosed(result.tailId)
        cleanupTailState(result.tailId)
        await invoke<void>(INVOKE_CHANNELS.tailStop, { tailId: result.tailId, discardBuffer: true }).catch(() => {})
        return
      }
      initTailState(result.tailId)
      const nextTabs = [...tabs.value]
      nextTabs[currentIndex] = {
        tailId: result.tailId,
        sessionId: currentTab.sessionId,
        remotePath: currentTab.remotePath
      }
      tabs.value = nextTabs
      if (activeTailId.value === tailId) {
        activeTailId.value = result.tailId
        unreadMap.value = { ...unreadMap.value, [result.tailId]: 0 }
      }
      markClosed(tailId)
      cleanupTailState(tailId)
      void invoke<void>(INVOKE_CHANNELS.tailStop, { tailId, discardBuffer: true }).catch(() => {})
      restarted = true
    })().finally(() => {
      restartingPromises.delete(tailId)
    })

    restartingPromises.set(tailId, run)
    await run
    return restarted
  }

  async function clear(tailId: string): Promise<void> {
    overscanCache.delete(tailId)
    recentLinesCache.delete(tailId)
    unreadMap.value = { ...unreadMap.value, [tailId]: 0 }
    droppedCountMap.value = { ...droppedCountMap.value, [tailId]: 0 }
    receivedCountMap.value = { ...receivedCountMap.value, [tailId]: 0 }
    try {
      const res = await invoke<TailClearResult>(INVOKE_CHANNELS.tailClear, tailId)
      metaMap.value = {
        ...metaMap.value,
        [tailId]: {
          total: 0,
          seqStart: res?.seqStart ?? 0,
          nextSeq: res?.nextSeq ?? 0,
          dropped: 0
        }
      }
    } catch {
      metaMap.value = {
        ...metaMap.value,
        [tailId]: { total: 0, seqStart: 0, nextSeq: 0, dropped: 0 }
      }
    }
  }

  async function stop(tailId: string): Promise<void> {
    if (!tabs.value.some((t) => t.tailId === tailId)) return
    endedMap.value[tailId] = true
    statusMap.value[tailId] = 'ended'
    try {
      await invoke<void>(INVOKE_CHANNELS.tailStop, tailId)
    } catch {
    }
  }

  async function stopOtherSessions(keepSessionId: string): Promise<void> {
    const targets = liveTabs.value.filter((t) => t.sessionId !== keepSessionId)
    await Promise.all(targets.map((t) => stop(t.tailId)))
  }

  async function close(tailId: string): Promise<void> {
    markClosed(tailId)
    tabs.value = tabs.value.filter((t) => t.tailId !== tailId)
    if (activeTailId.value === tailId) {
      activeTailId.value = tabs.value[0]?.tailId ?? null
    }
    cleanupTailState(tailId)
    try {
      await invoke<void>(INVOKE_CHANNELS.tailStop, { tailId, discardBuffer: true })
    } catch {
    }
  }

  async function closeAll(): Promise<void> {
    const all = [...tabs.value]
    await Promise.all(all.map((t) => close(t.tailId)))
  }

  async function closeOthers(keepTailId: string): Promise<void> {
    const targets = tabs.value.filter((t) => t.tailId !== keepTailId)
    await Promise.all(targets.map((t) => close(t.tailId)))
  }

  async function closeForSession(sessionId: string): Promise<void> {
    sessionCloseCounts.set(sessionId, (sessionCloseCounts.get(sessionId) ?? 0) + 1)
    if (sessionCloseCounts.size > MAX_CLOSED_TOMBSTONES) {
      const oldest = sessionCloseCounts.keys().next().value
      if (oldest !== undefined) {
        sessionCloseCounts.delete(oldest)
      }
    }
    const targets = tabs.value.filter((t) => t.sessionId === sessionId)
    await Promise.all(targets.map((t) => close(t.tailId)))
  }

  function rebindSession(oldSessionId: string, newSessionId: string): void {
    if (!oldSessionId || oldSessionId === newSessionId) return
    let changed = false
    const nextTabs = tabs.value.map((t) => {
      if (t.sessionId === oldSessionId) {
        changed = true
        return { ...t, sessionId: newSessionId }
      }
      return t
    })
    if (changed) {
      tabs.value = nextTabs
    }
  }

  async function reconnectForSession(sessionId: string): Promise<void> {
    const candidates = tabs.value.filter(
      (t) => t.sessionId === sessionId && (endedMap.value[t.tailId] || statusMap.value[t.tailId] === 'error')
    )
    if (candidates.length === 0) return
    const isPro = useLicenseStore().isPro
    for (const tab of candidates) {
      if (!isPro && activeSlotCount(tab.tailId) >= FREE_MAX_ACTIVE_TAILS) {
        endedMap.value[tab.tailId] = true
        statusMap.value[tab.tailId] = 'ended'
        errorMap.value[tab.tailId] = 'Paused (Free limit)'
        continue
      }
      statusMap.value[tab.tailId] = 'connecting'
      endedMap.value[tab.tailId] = false
      errorMap.value[tab.tailId] = undefined
      try {
        const result = await invoke<TailStartResult>(INVOKE_CHANNELS.tailStart, {
          sessionId,
          remotePath: tab.remotePath,
          historyLines: 0,
          reconnectedMarker: true
        })
        initTailState(result.tailId)
        const idx = tabs.value.findIndex((t) => t.tailId === tab.tailId)
        if (idx >= 0) {
          const nextTabs = [...tabs.value]
          nextTabs[idx] = { tailId: result.tailId, sessionId, remotePath: tab.remotePath }
          tabs.value = nextTabs
        }
        if (activeTailId.value === tab.tailId) {
          activeTailId.value = result.tailId
          unreadMap.value = { ...unreadMap.value, [result.tailId]: 0 }
        }
        markClosed(tab.tailId)
        cleanupTailState(tab.tailId)
      } catch (e) {
        endedMap.value[tab.tailId] = true
        statusMap.value[tab.tailId] = 'error'
        errorMap.value[tab.tailId] = e instanceof Error ? e.message : String(e)
      }
    }
  }

  return {
    tabs,
    liveTabs,
    activeTailId,
    metaMap,
    statusMap,
    endedMap,
    errorMap,
    unreadMap,
    startedAtMap,
    droppedCountMap,
    receivedCountMap,
    openingCount,
    getLineCount,
    getRecentLines,
    getCachedItem,
    fetchSlice,
    search,
    copyRange,
    open,
    restart,
    stop,
    stopOtherSessions,
    clear,
    close,
    closeAll,
    closeOthers,
    closeForSession,
    rebindSession,
    reconnectForSession
  }
})
