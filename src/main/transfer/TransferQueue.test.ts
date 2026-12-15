import { afterEach, describe, expect, it, vi } from 'vitest'
import { EVENT_CHANNELS } from '../../shared/contract'
import { setHost } from '../host/host'
import { testHost } from '../host/testHost.setup'
import { SshError } from '../ssh/errors'
import { SessionManager } from '../ssh/SessionManager'
import { TransferQueue, type TransferJob } from './TransferQueue'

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
})
