import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { test } from 'node:test'

function parseSemver(version) {
  const match = version.match(/^(\d+)\.(\d+)\.(\d+)$/)
  assert.ok(match, `Expected exact X.Y.Z Node version, got ${JSON.stringify(version)}`)
  return match.slice(1).map(Number)
}

function isAtLeast([majA, minA, patA], [majB, minB, patB]) {
  if (majA !== majB) return majA > majB
  if (minA !== minB) return minA > minB
  return patA >= patB
}

const read = (rel) => readFile(new URL(rel, import.meta.url), 'utf8')

test('every Node pin is the same supported Node 24 LTS release', async () => {
  const pinnedVersion = (await read('../actions/setup-node-deps/action.yml'))
    .match(/^\s*node-version:\s*['"]?(\d+\.\d+\.\d+)['"]?\s*$/m)?.[1]
  assert.ok(pinnedVersion, 'Missing pinned node-version in .github/actions/setup-node-deps/action.yml')
  const parsed = parseSemver(pinnedVersion)
  assert.equal(parsed[0], 24, `Expected Node 24 LTS pin, got ${pinnedVersion}`)
  // 24.22.3: avoids the 24.11.0 Buffer.allocUnsafe regression (#60423) and is a security release.
  assert.ok(isAtLeast(parsed, [24, 22, 3]), `Pinned Node ${pinnedVersion} must be >= 24.22.3`)

  const workflowsDir = new URL('../workflows/', import.meta.url)
  for (const name of await readdir(workflowsDir)) {
    const yml = await readFile(new URL(name, workflowsDir), 'utf8')
    for (const m of yml.matchAll(/^\s*node-version:\s*['"]?([^'"\s#]+)['"]?/gm)) {
      assert.equal(m[1], pinnedVersion, `${name} node-version must match setup-node-deps`)
    }
  }

  const pkg = JSON.parse(await read('../../package.json'))
  assert.equal(pkg.engines?.node, '>=24.15.0') // abbrev/nopt engines: ^24.15.0
  assert.match(pkg.devDependencies['@types/node'], /^\^24\./)
  assert.match(await read('../../vite.sidecar.config.mts'), /target:\s*'node24'/)
  assert.ok((await read('../../scripts/pack-macos.mjs')).includes(`const NODE_VERSION = '${pinnedVersion}'`), 'pack-macos.mjs NODE_VERSION must match')
  const packNeutralino = await read('../../scripts/pack-neutralino.mjs')
  assert.ok(packNeutralino.includes(`const SIDECAR_NODE_MAJOR = ${parsed[0]}`), 'pack-neutralino.mjs guard must match')
  assert.ok(packNeutralino.includes(`const SIDECAR_NODE_MIN = '${pinnedVersion}'`), 'pack-neutralino.mjs minimum must match')
  assert.ok((await read('../../CLAUDE.md')).includes(`Node v${pinnedVersion}`), `CLAUDE.md must document Node v${pinnedVersion}`)
  const engineMin = parseSemver(pkg.engines.node.replace(/^>=/, ''))
  assert.ok(isAtLeast(parsed, engineMin), `Pinned Node ${pinnedVersion} must satisfy package.json engines.node (${pkg.engines.node})`)
  const projectMap = await read('../../.claude/PROJECT_MAP.md')
  assert.ok(projectMap.includes(`Node v${pinnedVersion}`), `.claude/PROJECT_MAP.md must document Node v${pinnedVersion}`)
  for (const m of projectMap.matchAll(/\bNode(?:\.js)?\s+v?(\d+\.\d+\.\d+)\b/g)) {
    assert.ok(
      isAtLeast(parseSemver(m[1]), engineMin),
      `.claude/PROJECT_MAP.md Node version ${m[1]} must satisfy package.json engines.node (${pkg.engines.node})`
    )
  }
})

test('macOS deployment target meets the Node 24 binary floor (13.5)', async () => {
  assert.match(await read('../../build/mas/Info.plist.template'), /<key>LSMinimumSystemVersion<\/key><string>13\.5<\/string>/)
  assert.match(await read('../../macos/Package.swift'), /\.macOS\("13\.5"\)/)
  const pack = await read('../../scripts/pack-macos.mjs')
  for (const arch of ['arm64', 'x86_64']) assert.ok(pack.includes(`'${arch}-apple-macosx13.5'`), `${arch} triple must target macOS 13.5`)
})
