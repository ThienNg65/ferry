import { mkdtempSync, existsSync, writeFileSync, rmSync } from 'fs'
import * as os from 'os'
import * as path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EVENT_CHANNELS } from '../../shared/contract'
import { setHost } from '../host/host'
import { testHost } from '../host/testHost.setup'
import { SshError } from '../ssh/errors'
import { SessionManager } from '../ssh/SessionManager'
import { RateLimiter, TransferQueue, type TransferJob } from './TransferQueue'

describe('TransferQueue P3-5 pause->cancel unwind', () => {
  it('transitions active job to cancelled when cancel() is called after pause() during unwind', () => {
    const events: Array<{ transferId: string; state: string }> = []
    setHost({
      ...testHost,
      broadcast: (ch, evt) => {
        if (ch === EVENT_CHANNELS.transferEvent) {
          events.push(evt as { transferId: string; state: string })
        }
      }
    })

    const queue = TransferQueue.getInstance()
    const internals = queue as unknown as {
      active: Map<string, TransferJob>
      handleRunFailure: (job: TransferJob, error: unknown) => void
    }

    const controller = new AbortController()
    const job: TransferJob = {
      transferId: 'tx-pause-cancel',
      sessionId: 'sess-1',
      kind: 'download',
      localPath: '/tmp/out.bin',
      remotePath: '/srv/out.bin',
      controller,
      isTree: false,
      queuedAt: Date.now()
    }
    internals.active.set(job.transferId, job)

    // User pauses, then immediately cancels before run() unwinds into handleRunFailure
    queue.pause(job.transferId)
    expect(controller.signal.aborted).toBe(true)
    expect(controller.signal.reason).toBe('pause')

    queue.cancel(job.transferId)
    expect(job.cancelRequested).toBe(true)

    internals.handleRunFailure(job, new SshError('CANCELLED', 'Transfer cancelled'))
    internals.active.delete(job.transferId)

    expect(events.at(-1)).toMatchObject({
      transferId: 'tx-pause-cancel',
      state: 'cancelled',
      restartRequired: true
    })
  })

  it('cancelAllForSession aborts active and pending jobs for that session and cleans up local .part files', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ferry-tq-'))
    const partA = path.join(dir, '.ferry-transfer-a.part')
    const partPending = path.join(dir, '.ferry-transfer-p.part')
    writeFileSync(partA, 'partial-a')
    writeFileSync(partPending, 'partial-p')

    const events: Array<{ transferId: string; state: string }> = []
    setHost({
      ...testHost,
      broadcast: (ch, evt) => {
        if (ch === EVENT_CHANNELS.transferEvent) {
          events.push(evt as { transferId: string; state: string })
        }
      }
    })

    const queue = TransferQueue.getInstance()
    const internals = queue as unknown as {
      active: Map<string, TransferJob>
      activeRuns: Map<string, Promise<void>>
      pending: TransferJob[]
      handleRunFailure: (job: TransferJob, error: unknown) => Promise<void>
    }

    const jobA: TransferJob = {
      transferId: 'tx-s1-active',
      sessionId: 'sess-1',
      kind: 'download',
      localPath: path.join(dir, 'a.bin'),
      remotePath: '/srv/a.bin',
      controller: new AbortController(),
      isTree: false,
      queuedAt: Date.now(),
      staging: new Map([[path.join(dir, 'a.bin'), { path: partA, offset: 9 }]])
    }
    const jobPending: TransferJob = {
      transferId: 'tx-s1-pending',
      sessionId: 'sess-1',
      kind: 'download',
      localPath: path.join(dir, 'p.bin'),
      remotePath: '/srv/p.bin',
      controller: new AbortController(),
      isTree: false,
      queuedAt: Date.now(),
      staging: new Map([[path.join(dir, 'p.bin'), { path: partPending, offset: 9 }]])
    }
    const jobOther: TransferJob = {
      transferId: 'tx-s2-active',
      sessionId: 'sess-2',
      kind: 'download',
      localPath: path.join(dir, 'other.bin'),
      remotePath: '/srv/other.bin',
      controller: new AbortController(),
      isTree: false,
      queuedAt: Date.now()
    }

    const runA = new Promise<void>((resolve) => {
      jobA.controller.signal.addEventListener('abort', () => {
        void internals.handleRunFailure(jobA, new SshError('CANCELLED', 'Transfer cancelled')).then(() => {
          internals.active.delete(jobA.transferId)
          internals.activeRuns.delete(jobA.transferId)
          resolve()
        })
      }, { once: true })
    })

    internals.active.set(jobA.transferId, jobA)
    internals.activeRuns.set(jobA.transferId, runA)
    internals.pending.push(jobPending)
    internals.active.set(jobOther.transferId, jobOther)

    try {
      await queue.cancelAllForSession('sess-1')

      expect(jobA.cancelRequested).toBe(true)
      expect(jobA.controller.signal.aborted).toBe(true)
      expect(jobOther.controller.signal.aborted).toBe(false)
      expect(internals.pending).toEqual([])
      expect(existsSync(partA)).toBe(false)
      expect(existsSync(partPending)).toBe(false)
      expect(events.map((e) => `${e.transferId}:${e.state}`)).toEqual([
        'tx-s1-pending:cancelled',
        'tx-s1-active:cancelled'
      ])
    } finally {
      internals.active.delete(jobA.transferId)
      internals.activeRuns.delete(jobA.transferId)
      internals.active.delete(jobOther.transferId)
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('stopAll aborts active and pending transfers across all sessions and unrefs RateLimiter timers', async () => {
    const queue = TransferQueue.getInstance()
    const internals = queue as unknown as {
      active: Map<string, TransferJob>
      activeRuns: Map<string, Promise<void>>
      pending: TransferJob[]
      handleRunFailure: (job: TransferJob, error: unknown) => Promise<void>
    }
    const job1: TransferJob = {
      transferId: 'tx-stop-1',
      sessionId: 'sess-a',
      kind: 'upload',
      localPath: '/tmp/u1.bin',
      remotePath: '/srv/u1.bin',
      controller: new AbortController(),
      isTree: false,
      queuedAt: Date.now()
    }
    const job2: TransferJob = {
      transferId: 'tx-stop-2',
      sessionId: 'sess-b',
      kind: 'upload',
      localPath: '/tmp/u2.bin',
      remotePath: '/srv/u2.bin',
      controller: new AbortController(),
      isTree: false,
      queuedAt: Date.now()
    }
    const run1 = new Promise<void>((resolve) => {
      job1.controller.signal.addEventListener('abort', () => {
        void internals.handleRunFailure(job1, new SshError('CANCELLED', 'Transfer cancelled')).then(() => {
          internals.active.delete(job1.transferId)
          internals.activeRuns.delete(job1.transferId)
          resolve()
        })
      }, { once: true })
    })
    internals.active.set(job1.transferId, job1)
    internals.activeRuns.set(job1.transferId, run1)
    internals.pending.push(job2)

    await queue.stopAll()
    expect(job1.controller.signal.aborted).toBe(true)
    expect(internals.pending).toEqual([])
    expect(internals.active.size).toBe(0)

    const unref = vi.fn()
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockReturnValue({
      unref
    } as unknown as ReturnType<typeof setTimeout>)
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout').mockImplementation(() => undefined)
    const limiter = new RateLimiter()
    const ac = new AbortController()
    try {
      limiter.setLimitKBps(1)
      await limiter.acquire(2048)
      const second = limiter.acquire(2048, ac.signal)
      expect(unref).toHaveBeenCalled()
      ac.abort()
      await expect(second).rejects.toThrow('Transfer cancelled')
    } finally {
      setTimeoutSpy.mockRestore()
      clearTimeoutSpy.mockRestore()
    }
  })

  it('stopAll cleans staging files retained by paused and retryable jobs', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ferry-tq-retryable-'))
    const part = path.join(dir, '.ferry-transfer-paused.part')
    writeFileSync(part, 'partial')
    const queue = TransferQueue.getInstance()
    const internals = queue as unknown as {
      retryable: Map<string, TransferJob>
      paused: Set<string>
    }
    const job: TransferJob = {
      transferId: 'tx-paused-cleanup',
      sessionId: 'sess-paused',
      kind: 'download',
      localPath: path.join(dir, 'paused.bin'),
      remotePath: '/srv/paused.bin',
      controller: new AbortController(),
      isTree: false,
      queuedAt: Date.now(),
      staging: new Map([[path.join(dir, 'paused.bin'), { path: part, offset: 7 }]])
    }
    internals.retryable.set(job.transferId, job)
    internals.paused.add(job.transferId)
    try {
      await queue.stopAll()
      expect(existsSync(part)).toBe(false)
      expect(internals.retryable.has(job.transferId)).toBe(false)
      expect(internals.paused.has(job.transferId)).toBe(false)
    } finally {
      internals.retryable.delete(job.transferId)
      internals.paused.delete(job.transferId)
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('session teardown cleans staging files retained by retryable jobs', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ferry-tq-session-retryable-'))
    const part = path.join(dir, '.ferry-transfer-retryable.part')
    writeFileSync(part, 'partial')
    const queue = TransferQueue.getInstance()
    const internals = queue as unknown as {
      retryable: Map<string, TransferJob>
      paused: Set<string>
    }
    const job: TransferJob = {
      transferId: 'tx-session-retryable',
      sessionId: 'sess-retryable',
      kind: 'download',
      localPath: path.join(dir, 'retryable.bin'),
      remotePath: '/srv/retryable.bin',
      controller: new AbortController(),
      isTree: false,
      queuedAt: Date.now(),
      staging: new Map([[path.join(dir, 'retryable.bin'), { path: part, offset: 7 }]])
    }
    internals.retryable.set(job.transferId, job)
    internals.paused.add(job.transferId)
    try {
      await queue.cancelAllForSession('sess-retryable')
      expect(existsSync(part)).toBe(false)
      expect(internals.retryable.has(job.transferId)).toBe(false)
      expect(internals.paused.has(job.transferId)).toBe(false)
    } finally {
      internals.retryable.delete(job.transferId)
      internals.paused.delete(job.transferId)
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('cancelAllForSession returns undefined synchronously when no jobs exist for the session', () => {
    const queue = TransferQueue.getInstance()
    expect(queue.cancelAllForSession('nonexistent-session')).toBeUndefined()
  })

  it('stopAll bounds waiting on hung staging cleanup so shutdown cannot stall indefinitely', async () => {
    vi.useFakeTimers()
    const queue = TransferQueue.getInstance()
    const internals = queue as unknown as {
      cleanupTasks: Set<Promise<void>>
    }
    const hung = new Promise<void>(() => {})
    internals.cleanupTasks.add(hung)
    try {
      const stopPromise = queue.stopAll()
      await vi.advanceTimersByTimeAsync(1_500)
      await stopPromise
    } finally {
      internals.cleanupTasks.delete(hung)
      vi.useRealTimers()
    }
  })
})

describe('TransferQueue remote .part cleanup across disconnects', () => {
  type FakeEntry = { sessionId: string; status: string; transferIdentity?: string; shell: { unlink: ReturnType<typeof vi.fn> } }
  const sessionsMap = () => (SessionManager.getInstance() as unknown as { sessions: Map<string, FakeEntry> }).sessions
  const added: string[] = []

  function connect(sessionId: string, transferIdentity: string | undefined): FakeEntry {
    const entry: FakeEntry = { sessionId, status: 'connected', transferIdentity, shell: { unlink: vi.fn().mockResolvedValue(undefined) } }
    sessionsMap().set(sessionId, entry)
    added.push(sessionId)
    return entry
  }

  function queueUpload(transferId: string, parts: string[], identity: string | undefined, sessionId = 'sess-old') {
    const job: TransferJob = {
      transferId,
      sessionId,
      connectionIdentity: identity,
      kind: 'upload',
      localPath: '/tmp/in.bin',
      remotePath: '/srv/in.bin',
      controller: new AbortController(),
      isTree: false,
      queuedAt: Date.now(),
      staging: new Map(parts.map((p, i) => [`/srv/f${i}`, { path: p, offset: 0 }]))
    }
    ;(TransferQueue.getInstance() as unknown as { pending: TransferJob[] }).pending.push(job)
    return job
  }

  afterEach(() => {
    for (const id of added.splice(0)) sessionsMap().delete(id)
  })

  it('unlinks an upload .part that was unreachable at cancel time once the connection comes back', () => {
    const queue = TransferQueue.getInstance()
    queueUpload('tx-orphan-1', ['/srv/.ferry-transfer-a.part'], 'ident-A')

    queue.cancel('tx-orphan-1')

    const reconnected = connect('sess-new', 'ident-A')
    expect(reconnected.shell.unlink).not.toHaveBeenCalled()
    TransferQueue.refreshRetryConnections()
    expect(reconnected.shell.unlink).toHaveBeenCalledTimes(1)
    expect(reconnected.shell.unlink).toHaveBeenCalledWith('/srv/.ferry-transfer-a.part')

    TransferQueue.refreshRetryConnections()
    expect(reconnected.shell.unlink).toHaveBeenCalledTimes(1)
  })

  it('leaves the pending cleanup alone when a different connection identity connects', () => {
    const queue = TransferQueue.getInstance()
    queueUpload('tx-orphan-2', ['/srv/.ferry-transfer-b.part'], 'ident-B')
    queue.cancel('tx-orphan-2')

    const other = connect('sess-other', 'ident-OTHER')
    TransferQueue.refreshRetryConnections()
    expect(other.shell.unlink).not.toHaveBeenCalled()

    const right = connect('sess-right', 'ident-B')
    TransferQueue.refreshRetryConnections()
    expect(right.shell.unlink).toHaveBeenCalledWith('/srv/.ferry-transfer-b.part')
  })

  it('unlinks immediately and defers nothing when the connection is still up', () => {
    const queue = TransferQueue.getInstance()
    const live = connect('sess-live', 'ident-C')
    queueUpload('tx-orphan-3', ['/srv/.ferry-transfer-c.part'], 'ident-C', 'sess-live')

    queue.cancel('tx-orphan-3')
    expect(live.shell.unlink).toHaveBeenCalledTimes(1)

    TransferQueue.refreshRetryConnections()
    expect(live.shell.unlink).toHaveBeenCalledTimes(1)
  })

  it('caps the deferred paths per connection at 500', () => {
    const queue = TransferQueue.getInstance()
    const parts = Array.from({ length: 520 }, (_, i) => `/srv/.ferry-transfer-${i}.part`)
    queueUpload('tx-orphan-4', parts, 'ident-D')
    queue.cancel('tx-orphan-4')

    const back = connect('sess-d', 'ident-D')
    TransferQueue.refreshRetryConnections()
    expect(back.shell.unlink).toHaveBeenCalledTimes(500)
  })

  it('cleans up active upload staged source and removes job from retryable after cancelAllForSession settles', async () => {
    const queue = TransferQueue.getInstance()
    const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'ferry-drop-'))
    writeFileSync(path.join(tmpRoot, '.ferry-stage-owner'), 'ferry-stage-drop:v1\n')
    const stagedFile = path.join(tmpRoot, 'payload.txt')
    writeFileSync(stagedFile, 'hello')

    try {
      const controller = new AbortController()
      let releaseRun!: () => void
      const runDone = new Promise<void>((resolve) => {
        releaseRun = resolve
      })

      const job: TransferJob = {
        transferId: 'tx-active-upload-cleanup',
        sessionId: 'sess-active-cleanup',
        kind: 'upload',
        localPath: stagedFile,
        remotePath: '/srv/payload.txt',
        controller,
        isTree: false,
        queuedAt: Date.now()
      }

      const internal = queue as unknown as {
        active: Map<string, TransferJob>
        activeRuns: Map<string, Promise<void>>
        retryable: Map<string, TransferJob>
      }
      internal.active.set(job.transferId, job)
      const activeRun = runDone.then(() => {
        internal.active.delete(job.transferId)
        internal.retryable.set(job.transferId, job)
      })
      internal.activeRuns.set(job.transferId, activeRun)

      const teardown = queue.cancelAllForSession('sess-active-cleanup', { skipRemoteKill: true })
      expect(job.cancelRequested).toBe(true)
      expect(controller.signal.aborted).toBe(true)

      releaseRun()
      await teardown

      expect(internal.retryable.has(job.transferId)).toBe(false)
      expect(existsSync(stagedFile)).toBe(false)
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true })
    }
  })
})

describe('TransferQueue after a dropped connection', () => {
  type Internals = {
    active: Map<string, TransferJob>
    pending: TransferJob[]
    retryable: Map<string, TransferJob>
    paused: Set<string>
    handleRunFailure: (job: TransferJob, error: unknown) => Promise<void>
    rememberRetryable: (job: TransferJob) => void
  }
  const internals = TransferQueue.getInstance() as unknown as Internals
  let events: Array<{ transferId: string; state: string; error?: string; restartRequired?: boolean }> = []
  let terminal: string[] = []

  TransferQueue.getInstance().onTerminalEvent((job) => terminal.push(job.transferId))

  function record(): void {
    events = []
    terminal = []
    setHost({
      ...testHost,
      broadcast: (ch, evt) => {
        if (ch === EVENT_CHANNELS.transferEvent) events.push(evt as (typeof events)[number])
      }
    })
  }

  function job(transferId: string, part?: string, isTree = false): TransferJob {
    return {
      transferId,
      sessionId: 'sess-drop',
      kind: 'download',
      localPath: part ? path.join(path.dirname(part), `${transferId}.bin`) : `/tmp/${transferId}.bin`,
      remotePath: `/srv/${transferId}.bin`,
      controller: new AbortController(),
      isTree,
      queuedAt: Date.now(),
      staging: part ? new Map([[transferId, { path: part, offset: 7 }]]) : undefined
    }
  }

  afterEach(() => {
    internals.active.clear()
    internals.pending.length = 0
    internals.retryable.clear()
    internals.paused.clear()
  })

  it('pauses waiting and active jobs with the reason and keeps their partial files', async () => {
    record()
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ferry-tq-drop-'))
    const activePart = path.join(dir, 'a.part')
    const pendingPart = path.join(dir, 'p.part')
    writeFileSync(activePart, 'partial')
    writeFileSync(pendingPart, 'partial')
    const active = job('tx-active', activePart, true)
    const waiting = job('tx-waiting', pendingPart)
    internals.active.set(active.transferId, active)
    internals.pending.push(waiting)

    try {
      TransferQueue.getInstance().interruptAllForSession('sess-drop')
      expect(active.controller.signal.aborted).toBe(true)
      await internals.handleRunFailure(active, new SshError('CANCELLED', 'Transfer cancelled'))

      expect(events).toEqual([
        expect.objectContaining({ transferId: 'tx-waiting', state: 'paused', error: 'Connection lost' }),
        expect.objectContaining({ transferId: 'tx-active', state: 'paused', error: 'Connection lost' })
      ])
      expect(events.some((event) => event.restartRequired)).toBe(false)
      expect(internals.pending).toEqual([])
      expect(terminal).toEqual([])
      expect(existsSync(activePart)).toBe(true)
      expect(existsSync(pendingPart)).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it.each([
    'SFTP error during write: No response from server',
    'SFTP channel closed during read',
    'read ECONNRESET'
  ])('treats a job that failed first with "%s" as interrupted', async (message) => {
    record()
    await internals.handleRunFailure(job('tx-early'), new SshError('SFTP', message))
    expect(events).toEqual([expect.objectContaining({ state: 'paused', error: 'Connection lost' })])
    expect(terminal).toEqual([])
  })

  it('still fails a job for an ordinary error', async () => {
    record()
    await internals.handleRunFailure(job('tx-denied'), new SshError('SFTP', 'Permission denied'))
    expect(events).toEqual([expect.objectContaining({ state: 'error', error: 'Permission denied' })])
    expect(terminal).toEqual(['tx-denied'])
  })

  it('leaves jobs that were already paused or failed alone', () => {
    record()
    const failed = { ...job('tx-failed'), retryError: 'Permission denied' }
    internals.rememberRetryable(failed)
    TransferQueue.getInstance().interruptAllForSession('sess-drop')
    expect(events).toEqual([])
    expect(failed.retryError).toBe('Permission denied')
  })

  it('keeps every job of a large batch', () => {
    record()
    internals.pending.push(...Array.from({ length: 1000 }, (_, index) => job(`tx-${index}`)))
    TransferQueue.getInstance().interruptAllForSession('sess-drop')
    expect(internals.retryable.size).toBe(1000)
  })
})
