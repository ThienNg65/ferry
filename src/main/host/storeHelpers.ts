import Conf from 'conf'
import { chmodSync, copyFileSync, existsSync, readdirSync, renameSync, rmSync } from 'fs'
import * as path from 'path'
import { logAppEvent } from './appLog'

const MAX_CORRUPT_BACKUPS = 5

export function enforcePosixPrivatePermissions(filePath: string): void {
  if (process.platform === 'win32') {
    return
  }
  try {
    chmodSync(filePath, 0o600)
  } catch {
  }
}

export interface SafeConfOptions<T extends Record<string, unknown>> {
  cwd: string
  configName: string
  defaults: T
  schemaVersion?: number
  migrate?: (store: Conf<T>, fromVersion: number) => void
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function pruneCorruptBackups(cwd: string, configName: string): void {
  try {
    const pattern = new RegExp(`^${escapeRegExp(configName)}\\.corrupt\\.(\\d+)(?:-(\\d+))?\\.json$`)
    const matches = readdirSync(cwd, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const m = pattern.exec(entry.name)
        if (!m) return null
        return {
          name: entry.name,
          ts: Number(m[1]),
          seq: m[2] ? Number(m[2]) : 0
        }
      })
      .filter((item): item is { name: string; ts: number; seq: number } => item !== null)
      .sort((a, b) => a.ts - b.ts || a.seq - b.seq || a.name.localeCompare(b.name))

    if (matches.length <= MAX_CORRUPT_BACKUPS) {
      return
    }
    for (const stale of matches.slice(0, matches.length - MAX_CORRUPT_BACKUPS)) {
      try {
        rmSync(path.join(cwd, stale.name), { force: true })
      } catch {
        // Best-effort pruning; never block store recovery.
      }
    }
  } catch {
    // Best-effort pruning; ignore directory read failures.
  }
}

function quarantineCorruptFile(cwd: string, configName: string, filePath: string): string | null {
  const ts = Date.now()
  let candidate = path.join(cwd, `${configName}.corrupt.${ts}.json`)
  let seq = 1
  while (existsSync(candidate)) {
    candidate = path.join(cwd, `${configName}.corrupt.${ts}-${seq}.json`)
    seq += 1
  }
  renameSync(filePath, candidate)
  enforcePosixPrivatePermissions(candidate)
  pruneCorruptBackups(cwd, configName)
  return candidate
}

/**
 * Opens a `Conf` store, quarantining corrupt JSON files to
 * `<configName>.corrupt.<ts>.json` (retaining at most 5 backups) and
 * re-initializing defaults, and running versioned migrations with a
 * pre-migration `.bak.json` snapshot.
 */
export function openSafeConf<T extends Record<string, unknown>>(opts: SafeConfOptions<T>): Conf<T> {
  const filePath = path.join(opts.cwd, `${opts.configName}.json`)
  let existedBeforeOpen = existsSync(filePath)
  // Strip schemaVersion from Conf defaults so Conf doesn't stamp it onto legacy
  // files before we inspect the on-disk version and run migrations.
  const { schemaVersion: _ignored, ...confDefaults } = opts.defaults as Record<string, unknown>
  let store: Conf<T>
  try {
    store = new Conf<T>({ cwd: opts.cwd, configName: opts.configName, defaults: confDefaults as T })
  } catch (err) {
    if (!(err instanceof SyntaxError)) {
      throw err
    }

    let quarantinedPath: string | null = null
    if (existsSync(filePath)) {
      try {
        quarantinedPath = quarantineCorruptFile(opts.cwd, opts.configName, filePath)
      } catch (quarantineErr) {
        logAppEvent('error', 'store.corrupt_quarantine_failed', {
          configName: opts.configName,
          filePath,
          message: quarantineErr instanceof Error ? quarantineErr.message : String(quarantineErr)
        })
        throw err
      }
    }
    logAppEvent('error', 'store.corrupt_quarantined', {
      configName: opts.configName,
      filePath,
      quarantinedPath,
      message: err instanceof Error ? err.message : String(err)
    })
    existedBeforeOpen = false
    store = new Conf<T>({ cwd: opts.cwd, configName: opts.configName, defaults: confDefaults as T })
  }

  if (opts.schemaVersion !== undefined) {
    if (!existedBeforeOpen) {
      store.set('schemaVersion' as keyof T, opts.schemaVersion as T[keyof T])
    } else {
      let rawVersion: unknown
      try {
        rawVersion = store.get('schemaVersion' as keyof T)
      } catch {
        rawVersion = undefined
      }
      const fromVersion = typeof rawVersion === 'number' && Number.isInteger(rawVersion) ? rawVersion : 0
      if (fromVersion < opts.schemaVersion) {
        const bakPath = path.join(opts.cwd, `${opts.configName}.v${fromVersion}.bak.json`)
        try {
          copyFileSync(filePath, bakPath)
          enforcePosixPrivatePermissions(bakPath)
        } catch (err) {
          logAppEvent('warn', 'store.migration_backup_failed', {
            configName: opts.configName,
            message: err instanceof Error ? err.message : String(err)
          })
        }
        opts.migrate?.(store, fromVersion)
        store.set('schemaVersion' as keyof T, opts.schemaVersion as T[keyof T])
      }
    }
  }

  enforcePosixPrivatePermissions(store.path)
  return store
}
