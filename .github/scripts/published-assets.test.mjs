import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { classifyPublishedAssets, REQUIRED_RELEASE_ASSETS } from './published-assets.mjs'

const FULL = [
  'Ferry-Setup-1.4.0.exe',
  'Ferry-Portable-1.4.0-win-x64.zip',
  'latest.yml',
  'latest.yml.sig'
]

test('a release with no assets is unpublished', () => {
  assert.deepEqual(classifyPublishedAssets([]), { state: 'none', missing: REQUIRED_RELEASE_ASSETS })
})

test('unrelated assets do not count as published', () => {
  assert.equal(classifyPublishedAssets(['source.zip', 'notes.txt']).state, 'none')
})

test('all four release assets mean published', () => {
  assert.deepEqual(classifyPublishedAssets(FULL), { state: 'complete', missing: [] })
})

test('a prerelease version still counts as published', () => {
  const names = ['Ferry-Setup-1.4.0-rc.1.exe', 'Ferry-Portable-1.4.0-rc.1-win-x64.zip', 'latest.yml', 'latest.yml.sig']
  assert.equal(classifyPublishedAssets(names).state, 'complete')
})

test('a missing signature is a partial publish and is named', () => {
  const result = classifyPublishedAssets(FULL.filter((name) => name !== 'latest.yml.sig'))
  assert.equal(result.state, 'partial')
  assert.deepEqual(result.missing, ['latest.yml.sig'])
})

test('only the installer present is partial', () => {
  const result = classifyPublishedAssets(['Ferry-Setup-1.4.0.exe'])
  assert.equal(result.state, 'partial')
  assert.equal(result.missing.length, 3)
})

function runCli(input, extraArgs = []) {
  const dir = mkdtempSync(join(tmpdir(), 'published-assets-'))
  const out = join(dir, 'github-output')
  writeFileSync(out, '')
  const result = spawnSync(
    process.execPath,
    [new URL('./published-assets.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), '--github-output', out, ...extraArgs],
    { input: JSON.stringify(input), encoding: 'utf8' }
  )
  return { status: result.status, stdout: result.stdout, output: readFileSync(out, 'utf8') }
}

test('cli writes published=true for a complete release', () => {
  const { status, output } = runCli({ assets: FULL.map((name) => ({ name })) })
  assert.equal(status, 0)
  assert.equal(output.trim(), 'published=true')
})

test('cli writes published=false when nothing is published', () => {
  const { status, output } = runCli({ assets: [] })
  assert.equal(status, 0)
  assert.equal(output.trim(), 'published=false')
})

test('cli fails closed on a partial release instead of guessing', () => {
  const { status, stdout, output } = runCli({ assets: [{ name: 'Ferry-Setup-1.4.0.exe' }] })
  assert.notEqual(status, 0)
  assert.match(stdout, /::error::/)
  assert.match(stdout, /latest\.yml\.sig/)
  assert.equal(output, '')
})

const LINUX_FULL = [
  'Ferry-1.13.0-linux-x64.tar.gz',
  'ferry_1.13.0_amd64.deb',
  'ferry-1.13.0-1.x86_64.rpm',
  'SHA256SUMS-linux-x64.txt',
  'latest-linux-x64.yml',
  'latest-linux-x64.yml.sig'
]

const LINUX_ARM64_FULL = [
  'Ferry-1.13.0-linux-arm64.tar.gz',
  'ferry_1.13.0_arm64.deb',
  'ferry-1.13.0-1.aarch64.rpm',
  'SHA256SUMS-linux-arm64.txt',
  'latest-linux-arm64.yml',
  'latest-linux-arm64.yml.sig'
]

const MACOS_DIRECT_FULL = [
  'Ferry-1.13.0-arm64.dmg',
  'Ferry-1.13.0-x86_64.dmg',
  'SHA256SUMS-macos.txt',
  'latest-mac-arm64.yml',
  'latest-mac-arm64.yml.sig',
  'latest-mac-x86_64.yml',
  'latest-mac-x86_64.yml.sig'
]

test('linux-x64 channel classifies none, complete, and partial releases', () => {
  assert.equal(classifyPublishedAssets([], 'linux-x64').state, 'none')
  assert.deepEqual(classifyPublishedAssets(LINUX_FULL, 'linux-x64'), { state: 'complete', missing: [] })
  const partial = classifyPublishedAssets(LINUX_FULL.filter((name) => name !== 'latest-linux-x64.yml.sig'), 'linux-x64')
  assert.equal(partial.state, 'partial')
  assert.deepEqual(partial.missing, ['latest-linux-x64.yml.sig'])
  const cli = runCli({ assets: LINUX_FULL.map((name) => ({ name })) }, ['--channel', 'linux-x64'])
  assert.equal(cli.status, 0)
  assert.equal(cli.output.trim(), 'published=true')
})

test('linux-arm64 channel classifies none, complete, and partial releases', () => {
  assert.equal(classifyPublishedAssets([], 'linux-arm64').state, 'none')
  assert.deepEqual(classifyPublishedAssets(LINUX_ARM64_FULL, 'linux-arm64'), { state: 'complete', missing: [] })
  const partial = classifyPublishedAssets(LINUX_ARM64_FULL.filter((name) => name !== 'latest-linux-arm64.yml.sig'), 'linux-arm64')
  assert.equal(partial.state, 'partial')
  assert.deepEqual(partial.missing, ['latest-linux-arm64.yml.sig'])
  const cli = runCli({ assets: LINUX_ARM64_FULL.map((name) => ({ name })) }, ['--channel', 'linux-arm64'])
  assert.equal(cli.status, 0)
  assert.equal(cli.output.trim(), 'published=true')
})

test('macos-direct channel classifies none, complete, and partial releases', () => {
  assert.equal(classifyPublishedAssets([], 'macos-direct').state, 'none')
  assert.deepEqual(classifyPublishedAssets(MACOS_DIRECT_FULL, 'macos-direct'), { state: 'complete', missing: [] })
  const partial = classifyPublishedAssets(MACOS_DIRECT_FULL.filter((name) => name !== 'latest-mac-x86_64.yml.sig'), 'macos-direct')
  assert.equal(partial.state, 'partial')
  assert.deepEqual(partial.missing, ['latest-mac-x86_64.yml.sig'])
  const cli = runCli({ assets: MACOS_DIRECT_FULL.map((name) => ({ name })) }, ['--channel', 'macos-direct'])
  assert.equal(cli.status, 0)
  assert.equal(cli.output.trim(), 'published=true')
})

test('unknown release channel throws', () => {
  assert.throws(() => classifyPublishedAssets([], 'plan9'), /Unknown release asset channel/)
})
