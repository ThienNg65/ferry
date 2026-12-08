import { createHmac, generateKeyPairSync, verify } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseSignedToken } from '../../../src/shared/license'
import worker, { LicenseRecord, runPendingRetry, type Env } from './index'

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const WEBHOOK_SECRET = 'pdl_ntfset_test_secret'
const MACHINE = 'a'.repeat(64)
const KEY_SECRET = Buffer.alloc(32, 7).toString('base64')

function makeKv() {
  const store = new Map<string, string>()
  return {
    store,
    get: async (k: string) => store.get(k) ?? null,
    put: async (k: string, v: string) => void store.set(k, v),
    delete: async (k: string) => void store.delete(k),
    list: async ({ prefix = '' }: { prefix?: string } = {}) => ({
      keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })),
      list_complete: true
    })
  }
}

function makeRecords(getEnv: () => Env) {
  const objects = new Map<string, { storage: Map<string, unknown>; instance: LicenseRecord }>()
  const object = (name: string) => {
    let entry = objects.get(name)
    if (!entry) {
      const storage = new Map<string, unknown>()
      let chain: Promise<unknown> = Promise.resolve()
      const state = {
        storage: {
          get: async <T,>(k: string) => structuredClone(storage.get(k)) as T | undefined,
          put: async (k: string, v: unknown) => void storage.set(k, structuredClone(v))
        },
        blockConcurrencyWhile: <T,>(fn: () => Promise<T>) => {
          const run = chain.then(fn)
          chain = run.catch(() => {})
          return run
        }
      }
      entry = { storage, instance: new LicenseRecord(state, getEnv()) }
      objects.set(name, entry)
    }
    return entry
  }
  return {
    objects,
    namespace: {
      idFromName: (name: string) => name,
      get: (id: unknown) => ({ fetch: (url: string, init?: RequestInit) => object(String(id)).instance.fetch(new Request(url, init)) })
    }
  }
}

let kv: ReturnType<typeof makeKv>
let records: ReturnType<typeof makeRecords>
let env: Env
let pending: Promise<unknown>[]
let ctx: { waitUntil: (p: Promise<unknown>) => void }
let fetchLog: { url: string; method: string; body: any }[]
let failCustomer = false
let failResend = false
let hangFetch = false
let resendSeq = 0
let onFetch: ((url: string) => void) | null = null

beforeEach(() => {
  kv = makeKv()
  records = makeRecords(() => env)
  env = {
    LICENSE_KV: kv,
    LICENSE_RECORDS: records.namespace,
    PADDLE_PERSONAL_PRICE_ID: 'pri_personal',
    PADDLE_COMMERCIAL_PRICE_ID: 'pri_commercial',
    PADDLE_MONTHLY_PRICE_ID: 'pri_monthly',
    PADDLE_ANNUAL_PRICE_ID: 'pri_annual',
    PADDLE_ONE_TIME_PRICE_ID: 'pri_onetime',
    EMAIL_FROM: 'Ferry <license@ferryssh.com>',
    RESEND_ORIGIN_ALLOW: 'https://ferryssh.com',
    LICENSE_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    KEY_ENCRYPTION_SECRET: KEY_SECRET,
    KEY_DERIVATION_SECRET: Buffer.alloc(32, 9).toString('base64'),
    PADDLE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    PADDLE_API_KEY: 'pdl_api',
    RESEND_API_KEY: 're_key',
    ADMIN_API_SECRET: 'admin-secret'
  }
  pending = []
  ctx = { waitUntil: (p) => void pending.push(p) }
  fetchLog = []
  failCustomer = false
  failResend = false
  hangFetch = false
  resendSeq = 0
  onFetch = null
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    fetchLog.push({ url: String(url), method: init?.method ?? 'GET', body })
    if (hangFetch) return new Promise<Response>(() => {})
    onFetch?.(String(url))
    if (String(url).includes('/customers/')) {
      return failCustomer ? new Response('{}', { status: 500 }) : Response.json({ data: { email: 'Buyer@Example.com' } })
    }
    if (failResend) return new Response('{}', { status: 429 })
    return Response.json({ id: `em_${++resendSeq}` })
  })
})

const cutOff = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0))
  pending.length = 0
}
const flush = async () => {
  while (pending.length) await pending.shift()
}

// Drain leaked waitUntil work so it cannot write into the next test's fetch log.
afterEach(async () => {
  await flush()
  vi.unstubAllGlobals()
})
const call = (req: Request) => worker.fetch(req, env, ctx)
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`https://api.test${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
const emails = () => fetchLog.filter((c) => c.url.endsWith('/emails') && c.method === 'POST')

function signed(body: unknown, opts: { ts?: number; secret?: string; extraH1?: string[] } = {}): Request {
  const raw = JSON.stringify(body)
  const ts = opts.ts ?? Math.floor(Date.now() / 1000)
  const h1 = createHmac('sha256', opts.secret ?? WEBHOOK_SECRET).update(`${ts}:${raw}`).digest('hex')
  const parts = [`ts=${ts}`, ...(opts.extraH1 ?? []).map((h) => `h1=${h}`), `h1=${h1}`]
  return new Request('https://api.test/paddle/webhook', { method: 'POST', headers: { 'paddle-signature': parts.join(';') }, body: raw })
}

let evSeq = 0
const purchaseEvent = (o: { txn?: string; event?: string; price?: string; qty?: number } = {}) => ({
  event_id: o.event ?? `evt_${++evSeq}`,
  event_type: 'transaction.completed',
  data: { id: o.txn ?? 'txn_1', customer_id: 'ctm_1', items: [{ price: { id: o.price ?? 'pri_personal' }, quantity: o.qty ?? 1 }] }
})
const adjustment = (action: string, status: string, items: { type: string }[], id = `adj_${++evSeq}`) => ({
  event_id: `evt_${++evSeq}`,
  event_type: 'adjustment.created',
  data: { id, action, status, transaction_id: 'txn_1', items }
})

async function buy(o: Parameters<typeof purchaseEvent>[0] = {}) {
  const res = await call(signed(purchaseEvent(o)))
  await flush()
  return res
}
const keyRecords = () => [...records.objects.values()].map((o) => o.storage.get('record') as any).filter(Boolean)
const patchRecord = (patch: Record<string, unknown>) => {
  const storage = [...records.objects.values()].find((o) => o.storage.has('record'))!.storage
  storage.set('record', { ...(storage.get('record') as object), ...patch })
}
const emailedKey = () => /FERRY(-[A-Z0-9]{4}){4}/.exec(emails().at(-1)!.body.text)![0]

describe('Paddle webhook signature', () => {
  it('rejects bad, missing and stale signatures and accepts any matching h1 (rotation)', async () => {
    const ev = purchaseEvent()
    expect((await call(signed(ev, { secret: 'wrong' }))).status).toBe(401)
    expect((await call(new Request('https://api.test/paddle/webhook', { method: 'POST', body: JSON.stringify(ev) }))).status).toBe(401)
    expect((await call(signed(ev, { ts: Math.floor(Date.now() / 1000) - 120 }))).status).toBe(401)
    expect(kv.store.size).toBe(0)
    expect((await call(signed(ev, { extraH1: ['deadbeef'] }))).status).toBe(200)
  })
})

describe('transaction.completed', () => {
  it('issues an encrypted key, answers 200, then looks up the customer and e-mails the key', async () => {
    const res = await call(signed(purchaseEvent({ qty: 2, price: 'pri_commercial' })))
    expect(res.status).toBe(200)
    await flush()
    const [rec] = keyRecords()
    expect(rec).toMatchObject({ tier: 'commercial', maxDevices: 6, status: 'active', email: 'buyer@example.com' })
    expect(JSON.stringify(rec)).not.toContain(emailedKey())
    expect(fetchLog[0].url).toContain('/customers/ctm_1')
    expect(emails()[0].body.to).toEqual(['buyer@example.com'])
    expect(kv.store.has(`email:${await sha(`buyer@example.com`)}`)).toBe(true)
  })

  it('reuses the key on a txn retry with a new event id and ignores a replayed event id', async () => {
    await buy({ txn: 'txn_1', event: 'evt_a' })
    const first = keyRecords()
    expect(first).toHaveLength(1)
    await buy({ txn: 'txn_1', event: 'evt_b' })
    expect(keyRecords()).toHaveLength(1)
    const replay = await call(signed(purchaseEvent({ txn: 'txn_1', event: 'evt_a' })))
    expect(await replay.json()).toMatchObject({ duplicate: true })
    expect(emails()).toHaveLength(1) // already emailed, no second send
  })

  it('logs and ignores an unknown price', async () => {
    const res = await buy({ price: 'pri_other' })
    expect(res.status).toBe(200)
    expect(keyRecords()).toHaveLength(0)
  })

  it('cancels a matching scheduled trial reminder on purchase', async () => {
    await call(post('/trial/start', { email: 'buyer@example.com', machineHash: MACHINE }))
    await buy()
    expect(fetchLog.some((c) => c.url.endsWith('/emails/em_1/cancel'))).toBe(true)
  })
})

describe('pending key delivery (Cron)', () => {
  it('writes a pending marker when the customer lookup fails and the cron delivers later', async () => {
    failCustomer = true
    expect((await buy()).status).toBe(200)
    const [name] = [...kv.store.keys()].filter((k) => k.startsWith('pending:'))
    expect(name).toBeDefined()
    expect(emails()).toHaveLength(0)

    failCustomer = false
    await runPendingRetry(env)
    expect([...kv.store.keys()].some((k) => k.startsWith('pending:'))).toBe(false)
    expect(emails()).toHaveLength(1)
  })

  it('keeps retrying when Resend fails and gives up with an alert after 24 h', async () => {
    failResend = true
    await buy()
    const name = [...kv.store.keys()].find((k) => k.startsWith('pending:'))!
    await runPendingRetry(env)
    expect(JSON.parse(kv.store.get(name)!).attempts).toBe(2)

    const marker = JSON.parse(kv.store.get(name)!)
    kv.store.set(name, JSON.stringify({ ...marker, createdAtMs: Date.now() - 25 * 3600_000 }))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    await runPendingRetry(env)
    expect(kv.store.has(name)).toBe(false)
    expect(spy.mock.calls.some(([l]) => String(l).includes('key_delivery_gave_up'))).toBe(true)
    spy.mockRestore()
  })
})

describe('crash-safe delivery (F1)', () => {
  it('writes a pending marker before answering so a cut-off waitUntil is retried by the cron', async () => {
    hangFetch = true // simulates the isolate being cut off during the customer lookup
    expect((await call(signed(purchaseEvent()))).status).toBe(200)
    await cutOff() // the cut-off work is gone for good
    const marker = [...kv.store.entries()].find(([k]) => k.startsWith('pending:'))
    expect(marker && JSON.parse(marker[1])).toMatchObject({ attempts: 0 })
    expect(emails()).toHaveLength(0)

    hangFetch = false
    await runPendingRetry(env)
    expect(emails()).toHaveLength(1)
    expect([...kv.store.keys()].some((k) => k.startsWith('pending:'))).toBe(false)
  })
})

describe('reused key without a marker', () => {
  it('re-creates the pending marker when a replay finds an undelivered key', async () => {
    hangFetch = true
    await call(signed(purchaseEvent({ event: 'evt_a' })))
    await cutOff()
    const [name] = [...kv.store.keys()].filter((k) => k.startsWith('pending:'))
    kv.store.delete(name) // crash after saving the key, before the marker
    await call(signed(purchaseEvent({ event: 'evt_b' })))
    await cutOff()
    expect(kv.store.has(name)).toBe(true)
    hangFetch = false
    await runPendingRetry(env)
    expect(emails()).toHaveLength(1)
  })
})

describe('admin resendKey (F1)', () => {
  const admin = (body: unknown, token: string | null = 'admin-secret') =>
    call(post('/admin/reset-devices', body, token ? { authorization: `Bearer ${token}` } : {}))

  it('re-sends an already delivered key by txnId and by licenseId', async () => {
    await buy()
    const original = emailedKey()
    const res = await admin({ txnId: 'txn_1', resendKey: true })
    expect(await res.json()).toMatchObject({ ok: true, emailed: true })
    expect(emails()).toHaveLength(2)
    expect(emailedKey()).toBe(original)
    await admin({ licenseId: keyRecords()[0].licenseId, resendKey: true })
    expect(emails()).toHaveLength(3)
  })

  it('is rejected without the secret and sends nothing', async () => {
    await buy()
    expect((await admin({ txnId: 'txn_1', resendKey: true }, null)).status).toBe(401)
    expect((await admin({ txnId: 'txn_1', resendKey: true }, 'wrong')).status).toBe(401)
    expect(emails()).toHaveLength(1)
  })
})

describe('deterministic key per transaction (F3)', () => {
  it('yields the same licenseId when a delivery is replayed after the txn anchor is lost, and a refund still revokes it', async () => {
    await buy({ txn: 'txn_1', event: 'evt_one' })
    const [first] = keyRecords()
    await call(post('/license/activate', { licenseKey: emailedKey(), machineHash: MACHINE, deviceLabel: 'PC' }))
    kv.store.delete('txn:txn_1')
    await buy({ txn: 'txn_1', event: 'evt_two' })
    const records = keyRecords()
    expect(records).toHaveLength(1)
    expect(records[0].licenseId).toBe(first.licenseId)
    expect(records[0].activations).toHaveLength(1) // the replay did not reset the record
    expect(emails()).toHaveLength(1)
    await call(signed(adjustment('refund', 'approved', [{ type: 'full' }])))
    expect(keyRecords()[0].status).toBe('revoked')
  })

  it('derives different keys for different transactions', async () => {
    await buy({ txn: 'txn_1' })
    await buy({ txn: 'txn_2' })
    expect(new Set(keyRecords().map((r) => r.licenseId)).size).toBe(2)
  })
})

describe('body size caps (F10)', () => {
  it('rejects an oversized content-length on /trial/start without reading the body', async () => {
    const req = post('/trial/start', { email: 'a@example.com', machineHash: MACHINE }, { 'content-length': '999999' })
    const text = vi.spyOn(req, 'text')
    expect((await call(req)).status).toBe(400)
    expect(text).not.toHaveBeenCalled()
  })

  it('answers 413 for an oversized webhook before reading it', async () => {
    const req = new Request('https://api.test/paddle/webhook', { method: 'POST', headers: { 'content-length': '2000000' }, body: '{}' })
    const text = vi.spyOn(req, 'text')
    expect((await call(req)).status).toBe(413)
    expect(text).not.toHaveBeenCalled()
  })
})

describe('key delivery vs revocation', () => {
  const revokeNow = () => patchRecord({ status: 'revoked' })
  it('keeps a revocation that lands during the customer lookup and skips the e-mail', async () => {
    onFetch = (url) => url.includes('/customers/') && revokeNow()
    await buy()
    expect(keyRecords()[0].status).toBe('revoked')
    expect(emails()).toHaveLength(0)
  })
  it('keeps a revocation that lands while the e-mail is being sent', async () => {
    onFetch = (url) => url.endsWith('/emails') && revokeNow()
    await buy()
    expect(keyRecords()[0]).toMatchObject({ status: 'revoked', email: 'buyer@example.com' })
    expect(keyRecords()[0].emailedAt).toBeTruthy()
  })
})

describe('adjustments', () => {
  const status = () => keyRecords()[0].status
  beforeEach(async () => {
    await buy()
  })

  it('revokes on an approved full refund', async () => {
    await call(signed(adjustment('refund', 'approved', [{ type: 'full' }])))
    expect(status()).toBe('revoked')
  })
  it('does not revoke before approval', async () => {
    await call(signed(adjustment('refund', 'pending_approval', [{ type: 'full' }])))
    expect(status()).toBe('active')
  })
  it('leaves the key active on a partial refund', async () => {
    await call(signed(adjustment('refund', 'approved', [{ type: 'partial' }])))
    expect(status()).toBe('active')
  })
  it('revokes on a chargeback regardless of status and restores on chargeback_reverse', async () => {
    await call(signed(adjustment('chargeback', 'pending_approval', [{ type: 'full' }])))
    expect(status()).toBe('revoked')
    await call(signed(adjustment('chargeback_reverse', 'approved', [{ type: 'full' }])))
    expect(status()).toBe('active')
  })
  it('ignores credit and chargeback_warning', async () => {
    await call(signed(adjustment('credit', 'approved', [{ type: 'full' }])))
    await call(signed(adjustment('chargeback_warning', 'approved', [{ type: 'full' }])))
    expect(status()).toBe('active')
  })
  it('answers 503 and writes no dedupe marker for an unknown transaction', async () => {
    const ev = { ...adjustment('refund', 'approved', [{ type: 'full' }], 'adj_unknown'), data: { id: 'adj_unknown', action: 'refund', status: 'approved', transaction_id: 'txn_unknown', items: [{ type: 'full' }] } }
    expect((await call(signed(ev))).status).toBe(503)
    expect(kv.store.has('adjustment:adj_unknown:approved')).toBe(false)
  })
  it('dedupes a replayed adjustment on adjustment:<id>:<status>', async () => {
    const ev = adjustment('refund', 'approved', [{ type: 'full' }], 'adj_x')
    await call(signed(ev))
    patchRecord({ status: 'active' })
    expect(await (await call(signed(ev))).json()).toMatchObject({ duplicate: true })
    expect(status()).toBe('active')
  })
})

describe('trial', () => {
  it('returns a Ed25519-signed 7-day token and schedules the Day-5 reminder', async () => {
    const res = await call(post('/trial/start', { email: 'New@Example.com', machineHash: MACHINE }))
    expect(res.status).toBe(200)
    const { token } = (await res.json()) as { token: string }
    const parsed = parseSignedToken(token)!
    expect(parsed.payload).toMatchObject({ type: 'trial', tier: 'trial', machineHash: MACHINE })
    expect(verify(null, Buffer.from(parsed.payloadB64), publicKey, Buffer.from(parsed.sigB64, 'base64url'))).toBe(true)
    const days = (Date.parse(parsed.payload.expiresAt!) - Date.parse(parsed.payload.issuedAt)) / 86_400_000
    expect(days).toBeCloseTo(7, 3)
    const reminder = emails()[0].body
    expect(reminder.to).toEqual(['new@example.com'])
    expect(Date.parse(reminder.scheduled_at) - Date.parse(parsed.payload.issuedAt)).toBeCloseTo(5 * 86_400_000, -3)
    expect(reminder.headers['List-Unsubscribe']).toBeTruthy()
  })

  it('answers 409 for a second claim by machine or by email', async () => {
    await call(post('/trial/start', { email: 'a@example.com', machineHash: MACHINE }))
    expect((await call(post('/trial/start', { email: 'b@example.com', machineHash: MACHINE }))).status).toBe(409)
    expect((await call(post('/trial/start', { email: 'A@example.com', machineHash: 'b'.repeat(64) }))).status).toBe(409)
  })

  it('leaves no trial markers when signing fails', async () => {
    env.LICENSE_PRIVATE_KEY = 'not a key'
    const res = await call(post('/trial/start', { email: 'd@example.com', machineHash: MACHINE })).catch(() => null)
    expect(res?.status ?? 500).toBeGreaterThanOrEqual(500)
    expect([...kv.store.keys()].filter((k) => k.startsWith('trial:'))).toEqual([])
  })

  it('returns the same expiry when the original claimant retries', async () => {
    const first = (await (await call(post('/trial/start', { email: 'e@example.com', machineHash: MACHINE }))).json()) as { expiresAt: string }
    const retry = await call(post('/trial/start', { email: 'E@example.com', machineHash: MACHINE }))
    expect(retry.status).toBe(200)
    expect(((await retry.json()) as { expiresAt: string }).expiresAt).toBe(first.expiresAt)
  })

  it('still grants the trial when scheduling the reminder fails', async () => {
    failResend = true
    expect((await call(post('/trial/start', { email: 'c@example.com', machineHash: MACHINE }))).status).toBe(200)
  })

  it('validates input', async () => {
    expect((await call(post('/trial/start', { email: 'nope', machineHash: MACHINE }))).status).toBe(400)
    expect((await call(post('/trial/start', { email: 'a@example.com', machineHash: 'xyz' }))).status).toBe(400)
  })
})

describe('activate / deactivate', () => {
  async function bought() {
    await buy()
    return emailedKey()
  }
  const activate = (licenseKey: string, machineHash = MACHINE) => call(post('/license/activate', { licenseKey, machineHash, deviceLabel: 'PC' }))

  it('activates, reuses the slot for the same machine and signs a verifiable pro token', async () => {
    const key = await bought()
    const a = (await (await activate(key)).json()) as any
    const b = (await (await activate(key)).json()) as any
    expect(b.activationId).toBe(a.activationId)
    expect(keyRecords()[0].activations).toHaveLength(1)
    const parsed = parseSignedToken(a.token)!
    expect(parsed.payload).toMatchObject({ type: 'pro', tier: 'personal', activationId: a.activationId, licenseId: keyRecords()[0].licenseId })
    expect(verify(null, Buffer.from(parsed.payloadB64), publicKey, Buffer.from(parsed.sigB64, 'base64url'))).toBe(true)
    expect(a.maskedKey).toMatch(/^FERRY-\*{4}/)
  })

  it('enforces maxDevices, rejects unknown/revoked keys and bad input', async () => {
    const key = await bought()
    for (const h of ['1', '2', '3']) expect((await activate(key, h.repeat(64))).status).toBe(200)
    const full = await activate(key, '4'.repeat(64))
    expect(full.status).toBe(403)
    expect(await full.json()).toEqual({ error: 'DEVICE_LIMIT' })
    expect((await activate('FERRY-AAAA-AAAA-AAAA-AAAA')).status).toBe(404)
    expect((await activate('nope')).status).toBe(400)
    await call(signed(adjustment('refund', 'approved', [{ type: 'full' }])))
    expect(await (await activate(key)).json()).toEqual({ error: 'REVOKED' })
  })

  it('rate-limits activation per IP', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 21; i++) statuses.push((await activate('FERRY-AAAA-AAAA-AAAA-AAAA')).status)
    expect(statuses.at(-1)).toBe(429)
  })

  it('deactivates by signed token, frees the slot, and rejects forged tokens', async () => {
    const key = await bought()
    const { token } = (await (await activate(key)).json()) as any
    expect((await call(post('/license/deactivate', { token: token.slice(0, -3) + 'AAA' }))).status).toBe(400)
    expect((await call(post('/license/deactivate', { token: 'garbage' }))).status).toBe(400)
    expect(keyRecords()[0].activations).toHaveLength(1)
    expect((await call(post('/license/deactivate', { token }))).status).toBe(200)
    expect(keyRecords()[0].activations).toHaveLength(0)
  })
})

describe('/license/resend', () => {
  const resend = (email: string, origin: string | null = 'https://ferryssh.com', ip = '1.1.1.1') =>
    call(post('/license/resend', { email }, { ...(origin ? { origin } : {}), 'cf-connecting-ip': ip }))

  it('handles the CORS preflight for ferryssh.com only', async () => {
    const ok = await call(new Request('https://api.test/license/resend', { method: 'OPTIONS', headers: { origin: 'https://ferryssh.com' } }))
    expect(ok.status).toBe(204)
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://ferryssh.com')
    const bad = await call(new Request('https://api.test/license/resend', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }))
    expect(bad.status).toBe(403)
    expect((await resend('buyer@example.com', 'https://evil.example')).status).toBe(403)
  })

  it('emails the decrypted key to the purchase address and returns a generic body', async () => {
    await buy()
    const original = emailedKey()
    const before = emails().length
    const res = await resend('Buyer@Example.com')
    expect(await res.json()).toEqual({ ok: true })
    expect(res.headers.get('access-control-allow-origin')).toBe('https://ferryssh.com')
    await flush()
    expect(emails().length).toBe(before + 1)
    expect(emailedKey()).toBe(original)
  })

  it('answers identically for an unknown address and sends nothing', async () => {
    const res = await resend('stranger@example.com')
    expect(await res.json()).toEqual({ ok: true })
    await flush()
    expect(emails()).toHaveLength(0)
  })

  it('rate-limits per email and per IP', async () => {
    for (let i = 0; i < 3; i++) expect((await resend('x@example.com', 'https://ferryssh.com', `9.9.9.${i}`)).status).toBe(200)
    expect((await resend('x@example.com', 'https://ferryssh.com', '9.9.9.9')).status).toBe(429)
    const ip = '8.8.8.8'
    for (let i = 0; i < 5; i++) expect((await resend(`u${i}@example.com`, 'https://ferryssh.com', ip)).status).toBe(200)
    expect((await resend('u9@example.com', 'https://ferryssh.com', ip)).status).toBe(429)
  })
})

describe('hardening (F6)', () => {
  it('/license/resend rejects a foreign Origin with 403 and sends nothing', async () => {
    const res = await call(post('/license/resend', { email: 'buyer@example.com' }, { origin: 'https://evil.example' }))
    expect(res.status).toBe(403)
    await flush()
    expect(emails()).toHaveLength(0)
  })

  it('/admin/reset-devices answers 401 when ADMIN_API_SECRET is unset, whatever token is sent', async () => {
    env.ADMIN_API_SECRET = undefined
    for (const token of ['', 'undefined', 'admin-secret']) {
      const res = await call(post('/admin/reset-devices', { txnId: 'x', resetActivations: true }, { authorization: `Bearer ${token}` }))
      expect(res.status).toBe(401)
    }
  })
})

describe('/admin/reset-devices', () => {
  const admin = (body: unknown, token = 'admin-secret') => call(post('/admin/reset-devices', body, { authorization: `Bearer ${token}` }))

  it('requires the bearer secret', async () => {
    expect((await admin({}, 'wrong')).status).toBe(401)
    env.ADMIN_API_SECRET = undefined
    expect((await admin({}, 'undefined')).status).toBe(401)
  })

  it('resets activations and updates maxDevices by txnId or licenseId', async () => {
    await buy()
    const key = emailedKey()
    await call(post('/license/activate', { licenseKey: key, machineHash: MACHINE, deviceLabel: 'PC' }))
    expect(await (await admin({ txnId: 'txn_1', resetActivations: true })).json()).toMatchObject({ activations: 0, maxDevices: 3 })
    expect(await (await admin({ licenseId: keyRecords()[0].licenseId, maxDevices: 2 })).json()).toMatchObject({ maxDevices: 2 })
    expect((await admin({ txnId: 'txn_1', maxDevices: 0 })).status).toBe(400)
    expect((await admin({ txnId: 'missing' })).status).toBe(404)
  })
})

describe('review fixes', () => {
  const activate = (licenseKey: string, machineHash: string) => call(post('/license/activate', { licenseKey, machineHash, deviceLabel: 'PC' }))
  const validate = (token: string) => call(post('/license/validate', { token }))

  it('acknowledges adjustments for a transaction ignored as an unknown price', async () => {
    await buy({ txn: 'txn_other', price: 'pri_other' })
    const ev = { ...adjustment('refund', 'approved', [{ type: 'full' }], 'adj_other'), data: { id: 'adj_other', action: 'refund', status: 'approved', transaction_id: 'txn_other', items: [{ type: 'full' }] } }
    expect(await (await call(signed(ev))).json()).toMatchObject({ ok: true, ignored: 'unknown_price' })
    expect(kv.store.has('adjustment:adj_other:approved')).toBe(true)
  })

  it('never exceeds maxDevices under parallel activations', async () => {
    await buy()
    const key = emailedKey()
    const statuses = await Promise.all(['1', '2', '3', '4', '5', '6'].map(async (h) => (await activate(key, h.repeat(64))).status))
    expect(statuses.filter((s) => s === 200)).toHaveLength(3)
    expect(keyRecords()[0].activations).toHaveLength(3)
  })

  it('keeps a revocation that lands between parallel activations', async () => {
    await buy()
    const key = emailedKey()
    await Promise.all([activate(key, '1'.repeat(64)), call(signed(adjustment('chargeback', 'approved', [{ type: 'full' }]))), activate(key, '2'.repeat(64))])
    expect(keyRecords()[0].status).toBe('revoked')
  })

  it('validates a live activation and reports deactivated or revoked tokens', async () => {
    await buy()
    const { token } = (await (await activate(emailedKey(), MACHINE)).json()) as { token: string }
    expect((await validate(token)).status).toBe(200)
    expect((await validate('garbage')).status).toBe(400)
    await call(post('/license/deactivate', { token }))
    expect(await (await validate(token)).json()).toEqual({ error: 'DEACTIVATED' })
    const again = (await (await activate(emailedKey(), MACHINE)).json()) as { token: string }
    await call(signed(adjustment('refund', 'approved', [{ type: 'full' }])))
    const res = await validate(again.token)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'REVOKED' })
  })

  it('grants the trial but skips the reminder once the global daily cap is reached', async () => {
    const bucket = Math.floor(Date.now() / 1000 / 86400)
    kv.store.set(`rl:trial-reminder:global:${bucket}`, '200')
    const res = await call(post('/trial/start', { email: 'cap@example.com', machineHash: MACHINE }))
    expect(res.status).toBe(200)
    expect(emails()).toHaveLength(0)
  })
})

describe('misc', () => {
  it('serves /health and 404s unknown routes', async () => {
    expect(await (await call(new Request('https://api.test/health'))).json()).toEqual({ ok: true })
    expect((await call(post('/nope', {}))).status).toBe(404)
  })
})

describe('subscriptions and new catalog prices', () => {
  it('issues personal keys for monthly, annual, and one-time prices and deduplicates renewals', async () => {
    const initial = {
      event_id: 'evt_sub_1',
      event_type: 'transaction.completed',
      data: {
        id: 'txn_sub_1',
        customer_id: 'ctm_1',
        subscription_id: 'sub_123',
        billing_period: { ends_at: '2027-01-08T00:00:00Z' },
        items: [{ price: { id: 'pri_monthly' }, quantity: 1 }]
      }
    }
    expect((await call(signed(initial))).status).toBe(200)
    await flush()
    expect(emails()).toHaveLength(1)
    expect(keyRecords()[0]).toMatchObject({ tier: 'personal', subscriptionId: 'sub_123', updatesUntil: '2027-01-08', status: 'active' })

    const renewal = {
      event_id: 'evt_sub_2',
      event_type: 'transaction.completed',
      data: {
        id: 'txn_sub_2',
        customer_id: 'ctm_1',
        subscription_id: 'sub_123',
        billing_period: { ends_at: '2027-02-08T00:00:00Z' },
        items: [{ price: { id: 'pri_monthly' }, quantity: 1 }]
      }
    }
    expect((await call(signed(renewal))).status).toBe(200)
    await flush()
    expect(emails()).toHaveLength(1)
    expect(keyRecords()).toHaveLength(1)
    expect(keyRecords()[0]).toMatchObject({ updatesUntil: '2027-02-08', status: 'active' })

    expect((await buy({ txn: 'txn_ot_1', event: 'evt_ot_1', price: 'pri_onetime' })).status).toBe(200)
    expect(keyRecords()).toHaveLength(2)
  })

  it('revokes subscription license when subscription.canceled arrives', async () => {
    const initial = {
      event_id: 'evt_ann_1',
      event_type: 'transaction.completed',
      data: {
        id: 'txn_ann_1',
        customer_id: 'ctm_1',
        subscription_id: 'sub_456',
        items: [{ price: { id: 'pri_annual' }, quantity: 1 }]
      }
    }
    await call(signed(initial))
    await flush()
    const key = emailedKey()
    const { token } = (await (await call(post('/license/activate', { licenseKey: key, machineHash: MACHINE, deviceLabel: 'PC' }))).json()) as { token: string }
    expect((await call(post('/license/validate', { token }))).status).toBe(200)

    const canceled = {
      event_id: 'evt_sub_cancel',
      event_type: 'subscription.canceled',
      data: { id: 'sub_456', status: 'canceled' }
    }
    expect((await call(signed(canceled))).status).toBe(200)
    expect(keyRecords()[0].status).toBe('revoked')
    expect((await call(post('/license/validate', { token }))).status).toBe(403)
  })
})

async function sha(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
