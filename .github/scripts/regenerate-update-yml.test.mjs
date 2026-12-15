import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import updaterTool from './regenerate-update-yml.js'

const { regenerateUpdateYml, verifyUpdateYml, signUpdateYml } = updaterTool

let tmpDir

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ferry-regen-yml-'))
})

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

test('regenerates latest.yml with matching sha512/size and removes stale blockmaps', () => {
  const bytes = Buffer.from('MZ-signed-ferry-installer-binary')
  fs.writeFileSync(path.join(tmpDir, 'Ferry-Setup-0.29.1.exe'), bytes)
  fs.writeFileSync(path.join(tmpDir, 'Ferry-Setup-0.29.1.exe.blockmap'), 'stale-blockmap')

  const result = regenerateUpdateYml({
    distDir: tmpDir,
    version: '0.29.1',
    releaseDate: '2026-11-18T00:00:00.000Z'
  })

  const expectedSha = crypto.createHash('sha512').update(bytes).digest('base64')
  assert.equal(result.exeName, 'Ferry-Setup-0.29.1.exe')
  assert.equal(result.sha512, expectedSha)
  assert.equal(result.size, bytes.length)
  assert.equal(fs.existsSync(path.join(tmpDir, 'Ferry-Setup-0.29.1.exe.blockmap')), false)

  const verified = verifyUpdateYml({ distDir: tmpDir, expectedVersion: '0.29.1' })
  assert.equal(verified.sha512, expectedSha)
  assert.equal(verified.size, bytes.length)

  // CRLF line endings should also verify cleanly
  const crlf = fs.readFileSync(path.join(tmpDir, 'latest.yml'), 'utf8').replace(/\n/g, '\r\n')
  fs.writeFileSync(path.join(tmpDir, 'latest.yml'), crlf, 'utf8')
  assert.equal(verifyUpdateYml({ distDir: tmpDir, expectedVersion: '0.29.1' }).size, bytes.length)
})

test('fails fast when installer is missing, ambiguous, or version-mismatched', () => {
  assert.throws(
    () => regenerateUpdateYml({ distDir: tmpDir, version: '0.29.1' }),
    /no Ferry-Setup-\*\.exe found/
  )

  fs.writeFileSync(path.join(tmpDir, 'Ferry-Setup-0.29.0.exe'), 'old')
  assert.throws(
    () => regenerateUpdateYml({ distDir: tmpDir, version: '0.29.1' }),
    /expected Ferry-Setup-0\.29\.1\.exe.*found Ferry-Setup-0\.29\.0\.exe/
  )

  fs.writeFileSync(path.join(tmpDir, 'Ferry-Setup-0.29.1.exe'), 'new')
  assert.throws(
    () => regenerateUpdateYml({ distDir: tmpDir, version: '0.29.1' }),
    /expected exactly 1 Ferry-Setup-\*\.exe/
  )
})

test('verifyUpdateYml detects tampered installer bytes or mismatched latest.yml fields', () => {
  const original = Buffer.from('MZ-original-signed')
  fs.writeFileSync(path.join(tmpDir, 'Ferry-Setup-0.29.1.exe'), original)
  regenerateUpdateYml({ distDir: tmpDir, version: '0.29.1' })

  fs.writeFileSync(path.join(tmpDir, 'Ferry-Setup-0.29.1.exe'), Buffer.from('MZ-tampered-signed'))
  assert.throws(
    () => verifyUpdateYml({ distDir: tmpDir, expectedVersion: '0.29.1' }),
    /sha512 does not match|size/
  )

  fs.writeFileSync(path.join(tmpDir, 'Ferry-Setup-0.29.1.exe'), original)
  const badYml = fs.readFileSync(path.join(tmpDir, 'latest.yml'), 'utf8').replace('version: 0.29.1', 'version: 0.28.0')
  fs.writeFileSync(path.join(tmpDir, 'latest.yml'), badYml, 'utf8')
  assert.throws(
    () => verifyUpdateYml({ distDir: tmpDir, expectedVersion: '0.29.1' }),
    /version "0\.28\.0" !== expected "0\.29\.1"/
  )
})

function writeSignableDist(version = '0.30.0') {
  fs.writeFileSync(path.join(tmpDir, `Ferry-Setup-${version}.exe`), Buffer.from('MZ-installer'))
  regenerateUpdateYml({ distDir: tmpDir, version, releaseDate: '2026-12-10T00:00:00.000Z' })
}

function keyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
  return {
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey
  }
}

test('signUpdateYml writes a base64url Ed25519 signature over the exact latest.yml bytes', () => {
  writeSignableDist()
  const pair = keyPair()

  const result = signUpdateYml({ distDir: tmpDir, privateKeyPem: pair.privatePem, expectedPublicKeyPem: pair.publicPem })

  const sigText = fs.readFileSync(path.join(tmpDir, 'latest.yml.sig'), 'utf8')
  assert.equal(sigText, result.signature)
  assert.match(sigText, /^[A-Za-z0-9_-]{86}$/)
  const manifest = fs.readFileSync(path.join(tmpDir, 'latest.yml'))
  assert.equal(crypto.verify(null, manifest, pair.publicKey, Buffer.from(sigText, 'base64url')), true)

  const edited = Buffer.from(manifest.toString().replace('0.30.0', '9.9.9'))
  assert.equal(crypto.verify(null, edited, pair.publicKey, Buffer.from(sigText, 'base64url')), false)
})

test('signUpdateYml refuses a signing key that does not match the public key embedded in the app', () => {
  writeSignableDist()
  const signer = keyPair()
  const embedded = keyPair()

  assert.throws(
    () => signUpdateYml({ distDir: tmpDir, privateKeyPem: signer.privatePem, expectedPublicKeyPem: embedded.publicPem }),
    /does not match FERRY_UPDATE_PUBLIC_KEY/
  )
  assert.equal(fs.existsSync(path.join(tmpDir, 'latest.yml.sig')), false)
})

test('signUpdateYml fails clearly without latest.yml or with a bad private key', () => {
  const pair = keyPair()
  assert.throws(() => signUpdateYml({ distDir: tmpDir, privateKeyPem: pair.privatePem }), /missing .*latest\.yml/)

  writeSignableDist()
  assert.throws(() => signUpdateYml({ distDir: tmpDir, privateKeyPem: 'not a key' }), /UPDATE_SIGNING_PRIVATE_KEY/)
  assert.throws(() => signUpdateYml({ distDir: tmpDir, privateKeyPem: '' }), /UPDATE_SIGNING_PRIVATE_KEY/)
})

test('regenerates, verifies, and signs platform-specific manifests for Linux and macOS Direct', () => {
  const pair = keyPair()
  const linuxTarball = path.join(tmpDir, 'Ferry-1.13.0-linux-x64.tar.gz')
  const linuxBytes = Buffer.from('tar-gz-linux-payload')
  fs.writeFileSync(linuxTarball, linuxBytes)

  const linuxRegen = regenerateUpdateYml({
    distDir: tmpDir,
    version: '1.13.0',
    releaseDate: '2026-12-14T00:00:00.000Z',
    artifactPath: linuxTarball,
    manifestName: 'latest-linux-x64.yml'
  })
  assert.equal(linuxRegen.artifactName, 'Ferry-1.13.0-linux-x64.tar.gz')
  assert.equal(
    verifyUpdateYml({
      distDir: tmpDir,
      expectedVersion: '1.13.0',
      artifactPath: linuxTarball,
      manifestName: 'latest-linux-x64.yml'
    }).size,
    linuxBytes.length
  )
  const linuxSig = signUpdateYml({
    distDir: tmpDir,
    privateKeyPem: pair.privatePem,
    expectedPublicKeyPem: pair.publicPem,
    manifestName: 'latest-linux-x64.yml'
  })
  assert.equal(
    crypto.verify(
      null,
      fs.readFileSync(path.join(tmpDir, 'latest-linux-x64.yml')),
      pair.publicKey,
      Buffer.from(linuxSig.signature, 'base64url')
    ),
    true
  )

  const macDmg = path.join(tmpDir, 'Ferry-1.13.0-arm64.dmg')
  const macBytes = Buffer.from('dmg-arm64-payload')
  fs.writeFileSync(macDmg, macBytes)
  regenerateUpdateYml({
    distDir: tmpDir,
    version: '1.13.0',
    releaseDate: '2026-12-14T00:00:00.000Z',
    artifactPath: macDmg,
    manifestName: 'latest-mac-arm64.yml'
  })
  assert.equal(
    verifyUpdateYml({
      distDir: tmpDir,
      expectedVersion: '1.13.0',
      artifactPath: macDmg,
      manifestName: 'latest-mac-arm64.yml'
    }).size,
    macBytes.length
  )
})
