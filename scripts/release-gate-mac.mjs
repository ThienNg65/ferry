#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const argValue = (flag, fallback) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : fallback)
const arch = argValue('--arch', process.arch === 'arm64' ? 'arm64' : 'x86_64')
const appPath = resolve(root, argValue('--app', `dist/macos-direct-${arch}/Ferry.app`))
const dmgArg = argValue('--dmg', '')
const dmgPath = dmgArg ? resolve(root, dmgArg) : ''
const receiptPath = resolve(root, argValue('--receipt', join(dirname(appPath), `release-gate-${arch}.json`)))
const requireNotarized = args.includes('--require-notarized')
const requireLicenseKey = args.includes('--require-license-key') || requireNotarized

const exe = join(appPath, 'Contents', 'MacOS', 'Ferry')
const nodeBin = join(appPath, 'Contents', 'Resources', 'node')
const sidecarEntry = join(appPath, 'Contents', 'Resources', 'sidecar.cjs')

const failures = []
const checksPassed = []

function check(label, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` (${detail})` : ''}`)
  if (ok) checksPassed.push(label)
  else {
    failures.push(detail ? `${label}: ${detail}` : label)
    if (process.env.GITHUB_ACTIONS === 'true') {
      console.log(`::error::${label}${detail ? `: ${detail.replace(/\r?\n/g, ' ')}` : ''}`)
    }
  }
}

function sh(cmd, cmdArgs) {
  const res = spawnSync(cmd, cmdArgs, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  return {
    ok: !res.error && res.status === 0,
    output: `${res.stdout ?? ''}${res.stderr ?? ''}${res.error ? String(res.error) : ''}`
  }
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

function bundleSha256(dir) {
  const hash = createHash('sha256')
  const walk = (current) => {
    for (const name of readdirSync(current).sort()) {
      const full = join(current, name)
      const stat = lstatSync(full)
      hash.update(full.slice(dir.length))
      if (stat.isSymbolicLink()) continue
      if (stat.isDirectory()) walk(full)
      else hash.update(readFileSync(full))
    }
  }
  walk(dir)
  return hash.digest('hex')
}

function findWin32Koffi(dir) {
  const found = []
  const walk = (current) => {
    for (const name of readdirSync(current)) {
      const full = join(current, name)
      const lower = name.toLowerCase()
      if (lower.includes('koffi') && (lower.includes('win32') || lower.endsWith('.dll') || lower.endsWith('.node'))) {
        found.push(full)
      }
      const stat = lstatSync(full)
      if (!stat.isSymbolicLink() && stat.isDirectory()) walk(full)
    }
  }
  walk(dir)
  return found
}

const requireDevHookFree = !args.includes('--allow-dev-hooks')

function normalizePemBody(pem) {
  return String(pem || '')
    .replace(/\\r|\\n|\r|\n|\s+/g, '')
    .replace(/-----BEGIN[^-]+-----/g, '')
    .replace(/-----END[^-]+-----/g, '')
}

function findDevHookMarkers(binaryPath) {
  const buf = readFileSync(binaryPath)
  return ['FERRY_SELFTEST', 'FERRY_SELFTEST_JS'].filter((marker) => buf.includes(Buffer.from(marker, 'utf8')))
}

function hasEmbeddedLicensePublicKey(sidecarPath, expectedPem = process.env.FERRY_LICENSE_PUBLIC_KEY || '') {
  const content = readFileSync(sidecarPath, 'utf8')
  if (!content.includes('BEGIN PUBLIC KEY')) {
    return false
  }
  const expectedBody = normalizePemBody(expectedPem)
  if (!expectedBody) {
    return true
  }
  const blocks = content.match(/-----BEGIN PUBLIC KEY-----[^"'`]{1,2048}-----END PUBLIC KEY-----/g) ?? []
  return blocks.some((block) => normalizePemBody(block) === expectedBody)
}

function notNewer(a, b) {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number))
  for (let i = 0; i < 3; i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0)
  }
  return true
}

async function runSidecarHandshake(isolatedHome) {
  const key = Buffer.alloc(32, 7).toString('base64')
  const dataDir = join(isolatedHome, 'data')
  mkdirSync(dataDir, { recursive: true })
  return new Promise((resolveRun) => {
    const child = spawn(nodeBin, [sidecarEntry], {
      env: { ...process.env, HOME: isolatedHome },
      stdio: ['pipe', 'pipe', 'pipe']
    })
    child.stdin.on('error', () => {})
    let buf = ''
    let stderrTail = ''
    let settled = false
    let exited = false
    const exitWaiters = []
    const markExited = () => {
      if (exited) return
      exited = true
      while (exitWaiters.length > 0) exitWaiters.shift()()
    }
    const waitForExit = () =>
      exited
        ? Promise.resolve()
        : new Promise((resolveExit) => {
            const killTimer = setTimeout(() => {
              try {
                child.kill('SIGKILL')
              } catch {}
              resolveExit()
            }, 2000)
            killTimer.unref()
            exitWaiters.push(() => {
              clearTimeout(killTimer)
              resolveExit()
            })
          })
    const done = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (!exited && !child.stdin.destroyed) {
        try {
          child.stdin.write(`${JSON.stringify({ type: 'shutdown' })}\n`)
          child.stdin.end()
        } catch {}
      }
      void waitForExit().then(() => resolveRun(result))
    }
    const timer = setTimeout(() => done({ ok: false, error: 'sidecar timeout' }), 20_000)
    child.stderr.on('data', (chunk) => {
      stderrTail = `${stderrTail}${chunk.toString('utf8')}`.slice(-1000)
    })
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8')
      let nl
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (!line) continue
        try {
          const msg = JSON.parse(line)
          if (msg.id === 'gate-license') {
            done({ ok: true, license: msg.result })
          }
        } catch {}
      }
    })
    child.on('error', (err) => {
      markExited()
      done({ ok: false, error: String(err) })
    })
    child.on('exit', (code) => {
      markExited()
      const detail = stderrTail.trim()
      done({ ok: false, error: detail ? `exited early (${code}): ${detail}` : `exited early (${code})` })
    })
    child.stdin.write(`${JSON.stringify({ type: 'init', key, dataDir })}\n`)
    child.stdin.write(`${JSON.stringify({ id: 'gate-license', channel: 'license:getStatus', args: [] })}\n`)
  })
}

if (process.platform !== 'darwin') throw new Error('release-gate-mac must run on macOS')
if (!existsSync(exe)) throw new Error(`Missing ${exe}; run scripts/pack-macos.mjs --direct --arch ${arch} first`)

for (const [label, file] of [
  ['shell', exe],
  ['node', nodeBin]
]) {
  const archs = sh('lipo', ['-archs', file]).output.trim()
  check(`${label} matches target arch ${arch}`, archs === arch, archs)
}

const infoPlistPath = join(appPath, 'Contents', 'Info.plist')
const pkgVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
const bundleId = sh('plutil', ['-extract', 'CFBundleIdentifier', 'raw', infoPlistPath]).output.trim()
check('Info.plist CFBundleIdentifier is js.ferry.app', bundleId === 'js.ferry.app', bundleId || 'missing')
const bundleVersion = sh('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', infoPlistPath]).output.trim()
check(`Info.plist CFBundleShortVersionString matches ${pkgVersion}`, bundleVersion === pkgVersion, bundleVersion || 'missing')
const plistMin = sh('plutil', ['-extract', 'LSMinimumSystemVersion', 'raw', infoPlistPath]).output.trim()
for (const [label, file] of [
  ['shell', exe],
  ['node', nodeBin]
]) {
  const minos = sh('vtool', ['-arch', arch, '-show-build', file]).output.match(/minos\s+([\d.]+)/)?.[1] ?? ''
  check(`${label} minos <= ${plistMin}`, Boolean(minos) && notNewer(minos, plistMin), minos || 'missing')
}

for (const rel of ['renderer/index.html', 'sidecar.cjs', 'Ferry.icns']) {
  check(`bundles ${rel}`, existsSync(join(appPath, 'Contents', 'Resources', rel)))
}

const koffiLeaks = findWin32Koffi(appPath)
check('no Win32 koffi artifacts bundled', koffiLeaks.length === 0, koffiLeaks.join(', '))

const devHooks = findDevHookMarkers(exe)
if (requireDevHookFree) {
  check('no Swift dev-hook markers in release binary', devHooks.length === 0, devHooks.join(', '))
}

const sidecarText = readFileSync(sidecarEntry, 'utf8')
const hasLicenseKey = hasEmbeddedLicensePublicKey(sidecarEntry)
if (requireLicenseKey) {
  check('bundles Ed25519 license verification public key', hasLicenseKey, hasLicenseKey ? '' : `blocks=${(sidecarText.match(/BEGIN PUBLIC KEY/g) || []).length}`)
}
const expectedUpdateKey = process.env.FERRY_UPDATE_PUBLIC_KEY || ''
const hasUpdateKey = hasEmbeddedLicensePublicKey(sidecarEntry, expectedUpdateKey)
if (requireNotarized || expectedUpdateKey) {
  check('bundles Ed25519 update verification public key', hasUpdateKey, hasUpdateKey ? '' : `blocks=${(sidecarText.match(/BEGIN PUBLIC KEY/g) || []).length}`)
}

const verify = sh('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath])
check('codesign deep strict verification', verify.ok, verify.output.trim().split('\n').pop() ?? '')

const appEnt = sh('codesign', ['-d', '--entitlements', '-', '--xml', appPath]).output
check('direct app has no app-sandbox entitlement', !appEnt.includes('com.apple.security.app-sandbox'))
check('direct app has no get-task-allow entitlement', !appEnt.includes('com.apple.security.get-task-allow'))
check('direct app has no allow-jit entitlement', !appEnt.includes('com.apple.security.cs.allow-jit'))
check('direct app has no disable-library-validation entitlement', !appEnt.includes('com.apple.security.cs.disable-library-validation'))

const nodeEnt = sh('codesign', ['-d', '--entitlements', '-', '--xml', nodeBin]).output
check('node has allow-jit entitlement', nodeEnt.includes('com.apple.security.cs.allow-jit'))
check('node has no app-sandbox entitlement', !nodeEnt.includes('com.apple.security.app-sandbox'))
check('node has no get-task-allow entitlement', !nodeEnt.includes('com.apple.security.get-task-allow'))

const sigInfo = sh('codesign', ['-dv', appPath]).output
const isAdHoc = /Signature=adhoc/i.test(sigInfo)
let notarizedVerified = false
if (!isAdHoc || requireNotarized) {
  check('release artifact is signed with Developer ID (not ad-hoc)', !isAdHoc)
  const spctl = sh('spctl', ['-a', '-vv', '-t', 'exec', appPath])
  check('Gatekeeper spctl assessment', spctl.ok, spctl.output.trim().split('\n').pop() ?? '')
  if (dmgPath && existsSync(dmgPath)) {
    const stapler = sh('xcrun', ['stapler', 'validate', dmgPath])
    check('DMG notarization stapler validate', stapler.ok, stapler.output.trim().split('\n').pop() ?? '')
    notarizedVerified = !isAdHoc && spctl.ok && stapler.ok
  } else if (requireNotarized) {
    check('DMG artifact exists for notarization check', false, dmgPath || 'missing --dmg')
  }
}

const isolatedHome = mkdtempSync(join(tmpdir(), 'ferry-mac-gate-'))
try {
  const sidecar = await runSidecarHandshake(isolatedHome)
  const licenseData = sidecar.license?.data
  check('sidecar stdio handshake succeeds', sidecar.ok, sidecar.error ?? '')
  check(
    'Direct build preserves Free + Paddle Pro licensing',
    sidecar.ok && sidecar.license?.ok === true && licenseData?.tier === 'free' && licenseData?.isPro === false && !licenseData?.storeBuild,
    JSON.stringify(licenseData ?? sidecar.license ?? null)
  )
} finally {
  try {
    rmSync(isolatedHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  } catch {}
}

if (failures.length > 0) {
  console.error(`\nRelease gate failed (${failures.length} check(s))`)
  process.exit(1)
}

const gitHead = sh('git', ['rev-parse', 'HEAD']).output.trim()
const receipt = {
  arch,
  git_head: gitHead,
  app_sha256: bundleSha256(appPath),
  dmg_sha256: dmgPath && existsSync(dmgPath) ? sha256File(dmgPath) : null,
  signed: !isAdHoc,
  notarized: notarizedVerified,
  license_key_embedded: hasLicenseKey,
  update_key_embedded: hasUpdateKey,
  checks_passed: checksPassed,
  timestamp: new Date().toISOString()
}

mkdirSync(dirname(receiptPath), { recursive: true })
const tmpReceipt = join(dirname(receiptPath), `.${process.pid}.receipt.tmp`)
writeFileSync(tmpReceipt, `${JSON.stringify(receipt, null, 2)}\n`)
renameSync(tmpReceipt, receiptPath)
console.log(`\nPASS release gate receipt written to ${receiptPath}`)
