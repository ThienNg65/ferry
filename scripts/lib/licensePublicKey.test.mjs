import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { parseEd25519PublicKey, parseLicensePublicKey } from './licensePublicKey.mjs'

const pair = generateKeyPairSync('ed25519')
const pem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString()

describe('parseLicensePublicKey', () => {
  it('accepts an Ed25519 SPKI PEM and a bare base64 DER body', () => {
    expect(parseLicensePublicKey(pem)).toBe(pem)
    const bare = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')
    expect(parseLicensePublicKey(bare)).toBe(pem)
  })
  it('rejects garbage, a truncated key and a non-Ed25519 key with a clear message', () => {
    expect(() => parseLicensePublicKey('not a key')).toThrow(/FERRY_LICENSE_PUBLIC_KEY is not a valid public key/)
    expect(() => parseLicensePublicKey(pem.slice(0, 60))).toThrow(/FERRY_LICENSE_PUBLIC_KEY/)
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' }).toString()
    expect(() => parseLicensePublicKey(rsa)).toThrow(/must be an Ed25519 key/)
  })
  it('rejects a private key in PEM and bare base64 form', () => {
    const priv = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    expect(() => parseLicensePublicKey(priv)).toThrow(/private key/)
    const bare = priv.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')
    expect(() => parseLicensePublicKey(bare)).toThrow(/FERRY_LICENSE_PUBLIC_KEY/)
  })
})

describe('parseEd25519PublicKey', () => {
  it('names the variable it was given in every error', () => {
    const priv = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    expect(() => parseEd25519PublicKey('not a key', 'FERRY_UPDATE_PUBLIC_KEY')).toThrow(/FERRY_UPDATE_PUBLIC_KEY is not a valid public key/)
    expect(() => parseEd25519PublicKey(priv, 'FERRY_UPDATE_PUBLIC_KEY')).toThrow(/FERRY_UPDATE_PUBLIC_KEY contains a private key/)
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' }).toString()
    expect(() => parseEd25519PublicKey(rsa, 'FERRY_UPDATE_PUBLIC_KEY')).toThrow(/FERRY_UPDATE_PUBLIC_KEY must be an Ed25519 key/)
  })
  it('returns the normalized PEM for a valid key', () => {
    expect(parseEd25519PublicKey(pem, 'FERRY_UPDATE_PUBLIC_KEY')).toBe(pem)
  })
})
