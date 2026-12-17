#!/usr/bin/env node
// Verifies the packaged macOS app: universal slices, signature, sandbox entitlements, and a real
// launch that renders the UI and answers sidecar RPC. Run after `node scripts/pack-macos.mjs`.
//   node scripts/smoke-macos-package.mjs [--app <path>] [--arch arm64|x86_64] [--skip-launch]
// --skip-launch (also implied when Contents/embedded.provisionprofile exists) runs only the static
// checks: a Mac App Store-signed build cannot be launched directly outside the App Store/TestFlight.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { shouldSkipLaunch } from './lib/macos-smoke-options.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const argValue = (flag, fallback) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : fallback)
const app = resolve(root, argValue('--app', 'dist/macos/Ferry.app'))
const arch = argValue('--arch', '')
const exe = join(app, 'Contents', 'MacOS', 'Ferry')
const nodeBin = join(app, 'Contents', 'Resources', 'node')
const skipLaunch = shouldSkipLaunch(args, app)
const keychainService = `js.ferry.app.smoke.${process.pid}`

const failures = []
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` (${detail})` : ''}`)
  if (!ok) {
    failures.push(label)
    if (process.env.GITHUB_ACTIONS === 'true') {
      console.log(`::error::${label}${detail ? `: ${detail.replace(/\r?\n/g, ' ')}` : ''}`)
    }
  }
}
const sh = (cmd, cmdArgs) => {
  const result = spawnSync(cmd, cmdArgs, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 })
  return `${result.stdout ?? ''}${result.stderr ?? ''}`
}

if (!existsSync(exe)) throw new Error(`Missing ${exe}; run scripts/pack-macos.mjs first`)

for (const [label, file] of [['shell', exe], ['node', nodeBin]]) {
  const archs = sh('lipo', ['-archs', file]).trim().split(/\s+/).sort().join(' ')
  check(`${label} is universal`, archs === 'arm64 x86_64', archs)
}
const plistMin = sh('plutil', ['-extract', 'LSMinimumSystemVersion', 'raw', join(app, 'Contents', 'Info.plist')]).trim()
const notNewer = (a, b) => { const [x, y] = [a, b].map((v) => v.split('.').map(Number)); for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0); return true }
for (const [label, file] of [['shell', exe], ['node', nodeBin]]) {
  for (const sliceArch of ['arm64', 'x86_64']) {
    const minos = sh('vtool', ['-arch', sliceArch, '-show-build', file]).match(/minos\s+([\d.]+)/)?.[1] ?? ''
    check(`${label} ${sliceArch} minos ${minos || '?'} <= LSMinimumSystemVersion ${plistMin}`, !!minos && notNewer(minos, plistMin))
  }
}
for (const rel of ['renderer/index.html', 'sidecar.cjs', 'Ferry.icns']) {
  check(`bundles ${rel}`, existsSync(join(app, 'Contents', 'Resources', rel)))
}
check('Info.plist has encryption declaration', sh('plutil', ['-extract', 'ITSAppUsesNonExemptEncryption', 'raw', join(app, 'Contents', 'Info.plist')]).trim() === 'false')

const verify = sh('codesign', ['--verify', '--strict', '--verbose=2', app])
check('app signature verifies (strict)', !/invalid|not valid|modified|a sealed resource is missing/i.test(verify), verify.trim().split('\n').pop())

const parentEnt = sh('codesign', ['-d', '--entitlements', '-', '--xml', app])
for (const key of ['app-sandbox', 'network.client', 'files.user-selected.read-write', 'files.bookmarks.app-scope']) {
  check(`app entitlement ${key}`, parentEnt.includes(`com.apple.security.${key}`))
}
const signatureDetails = sh('codesign', ['-dv', '--verbose=4', app])
const isAdHocSigned = /Signature=adhoc/.test(signatureDetails)
if (!isAdHocSigned) {
  // Do not use sh(): a failed inspection must fail closed, never look like an empty scan.
  const binStrings = execFileSync('strings', ['-a', exe], { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
  for (const marker of ['FERRY_SELFTEST', 'FERRY_SELFTEST_JS', 'FERRY_SELFTEST_LIST', 'FERRY_SELFTEST_PICK', 'FERRY_OUT', 'FERRY_NODE', 'FERRY_KEYCHAIN_SERVICE']) {
    check(`release binary omits ${marker}`, !binStrings.includes(marker))
  }
}
check('app has no network.server', !parentEnt.includes('network.server'))
const childEnt = sh('codesign', ['-d', '--entitlements', '-', '--xml', nodeBin])
check('node inherits the sandbox', childEnt.includes('app-sandbox') && childEnt.includes('inherit'))
check('node has no extra entitlements', !childEnt.includes('network.client') && !childEnt.includes('files.'))

const executableStrings = execFileSync('strings', ['-a', exe], { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
const hasSelfTestHooks = executableStrings.includes('FERRY_SELFTEST_JS')
const hasIsolatedKeychainHook = executableStrings.includes('FERRY_KEYCHAIN_SERVICE')

if (skipLaunch) {
  console.log('SKIP  launch self-test (Mac App Store-signed build cannot be launched locally)')
} else if (!hasSelfTestHooks || !hasIsolatedKeychainHook) {
  console.log('SKIP  launch self-test (artifact has no explicitly enabled development hooks)')
} else {
  // Launch for real: the shell reports what the page rendered and whether sidecar RPC answers.
  const cmd = arch ? '/usr/bin/arch' : exe
  const cmdArgs = arch ? [`-${arch}`, exe] : []
  let childProcess = null
  let childExited = false
  const result = await new Promise((resolveRun) => {
    const child = spawn(cmd, cmdArgs, {
      env: {
        ...process.env,
        FERRY_SELFTEST: '1',
        FERRY_KEYCHAIN_SERVICE: keychainService,
        FERRY_SELFTEST_OPEN_PATH: '1'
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
    const onData = (d) => {
      log += d
      const m = log.match(/SELFTEST success\((.*)\)\n/s)
      if (m) finish({ ok: true, log, payload: m[1] })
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
  sh('security', ['delete-generic-password', '-s', keychainService])
  sh('pkill', ['-f', join(app, 'Contents/Resources/node')])

  const fixturePath = result.log.match(/^SELFTEST openPathTarget=(.+)$/m)?.[1]?.trim()
  if (fixturePath) {
    await new Promise((resolveCleanup) => setTimeout(resolveCleanup, 1000))
    try {
      rmSync(fixturePath, { force: true })
      check('removes packaged opener smoke fixture', !existsSync(fixturePath))
    } catch (error) {
      check('removes packaged opener smoke fixture', false, String(error))
    }
  } else if (result.ok) {
    check('reports packaged opener smoke fixture path', false)
  }

  check(`launches${arch ? ` as ${arch}` : ''} and runs the self-test`, result.ok, result.ok ? '' : result.log.slice(-200))
  if (result.ok) {
    let payload = null
    try {
      const decoded = JSON.parse(result.payload)
      payload = typeof decoded === 'string' ? JSON.parse(decoded) : decoded
    } catch (error) {
      check('self-test payload is valid JSON', false, String(error))
    }
    const hasApi = payload?.api === 'object'
    const hasUi = /Sites|New Tab/.test(payload?.text ?? '')
    const hasRpc = typeof payload?.list === 'string' && payload.list.includes('"ok":true')
    const hasStore = typeof payload?.update === 'string' && payload.update.includes('the Mac App Store')
    const hasOpenPath = payload?.openPath?.ok === true
    check('renderer exposes window.api', hasApi, hasApi ? '' : result.payload.slice(0, 400))
    check('UI rendered', hasUi, hasUi ? '' : result.payload.slice(0, 400))
    check('sidecar RPC answered (fs:local:list)', hasRpc, hasRpc ? '' : String(payload?.list ?? payload?.listError ?? result.payload.slice(0, 400)))
    check('updates reported as store-managed', hasStore, hasStore ? '' : String(payload?.update ?? payload?.updateError ?? result.payload.slice(0, 400)))
    check('packaged sidecar opened a local file in the default app', hasOpenPath, hasOpenPath ? '' : JSON.stringify(payload?.openPath ?? payload?.openPathError))
  }
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed`)
  process.exit(1)
}
console.log('\nmacOS package smoke test passed')
process.exit(0)
