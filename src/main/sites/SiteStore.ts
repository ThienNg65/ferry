import type Conf from 'conf'
import { randomUUID } from 'crypto'
import { host } from '../host/host'
import { decrypt, encrypt } from '../host/secrets'
import { openSafeConf } from '../host/storeHelpers'
import { SshError } from '../ssh/errors'
import {
  SITE_HIGHLIGHT_PROFILES,
  type AuthMethod,
  type JumpHostConfig,
  type JumpHostInfo,
  type ProxyConfig,
  type ProxyInfo,
  type Site,
  type SiteEnvironment,
  type SiteHighlightProfile,
  type SiteInput,
  type TunnelRule
} from '../../shared/contract'

/** On-disk shape of a saved jump-host hop — secrets encrypted-at-rest like the top-level site. */
interface StoredJumpHost {
  host: string
  port: number
  username: string
  authMethod: 'password' | 'privateKey'
  privateKeyPath?: string
  secretPassword?: string
  secretPassphrase?: string
}

/** On-disk shape of a saved per-site proxy override — secret encrypted-at-rest like every other credential here. */
interface StoredProxy {
  type: 'socks5' | 'http'
  host: string
  port: number
  username?: string
  secretPassword?: string
}

/** On-disk shape of a saved site — secrets are encrypted-at-rest, never plaintext. */
interface StoredSite {
  id: string
  name: string
  host: string
  port: number
  username: string
  authMethod: AuthMethod
  privateKeyPath?: string
  agentPath?: string
  forwardAgent?: boolean
  remoteInitialPath?: string
  localInitialPath?: string
  webBaseUrl?: string
  webRootPath?: string
  /** Base64 ciphertext from `safeStorage.encryptString`. */
  secretPassword?: string
  /** Base64 ciphertext from `safeStorage.encryptString`. */
  secretPassphrase?: string
  jumpHosts?: StoredJumpHost[]
  /** Legacy single-hop field from before multi-hop chaining — only ever read (see `storedJumpHosts` below), never written by current code. */
  jumpHost?: StoredJumpHost
  proxyMode?: 'inherit' | 'none' | 'custom'
  proxy?: StoredProxy
  group?: string
  environment?: SiteEnvironment
  tunnels?: TunnelRule[]
  terminalHighlightProfile?: SiteHighlightProfile
  createdAt: string
  updatedAt: string
}

/** Reads a site's jump-host chain, tolerating an old on-disk record that still only has the legacy singular `jumpHost` field (no migration script — just a defensive read fallback, matching this store's existing tolerant style). */
function storedJumpHosts(s: Pick<StoredSite, 'jumpHosts' | 'jumpHost'>): StoredJumpHost[] {
  return s.jumpHosts ?? (s.jumpHost ? [s.jumpHost] : [])
}

type StoreSchema = {
  schemaVersion?: number
  sites: StoredSite[]
}

/**
 * Retains a secret only when the current auth method actually uses it —
 * otherwise returns `undefined` (clearing it) even if an old encrypted value
 * exists. Without this, switching a site from password auth to privateKey/agent
 * would leave the stale password ciphertext in the store forever, and
 * `SessionManager`'s keyboard-interactive auto-answer would keep replaying it
 * into any prompt matching `/password/i` regardless of the site's configured
 * auth method.
 */
export function pickSecret(wants: boolean, provided: string | undefined, existing: string | undefined): string | undefined {
  if (!wants) {
    return undefined
  }
  return provided !== undefined ? encrypt(provided) : existing
}

/** A saved proxy password is only carried over while it still points at the same proxy; otherwise it would be replayed to a different server. */
export function keepSecretIfSameEndpoint(
  next: { type: string; host: string; port: number },
  existing: { type: string; host: string; port: number } | null | undefined,
  existingSecret: string | undefined
): string | undefined {
  if (!existing) return undefined
  const sameHost = existing.host.trim().toLowerCase() === next.host.trim().toLowerCase()
  return existing.type === next.type && sameHost && existing.port === next.port ? existingSecret : undefined
}

function toPublicJumpHost(j: StoredJumpHost): JumpHostInfo {
  return {
    host: j.host,
    port: j.port,
    username: j.username,
    authMethod: j.authMethod,
    privateKeyPath: j.privateKeyPath,
    hasPassword: Boolean(j.secretPassword),
    hasPassphrase: Boolean(j.secretPassphrase)
  }
}

function toStoredJumpHost(j: JumpHostConfig, existing?: StoredJumpHost): StoredJumpHost {
  return {
    host: j.host,
    port: j.port,
    username: j.username,
    authMethod: j.authMethod,
    privateKeyPath: j.privateKeyPath,
    secretPassword: pickSecret(j.authMethod === 'password', j.password, existing?.secretPassword),
    secretPassphrase: pickSecret(j.authMethod === 'privateKey', j.passphrase, existing?.secretPassphrase)
  }
}

/**
 * Maps an incoming jump-host chain to its stored form, matching each hop to
 * its `sourceIndex` (when provided by the UI) or its current array index so
 * unchanged passwords/passphrases are preserved even after reordering hops.
 */
function toStoredJumpHosts(hops: JumpHostConfig[], existing: StoredJumpHost[]): StoredJumpHost[] {
  return hops.map((hop, i) => {
    const prev =
      hop.sourceIndex === -1
        ? undefined
        : hop.sourceIndex !== undefined
          ? existing[hop.sourceIndex]
          : existing[i]
    return toStoredJumpHost(hop, prev)
  })
}

function toPublicProxy(p: StoredProxy): ProxyInfo {
  return {
    type: p.type,
    host: p.host,
    port: p.port,
    username: p.username,
    hasPassword: Boolean(p.secretPassword)
  }
}

function toStoredProxy(p: ProxyConfig, existing?: StoredProxy): StoredProxy {
  return {
    type: p.type,
    host: p.host,
    port: p.port,
    username: p.username,
    // A proxy always uses its password (no auth-method branch to gate on,
    // unlike sites/jump-hosts) — `wants` is unconditionally true.
    secretPassword: pickSecret(true, p.password, keepSecretIfSameEndpoint(p, existing, existing?.secretPassword))
  }
}

function toPublicSite(s: StoredSite): Site {
  return {
    id: s.id,
    name: s.name,
    host: s.host,
    port: s.port,
    username: s.username,
    authMethod: s.authMethod,
    privateKeyPath: s.privateKeyPath,
    agentPath: s.agentPath,
    ...(s.forwardAgent ? { forwardAgent: true } : {}),
    remoteInitialPath: s.remoteInitialPath,
    localInitialPath: s.localInitialPath,
    webBaseUrl: s.webBaseUrl,
    webRootPath: s.webRootPath,
    hasPassword: Boolean(s.secretPassword),
    hasPassphrase: Boolean(s.secretPassphrase),
    jumpHosts: storedJumpHosts(s).length > 0 ? storedJumpHosts(s).map(toPublicJumpHost) : undefined,
    proxyMode: s.proxyMode,
    proxy: s.proxy ? toPublicProxy(s.proxy) : undefined,
    group: s.group,
    environment: s.environment,
    tunnels: s.tunnels && s.tunnels.length > 0 ? s.tunnels : undefined,
    ...(s.terminalHighlightProfile ? { terminalHighlightProfile: s.terminalHighlightProfile } : {}),
    createdAt: s.createdAt,
    updatedAt: s.updatedAt
  }
}

function normalizeStoredAuthMethod(raw: unknown): AuthMethod {
  return raw === 'privateKey' || raw === 'agent' ? raw : 'password'
}

function normalizeStoredSite(raw: unknown): StoredSite | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null
  }
  const s = raw as Record<string, unknown>
  if (typeof s.id !== 'string' || !s.id || typeof s.host !== 'string' || typeof s.username !== 'string') {
    return null
  }
  const port = typeof s.port === 'number' && Number.isInteger(s.port) && s.port >= 1 && s.port <= 65535 ? s.port : 22
  const rawJumps = Array.isArray(s.jumpHosts)
    ? s.jumpHosts
    : s.jumpHost && typeof s.jumpHost === 'object' && !Array.isArray(s.jumpHost)
      ? [s.jumpHost]
      : undefined
  const jumpHosts = rawJumps
    ?.filter((h): h is StoredJumpHost =>
      Boolean(
        h &&
          typeof h === 'object' &&
          !Array.isArray(h) &&
          typeof (h as StoredJumpHost).host === 'string' &&
          typeof (h as StoredJumpHost).username === 'string'
      )
    )
    .map((h) => ({
      ...h,
      port: typeof h.port === 'number' && Number.isInteger(h.port) && h.port >= 1 && h.port <= 65535 ? h.port : 22,
      authMethod: h.authMethod === 'privateKey' ? ('privateKey' as const) : ('password' as const)
    }))

  const rawProxy = s.proxy as Record<string, unknown> | undefined
  const proxy =
    rawProxy &&
    typeof rawProxy === 'object' &&
    !Array.isArray(rawProxy) &&
    (rawProxy.type === 'socks5' || rawProxy.type === 'http') &&
    typeof rawProxy.host === 'string' &&
    typeof rawProxy.port === 'number' &&
    Number.isInteger(rawProxy.port) &&
    rawProxy.port >= 1 &&
    rawProxy.port <= 65535
      ? (rawProxy as unknown as StoredProxy)
      : undefined

  return {
    ...(s as unknown as StoredSite),
    name: typeof s.name === 'string' && s.name ? s.name : s.host,
    port,
    authMethod: normalizeStoredAuthMethod(s.authMethod),
    forwardAgent: s.forwardAgent === true ? true : undefined,
    // Persist only the validated array shape; malformed containers must not
    // survive the spread above and later reach consumers that call `.map()`.
    jumpHosts: jumpHosts ?? [],
    // The legacy field has already been folded into `jumpHosts` when valid.
    jumpHost: undefined,
    terminalHighlightProfile:
      typeof s.terminalHighlightProfile === 'string' &&
      SITE_HIGHLIGHT_PROFILES.includes(s.terminalHighlightProfile as SiteHighlightProfile)
        ? (s.terminalHighlightProfile as SiteHighlightProfile)
        : undefined,
    ...(proxy ? { proxy } : { proxy: undefined })
  }
}

/**
 * Migrates legacy single-hop records while preserving malformed entries for
 * the defensive read normalizer to discard without blocking the whole store.
 */
export function migrateLegacySiteRecords(current: unknown): unknown[] | null {
  if (!Array.isArray(current)) return null
  let changed = false
  const migrated = current.map((raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return raw
    }
    const site = raw as Record<string, unknown>
    if (!site.jumpHosts && site.jumpHost) {
      changed = true
      const { jumpHost, ...rest } = site
      return { ...rest, jumpHosts: [jumpHost] }
    }
    return raw
  })
  return changed ? migrated : null
}

/**
 * Persists saved connection profiles to `sites.json` under the OS userData
 * directory. Secrets are encrypted with `host().encrypt` (DPAPI-backed AES-GCM
 * on Windows) and only ever decrypted in-process at connect-time — the
 * renderer receives `hasPassword`/`hasPassphrase` booleans, never plaintext.
 */
export class SiteStore {
  private static instance: SiteStore | null = null
  private _store: Conf<StoreSchema> | null = null

  private get store(): Conf<StoreSchema> {
    if (!this._store) {
      this._store = openSafeConf<StoreSchema>({
        cwd: host().dataDir,
        configName: 'sites',
        defaults: { schemaVersion: 1, sites: [] },
        schemaVersion: 1,
        migrate: (store) => {
          const migrated = migrateLegacySiteRecords(store.get('sites'))
          if (migrated) {
            store.set('sites', migrated as StoredSite[])
          }
        }
      })
    }
    return this._store
  }

  static getInstance(): SiteStore {
    if (SiteStore.instance === null) {
      SiteStore.instance = new SiteStore()
    }
    return SiteStore.instance
  }

  private readSites(): StoredSite[] {
    const raw = this.store.get('sites')
    if (!Array.isArray(raw)) {
      return []
    }
    const out: StoredSite[] = []
    for (const item of raw) {
      const normalized = normalizeStoredSite(item)
      if (normalized) {
        out.push(normalized)
      }
    }
    return out
  }

  list(): Site[] {
    return this.readSites().map(toPublicSite)
  }

  exportSites(): string {
    const payload = {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      sites: this.list()
    }
    return JSON.stringify(payload, null, 2)
  }

  private toStoredNew(input: SiteInput, now: string): StoredSite {
    return {
      id: randomUUID(),
      name: input.name,
      host: input.host,
      port: input.port,
      username: input.username,
      authMethod: input.authMethod,
      privateKeyPath: input.privateKeyPath,
      agentPath: input.agentPath,
      forwardAgent: input.forwardAgent ? true : undefined,
      remoteInitialPath: input.remoteInitialPath,
      localInitialPath: input.localInitialPath,
      webBaseUrl: input.webBaseUrl,
      webRootPath: input.webRootPath,
      secretPassword: pickSecret(input.authMethod === 'password', input.password, undefined),
      secretPassphrase: pickSecret(input.authMethod === 'privateKey', input.passphrase, undefined),
      jumpHosts: input.jumpHosts ? toStoredJumpHosts(input.jumpHosts, []) : undefined,
      proxyMode: input.proxyMode,
      proxy: input.proxyMode === 'custom' && input.proxy ? toStoredProxy(input.proxy) : undefined,
      group: input.group || undefined,
      environment: input.environment,
      tunnels: input.tunnels && input.tunnels.length > 0 ? input.tunnels : undefined,
      ...(input.terminalHighlightProfile ? { terminalHighlightProfile: input.terminalHighlightProfile } : {}),
      createdAt: now,
      updatedAt: now
    }
  }

  create(input: SiteInput): Site {
    const stored = this.toStoredNew(input, new Date().toISOString())
    const sites = this.readSites()
    sites.push(stored)
    this.store.set('sites', sites)
    return toPublicSite(stored)
  }

  /** Atomically appends multiple sites in a single store write. */
  createMany(inputs: SiteInput[]): Site[] {
    if (inputs.length === 0) return []
    const now = new Date().toISOString()
    const created = inputs.map((input) => this.toStoredNew(input, now))
    const sites = this.readSites()
    this.store.set('sites', [...sites, ...created])
    return created.map(toPublicSite)
  }

  update(id: string, input: SiteInput): Site {
    const sites = this.readSites()
    const idx = sites.findIndex((s) => s.id === id)
    if (idx === -1) {
      throw new SshError('NOT_FOUND', `Site ${id} not found`)
    }
    const existing = sites[idx]
    const updated: StoredSite = {
      ...existing,
      name: input.name,
      host: input.host,
      port: input.port,
      username: input.username,
      authMethod: input.authMethod,
      privateKeyPath: input.privateKeyPath,
      agentPath: input.agentPath,
      forwardAgent: input.forwardAgent ? true : undefined,
      remoteInitialPath: input.remoteInitialPath,
      localInitialPath: input.localInitialPath,
      webBaseUrl: input.webBaseUrl,
      webRootPath: input.webRootPath,
      secretPassword: pickSecret(input.authMethod === 'password', input.password, existing.secretPassword),
      secretPassphrase: pickSecret(input.authMethod === 'privateKey', input.passphrase, existing.secretPassphrase),
      jumpHosts: input.jumpHosts ? toStoredJumpHosts(input.jumpHosts, storedJumpHosts(existing)) : undefined,
      // Clear the legacy singular field once the site is saved under the new
      // array shape, so `storedJumpHosts()`'s fallback never resurrects a
      // stale single hop alongside (or in place of) the current chain.
      jumpHost: undefined,
      proxyMode: input.proxyMode,
      proxy: input.proxyMode === 'custom' && input.proxy ? toStoredProxy(input.proxy, existing.proxy) : undefined,
      group: input.group || undefined,
      environment: input.environment,
      tunnels: input.tunnels && input.tunnels.length > 0 ? input.tunnels : undefined,
      terminalHighlightProfile: input.terminalHighlightProfile,
      updatedAt: new Date().toISOString()
    }
    sites[idx] = updated
    this.store.set('sites', sites)
    return toPublicSite(updated)
  }

  delete(id: string): void {
    const sites = this.readSites().filter((s) => s.id !== id)
    this.store.set('sites', sites)
  }

  /** Clones a saved site (new id/name/timestamps) — encrypted secrets are copied as-is, no re-encryption needed. */
  duplicate(id: string): Site {
    const sites = this.readSites()
    const existing = sites.find((s) => s.id === id)
    if (!existing) {
      throw new SshError('NOT_FOUND', `Site ${id} not found`)
    }
    const now = new Date().toISOString()
    const copy: StoredSite = {
      ...existing,
      id: randomUUID(),
      name: `${existing.name} copy`,
      createdAt: now,
      updatedAt: now
    }
    sites.push(copy)
    this.store.set('sites', sites)
    return toPublicSite(copy)
  }

  /** Removes all saved sites and their encrypted credentials. */
  clear(): void {
    this.store.set('sites', [])
  }

  /** Raw stored record (still has ciphertext, not decrypted) — main-process only. */
  getRaw(id: string): StoredSite | undefined {
    return this.readSites().find((s) => s.id === id)
  }

  /** Decrypts a site's secrets for connecting. Never returned to the renderer. */
  getDecryptedSecrets(id: string): { password?: string; passphrase?: string } {
    const site = this.getRaw(id)
    if (!site) {
      throw new SshError('NOT_FOUND', `Site ${id} not found`)
    }
    return { password: decrypt(site.secretPassword), passphrase: decrypt(site.secretPassphrase) }
  }

  /**
   * A site's jump-host chain, fully hydrated with decrypted secrets and
   * ready to hand straight to `SessionManager.connect()`. Tolerates a
   * pre-multi-hop on-disk record that still only has the legacy singular
   * `jumpHost` field (via `storedJumpHosts`'s fallback). Never returned to
   * the renderer — main-process only, at connect-time.
   */
  getDecryptedJumpHosts(id: string): JumpHostConfig[] {
    const site = this.getRaw(id)
    if (!site) {
      return []
    }
    return storedJumpHosts(site).map((j) => ({
      host: j.host,
      port: j.port,
      username: j.username,
      authMethod: j.authMethod,
      privateKeyPath: j.privateKeyPath,
      password: j.authMethod === 'password' ? decrypt(j.secretPassword) : undefined,
      passphrase: j.authMethod === 'privateKey' ? decrypt(j.secretPassphrase) : undefined
    }))
  }

  /**
   * A site's own custom proxy override, fully hydrated with its decrypted
   * password — only present when `proxyMode === 'custom'`. Resolving
   * `'inherit'` against the app-wide default is the caller's job (see
   * `SessionManager.connect()`), not this store's. Never returned to the
   * renderer — main-process only, at connect-time.
   */
  getDecryptedProxy(id: string): ProxyConfig | undefined {
    const site = this.getRaw(id)
    if (!site?.proxy || site.proxyMode !== 'custom') {
      return undefined
    }
    return {
      type: site.proxy.type,
      host: site.proxy.host,
      port: site.proxy.port,
      username: site.proxy.username,
      password: decrypt(site.proxy.secretPassword)
    }
  }
}
