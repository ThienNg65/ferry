import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const read = (rel) => readFileSync(join(root, rel), 'utf8')

describe('macOS release hardening', () => {
  it('gates dev and self-test hooks behind FERRY_ENABLE_DEV_HOOKS', () => {
    const appDelegate = read('macos/Sources/Ferry/AppDelegate.swift')
    const resources = read('macos/Sources/Ferry/Resources.swift')
    const keychain = read('macos/Sources/Ferry/Keychain.swift')

    expect(appDelegate).toContain('#if FERRY_ENABLE_DEV_HOOKS')
    expect(resources).toContain('#if FERRY_ENABLE_DEV_HOOKS')
    expect(keychain).toContain('#if FERRY_ENABLE_DEV_HOOKS')
  })

  it('enforces main-frame ferry://app origin on WKScriptMessage and attaches navigation delegate', () => {
    const bridge = read('macos/Sources/Ferry/Bridge.swift')
    const appDelegate = read('macos/Sources/Ferry/AppDelegate.swift')

    expect(bridge).toContain('message.frameInfo.isMainFrame')
    expect(bridge).toContain('message.frameInfo.securityOrigin.protocol == "ferry"')
    expect(bridge).toContain('message.frameInfo.securityOrigin.host == "app"')
    expect(appDelegate).toContain('webView.navigationDelegate = self')
    expect(appDelegate).toContain('webView.uiDelegate = self')
  })

  it('forbids --dev-hooks on signed release builds in pack-macos.mjs', () => {
    const packScript = read('scripts/pack-macos.mjs')
    expect(packScript).toContain('--dev-hooks is forbidden for signed release builds')
    expect(packScript).toContain('const enableDevHooks = devHooksRequested && adHoc && !profilePath && !noDevHooks')
    expect(packScript).toContain('-DFERRY_ENABLE_DEV_HOOKS')
    expect(packScript).toContain('--skip-build is forbidden because the cached Swift binaries have no verifiable development-hook provenance')
  })

  it('verifies development-hook policy independently for both packaged architectures', () => {
    const packScript = read('scripts/pack-macos.mjs')
    expect(packScript).toContain('function verifyDevHookPolicy(binary, expectedEnabled)')
    expect(packScript).toContain("run('lipo', ['-thin', arch, binary, '-output', slice]")
    expect(packScript).toContain("execFileSync('strings', ['-a', slice]")
    expect(packScript).toContain('verifyDevHookPolicy(shellBin, enableDevHooks)')
  })

  it('requires the temporary Keychain hook before either smoke harness launches the app', () => {
    const packageSmoke = read('scripts/smoke-macos-package.mjs')
    const externalSmoke = read('scripts/smoke-macos-external-url.mjs')
    expect(packageSmoke).toContain('hasIsolatedKeychainHook')
    expect(packageSmoke).toContain("executableStrings.includes('FERRY_KEYCHAIN_SERVICE')")
    expect(externalSmoke).toContain("'FERRY_KEYCHAIN_SERVICE'")
    expect(externalSmoke).toContain('macOS external URL smoke requires a dev-hook-enabled artifact')
  })

  it('fails closed when inspecting signed binaries and checks all non-ad-hoc signatures', () => {
    const smokeScript = read('scripts/smoke-macos-package.mjs')
    expect(smokeScript).toContain("const isAdHocSigned = /Signature=adhoc/.test(signatureDetails)")
    expect(smokeScript).toContain("if (!isAdHocSigned)")
    expect(smokeScript).toContain("execFileSync('strings', ['-a', exe]")
    for (const marker of ['FERRY_SELFTEST', 'FERRY_SELFTEST_JS', 'FERRY_SELFTEST_LIST', 'FERRY_SELFTEST_PICK', 'FERRY_OUT', 'FERRY_NODE', 'FERRY_KEYCHAIN_SERVICE']) {
      expect(smokeScript).toContain(marker)
    }
    expect(smokeScript).toContain('artifact has no explicitly enabled development hooks')
  })
})
