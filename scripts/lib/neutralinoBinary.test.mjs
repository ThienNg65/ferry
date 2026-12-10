import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { assertNeutralinoBinary, NEUTRALINO_BINARY_SHA256 } from './neutralinoBinary.mjs'

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')

function binary(bytes) {
  const file = join(mkdtempSync(join(tmpdir(), 'nl-bin-')), 'neutralino-win_x64.exe')
  writeFileSync(file, bytes)
  return file
}

describe('assertNeutralinoBinary', () => {
  it('accepts a binary whose hash matches the pinned version', () => {
    const file = binary('genuine')
    expect(assertNeutralinoBinary({ file, version: '6.10.0', hashes: { '6.10.0': sha('genuine') } })).toBe(sha('genuine'))
  })

  it('rejects a binary that was swapped or corrupted', () => {
    const file = binary('tampered')
    expect(() => assertNeutralinoBinary({ file, version: '6.10.0', hashes: { '6.10.0': sha('genuine') } })).toThrow(
      /does not match the pinned SHA-256/
    )
  })

  it('rejects a version that has no pinned hash so a bump is deliberate', () => {
    const file = binary('genuine')
    expect(() => assertNeutralinoBinary({ file, version: '7.0.0', hashes: { '6.10.0': sha('genuine') } })).toThrow(
      /no pinned SHA-256 for Neutralino 7\.0\.0/
    )
  })

  it('rejects a missing binary', () => {
    expect(() => assertNeutralinoBinary({ file: join(tmpdir(), 'nl-missing', 'x.exe'), version: '6.10.0', hashes: { '6.10.0': 'a' } })).toThrow(
      /not found/
    )
  })

  it('ships a pinned hash for the version neutralino.config.json asks for', async () => {
    const { readFileSync } = await import('node:fs')
    const config = JSON.parse(readFileSync(new URL('../../neutralino.config.json', import.meta.url), 'utf8'))
    expect(NEUTRALINO_BINARY_SHA256[config.cli.binaryVersion]).toMatch(/^[0-9a-f]{64}$/)
  })
})
