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
    emitEvent(EVENT_CHANNELS.tailLine, { tailId: 'tail-fast', line: 'early line 1' })
    emitEvent(EVENT_CHANNELS.tailNotice, { tailId: 'tail-fast', message: 'rotated' })
    emitEvent(EVENT_CHANNELS.tailEnd, { tailId: 'tail-fast', error: 'permission denied' })

    resolveStart({ tailId: 'tail-fast' })
    await opening

    expect(store.linesMap['tail-fast']).toEqual(['early line 1', '⚠ rotated'])
    expect(store.endedMap['tail-fast']).toBe(true)
    expect(store.errorMap['tail-fast']).toBe('permission denied')
    expect(store.statusMap['tail-fast']).toBe('error')
  })

  it('coalesces lines in 50ms batches, synchronously flushes on tail:end, and shifts/evicts pins at MAX_TAIL_LINES', async () => {
    vi.mocked(api.invoke).mockResolvedValue({ tailId: 'tail-buf' })
    const { MAX_TAIL_LINES, useTailStreamsStore } = await import('./tailStreams.store')
    const store = useTailStreamsStore()

    await store.open('sess-1', '/var/log/big.log')

    for (let i = 0; i < MAX_TAIL_LINES; i++) {
      emitEvent(EVENT_CHANNELS.tailLine, { tailId: 'tail-buf', line: `line-${i}` })
    }
    // Still buffered until 50ms timer fires
    expect(store.linesMap['tail-buf']).toEqual([])
    expect(store.statusMap['tail-buf']).toBe('streaming')

    vi.advanceTimersByTime(50)
    expect(store.linesMap['tail-buf']).toHaveLength(MAX_TAIL_LINES)
    expect(store.receivedCountMap['tail-buf']).toBe(MAX_TAIL_LINES)

    store.togglePin('tail-buf', 0)
    store.togglePin('tail-buf', 5)
    expect(store.pinnedLinesMap['tail-buf']).toEqual([0, 5])

    // Push 2 more lines and end immediately without advancing timers: tail:end must flush synchronously
    emitEvent(EVENT_CHANNELS.tailLine, { tailId: 'tail-buf', line: 'tail-a' })
    emitEvent(EVENT_CHANNELS.tailLine, { tailId: 'tail-buf', line: 'tail-b' })
    emitEvent(EVENT_CHANNELS.tailEnd, { tailId: 'tail-buf' })

    expect(store.linesMap['tail-buf']).toHaveLength(MAX_TAIL_LINES)
    expect(store.linesMap['tail-buf'][MAX_TAIL_LINES - 1]).toBe('tail-b')
    expect(store.droppedCountMap['tail-buf']).toBe(2)
    expect(store.pinnedLinesMap['tail-buf']).toEqual([3])
    expect(store.statusMap['tail-buf']).toBe('ended')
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
    emitEvent(EVENT_CHANNELS.tailLine, { tailId: 'tail-1', line: 'late line' })
    emitEvent(EVENT_CHANNELS.tailEnd, { tailId: 'tail-1', error: 'late err' })
    vi.advanceTimersByTime(100)

    expect(store.linesMap['tail-1']).toBeUndefined()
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

    expect(vi.mocked(api.invoke)).toHaveBeenCalledWith(INVOKE_CHANNELS.tailStop, 'tail-orphan')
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

    emitEvent(EVENT_CHANNELS.tailLine, { tailId: 't-1', line: 'bg line' })
    vi.advanceTimersByTime(50)
    expect(store.unreadMap['t-1']).toBe(1)

    store.activeTailId = 't-1'
    await Promise.resolve()
    expect(store.unreadMap['t-1']).toBe(0)

    emitEvent(EVENT_CHANNELS.tailLine, { tailId: 't-1', line: 'pending' })
    store.clear('t-1')
    vi.advanceTimersByTime(50)
    expect(store.linesMap['t-1']).toEqual([])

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
    emitEvent(EVENT_CHANNELS.tailLine, { tailId: 't-live', line: 'buffered before crash' })
    const inflightOpen = store.open('s1', '/var/log/pending.log')
    expect(store.openingCount).toBe(1)

    emitEvent(EVENT_CHANNELS.sidecarDisconnected, { reason: 'Sidecar died' })

    expect(store.openingCount).toBe(0)
    expect(store.linesMap['t-live']).toEqual(['buffered before crash'])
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

    emitEvent(EVENT_CHANNELS.tailLine, { tailId: 't-1', line: 'l1', lines: ['l1', 'l2'] })
    vi.advanceTimersByTime(50)
    expect(store.linesMap['t-1']).toEqual(['l1', 'l2'])

    const r1 = store.restart('t-1')
    const r2 = store.restart('t-1')
    store.rebindSession('s-old', 's-new')
    resolveStop()
    await Promise.all([r1, r2])

    expect(startCount).toBe(2)
    expect(api.invoke).toHaveBeenLastCalledWith(INVOKE_CHANNELS.tailStart, {
      sessionId: 's-new',
      remotePath: '/var/log/app.log'
    })
  })

  it('enforces the 2-log Free cap on open() and restart(), supports stop() preserving lines, and unlocks on Pro', async () => {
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
    expect(await store.open('s1', '/var/log/1b.log')).toBe(true)

    const blocked = await store.open('s2', '/var/log/2.log')
    expect(blocked).toBe(false)
    expect(limitDialog.isOpen.value).toBe(true)
    expect(limitDialog.pendingTarget.value).toEqual({ kind: 'open', sessionId: 's2', remotePath: '/var/log/2.log' })
    expect(seq).toBe(2)

    limitDialog.close()

    // Add lines to t-1 then stop() it: tab and lines stay, liveTabs shrinks to 1.
    emitEvent(EVENT_CHANNELS.tailLine, { tailId: 't-1', line: 'kept line' })
    vi.advanceTimersByTime(50)
    await store.stop('t-1')
    expect(store.tabs).toHaveLength(2)
    expect(store.linesMap['t-1']).toEqual(['kept line'])
    expect(store.statusMap['t-1']).toBe('ended')
    expect(store.liveTabs).toHaveLength(1)

    // With 1 live log, restarting ended t-1 succeeds; with 2 live logs, opening another opens TailLimitDialog.
    expect(await store.restart('t-1')).toBe(true)
    expect(store.liveTabs).toHaveLength(2)
    const restartedTab = store.tabs.find((t) => t.remotePath === '/var/log/1.log')!
    await store.stop(restartedTab.tailId)
    expect(await store.open('s2', '/var/log/2.log')).toBe(true)
    expect(store.liveTabs).toHaveLength(2)

    limitDialog.close()
    expect(await store.restart(restartedTab.tailId)).toBe(false)
    expect(limitDialog.isOpen.value).toBe(true)
    expect(limitDialog.pendingTarget.value?.kind).toBe('restart')

    // Restarting an ALREADY-live tab replaces itself (stays at 2) and passes the cap.
    limitDialog.close()
    expect(await store.restart('t-2')).toBe(true)

    // Sidecar PRO_REQUIRED fallback (e.g. direct/raced IPC rejection) routes to TailLimitDialog.
    limitDialog.close()
    await store.stop('t-4')
    vi.mocked(api.invoke).mockRejectedValueOnce(new api.IpcError('PRO_REQUIRED', '2 of 2 free live logs are running', undefined, 'log_tail'))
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

    it('acknowledges committed lines once per flush, with the byte total main reported', async () => {
      await openTail('tail-ack')

      emitEvent(EVENT_CHANNELS.tailLine, { tailId: 'tail-ack', line: 'a', lines: ['a', 'b'], bytes: 100 })
      emitEvent(EVENT_CHANNELS.tailLine, { tailId: 'tail-ack', line: 'c', bytes: 200 })
      expect(send).not.toHaveBeenCalled()

      vi.advanceTimersByTime(50)
      expect(send).toHaveBeenCalledTimes(1)
      expect(send).toHaveBeenCalledWith('tail:ack', { tailId: 'tail-ack', bytes: 300 })

      vi.advanceTimersByTime(500)
      expect(send).toHaveBeenCalledTimes(1)
    })

    it('acknowledges pending bytes when tail:end flushes the buffer', async () => {
      await openTail('tail-end')
      emitEvent(EVENT_CHANNELS.tailLine, { tailId: 'tail-end', line: 'a', bytes: 64 })
      emitEvent(EVENT_CHANNELS.tailEnd, { tailId: 'tail-end' })
      expect(send).toHaveBeenCalledWith('tail:ack', { tailId: 'tail-end', bytes: 64 })
    })

    it('acknowledges bytes it throws away on clear() so the stream is not left paused', async () => {
      const store = await openTail('tail-clear')
      emitEvent(EVENT_CHANNELS.tailLine, { tailId: 'tail-clear', line: 'a', bytes: 77 })
      store.clear('tail-clear')
      expect(send).toHaveBeenCalledWith('tail:ack', { tailId: 'tail-clear', bytes: 77 })
      vi.advanceTimersByTime(500)
      expect(send).toHaveBeenCalledTimes(1)
    })

    it('acknowledges late lines for a closed tail immediately instead of buffering them', async () => {
      const store = await openTail('tail-closed')
      await store.close('tail-closed')
      send.mockClear()

      emitEvent(EVENT_CHANNELS.tailLine, { tailId: 'tail-closed', line: 'late', bytes: 42 })
      expect(send).toHaveBeenCalledWith('tail:ack', { tailId: 'tail-closed', bytes: 42 })
    })

    it('sends nothing for line events that carry no byte count', async () => {
      await openTail('tail-nobytes')
      emitEvent(EVENT_CHANNELS.tailLine, { tailId: 'tail-nobytes', line: 'a' })
      vi.advanceTimersByTime(100)
      expect(send).not.toHaveBeenCalled()
    })
  })

  it('caps rolling buffer at MAX_TAIL_LINES on overflow and large single batches', async () => {
    vi.mocked(api.invoke).mockResolvedValue({ tailId: 'tail-cap' })
    const { MAX_TAIL_LINES, useTailStreamsStore } = await import('./tailStreams.store')
    const store = useTailStreamsStore()
    await store.open('sess-1', '/var/log/cap.log')

    const initial = Array.from({ length: MAX_TAIL_LINES }, (_, i) => `line-${i}`)
    emitEvent(EVENT_CHANNELS.tailLine, { tailId: 'tail-cap', line: initial[0], lines: initial })
    vi.advanceTimersByTime(50)
    expect(store.linesMap['tail-cap']).toHaveLength(MAX_TAIL_LINES)
    expect(store.droppedCountMap['tail-cap']).toBe(0)

    const overflow = Array.from({ length: 100 }, (_, i) => `extra-${i}`)
    emitEvent(EVENT_CHANNELS.tailLine, { tailId: 'tail-cap', line: overflow[0], lines: overflow })
    vi.advanceTimersByTime(50)
    expect(store.linesMap['tail-cap']).toHaveLength(MAX_TAIL_LINES)
    expect(store.linesMap['tail-cap'][0]).toBe('line-100')
    expect(store.linesMap['tail-cap'][MAX_TAIL_LINES - 1]).toBe('extra-99')
    expect(store.droppedCountMap['tail-cap']).toBe(100)
    expect(store.receivedCountMap['tail-cap']).toBe(MAX_TAIL_LINES + 100)

    const huge = Array.from({ length: MAX_TAIL_LINES + 250 }, (_, i) => `huge-${i}`)
    emitEvent(EVENT_CHANNELS.tailLine, { tailId: 'tail-cap', line: huge[0], lines: huge })
    vi.advanceTimersByTime(50)
    expect(store.linesMap['tail-cap']).toHaveLength(MAX_TAIL_LINES)
    expect(store.linesMap['tail-cap'][0]).toBe('huge-250')
    expect(store.linesMap['tail-cap'][MAX_TAIL_LINES - 1]).toBe(`huge-${MAX_TAIL_LINES + 249}`)
    expect(store.droppedCountMap['tail-cap']).toBe(100 + MAX_TAIL_LINES + 250)
    expect(store.receivedCountMap['tail-cap']).toBe(MAX_TAIL_LINES + 100 + MAX_TAIL_LINES + 250)
  })
})
