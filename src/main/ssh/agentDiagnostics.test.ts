import { describe, expect, it, vi } from 'vitest'
import { probeAgent, rewriteAgentAuthError } from './agentDiagnostics'

describe('rewriteAgentAuthError', () => {
  it('rewrites ssh2\'s generic "all auth methods failed" message into an actionable one', () => {
    const rewritten = rewriteAgentAuthError('All configured authentication methods failed', 2)
    expect(rewritten).toContain('2 keys')
    expect(rewritten).toContain('authorized_keys')
  })

  it('uses singular "key" for exactly one offered identity', () => {
    const rewritten = rewriteAgentAuthError('All configured authentication methods failed', 1)
    expect(rewritten).toContain('1 key ')
  })

  it('leaves unrelated error messages untouched', () => {
    const message = 'ECONNREFUSED connecting to host'
    expect(rewriteAgentAuthError(message, 3)).toBe(message)
  })
})

describe('probeAgent (P3-5)', () => {
  it('rejects immediately when AbortSignal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(probeAgent('pageant', { signal: controller.signal })).rejects.toThrow(/cancelled/i)
  })

  it('rejects on timeout when agent.getIdentities hangs', async () => {
    vi.useFakeTimers()
    vi.doMock('ssh2', () => ({
      createAgent: () => ({
        getIdentities: () => {
          // Hang forever
        }
      })
    }))
    try {
      const { probeAgent: mockedProbe } = await import('./agentDiagnostics')
      const p = mockedProbe('hung-agent', { timeoutMs: 50 })
      const expectation = expect(p).rejects.toThrow(/timed out/i)
      await vi.advanceTimersByTimeAsync(50)
      await expectation
    } finally {
      vi.doUnmock('ssh2')
      vi.useRealTimers()
    }
  })
})
