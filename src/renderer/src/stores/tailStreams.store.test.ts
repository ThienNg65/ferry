import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { EVENT_CHANNELS, INVOKE_CHANNELS } from '@shared/contract'
import * as api from '../api'

const eventHandlers = new Map<string, Set<(payload: unknown) => void>>()

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>()
  return {
    IpcError: actual.IpcError,
    invoke: vi.fn(),
    onEvent: vi.fn((channel: string, cb: (payload: unknown) => void) => {
      let set = eventHandlers.get(channel)
      if (!set) {
        set = new Set()
        eventHandlers.set(channel, set)
      }
      set.add(cb)
      return () => {
        set?.delete(cb)
      }
    })
  }
})

function emitEvent(channel: string, payload: unknown): void {
  const handlers = eventHandlers.get(channel)
  if (!handlers) return
  for (const cb of handlers) {
    cb(payload)
  }
}

describe('tailStreams.store', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    eventHandlers.clear()
    vi.clearAllMocks()
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('tracks openingCount, deduplicates open() in-flight and existing tabs, and transitions connecting -> streaming -> ended/error', async () => {
    let resolveStart!: (val: { tailId: string }) => void
    vi.mocked(api.invoke).mockImplementation((channel) => {
      if (channel === INVOKE_CHANNELS.tailStart) {
        return new Promise((resolve) => {
          resolveStart = resolve as typeof resolveStart
        })
      }
      return Promise.resolve(undefined)
    })

    const { useTailStreamsStore } = await import('./tailStreams.store')
    const { useLicenseStore } = await import('./license.store')
    useLicenseStore().status = { ...useLicenseStore().status, tier: 'personal', isPro: true }
    const store = useTailStreamsStore()

    const p1 = store.open('sess-1', '/var/log/app.log')
    const p2 = store.open('sess-1', '/var/log/app.log')
    expect(store.openingCount).toBe(1)

    resolveStart({ tailId: 'tail-1' })
    await Promise.all([p1, p2])

    expect(store.openingCount).toBe(0)
    expect(store.tabs).toHaveLength(1)
    expect(store.activeTailId).toBe('tail-1')
    expect(store.statusMap['tail-1']).toBe('connecting')
    expect(vi.mocked(api.invoke)).toHaveBeenCalledTimes(1)

    // tail:ready transitions connecting -> streaming even with empty file
    emitEvent(EVENT_CHANNELS.tailReady, { tailId: 'tail-1' })
    expect(store.statusMap['tail-1']).toBe('streaming')

    // Re-opening same path activates tab without calling tail:start again
    await store.open('sess-1', '/var/log/app.log')
    expect(vi.mocked(api.invoke)).toHaveBeenCalledTimes(1)

    // tail:end without error -> ended
    emitEvent(EVENT_CHANNELS.tailEnd, { tailId: 'tail-1' })
    expect(store.statusMap['tail-1']).toBe('ended')
    expect(store.endedMap['tail-1']).toBe(true)
    expect(store.errorMap['tail-1']).toBeUndefined()
  })

  it('preserves lines and errors emitted before tail:start resolves', async () => {
    let resolveStart!: (val: { tailId: string }) => void
    vi.mocked(api.invoke).mockImplementation((channel) => {
      if (channel === INVOKE_CHANNELS.tailStart) {
        return new Promise((resolve) => {
          resolveStart = resolve as typeof resolveStart
        })
      }
      return Promise.resolve(undefined)
    })

    const { useTailStreamsStore } = await import('./tailStreams.store')
    const { useLicenseStore } = await import('./license.store')
    useLicenseStore().status = { ...useLicenseStore().status, tier: 'personal', isPro: true }
    const store = useTailStreamsStore()

    const opening = store.open('sess-1', '/var/log/fast.log')
    emitEvent(EVENT_CHANNELS.tailMeta, { tailId: 'tail-fast', total: 2, seqStart: 0, nextSeq: 2, added: 2, dropped: 0, recentLines: ['early line 1', 'rotated'] })
    emitEvent(EVENT_CHANNELS.tailNotice, { tailId: 'tail-fast', message: 'rotated' })
    emitEvent(EVENT_CHANNELS.tailEnd, { tailId: 'tail-fast', error: 'permission denied' })

    resolveStart({ tailId: 'tail-fast' })
    await opening

    expect(store.getLineCount('tail-fast')).toBe(2)
    expect(store.getRecentLines('tail-fast')).toEqual(['early line 1', 'rotated'])
    expect(store.endedMap['tail-fast']).toBe(true)
    expect(store.errorMap['tail-fast']).toBe('permission denied')
    expect(store.statusMap['tail-fast']).toBe('error')
  })

  it('tracks metaMap totals, dropped counts, and overscan slice cache', async () => {
    vi.mocked(api.invoke).mockImplementation(async (channel) => {
      if (channel === INVOKE_CHANNELS.tailStart) return { tailId: 'tail-buf' }
      if (channel === INVOKE_CHANNELS.tailSlice) {
        return {
          total: 100,
          filteredTotal: 0,
          seqStart: 2,
          nextSeq: 102,
          items: [{ seq: 2, raw: 'line-2' }, { seq: 3, raw: 'line-3' }]
        }
      }
      return undefined
    })
    const { useTailStreamsStore } = await import('./tailStreams.store')
    const store = useTailStreamsStore()

    await store.open('sess-1', '/var/log/big.log')
    emitEvent(EVENT_CHANNELS.tailMeta, { tailId: 'tail-buf', total: 100, seqStart: 0, nextSeq: 100, added: 100, dropped: 0 })
    expect(store.statusMap['tail-buf']).toBe('streaming')
    expect(store.getLineCount('tail-buf')).toBe(100)
    expect(store.receivedCountMap['tail-buf']).toBe(100)

    const slice = await store.fetchSlice('tail-buf', 0, 2, false)
    expect(slice.items).toHaveLength(2)
    expect(store.getCachedItem('tail-buf', 2)?.raw).toBe('line-2')

    emitEvent(EVENT_CHANNELS.tailMeta, { tailId: 'tail-buf', total: 100, seqStart: 2, nextSeq: 102, added: 2, dropped: 2 })
    expect(store.droppedCountMap['tail-buf']).toBe(2)
    expect(store.metaMap['tail-buf'].seqStart).toBe(2)
  })

  it('ignores post-close events and cleans up even when tailStop rejects', async () => {
    let counter = 0
    vi.mocked(api.invoke).mockImplementation(async (channel) => {
      if (channel === INVOKE_CHANNELS.tailStart) {
        counter += 1
        return { tailId: `tail-${counter}` }
      }
      if (channel === INVOKE_CHANNELS.tailStop) {
        throw new Error('ipc closed')
      }
      return undefined
    })

    const { useTailStreamsStore } = await import('./tailStreams.store')
    const { useLicenseStore } = await import('./license.store')
    useLicenseStore().status = { ...useLicenseStore().status, tier: 'personal', isPro: true }
    const store = useTailStreamsStore()

    await store.open('sess-1', '/var/log/1.log')
    await store.open('sess-1', '/var/log/2.log')
    expect(store.tabs).toHaveLength(2)

    await expect(store.closeForSession('sess-1')).resolves.toBeUndefined()
    expect(store.tabs).toHaveLength(0)
    expect(store.activeTailId).toBeNull()

    // Late events for closed tailIds must not recreate state or buffers
    emitEvent(EVENT_CHANNELS.tailMeta, { tailId: 'tail-1', total: 1, seqStart: 0, nextSeq: 1, added: 1, dropped: 0 })
    emitEvent(EVENT_CHANNELS.tailEnd, { tailId: 'tail-1', error: 'late err' })
    vi.advanceTimersByTime(100)

    expect(store.metaMap['tail-1']).toBeUndefined()
    expect(store.statusMap['tail-1']).toBeUndefined()
    expect(store.errorMap['tail-1']).toBeUndefined()
  })

  it('handles restart() success, tailStart failure, and tab closed mid-restart', async () => {
    let call = 0
    let resolveSecondStart!: (v: { tailId: string }) => void
    vi.mocked(api.invoke).mockImplementation((channel) => {
      if (channel === INVOKE_CHANNELS.tailStart) {
        call += 1
        if (call === 1) return Promise.resolve({ tailId: 'tail-a' })
        if (call === 2) return Promise.reject(new Error('ssh disconnected'))
        return new Promise((resolve) => {
          resolveSecondStart = resolve as typeof resolveSecondStart
        })
      }
      return Promise.resolve(undefined)
    })

    const { useTailStreamsStore } = await import('./tailStreams.store')
    const { useLicenseStore } = await import('./license.store')
    useLicenseStore().status = { ...useLicenseStore().status, tier: 'personal', isPro: true }
    const store = useTailStreamsStore()

    await store.open('sess-1', '/var/log/a.log')
    // Failure preserves tab with error status
    await expect(store.restart('tail-a')).rejects.toThrow('ssh disconnected')
    expect(store.statusMap['tail-a']).toBe('error')
    expect(store.errorMap['tail-a']).toBe('ssh disconnected')
    expect(store.endedMap['tail-a']).toBe(true)

    // Tab closed while restart tailStart is in-flight stops the newly returned tailId
    const restartPromise = store.restart('tail-a')
    await Promise.resolve()
    expect(store.statusMap['tail-a']).toBe('connecting')
    await store.close('tail-a')
    resolveSecondStart({ tailId: 'tail-orphan' })
    await restartPromise

    expect(vi.mocked(api.invoke)).toHaveBeenCalledWith(INVOKE_CHANNELS.tailStop, { tailId: 'tail-orphan', discardBuffer: true })
    expect(store.tabs).toHaveLength(0)
  })

  it('tracks unread counts per inactive tab, clears buffers/timers on clear(), and rebinds sessions', async () => {
    let n = 0
    vi.mocked(api.invoke).mockImplementation(async (channel) => {
      if (channel === INVOKE_CHANNELS.tailStart) {
        n += 1
        return { tailId: `t-${n}` }
      }
      return undefined
    })

    const { useTailStreamsStore } = await import('./tailStreams.store')
    const { useLicenseStore } = await import('./license.store')
    useLicenseStore().status = { ...useLicenseStore().status, tier: 'personal', isPro: true }
    const store = useTailStreamsStore()

    await store.open('s-old', '/a.log')
    await store.open('s-old', '/b.log')
    expect(store.activeTailId).toBe('t-2')

    emitEvent(EVENT_CHANNELS.tailMeta, { tailId: 't-1', total: 1, seqStart: 0, nextSeq: 1, added: 1, dropped: 0 })
    expect(store.unreadMap['t-1']).toBe(1)

    store.activeTailId = 't-1'
    await Promise.resolve()
    expect(store.unreadMap['t-1']).toBe(0)

    await store.clear('t-1')
    expect(store.getLineCount('t-1')).toBe(0)

    store.rebindSession('s-old', 's-new')
    expect(store.tabs.every((t) => t.sessionId === 's-new')).toBe(true)
  })

  it('flushes buffered lines, marks active tails error+ended, and resets openingCount on sidecar:disconnected (P1-1)', async () => {
    let resolveOpen!: (val: { tailId: string }) => void
    let n = 0
    vi.mocked(api.invoke).mockImplementation((channel) => {
      if (channel === INVOKE_CHANNELS.tailStart) {
        n += 1
        if (n === 1) return Promise.resolve({ tailId: 't-live' })
        return new Promise((resolve) => {
          resolveOpen = resolve as typeof resolveOpen
        })
      }
      return Promise.resolve(undefined)
    })

    const { useTailStreamsStore } = await import('./tailStreams.store')
    const { useLicenseStore } = await import('./license.store')
    useLicenseStore().status = { ...useLicenseStore().status, tier: 'personal', isPro: true }
    const store = useTailStreamsStore()

    await store.open('s1', '/var/log/live.log')
    emitEvent(EVENT_CHANNELS.tailMeta, { tailId: 't-live', total: 1, seqStart: 0, nextSeq: 1, added: 1, dropped: 0, recentLines: ['buffered before crash'] })
    const inflightOpen = store.open('s1', '/var/log/pending.log')
    expect(store.openingCount).toBe(1)

    emitEvent(EVENT_CHANNELS.sidecarDisconnected, { reason: 'Sidecar died' })

    expect(store.openingCount).toBe(0)
    expect(store.getRecentLines('t-live')).toEqual(['buffered before crash'])
    expect(store.statusMap['t-live']).toBe('error')
    expect(store.endedMap['t-live']).toBe(true)
    expect(store.errorMap['t-live']).toBe('Background service disconnected')

    resolveOpen({ tailId: 't-pending' })
    await inflightOpen
  })

  it('handles batched evt.lines and deduplicates restart() while reading live rebound sessionId (P3-2, P3-4)', async () => {
    let resolveStop!: () => void
    let startCount = 0
    vi.mocked(api.invoke).mockImplementation((channel, payload) => {
      if (channel === INVOKE_CHANNELS.tailStart) {
        startCount += 1
        return Promise.resolve({ tailId: `t-${startCount}` })
      }
      if (channel === INVOKE_CHANNELS.tailStop) {
        if (payload === 't-1') {
          return new Promise<void>((r) => { resolveStop = r })
        }
        return Promise.resolve(undefined)
      }
      return Promise.resolve(undefined)
    })

    const { useTailStreamsStore } = await import('./tailStreams.store')
    const { useLicenseStore } = await import('./license.store')
    useLicenseStore().status = { ...useLicenseStore().status, tier: 'personal', isPro: true }
    const store = useTailStreamsStore()
    await store.open('s-old', '/var/log/app.log')

    emitEvent(EVENT_CHANNELS.tailMeta, { tailId: 't-1', total: 2, seqStart: 0, nextSeq: 2, added: 2, dropped: 0, recentLines: ['l1', 'l2'] })
    expect(store.getLineCount('t-1')).toBe(2)
    expect(store.getRecentLines('t-1')).toEqual(['l1', 'l2'])

    const r1 = store.restart('t-1')
    const r2 = store.restart('t-1')
    store.rebindSession('s-old', 's-new')
    resolveStop()
    await Promise.all([r1, r2])

    expect(startCount).toBe(2)
    expect(api.invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.tailStart, {
      sessionId: 's-new',
      remotePath: '/var/log/app.log'
    })
  })

  it('enforces the 1-log Free cap on open() and restart(), supports stop() preserving lines, and unlocks on Pro', async () => {
    let seq = 0
    vi.mocked(api.invoke).mockImplementation((channel) => {
      if (channel === INVOKE_CHANNELS.tailStart) {
        seq += 1
        return Promise.resolve({ tailId: `t-${seq}` })
      }
      return Promise.resolve(undefined)
    })

    const { useTailStreamsStore } = await import('./tailStreams.store')
    const { useLicenseStore } = await import('./license.store')
    const { useTailLimitDialog } = await import('../composables/useTailLimitDialog')
    const store = useTailStreamsStore()
    const limitDialog = useTailLimitDialog()
    limitDialog.close()

    expect(await store.open('s1', '/var/log/1.log')).toBe(true)

    const blocked = await store.open('s2', '/var/log/2.log')
    expect(blocked).toBe(false)
    expect(limitDialog.isOpen.value).toBe(true)
    expect(limitDialog.pendingTarget.value).toEqual({ kind: 'open', sessionId: 's2', remotePath: '/var/log/2.log' })
    expect(seq).toBe(1)

    limitDialog.close()

    // Add lines to t-1 then stop() it: tab and lines stay, liveTabs shrinks to 0.
    emitEvent(EVENT_CHANNELS.tailMeta, { tailId: 't-1', total: 1, seqStart: 0, nextSeq: 1, added: 1, dropped: 0, recentLines: ['kept line'] })
    await store.stop('t-1')
    expect(store.tabs).toHaveLength(1)
    expect(store.getLineCount('t-1')).toBe(1)
    expect(store.getRecentLines('t-1')).toEqual(['kept line'])
    expect(store.statusMap['t-1']).toBe('ended')
    expect(store.liveTabs).toHaveLength(0)

    // With 0 live logs, restarting ended t-1 succeeds; with 1 live log, opening another opens TailLimitDialog.
    expect(await store.restart('t-1')).toBe(true)
    expect(store.liveTabs).toHaveLength(1)
    const restartedTab = store.tabs.find((t) => t.remotePath === '/var/log/1.log')!
    await store.stop(restartedTab.tailId)
    expect(await store.open('s2', '/var/log/2.log')).toBe(true)
    expect(store.liveTabs).toHaveLength(1)

    limitDialog.close()
    expect(await store.restart(restartedTab.tailId)).toBe(false)
    expect(limitDialog.isOpen.value).toBe(true)
    expect(limitDialog.pendingTarget.value?.kind).toBe('restart')

    // Restarting an ALREADY-live tab replaces itself (stays at 1) and passes the cap.
    limitDialog.close()
    expect(await store.restart('t-3')).toBe(true)

    // Sidecar PRO_REQUIRED fallback (e.g. direct/raced IPC rejection) routes to TailLimitDialog.
    limitDialog.close()
    await store.stop('t-4')
    vi.mocked(api.invoke).mockRejectedValueOnce(new api.IpcError('PRO_REQUIRED', '1 of 1 free live logs are running', undefined, 'log_tail'))
    expect(await store.open('s2', '/var/log/5.log')).toBe(false)
    expect(limitDialog.isOpen.value).toBe(true)

    // Pro unlocks unlimited concurrent tails.
    limitDialog.close()
    useLicenseStore().status = { ...useLicenseStore().status, tier: 'personal', isPro: true }
    expect(await store.open('s2', '/var/log/6.log')).toBe(true)
    expect(await store.open('s2', '/var/log/7.log')).toBe(true)
  })

  describe('tail:ack flow control', () => {
    let send: ReturnType<typeof vi.fn>

    beforeEach(() => {
      send = vi.fn()
      vi.stubGlobal('window', { api: { send } })
    })

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    async function openTail(tailId: string) {
      vi.mocked(api.invoke).mockResolvedValue({ tailId })
      const { useTailStreamsStore } = await import('./tailStreams.store')
      const store = useTailStreamsStore()
      await store.open('sess-1', '/var/log/app.log')
      return store
    }

    it('acknowledges tail:meta bytes immediately to keep FlowControl moving', async () => {
      await openTail('tail-ack')

      emitEvent(EVENT_CHANNELS.tailMeta, { tailId: 'tail-ack', total: 3, seqStart: 0, nextSeq: 3, added: 3, dropped: 0, bytes: 300 })
      expect(send).toHaveBeenCalledTimes(1)
      expect(send).toHaveBeenCalledWith('tail:ack', { tailId: 'tail-ack', bytes: 300 })
    })

    it('acknowledges late tail:meta for a closed tail immediately', async () => {
      const store = await openTail('tail-closed')
      await store.close('tail-closed')
      send.mockClear()

      emitEvent(EVENT_CHANNELS.tailMeta, { tailId: 'tail-closed', total: 1, seqStart: 0, nextSeq: 1, added: 1, dropped: 0, bytes: 42 })
      expect(send).toHaveBeenCalledWith('tail:ack', { tailId: 'tail-closed', bytes: 42 })
    })

    it('sends nothing for tail:meta events that carry no byte count', async () => {
      await openTail('tail-nobytes')
      emitEvent(EVENT_CHANNELS.tailMeta, { tailId: 'tail-nobytes', total: 1, seqStart: 0, nextSeq: 1, added: 1, dropped: 0 })
      expect(send).not.toHaveBeenCalled()
    })
  })

  it('reconnectForSession restarts ended streams with historyLines 0 and marks excess Free streams paused inline', async () => {
    let n = 0
    vi.mocked(api.invoke).mockImplementation(async (channel) => {
      if (channel === INVOKE_CHANNELS.tailStart) {
        n += 1
        return { tailId: `t-${n}` }
      }
      return undefined
    })
    const { useTailStreamsStore } = await import('./tailStreams.store')
    const { useLicenseStore } = await import('./license.store')
    const license = useLicenseStore()
    license.status = { ...license.status, tier: 'personal', isPro: true }
    const store = useTailStreamsStore()

    await store.open('s1', '/var/log/a.log')
    await store.open('s1', '/var/log/b.log')
    emitEvent(EVENT_CHANNELS.tailEnd, { tailId: 't-1' })
    emitEvent(EVENT_CHANNELS.tailEnd, { tailId: 't-2' })

    license.status = { ...license.status, tier: 'free', isPro: false }
    await store.reconnectForSession('s1')

    expect(vi.mocked(api.invoke)).toHaveBeenCalledWith(INVOKE_CHANNELS.tailStart, {
      sessionId: 's1',
      remotePath: '/var/log/a.log',
      historyLines: 0,
      reconnectedMarker: true
    })
    expect(store.errorMap['t-2']).toBe('Paused (Free limit)')
    expect(store.statusMap['t-2']).toBe('ended')
  })
})
