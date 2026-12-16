import { promises as fs } from 'fs'
import * as path from 'path'
import { posix as pathPosix } from 'path'
import type { SymlinkTargetInfo } from '../../shared/contract'
import { SshError } from '../ssh/errors'
import type { RemoteShell } from '../ssh/RemoteShell'

export function normalizePosixSymlinkTarget(linkPath: string, rawTarget: string): string {
  if (!linkPath || linkPath.includes('\0')) {
    throw new SshError('VALIDATION', 'Invalid symlink path')
  }
  if (!rawTarget || rawTarget.includes('\0')) {
    throw new SshError('VALIDATION', 'Invalid symlink target')
  }
  const cleanLink = linkPath.length > 1 ? linkPath.replace(/\/+$/, '') : linkPath
  const resolved = pathPosix.isAbsolute(rawTarget)
    ? pathPosix.normalize(rawTarget)
    : pathPosix.resolve(pathPosix.dirname(cleanLink), rawTarget)
  return resolved.length > 1 ? resolved.replace(/\/+$/, '') : resolved
}

export function normalizeNativeSymlinkTarget(linkPath: string, rawTarget: string): string {
  if (!linkPath || linkPath.includes('\0')) {
    throw new SshError('VALIDATION', 'Invalid symlink path')
  }
  if (!rawTarget || rawTarget.includes('\0')) {
    throw new SshError('VALIDATION', 'Invalid symlink target')
  }
  const root = path.parse(linkPath).root
  const cleanLink = linkPath.length > root.length ? linkPath.replace(/[\\/]+$/, '') : linkPath
  const resolved = path.isAbsolute(rawTarget)
    ? path.normalize(rawTarget)
    : path.resolve(path.dirname(cleanLink), rawTarget)
  const resolvedRoot = path.parse(resolved).root
  return resolved.length > resolvedRoot.length ? resolved.replace(/[\\/]+$/, '') : resolved
}

export async function resolveLocalSymlinkTarget(linkPath: string): Promise<SymlinkTargetInfo> {
  const rawTarget = await fs.readlink(linkPath).catch((e: unknown) => {
    throw new SshError('NOT_FOUND', `Cannot read symlink "${linkPath}": ${(e as Error).message}`)
  })
  const lexicalTarget = normalizeNativeSymlinkTarget(linkPath, rawTarget)
  try {
    const stats = await fs.stat(linkPath)
    const canonical = await fs.realpath(linkPath).catch(() => lexicalTarget)
    const parentPath = path.dirname(canonical) || path.parse(canonical).root
    return {
      targetPath: canonical,
      parentPath,
      isDir: stats.isDirectory(),
      broken: false
    }
  } catch {
    const parentPath = path.dirname(lexicalTarget) || path.parse(lexicalTarget).root
    return {
      targetPath: lexicalTarget,
      parentPath,
      isDir: false,
      broken: true
    }
  }
}

export async function resolveRemoteSymlinkTarget(shell: RemoteShell, linkPath: string): Promise<SymlinkTargetInfo> {
  const rawTarget = await shell.readlink(linkPath)
  const lexicalTarget = normalizePosixSymlinkTarget(linkPath, rawTarget)
  try {
    const stats = await shell.stat(linkPath)
    const canonical = await shell.realpath(linkPath).catch(() => lexicalTarget)
    const cleanCanonical = canonical.length > 1 ? canonical.replace(/\/+$/, '') : canonical
    const parentPath = pathPosix.dirname(cleanCanonical) || '/'
    return {
      targetPath: cleanCanonical,
      parentPath,
      isDir: stats.isDirectory(),
      broken: false
    }
  } catch {
    return {
      targetPath: lexicalTarget,
      parentPath: pathPosix.dirname(lexicalTarget) || '/',
      isDir: false,
      broken: true
    }
  }
}
