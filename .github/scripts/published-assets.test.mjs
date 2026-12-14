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

function runCli(input) {
  const dir = mkdtempSync(join(tmpdir(), 'published-assets-'))
  const out = join(dir, 'github-output')
  writeFileSync(out, '')
  const result = spawnSync(
    process.execPath,
    [new URL('./published-assets.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), '--github-output', out],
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
