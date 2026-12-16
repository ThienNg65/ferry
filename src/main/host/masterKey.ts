import { execFileSync, spawnSync } from 'child_process'
import { createHash, randomBytes } from 'crypto'
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'fs'
import * as path from 'path'
import {
  clearMasterKeyCache as clearDpapiCache,
  unwrapOrCreateMasterKey as unwrapOrCreateDpapiKey
} from './dpapiKey'

const KEYCHAIN_SERVICE = 'dev.ferry.master-key'
const SECRET_TOOL_TIMEOUT_MS = 10_000
const keyCache = new Map<string, Buffer>()

export interface MasterKeyDeps {
  platform?: NodeJS.Platform
  execFileSyncImpl?: typeof execFileSync
  spawnSyncImpl?: typeof spawnSync
  env?: NodeJS.ProcessEnv
}

interface ExecErrorLike {
  status?: number | null
  code?: string
  stderr?: Buffer | string | null
  message?: string
}

function readStderrText(err: unknown): string {
  const raw = (err as ExecErrorLike | null | undefined)?.stderr
  if (typeof raw === 'string') return raw.trim()
  if (Buffer.isBuffer(raw)) return raw.toString('utf8').trim()
  return ''
}

function isMacOsItemNotFound(err: unknown): boolean {
  const rec = err as ExecErrorLike | null | undefined
  if (rec?.status === 44) return true
  const msg = `${readStderrText(err)} ${rec?.message ?? ''}`
  return /errSecItemNotFound/i.test(msg)
}

function isMacOsDuplicateItem(err: unknown): boolean {
  const rec = err as ExecErrorLike | null | undefined
  if (rec?.status === 45) return true
  const msg = `${readStderrText(err)} ${rec?.message ?? ''}`
  return /errSecDuplicateItem|-25299|already exists/i.test(msg)
}

function profileAccountId(resolvedDataDir: string): string {
  return createHash('sha256').update(resolvedDataDir).digest('hex').slice(0, 24)
}

function parseBase64Key(raw: string, backendName: string): Buffer {
  const key = Buffer.from(raw.trim(), 'base64')
  if (key.length !== 32) {
    throw new Error(`${backendName} master key must be 32 bytes, got ${key.length}`)
  }
  return key
}

function findMacOsKey(account: string, execImpl: typeof execFileSync): string {
  return execImpl(
    '/usr/bin/security',
    ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', account, '-w'],
    { encoding: 'utf8', timeout: SECRET_TOOL_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] }
  )
}

function runMacOsInteractiveAdd(
  stdinScript: string,
  deps: Pick<MasterKeyDeps, 'execFileSyncImpl' | 'spawnSyncImpl'>
): void {
  // When using the real Node child_process APIs (or an explicit spawnSyncImpl), run with
  // spawnSync so we can inspect stderr even if `security -i` exits with status 0 after
  // failing a single interactive command.
  if (deps.spawnSyncImpl || !deps.execFileSyncImpl) {
    const spawnImpl = deps.spawnSyncImpl ?? spawnSync
    const res = spawnImpl('/usr/bin/security', ['-i'], {
      input: stdinScript,
      encoding: 'utf8',
      timeout: SECRET_TOOL_TIMEOUT_MS,
      stdio: ['pipe', 'pipe', 'pipe']
    })
    if (res.error) {
      throw res.error
    }
    const stderrText = (res.stderr ?? '').trim()
    const stdoutText = (res.stdout ?? '').trim()
    if (res.status !== 0 || stderrText.length > 0 || /SecKeychainItemCreateFromContent|errSec/i.test(stdoutText)) {
      const err = new Error(stderrText || stdoutText || `security -i exited with status ${res.status}`) as Error & ExecErrorLike
      err.status = res.status
      err.stderr = stderrText
      throw err
    }
    return
  }

  const out = deps.execFileSyncImpl('/usr/bin/security', ['-i'], {
    input: stdinScript,
    encoding: 'utf8',
    timeout: SECRET_TOOL_TIMEOUT_MS,
    stdio: ['pipe', 'pipe', 'pipe']
  })
  if (typeof out === 'string' && /SecKeychainItemCreateFromContent|errSec/i.test(out)) {
    throw new Error(out.trim())
  }
}

function unwrapOrCreateMacOsKey(
  resolvedDataDir: string,
  execImpl: typeof execFileSync,
  deps: Pick<MasterKeyDeps, 'execFileSyncImpl' | 'spawnSyncImpl'>
): Buffer {
  const account = profileAccountId(resolvedDataDir)
  let existing: string | null = null
  try {
    existing = findMacOsKey(account, execImpl)
  } catch (err) {
    if (!isMacOsItemNotFound(err)) {
      const detail = readStderrText(err) || (err instanceof Error ? err.message : String(err))
      throw new Error(`macOS Keychain lookup failed (${detail})`)
    }
  }

  if (existing !== null) {
    if (!existing.trim()) {
      throw new Error('macOS Keychain master key entry is empty')
    }
    return parseBase64Key(existing, 'macOS Keychain')
  }

  const fresh = randomBytes(32)
  const b64 = fresh.toString('base64')
  // Pipe command over stdin via `security -i` so the secret never appears in `ps` argv.
  // Do NOT pass `-U`: an item created concurrently by a racing instance must not be overwritten.
  const stdinScript = `add-generic-password -s "${KEYCHAIN_SERVICE}" -a "${account}" -w "${b64}"\n`
  try {
    runMacOsInteractiveAdd(stdinScript, deps)
    return fresh
  } catch (err) {
    if (isMacOsDuplicateItem(err)) {
      const raced = findMacOsKey(account, execImpl)
      if (!raced || !raced.trim()) {
        throw new Error('macOS Keychain duplicate item could not be re-read')
      }
      return parseBase64Key(raced, 'macOS Keychain')
    }
    const detail = readStderrText(err) || (err instanceof Error ? err.message : String(err))
    throw new Error(`macOS Keychain store failed (${detail})`)
  }
}

function isMissingSecretServiceError(err: unknown, stderr: string): boolean {
  const rec = err as ExecErrorLike | null | undefined
  if (rec?.code === 'ENOENT') return true
  const text = `${stderr} ${rec?.message ?? ''}`
  return /Cannot autolaunch D-Bus|org\.freedesktop\.secrets|The name .* was not provided by any \.service files|No such interface|secret service/i.test(
    text
  )
}

function unwrapOrCreateLinuxKey(
  resolvedDataDir: string,
  execImpl: typeof execFileSync,
  env: NodeJS.ProcessEnv
): Buffer {
  const account = profileAccountId(resolvedDataDir)
  let existing: string | null = null
  try {
    existing = execImpl(
      'secret-tool',
      ['lookup', 'application', 'ferry', 'key', 'master-key', 'profile', account],
      { encoding: 'utf8', timeout: SECRET_TOOL_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] }
    )
  } catch (err) {
    const rec = err as ExecErrorLike | null | undefined
    const code = rec?.code
    const stderr = readStderrText(err)
    if (code === 'ENOENT') {
      return handleMissingLinuxSecretService(resolvedDataDir, env, 'secret-tool is not installed')
    }
    // `secret-tool lookup` exits 1 with empty stderr when the entry simply does not exist yet.
    // Non-1 exits or keyring errors fail closed unless the secret service itself is absent.
    if (rec?.status !== 1 || stderr.length > 0) {
      const detail = stderr || (err instanceof Error ? err.message : String(err))
      if (isMissingSecretServiceError(err, stderr)) {
        return handleMissingLinuxSecretService(resolvedDataDir, env, detail)
      }
      throw new Error(`Linux Secret Service lookup failed (${detail}); refusing to downgrade to fallback keyfile`)
    }
  }

  if (existing !== null) {
    if (!existing.trim()) {
      throw new Error('Linux libsecret master key entry is empty')
    }
    return parseBase64Key(existing, 'Linux libsecret')
  }

  const fresh = randomBytes(32)
  const b64 = fresh.toString('base64')
  try {
    execImpl(
      'secret-tool',
      ['store', '--label=Ferry Master Key', 'application', 'ferry', 'key', 'master-key', 'profile', account],
      {
        input: b64,
        encoding: 'utf8',
        timeout: SECRET_TOOL_TIMEOUT_MS,
        stdio: ['pipe', 'pipe', 'pipe']
      }
    )
    return fresh
  } catch (err) {
    const stderr = readStderrText(err)
    const detail = stderr || (err instanceof Error ? err.message : String(err))
    if (isMissingSecretServiceError(err, stderr)) {
      return handleMissingLinuxSecretService(resolvedDataDir, env, detail)
    }
    throw new Error(`Linux Secret Service store failed (${detail}); refusing to downgrade to fallback keyfile`)
  }
}

function readExistingFallbackKeyfile(keyFile: string): Buffer {
  const st = lstatSync(keyFile)
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error('Insecure fallback keyfile must be a regular file (symlinks are rejected)')
  }
  return parseBase64Key(readFileSync(keyFile, 'utf8'), 'Insecure fallback keyfile')
}

function handleMissingLinuxSecretService(
  resolvedDataDir: string,
  env: NodeJS.ProcessEnv,
  reason: string
): Buffer {
  // Never silently downgrade to plaintext storage (mirrors Electron safeStorage guidance).
  // Only honor explicit CI/headless test opt-in.
  if (env.FERRY_ALLOW_INSECURE_KEYFILE === '1') {
    mkdirSync(resolvedDataDir, { recursive: true, mode: 0o700 })
    const keyFile = path.join(resolvedDataDir, '.ferry-master-key')
    const fresh = randomBytes(32)
    try {
      const fd = openSync(keyFile, 'wx', 0o600)
      try {
        writeFileSync(fd, fresh.toString('base64'), 'utf8')
      } catch (writeErr) {
        try {
          unlinkSync(keyFile)
        } catch {
          // Best-effort cleanup of partially written keyfile.
        }
        throw writeErr
      } finally {
        closeSync(fd)
      }
      return fresh
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') {
        return readExistingFallbackKeyfile(keyFile)
      }
      throw err
    }
  }

  throw new Error(
    `Linux Secret Service (libsecret) is unavailable (${reason}). Install libsecret-tools and ensure gnome-keyring or kwallet is unlocked, or set FERRY_ALLOW_INSECURE_KEYFILE=1 only for headless CI/testing.`
  )
}

/**
 * Unwraps or creates the 32-byte AES master key using the OS secret store:
 * - Windows: DPAPI via `dpapiKey.ts`
 * - macOS: Keychain via `/usr/bin/security -i` (stdin, never leaking secrets in `argv`)
 * - Linux: Freedesktop Secret Service (`libsecret`) via `secret-tool` (fails closed when unavailable)
 */
export function unwrapOrCreateMasterKey(dataDir: string, deps: MasterKeyDeps = {}): Buffer {
  const platform = deps.platform ?? process.platform
  if (platform === 'win32') {
    return unwrapOrCreateDpapiKey(dataDir)
  }

  const resolved = path.resolve(dataDir)
  const cached = keyCache.get(resolved)
  if (cached) {
    return cached
  }

  const execImpl = deps.execFileSyncImpl ?? execFileSync
  const env = deps.env ?? process.env
  const key =
    platform === 'darwin'
      ? unwrapOrCreateMacOsKey(resolved, execImpl, deps)
      : unwrapOrCreateLinuxKey(resolved, execImpl, env)

  keyCache.set(resolved, key)
  return key
}

export function clearMasterKeyCache(): void {
  keyCache.clear()
  clearDpapiCache()
}
