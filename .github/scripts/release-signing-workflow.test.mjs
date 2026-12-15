import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const release = (await readFile(new URL('../workflows/release.yml', import.meta.url), 'utf8')).replace(/\r\n/g, '\n')
const macosDirect = (await readFile(new URL('../workflows/macos-direct.yml', import.meta.url), 'utf8')).replace(/\r\n/g, '\n')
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
  assert.match(macosDirect, /FERRY_UPDATE_PUBLIC_KEY: \$\{\{ secrets\.FERRY_UPDATE_PUBLIC_KEY \}\}/)
})

test('publish-linux-x64 verifies, signs, and uploads latest-linux-x64.yml with its signature', () => {
  const verify = release.indexOf('latest-linux-x64.yml --version')
  const sign = release.indexOf('--sign --dist-dir dist/linux --manifest latest-linux-x64.yml')
  const upload = release.indexOf('gh release upload "$TAG" "${linux_assets[@]}"')
  assert.ok(verify !== -1 && sign !== -1 && upload !== -1)
  assert.ok(verify < sign && sign < upload)
  const linuxList = release.match(/^\s*linux_assets=\(.*\)$/m)?.[0] ?? ''
  assert.ok(linuxList.includes('latest-linux-x64.yml"'))
  assert.ok(linuxList.includes('latest-linux-x64.yml.sig"'))
})

test('publish-linux-arm64 verifies, signs, and uploads latest-linux-arm64.yml with its signature', () => {
  const verify = release.indexOf('latest-linux-arm64.yml --version')
  const sign = release.indexOf('--sign --dist-dir dist/linux --manifest latest-linux-arm64.yml')
  const upload = release.indexOf('gh release upload "$TAG" "${linux_arm64_assets[@]}"')
  assert.ok(verify !== -1 && sign !== -1 && upload !== -1)
  assert.ok(verify < sign && sign < upload)
  const linuxArm64List = release.match(/^\s*linux_arm64_assets=\(.*\)$/m)?.[0] ?? ''
  assert.ok(linuxArm64List.includes('latest-linux-arm64.yml"'))
  assert.ok(linuxArm64List.includes('latest-linux-arm64.yml.sig"'))
})

test('macos-direct verifies, signs, and uploads arch-specific manifests with signatures', () => {
  const verifyArm = macosDirect.indexOf('--verify --dist-dir dist --artifact "dist/arm64/Ferry-${VERSION}-arm64.dmg"')
  const verifyIntel = macosDirect.indexOf('--verify --dist-dir dist --artifact "dist/x86_64/Ferry-${VERSION}-x86_64.dmg"')
  const signArm = macosDirect.indexOf('--sign --dist-dir dist --manifest latest-mac-arm64.yml')
  const signIntel = macosDirect.indexOf('--sign --dist-dir dist --manifest latest-mac-x86_64.yml')
  const upload = macosDirect.indexOf('gh release upload "$TAG" "${macos_assets[@]}"')
  assert.ok(verifyArm !== -1 && verifyIntel !== -1 && signArm !== -1 && signIntel !== -1 && upload !== -1)
  assert.ok(verifyArm < signArm && verifyIntel < signIntel && signIntel < upload)
  const macList = macosDirect.match(/^\s*macos_assets=\(.*\)$/m)?.[0] ?? ''
  for (const name of [
    'latest-mac-arm64.yml',
    'latest-mac-arm64.yml.sig',
    'latest-mac-x86_64.yml',
    'latest-mac-x86_64.yml.sig'
  ]) {
    assert.ok(macList.includes(name), `macos_assets missing ${name}`)
  }
})
