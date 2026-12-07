import { createPrivateKey, createPublicKey } from 'node:crypto'

/** Parses the embedded license public key (SPKI PEM, or bare base64 DER like LicenseService accepts) and returns the derived SPKI PEM. Throws a clear error when invalid or when a private key was supplied. */
export function parseLicensePublicKey(raw) {
  const text = String(raw ?? '').trim()
  if (text.includes('PRIVATE KEY')) {
    throw new Error('FERRY_LICENSE_PUBLIC_KEY contains a private key; supply the Ed25519 public key only')
  }
  const pem = text.includes('BEGIN') ? text : `-----BEGIN PUBLIC KEY-----\n${text}\n-----END PUBLIC KEY-----`
  let isPrivate = true
  try {
    createPrivateKey(pem)
  } catch {
    isPrivate = false
  }
  if (isPrivate) {
    throw new Error('FERRY_LICENSE_PUBLIC_KEY contains a private key; supply the Ed25519 public key only')
  }
  let key
  try {
    key = createPublicKey(pem)
  } catch (e) {
    throw new Error(`FERRY_LICENSE_PUBLIC_KEY is not a valid public key (expected an Ed25519 SPKI PEM): ${e instanceof Error ? e.message : e}`)
  }
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error(`FERRY_LICENSE_PUBLIC_KEY must be an Ed25519 key, got ${key.asymmetricKeyType}`)
  }
  return key.export({ type: 'spki', format: 'pem' }).toString()
}
