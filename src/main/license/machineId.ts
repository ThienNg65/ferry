import { createHash } from 'crypto'
import { execFileSync } from 'child_process'
import { readFileSync } from 'fs'
import * as os from 'os'
import { resolveWindowsRegPath } from '../host/windowsSystemBinary'

let cached: string | null = null

function readLinuxMachineId(): string | null {
  for (const path of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
    try {
      const id = readFileSync(path, 'utf8').trim()
      if (id) return id
    } catch {
    }
  }
  return null
}

function readMacMachineId(): string | null {
  try {
    const output = execFileSync('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], {
      encoding: 'utf8',
      timeout: 5000
    })
    const match = /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(output)
    return match?.[1] || null
  } catch {
    return null
  }
}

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
    }
  }

  if (process.platform === 'darwin') {
    const id = readMacMachineId()
    if (id) return id
  }

  if (process.platform === 'linux') {
    const id = readLinuxMachineId()
    if (id) return id
  }

  return `${os.hostname()}:${os.userInfo().username}`
}

export function getMachineHash(): string {
  if (!cached) {
    cached = createHash('sha256').update(`ferry:machine:v1:${readRawMachineId()}`).digest('hex')
  }
  return cached
}
