import type { FileEntry } from '@shared/contract'

export type CopyPathMode = 'full' | 'directory' | 'name' | 'sftp' | 'web'

export interface SftpTargetInfo {
  host: string
  port?: number
  username?: string
}

export interface WebMappingInfo {
  webBaseUrl?: string
  webRootPath?: string
}

export interface CopyPathOptions {
  sftp?: SftpTargetInfo
  web?: WebMappingInfo
}

function isWindowsStylePath(rawPath: string): boolean {
  return /^[A-Za-z]:[/\\]/.test(rawPath) || rawPath.startsWith('\\\\')
}

export function normalizePathForCopy(rawPath: string): string {
  const trimmed = rawPath.trim()
  if (!trimmed) return ''

  if (trimmed.startsWith('\\\\')) {
    const rest = trimmed.slice(2).replace(/[/\\]+/g, '\\').replace(/\\+$/, '')
    return rest ? `\\\\${rest}` : '\\\\'
  }

  if (/^[A-Za-z]:[/\\]?$/.test(trimmed)) {
    return `${trimmed[0]}:\\`
  }

  if (isWindowsStylePath(trimmed)) {
    const normalized = trimmed.replace(/[/\\]+/g, '\\').replace(/\\+$/, '')
    return /^[A-Za-z]:$/.test(normalized) ? `${normalized}\\` : normalized
  }

  const collapsed = trimmed.replace(/\/+/g, '/')
  if (collapsed === '/') return '/'
  return collapsed.replace(/\/+$/, '')
}

export function getContainingDirectory(rawPath: string): string {
  const normalized = normalizePathForCopy(rawPath)
  if (!normalized) return ''
  if (normalized === '/' || /^[A-Za-z]:\\$/.test(normalized) || normalized === '\\\\') {
    return normalized
  }

  const sep = normalized.includes('\\') ? '\\' : '/'
  const idx = normalized.lastIndexOf(sep)
  if (idx < 0) {
    return '.'
  }
  if (idx === 0) {
    return sep
  }
  const parent = normalized.slice(0, idx)
  if (/^[A-Za-z]:$/.test(parent)) {
    return `${parent}\\`
  }
  if (normalized.startsWith('\\\\') && !parent.slice(2).includes('\\')) {
    return normalized
  }
  return parent
}

export function getFileName(rawPath: string): string {
  const normalized = normalizePathForCopy(rawPath)
  if (!normalized) return ''
  if (normalized === '/' || /^[A-Za-z]:\\$/.test(normalized) || normalized === '\\\\') {
    return normalized
  }

  const sep = normalized.includes('\\') ? '\\' : '/'
  const idx = normalized.lastIndexOf(sep)
  return idx >= 0 ? normalized.slice(idx + 1) : normalized
}

function encodePosixPathSegments(posixPath: string): string {
  return posixPath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

export function formatSftpUri(target: SftpTargetInfo, rawPath: string): string {
  const host = target.host.trim()
  if (!host) return ''

  const normalized = normalizePathForCopy(rawPath).replace(/\\/g, '/')
  const posixPath = normalized.startsWith('/') ? normalized : `/${normalized}`
  const hostPart = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
  const userPart = target.username?.trim() ? `${encodeURIComponent(target.username.trim())}@` : ''
  const portPart = target.port && target.port !== 22 ? `:${target.port}` : ''
  const encodedPath = posixPath === '/' ? '/' : encodePosixPathSegments(posixPath)

  return `sftp://${userPart}${hostPart}${portPart}${encodedPath}`
}

export function mapRemotePathToWebUrl(
  remotePath: string,
  webBaseUrl?: string,
  webRootPath?: string
): string | null {
  const baseRaw = webBaseUrl?.trim()
  const rootRaw = webRootPath?.trim()
  if (!baseRaw || !rootRaw) return null

  let parsedBase: URL
  try {
    parsedBase = new URL(baseRaw)
  } catch {
    return null
  }
  if (parsedBase.protocol !== 'http:' && parsedBase.protocol !== 'https:') {
    return null
  }

  const normalizedBase = baseRaw.replace(/\/+$/, '')
  const normalizedRoot = normalizePathForCopy(rootRaw.replace(/\\/g, '/'))
  const normalizedTarget = normalizePathForCopy(remotePath.replace(/\\/g, '/'))
  if (!normalizedRoot.startsWith('/') || !normalizedTarget.startsWith('/')) {
    return null
  }

  const matchesRoot =
    normalizedRoot === '/' ||
    normalizedTarget === normalizedRoot ||
    normalizedTarget.startsWith(`${normalizedRoot}/`)
  if (!matchesRoot) {
    return null
  }

  const relative =
    normalizedRoot === '/'
      ? normalizedTarget.slice(1)
      : normalizedTarget.slice(normalizedRoot.length).replace(/^\/+/, '')

  if (!relative) {
    return normalizedBase
  }

  return `${normalizedBase}/${encodePosixPathSegments(relative)}`
}

export function formatCopiedPaths(
  entries: Pick<FileEntry, 'path' | 'name'>[],
  mode: CopyPathMode,
  options?: CopyPathOptions
): string | null {
  const values: string[] = []
  for (const entry of entries) {
    switch (mode) {
      case 'full': {
        const value = normalizePathForCopy(entry.path)
        if (value) values.push(value)
        break
      }
      case 'directory': {
        const value = getContainingDirectory(entry.path)
        if (value) values.push(value)
        break
      }
      case 'name': {
        const value = entry.name || getFileName(entry.path)
        if (value) values.push(value)
        break
      }
      case 'sftp': {
        if (options?.sftp?.host) {
          const value = formatSftpUri(options.sftp, entry.path)
          if (value) values.push(value)
        }
        break
      }
      case 'web': {
        const value = mapRemotePathToWebUrl(
          entry.path,
          options?.web?.webBaseUrl,
          options?.web?.webRootPath
        )
        if (value) values.push(value)
        break
      }
    }
  }

  return values.length > 0 ? values.join('\n') : null
}
