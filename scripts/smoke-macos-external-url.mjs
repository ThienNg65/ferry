#!/usr/bin/env node
// Exercises the external HTTPS bridge inside the packaged, sandboxed macOS app.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const app = resolve(root, 'dist/macos/Ferry.app')
const exe = join(app, 'Contents', 'MacOS', 'Ferry')
const nodeBin = join(app, 'Contents', 'Resources', 'node')
const keychainService = `js.ferry.external-url.smoke.${process.pid}`

if (!existsSync(exe)) {
  throw new Error(`Missing ${exe}; run npm run pack:macos first`)
}

// Fail before launch unless this artifact explicitly contains the isolated self-test hooks.
// Otherwise the app could access its normal production Keychain service during the smoke test.
const executableStrings = execFileSync('strings', ['-a', exe], { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
for (const marker of ['FERRY_SELFTEST_JS', 'FERRY_KEYCHAIN_SERVICE']) {
  if (!executableStrings.includes(marker)) {
    throw new Error(`macOS external URL smoke requires a dev-hook-enabled artifact; missing ${marker}`)
  }
}

const selfTestJs = `return (async () => {
  const result = { api: typeof window.api }
  try {
    await window.api.openExternal('https://example.com/')
    result.opened = true
  } catch (error) {
    result.openError = String(error)
  }
  try {
    await window.api.openExternal('http://example.com/')
    result.insecureRejected = false
  } catch {
    result.insecureRejected = true
  }
  return JSON.stringify(result)
})()`

let childProcess = null
let childExited = false
const result = await new Promise((resolveRun) => {
  const child = spawn(exe, [], {
    env: {
      ...process.env,
      FERRY_SELFTEST: '1',
      FERRY_SELFTEST_JS: selfTestJs,
      FERRY_KEYCHAIN_SERVICE: keychainService
    },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  childProcess = child
  let log = ''
  let settled = false
  const finish = (value) => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    child.stdout.off('data', onData)
    child.stderr.off('data', onData)
    if (!childExited) {
      try { child.kill('SIGTERM') } catch {}
    }
    resolveRun(value)
  }
  const timer = setTimeout(() => finish({ ok: false, log }), 60_000)
  const onData = (data) => {
    log += data
    const match = log.match(/SELFTEST success\((.*)\)\r?\n/s)
    if (match) finish({ ok: true, log, payload: match[1] })
  }
  child.stderr.on('data', onData)
  child.stdout.on('data', onData)
  child.on('error', (error) => finish({ ok: false, log: `${log}\n${error}` }))
  child.on('exit', () => {
    childExited = true
    finish({ ok: false, log })
  })
})
if (childProcess && !childExited) {
  await new Promise((resolveExit) => {
    const killTimer = setTimeout(() => {
      if (!childExited) {
        try { childProcess.kill('SIGKILL') } catch {}
      }
      resolveExit()
    }, 5_000)
    childProcess.once('exit', () => {
      clearTimeout(killTimer)
      resolveExit()
    })
  })
}
childProcess?.stdout?.destroy()
childProcess?.stderr?.destroy()
childProcess?.unref()

try {
  execFileSync('security', ['delete-generic-password', '-s', keychainService], { stdio: 'ignore', timeout: 30_000 })
} catch {}
try {
  execFileSync('pkill', ['-f', nodeBin], { stdio: 'ignore', timeout: 30_000 })
} catch {}

if (!result.ok) {
  console.error(result.log.slice(-4000))
  throw new Error('Packaged macOS app did not complete its external URL self-test')
}

let payload
try {
  const decoded = JSON.parse(result.payload)
  payload = typeof decoded === 'string' ? JSON.parse(decoded) : decoded
} catch (error) {
  throw new Error(`Invalid external URL self-test payload: ${error}\n${result.payload}`)
}

if (payload.api !== 'object') {
  throw new Error('Packaged renderer did not expose window.api')
}
if (payload.opened !== true) {
  throw new Error(`Native HTTPS URL opening failed: ${payload.openError ?? 'no success result'}`)
}
if (payload.insecureRejected !== true) {
  throw new Error('Native bridge accepted a non-HTTPS URL')
}

console.log('PASS  packaged macOS WKWebView opened an HTTPS URL through Launch Services')
process.exit(0)
