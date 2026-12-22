import { describe, expect, it } from 'vitest'
import { IpcError } from '../api'
import { longOperationError } from './longOperation'

describe('longOperationError', () => {
  it('says a timed out request is still running', () => {
    expect(longOperationError(new Error('Sidecar RPC timed out after 120000ms: unzip:run'))).toBe(
      'Still running. Check Activity before trying again.'
    )
  })

  it('keeps a real failure as it is', () => {
    expect(longOperationError(new IpcError('UNKNOWN', 'RPC timed out on the server'))).toBe('RPC timed out on the server')
    expect(longOperationError(new Error('disk full'))).toBe('disk full')
  })
})
