import { IpcError } from '../api'

export type SyncPathStyle = 'posix' | 'windows' | 'unc'

export interface ParsedSyncPath {
  style: SyncPathStyle
  root: string
  segments: string[]
}

export interface RelativeMove {
  kind: 'relative'
  upCount: number
  downSegments: string[]
}

export type RelativeMoveResult =
  | { kind: 'same' }
  | { kind: 'unrelated' }
  | RelativeMove

export type ApplyMoveResult =
  | { kind: 'ok'; targetPath: string }
  | { kind: 'out-of-bounds' }
  | { kind: 'invalid' }

function normalizeSegments(rawParts: string[]): string[] | null {
  const segments: string[] = []
  for (const part of rawParts) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (segments.length === 0) return null
      segments.pop()
      continue
    }
    segments.push(part)
  }
  return segments
}

export function parseSyncPath(rawPath: string): ParsedSyncPath | null {
  const trimmed = rawPath.trim()
  if (!trimmed) return null

  const uncMatch = /^\\\\([^\\/]+)[\\/]([^\\/]+)(?:[\\/](.*))?$/.exec(trimmed)
  if (uncMatch) {
    const rest = uncMatch[3] ?? ''
    const segments = normalizeSegments(rest.split(/[\\/]+/))
    if (!segments) return null
    return {
      style: 'unc',
      root: `\\\\${uncMatch[1]}\\${uncMatch[2]}`,
      segments
    }
  }

  const winMatch = /^([A-Za-z]):(?:[\\/](.*))?$/.exec(trimmed)
  if (winMatch) {
    const rest = winMatch[2] ?? ''
    const segments = normalizeSegments(rest.split(/[\\/]+/))
    if (!segments) return null
    return {
      style: 'windows',
      root: `${winMatch[1]}:\\`,
      segments
    }
  }

  if (trimmed.startsWith('/')) {
    const segments = normalizeSegments(trimmed.slice(1).split(/\/+/))
    if (!segments) return null
    return {
      style: 'posix',
      root: '/',
      segments
    }
  }

  return null
}

export function formatSyncPath(base: ParsedSyncPath, segments: string[]): string {
  if (base.style === 'posix') {
    return segments.length === 0 ? '/' : `/${segments.join('/')}`
  }
  if (base.style === 'windows') {
    return segments.length === 0 ? base.root : `${base.root}${segments.join('\\')}`
  }
  return segments.length === 0 ? base.root : `${base.root}\\${segments.join('\\')}`
}

function segmentsMatch(a: string, b: string, caseInsensitive: boolean): boolean {
  return caseInsensitive ? a.toLowerCase() === b.toLowerCase() : a === b
}

export function computeRelativeMove(fromPath: string, toPath: string): RelativeMoveResult {
  const from = parseSyncPath(fromPath)
  const to = parseSyncPath(toPath)
  if (!from || !to) return { kind: 'unrelated' }
  if (from.style !== to.style) return { kind: 'unrelated' }

  const caseInsensitive = from.style !== 'posix'
  if (!segmentsMatch(from.root, to.root, caseInsensitive)) {
    return { kind: 'unrelated' }
  }

  let common = 0
  const limit = Math.min(from.segments.length, to.segments.length)
  while (common < limit && segmentsMatch(from.segments[common], to.segments[common], caseInsensitive)) {
    common += 1
  }

  const upCount = from.segments.length - common
  const downSegments = to.segments.slice(common)

  if (upCount === 0 && downSegments.length === 0) {
    return { kind: 'same' }
  }
  if (common === 0 && upCount > 1 && downSegments.length > 0) {
    return { kind: 'unrelated' }
  }

  return {
    kind: 'relative',
    upCount,
    downSegments
  }
}

export function applyRelativeMove(oppositePath: string, move: RelativeMove): ApplyMoveResult {
  const opposite = parseSyncPath(oppositePath)
  if (!opposite) return { kind: 'invalid' }
  if (move.upCount < 0 || move.upCount > opposite.segments.length) {
    return { kind: 'out-of-bounds' }
  }
  for (const segment of move.downSegments) {
    if (!segment || segment === '.' || segment === '..' || segment.includes('/') || segment.includes('\\')) {
      return { kind: 'invalid' }
    }
  }
  const baseSegments = opposite.segments.slice(0, opposite.segments.length - move.upCount)
  return {
    kind: 'ok',
    targetPath: formatSyncPath(opposite, [...baseSegments, ...move.downSegments])
  }
}

export function isMissingFolderError(error: unknown): boolean {
  if (error instanceof IpcError && error.code === 'NOT_FOUND') {
    return true
  }
  const message = error instanceof Error ? error.message : String(error ?? '')
  return /\b(enoent|no such file|does not exist|not found|cannot find the path)\b/i.test(message)
}
