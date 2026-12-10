import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const release = (await readFile(new URL('../workflows/release.yml', import.meta.url), 'utf8')).replace(/\r\n/g, '\n')
const msix = (await readFile(new URL('../workflows/msix.yml', import.meta.url), 'utf8')).replace(/\r\n/g, '\n')

test('release signs latest.yml after verifying it and before anything is published', () => {
  const verify = release.indexOf('regenerate-update-yml.js --verify')
  const sign = release.indexOf('regenerate-update-yml.js --sign')
  const firstPublish = release.search(/gh release (create|upload)/)
  assert.ok(verify !== -1 && sign !== -1 && firstPublish !== -1)
  assert.ok(verify < sign, 'signing must run after the manifest is verified')
  assert.ok(sign < firstPublish, 'signing must run before any release upload')
})

test('release refuses to publish when the signing key is not configured', () => {
  assert.match(release, /UPDATE_SIGNING_PRIVATE_KEY: \$\{\{ secrets\.UPDATE_SIGNING_PRIVATE_KEY \}\}/)
  assert.match(release, /if \[ -z "\$UPDATE_SIGNING_PRIVATE_KEY" \]; then/)
})

test('every asset list that carries latest.yml also carries latest.yml.sig', () => {
  const lists = release.match(/^\s*assets=\(.*\)$/gm) ?? []
  assert.ok(lists.length >= 2)
  for (const list of lists) {
    assert.ok(list.includes('dist/latest.yml '), `asset list is missing latest.yml: ${list}`)
    assert.ok(list.includes('dist/latest.yml.sig'), `asset list is missing latest.yml.sig: ${list}`)
  }
})

test('release and MSIX builds embed the update public key', () => {
  assert.match(release, /FERRY_UPDATE_PUBLIC_KEY: \$\{\{ secrets\.FERRY_UPDATE_PUBLIC_KEY \}\}/)
  assert.match(msix, /FERRY_UPDATE_PUBLIC_KEY: \$\{\{ secrets\.FERRY_UPDATE_PUBLIC_KEY \}\}/)
})
