import type { FileEntry, FileListResult } from '../../shared/contract'
import { buildPosixShCommand } from '../ssh/shellEscape'

const PYTHON_DIR_SCRIPT = `import json, os, sys
p = os.path.realpath(sys.argv[1])
entries = []
try:
  with os.scandir(p) as it:
    for e in it:
      try:
        is_sym = e.is_symlink()
        try:
          st = e.stat(follow_symlinks=True) if is_sym else e.stat(follow_symlinks=False)
        except OSError:
          st = e.stat(follow_symlinks=False)
        try:
          is_dir = e.is_dir(follow_symlinks=True) if is_sym else e.is_dir()
        except OSError:
          is_dir = False
        target = os.readlink(e.path) if is_sym else None
        broken = is_sym and not os.path.exists(e.path)
        mtime = int(st.st_mtime * 1000)
        mode = oct(st.st_mode & 0o7777)[2:].zfill(4)
        entries.append({
          'name': e.name,
          'path': os.path.join(p, e.name),
          'isDir': is_dir,
          'size': 0 if is_dir else st.st_size,
          'mtimeMs': mtime if mtime > 0 else 0,
          'permissions': mode,
          'isSymlink': is_sym,
          'symlinkTarget': target,
          'symlinkBroken': broken
        })
      except OSError:
        sys.exit(3)
  print('FERRY_LIST_JSON:' + json.dumps({'path': p, 'entries': entries}))
except Exception:
  sys.exit(2)
`

export function buildRemoteListCommand(targetPath: string): string {
  return buildPosixShCommand('python3 -c "$script" "$target"', {
    script: PYTHON_DIR_SCRIPT,
    target: targetPath
  })
}

interface RawExecEntry {
  name: string
  path?: string
  isDir: boolean
  size?: number
  mtimeMs?: number
  permissions?: string
  isSymlink?: boolean
  symlinkTarget?: string | null
  symlinkBroken?: boolean
}

interface RawExecOutput {
  path: string
  entries: RawExecEntry[]
}

export function parseRemoteListOutput(stdout: string): FileListResult | null {
  const marker = 'FERRY_LIST_JSON:'
  const markerIndex = stdout.lastIndexOf(marker)
  if (markerIndex === -1) return null

  const payload = stdout.slice(markerIndex + marker.length).trim()
  const jsonLine = payload.split(/\r?\n/, 1)[0]

  try {
    const parsed = JSON.parse(jsonLine) as Partial<RawExecOutput>
    if (typeof parsed.path !== 'string' || !parsed.path.startsWith('/') || parsed.path.includes('\0') || !Array.isArray(parsed.entries)) {
      return null
    }

    const entries: FileEntry[] = []
    for (const item of parsed.entries) {
      if (!item || typeof item.name !== 'string' || !item.name || item.name === '.' || item.name === '..' || /[\/\\\0]/.test(item.name)) {
        continue
      }
      const mtimeMs = typeof item.mtimeMs === 'number' && item.mtimeMs > 0 ? item.mtimeMs : 0
      entries.push({
        name: item.name,
        path: parsed.path === '/' ? `/${item.name}` : `${parsed.path.replace(/\/$/, '')}/${item.name}`,
        isDir: Boolean(item.isDir),
        size: typeof item.size === 'number' ? item.size : 0,
        modifiedAt: mtimeMs > 0 ? new Date(mtimeMs).toISOString() : null,
        permissions: typeof item.permissions === 'string' ? item.permissions : undefined,
        isSymlink: Boolean(item.isSymlink),
        symlinkTarget: typeof item.symlinkTarget === 'string' ? item.symlinkTarget : undefined,
        symlinkBroken: item.symlinkBroken ? true : undefined
      })
    }

    return {
      path: parsed.path,
      entries
    }
  } catch {
    return null
  }
}
