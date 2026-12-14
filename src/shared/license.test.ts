import { describe, expect, it } from 'vitest'
import { evaluateLicensePayload, parseSignedToken, type LicenseTokenPayload } from './license'

const HASH = 'a'.repeat(64)

function b64url(s: string): string {
  return Buffer.from(s, 'utf8').toString('base64url')
}

function tokenOf(payload: unknown, sig = 'c2ln'): string {
  return `ferry1.${b64url(JSON.stringify(payload))}.${sig}`
}

const trial: LicenseTokenPayload = {
  v: 1,
  type: 'trial',
  tier: 'trial',
  machineHash: HASH,
  issuedAt: '2026-12-03T00:00:00Z',
  expiresAt: '2026-12-17T00:00:00Z'
}
const pro: LicenseTokenPayload = {
  v: 1,
  type: 'pro',
  tier: 'personal',
  machineHash: HASH,
  issuedAt: '2026-12-03T00:00:00Z',
  updatesUntil: '2027-12-03',
  licenseId: 'x',
  activationId: 'y'
}

describe('parseSignedToken', () => {
  it('parses a well-formed token', () => {
    const parsed = parseSignedToken(tokenOf(pro))
    expect(parsed?.payload).toEqual(pro)
    expect(parsed?.sigB64).toBe('c2ln')
  })
  it.each([
    ['wrong prefix', `ferry2.${b64url('{}')}.c2ln`],
    ['two segments', 'ferry1.abc'],
    ['bad base64url chars', 'ferry1.a+b.c2ln'],
    ['not json', `ferry1.${b64url('nope')}.c2ln`],
    ['bad machineHash', tokenOf({ ...pro, machineHash: 'short' })],
    ['trial without expiresAt', tokenOf({ ...trial, expiresAt: undefined })],
    ['pro with trial tier', tokenOf({ ...pro, tier: 'trial' })],
    ['bad updatesUntil', tokenOf({ ...pro, updatesUntil: 'tomorrow' })]
  ])('rejects %s', (_n, token) => {
    expect(parseSignedToken(token)).toBeNull()
  })
  it('rejects non-strings', () => {
    expect(parseSignedToken(undefined as unknown as string)).toBeNull()
  })
})

describe('evaluateLicensePayload', () => {
  const at = (iso: string) => Date.parse(iso)
  it('activates a trial inside its window', () => {
    const r = evaluateLicensePayload(trial, { machineHash: HASH, nowMs: at('2026-12-05T00:00:00Z'), lastSeenAtMs: 0 })
    expect(r).toMatchObject({ valid: true, tier: 'trial', trialActive: true, trialDaysLeft: 12 })
  })
  it('expires a trial after expiresAt', () => {
    const r = evaluateLicensePayload(trial, { machineHash: HASH, nowMs: at('2026-12-18T00:00:00Z'), lastSeenAtMs: 0 })
    expect(r).toEqual({ valid: false, reason: 'trial_expired' })
  })
  it('respects the monotonic floor against clock rollback', () => {
    const r = evaluateLicensePayload(trial, {
      machineHash: HASH,
      nowMs: at('2026-12-05T00:00:00Z'),
      lastSeenAtMs: at('2026-12-20T00:00:00Z')
    })
    expect(r).toEqual({ valid: false, reason: 'trial_expired' })
  })
  it('rejects a payload minted for another machine', () => {
    expect(evaluateLicensePayload(pro, { machineHash: 'b'.repeat(64), nowMs: 0, lastSeenAtMs: 0 })).toEqual({
      valid: false,
      reason: 'machine_mismatch'
    })
  })
  it('keeps Pro active regardless of updatesUntil', () => {
    const r = evaluateLicensePayload(pro, { machineHash: HASH, nowMs: at('2035-01-01T00:00:00Z'), lastSeenAtMs: 0 })
    expect(r).toMatchObject({ valid: true, tier: 'personal', isPro: true, updatesUntil: '2027-12-03' })
  })
})
