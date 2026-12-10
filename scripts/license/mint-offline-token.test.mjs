import { generateKeyPairSync, verify } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const script = join(dirname(fileURLToPath(import.meta.url)), 'mint-offline-token.mjs')
const pair = generateKeyPairSync('ed25519')
const privatePem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
const machine = 'a'.repeat(64)

function mint(args) {
  return spawnSync(process.execPath, [script, ...args], {
    env: { ...process.env, LICENSE_PRIVATE_KEY: privatePem },
    encoding: 'utf8'
  })
}

describe('mint-offline-token', () => {
  it('mints a verifiable token when --billing one-time is given', () => {
    const run = mint(['--machine', machine, '--tier', 'personal', '--billing', 'one-time'])
    expect(run.status).toBe(0)
    const [prefix, payloadB64, sig] = run.stdout.trim().split('.')
    expect(prefix).toBe('ferry1')
    expect(verify(null, Buffer.from(payloadB64, 'ascii'), pair.publicKey,Buffer.from(sig, 'base64url'))).toBe(true)
    expect(JSON.parse(Buffer.from(payloadB64, 'base64url').toString())).toMatchObject({ type: 'pro', tier: 'personal', machineHash: machine })
  })

  it('refuses a subscription billing type and explains why', () => {
    const run = mint(['--machine', machine, '--tier', 'commercial', '--billing', 'subscription'])
    expect(run.status).toBe(2)
    expect(run.stdout).toBe('')
    expect(run.stderr).toMatch(/subscription/i)
  })

  it('refuses to mint when --billing is omitted', () => {
    const run = mint(['--machine', machine, '--tier', 'personal'])
    expect(run.status).toBe(2)
    expect(run.stdout).toBe('')
    expect(run.stderr).toMatch(/--billing one-time/)
  })
})
