import { createHash } from 'crypto'
import { execFileSync } from 'child_process'
import * as os from 'os'
import { resolveWindowsRegPath } from '../host/windowsSystemBinary'

let cached: string | null = null

function readRawMachineId(): string {
  if (process.platform === 'win32') {
    try {
      const out = execFileSync(
        resolveWindowsRegPath(),
        ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'],
        { encoding: 'utf8', windowsHide: true, timeout: 5000 }
      )
      const match = /MachineGuid\s+REG_SZ\s+(\S+)/i.exec(out)
      if (match) return match[1]
    } catch {
      // fall through to the hostname-based fallback
    }
  }
  // shortcut: non-Windows / registry failure uses a weaker, rename-sensitive id (accepted trade-off A3).
  return `${os.hostname()}:${os.userInfo().username}`
}

/** Lowercase-hex SHA-256 of a salted machine id. A stable per-device identifier; the raw id never leaves the PC. */
export function getMachineHash(): string {
  if (!cached) {
    cached = createHash('sha256').update(`ferry:machine:v1:${readRawMachineId()}`).digest('hex')
  }
  return cached
}
