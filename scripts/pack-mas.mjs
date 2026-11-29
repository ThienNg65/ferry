#!/usr/bin/env node
// Mac App Store packaging: builds Ferry.app (via pack-macos.mjs), embeds the provisioning profile,
// signs inside-out with the store identities, and wraps the app in an installer .pkg.
//   node scripts/pack-mas.mjs [--skip-build] [--out <dir>]
//
// Everything is optional so the same command works with no certificates (PRs, local runs):
//   FERRY_MAS_APP_IDENTITY        "Apple Distribution: ..." or "3rd Party Mac Developer Application: ..."
//   FERRY_MAS_INSTALLER_IDENTITY  "3rd Party Mac Developer Installer: ..."
//   FERRY_MAS_PROFILE             path to the Mac App Store .provisionprofile
//   FERRY_MAS_KEYCHAIN            keychain holding the identities (CI temporary keychain)
//   FERRY_BUILD_NUMBER            CFBundleVersion; must increase on every App Store upload
// Missing app identity -> ad-hoc signing. Missing installer identity -> unsigned .pkg (not uploadable).
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, lstatSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const argValue = (flag, fallback) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : fallback)
const outDir = resolve(root, argValue('--out', 'dist/macos'))
const skipBuild = args.includes('--skip-build')

const appIdentity = process.env.FERRY_MAS_APP_IDENTITY || '-'
const installerIdentity = process.env.FERRY_MAS_INSTALLER_IDENTITY || ''
const profilePath = process.env.FERRY_MAS_PROFILE ? resolve(process.env.FERRY_MAS_PROFILE) : ''
const keychain = process.env.FERRY_MAS_KEYCHAIN || ''
const adHoc = appIdentity === '-'

if (process.platform !== 'darwin') throw new Error('pack-mas must run on macOS')
if (profilePath && !existsSync(profilePath)) throw new Error(`FERRY_MAS_PROFILE not found: ${profilePath}`)
if (profilePath && adHoc) throw new Error('A provisioning profile needs a real FERRY_MAS_APP_IDENTITY; ad-hoc signatures cannot carry one')

const run = (cmd, cmdArgs, opts = {}) => execFileSync(cmd, cmdArgs, { stdio: 'inherit', cwd: root, ...opts })
const out = (cmd, cmdArgs) => execFileSync(cmd, cmdArgs, { cwd: root, encoding: 'utf8' }).trim()
const keychainArgs = keychain ? ['--keychain', keychain] : []

// 1. Build the universal app. pack-macos signs ad-hoc; it is re-signed below.
run('node', [join(root, 'scripts', 'pack-macos.mjs'), '--out', outDir, ...(skipBuild ? ['--skip-build'] : [])])

const app = join(outDir, 'Ferry.app')
const nodeBin = join(app, 'Contents', 'Resources', 'node')
const parentEntitlements = join(root, 'build', 'mas', 'parent.entitlements')
const childEntitlements = join(root, 'build', 'mas', 'child.entitlements')
const work = mkdtempSync(join(tmpdir(), 'ferry-mas-'))

try {
  // 2. Provisioning profile: embed it, and add the identity entitlements the store requires with one.
  let signingEntitlements = parentEntitlements
  if (profilePath) {
    copyFileSync(profilePath, join(app, 'Contents', 'embedded.provisionprofile'))
    const decoded = join(work, 'profile.plist')
    writeFileSync(decoded, out('security', ['cms', '-D', '-i', profilePath]))
    // plutil key paths use '.' as a separator, so dots inside entitlement names must be escaped.
    const escapeKey = (key) => key.replace(/\./g, '\\.')
    const profileValue = (key) => out('plutil', ['-extract', `Entitlements.${escapeKey(key)}`, 'raw', '-o', '-', decoded])
    signingEntitlements = join(work, 'parent.entitlements')
    copyFileSync(parentEntitlements, signingEntitlements)
    for (const [key, source] of [
      ['com.apple.application-identifier', 'com.apple.application-identifier'],
      ['com.apple.developer.team-identifier', 'com.apple.developer.team-identifier']
    ]) {
      run('plutil', ['-insert', escapeKey(key), '-string', profileValue(source), signingEntitlements])
    }
  }

  // 3. Sign inside-out, never --deep: nested code with child entitlements first, then the app.
  const codesign = (target, entitlements) =>
    run('codesign', ['--force', '--sign', appIdentity, ...keychainArgs, ...(adHoc ? ['--timestamp=none'] : []), '--entitlements', entitlements, target])
  const nested = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name)
      const stat = lstatSync(full)
      if (stat.isSymbolicLink()) continue
      if (stat.isDirectory()) walk(full)
      else if (full === nodeBin || /\.(node|dylib)$/.test(name)) nested.push(full)
    }
  }
  walk(join(app, 'Contents'))
  for (const file of nested) codesign(file, childEntitlements)
  codesign(app, signingEntitlements)
  run('codesign', ['--verify', '--strict', '--verbose=2', app])

  // 4. Installer package. Unsigned when no installer identity: fine for structure checks, not for upload.
  const pkg = join(outDir, installerIdentity ? 'Ferry.pkg' : 'Ferry-unsigned.pkg')
  rmSync(pkg, { force: true })
  run('productbuild', ['--component', app, '/Applications', ...(installerIdentity ? ['--sign', installerIdentity, ...keychainArgs] : []), pkg])

  // 5. Check what was produced.
  const files = out('pkgutil', ['--payload-files', pkg])
  if (!files.includes('Ferry.app/Contents/MacOS/Ferry')) throw new Error('Ferry.app is missing from the .pkg payload')
  if (installerIdentity) run('pkgutil', ['--check-signature', pkg])
  if (profilePath) {
    const ents = out('codesign', ['-d', '--entitlements', '-', '--xml', app])
    for (const key of ['com.apple.application-identifier', 'com.apple.developer.team-identifier']) {
      if (!ents.includes(key)) throw new Error(`Signed app is missing entitlement ${key}`)
    }
  }

  const mode = adHoc ? 'ad-hoc (not uploadable)' : appIdentity
  console.log(`\nMAS package: ${pkg}`)
  console.log(`  app signature:    ${mode}`)
  console.log(`  provisioning:     ${profilePath ? 'embedded' : 'none'}`)
  console.log(`  installer signed: ${installerIdentity ? 'yes' : 'no (not uploadable)'}`)
  console.log(`  nested code:      ${nested.length} file(s) signed with child entitlements`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
