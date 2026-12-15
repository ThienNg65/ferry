#!/usr/bin/env node
// Builds the native macOS shell into a universal, sandboxed Ferry.app (Mac App Store layout).
//   node scripts/pack-macos.mjs [--sign <identity>] [--skip-build] [--out <dir>]
//
// Signing and packaging are driven by optional environment variables, so the same command works with
// no certificates (PRs, local runs) and with the store certificates (CI release builds):
//   FERRY_MAS_APP_IDENTITY        "Apple Distribution: ..." or "3rd Party Mac Developer Application: ..."
//                                 (--sign overrides it)
//   FERRY_MAS_INSTALLER_IDENTITY  "3rd Party Mac Developer Installer: ..."
//   FERRY_MAS_PROFILE             path to the Mac App Store .provisionprofile
//   FERRY_MAS_KEYCHAIN            keychain holding the identities (CI temporary keychain)
//   FERRY_BUILD_NUMBER            CFBundleVersion; must increase on every App Store upload
// No app identity -> ad-hoc signing, enough to run the sandbox locally. No installer identity ->
// Ferry-unsigned.pkg, fine for structure checks but not uploadable.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, chmodSync, createWriteStream } from 'node:fs'
import { tmpdir } from 'node:os'
import { pipeline } from 'node:stream/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const argValue = (flag, fallback) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : fallback)
const identity = argValue('--sign', process.env.FERRY_MAS_APP_IDENTITY || '-')
const installerIdentity = process.env.FERRY_MAS_INSTALLER_IDENTITY || ''
const profilePath = process.env.FERRY_MAS_PROFILE ? resolve(process.env.FERRY_MAS_PROFILE) : ''
const keychain = process.env.FERRY_MAS_KEYCHAIN || ''
const adHoc = identity === '-'
const outDir = resolve(root, argValue('--out', 'dist/macos'))
const skipBuild = args.includes('--skip-build')
const devHooksRequested = args.includes('--dev-hooks')
const noDevHooks = args.includes('--no-dev-hooks')
const enableDevHooks = devHooksRequested && adHoc && !profilePath && !noDevHooks

// Official standalone Node (statically bundled deps). Homebrew's dynamic build crashes in the sandbox.
const NODE_VERSION = '24.22.3'
const NODE_CACHE = join(root, '.cache', 'node', `v${NODE_VERSION}`)

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const version = String(pkg.version)
const buildNumber = process.env.FERRY_BUILD_NUMBER || version

const run = (cmd, cmdArgs, opts = {}) => execFileSync(cmd, cmdArgs, { stdio: 'inherit', cwd: root, ...opts })
const out = (cmd, cmdArgs) => execFileSync(cmd, cmdArgs, { cwd: root, encoding: 'utf8' }).trim()

async function download(url, dest) {
  const res = await fetch(url)
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}): ${url}`)
  await pipeline(res.body, createWriteStream(dest))
}

async function nodeBinary(arch) {
  const name = `node-v${NODE_VERSION}-darwin-${arch}`
  const bin = join(NODE_CACHE, name, 'bin', 'node')
  if (existsSync(bin)) return bin
  mkdirSync(NODE_CACHE, { recursive: true })
  const base = `https://nodejs.org/dist/v${NODE_VERSION}`
  const tarball = join(NODE_CACHE, `${name}.tar.gz`)
  const sums = join(NODE_CACHE, 'SHASUMS256.txt')
  await download(`${base}/SHASUMS256.txt`, sums)
  await download(`${base}/${name}.tar.gz`, tarball)
  const line = readFileSync(sums, 'utf8').split('\n').find((l) => l.endsWith(`  ${name}.tar.gz`))
  if (!line) throw new Error(`No checksum listed for ${name}.tar.gz`)
  const actual = createHash('sha256').update(readFileSync(tarball)).digest('hex')
  if (actual !== line.split(/\s+/)[0]) throw new Error(`Checksum mismatch for ${name}.tar.gz`)
  run('tar', ['-xzf', tarball, '-C', NODE_CACHE])
  return bin
}


function verifyDevHookPolicy(binary, expectedEnabled) {
  const markers = [
    'FERRY_SELFTEST',
    'FERRY_SELFTEST_JS',
    'FERRY_SELFTEST_LIST',
    'FERRY_SELFTEST_PICK',
    'FERRY_OUT',
    'FERRY_NODE',
    'FERRY_KEYCHAIN_SERVICE'
  ]
  const checkedMarkers = expectedEnabled
    ? ['FERRY_SELFTEST_JS', 'FERRY_SELFTEST_LIST', 'FERRY_SELFTEST_PICK', 'FERRY_KEYCHAIN_SERVICE']
    : markers
  const scratch = mkdtempSync(join(tmpdir(), 'ferry-hook-check-'))
  try {
    for (const arch of ['arm64', 'x86_64']) {
      const slice = join(scratch, `Ferry-${arch}`)
      run('lipo', ['-thin', arch, binary, '-output', slice], { stdio: 'ignore' })
      // A failed strings invocation must abort packaging rather than silently pass inspection.
      const content = execFileSync('strings', ['-a', slice], { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
      for (const marker of checkedMarkers) {
        const present = content.includes(marker)
        if (present !== expectedEnabled) {
          throw new Error(`${arch} binary has unexpected development-hook marker policy: ${marker}`)
        }
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

function buildIcns(dest) {
  const iconset = join(outDir, 'Ferry.iconset')
  rmSync(iconset, { recursive: true, force: true })
  mkdirSync(iconset, { recursive: true })
  const src = join(root, 'resources', '1024x1024.png')
  for (const size of [16, 32, 128, 256, 512]) {
    run('sips', ['-z', String(size), String(size), src, '--out', join(iconset, `icon_${size}x${size}.png`)], { stdio: 'ignore' })
    run('sips', ['-z', String(size * 2), String(size * 2), src, '--out', join(iconset, `icon_${size}x${size}@2x.png`)], { stdio: 'ignore' })
  }
  run('iconutil', ['-c', 'icns', iconset, '-o', dest])
  rmSync(iconset, { recursive: true, force: true })
}

if (process.platform !== 'darwin') throw new Error('pack-macos must run on macOS')
if (profilePath && !existsSync(profilePath)) throw new Error(`FERRY_MAS_PROFILE not found: ${profilePath}`)
if (profilePath && adHoc) throw new Error('A provisioning profile needs a real app identity; ad-hoc signatures cannot carry one')
if (devHooksRequested && (!adHoc || profilePath)) throw new Error('--dev-hooks is forbidden for signed release builds')
// A reused Swift build has no trustworthy record of the compiler flags used to produce it.
if (skipBuild) throw new Error('--skip-build is forbidden because the cached Swift binaries have no verifiable development-hook provenance')

if (!skipBuild) {
  run('swift', ['package', 'clean'], { cwd: join(root, 'macos') })
  run('npm', ['run', 'build'], { env: { ...process.env, FERRY_MAS_BUILD: '1' } })
  // One build per architecture (works with just the Command Line Tools), merged with lipo below.
  for (const triple of ['arm64-apple-macosx13.5', 'x86_64-apple-macosx13.5']) {
    const swiftFlags = enableDevHooks ? ['-Xswiftc', '-DFERRY_ENABLE_DEV_HOOKS'] : []
    run('swift', ['build', '-c', 'release', '--triple', triple, ...swiftFlags], { cwd: join(root, 'macos') })
  }
}

const shellBin = join(outDir, 'Ferry-universal')
mkdirSync(outDir, { recursive: true })
run('lipo', [
  '-create',
  join(root, 'macos', '.build', 'arm64-apple-macosx', 'release', 'Ferry'),
  join(root, 'macos', '.build', 'x86_64-apple-macosx', 'release', 'Ferry'),
  '-output',
  shellBin
])

// Verify the actual universal slices, including --skip-build artifacts, before signing.
verifyDevHookPolicy(shellBin, enableDevHooks)

const app = join(outDir, 'Ferry.app')
rmSync(app, { recursive: true, force: true })
const macos = join(app, 'Contents', 'MacOS')
const resources = join(app, 'Contents', 'Resources')
mkdirSync(macos, { recursive: true })
mkdirSync(resources, { recursive: true })

cpSync(shellBin, join(macos, 'Ferry'))
rmSync(shellBin)
cpSync(join(root, 'out', 'renderer'), join(resources, 'renderer'), { recursive: true })
cpSync(join(root, 'out', 'sidecar', 'index.cjs'), join(resources, 'sidecar.cjs'))

const arm = await nodeBinary('arm64')
const x64 = await nodeBinary('x64')
const nodeOut = join(resources, 'node')
run('lipo', ['-create', arm, x64, '-output', nodeOut])
chmodSync(nodeOut, 0o755)

buildIcns(join(resources, 'Ferry.icns'))

const plist = readFileSync(join(root, 'build', 'mas', 'Info.plist.template'), 'utf8')
  .replaceAll('{{VERSION}}', version)
  .replaceAll('{{BUILD}}', buildNumber)
writeFileSync(join(app, 'Contents', 'Info.plist'), plist)

const parentEntitlements = join(root, 'build', 'mas', 'parent.entitlements')
const childEntitlements = join(root, 'build', 'mas', 'child.entitlements')
const keychainArgs = keychain ? ['--keychain', keychain] : []
const work = mkdtempSync(join(tmpdir(), 'ferry-mas-'))

try {
  // Provisioning profile: embed it, and add the identity entitlements the store requires with one.
  let signingEntitlements = parentEntitlements
  if (profilePath) {
    copyFileSync(profilePath, join(app, 'Contents', 'embedded.provisionprofile'))
    const decoded = join(work, 'profile.plist')
    writeFileSync(decoded, out('security', ['cms', '-D', '-i', profilePath]))
    // plutil key paths use '.' as a separator, so dots inside entitlement names must be escaped.
    const escapeKey = (key) => key.replace(/\\/g, '\\\\').replace(/\./g, '\\.')
    const profileValue = (key) => out('plutil', ['-extract', `Entitlements.${escapeKey(key)}`, 'raw', '-o', '-', decoded])
    signingEntitlements = join(work, 'parent.entitlements')
    copyFileSync(parentEntitlements, signingEntitlements)
    for (const key of ['com.apple.application-identifier', 'com.apple.developer.team-identifier']) {
      run('plutil', ['-insert', escapeKey(key), '-string', profileValue(key), signingEntitlements])
    }
  }

  // Inside-out signing, never --deep: nested code with child entitlements first, then the app.
  const sign = (target, entitlements) =>
    run('codesign', ['--force', '--sign', identity, ...keychainArgs, ...(adHoc ? ['--timestamp=none'] : []), '--entitlements', entitlements, target])
  const nested = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name)
      const stat = lstatSync(full)
      if (stat.isSymbolicLink()) continue
      if (stat.isDirectory()) walk(full)
      else if (full === nodeOut || /\.(node|dylib)$/.test(name)) nested.push(full)
    }
  }
  walk(join(app, 'Contents'))
  for (const file of nested) sign(file, childEntitlements)
  sign(app, signingEntitlements)
  run('codesign', ['--verify', '--strict', '--verbose=2', app])

  // Installer package. Unsigned when there is no installer identity.
  const pkg = join(outDir, installerIdentity ? 'Ferry.pkg' : 'Ferry-unsigned.pkg')
  rmSync(pkg, { force: true })
  run('productbuild', ['--component', app, '/Applications', ...(installerIdentity ? ['--sign', installerIdentity, ...keychainArgs] : []), pkg])
  if (!out('pkgutil', ['--payload-files', pkg]).includes('Ferry.app/Contents/MacOS/Ferry')) {
    throw new Error('Ferry.app is missing from the .pkg payload')
  }
  if (installerIdentity) run('pkgutil', ['--check-signature', pkg])
  if (profilePath) {
    const ents = out('codesign', ['-d', '--entitlements', '-', '--xml', app])
    for (const key of ['com.apple.application-identifier', 'com.apple.developer.team-identifier']) {
      if (!ents.includes(key)) throw new Error(`Signed app is missing entitlement ${key}`)
    }
  }

  console.log(`\nBuilt ${app}`)
  console.log(`  version ${version} (${buildNumber}), signed with ${adHoc ? 'ad-hoc identity (not uploadable)' : identity}`)
  console.log(`  shell:  ${out('lipo', ['-archs', join(macos, 'Ferry')])}`)
  console.log(`  node:   ${out('lipo', ['-archs', nodeOut])}`)
  console.log(`  nested code signed with child entitlements: ${nested.length}`)
  console.log(`  provisioning profile: ${profilePath ? 'embedded' : 'none'}`)
  console.log(`  package: ${pkg} (${installerIdentity ? 'installer signed' : 'unsigned, not uploadable'})`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
