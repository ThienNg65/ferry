import { randomUUID } from 'crypto'
import { promises as fs, watch, type FSWatcher } from 'fs'
import * as path from 'path'
import { host } from '../host/host'
import { logSecurityEvent } from '../host/securityLog'
import { SessionManager } from '../ssh/SessionManager'
import { OperationRegistry } from '../operations/OperationRegistry'
import {
  downloadForEdit,
  downloadForEditSudo,
  statRemoteForEdit,
  statRemoteSudo,
  uploadForEdit,
  uploadForEditSudo,
  type RemoteEditStatResult
} from '../fs/RemoteFsService'
import { SshError } from '../ssh/errors'
import { EVENT_CHANNELS, type EditEvent, type OpenEditSnapshot } from '../../shared/contract'

const WINDOWS_RESERVED_NAME_RE = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)/i

const UNSAFE_OPEN_EXTENSIONS = new Set([
  '.exe', '.com', '.bat', '.cmd', '.msc', '.wsh',
  '.hta', '.lnk', '.url', '.scr', '.js', '.jse', '.vbs', '.vbe', '.wsf', '.ps1', '.msi', '.msp', '.cpl', '.reg', '.jar',
  '.command', '.tool', '.terminal', '.app', '.pkg', '.mpkg', '.dmg', '.workflow', '.scpt', '.scptd', '.applescript',
  '.desktop', '.appimage', '.deb', '.rpm', '.sh', '.zsh', '.bash', '.fish', '.run'
])

/** True when the OS default verb for this file would run code, so it must not be opened from a remote download. */
export function isUnsafeToOpenExternally(filePath: string, pathExt: string | undefined = process.env.PATHEXT): boolean {
  const ext = path.extname(filePath).toLowerCase()
  if (!ext) return false
  return UNSAFE_OPEN_EXTENSIONS.has(ext) || (pathExt ?? '').toLowerCase().split(';').includes(ext)
}

const EXECUTABLE_EXTERNAL_OPEN_MESSAGE = 'Executable files open in the built-in editor only'

/** Sanitizes a remote filename for safe local temp-file creation (strips POSIX/Windows separators, traversal, and reserved/control chars). */
export function sanitizeEditFilename(remotePath: string): string {
  const raw = remotePath.split(/[/\\]/).filter(Boolean).pop() ?? 'file'
  const cleaned = raw.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').trim()
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'file'
  }
  return WINDOWS_RESERVED_NAME_RE.test(cleaned) ? `_${cleaned}` : cleaned
}

function sanitizeSessionSegment(sessionId: string): string {
  const cleaned = sessionId.replace(/[^A-Za-z0-9_-]/g, '')
  if (!cleaned) {
    throw new SshError('VALIDATION', 'Invalid sessionId for edit session')
  }
  return cleaned
}

/** Debounce window after the last file-change before re-uploading — many editors write-then-rename on save, firing several raw fs events per save. */
const REUPLOAD_DEBOUNCE_MS = 450

function localRevision(stats: { mtimeMs: number; ctimeMs: number; size: number; ino: number }): string {
  return `${stats.mtimeMs}:${stats.ctimeMs}:${stats.size}:${stats.ino}`
}

/** Default TTL (7 days) before reaping unsynced orphan crash-recovery directories. */
const ORPHAN_UNSYNCED_TTL_MS = 7 * 24 * 60 * 60 * 1000

interface EditTempMeta {
  pid: number
  synced: boolean
  updatedAt: number
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  if (pid === process.pid) return true
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

interface EditEntry {
  editId: string
  sessionId: string
  remotePath: string
  localTempPath: string
  watcher: FSWatcher | null
  debounceTimer: ReturnType<typeof setTimeout> | null
  /** File metadata from the initial download or the most recent successful upload. */
  lastSyncedRevision: string
  remoteStamp: { mtimeMs: number; size: number } | 'unknown' | null
  conflict: boolean
  conflictRevision: number
  /** True once the underlying SSH session has closed — the watcher is stopped but the temp file is kept. */
  sessionClosed: boolean
  viaSudo: boolean
  uploading: boolean
  pendingReupload: boolean
  pendingForce: boolean
}

/**
 * EditSessionManager — "open a remote file in your OS's default editor and
 * sync it back on save," modeled on TailManager's per-id registry/lifecycle
 * shape. An edit session is long-lived (stays open across many saves, not
 * one-shot) and is torn down only when the app quits or the file is
 * explicitly closed — a dropped SSH session stops syncing but never deletes
 * the user's in-progress edit.
 */
export class EditSessionManager {
  private static instance: EditSessionManager | null = null
  private readonly edits = new Map<string, EditEntry>()
  private readonly pendingOpens = new Map<
    string,
    {
      sessionId: string
      controller: AbortController
      promise: Promise<{ editId: string; localTempPath: string }>
    }
  >()

  static getInstance(): EditSessionManager {
    if (EditSessionManager.instance === null) {
      EditSessionManager.instance = new EditSessionManager()
    }
    return EditSessionManager.instance
  }

  private broadcast(evt: EditEvent): void {
    host().broadcast(EVENT_CHANNELS.editEvent, evt)
  }

  /** Opens a LOCAL file directly in the OS default app — the local file already is the source of truth, so no temp copy or watcher is needed. */
  async openLocal(localPath: string): Promise<void> {
    const result = await host().openPath(localPath)
    if (result) {
      throw new SshError('UNKNOWN', `Could not open "${localPath}": ${result}`)
    }
  }

  private async openTempExternally(localTempPath: string): Promise<void> {
    if (isUnsafeToOpenExternally(localTempPath)) {
      throw new SshError('VALIDATION', EXECUTABLE_EXTERNAL_OPEN_MESSAGE)
    }
    const result = await host().openPath(localTempPath)
    if (result) {
      throw new SshError('UNKNOWN', `Could not open "${localTempPath}": ${result}`)
    }
  }

  private getEditTempRoot(): string {
    return path.join(host().dataDir, 'edit-sessions')
  }

  private async ensurePrivateDir(dirPath: string): Promise<void> {
    await fs.mkdir(dirPath, { recursive: true, mode: 0o700 })
    const info = await fs.lstat(dirPath)
    if (info.isSymbolicLink() || !info.isDirectory()) {
      logSecurityEvent('edit.unsafe_temp_root', { dirPath })
      throw new SshError('VALIDATION', `Unsafe edit temp directory: ${dirPath}`)
    }
    if (process.platform !== 'win32') {
      await fs.chmod(dirPath, 0o700).catch(() => undefined)
    }
  }

  private async writeTempMeta(tempDir: string, synced: boolean): Promise<void> {
    const meta: EditTempMeta = { pid: process.pid, synced, updatedAt: Date.now() }
    await fs.writeFile(`${tempDir}.meta.json`, JSON.stringify(meta), { mode: 0o600 }).catch(() => undefined)
  }

  private async removeTempDir(tempDir: string): Promise<void> {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
    await fs.unlink(`${tempDir}.meta.json`).catch(() => undefined)
  }

  /** Opens a REMOTE file: downloads it in full to a temp path, opens it in the OS default app (unless builtin is true), then watches it and re-uploads on every save. */
  async openRemote(sessionId: string, remotePath: string, builtin: boolean = false, viaSudo: boolean = false): Promise<{ editId: string; localTempPath: string }> {
    if (!builtin && isUnsafeToOpenExternally(sanitizeEditFilename(remotePath))) {
      throw new SshError('VALIDATION', EXECUTABLE_EXTERNAL_OPEN_MESSAGE)
    }
    const existing = [...this.edits.values()].find((e) => e.sessionId === sessionId && e.remotePath === remotePath && e.viaSudo === viaSudo)
    if (existing) {
      if (!builtin) {
        await this.openTempExternally(existing.localTempPath)
      }
      return { editId: existing.editId, localTempPath: existing.localTempPath }
    }

    const dedupKey = `${sessionId}:${viaSudo ? '1' : '0'}:${remotePath}`
    const inflight = this.pendingOpens.get(dedupKey)
    if (inflight) {
      const opened = await inflight.promise
      if (!builtin) {
        await this.openTempExternally(opened.localTempPath)
      }
      return opened
    }

    const controller = new AbortController()
    const openPromise = (async (): Promise<{ editId: string; localTempPath: string }> => {
      if (controller.signal.aborted) {
        throw new SshError('CANCELLED', 'Edit cancelled')
      }
      const editId = randomUUID()
      const initialStat = await this.statRemote(sessionId, remotePath, viaSudo)
      if (controller.signal.aborted) {
        throw new SshError('CANCELLED', 'Edit cancelled')
      }
      if (initialStat.kind === 'error') {
        throw new SshError('SFTP', initialStat.message)
      }
      const remoteStamp = initialStat.kind === 'ok'
        ? { mtimeMs: initialStat.mtimeMs, size: initialStat.size }
        : null
      const basename = sanitizeEditFilename(remotePath)
      const safeSession = sanitizeSessionSegment(sessionId)
      const editRoot = this.getEditTempRoot()
      await this.ensurePrivateDir(editRoot)
      const sessionDir = path.join(editRoot, safeSession)
      await this.ensurePrivateDir(sessionDir)
      const tempDir = path.resolve(sessionDir, randomUUID())
      const localTempPath = path.resolve(tempDir, basename)
      if (!localTempPath.startsWith(tempDir + path.sep)) {
        logSecurityEvent('edit.path_traversal_blocked', { sessionId, remotePath })
        throw new SshError('VALIDATION', `Unsafe remote filename for edit: ${remotePath}`)
      }
      await this.ensurePrivateDir(tempDir)
      await this.writeTempMeta(tempDir, false)

      try {
        await OperationRegistry.getInstance().run(
          { kind: 'edit-download', sessionId, label: `Opening ${basename} for editing`, cancellable: true },
          async (ctx) => {
            const combined = AbortSignal.any([ctx.signal, controller.signal])
            if (viaSudo) {
              await downloadForEditSudo(sessionId, remotePath, localTempPath, combined)
              return
            }
            await downloadForEdit(
              sessionId,
              remotePath,
              localTempPath,
              (bytesTransferred) => {
                ctx.reportProgress(bytesTransferred, undefined, 'bytes')
              },
              combined
            )
          }
        )

        if (controller.signal.aborted) {
          throw new SshError('CANCELLED', 'Edit cancelled')
        }
        if (process.platform === 'win32') {
          await fs.writeFile(`${localTempPath}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => undefined)
        } else {
          await fs.chmod(localTempPath, 0o600).catch(() => undefined)
        }
        if (!builtin) {
          await this.openTempExternally(localTempPath)
        }
        if (controller.signal.aborted) {
          throw new SshError('CANCELLED', 'Edit cancelled')
        }

        const stats = await fs.stat(localTempPath)
        if (controller.signal.aborted) {
          throw new SshError('CANCELLED', 'Edit cancelled')
        }
        const entry: EditEntry = {
          editId,
          sessionId,
          remotePath,
          localTempPath,
          watcher: null,
          debounceTimer: null,
          lastSyncedRevision: localRevision(stats),
          remoteStamp,
          conflict: false,
          conflictRevision: 0,
          sessionClosed: false,
          viaSudo,
          uploading: false,
          pendingReupload: false,
          pendingForce: false
        }
        await this.writeTempMeta(tempDir, true)
        this.edits.set(editId, entry)
        this.watch(entry)

        this.broadcast({ editId, sessionId, remotePath, localTempPath, state: 'opened', viaSudo })
        return { editId, localTempPath }
      } catch (e) {
        await this.removeTempDir(tempDir)
        throw e
      }
    })()

    const pendingRecord = { sessionId, controller, promise: openPromise }
    this.pendingOpens.set(dedupKey, pendingRecord)
    try {
      return await openPromise
    } finally {
      if (this.pendingOpens.get(dedupKey) === pendingRecord) {
        this.pendingOpens.delete(dedupKey)
      }
    }
  }

  /** Public-safe snapshot of every currently open edit, for hydrating the renderer's Open Edits list on load — the `edit:event` stream alone only covers edits opened after that point. */
  async listEdits(): Promise<OpenEditSnapshot[]> {
    const result: OpenEditSnapshot[] = []
    for (const entry of this.edits.values()) {
      let dirty = false
      try {
        const stats = await fs.stat(entry.localTempPath)
        dirty = localRevision(stats) !== entry.lastSyncedRevision
      } catch {
        // Missing/inaccessible temp file — nothing to sync, treat as not dirty.
      }
      result.push({
        editId: entry.editId,
        sessionId: entry.sessionId,
        remotePath: entry.remotePath,
        localTempPath: entry.localTempPath,
        dirty,
        sessionClosed: entry.sessionClosed,
        conflict: entry.conflict,
        viaSudo: entry.viaSudo
      })
    }
    return result
  }

  /** Opens an existing edit session's temp file in the OS default app. */
  async openExternal(editId: string): Promise<void> {
    const entry = this.edits.get(editId)
    if (!entry) {
      throw new SshError('NOT_FOUND', `Edit session ${editId} not found`)
    }
    await this.openTempExternally(entry.localTempPath)
  }

  // Watches the containing directory rather than the temp file path itself. Editors that
  // save via write-temp-then-rename-over replace the inode at `localTempPath`, which can
  // cause a watch bound directly to that path to go silent after the first save on some
  // platforms/editors — meaning only the first save would ever re-upload. Each edit gets
  // its own isolated temp directory (see `openRemote`'s `tempDir`, unique per editId), so
  // any event observed in that directory is safe to treat as relevant to this file.
  private watch(entry: EditEntry): void {
    const watchDir = path.dirname(entry.localTempPath)
    const basename = path.basename(entry.localTempPath)
    entry.watcher = watch(watchDir, { persistent: false }, (_eventType, filename) => {
      // `filename` can be null on some platforms — since this directory only ever
      // contains this one temp file, treat any event in it as relevant in that case.
      if (filename !== null && filename !== basename) {
        return
      }
      if (entry.debounceTimer) {
        clearTimeout(entry.debounceTimer)
      }
      entry.debounceTimer = setTimeout(() => {
        void this.reupload(entry)
      }, REUPLOAD_DEBOUNCE_MS)
    })
    entry.watcher.on('error', () => {
      entry.watcher?.close()
      entry.watcher = null
    })
  }

  private async statRemote(sessionId: string, remotePath: string, viaSudo = false): Promise<RemoteEditStatResult> {
    return viaSudo ? statRemoteSudo(sessionId, remotePath) : statRemoteForEdit(sessionId, remotePath)
  }

  async forceReupload(editId: string): Promise<void> {
    const entry = this.edits.get(editId)
    if (!entry) {
      throw new SshError('NOT_FOUND', `Edit session ${editId} not found`)
    }
    await this.reupload(entry, true)
  }

  private async reupload(entry: EditEntry, force = false): Promise<void> {
    if (entry.sessionClosed || !this.edits.has(entry.editId)) {
      return
    }
    if (entry.uploading) {
      entry.pendingReupload = true
      entry.pendingForce ||= force
      return
    }
    entry.uploading = true
    const tempDir = path.dirname(entry.localTempPath)
    try {
      const preUploadStats = await fs.stat(entry.localTempPath).catch(() => null)
      const revision = preUploadStats && localRevision(preUploadStats)
      if (entry.sessionClosed || !this.edits.has(entry.editId)) return
      // An explicit upload may already have handled this pending watch event.
      if (!force && revision === entry.lastSyncedRevision) return
      await this.writeTempMeta(tempDir, false)
      if (!force && entry.remoteStamp === 'unknown') {
        entry.conflict = true
        entry.conflictRevision += 1
        this.broadcast({
          editId: entry.editId,
          sessionId: entry.sessionId,
          remotePath: entry.remotePath,
          localTempPath: entry.localTempPath,
          state: 'remote-changed',
          conflictRevision: entry.conflictRevision,
          error: 'Remote file state after the previous upload could not be verified.'
        })
        return
      }
      if (!force && entry.remoteStamp && entry.remoteStamp !== 'unknown') {
        const expectedStamp = entry.remoteStamp
        const current = await this.statRemote(entry.sessionId, entry.remotePath, entry.viaSudo)
        if (entry.sessionClosed || !this.edits.has(entry.editId)) {
          return
        }
        if (current.kind === 'error') {
          this.broadcast({
            editId: entry.editId,
            sessionId: entry.sessionId,
            remotePath: entry.remotePath,
            localTempPath: entry.localTempPath,
            state: 'upload-error',
            error: `Could not verify remote file before upload: ${current.message}`
          })
          return
        }
        const changed = current.kind === 'not-found'
          || current.mtimeMs !== expectedStamp.mtimeMs
          || current.size !== expectedStamp.size
        if (changed) {
          entry.conflict = true
          entry.conflictRevision += 1
          this.broadcast({
            editId: entry.editId,
            sessionId: entry.sessionId,
            remotePath: entry.remotePath,
            localTempPath: entry.localTempPath,
            state: 'remote-changed',
            conflictRevision: entry.conflictRevision,
            error: current.kind === 'not-found' ? 'File was deleted or moved on the server.' : undefined
          })
          return
        }
      }
      const basename = path.basename(entry.localTempPath)
      this.broadcast({
        editId: entry.editId,
        sessionId: entry.sessionId,
        remotePath: entry.remotePath,
        localTempPath: entry.localTempPath,
        state: 'reuploading'
      })
      try {
        await OperationRegistry.getInstance().run(
          { kind: 'edit-reupload', sessionId: entry.sessionId, label: `Re-uploading ${basename}`, cancellable: false },
          async () => {
            await (entry.viaSudo ? uploadForEditSudo : uploadForEdit)(entry.sessionId, entry.localTempPath, entry.remotePath)
          }
        )
        if (entry.sessionClosed || !this.edits.has(entry.editId)) {
          return
        }
        if (revision !== null) entry.lastSyncedRevision = revision
        const nextStat = await this.statRemote(entry.sessionId, entry.remotePath, entry.viaSudo)
        entry.remoteStamp = nextStat.kind === 'ok' ? { mtimeMs: nextStat.mtimeMs, size: nextStat.size } : 'unknown'
        entry.conflict = false
        entry.conflictRevision = 0
        await this.writeTempMeta(tempDir, true)
        this.broadcast({
          editId: entry.editId,
          sessionId: entry.sessionId,
          remotePath: entry.remotePath,
          localTempPath: entry.localTempPath,
          state: 'reuploaded'
        })
      } catch (e) {
        if (!this.edits.has(entry.editId)) {
          return
        }
        // Keep watching — the file and the next save-triggered retry both
        // survive a failed upload (dropped connection, permissions, ...).
        this.broadcast({
          editId: entry.editId,
          sessionId: entry.sessionId,
          remotePath: entry.remotePath,
          localTempPath: entry.localTempPath,
          state: 'upload-error',
          error: e instanceof Error ? e.message : String(e)
        })
      }
    } finally {
      entry.uploading = false
      if (entry.pendingReupload) {
        const nextForce = entry.pendingForce
        entry.pendingReupload = false
        entry.pendingForce = false
        if (!entry.sessionClosed && this.edits.has(entry.editId)) {
          void this.reupload(entry, nextForce)
        }
      }
    }
  }

  /** Stops watching every edit tied to a session — called from SessionManager.close(). Never deletes the temp file: the connection being gone doesn't mean the user is done editing. */
  closeAllForSession(sessionId: string): void {
    for (const pending of this.pendingOpens.values()) {
      if (pending.sessionId === sessionId) {
        pending.controller.abort()
      }
    }
    for (const entry of this.edits.values()) {
      if (entry.sessionId !== sessionId || entry.sessionClosed) {
        continue
      }
      entry.sessionClosed = true
      entry.watcher?.close()
      entry.watcher = null
      if (entry.debounceTimer) {
        clearTimeout(entry.debounceTimer)
        entry.debounceTimer = null
      }
      this.broadcast({
        editId: entry.editId,
        sessionId: entry.sessionId,
        remotePath: entry.remotePath,
        localTempPath: entry.localTempPath,
        state: 'session-closed'
      })
    }
  }

  /**
   * Explicitly closes one edit: stops its watcher/timer, removes it from the registry, and
   * deletes its temp file/directory — unless it has unsynced changes (mtime newer than the last
   * successful upload), in which case the temp file is kept so the edit isn't silently lost.
   * Without this, an edit's map entry/temp directory/watcher previously lived until app quit.
   */
  async closeEdit(editId: string): Promise<void> {
    const entry = this.edits.get(editId)
    if (!entry) {
      return
    }
    entry.watcher?.close()
    entry.watcher = null
    if (entry.debounceTimer) {
      clearTimeout(entry.debounceTimer)
      entry.debounceTimer = null
    }
    this.edits.delete(editId)
    try {
      const stats = await fs.stat(entry.localTempPath)
      if (localRevision(stats) === entry.lastSyncedRevision) {
        await this.removeTempDir(path.dirname(entry.localTempPath))
      } else {
        await this.writeTempMeta(path.dirname(entry.localTempPath), false)
      }
    } catch {
      // Best-effort — a missing file or locked directory (editor still open) is fine to skip.
    }
    this.broadcast({
      editId: entry.editId,
      sessionId: entry.sessionId,
      remotePath: entry.remotePath,
      localTempPath: entry.localTempPath,
      state: 'closed'
    })
  }

  /**
   * Called on app quit — best-effort cleanup of temp files, but SKIPS
   * deleting any file whose on-disk mtime is newer than the last time it was
   * successfully uploaded (a pending or failed re-upload). Silently deleting
   * an un-synced edit on quit would be data loss; leaving a handful of stray
   * temp files under the dataDir is not.
   */
  async disposeAll(): Promise<void> {
    for (const pending of this.pendingOpens.values()) {
      pending.controller.abort()
    }
    for (const entry of this.edits.values()) {
      entry.watcher?.close()
      if (entry.debounceTimer) {
        clearTimeout(entry.debounceTimer)
      }
      const tempDir = path.dirname(entry.localTempPath)
      try {
        const stats = await fs.stat(entry.localTempPath)
        if (localRevision(stats) !== entry.lastSyncedRevision) {
          await this.writeTempMeta(tempDir, false)
          continue
        }
        await this.removeTempDir(tempDir)
      } catch {
        // Best-effort — a missing file or locked directory (editor still open) is fine to skip.
      }
    }
    this.edits.clear()
  }

  /**
   * Startup reaper for `<dataDir>/edit-sessions`: removes empty or already-synced
   * orphan directories from dead processes, while preserving active edits and
   * fresh unsynced crash-recovery files until `maxAgeMs` expires.
   */
  async reapOrphanTempDirs(opts: { maxAgeMs?: number; nowMs?: number } = {}): Promise<void> {
    const maxAgeMs = opts.maxAgeMs ?? ORPHAN_UNSYNCED_TTL_MS
    const nowMs = opts.nowMs ?? Date.now()
    const editRoot = this.getEditTempRoot()
    let rootInfo
    try {
      rootInfo = await fs.lstat(editRoot)
    } catch {
      return
    }
    if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) return

    const activeDirs = new Set([...this.edits.values()].map((e) => path.resolve(path.dirname(e.localTempPath))))
    const sessionNames = await fs.readdir(editRoot).catch(() => [] as string[])
    for (const sessionName of sessionNames) {
      const sessionDir = path.join(editRoot, sessionName)
      const sessionInfo = await fs.lstat(sessionDir).catch(() => null)
      if (!sessionInfo || sessionInfo.isSymbolicLink() || !sessionInfo.isDirectory()) continue

      const children = await fs.readdir(sessionDir).catch(() => [] as string[])
      for (const child of children) {
        if (child.endsWith('.meta.json')) continue
        const tempDir = path.join(sessionDir, child)
        const tempInfo = await fs.lstat(tempDir).catch(() => null)
        if (!tempInfo || tempInfo.isSymbolicLink() || !tempInfo.isDirectory()) continue
        if (activeDirs.has(path.resolve(tempDir))) continue

        const files = await fs.readdir(tempDir).catch(() => [] as string[])
        if (files.length === 0) {
          await this.removeTempDir(tempDir)
          continue
        }

        const metaRaw = await fs.readFile(`${tempDir}.meta.json`, 'utf8').catch(() => null)
        let meta: EditTempMeta | null = null
        if (metaRaw) {
          try {
            meta = JSON.parse(metaRaw) as EditTempMeta
          } catch {
            meta = null
          }
        }
        if (meta && isProcessAlive(meta.pid)) continue
        if (meta?.synced === true) {
          await this.removeTempDir(tempDir)
          continue
        }

        let newestMtime = tempInfo.mtimeMs
        for (const fileName of files) {
          const st = await fs.lstat(path.join(tempDir, fileName)).catch(() => null)
          if (st && st.mtimeMs > newestMtime) {
            newestMtime = st.mtimeMs
          }
        }
        if (nowMs - newestMtime > maxAgeMs) {
          await this.removeTempDir(tempDir)
        }
      }

      const remaining = await fs.readdir(sessionDir).catch(() => [] as string[])
      if (remaining.length === 0) {
        await fs.rm(sessionDir, { recursive: true, force: true }).catch(() => undefined)
      }
    }
  }
}
