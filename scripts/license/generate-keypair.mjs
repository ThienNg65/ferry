// Prints a fresh Ed25519 keypair (PKCS8/SPKI PEM) and random 32-byte encryption/derivation secrets.
// Nothing is written to disk: copy the values into your password manager and ferry-website env vars.
//   LICENSE_PRIVATE_KEY      -> ferry-website server env / Vercel Secret
//   KEY_ENCRYPTION_SECRET    -> ferry-website server env / Vercel Secret
//   KEY_DERIVATION_SECRET    -> ferry-website server env / Vercel Secret (separate from encryption)
//   LICENSE_PUBLIC_KEY       -> GitHub secret FERRY_LICENSE_PUBLIC_KEY (embedded in release builds)
import { generateKeyPairSync, randomBytes } from 'node:crypto'

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
console.log('# LICENSE_PRIVATE_KEY (keep secret)\n' + privateKey.export({ type: 'pkcs8', format: 'pem' }))
console.log('# LICENSE_PUBLIC_KEY (embed in builds as FERRY_LICENSE_PUBLIC_KEY)\n' + publicKey.export({ type: 'spki', format: 'pem' }))
console.log('# KEY_ENCRYPTION_SECRET (keep secret)\n' + randomBytes(32).toString('base64'))
console.log('# KEY_DERIVATION_SECRET (keep secret)\n' + randomBytes(32).toString('base64'))
