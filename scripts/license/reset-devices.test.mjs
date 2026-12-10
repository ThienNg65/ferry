import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const script = join(dirname(fileURLToPath(import.meta.url)), 'reset-devices.mjs')

let server
let port
let requests

beforeEach(async () => {
  requests = []
  server = createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => (raw += chunk))
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, authorization: req.headers.authorization, body: raw })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"ok":true}')
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = server.address().port
})

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve))
})

function run(args, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, ...args], {
      env: { ...process.env, ADMIN_API_SECRET: 'test-admin-secret', FERRY_LICENSE_API_URL: '', ...env }
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => (stdout += chunk))
    child.stderr.on('data', (chunk) => (stderr += chunk))
    child.on('close', (status) => resolve({ status, stdout, stderr }))
  })
}

describe('reset-devices --api', () => {
  it('refuses to run without --api even when FERRY_LICENSE_API_URL is set', async () => {
    const result = await run(['--txn', 'txn_1', '--reset'], { FERRY_LICENSE_API_URL: `http://127.0.0.1:${port}` })
    expect(result.status).toBe(2)
    expect(result.stderr).toMatch(/--api/)
    expect(requests).toHaveLength(0)
  })

  it('refuses plain http to a remote host so the admin secret is never sent in clear', async () => {
    const result = await run(['--api', 'http://example.com/api', '--txn', 'txn_1', '--reset'])
    expect(result.status).toBe(2)
    expect(result.stderr).toMatch(/https/)
    expect(requests).toHaveLength(0)
  })

  it.each(['http://localhost.evil.test/api', 'http://127.0.0.1.evil.test/api', 'http://localhost@evil.test/api'])(
    'does not mistake %s for a loopback host',
    async (api) => {
      const result = await run(['--api', api, '--txn', 'txn_1', '--reset'])
      expect(result.status).toBe(2)
      expect(result.stderr).toMatch(/https/)
    }
  )

  it.each(['not a url', 'ftp://example.com/api', 'file:///etc/passwd'])('refuses the unusable --api value %s', async (api) => {
    const result = await run(['--api', api, '--txn', 'txn_1', '--reset'])
    expect(result.status).toBe(2)
    expect(result.stderr).toMatch(/--api/)
  })

  it('lets an https URL through validation', async () => {
    const result = await run(['--api', 'https://127.0.0.1:9/api', '--txn', 'txn_1', '--reset'])
    expect(result.status).not.toBe(2)
    expect(result.stderr).not.toMatch(/must use https/)
  })
})

describe('reset-devices --max-devices', () => {
  it.each(['abc', '0', '3001', '-1', '2.5', '1e3', ' 5', ''])('refuses %j before any request is made', async (value) => {
    const result = await run(['--api', `http://127.0.0.1:${port}`, '--license', 'lic_1', `--max-devices=${value}`])
    expect(result.status).toBe(2)
    expect(result.stderr).toMatch(/--max-devices/)
    expect(requests).toHaveLength(0)
  })

  it.each(['1', '3', '3000'])('accepts %s', async (value) => {
    const result = await run(['--api', `http://127.0.0.1:${port}`, '--license', 'lic_1', `--max-devices=${value}`])
    expect(result.status).toBe(0)
    expect(JSON.parse(requests[0].body)).toEqual({ licenseId: 'lic_1', maxDevices: Number(value) })
  })
})

describe('reset-devices request', () => {
  it('posts the reset to the given API with the admin secret', async () => {
    const result = await run(['--api', `http://127.0.0.1:${port}/api/`, '--txn', 'txn_1', '--reset'])
    expect(result.status).toBe(0)
    expect(result.stdout).toMatch(/^200 /)
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ method: 'POST', url: '/api/admin/reset-devices', authorization: 'Bearer test-admin-secret' })
    expect(JSON.parse(requests[0].body)).toEqual({ txnId: 'txn_1', resetActivations: true })
  })

  it('still requires the admin secret and an action', async () => {
    const noSecret = await run(['--api', `http://127.0.0.1:${port}`, '--txn', 'txn_1', '--reset'], { ADMIN_API_SECRET: '' })
    expect(noSecret.status).toBe(2)
    const noAction = await run(['--api', `http://127.0.0.1:${port}`, '--txn', 'txn_1'])
    expect(noAction.status).toBe(2)
    expect(requests).toHaveLength(0)
  })
})
