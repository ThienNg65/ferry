import type { DirectorySizeResult } from '../../shared/contract'
import { SshError } from '../ssh/errors'
import type { RemoteShell } from '../ssh/RemoteShell'
import { buildPosixShCommand } from '../ssh/shellEscape'

const DU_TIMEOUT_MS = 30_000

export function parseDuBytesOutput(stdout: string): number | null {
  const firstLine = stdout.trim().split(/\r?\n/)[0]?.trim()
  if (!firstLine) return null
  const match = /^(\d+)\s+/.exec(firstLine)
  if (!match) return null
  const value = Number(match[1])
  return Number.isFinite(value) && value >= 0 ? value : null
}

export function parseDuKilobytesOutput(stdout: string): number | null {
  const kb = parseDuBytesOutput(stdout)
  return kb === null ? null : kb * 1024
}

export async function calculateDirectorySizeViaSftp(
  shell: RemoteShell,
  dirPath: string,
  signal?: AbortSignal
): Promise<DirectorySizeResult> {
  const checkAborted = (): void => {
    if (signal?.aborted) {
      throw new SshError('CANCELLED', 'Directory size calculation cancelled')
    }
  }

  let totalBytes = 0
  let fileCount = 0
  let dirCount = 0
  const queue: string[] = [dirPath.length > 1 ? dirPath.replace(/\/+$/, '') : dirPath]

  while (queue.length > 0) {
    checkAborted()
    const current = queue.shift()!
    const entries = await shell.readdir(current)
    checkAborted()
    for (const entry of entries) {
      checkAborted()
      if (entry.filename === '.' || entry.filename === '..') continue
      if (entry.isSymlink) continue
      if (!entry.filename || entry.filename.includes('/') || entry.filename.includes('\\')) continue
      if (entry.isDirectory) {
        dirCount += 1
        const nextPath = current === '/' ? `/${entry.filename}` : `${current}/${entry.filename}`
        queue.push(nextPath)
      } else {
        fileCount += 1
        totalBytes += entry.size
      }
    }
  }

  return { totalBytes, fileCount, dirCount, method: 'sftp' }
}

export async function calculateRemoteDirectorySize(
  shell: RemoteShell,
  dirPath: string,
  signal?: AbortSignal
): Promise<DirectorySizeResult> {
  if (signal?.aborted) {
    throw new SshError('CANCELLED', 'Directory size calculation cancelled')
  }
  const cleanPath = dirPath.trim() || '/'

  try {
    const duBytes = await shell.exec(buildPosixShCommand('du -sb -- "$target" 2>/dev/null', { target: cleanPath }), {
      timeoutMs: DU_TIMEOUT_MS,
      signal
    })
    if (duBytes.code === 0) {
      const totalBytes = parseDuBytesOutput(duBytes.stdout)
      if (totalBytes !== null) {
        const counts = await countRemoteEntriesViaExec(shell, cleanPath, signal)
        return { totalBytes, ...counts, method: 'du' }
      }
    }
  } catch (e) {
    if (e instanceof SshError && e.code === 'CANCELLED') throw e
  }

  try {
    const duKb = await shell.exec(buildPosixShCommand('du -sk -- "$target" 2>/dev/null', { target: cleanPath }), {
      timeoutMs: DU_TIMEOUT_MS,
      signal
    })
    if (duKb.code === 0) {
      const totalBytes = parseDuKilobytesOutput(duKb.stdout)
      if (totalBytes !== null) {
        const counts = await countRemoteEntriesViaExec(shell, cleanPath, signal)
        return { totalBytes, ...counts, method: 'du' }
      }
    }
  } catch (e) {
    if (e instanceof SshError && e.code === 'CANCELLED') throw e
  }

  return calculateDirectorySizeViaSftp(shell, cleanPath, signal)
}

async function countRemoteEntriesViaExec(
  shell: RemoteShell,
  dirPath: string,
  signal?: AbortSignal
): Promise<{ fileCount: number; dirCount: number }> {
  try {
    const res = await shell.exec(
      buildPosixShCommand(
        'find "$target" -mindepth 1 \\( -type d -printf "d\\n" -o -type f -printf "f\\n" \\) 2>/dev/null | awk "$program"',
        { target: dirPath, program: '{c[$1]++} END {print c["f"]+0, c["d"]+0}' }
      ),
      { timeoutMs: DU_TIMEOUT_MS, signal }
    )
    if (res.code === 0 && res.stdout.trim()) {
      const parts = res.stdout.trim().split(/\s+/)
      const fileCount = Number(parts[0])
      const dirCount = Number(parts[1])
      if (Number.isFinite(fileCount) && Number.isFinite(dirCount)) {
        return { fileCount, dirCount }
      }
    }
  } catch (e) {
    if (e instanceof SshError && e.code === 'CANCELLED') throw e
  }
  return { fileCount: 0, dirCount: 0 }
}
