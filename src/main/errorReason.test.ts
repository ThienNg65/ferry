import { describe, expect, it } from 'vitest'
import { localReason, sftpReason } from './errorReason'

const withCode = (code: number | string, message: string): Error => Object.assign(new Error(message), { code })

describe('sftpReason', () => {
  it.each([
    [2, 'No such file or folder (raw)'],
    [3, 'You do not have permission (raw)'],
    [4, 'The server refused the request (raw)'],
    [7, 'The connection was lost (raw)'],
    [8, 'The server does not support this (raw)'],
    [99, 'raw']
  ])('maps status %s', (code, expected) => {
    expect(sftpReason(withCode(code, 'raw'))).toBe(expected)
  })

  it('suggests a name clash when creating or renaming fails without a reason', () => {
    expect(sftpReason(withCode(4, 'Failure'), true)).toBe(
      'The server refused it. A file with that name may already exist (Failure)'
    )
  })
})

describe('localReason', () => {
  it.each([
    ['EACCES', 'You do not have permission (raw)'],
    ['EPERM', 'You do not have permission (raw)'],
    ['ENOENT', 'No such file or folder (raw)'],
    ['EEXIST', 'A file with that name already exists (raw)'],
    ['EBUSY', 'The file is in use by another program (raw)'],
    ['ENOSPC', 'The disk is full (raw)'],
    ['EOTHER', 'raw']
  ])('maps %s', (code, expected) => {
    expect(localReason(withCode(code, 'raw'))).toBe(expected)
  })
})
