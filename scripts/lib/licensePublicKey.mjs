import { createPrivateKey, createPublicKey } from 'node:crypto'

export function parseEd25519PublicKey(raw, envName) {
  const text = String(raw ?? '').trim()
  if (text.includes('PRIVATE KEY')) {
    throw new Error(`${envName} contains a private key; supply the Ed25519 public key only`)
  }
  const pem = text.includes('BEGIN') ? text : `-----BEGIN PUBLIC KEY-----\n${text}\n-----END PUBLIC KEY-----`
  let isPrivate = true
  try {
    createPrivateKey(pem)
  } catch {
    isPrivate = false
  }
  if (isPrivate) {
    throw new Error(`${envName} contains a private key; supply the Ed25519 public key only`)
  }
  let key
  try {
    key = createPublicKey(pem)
  } catch (e) {
    throw new Error(`${envName} is not a valid public key (expected an Ed25519 SPKI PEM): ${e instanceof Error ? e.message : e}`)
  }
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error(`${envName} must be an Ed25519 key, got ${key.asymmetricKeyType}`)
  }
  return key.export({ type: 'spki', format: 'pem' }).toString()
}

export function parseLicensePublicKey(raw) {
  return parseEd25519PublicKey(raw, 'FERRY_LICENSE_PUBLIC_KEY')
}
