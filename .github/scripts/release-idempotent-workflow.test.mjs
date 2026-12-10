import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'

const read = async (url) => (await readFile(url, 'utf8')).replace(/\r\n/g, '\n')
const release = await read(new URL('../workflows/release.yml', import.meta.url))

const publishJob = release.slice(release.indexOf('\n  publish-assets:'))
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
