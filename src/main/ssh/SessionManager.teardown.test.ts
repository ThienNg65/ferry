import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('conf', () => ({
  default: class {
    get(): unknown {
      return undefined
    }
    set(): void {}
    has(): boolean {
      return false
    }
    delete(): void {}
  }
}))

describe('SessionManager close hooks', () => {
  const ids: string[] = []

  afterEach(async () => {
    const { SessionManager } = await import('./SessionManager')
    const sessions = (SessionManager.getInstance() as unknown as { sessions: Map<string, unknown> }).sessions
    ids.splice(0).forEach((id) => sessions.delete(id))
  })

  async function setup(id: string) {
    const { SessionManager } = await import('./SessionManager')
    const manager = SessionManager.getInstance()
    const internals = manager as unknown as {
      sessions: Map<string, unknown>
      closeHooks: { pre: unknown[]; post: unknown[] }
      handleUnexpectedClose: (sessionId: string, entry: unknown) => void
    }
    const hooks = { pre: internals.closeHooks.pre.length, post: internals.closeHooks.post.length }
    const entry = {
      sessionId: id, siteId: null, status: 'connected',
      client: { end: vi.fn(), destroy: vi.fn() },
      jumpClients: [{ end: vi.fn(), destroy: vi.fn() }],
      abort: vi.fn()
    }
    internals.sessions.set(id, entry)
    ids.push(id)
    const restore = (): void => {
      internals.closeHooks.pre.length = hooks.pre
      internals.closeHooks.post.length = hooks.post
    }
    return { manager, internals, entry, restore }
  }

  it('runs pre hooks while status is connected and post hooks after, on close()', async () => {
    const { manager, entry, restore } = await setup('hooks-close')
    const seen: string[] = []
    manager.onSessionClosed('pre', () => seen.push(`pre:${entry.status}`))
    manager.onSessionClosed('post', () => seen.push(`post:${entry.status}`))
    try {
      manager.close('hooks-close')
      expect(seen).toEqual(['pre:connected', 'post:disconnected'])
    } finally {
      restore()
    }
  })

  it('runs every hook and clears prompts on unexpected close even when one throws', async () => {
    const { manager, internals, entry, restore } = await setup('hooks-unexpected')
    const clear = vi.spyOn(manager as unknown as { clearPendingPrompts: (id: string) => void }, 'clearPendingPrompts')
    const seen: string[] = []
    manager.onSessionClosed('pre', () => {
      throw new Error('pre failed')
    })
    manager.onSessionClosed('post', () => {
      throw new Error('post failed')
    })
    manager.onSessionClosed('post', (id) => seen.push(id))
    try {
      internals.handleUnexpectedClose('hooks-unexpected', entry)
      expect(seen).toEqual(['hooks-unexpected'])
      expect(entry.status).toBe('error')
      expect(clear).toHaveBeenCalledWith('hooks-unexpected')
      expect(entry.jumpClients[0].end).toHaveBeenCalledTimes(1)
    } finally {
      clear.mockRestore()
      restore()
    }
  })

  it('prunes errored session from sessions map on handleUnexpectedClose while preserving siteIdForSession (P3-5)', async () => {
    const { manager, internals, entry, restore } = await setup('unexpected-prune')
    ;(entry as { siteId: string | null }).siteId = 'site-42'
    try {
      internals.handleUnexpectedClose('unexpected-prune', entry)
      expect(internals.sessions.has('unexpected-prune')).toBe(false)
      expect(manager.siteIdForSession('unexpected-prune')).toBe('site-42')
    } finally {
      restore()
    }
  })

  it('schedules .unref() fallback client.destroy() on close() when close event never fires (P3-5)', async () => {
    vi.useFakeTimers()
    const { EventEmitter } = await import('node:events')
    const { SessionManager } = await import('./SessionManager')
    const manager = SessionManager.getInstance()
    const sessions = (manager as unknown as { sessions: Map<string, unknown> }).sessions
    const client = Object.assign(new EventEmitter(), {
      end: vi.fn(),
      destroy: vi.fn()
    })
    sessions.set('half-open', {
      sessionId: 'half-open',
      siteId: null,
      status: 'connected',
      client,
      jumpClients: [],
      abort: vi.fn()
    })
    try {
      manager.close('half-open')
      expect(client.end).toHaveBeenCalledOnce()
      expect(client.destroy).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(2_000)
      expect(client.destroy).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
      sessions.delete('half-open')
    }
  })

  it('cancels TransferQueue jobs during pre-close phase via registerSessionTeardown', async () => {
    const { manager, entry, restore } = await setup('hooks-transfer')
    const { TransferQueue } = await import('../transfer/TransferQueue')
    const { TailManager } = await import('../tail/TailManager')
    const { registerSessionTeardown } = await import('./registerSessionTeardown')
    const phases: string[] = []
    const transferSpy = vi.spyOn(TransferQueue.getInstance(), 'cancelAllForSession').mockImplementation(async (sid) => {
      phases.push(`transfer:${sid}:${entry.status}`)
    })
    const tailSpy = vi.spyOn(TailManager.getInstance(), 'stopAllForSession').mockResolvedValue(undefined)
    try {
      registerSessionTeardown()
      manager.close('hooks-transfer')
      expect(phases).toEqual(['transfer:hooks-transfer:connected'])
      expect(transferSpy).toHaveBeenCalledWith('hooks-transfer', undefined)
      await manager.closeAll()
    } finally {
      transferSpy.mockRestore()
      tailSpy.mockRestore()
      restore()
    }
  })
})
