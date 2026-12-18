import { describe, expect, it, vi } from 'vitest'
import type { RemoteShell, SftpEntry } from '../ssh/RemoteShell'
import { SshError } from '../ssh/errors'
import { expectPosixShSafe, HOSTILE_VALUES } from '../ssh/posixShInvariant.testUtil'
import {
  calculateDirectorySizeViaSftp,
  calculateRemoteDirectorySize,
  parseDuBytesOutput,
  parseDuKilobytesOutput
} from './directorySize'

function sftpEntry(filename: string, isDirectory: boolean, size = 0, isSymlink = false): SftpEntry {
  return {
    filename,
    longname: filename,
    isDirectory,
    isSymlink,
    size,
    mtimeMs: 1000,
    permissions: '0755'
  }
}

describe('du output parsing', () => {
  it('parses du -sb byte totals', () => {
    expect(parseDuBytesOutput('4096\t/var/log\n')).toBe(4096)
    expect(parseDuBytesOutput('0 /empty')).toBe(0)
    expect(parseDuBytesOutput('invalid')).toBeNull()
  })

  it('parses du -sk kilobyte totals', () => {
    expect(parseDuKilobytesOutput('12\t/var/log\n')).toBe(12 * 1024)
    expect(parseDuKilobytesOutput('')).toBeNull()
  })
})

describe('calculateDirectorySizeViaSftp', () => {
  it('sums file sizes recursively while skipping symlinks', async () => {
    const shell = {
      readdir: vi.fn(async (dir: string) => {
        if (dir === '/data') {
          return [
            sftpEntry('a.txt', false, 100),
            sftpEntry('sub', true, 0),
            sftpEntry('link-dir', true, 0, true),
            sftpEntry('link-file', false, 999, true)
          ]
        }
        if (dir === '/data/sub') {
          return [sftpEntry('b.bin', false, 250)]
        }
        return []
      })
    } as unknown as RemoteShell

    await expect(calculateDirectorySizeViaSftp(shell, '/data')).resolves.toEqual({
      totalBytes: 350,
      fileCount: 2,
      dirCount: 1,
      method: 'sftp'
    })
  })

  it('aborts cleanly when signal is cancelled', async () => {
    const controller = new AbortController()
    const shell = {
      readdir: vi.fn(async () => {
        controller.abort()
        return [sftpEntry('sub', true, 0)]
      })
    } as unknown as RemoteShell

    await expect(calculateDirectorySizeViaSftp(shell, '/data', controller.signal)).rejects.toMatchObject({
      code: 'CANCELLED'
    })
  })
})

describe('calculateRemoteDirectorySize', () => {
  it('uses du -sb when available and falls back to du -sk then SFTP', async () => {
    const execMock = vi.fn(async (cmd: string) => {
      if (cmd.includes('du -sb')) return { stdout: '2048\t/srv\n', stderr: '', code: 0 }
      return { stdout: '3 1\n', stderr: '', code: 0 }
    })
    const execShell = {
      exec: execMock
    } as unknown as RemoteShell

    await expect(calculateRemoteDirectorySize(execShell, '/srv')).resolves.toEqual({
      totalBytes: 2048,
      fileCount: 3,
      dirCount: 1,
      method: 'du'
    })

    const findCall = execMock.mock.calls.find(([cmd]) => cmd.includes('find '))
    expect(findCall?.[0]).toContain('\\(')
    expect(findCall?.[0]).toContain('\\)')
    expect(findCall?.[0]).toContain('\\n')

    const fallbackShell = {
      exec: vi.fn(async () => {
        throw new SshError('SSH_EXEC', 'exec disabled')
      }),
      readdir: vi.fn(async () => [sftpEntry('only.txt', false, 42)])
    } as unknown as RemoteShell

    await expect(calculateRemoteDirectorySize(fallbackShell, '/srv')).resolves.toEqual({
      totalBytes: 42,
      fileCount: 1,
      dirCount: 0,
      method: 'sftp'
    })
  })

  it.each(HOSTILE_VALUES)('runs du, du -sk and find under /bin/sh for the hostile path %j', async (hostile) => {
    const commands: string[] = []
    const shell = {
      exec: vi.fn(async (cmd: string) => {
        commands.push(cmd)
        if (cmd.includes('du -sb')) return { stdout: '', stderr: '', code: 1 }
        if (cmd.includes('du -sk')) return { stdout: '4\t/x\n', stderr: '', code: 0 }
        return { stdout: '2 1\n', stderr: '', code: 0 }
      })
    } as unknown as RemoteShell

    await calculateRemoteDirectorySize(shell, hostile)

    expect(commands).toHaveLength(3)
    expect(commands[0]).toContain('du -sb -- "$target"')
    expect(commands[1]).toContain('du -sk -- "$target"')
    expect(commands[2]).toContain('find "$target" -mindepth 1')
    for (const cmd of commands) {
      expectPosixShSafe(cmd, [hostile.trim()])
    }
  })
})
