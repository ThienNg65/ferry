import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { parseLicensePublicKey } from './licensePublicKey.mjs'

const ed = generateKeyPairSync('ed25519').publicKey
const pem = ed.export({ type: 'spki', format: 'pem' }).toString()

describe('parseLicensePublicKey', () => {
  it('accepts an Ed25519 SPKI PEM and a bare base64 DER body', () => {
    expect(parseLicensePublicKey(pem).asymmetricKeyType).toBe('ed25519')
    const bare = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')
    expect(parseLicensePublicKey(bare).asymmetricKeyType).toBe('ed25519')
  })
  it('rejects garbage, a truncated key and a non-Ed25519 key with a clear message', () => {
    expect(() => parseLicensePublicKey('not a key')).toThrow(/FERRY_LICENSE_PUBLIC_KEY is not a valid public key/)
    expect(() => parseLicensePublicKey(pem.slice(0, 60))).toThrow(/FERRY_LICENSE_PUBLIC_KEY/)
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' }).toString()
    expect(() => parseLicensePublicKey(rsa)).toThrow(/must be an Ed25519 key/)
  })
})
