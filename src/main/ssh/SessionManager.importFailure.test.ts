import { describe, expect, it, vi } from 'vitest'

vi.mock('ssh2', () => {
  throw new Error('ssh2 failed to load')
})

const { SessionManager } = await import('./SessionManager')

describe('SessionManager when ssh2 cannot be imported', () => {
  it('does not leave a pending connect behind (it would hold a Free tab slot)', async () => {
    const sm = SessionManager.getInstance() as unknown as { pendingConnects: Map<string, unknown>; activeSessionCount(except: string): number }
    await expect(
      SessionManager.getInstance().openQuickConnect({ name: 'q', host: 'h', port: 22, username: 'u', authMethod: 'password', password: 'p' }, 's1')
    ).rejects.toThrow()
    expect(sm.pendingConnects.size).toBe(0)
    expect(sm.activeSessionCount('other')).toBe(0)
  })
})
