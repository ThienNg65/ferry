import { describe, expect, it, vi } from 'vitest'
import { EVENT_CHANNELS } from '../../shared/contract'
import { setHost } from '../host/host'
import { testHost } from '../host/testHost.setup'
import { SshError } from '../ssh/errors'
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
