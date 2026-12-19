import { EventEmitter } from 'events'
import { createHash, createPublicKey, randomBytes, verify as verifySignature } from 'crypto'
import { accessSync, constants, copyFileSync, createReadStream, createWriteStream, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, type WriteStream } from 'fs'
import * as os from 'os'
import * as path from 'path'
import { execFileSync, spawn, type ChildProcess } from 'child_process'
import { logAppEvent } from '../host/appLog'
import { host } from '../host/host'
import { logSecurityEvent } from '../host/securityLog'

export const DEFAULT_UPDATE_FEED_URL =
  'https://github.com/ThienNg65/ferry-release/releases/latest/download'
export const UPDATE_MANIFEST_FILE = 'latest.yml'
export const UPDATE_MANIFEST_SIGNATURE_FILE = `${UPDATE_MANIFEST_FILE}.sig`

declare const __FERRY_UPDATE_PUBLIC_KEY__: string | undefined
export const FALLBACK_APP_VERSION = '0.0.0'

const TRUSTED_GITHUB_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com'
])
const TRUSTED_GITHUB_REPO_PREFIX = '/ThienNg65/ferry-release/'

export function resolveUpdateManifestFile(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): string {
  if (platform === 'linux') {
    return arch === 'arm64' ? 'latest-linux-arm64.yml' : 'latest-linux-x64.yml'
  }
  if (platform === 'darwin') {
    return arch === 'arm64' ? 'latest-mac-arm64.yml' : 'latest-mac-x86_64.yml'
  }
  return UPDATE_MANIFEST_FILE
}

export function isFerryInstallerName(
  fileName: string,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): boolean {
  if (platform === 'win32') {
    return /^Ferry-Setup-[A-Za-z0-9._-]+\.exe$/i.test(fileName)
  }
  if (platform === 'linux') {
    return arch === 'arm64'
      ? /^Ferry-[A-Za-z0-9._-]+-linux-arm64\.tar\.gz$/.test(fileName)
      : /^Ferry-[A-Za-z0-9._-]+-linux-x64\.tar\.gz$/.test(fileName)
  }
  if (platform === 'darwin') {
    return arch === 'arm64'
      ? /^Ferry-[A-Za-z0-9._-]+-arm64\.dmg$/.test(fileName)
      : /^Ferry-[A-Za-z0-9._-]+-x86_64\.dmg$/.test(fileName)
  }
  return false
}

export function isValidSha512Base64(value: string): boolean {
  return /^[A-Za-z0-9+/]{86}==$/.test(value) && Buffer.from(value, 'base64').length === 64
}

const BACKUP_FILES = ['sites.json', 'app-settings.json', 'bookmarks.json', 'known_hosts.json', 'Local State'] as const
const MAX_UPGRADE_BACKUPS = 3

/**
 * Snapshots critical user config/key stores before launching an upgrade installer,
 * retaining only the newest `MAX_UPGRADE_BACKUPS` directories. Best-effort, never throws.
 */
export function backupUserDataBeforeUpgrade(dataDir: string, currentVersion: string): string | null {
  try {
    if (!dataDir || !existsSync(dataDir)) {
      return null
    }
    const existing = BACKUP_FILES.filter((name) => existsSync(path.join(dataDir, name)))
    if (existing.length === 0) {
      return null
    }
    const safeVer = currentVersion.replace(/[^A-Za-z0-9._-]/g, '_') || '0.0.0'
    const backupsRoot = path.join(dataDir, 'upgrade-backups')
    const stamp = `${Date.now()}`
    const destDir = path.join(backupsRoot, `v${safeVer}-${stamp}`)
    mkdirSync(destDir, { recursive: true })
    for (const name of existing) {
      copyFileSync(path.join(dataDir, name), path.join(destDir, name))
    }
    const entries = readdirSync(backupsRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const dash = d.name.lastIndexOf('-')
        const ts = dash >= 0 ? Number(d.name.slice(dash + 1)) : NaN
        return { name: d.name, ts: Number.isFinite(ts) ? ts : 0 }
      })
      .sort((a, b) => a.ts - b.ts || a.name.localeCompare(b.name))
    while (entries.length > MAX_UPGRADE_BACKUPS) {
      const oldest = entries.shift()!
      rmSync(path.join(backupsRoot, oldest.name), { recursive: true, force: true })
    }
    logAppEvent('info', 'updater.pre_upgrade_backup', { destDir, files: existing.length })
    return destDir
  } catch (err) {
    logAppEvent('warn', 'updater.pre_upgrade_backup_failed', {
      message: err instanceof Error ? err.message : String(err)
    })
    return null
  }
}

export interface UpdateManifest {
  version: string
  path: string
  sha512: string
  size?: number
}

interface ParsedManifestEntry {
  path?: string
  url?: string
  sha512?: string
  size?: number
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.startsWith("'") || trimmed.startsWith('"')) {
    const quote = trimmed[0]
    let out = ''
    let i = 1
    while (i < trimmed.length) {
      const ch = trimmed[i]
      if (quote === "'" && ch === "'" && trimmed[i + 1] === "'") {
        out += "'"
        i += 2
        continue
      }
      if (quote === '"' && ch === '\\' && i + 1 < trimmed.length) {
        out += trimmed[i + 1]
        i += 2
        continue
      }
      if (ch === quote) {
        const rest = trimmed.slice(i + 1).trim()
        if (rest === '' || rest.startsWith('#')) {
          return out
        }
        break
      }
      out += ch
      i++
    }
  }
  if (trimmed.startsWith('#')) {
    return ''
  }
  return trimmed.replace(/\s+#.*$/, '').trim()
}

function isBlockScalarIndicator(raw: string): boolean {
  const cleaned = raw.replace(/\s+#.*$/, '').trim()
  return /^[|>][+-]?\d*$/.test(cleaned)
}

function assignManifestField(target: ParsedManifestEntry, key: string, value: string): void {
  if (key === 'path' && target.path === undefined) {
    target.path = value
  } else if (key === 'url' && target.url === undefined) {
    target.url = value
  } else if (key === 'sha512' && target.sha512 === undefined) {
    target.sha512 = value
  } else if (key === 'size' && target.size === undefined) {
    const num = Number(value)
    if (Number.isSafeInteger(num) && num > 0) {
      target.size = num
    }
  }
}

/** Parses standard Neutralino `latest*.yml` fields without pulling in a YAML dependency. */
export function parseUpdateManifest(
  yamlText: string,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): UpdateManifest | null {
  const top: Record<string, string> = Object.create(null)
  const files: ParsedManifestEntry[] = []
  let inFiles = false
  let currentFile: ParsedManifestEntry | null = null
  let blockScalarIndent: number | null = null

  for (const rawLine of yamlText.split(/\r?\n/)) {
    if (!rawLine.trim() || /^\s*#/.test(rawLine)) continue
    const indentMatch = rawLine.match(/^(\s*)(.*)$/)
    const indent = indentMatch ? indentMatch[1].length : 0
    const content = indentMatch ? indentMatch[2] : rawLine

    if (blockScalarIndent !== null) {
      if (indent > blockScalarIndent) {
        continue
      }
      blockScalarIndent = null
    }

    if (indent === 0 && !content.startsWith('-')) {
      inFiles = false
      currentFile = null
      const kv = content.match(/^([a-zA-Z0-9_]+)\s*:\s*(.*)$/)
      if (!kv) continue
      const [, key, rawVal] = kv
      const strippedVal = rawVal.replace(/\s+#.*$/, '').trim()
      if (key === 'files' && (!strippedVal || strippedVal.startsWith('#'))) {
        inFiles = true
        continue
      }
      if (isBlockScalarIndicator(rawVal)) {
        blockScalarIndent = indent
        continue
      }
      if (!(key in top) && strippedVal && !strippedVal.startsWith('#')) {
        top[key] = unquoteYamlScalar(rawVal)
      }
      continue
    }

    if (inFiles) {
      const listMatch = content.match(/^-\s*(.*)$/)
      if (listMatch) {
        currentFile = Object.create(null) as ParsedManifestEntry
        files.push(currentFile)
        const rest = listMatch[1].trim()
        if (!rest || rest.startsWith('#')) continue
        const kv = rest.match(/^([a-zA-Z0-9_]+)\s*:\s*(.+)$/)
        if (kv) {
          if (isBlockScalarIndicator(kv[2])) {
            blockScalarIndent = rawLine.length - rest.length
          } else {
            assignManifestField(currentFile, kv[1], unquoteYamlScalar(kv[2]))
          }
        }
        continue
      }
      if (currentFile) {
        const kv = content.match(/^([a-zA-Z0-9_]+)\s*:\s*(.+)$/)
        if (kv) {
          if (isBlockScalarIndicator(kv[2])) {
            blockScalarIndent = indent
          } else {
            assignManifestField(currentFile, kv[1], unquoteYamlScalar(kv[2]))
          }
        }
      }
    }
  }

  const version = top['version']?.trim()
  if (!version) {
    return null
  }

  let installerPath: string | undefined = (top['path'] || top['url'])?.trim()
  let sha512: string | undefined = top['sha512']?.trim()
  const rawTopSize = top['size'] ? Number(top['size']) : NaN
  let size = Number.isSafeInteger(rawTopSize) && rawTopSize > 0 ? rawTopSize : undefined

  const matchingFile =
    files.find((f) => {
      const candidate = (f.path || f.url)?.trim()
      return candidate ? isFerryInstallerName(path.basename(candidate), platform, arch) : false
    }) ?? files[0]

  if (installerPath && sha512) {
    if (size === undefined && matchingFile) {
      const candidate = (matchingFile.path || matchingFile.url)?.trim()
      if (candidate === installerPath && matchingFile.size !== undefined) {
        size = matchingFile.size
      }
    }
  } else if (matchingFile) {
    const entryPath = (matchingFile.path || matchingFile.url)?.trim()
    if (!installerPath) {
      installerPath = entryPath
      sha512 = matchingFile.sha512?.trim()
      if (size === undefined) size = matchingFile.size
    } else if (entryPath === installerPath) {
      sha512 = sha512 || matchingFile.sha512?.trim()
      if (size === undefined) size = matchingFile.size
    }
  }

  if (!installerPath || !sha512 || !isValidSha512Base64(sha512)) {
    return null
  }

  return {
    version,
    path: installerPath,
    sha512,
    size
  }
}

/** Compare decimal identifiers without rounding values above Number.MAX_SAFE_INTEGER. */
function compareVersionNumber(a: string, b: string): number {
  const left = a.replace(/^0+(?=\d)/, '')
  const right = b.replace(/^0+(?=\d)/, '')
  if (left.length !== right.length) return left.length - right.length
  return left === right ? 0 : left < right ? -1 : 1
}

/** Returns > 0 when `a` is strictly newer than `b` (`x.y.z[-pre]` ordering). */
export function compareSemver(a: string, b: string): number {
  const splitVer = (raw: string): { parts: string[]; pre: string[] } => {
    const clean = raw.replace(/^v/, '').split('+', 1)[0]
    const dash = clean.indexOf('-')
    const core = dash === -1 ? clean : clean.slice(0, dash)
    const preRaw = dash === -1 ? '' : clean.slice(dash + 1)
    return {
      parts: core.split('.').map((part) => /^\d+/.exec(part)?.[0] ?? '0'),
      pre: preRaw ? preRaw.split('.') : []
    }
  }
  const av = splitVer(a)
  const bv = splitVer(b)
  const len = Math.max(av.parts.length, bv.parts.length, 3)
  for (let i = 0; i < len; i++) {
    const diff = compareVersionNumber(av.parts[i] ?? '0', bv.parts[i] ?? '0')
    if (diff !== 0) return diff
  }
  if (av.pre.length === 0 && bv.pre.length > 0) return 1
  if (av.pre.length > 0 && bv.pre.length === 0) return -1
  const preLen = Math.max(av.pre.length, bv.pre.length)
  for (let i = 0; i < preLen; i++) {
    const ap = av.pre[i]
    const bp = bv.pre[i]
    if (ap === undefined) return -1
    if (bp === undefined) return 1
    if (ap === bp) continue
    const aNum = /^\d+$/.test(ap)
    const bNum = /^\d+$/.test(bp)
    if (aNum && bNum) {
      const diff = compareVersionNumber(ap, bp)
      if (diff !== 0) return diff
      continue
    }
    if (aNum !== bNum) {
      return aNum ? -1 : 1
    }
    return ap < bp ? -1 : 1
  }
  return 0
}

export interface SidecarUpdaterDeps {
  feedUrl?: string
  downloadDir?: string
  platform?: NodeJS.Platform
  arch?: string
  execPath?: string
  fetchImpl?: typeof fetch
  createWriteStreamImpl?: typeof createWriteStream
  spawnImpl?: typeof spawn
  execFileSyncImpl?: typeof execFileSync
  exitImpl?: (code: number) => void
  manifestTimeoutMs?: number
  downloadIdleTimeoutMs?: number
  exitDelayMs?: number
  updatePublicKey?: string
}

export interface CheckForUpdatesResult {
  updateInfo: { version: string }
  downloadPromise?: Promise<string>
}

const DEFAULT_MANIFEST_TIMEOUT_MS = 15_000
const DEFAULT_DOWNLOAD_IDLE_TIMEOUT_MS = 30_000
const DEFAULT_EXIT_DELAY_MS = 1_500
const MAX_REDIRECTS = 5
const MAX_MANIFEST_BYTES = 64 * 1024
const MAX_MANIFEST_SIGNATURE_BYTES = 1024
const ED25519_SIGNATURE_BASE64URL = /^[A-Za-z0-9_-]{86}$/

class ResponseTooLargeError extends Error {}

function embeddedUpdatePublicKey(): string {
  return typeof __FERRY_UPDATE_PUBLIC_KEY__ === 'string' ? __FERRY_UPDATE_PUBLIC_KEY__ : ''
}

async function readBoundedBody(res: Response, maxBytes: number, label: string): Promise<Buffer> {
  if (!res.body) {
    const bytes = Buffer.from(await res.text(), 'utf8')
    if (bytes.length > maxBytes) {
      throw new ResponseTooLargeError(`${label} exceeded ${maxBytes} bytes`)
    }
    return bytes
  }
  const reader = res.body.getReader()
  const chunks: Buffer[] = []
  let totalBytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      const chunk = Buffer.from(value)
      totalBytes += chunk.length
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined)
        throw new ResponseTooLargeError(`${label} exceeded ${maxBytes} bytes`)
      }
      chunks.push(chunk)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks, totalBytes)
}
const MAX_INSTALLER_BYTES = 512 * 1024 * 1024

type ExitShutdownHandler = (code: number) => Promise<void> | void
let registeredExitHandler: ExitShutdownHandler | null = null

/** Registers the runtime shutdown handler used by {@link SidecarUpdater.quitAndInstall} fallback exit. */
export function registerUpdaterExitHandler(handler: ExitShutdownHandler | null): void {
  registeredExitHandler = handler
}

async function computeFileSha512Base64(filePath: string): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const hash = createHash('sha512')
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('base64')))
  })
}

function abortReasonError(signal: AbortSignal): Error {
  const reason = signal.reason
  return reason instanceof Error ? reason : new Error(String(reason ?? 'Download aborted'))
}

async function waitForStreamDrain(
  stream: WriteStream,
  getError: () => Error | null,
  signal: AbortSignal
): Promise<void> {
  const existing = getError()
  if (existing) throw existing
  if (signal.aborted) throw abortReasonError(signal)
  await new Promise<void>((resolve, reject) => {
    const cleanup = (): void => {
      stream.removeListener('drain', onDrain)
      stream.removeListener('error', onErr)
      stream.removeListener('close', onClose)
      signal.removeEventListener('abort', onAbort)
    }
    const onDrain = (): void => {
      cleanup()
      resolve()
    }
    const onErr = (err: Error): void => {
      cleanup()
      reject(err)
    }
    const onClose = (): void => {
      cleanup()
      reject(getError() ?? new Error('Download file stream closed unexpectedly'))
    }
    const onAbort = (): void => {
      cleanup()
      reject(abortReasonError(signal))
    }
    stream.once('drain', onDrain)
    stream.once('error', onErr)
    stream.once('close', onClose)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

async function finishWriteStream(
  stream: WriteStream,
  getError: () => Error | null,
  signal: AbortSignal
): Promise<void> {
  const existing = getError()
  if (existing) throw existing
  if (signal.aborted) throw abortReasonError(signal)
  await new Promise<void>((resolve, reject) => {
    const cleanup = (): void => {
      stream.removeListener('finish', onFinish)
      stream.removeListener('error', onErr)
      stream.removeListener('close', onClose)
      signal.removeEventListener('abort', onAbort)
    }
    const onFinish = (): void => {
      cleanup()
      resolve()
    }
    const onErr = (err: Error): void => {
      cleanup()
      reject(err)
    }
    const onClose = (): void => {
      cleanup()
      reject(getError() ?? new Error('Download file stream closed before finishing'))
    }
    const onAbort = (): void => {
      cleanup()
      reject(abortReasonError(signal))
    }
    stream.once('finish', onFinish)
    stream.once('error', onErr)
    stream.once('close', onClose)
    signal.addEventListener('abort', onAbort, { once: true })
    stream.end()
  })
}

async function closeWriteStream(stream: WriteStream): Promise<void> {
  await new Promise<void>((resolve) => {
    if (stream.closed || stream.destroyed) {
      resolve()
      return
    }
    stream.once('close', () => resolve())
    stream.destroy()
  })
}

async function waitForChildSpawn(child: ChildProcess): Promise<void> {
  if (!child || typeof child.once !== 'function') {
    return
  }
  await new Promise<void>((resolve, reject) => {
    const cleanup = (): void => {
      child.removeListener('spawn', onSpawn)
      child.removeListener('error', onError)
    }
    const onSpawn = (): void => {
      cleanup()
      resolve()
    }
    const onError = (err: Error): void => {
      cleanup()
      reject(err)
    }
    child.once('spawn', onSpawn)
    child.once('error', onError)
  })
}

/**
 * GitHub-Releases updater for the standalone Neutralino sidecar runtime.
 * `AutoUpdater.ts` drives state, progress, and error handling through its events
 * and methods.
 */
export class SidecarUpdater extends EventEmitter {
  autoDownload = true
  autoInstallOnAppQuit = false
  private downloadedInstallerPath: string | null = null
  private downloadedVersion: string | null = null
  private downloadedSha512: string | null = null
  private checkInFlight: Promise<CheckForUpdatesResult> | null = null
  private downloadInFlight: Promise<string> | null = null
  private pendingDownloadVersion: string | null = null
  private exitTimer: ReturnType<typeof setTimeout> | null = null
  private installPending = false
  private readonly hasExplicitFeedUrl: boolean
  private readonly explicitDownloadDir?: string
  private readonly deps: Omit<Required<SidecarUpdaterDeps>, 'downloadDir'>

  constructor(deps: SidecarUpdaterDeps = {}) {
    super()
    this.hasExplicitFeedUrl = typeof deps.feedUrl === 'string' && deps.feedUrl.length > 0
    this.explicitDownloadDir = deps.downloadDir
    const envFeedUrl = !host().isPackaged ? process.env['FERRY_UPDATE_FEED_URL'] : undefined
    this.deps = {
      feedUrl: deps.feedUrl ?? (envFeedUrl || DEFAULT_UPDATE_FEED_URL),
      platform: deps.platform ?? process.platform,
      arch: deps.arch ?? process.arch,
      execPath: deps.execPath ?? process.execPath,
      fetchImpl: deps.fetchImpl ?? fetch,
      createWriteStreamImpl: deps.createWriteStreamImpl ?? createWriteStream,
      spawnImpl: deps.spawnImpl ?? spawn,
      execFileSyncImpl: deps.execFileSyncImpl ?? execFileSync,
      exitImpl:
        deps.exitImpl ??
        ((code) => {
          if (registeredExitHandler) {
            void registeredExitHandler(code)
            return
          }
          process.exit(code)
        }),
      manifestTimeoutMs: deps.manifestTimeoutMs ?? DEFAULT_MANIFEST_TIMEOUT_MS,
      downloadIdleTimeoutMs: deps.downloadIdleTimeoutMs ?? DEFAULT_DOWNLOAD_IDLE_TIMEOUT_MS,
      exitDelayMs: deps.exitDelayMs ?? DEFAULT_EXIT_DELAY_MS,
      updatePublicKey: deps.updatePublicKey ?? embeddedUpdatePublicKey()
    }
    this.reapStaleTempFiles()
  }

  private reapStaleTempFiles(): void {
    try {
      const dir = this.getDownloadDir()
      if (!existsSync(dir)) return
      const dirStat = lstatSync(dir)
      if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.name.endsWith('.tmp') || entry.isSymbolicLink() || !entry.isFile()) {
          continue
        }
        rmSync(path.join(dir, entry.name), { force: true })
      }
    } catch {
      // Best-effort startup cleanup; host().dataDir may not be initialized in isolated tests.
    }
  }

  private getDownloadDir(): string {
    if (this.explicitDownloadDir) {
      return this.explicitDownloadDir
    }
    try {
      return path.join(host().dataDir, 'updater')
    } catch {
      return path.join(os.tmpdir(), 'ferry-updater')
    }
  }

  private ensurePrivateDownloadDir(): string {
    const dir = this.getDownloadDir()
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const stat = lstatSync(dir)
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      logSecurityEvent('updater.unsafe_staging_dir', { dir })
      throw new Error(`Refusing unsafe updater staging directory: ${dir}`)
    }
    return dir
  }

  private assertAllowedUrl(parsed: URL, feedOrigin: string, kind: 'feed' | 'installer' | 'redirect'): void {
    const isLoopback = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost'
    const allowInsecureLocal = !host().isPackaged && isLoopback
    if (parsed.username || parsed.password) {
      logSecurityEvent('updater.userinfo_in_url', { origin: parsed.origin, kind })
      throw new Error(`Refusing update URL containing credentials: ${parsed.origin}`)
    }
    if (parsed.port !== '' && !allowInsecureLocal) {
      logSecurityEvent('updater.non_default_port_url', { url: parsed.toString(), kind })
      throw new Error(`Refusing update URL with non-default port: ${parsed.toString()}`)
    }
    if (parsed.protocol !== 'https:' && !allowInsecureLocal) {
      const eventName =
        kind === 'feed'
          ? 'updater.insecure_feed_url'
          : kind === 'redirect'
            ? 'updater.insecure_redirect_url'
            : 'updater.insecure_installer_url'
      logSecurityEvent(eventName, { url: parsed.toString() })
      throw new Error(`Refusing insecure non-HTTPS update URL: ${parsed.toString()}`)
    }
    if (parsed.hostname === 'github.com' && !parsed.pathname.startsWith(TRUSTED_GITHUB_REPO_PREFIX)) {
      logSecurityEvent('updater.untrusted_github_repo', { url: parsed.toString(), kind })
      throw new Error(`Refusing untrusted GitHub repository path in update URL: ${parsed.toString()}`)
    }
    if (kind === 'feed') {
      if (!this.hasExplicitFeedUrl && host().isPackaged && !TRUSTED_GITHUB_HOSTS.has(parsed.hostname)) {
        logSecurityEvent('updater.untrusted_feed_origin', { url: parsed.toString() })
        throw new Error(`Refusing untrusted update feed origin: ${parsed.origin}`)
      }
      return
    }
    if (parsed.origin !== feedOrigin && !TRUSTED_GITHUB_HOSTS.has(parsed.hostname)) {
      const eventName =
        kind === 'redirect' ? 'updater.untrusted_redirect_origin' : 'updater.untrusted_installer_origin'
      logSecurityEvent(eventName, { url: parsed.toString(), feedOrigin })
      const label = kind === 'redirect' ? 'update' : 'installer'
      throw new Error(`Refusing untrusted ${label} origin: ${parsed.origin}`)
    }
  }

  private getFeedBase(): string {
    const envFeedUrl = !host().isPackaged ? process.env['FERRY_UPDATE_FEED_URL'] : undefined
    const raw = (this.hasExplicitFeedUrl ? this.deps.feedUrl : envFeedUrl || this.deps.feedUrl).replace(/\/+$/, '')
    let parsed: URL
    try {
      parsed = new URL(raw)
    } catch {
      logSecurityEvent('updater.invalid_feed_url', { url: raw })
      throw new Error(`Invalid update feed URL: ${raw}`)
    }
    this.assertAllowedUrl(parsed, parsed.origin, 'feed')
    return raw
  }

  private resolveInstallerUrl(manifestPath: string, safeName: string): string {
    const feedBase = this.getFeedBase()
    if (!/^https?:\/\//i.test(manifestPath)) {
      return `${feedBase}/${encodeURIComponent(safeName)}`
    }
    let parsed: URL
    try {
      parsed = new URL(manifestPath)
    } catch {
      logSecurityEvent('updater.invalid_installer_url', { url: manifestPath })
      throw new Error(`Invalid installer URL in update manifest: ${manifestPath}`)
    }
    const feedOrigin = new URL(feedBase).origin
    this.assertAllowedUrl(parsed, feedOrigin, 'installer')
    return parsed.toString()
  }

  private async fetchWithValidatedRedirects(
    initialUrl: string,
    signal: AbortSignal,
    feedOrigin: string,
    onBeforeHop?: () => void
  ): Promise<Response> {
    let currentUrl = initialUrl
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      onBeforeHop?.()
      const res = await this.deps.fetchImpl(currentUrl, { signal, redirect: 'manual' })
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location')
        await res.body?.cancel().catch(() => undefined)
        if (!location) {
          throw new Error(`Update request received redirect (${res.status}) without Location header`)
        }
        if (hop === MAX_REDIRECTS) {
          throw new Error(`Too many redirects (${MAX_REDIRECTS}) while fetching update`)
        }
        let nextUrl: URL
        try {
          nextUrl = new URL(location, currentUrl)
        } catch {
          logSecurityEvent('updater.invalid_redirect_url', { from: currentUrl, location })
          throw new Error(`Invalid redirect URL in update response: ${location}`)
        }
        this.assertAllowedUrl(nextUrl, feedOrigin, 'redirect')
        currentUrl = nextUrl.toString()
        continue
      }
      return res
    }
    throw new Error(`Too many redirects (${MAX_REDIRECTS}) while fetching update`)
  }

  private assertManifestSignature(
    publicKeyPem: string,
    manifestBytes: Buffer,
    signature: Buffer | null,
    problem: string | null
  ): void {
    const reject = (reason: string): never => {
      logSecurityEvent('updater.manifest_signature_invalid', { reason })
      throw new Error(`Update manifest signature is invalid (${reason}); refusing to update`)
    }
    if (problem || !signature) {
      return reject(problem ?? 'missing')
    }
    const encoded = signature.toString('utf8').trim()
    if (!ED25519_SIGNATURE_BASE64URL.test(encoded)) {
      return reject('malformed')
    }
    let ok = false
    try {
      ok = verifySignature(null, manifestBytes, createPublicKey(publicKeyPem), Buffer.from(encoded, 'base64url'))
    } catch {
      return reject('verification error')
    }
    if (!ok) {
      return reject('does not match')
    }
  }

  private async fetchManifest(): Promise<UpdateManifest> {
    const updatePublicKey = this.deps.updatePublicKey?.trim() ?? ''
    if (host().isPackaged && !updatePublicKey) {
      logSecurityEvent('updater.manifest_signature_key_missing', { packaged: true })
      throw new Error('Refusing update: packaged builds require an Ed25519 update manifest public key')
    }
    const base = this.getFeedBase()
    const feedOrigin = new URL(base).origin
    const manifestFile = resolveUpdateManifestFile(this.deps.platform, this.deps.arch)
    const signatureFile = `${manifestFile}.sig`
    const controller = new AbortController()
    const timer = setTimeout(
      () => controller.abort(new Error(`Update manifest request timed out after ${this.deps.manifestTimeoutMs}ms`)),
      this.deps.manifestTimeoutMs
    )
    let manifestBytes: Buffer
    let signature: Buffer | null = null
    let signatureProblem: string | null = null
    try {
      const res = await this.fetchWithValidatedRedirects(
        `${base}/${manifestFile}`,
        controller.signal,
        feedOrigin
      )
      if (res.status === 404) {
        await res.body?.cancel().catch(() => undefined)
        throw new Error(`No update manifest (${manifestFile}) found on release feed`)
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined)
        throw new Error(`Update manifest fetch failed (${res.status} ${res.statusText})`)
      }
      manifestBytes = await readBoundedBody(res, MAX_MANIFEST_BYTES, `Update manifest (${manifestFile})`)
      if (this.deps.updatePublicKey) {
        const sigRes = await this.fetchWithValidatedRedirects(
          `${base}/${signatureFile}`,
          controller.signal,
          feedOrigin
        )
        if (!sigRes.ok) {
          await sigRes.body?.cancel().catch(() => undefined)
          signatureProblem = sigRes.status === 404 ? 'missing' : `unavailable (${sigRes.status})`
        } else {
          try {
            signature = await readBoundedBody(
              sigRes,
              MAX_MANIFEST_SIGNATURE_BYTES,
              `Update manifest signature (${signatureFile})`
            )
          } catch (e) {
            if (!(e instanceof ResponseTooLargeError)) throw e
            signatureProblem = 'oversized'
          }
        }
      }
    } finally {
      clearTimeout(timer)
    }
    if (this.deps.updatePublicKey) {
      this.assertManifestSignature(this.deps.updatePublicKey, manifestBytes, signature, signatureProblem)
    }
    const manifestText = manifestBytes.toString('utf8')
    const parsed = parseUpdateManifest(manifestText, this.deps.platform, this.deps.arch)
    if (!parsed) {
      throw new Error(`Invalid update manifest in ${manifestFile}`)
    }
    const safeName = path.basename(parsed.path)
    if (!isFerryInstallerName(safeName, this.deps.platform, this.deps.arch)) {
      throw new Error(`Refusing unexpected installer in update manifest: ${safeName}`)
    }
    this.resolveInstallerUrl(parsed.path, safeName)
    return parsed
  }

  private async downloadAndVerify(manifest: UpdateManifest): Promise<string> {
    const safeName = path.basename(manifest.path)
    if (!isFerryInstallerName(safeName, this.deps.platform, this.deps.arch)) {
      throw new Error(`Invalid installer filename in update manifest: ${manifest.path}`)
    }
    if (!isValidSha512Base64(manifest.sha512)) {
      throw new Error(`Invalid SHA-512 digest in update manifest for ${safeName}`)
    }
    const downloadDir = this.ensurePrivateDownloadDir()
    const finalPath = path.join(downloadDir, safeName)
    const tmpPath = `${finalPath}.${randomBytes(8).toString('hex')}.tmp`

    const feedOrigin = new URL(this.getFeedBase()).origin
    const url = this.resolveInstallerUrl(manifest.path, safeName)

    const controller = new AbortController()
    let idleTimer: ReturnType<typeof setTimeout> | null = null
    const armIdleTimer = (): void => {
      if (idleTimer !== null) clearTimeout(idleTimer)
      idleTimer = setTimeout(
        () => controller.abort(new Error(`Installer download stalled for ${this.deps.downloadIdleTimeoutMs}ms`)),
        this.deps.downloadIdleTimeoutMs
      )
    }
    const clearIdleTimer = (): void => {
      if (idleTimer !== null) {
        clearTimeout(idleTimer)
        idleTimer = null
      }
    }

    let res: Response
    try {
      res = await this.fetchWithValidatedRedirects(url, controller.signal, feedOrigin, armIdleTimer)
    } catch (err) {
      clearIdleTimer()
      throw err
    }
    if (!res.ok || !res.body) {
      clearIdleTimer()
      await res.body?.cancel().catch(() => undefined)
      throw new Error(`Installer download failed (${res.status} ${res.statusText})`)
    }

    const total = Number(res.headers.get('content-length')) || manifest.size || 0
    const maxBytes =
      manifest.size && manifest.size > 0 ? Math.min(manifest.size, MAX_INSTALLER_BYTES) : MAX_INSTALLER_BYTES
    const hash = createHash('sha512')
    const fileStream = this.deps.createWriteStreamImpl(tmpPath, { flags: 'wx', mode: 0o600 })
    let streamError: Error | null = null
    fileStream.on('error', (err) => {
      if (!streamError) {
        streamError = err
        controller.abort(err)
      }
    })

    let transferred = 0
    const startedAt = Date.now()
    const reader = res.body.getReader()

    try {
      while (true) {
        armIdleTimer()
        const { done, value } = await reader.read()
        if (done) break
        if (streamError) throw streamError
        const buf = Buffer.from(value)
        transferred += buf.length
        if (transferred > maxBytes) {
          throw new Error(`Installer download exceeded expected size limit (${maxBytes} bytes)`)
        }
        hash.update(buf)
        if (!fileStream.write(buf)) {
          await waitForStreamDrain(fileStream, () => streamError, controller.signal)
        }
        if (streamError) throw streamError
        const elapsedSec = Math.max(0.001, (Date.now() - startedAt) / 1000)
        this.emit('download-progress', {
          percent: total > 0 ? Math.min(100, (transferred / total) * 100) : 0,
          bytesPerSecond: Math.round(transferred / elapsedSec),
          transferred,
          total
        })
      }
      armIdleTimer()
      await finishWriteStream(fileStream, () => streamError, controller.signal)
      clearIdleTimer()
    } catch (err) {
      clearIdleTimer()
      if (!controller.signal.aborted) {
        controller.abort(err)
      }
      await reader.cancel().catch(() => undefined)
      await closeWriteStream(fileStream)
      try {
        rmSync(tmpPath, { force: true })
      } catch {
        // Never mask the original download error with a cleanup error.
      }
      throw err
    }

    const actualSha512 = hash.digest('base64')
    if (actualSha512 !== manifest.sha512) {
      rmSync(tmpPath, { force: true })
      logSecurityEvent('updater.sha512_mismatch', { file: safeName, expected: manifest.sha512, actual: actualSha512 })
      throw new Error(`SHA-512 verification failed for ${safeName}`)
    }
    logAppEvent('info', 'updater.verified', { file: safeName, version: manifest.version })

    try {
      rmSync(finalPath, { force: true })
      let lastRenameErr: unknown = null
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          renameSync(tmpPath, finalPath)
          lastRenameErr = null
          break
        } catch (err) {
          lastRenameErr = err
          const code = (err as NodeJS.ErrnoException)?.code
          if (code !== 'EBUSY' && code !== 'EPERM') {
            throw err
          }
          await new Promise((r) => setTimeout(r, 50 * (attempt + 1)))
        }
      }
      if (lastRenameErr) {
        throw lastRenameErr
      }
    } catch (err) {
      try {
        rmSync(tmpPath, { force: true })
      } catch {
        // Best-effort cleanup.
      }
      throw err
    }
    return finalPath
  }

  clearDownloaded(): void {
    this.downloadedInstallerPath = null
    this.downloadedVersion = null
    this.downloadedSha512 = null
  }

  dispose(): void {
    if (this.exitTimer !== null) {
      clearTimeout(this.exitTimer)
      this.exitTimer = null
    }
    this.installPending = false
    this.clearDownloaded()
  }

  isInstallPendingOrScheduled(): boolean {
    return this.installPending || this.exitTimer !== null
  }

  async checkForUpdates(): Promise<CheckForUpdatesResult> {
    if (this.installPending || this.exitTimer !== null) {
      const currentVersion = host().appVersion ?? FALLBACK_APP_VERSION
      return { updateInfo: { version: this.downloadedVersion ?? currentVersion } }
    }
    if (this.checkInFlight) {
      return this.checkInFlight
    }
    if (this.downloadInFlight) {
      const currentVersion = host().appVersion ?? FALLBACK_APP_VERSION
      return {
        updateInfo: { version: this.pendingDownloadVersion ?? currentVersion },
        downloadPromise: this.downloadInFlight
      }
    }

    const run = (async (): Promise<CheckForUpdatesResult> => {
      logAppEvent('info', 'updater.check_start')
      this.emit('checking-for-update')
      const manifest = await this.fetchManifest()
      const currentVersion = host().appVersion ?? FALLBACK_APP_VERSION
      if (compareSemver(manifest.version, currentVersion) <= 0) {
        this.clearDownloaded()
        this.emit('update-not-available', { version: currentVersion })
        return { updateInfo: { version: currentVersion } }
      }

      logAppEvent('info', 'updater.available', { currentVersion, nextVersion: manifest.version })
      this.clearDownloaded()
      this.emit('update-available', { version: manifest.version })
      if (!this.autoDownload) {
        return { updateInfo: { version: manifest.version } }
      }

      this.pendingDownloadVersion = manifest.version
      const downloadPromise = this.downloadAndVerify(manifest)
        .then((installerPath) => {
          this.downloadedInstallerPath = installerPath
          this.downloadedVersion = manifest.version
          this.downloadedSha512 = manifest.sha512
          this.emit('update-downloaded', { version: manifest.version })
          return installerPath
        })
        .catch((err) => {
          this.clearDownloaded()
          const error = err instanceof Error ? err : new Error(String(err))
          this.emit('error', error)
          throw error
        })
        .finally(() => {
          if (this.downloadInFlight === downloadPromise) {
            this.downloadInFlight = null
            this.pendingDownloadVersion = null
          }
        })
      // Prevent Node unhandledRejection when callers observe outcome via events.
      void downloadPromise.catch(() => undefined)
      this.downloadInFlight = downloadPromise
      return { updateInfo: { version: manifest.version }, downloadPromise }
    })().finally(() => {
      if (this.checkInFlight === run) {
        this.checkInFlight = null
      }
    })

    this.checkInFlight = run
    return run
  }

  async quitAndInstall(isSilent = true, isForceRunAfter = true): Promise<void> {
    if (this.installPending || this.exitTimer !== null) {
      return
    }
    this.installPending = true
    try {
      const installerPath = this.downloadedInstallerPath
      const expectedSha512 = this.downloadedSha512
      if (!installerPath || !expectedSha512 || !existsSync(installerPath)) {
        this.clearDownloaded()
        throw new Error('No verified update installer is ready to launch')
      }

      let actualSha512: string
      try {
        actualSha512 = await computeFileSha512Base64(installerPath)
      } catch (err) {
        this.clearDownloaded()
        throw new Error(
          `Unable to verify update installer before launch: ${err instanceof Error ? err.message : String(err)}`
        )
      }
      if (actualSha512 !== expectedSha512) {
        this.clearDownloaded()
        logSecurityEvent('updater.pre_exec_sha512_mismatch', {
          file: path.basename(installerPath),
          expected: expectedSha512,
          actual: actualSha512
        })
        throw new Error(`SHA-512 verification failed before launching ${path.basename(installerPath)}`)
      }

      try {
        backupUserDataBeforeUpgrade(host().dataDir, host().appVersion ?? FALLBACK_APP_VERSION)
      } catch {
        // Host may not be initialized in isolated unit tests.
      }

      logAppEvent('info', 'updater.launch_installer', {
        file: path.basename(installerPath),
        version: this.downloadedVersion
      })

      if (this.deps.platform === 'darwin') {
        const child = this.deps.spawnImpl('open', [installerPath], {
          detached: true,
          stdio: 'ignore'
        })
        await waitForChildSpawn(child)
        child.unref()
      } else if (this.deps.platform === 'linux') {
        await this.launchLinuxUpdate(installerPath)
      } else {
        const args = ['--updated']
        if (isSilent) {
          args.push('/S')
        }
        if (isForceRunAfter) {
          args.push('--force-run')
        }
        const child = this.deps.spawnImpl(installerPath, args, {
          detached: true,
          stdio: 'ignore'
        })
        await waitForChildSpawn(child)
        child.unref()
      }

      this.exitTimer = setTimeout(() => {
        this.exitTimer = null
        this.deps.exitImpl(0)
      }, this.deps.exitDelayMs)
    } finally {
      this.installPending = false
    }
  }

  private resolveWritableLinuxPortableRoot(): string | null {
    const execPath = this.deps.execPath
    const binDir = path.dirname(execPath)
    const ferryLibDir = path.dirname(binDir)
    const libDir = path.dirname(ferryLibDir)
    if (
      path.basename(execPath) !== 'node' ||
      path.basename(binDir) !== 'bin' ||
      path.basename(ferryLibDir) !== 'ferry' ||
      path.basename(libDir) !== 'lib'
    ) {
      return null
    }
    const portableRoot = path.dirname(libDir)
    if (!existsSync(path.join(portableRoot, 'ferry')) || existsSync(path.join(ferryLibDir, '.packaged'))) {
      return null
    }
    try {
      accessSync(path.dirname(portableRoot), constants.W_OK)
      accessSync(portableRoot, constants.W_OK)
      return portableRoot
    } catch {
      return null
    }
  }

  private async launchLinuxUpdate(installerPath: string): Promise<void> {
    const portableRoot = this.resolveWritableLinuxPortableRoot()
    if (!portableRoot) {
      const child = this.deps.spawnImpl('xdg-open', [path.dirname(installerPath)], {
        detached: true,
        stdio: 'ignore'
      })
      await waitForChildSpawn(child)
      child.unref()
      return
    }
    const parentDir = path.dirname(portableRoot)
    const stagingDir = mkdtempSync(path.join(parentDir, '.ferry-update-'))
    const backupDir = `${portableRoot}.bak.${process.pid}`
    try {
      this.deps.execFileSyncImpl('tar', ['-xzf', installerPath, '--strip-components=1', '-C', stagingDir], {
        stdio: 'ignore'
      })
      if (!existsSync(path.join(stagingDir, 'ferry')) || !existsSync(path.join(stagingDir, 'lib', 'ferry', 'bin', 'node'))) {
        throw new Error('Extracted Linux update archive is missing Ferry binaries')
      }
      const swapScript = [
        'trap \'rm -rf "$3"\' EXIT',
        'i=0',
        'while kill -0 "$1" 2>/dev/null; do i=$((i + 1)); if [ "$i" -ge 300 ]; then exit 1; fi; sleep 0.1; done',
        'rm -rf "$4"',
        'if mv "$2" "$4"; then',
        '  if mv "$3" "$2"; then',
        '    rm -rf "$4"',
        '    exec "$2/ferry" >/dev/null 2>&1 &',
        '  else',
        '    mv "$4" "$2"',
        '    exit 1',
        '  fi',
        'else',
        '  exit 1',
        'fi'
      ].join('\n')
      const child = this.deps.spawnImpl('/bin/sh', ['-c', swapScript, 'ferry-updater', String(process.pid), portableRoot, stagingDir, backupDir], {
        detached: true,
        stdio: 'ignore'
      })
      await waitForChildSpawn(child)
      child.unref()
    } catch (err) {
      rmSync(stagingDir, { recursive: true, force: true })
      throw err
    }
  }

  getDownloadedInfo(): { version: string | null; installerPath: string | null } {
    return { version: this.downloadedVersion, installerPath: this.downloadedInstallerPath }
  }
}

let singleton: SidecarUpdater | null = null

export function getSidecarUpdater(): SidecarUpdater {
  if (!singleton) {
    singleton = new SidecarUpdater()
  }
  return singleton
}

export function resetSidecarUpdaterForTests(): void {
  singleton?.dispose()
  singleton = null
}
