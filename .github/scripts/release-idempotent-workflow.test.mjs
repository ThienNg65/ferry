import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'

const read = async (url) => (await readFile(url, 'utf8')).replace(/\r\n/g, '\n')
const release = await read(new URL('../workflows/release.yml', import.meta.url))

const macosDirect = await read(new URL('../workflows/macos-direct.yml', import.meta.url))

const publishStart = release.indexOf('\n  publish-assets:')
const publishEnd = release.indexOf('\n  publish-linux-x64:', publishStart)
const publishJob = release.slice(publishStart, publishEnd === -1 ? undefined : publishEnd)
const linuxStart = release.indexOf('\n  publish-linux-x64:')
const linuxEnd = release.indexOf('\n  publish-linux-arm64:', linuxStart)
const linuxJob = release.slice(linuxStart, linuxEnd === -1 ? undefined : linuxEnd)
const linuxArm64Start = release.indexOf('\n  publish-linux-arm64:')
const linuxArm64End = release.indexOf('\n  publish-macos-direct:', linuxArm64Start)
const linuxArm64Job = release.slice(linuxArm64Start, linuxArm64End === -1 ? undefined : linuxArm64End)
const steps = publishJob
  .split(/\n      - (?=name:|uses:)/)
  .slice(1)
  .map((block) => ({ name: block.match(/^name: (.+)$/m)?.[1] ?? block.match(/^uses: (.+)$/m)?.[1], block }))

const step = (name) => {
  const found = steps.find((s) => s.name === name)
  assert.ok(found, `step "${name}" not found`)
  return found
}

const SKIP_WHEN_PUBLISHED = "steps.published.outputs.published != 'true'"

test('release detects already-published assets before it builds anything', () => {
  const detect = steps.findIndex((s) => s.name === 'Detect published assets')
  const build = steps.findIndex((s) => s.name === 'Build and Package Neutralino')
  assert.ok(detect !== -1, 'missing "Detect published assets" step')
  assert.ok(detect < build, 'detection must run before the build')
  assert.match(step('Detect published assets').block, /id: published/)
  assert.match(step('Detect published assets').block, /published-assets\.mjs --github-output "\$GITHUB_OUTPUT"/)
})

test('a failed release lookup is only treated as "not published" when the release does not exist', () => {
  const block = step('Detect published assets').block
  assert.match(block, /release not found/i)
  assert.match(block, /exit 1/)
})

test('build, smoke, signing and NSIS steps are skipped when assets are already published', () => {
  for (const name of [
    'Install and verify NSIS compiler',
    'Build and Package Neutralino',
    'Smoke test Neutralino package',
    'Upload unsigned installer for signing',
    'Submit signing request to SignPath',
    'Regenerate update metadata for signed binary',
    'Sign update manifest'
  ]) {
    assert.ok(step(name).block.includes(SKIP_WHEN_PUBLISHED), `"${name}" must be skipped when assets are published`)
  }
})

test('published assets are downloaded and verified instead of rebuilt', () => {
  const names = steps.map((s) => s.name)
  const download = names.indexOf('Download published assets')
  const verify = names.indexOf('Verify complete installer and update metadata')
  assert.ok(download !== -1, 'missing "Download published assets" step')
  assert.ok(download < verify, 'download must precede verification')
  const block = step('Download published assets').block
  assert.match(block, /if: steps\.published\.outputs\.published == 'true'/)
  assert.match(block, /gh release download/)
  assert.ok(!step('Verify complete installer and update metadata').block.includes('if:'), 'verification must run on both paths')
})

test('no step replaces an asset that is already published', () => {
  assert.ok(!release.includes('--clobber'), 'release.yml must not use --clobber')
  assert.ok(!macosDirect.includes('--clobber'), 'macos-direct.yml must not use --clobber')
})

test('the public release is only uploaded to when it is not already published', () => {
  const block = step('Publish signed-commit-backed public GitHub Release').block
  assert.match(block, /PUBLISHED: \$\{\{ steps\.published\.outputs\.published \}\}/)
  const upload = block.match(/gh release upload[^\n]*/g) ?? []
  assert.equal(upload.length, 1)
  const lines = block.split('\n')
  const uploadAt = lines.findIndex((l) => l.includes('gh release upload'))
  assert.match(lines.slice(Math.max(0, uploadAt - 3), uploadAt).join('\n'), /\[ "\$PUBLISHED" != "true" \]/)
})

test('the legacy bridge only adds assets the feed does not already have', () => {
  const block = step('Publish legacy bridge release').block
  assert.match(block, /--json assets/)
  assert.match(block, /grep -Fxq/)
  assert.ok(!block.includes('--clobber'))
})

test('every third-party action in every workflow is pinned to a full commit SHA', async () => {
  const dirs = [new URL('../workflows/', import.meta.url), new URL('../actions/setup-node-deps/', import.meta.url)]
  const files = []
  for (const dir of dirs) {
    for (const name of await readdir(dir)) {
      if (/\.ya?ml$/.test(name)) files.push(new URL(name, dir))
    }
  }
  assert.ok(files.length > 5)
  const unpinned = []
  for (const file of files) {
    for (const line of (await read(file)).split('\n')) {
      const match = line.match(/^\s*-?\s*uses:\s*([^\s#]+)(.*)$/)
      if (!match || match[1].startsWith('./')) continue
      if (!/@[0-9a-f]{40}$/.test(match[1]) || !/#\s*v\d/.test(match[2])) unpinned.push(`${file.pathname.split('/').pop()}: ${line.trim()}`)
    }
  }
  assert.deepEqual(unpinned, [])
})

test('publish-linux-x64 checks linux-x64 assets before building and skips when published', () => {
  assert.match(linuxJob, /published-assets\.mjs --channel linux-x64 --github-output "\$GITHUB_OUTPUT"/)
  const linuxSteps = linuxJob
    .split(/\n      - (?=name:|uses:)/)
    .slice(1)
    .map((block) => ({ name: block.match(/^name: (.+)$/m)?.[1] ?? block.match(/^uses: (.+)$/m)?.[1], block }))
  for (const name of [
    'Install Linux build and packaging dependencies',
    'Run Rust clippy and unit tests for Linux shell',
    'Build and package Linux x64 release artifacts',
    'Run Linux release smoke test',
    'Verify .deb and .rpm in clean Ubuntu 24.04 and Fedora containers',
    'Generate and verify Linux update manifest',
    'Sign Linux update manifest',
    'Upload Linux x64 assets to public GitHub Release'
  ]) {
    const found = linuxSteps.find((s) => s.name === name)
    assert.ok(found, `missing publish-linux-x64 step "${name}"`)
    assert.ok(found.block.includes(SKIP_WHEN_PUBLISHED), `"${name}" must skip when linux-x64 assets are published`)
  }
})

test('publish-linux-arm64 checks linux-arm64 assets before building and skips when published', () => {
  assert.match(linuxArm64Job, /published-assets\.mjs --channel linux-arm64 --github-output "\$GITHUB_OUTPUT"/)
  const linuxArm64Steps = linuxArm64Job
    .split(/\n      - (?=name:|uses:)/)
    .slice(1)
    .map((block) => ({ name: block.match(/^name: (.+)$/m)?.[1] ?? block.match(/^uses: (.+)$/m)?.[1], block }))
  for (const name of [
    'Install Linux ARM64 build and packaging dependencies',
    'Run Rust clippy and unit tests for Linux shell',
    'Build and package Linux ARM64 release artifacts',
    'Run Linux ARM64 release smoke test',
    'Verify .deb and .rpm in clean Ubuntu 24.04 and Fedora containers',
    'Generate and verify Linux ARM64 update manifest',
    'Sign Linux ARM64 update manifest',
    'Upload Linux ARM64 assets to public GitHub Release'
  ]) {
    const found = linuxArm64Steps.find((s) => s.name === name)
    assert.ok(found, `missing publish-linux-arm64 step "${name}"`)
    assert.ok(found.block.includes(SKIP_WHEN_PUBLISHED), `"${name}" must skip when linux-arm64 assets are published`)
  }
})

test('macos-direct checks out requested tag, supports signed and unsigned modes, and gates Homebrew Cask PR on signed mode', () => {
  assert.match(macosDirect, /workflow_call:/)
  assert.match(macosDirect, /signing_mode: \$\{\{ steps\.target\.outputs\.signing_mode \}\}/)
  assert.match(macosDirect, /ref: \$\{\{ needs\.preflight\.outputs\.tag \}\}/)
  assert.match(macosDirect, /published-assets\.mjs --channel macos-direct --github-output "\$GITHUB_OUTPUT"/)
  assert.match(macosDirect, /Publishing unsigned macOS Direct beta assets/)
  assert.match(macosDirect, /needs\.preflight\.outputs\.signing_mode == 'signed'/)
  assert.match(macosDirect, /--require-notarized --require-license-key/)
  assert.match(macosDirect, /GATE_ARGS\+=\(--require-license-key\)/)
  assert.match(macosDirect, /- name: Prepare Developer ID keychain and notarization key\n\s+if: needs\.preflight\.outputs\.signing_mode == 'signed'/)
  assert.match(macosDirect, /Update public release notes with macOS downloads/)
  const uploadPos = macosDirect.indexOf('Upload macOS Direct assets to public GitHub Release')
  const notesPos = macosDirect.indexOf('Update public release notes with macOS downloads')
  const caskPrPos = macosDirect.indexOf('Open Homebrew Tap PR when HOMEBREW_TAP_TOKEN is configured')
  assert.ok(uploadPos !== -1 && notesPos !== -1 && caskPrPos !== -1 && uploadPos < notesPos && notesPos < caskPrPos)
})
