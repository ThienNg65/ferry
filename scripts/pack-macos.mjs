#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  cpSync,
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const argValue = (flag, fallback) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : fallback)
const isDirect = args.includes('--direct')
const targetArch = argValue('--arch', process.arch === 'arm64' ? 'arm64' : 'x86_64')
const identity = argValue(
  '--sign',
  isDirect ? process.env.FERRY_DIRECT_APP_IDENTITY || '-' : process.env.FERRY_MAS_APP_IDENTITY || '-'
)
const installerIdentity = process.env.FERRY_MAS_INSTALLER_IDENTITY || ''
const profilePath = process.env.FERRY_MAS_PROFILE ? resolve(process.env.FERRY_MAS_PROFILE) : ''
const keychain = (isDirect ? process.env.FERRY_DIRECT_KEYCHAIN : process.env.FERRY_MAS_KEYCHAIN) || ''
const adHoc = identity === '-'
const defaultOut = isDirect ? `dist/macos-direct-${targetArch}` : 'dist/macos'
const outDir = resolve(root, argValue('--out', defaultOut))
const skipBuild = args.includes('--skip-build')
const skipNotarize = args.includes('--skip-notarize')
const devHooksRequested = args.includes('--dev-hooks')
const noDevHooks = args.includes('--no-dev-hooks')
const enableDevHooks = devHooksRequested && adHoc && !profilePath && !noDevHooks

const NODE_VERSION = '24.22.3'
const NODE_CACHE = join(root, '.cache', 'node', `v${NODE_VERSION}`)
const SWIFT_TRIPLES = {
  arm64: 'arm64-apple-macosx13.5',
  x86_64: 'x86_64-apple-macosx13.5'
}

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
  const nodeArch = arch === 'x86_64' ? 'x64' : arch
  const name = `node-v${NODE_VERSION}-darwin-${nodeArch}`
  const bin = join(NODE_CACHE, name, 'bin', 'node')
  if (existsSync(bin)) return bin
  mkdirSync(NODE_CACHE, { recursive: true })
  const base = `https://nodejs.org/dist/v${NODE_VERSION}`
  const tarball = join(NODE_CACHE, `${name}.tar.gz`)
  const sums = join(NODE_CACHE, 'SHASUMS256.txt')
  await download(`${base}/SHASUMS256.txt`, sums)
  await download(`${base}/${name}.tar.gz`, tarball)
  const line = readFileSync(sums, 'utf8')
    .split('\n')
    .find((l) => l.endsWith(`  ${name}.tar.gz`))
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
  const archs = out('lipo', ['-archs', binary]).split(/\s+/).filter(Boolean)
  const scratch = mkdtempSync(join(tmpdir(), 'ferry-hook-check-'))
  try {
    for (const arch of archs) {
      const slice = join(scratch, `Ferry-${arch}`)
      if (archs.length > 1) {
        run('lipo', ['-thin', arch, binary, '-output', slice], { stdio: 'ignore' })
      } else {
        copyFileSync(binary, slice)
      }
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
    run('sips', ['-z', String(size), String(size), src, '--out', join(iconset, `icon_${size}x${size}.png`)], {
      stdio: 'ignore'
    })
    run(
      'sips',
      ['-z', String(size * 2), String(size * 2), src, '--out', join(iconset, `icon_${size}x${size}@2x.png`)],
      { stdio: 'ignore' }
    )
  }
  run('iconutil', ['-c', 'icns', iconset, '-o', dest])
  rmSync(iconset, { recursive: true, force: true })
}

function collectNestedBinaries(dir, nodeOut) {
  const nested = []
  const walk = (current) => {
    for (const name of readdirSync(current)) {
      const full = join(current, name)
      const stat = lstatSync(full)
      if (stat.isSymbolicLink()) continue
      if (stat.isDirectory()) walk(full)
      else if (full === nodeOut || /\.(node|dylib)$/.test(name)) nested.push(full)
    }
  }
  walk(dir)
  return nested
}

function assertNoWin32Koffi(dir) {
  const walk = (current) => {
    for (const name of readdirSync(current)) {
      const full = join(current, name)
      const lower = name.toLowerCase()
      if (lower.includes('koffi') && (lower.includes('win32') || lower.endsWith('.dll') || lower.endsWith('.node'))) {
        throw new Error(`Win32 koffi artifact leaked into macOS bundle: ${full}`)
      }
      const stat = lstatSync(full)
      if (!stat.isSymbolicLink() && stat.isDirectory()) walk(full)
    }
  }
  walk(dir)
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

function notaryAuthArgs() {
  const profile = process.env.APPLE_NOTARY_PROFILE || ''
  const keyPath = process.env.APPLE_NOTARY_KEY_PATH || ''
  const keyId = process.env.APPLE_NOTARY_KEY_ID || ''
  const issuer = process.env.APPLE_NOTARY_ISSUER_ID || ''
  return profile
    ? ['--keychain-profile', profile]
    : keyPath && keyId && issuer
      ? ['--key', keyPath, '--key-id', keyId, '--issuer', issuer]
      : null
}

function notarizeAndStapleApp(appPath, workDir) {
  const authArgs = notaryAuthArgs()
  if (!authArgs) return false
  const zipPath = join(workDir, 'Ferry-app-notarize.zip')
  run('ditto', ['-c', '-k', '--keepParent', appPath, zipPath])
  run('xcrun', ['notarytool', 'submit', zipPath, ...authArgs, '--wait'])
  run('xcrun', ['stapler', 'staple', appPath])
  return true
}

function notarizeAndStapleDmg(dmgPath) {
  const authArgs = notaryAuthArgs()
  if (!authArgs) return false
  run('xcrun', ['notarytool', 'submit', dmgPath, ...authArgs, '--wait'])
  run('xcrun', ['stapler', 'staple', dmgPath])
  return true
}

export async function createDmgWithRetry(dmgStage, dmgPath, opts = {}) {
  const {
    maxAttempts = 5,
    baseDelayMs = 3000,
    exec = execFileSync,
    remove = rmSync,
    sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
    stdout = process.stdout,
    stderr = process.stderr
  } = opts
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    remove(dmgPath, { force: true })
    try {
      const output = exec(
        'hdiutil',
        ['create', '-volname', 'Ferry', '-srcfolder', dmgStage, '-ov', '-format', 'UDZO', dmgPath],
        { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
      )
      if (output) stdout.write(output)
      return
    } catch (err) {
      if (err?.stdout) stdout.write(err.stdout)
      if (err?.stderr) stderr.write(err.stderr)
      const detail = `${err?.stderr ?? ''}\n${err?.stdout ?? ''}\n${err?.message ?? ''}`
      const isBusy = /resource busy|temporarily unavailable/i.test(detail)
      if (!isBusy || attempt === maxAttempts) throw err
      const delayMs = baseDelayMs * attempt
      console.warn(`hdiutil create failed with transient busy error (attempt ${attempt}/${maxAttempts}); retrying in ${delayMs}ms`)
      await sleep(delayMs)
    }
  }
}

async function main() {
  if (process.platform !== 'darwin') throw new Error('pack-macos must run on macOS')
  if (isDirect && !Object.hasOwn(SWIFT_TRIPLES, targetArch)) {
    throw new Error(`Unsupported --arch for --direct: ${targetArch} (expected arm64 or x86_64)`)
  }
  if (!isDirect && profilePath && !existsSync(profilePath)) throw new Error(`FERRY_MAS_PROFILE not found: ${profilePath}`)
  if (!isDirect && profilePath && adHoc) {
    throw new Error('A provisioning profile needs a real app identity; ad-hoc signatures cannot carry one')
  }
  if (devHooksRequested && (!adHoc || profilePath)) throw new Error('--dev-hooks is forbidden for signed release builds')
  // A reused Swift build has no trustworthy record of the compiler flags used to produce it.
  if (skipBuild) throw new Error('--skip-build is forbidden because the cached Swift binaries have no verifiable development-hook provenance')

  const buildTriples = isDirect ? [SWIFT_TRIPLES[targetArch]] : ['arm64-apple-macosx13.5', 'x86_64-apple-macosx13.5']

  if (!skipBuild) {
    const buildEnv = { ...process.env }
    if (isDirect) {
      delete buildEnv.FERRY_MAS_BUILD
      delete buildEnv.FERRY_DISTRIBUTION
    } else {
      buildEnv.FERRY_MAS_BUILD = '1'
    }
    run('swift', ['package', 'clean'], { cwd: join(root, 'macos') })
    run('npm', ['run', 'build'], { env: buildEnv })
    // One build per architecture (works with just the Command Line Tools), merged with lipo when packaging universal MAS builds.
    for (const triple of buildTriples) {
      const swiftFlags = enableDevHooks ? ['-Xswiftc', '-DFERRY_ENABLE_DEV_HOOKS'] : []
      run('swift', ['build', '-c', 'release', '--triple', triple, ...swiftFlags], { cwd: join(root, 'macos') })
    }
  }

  mkdirSync(outDir, { recursive: true })
  const app = join(outDir, 'Ferry.app')
  rmSync(app, { recursive: true, force: true })
  const macos = join(app, 'Contents', 'MacOS')
  const resources = join(app, 'Contents', 'Resources')
  mkdirSync(macos, { recursive: true })
  mkdirSync(resources, { recursive: true })

  if (isDirect) {
    const swiftArchDir = targetArch === 'arm64' ? 'arm64-apple-macosx' : 'x86_64-apple-macosx'
    cpSync(join(root, 'macos', '.build', swiftArchDir, 'release', 'Ferry'), join(macos, 'Ferry'))
  } else {
    const universalBin = join(outDir, 'Ferry-universal')
    run('lipo', [
      '-create',
      join(root, 'macos', '.build', 'arm64-apple-macosx', 'release', 'Ferry'),
      join(root, 'macos', '.build', 'x86_64-apple-macosx', 'release', 'Ferry'),
      '-output',
      universalBin
    ])
    cpSync(universalBin, join(macos, 'Ferry'))
    rmSync(universalBin)
  }
  const shellBin = join(macos, 'Ferry')
  verifyDevHookPolicy(shellBin, enableDevHooks)
  chmodSync(shellBin, 0o755)

  cpSync(join(root, 'out', 'renderer'), join(resources, 'renderer'), { recursive: true })
  cpSync(join(root, 'out', 'sidecar', 'index.cjs'), join(resources, 'sidecar.cjs'))

  const nodeOut = join(resources, 'node')
  if (isDirect) {
    const singleNode = await nodeBinary(targetArch)
    copyFileSync(singleNode, nodeOut)
  } else {
    const arm = await nodeBinary('arm64')
    const x64 = await nodeBinary('x64')
    run('lipo', ['-create', arm, x64, '-output', nodeOut])
  }
  chmodSync(nodeOut, 0o755)
  assertNoWin32Koffi(app)

  buildIcns(join(resources, 'Ferry.icns'))

  const plist = readFileSync(join(root, 'build', 'mas', 'Info.plist.template'), 'utf8')
    .replaceAll('{{VERSION}}', version)
    .replaceAll('{{BUILD}}', buildNumber)
  writeFileSync(join(app, 'Contents', 'Info.plist'), plist)

  const keychainArgs = keychain ? ['--keychain', keychain] : []
  const work = mkdtempSync(join(tmpdir(), isDirect ? 'ferry-direct-' : 'ferry-mas-'))

  try {
    const nested = collectNestedBinaries(join(app, 'Contents'), nodeOut)

    if (isDirect) {
      const nodeEntitlements = join(root, 'build', 'macos-direct', 'node.entitlements')
      const runtimeArgs = adHoc ? ['--timestamp=none'] : ['--options', 'runtime', '--timestamp']
      for (const file of nested) {
        run('codesign', ['--force', '--sign', identity, ...keychainArgs, ...runtimeArgs, '--entitlements', nodeEntitlements, file])
      }
      run('codesign', ['--force', '--sign', identity, ...keychainArgs, ...runtimeArgs, app])
      run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app])

      const appNotarized = !adHoc && !skipNotarize ? notarizeAndStapleApp(app, work) : false

      const dmgName = `Ferry-${version}-${targetArch}.dmg`
      const dmgPath = join(outDir, dmgName)
      const dmgStage = join(work, 'dmg-stage')
      mkdirSync(dmgStage, { recursive: true })
      cpSync(app, join(dmgStage, 'Ferry.app'), { recursive: true })
      symlinkSync('/Applications', join(dmgStage, 'Applications'))
      await createDmgWithRetry(dmgStage, dmgPath)

      if (!adHoc) {
        run('codesign', ['--force', '--sign', identity, ...keychainArgs, '--timestamp', dmgPath])
      }

      const notarized = appNotarized && notarizeAndStapleDmg(dmgPath)
      const dmgSha = sha256File(dmgPath)
      writeFileSync(join(outDir, `SHA256SUMS-macos-${targetArch}.txt`), `${dmgSha}  ${dmgName}\n`)

      console.log(`\nBuilt Direct macOS artifact: ${dmgPath}`)
      console.log(`  version ${version} (${buildNumber}), arch ${targetArch}`)
      console.log(`  signed:    ${adHoc ? 'ad-hoc identity' : identity}`)
      console.log(`  notarized: ${notarized ? 'yes (stapled)' : 'no'}`)
      console.log(`  sha256:    ${dmgSha}`)
    } else {
      const parentEntitlements = join(root, 'build', 'mas', 'parent.entitlements')
      const childEntitlements = join(root, 'build', 'mas', 'child.entitlements')
      let signingEntitlements = parentEntitlements
      if (profilePath) {
        copyFileSync(profilePath, join(app, 'Contents', 'embedded.provisionprofile'))
        const decoded = join(work, 'profile.plist')
        writeFileSync(decoded, out('security', ['cms', '-D', '-i', profilePath]))
        const escapeKey = (key) => key.replace(/\./g, '\\.')
        const profileValue = (key) => out('plutil', ['-extract', `Entitlements.${escapeKey(key)}`, 'raw', '-o', '-', decoded])
        signingEntitlements = join(work, 'parent.entitlements')
        copyFileSync(parentEntitlements, signingEntitlements)
        for (const key of ['com.apple.application-identifier', 'com.apple.developer.team-identifier']) {
          run('plutil', ['-insert', escapeKey(key), '-string', profileValue(key), signingEntitlements])
        }
      }

      const sign = (target, entitlements) =>
        run('codesign', [
          '--force',
          '--sign',
          identity,
          ...keychainArgs,
          ...(adHoc ? ['--timestamp=none'] : []),
          '--entitlements',
          entitlements,
          target
        ])
      for (const file of nested) sign(file, childEntitlements)
      sign(app, signingEntitlements)
      run('codesign', ['--verify', '--strict', '--verbose=2', app])

      const pkgPath = join(outDir, installerIdentity ? 'Ferry.pkg' : 'Ferry-unsigned.pkg')
      rmSync(pkgPath, { force: true })
      run('productbuild', [
        '--component',
        app,
        '/Applications',
        ...(installerIdentity ? ['--sign', installerIdentity, ...keychainArgs] : []),
        pkgPath
      ])
      if (!out('pkgutil', ['--payload-files', pkgPath]).includes('Ferry.app/Contents/MacOS/Ferry')) {
        throw new Error('Ferry.app is missing from the .pkg payload')
      }
      if (installerIdentity) run('pkgutil', ['--check-signature', pkgPath])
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
      console.log(`  package: ${pkgPath} (${installerIdentity ? 'installer signed' : 'unsigned, not uploadable'})`)
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main()
}
