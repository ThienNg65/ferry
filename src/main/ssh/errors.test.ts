import { describe, expect, it } from 'vitest'
import { SshError, isChannelLimitError } from './errors'

describe('isChannelLimitError', () => {
  it('detects real ssh2 OpenSSH MaxSessions refusal on shell() and exec()', () => {
    const shellErr = Object.assign(new Error('(SSH) Channel open failure: open failed'), { reason: 2 })
    const execErr = Object.assign(new Error('(SSH) Channel open failure: open failed'), { reason: 2 })
    expect(isChannelLimitError(shellErr)).toBe(true)
    expect(isChannelLimitError(execErr)).toBe(true)
  })

  it('detects RFC 4254 administratively prohibited and resource shortage channel errors', () => {
    const adminProhibited = Object.assign(new Error('(SSH) Channel open failure: administratively prohibited'), { reason: 1 })
    const resourceShortage = Object.assign(new Error('(SSH) Channel open failure: resource shortage'), { reason: 4 })
    const stringReason = Object.assign(new Error('(SSH) Channel open failure: open failed'), { reason: 'RESOURCE_SHORTAGE' })
    const wrappedSshError = new SshError('SSH_EXEC', '(SSH) Channel open failure: open failed', true)

    expect(isChannelLimitError(adminProhibited)).toBe(true)
    expect(isChannelLimitError(resourceShortage)).toBe(true)
    expect(isChannelLimitError(stringReason)).toBe(true)
    expect(isChannelLimitError(wrappedSshError)).toBe(true)
  })

  it('detects explicit session limit messages', () => {
    expect(isChannelLimitError(new Error('MaxSessions exceeded'))).toBe(true)
    expect(isChannelLimitError(new Error('no more sessions available'))).toBe(true)
  })

  it('returns false for unrelated network, auth, and port-forward errors', () => {
    expect(isChannelLimitError(null)).toBe(false)
    expect(isChannelLimitError(undefined)).toBe(false)
    expect(isChannelLimitError(new Error('read ECONNRESET'))).toBe(false)
    expect(isChannelLimitError(new Error('All configured authentication methods failed'))).toBe(false)
    expect(isChannelLimitError(Object.assign(new Error('(SSH) Channel open failure: Connection refused'), { reason: 2 }))).toBe(false)
    expect(isChannelLimitError(new SshError('AUTH', 'Authentication failed', false))).toBe(false)
  })
})
