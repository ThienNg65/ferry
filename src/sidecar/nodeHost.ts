import { spawn } from 'child_process'
import { existsSync, readFileSync } from 'fs'
import * as path from 'path'
import type { Host } from '../main/host/host'
import { createSecretBox } from '../main/host/secretBox'
import { encodeLine, type WriteLine } from './protocol'

declare const __FERRY_APP_VERSION__: string | undefined

function readFallbackPackageVersion(): string {
  if (typeof __FERRY_APP_VERSION__ === 'string' && __FERRY_APP_VERSION__.length > 0) {
    return __FERRY_APP_VERSION__
  }
  try {
    const pkgPath = path.resolve(__dirname, '..', '..', 'package.json')
    const parsed = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: string }
    if (parsed.version) return String(parsed.version)
  } catch {
    // ignore in tests where __dirname layout differs
  }
  return '0.0.0'
}

export const BUNDLED_APP_VERSION = readFallbackPackageVersion()

export function createNodeHost(
  key: Buffer,
  dataDir: string,
  write: WriteLine,
  pickOpenFile: Host['pickOpenFile'] = async () => null,
  broadcast: Host['broadcast'] = (channel, payload) => write(encodeLine({ event: channel, payload }))
): Host {
  const box = createSecretBox(key)
  return {
    broadcast,
    isEncryptionAvailable: () => true,
    encrypt: (plaintext) => box.encrypt(plaintext),
    decrypt: (ciphertext) => box.decrypt(ciphertext),
    dataDir,
    isPackaged: process.argv.includes('--nl-mode') || process.env['FERRY_PACKAGED'] === '1',
    appVersion: process.env['FERRY_APP_VERSION'] || BUNDLED_APP_VERSION,
    openPath: async (p) => {
      const resolved = path.resolve(p)
      if (!existsSync(resolved)) {
        return `Could not open ${p}: not found`
      }
      const [cmd, args] =
        process.platform === 'win32'
          ? ['explorer.exe', [resolved]]
          : process.platform === 'darwin'
            ? ['open', ['--', resolved]]
            : ['xdg-open', [resolved]]
      return new Promise<string>((resolve) => {
        const child = spawn(cmd, args, { detached: true, stdio: 'ignore' })
        let settled = false
        child.once('error', (err) => {
          if (settled) return
          settled = true
          resolve(`Could not open ${p}: ${err.message}`)
        })
        child.once('spawn', () => {
          if (settled) return
          settled = true
          child.unref()
          resolve('')
        })
      })
    },
    pickOpenFile
  }
}
