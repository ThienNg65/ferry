import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'crypto'
import { execFileSync } from 'child_process'
import { readFileSync } from 'fs'

vi.mock('child_process', () => ({ execFileSync: vi.fn() }))
vi.mock('fs', () => ({ readFileSync: vi.fn() }))
vi.mock('os', () => ({
  hostname: vi.fn(() => 'fallback-host'),
  userInfo: vi.fn(() => ({ username: 'fallback-user' }))
}))

const execFile = vi.mocked(execFileSync)
const readFile = vi.mocked(readFileSync)

async function loadHash(platform: NodeJS.Platform): Promise<string> {
  const processMock = Object.create(process)
  Object.defineProperty(processMock, 'platform', { value: platform })
  vi.stubGlobal('process', processMock)
  vi.resetModules()
  const module = await import('./machineId')
  return module.getMachineHash()
}

function expectedHash(id: string): string {
  return createHash('sha256').update(`ferry:machine:v1:${id}`).digest('hex')
}

describe('getMachineHash', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  it('uses the macOS IOPlatformUUID', async () => {
    execFile.mockReturnValueOnce('  "IOPlatformUUID" = "mac-machine-id"\n' as never)

    await expect(loadHash('darwin')).resolves.toBe(expectedHash('mac-machine-id'))
    expect(execFile).toHaveBeenCalledWith('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], expect.objectContaining({
      encoding: 'utf8',
      timeout: 5000
    }))
  })

  it('uses the Linux machine-id', async () => {
    readFile.mockReturnValueOnce('linux-machine-id\n' as never)

    await expect(loadHash('linux')).resolves.toBe(expectedHash('linux-machine-id'))
    expect(readFile).toHaveBeenCalledWith('/etc/machine-id', 'utf8')
  })

  it('falls back to the DBus machine-id when the primary file is unavailable', async () => {
    readFile.mockImplementationOnce(() => { throw new Error('missing') })
    readFile.mockReturnValueOnce('dbus-machine-id\n' as never)

    await expect(loadHash('linux')).resolves.toBe(expectedHash('dbus-machine-id'))
    expect(readFile).toHaveBeenNthCalledWith(2, '/var/lib/dbus/machine-id', 'utf8')
  })

  it('uses hostname and username only when the OS identifier is unavailable', async () => {
    readFile.mockImplementation(() => { throw new Error('missing') })

    await expect(loadHash('linux')).resolves.toBe(expectedHash('fallback-host:fallback-user'))
  })

  it('falls back when the macOS identifier cannot be read', async () => {
    execFile.mockImplementation(() => { throw new Error('ioreg unavailable') })

    await expect(loadHash('darwin')).resolves.toBe(expectedHash('fallback-host:fallback-user'))
  })
})
