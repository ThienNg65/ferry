// Resets device activations and/or sets maxDevices for a license (dead-PC tickets, partial refunds).
//   ADMIN_API_SECRET=... node reset-devices.mjs --api https://www.ferryssh.com/api (--txn txn_x | --license <licenseId>) [--reset] [--max-devices N] [--resend-key]
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    api: { type: 'string', default: process.env.FERRY_LICENSE_API_URL ?? 'https://www.ferryssh.com/api' },
    txn: { type: 'string' },
    license: { type: 'string' },
    reset: { type: 'boolean', default: false },
    'resend-key': { type: 'boolean', default: false },
    'max-devices': { type: 'string' }
  }
})
const secret = process.env.ADMIN_API_SECRET
if (!secret || (!values.txn && !values.license) || (!values.reset && !values['max-devices'] && !values['resend-key'])) {
  console.error('Usage: ADMIN_API_SECRET=... node reset-devices.mjs [--api URL] (--txn ID | --license ID) [--reset] [--max-devices N] [--resend-key]')
  process.exit(2)
}
const body = {
  ...(values.txn ? { txnId: values.txn } : { licenseId: values.license }),
  ...(values.reset ? { resetActivations: true } : {}),
  ...(values['resend-key'] ? { resendKey: true } : {}),
  ...(values['max-devices'] ? { maxDevices: Number(values['max-devices']) } : {})
}
const res = await fetch(`${values.api.replace(/\/+$/, '')}/admin/reset-devices`, {
  method: 'POST',
  headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
  body: JSON.stringify(body)
})
console.log(res.status, await res.text())
process.exit(res.ok ? 0 : 1)
