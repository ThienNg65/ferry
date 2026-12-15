import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { isConventionalTitle } from './validate-pr-title.mjs'

const config = (await readFile(new URL('../dependabot.yml', import.meta.url), 'utf8')).replace(/\r\n/g, '\n')

test('dependabot keeps GitHub Actions up to date and nothing else', () => {
  assert.match(config, /^version: 2$/m)
  const ecosystems = [...config.matchAll(/package-ecosystem:\s*"?([\w-]+)"?/g)].map((m) => m[1])
  assert.deepEqual(ecosystems, ['github-actions'])
})

test('dependabot scans the workflows and every local composite action', async () => {
  const listed = [...config.matchAll(/^\s+-\s+"?(\/[^"\n]*)"?\s*$/gm)].map((m) => m[1])
  assert.ok(listed.includes('/'), 'the workflows directory ("/") must be listed')
  const actionDirs = (await readdir(new URL('../actions/', import.meta.url), { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => `/.github/actions/${entry.name}`)
  assert.ok(actionDirs.length > 0)
  for (const dir of actionDirs) assert.ok(listed.includes(dir), `${dir} is not covered by dependabot.yml`)
})

test('dependabot checks weekly and batches updates into one pull request', () => {
  assert.match(config, /interval:\s*"?weekly"?/)
  assert.match(config, /groups:\s*\n\s+[\w-]+:\s*\n\s+patterns:\s*\n\s+-\s*"?\*"?/)
})

test('dependabot pull request titles satisfy the conventional-title check', () => {
  const prefix = config.match(/prefix:\s*"?([\w-]+)"?/)?.[1]
  assert.ok(prefix, 'commit-message.prefix is required')
  for (const subject of ['bump actions/checkout from 4.3.1 to 4.4.0', 'bump the actions group with 3 updates']) {
    assert.ok(isConventionalTitle(`${prefix}: ${subject}`), `"${prefix}: ${subject}" must be a valid title`)
  }
})
