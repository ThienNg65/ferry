import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateFlatpakManifest, renderFlatpakManifest } from '../../scripts/generate-flatpak-manifest.mjs'

const X64_HASH = 'a'.repeat(64)
const ARM64_HASH = 'B'.repeat(64)

test('renders multi-arch Flathub manifest with .packaged marker', () => {
  const manifest = renderFlatpakManifest({
    version: '1.14.0',
    x64Sha256: X64_HASH,
    arm64Sha256: ARM64_HASH
  })
  assert.match(manifest, /^id: com\.ferryssh\.Ferry/m)
  assert.match(manifest, /only-arches:\n\s+- x86_64/)
  assert.match(manifest, /only-arches:\n\s+- aarch64/)
  assert.match(manifest, /https:\/\/github\.com\/ThienNg65\/ferry-release\/releases\/download\/ferry-v1\.14\.0\/Ferry-1\.14\.0-linux-x64\.tar\.gz/)
  assert.match(manifest, /https:\/\/github\.com\/ThienNg65\/ferry-release\/releases\/download\/ferry-v1\.14\.0\/Ferry-1\.14\.0-linux-arm64\.tar\.gz/)
  assert.match(manifest, new RegExp(`sha256: ${'b'.repeat(64)}`))
  assert.match(manifest, /\/app\/lib\/ferry\/\.packaged/)
  assert.match(manifest, /com\.ferryssh\.Ferry\.desktop/)
  assert.match(manifest, /com\.ferryssh\.Ferry\.metainfo\.xml/)
  assert.match(manifest, /com\.ferryssh\.Ferry\.png/)
})

test('rejects invalid version or SHA-256 hashes', () => {
  assert.throws(
    () => renderFlatpakManifest({ version: '1.14.0-rc.1', x64Sha256: X64_HASH, arm64Sha256: ARM64_HASH }),
    /stable numeric release/
  )
  assert.throws(
    () => renderFlatpakManifest({ version: '1.14.0', x64Sha256: 'short', arm64Sha256: ARM64_HASH }),
    /64-character SHA-256/
  )
  assert.throws(
    () => renderFlatpakManifest({ version: '1.14.0', x64Sha256: X64_HASH, arm64Sha256: 'not-hex' }),
    /64-character SHA-256/
  )
})

test('writes Flatpak manifest to requested output file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ferry-flatpak-test-'))
  const out = join(dir, 'com.ferryssh.Ferry.yml')
  try {
    const written = await generateFlatpakManifest({
      version: '1.14.0',
      x64Sha256: X64_HASH,
      arm64Sha256: ARM64_HASH,
      outputPath: out
    })
    assert.equal(written, out)
    const content = await readFile(out, 'utf8')
    assert.match(content, /^id: com\.ferryssh\.Ferry/m)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
