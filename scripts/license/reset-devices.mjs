// Resets device activations and/or sets maxDevices for a license (dead-PC tickets, partial refunds).
//   ADMIN_API_SECRET=... node reset-devices.mjs --api https://www.ferryssh.com/api (--txn txn_x | --license <licenseId>) [--reset] [--max-devices N] [--resend-key]
// --api is required (no default, no environment fallback) so the admin secret is only ever sent where you pointed it.
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    api: { type: 'string' },
    txn: { type: 'string' },
    license: { type: 'string' },
    reset: { type: 'boolean', default: false },
    'resend-key': { type: 'boolean', default: false },
    'max-devices': { type: 'string' }
  }
})

function fail(message) {
  console.error(message)
  process.exit(2)
}

const secret = process.env.ADMIN_API_SECRET
if (!secret || (!values.txn && !values.license) || (!values.reset && values['max-devices'] === undefined && !values['resend-key'])) {
  fail('Usage: ADMIN_API_SECRET=... node reset-devices.mjs --api URL (--txn ID | --license ID) [--reset] [--max-devices N] [--resend-key]')
}

let api
try {
  api = new URL(values.api ?? '')
} catch {
  fail('--api is required and must be a URL, e.g. --api https://www.ferryssh.com/api')
}
const loopback = api.hostname === 'localhost' || api.hostname === '127.0.0.1'
if (api.protocol !== 'https:' && !(api.protocol === 'http:' && loopback)) {
  fail(`--api must use https (plain http is only allowed for localhost or 127.0.0.1), got ${api.protocol}//${api.host}`)
}

let maxDevices
if (values['max-devices'] !== undefined) {
  maxDevices = /^\d+$/.test(values['max-devices']) ? Number(values['max-devices']) : NaN
  if (!Number.isInteger(maxDevices) || maxDevices < 1 || maxDevices > 3000) {
    fail(`--max-devices must be a whole number from 1 to 3000, got "${values['max-devices']}"`)
  }
}

const body = {
  ...(values.txn ? { txnId: values.txn } : { licenseId: values.license }),
  ...(values.reset ? { resetActivations: true } : {}),
  ...(values['resend-key'] ? { resendKey: true } : {}),
  ...(maxDevices === undefined ? {} : { maxDevices })
}
const res = await fetch(`${api.href.replace(/\/+$/, '')}/admin/reset-devices`, {
  method: 'POST',
  headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
  body: JSON.stringify(body)
})
console.log(res.status, await res.text())
process.exit(res.ok ? 0 : 1)
