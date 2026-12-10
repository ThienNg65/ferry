// Mints an offline activation token for a customer behind a corporate proxy (Settings > License > "Paste offline activation token").
// The private key is read from the LICENSE_PRIVATE_KEY env var or stdin ONLY, never from a file in the repo.
//   LICENSE_PRIVATE_KEY="$(cat key.pem)" node mint-offline-token.mjs --machine <64-hex> --tier personal|commercial --billing one-time [--updates-until YYYY-MM-DD] [--license-id ID]
//   or: node mint-offline-token.mjs --machine ... --tier ... --billing one-time < key.pem
import { createPrivateKey, sign } from 'node:crypto'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    machine: { type: 'string' },
    tier: { type: 'string', default: 'personal' },
    billing: { type: 'string' },
    'updates-until': { type: 'string' },
    'license-id': { type: 'string' }
  }
})
if (!/^[0-9a-f]{64}$/.test(values.machine ?? '') || !['personal', 'commercial'].includes(values.tier)) {
  console.error('Usage: node mint-offline-token.mjs --machine <64-hex machineHash> --tier personal|commercial --billing one-time [--updates-until YYYY-MM-DD] [--license-id ID]')
  process.exit(2)
}
if (values.billing !== 'one-time') {
  console.error('Offline tokens are for one-time licenses only: pass --billing one-time. Subscriptions (monthly or yearly) get no offline token, because Pro tokens have no working expiry and the device would stay Pro after cancelling.')
  process.exit(2)
}
let pem = process.env.LICENSE_PRIVATE_KEY
if (!pem && !process.stdin.isTTY) {
  pem = await new Promise((resolve) => {
    let data = ''
    process.stdin.on('data', (c) => (data += c)).on('end', () => resolve(data))
  })
}
if (!pem?.trim()) {
  console.error('Provide the Ed25519 private key via the LICENSE_PRIVATE_KEY env var or stdin.')
  process.exit(2)
}
const now = new Date()
const updatesUntil = values['updates-until'] ?? new Date(now.getTime() + 365 * 86_400_000).toISOString().slice(0, 10)
const payload = {
  v: 1,
  type: 'pro',
  tier: values.tier,
  machineHash: values.machine,
  issuedAt: now.toISOString(),
  updatesUntil,
  ...(values['license-id'] ? { licenseId: values['license-id'] } : {})
}
const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url')
const sig = sign(null, Buffer.from(payloadB64, 'ascii'), createPrivateKey(pem)).toString('base64url')
console.log(`ferry1.${payloadB64}.${sig}`)
