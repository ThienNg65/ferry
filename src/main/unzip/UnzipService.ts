import { posix as posixPath } from 'path'
import { SessionManager } from '../ssh/SessionManager'
import { SshError } from '../ssh/errors'
import { buildPosixShCommand } from '../ssh/shellEscape'
import { archiveKind, type ArchiveKind } from '../../shared/archive'
import type { UnzipResult } from '../../shared/contract'

const EXTRACT_TOOL_MISSING_SENTINEL = '__EXTRACT_TOOL_MISSING__'
const EXTRACT_UNSAFE_ARCHIVE_SENTINEL = '__EXTRACT_UNSAFE_ARCHIVE__'

function toolFor(kind: ArchiveKind): string {
  return kind === 'zip' ? 'unzip' : 'tar'
}

function validateExtractPath(rawPath: string, label: string, allowRoot: boolean): string {
  if (!rawPath || typeof rawPath !== 'string' || rawPath.includes('\0')) {
    throw new SshError('VALIDATION', `Invalid ${label}: path must be a non-empty POSIX path without NUL bytes`)
  }
  if (!rawPath.startsWith('/')) {
    throw new SshError('VALIDATION', `Invalid ${label}: path must be absolute`)
  }
  if (rawPath.split('/').some((seg) => seg === '..')) {
    throw new SshError('VALIDATION', `Invalid ${label}: path traversal ("..") is not allowed`)
  }
  const normalized = posixPath.normalize(rawPath)
  if (!allowRoot && normalized === '/') {
    throw new SshError('VALIDATION', `Invalid ${label}: refusing to extract directly into "/"`)
  }
  return normalized
}

export function buildExtractCommand(kind: ArchiveKind, archivePath: string, targetDir: string): string {
  const safeArchive = validateExtractPath(archivePath, 'archivePath', false)
  const safeTarget = validateExtractPath(targetDir, 'targetDir', false)
  const tool = toolFor(kind)

  const tarListFlag = kind === 'tar' ? 'tf' : kind === 'targz' ? 'tzf' : 'tjf'
  const tarVerboseFlag = kind === 'tar' ? 'tvf' : kind === 'targz' ? 'tzvf' : 'tjvf'
  const preflight =
    kind === 'zip'
      ? [
          'entries=$(unzip -Z1 "$archive") || exit $?',
          'printf "%s\\n" "$entries" | while IFS= read -r entry; do case "$entry" in /*|..|../*|*/..|*/../*) echo __EXTRACT_UNSAFE_ARCHIVE__ >&2; exit 126 ;; esac; done || exit $?',
          'details=$(unzip -Zl "$archive") || exit $?',
          'printf "%s\\n" "$details" | while IFS= read -r line; do case "$line" in l*) echo __EXTRACT_UNSAFE_ARCHIVE__ >&2; exit 126 ;; esac; done || exit $?'
        ].join('; ')
      : [
          `entries=$(tar -${tarListFlag} "$archive") || exit $?`,
          'printf "%s\\n" "$entries" | while IFS= read -r entry; do case "$entry" in /*|..|../*|*/..|*/../*) echo __EXTRACT_UNSAFE_ARCHIVE__ >&2; exit 126 ;; esac; done || exit $?',
          `details=$(tar -${tarVerboseFlag} "$archive") || exit $?`,
          'printf "%s\\n" "$details" | while IFS= read -r line; do case "$line" in l*|h*|*" link to "*|*" -> "*) echo __EXTRACT_UNSAFE_ARCHIVE__ >&2; exit 126 ;; esac; done || exit $?'
        ].join('; ')

  const extractCmd =
    kind === 'zip'
      ? 'unzip -qn "$archive" -d "$target"'
      : kind === 'tar'
        ? 'tar -xf "$archive" -C "$target"'
        : kind === 'targz'
          ? 'tar -xzf "$archive" -C "$target"'
          : 'tar -xjf "$archive" -C "$target"'

  const scriptBody = [
    `command -v ${tool} >/dev/null 2>&1 || { echo ${EXTRACT_TOOL_MISSING_SENTINEL} >&2; exit 127; }`,
    preflight,
    `mkdir -p -- "$target" && ${extractCmd}`
  ].join('; ')

  return buildPosixShCommand(scriptBody, { archive: safeArchive, target: safeTarget })
}

export async function extractRemote(
  sessionId: string,
  archivePath: string,
  targetDir: string,
  signal?: AbortSignal
): Promise<UnzipResult> {
  const kind = archiveKind(archivePath)
  if (!kind) {
    throw new SshError('VALIDATION', `Unsupported archive type: ${archivePath}`)
  }

  const shell = SessionManager.getInstance().shell(sessionId)
  const command = buildExtractCommand(kind, archivePath, targetDir)

  const result = await shell.exec(command, { timeoutMs: 5 * 60 * 1000, signal })

  if (result.code === 127 && result.stderr.includes(EXTRACT_TOOL_MISSING_SENTINEL)) {
    const tool = toolFor(kind)
    throw new SshError(
      'ARCHIVE_TOOL_NOT_FOUND',
      `${tool} is not installed on this server — ask your admin to install it (e.g. apt/yum install ${tool}).`
    )
  }
  if (result.code === 126 && result.stderr.includes(EXTRACT_UNSAFE_ARCHIVE_SENTINEL)) {
    throw new SshError(
      'VALIDATION',
      'Archive contains unsafe paths or symlinks and was not extracted.'
    )
  }
  if (result.code !== 0) {
    throw new SshError('SSH_EXEC', result.stderr.trim() || result.stdout.trim() || `extraction exited with code ${result.code}`)
  }

  return { stdout: result.stdout, stderr: result.stderr, exitCode: result.code }
}
