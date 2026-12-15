import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'

export const NEUTRALINO_BINARY_SHA256 = {
  '6.10.0': '1b3f87c0dd1b53015f8b33aae17ea2fa806cceba18afe2737b9f522438ed043d'
}

export function assertNeutralinoBinary({ file, version, hashes = NEUTRALINO_BINARY_SHA256 }) {
  const pinned = hashes[version]
  if (!pinned) {
    throw new Error(
      `There is no pinned SHA-256 for Neutralino ${version}. Add the hash of a verified bin/neutralino-win_x64.exe to NEUTRALINO_BINARY_SHA256 in scripts/lib/neutralinoBinary.mjs.`
    )
  }
  if (!existsSync(file)) throw new Error(`Neutralino binary not found: ${file}`)
  const actual = createHash('sha256').update(readFileSync(file)).digest('hex')
  if (actual !== pinned) {
    throw new Error(
      `${file} (SHA-256 ${actual}) does not match the pinned SHA-256 for Neutralino ${version} (${pinned}). Refusing to package an unverified runtime.`
    )
  }
  return actual
}
