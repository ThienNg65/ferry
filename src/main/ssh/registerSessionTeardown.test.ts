import { describe, expect, it, vi } from 'vitest'
import { TransferQueue } from '../transfer/TransferQueue'
import { registerSessionTeardown } from './registerSessionTeardown'
import { SessionManager } from './SessionManager'

describe('session teardown for transfers', () => {
  it('keeps transfers after an unexpected drop and cancels them on a deliberate close', () => {
    const queue = TransferQueue.getInstance()
    const interrupt = vi.spyOn(queue, 'interruptAllForSession').mockImplementation(() => undefined)
    const cancel = vi.spyOn(queue, 'cancelAllForSession').mockReturnValue(undefined)
    registerSessionTeardown()
    const transferHook = (SessionManager.getInstance() as unknown as {
      closeHooks: { pre: Array<(id: string, opts?: { skipRemoteKill?: boolean }) => unknown> }
    }).closeHooks.pre[0]

    transferHook('dropped', { skipRemoteKill: true })
    expect(interrupt).toHaveBeenCalledWith('dropped')
    expect(cancel).not.toHaveBeenCalled()

    transferHook('closed')
    expect(cancel).toHaveBeenCalledWith('closed', undefined)
    expect(interrupt).toHaveBeenCalledTimes(1)
  })
})
