import type Conf from 'conf'
import { getBuiltinGeminiKey, hasBuiltinGeminiKey, isCompanionAiProviderAvailable } from '../companion/availableProviders'
import { host } from '../host/host'
import { decrypt, encrypt } from '../host/secrets'
import { openSafeConf } from '../host/storeHelpers'
import { keepSecretIfSameEndpoint } from '../sites/SiteStore'
import {
  DEFAULT_BUILTIN_GEMINI_MODEL,
  DEFAULT_GEMINI_ENDPOINT,
  defaultTerminalHighlightConfig,
  normalizeGeminiModel,
  sanitizeTerminalHighlightConfig,
  type AppSettings,
  type CompanionAiConfigInfo,
  type CompanionAiConfigInput,
  type CompanionAiProvider,
  type ProxyConfig,
  type TerminalHighlightConfig,
  type TermsAcceptance
} from '../../shared/contract'

function normalizeProvider(raw: unknown): CompanionAiProvider {
  return raw === 'gemini' || raw === 'ferry-pro' || raw === 'ferry-builtin' ? raw : 'none'
}

/**
 * The provider to use now: a provider this build does not offer (Ferry Pro in the Mac App Store
 * build) reads as `none`. Its saved key stays on disk, so a build that offers it again finds it.
 */
function activeProvider(raw: unknown): CompanionAiProvider {
  const provider = normalizeProvider(raw)
  return isCompanionAiProviderAvailable(provider) ? provider : 'none'
}

/** On-disk shape of the app-wide default proxy — secret encrypted-at-rest, same discipline as SiteStore. */
interface StoredProxy {
  type: 'socks5' | 'http'
  host: string
  port: number
  username?: string
  secretPassword?: string
}

type ActiveCompanionAiProvider = Exclude<CompanionAiProvider, 'none'>

interface StoredCompanionAi {
  provider: CompanionAiProvider
  endpoint: string
  model: string
  /** Legacy single-slot encrypted key, migrated into `secretApiKeys`. */
  secretApiKey?: string
  /** Per-provider encrypted keys so switching gemini <-> ferry-pro <-> none preserves saved keys. */
  secretApiKeys?: Partial<Record<ActiveCompanionAiProvider, string>>
  /** Per-provider bound endpoint origins (`URL.origin`) so saved keys are never replayed to a different origin across switches. */
  secretApiKeyOrigins?: Partial<Record<ActiveCompanionAiProvider, string>>
}

function collectProviderSecrets(
  stored: StoredCompanionAi | null | undefined
): Partial<Record<ActiveCompanionAiProvider, string>> {
  const keys: Partial<Record<ActiveCompanionAiProvider, string>> = {}
  if (stored?.secretApiKeys) {
    if (typeof stored.secretApiKeys.gemini === 'string' && stored.secretApiKeys.gemini) {
      keys.gemini = stored.secretApiKeys.gemini
    }
    if (typeof stored.secretApiKeys['ferry-pro'] === 'string' && stored.secretApiKeys['ferry-pro']) {
      keys['ferry-pro'] = stored.secretApiKeys['ferry-pro']
    }
  }
  const storedProvider = normalizeProvider(stored?.provider)
  if (storedProvider !== 'none' && typeof stored?.secretApiKey === 'string' && stored.secretApiKey && !keys[storedProvider]) {
    keys[storedProvider] = stored.secretApiKey
  }
  return keys
}

function collectProviderKeyOrigins(
  stored: StoredCompanionAi | null | undefined
): Partial<Record<ActiveCompanionAiProvider, string>> {
  const origins: Partial<Record<ActiveCompanionAiProvider, string>> = {}
  if (stored?.secretApiKeyOrigins) {
    const geminiOrigin = normalizeOrigin(stored.secretApiKeyOrigins.gemini)
    if (geminiOrigin) origins.gemini = geminiOrigin
    const proOrigin = normalizeOrigin(stored.secretApiKeyOrigins['ferry-pro'])
    if (proOrigin) origins['ferry-pro'] = proOrigin
  }
  const storedProvider = normalizeProvider(stored?.provider)
  if (storedProvider !== 'none' && !origins[storedProvider]) {
    const legacyEndpoint = stored?.endpoint || (storedProvider === 'gemini' ? DEFAULT_GEMINI_ENDPOINT : '')
    const legacyOrigin = normalizeOrigin(legacyEndpoint)
    if (legacyOrigin) {
      origins[storedProvider] = legacyOrigin
    }
  }
  return origins
}

function tryDecryptApiKey(cipher: string | undefined): string | undefined {
  if (!cipher) return undefined
  try {
    const plain = decrypt(cipher)
    return plain && plain.trim() ? plain : undefined
  } catch {
    return undefined
  }
}

type StoreSchema = {
  schemaVersion?: number
  openTabSiteIds: string[]
  bandwidthLimitKBps: number | null
  defaultProxy: StoredProxy | null
  autoCheckUpdates: boolean
  historyRetentionDays: number | null
  termsAcceptance: TermsAcceptance | null
  uiPrefs: Record<string, string>
  companionAi: StoredCompanionAi | null
  terminalHighlight?: TerminalHighlightConfig
}

function normalizeOrigin(endpoint: unknown): string | null {
  if (typeof endpoint !== 'string') return null
  const trimmed = endpoint.trim()
  if (!trimmed) return null
  try {
    return new URL(trimmed).origin
  } catch {
    return null
  }
}

function defaultStoreState(): StoreSchema {
  return {
    schemaVersion: 1,
    openTabSiteIds: [],
    bandwidthLimitKBps: null,
    defaultProxy: null,
    autoCheckUpdates: true,
    historyRetentionDays: 90,
    termsAcceptance: null,
    uiPrefs: {},
    companionAi: null,
    terminalHighlight: defaultTerminalHighlightConfig()
  }
}

function sanitizeOpenTabSiteIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((id): id is string => typeof id === 'string' && id.length > 0)
}

function sanitizeBandwidthLimit(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : null
}

function sanitizeStoredProxy(raw: unknown): StoredProxy | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const p = raw as Record<string, unknown>
  if ((p.type !== 'socks5' && p.type !== 'http') || typeof p.host !== 'string' || !p.host) {
    return null
  }
  if (typeof p.port !== 'number' || !Number.isInteger(p.port) || p.port < 1 || p.port > 65535) {
    return null
  }
  return {
    type: p.type,
    host: p.host,
    port: p.port,
    username: typeof p.username === 'string' && p.username ? p.username : undefined,
    secretPassword: typeof p.secretPassword === 'string' && p.secretPassword ? p.secretPassword : undefined
  }
}

function sanitizeHistoryRetentionDays(raw: unknown): number | null {
  if (raw === null) return null
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 3650) {
    return raw
  }
  return 90
}

function sanitizeTermsAcceptance(raw: unknown): TermsAcceptance | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const t = raw as Record<string, unknown>
  if (typeof t.version !== 'string' || !t.version || typeof t.acceptedAt !== 'string' || !t.acceptedAt) {
    return null
  }
  return { version: t.version, acceptedAt: t.acceptedAt }
}

function sanitizeUiPrefs(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const clean: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (key.startsWith('ferry:ui:') && typeof value === 'string') {
      clean[key] = value
    }
  }
  return clean
}

/**
 * Persists small app-wide settings to `app-settings.json` under the OS
 * userData directory — mirrors {@link SiteStore}'s persistence pattern, but
 * for state that isn't a saved site (which tabs were open; the global
 * transfer bandwidth cap; the default proxy any site's `proxyMode: 'inherit'`
 * falls back to).
 */
export class AppSettingsStore {
  private static instance: AppSettingsStore | null = null
  private _store: Conf<StoreSchema> | null = null

  private get store(): Conf<StoreSchema> {
    if (!this._store) {
      this._store = openSafeConf<StoreSchema>({
        cwd: host().dataDir,
        configName: 'app-settings',
        schemaVersion: 1,
        defaults: defaultStoreState()
      })
    }
    return this._store
  }

  static getInstance(): AppSettingsStore {
    if (AppSettingsStore.instance === null) {
      AppSettingsStore.instance = new AppSettingsStore()
    }
    return AppSettingsStore.instance
  }

  get(): AppSettings {
    const proxy = sanitizeStoredProxy(this.store.get('defaultProxy'))
    const rawAutoCheck = this.store.get('autoCheckUpdates')
    return {
      openTabSiteIds: sanitizeOpenTabSiteIds(this.store.get('openTabSiteIds')),
      bandwidthLimitKBps: sanitizeBandwidthLimit(this.store.get('bandwidthLimitKBps')),
      defaultProxy: proxy
        ? { type: proxy.type, host: proxy.host, port: proxy.port, username: proxy.username, hasPassword: Boolean(proxy.secretPassword) }
        : undefined,
      autoCheckUpdates: typeof rawAutoCheck === 'boolean' ? rawAutoCheck : true,
      historyRetentionDays: sanitizeHistoryRetentionDays(this.store.get('historyRetentionDays')),
      termsAcceptance: sanitizeTermsAcceptance(this.store.get('termsAcceptance')),
      uiPrefs: sanitizeUiPrefs(this.store.get('uiPrefs'))
    }
  }

  setOpenTabSiteIds(siteIds: string[]): void {
    this.store.set('openTabSiteIds', siteIds)
  }

  removeOpenTabSiteId(siteId: string): void {
    const current = this.store.get('openTabSiteIds')
    if (!Array.isArray(current) || !current.includes(siteId)) return
    this.store.set('openTabSiteIds', current.filter((id) => id !== siteId))
  }

  setAutoCheckUpdates(enabled: boolean): void {
    this.store.set('autoCheckUpdates', enabled)
  }

  setHistoryRetentionDays(days: number | null): void {
    this.store.set('historyRetentionDays', days)
  }

  acceptTerms(version: string): TermsAcceptance {
    const record: TermsAcceptance = { version, acceptedAt: new Date().toISOString() }
    this.store.set('termsAcceptance', record)
    return record
  }

  setUiPref(key: string, value: string | null): void {
    const next = sanitizeUiPrefs(this.store.get('uiPrefs'))
    if (value === null) {
      delete next[key]
    } else {
      next[key] = value
    }
    this.store.set('uiPrefs', next)
  }

  reset(): void {
    this.store.store = defaultStoreState()
  }

  getCompanionAiConfig(): CompanionAiConfigInfo {
    const stored = this.store.get('companionAi')
    if (!stored && isCompanionAiProviderAvailable('ferry-builtin') && hasBuiltinGeminiKey()) {
      return {
        provider: 'ferry-builtin',
        endpoint: DEFAULT_GEMINI_ENDPOINT,
        model: DEFAULT_BUILTIN_GEMINI_MODEL,
        hasApiKey: false
      }
    }
    const provider = activeProvider(stored?.provider)
    if (!stored || provider === 'none') {
      return { provider: 'none', endpoint: '', model: '', hasApiKey: false }
    }
    if (provider === 'ferry-builtin') {
      if (!hasBuiltinGeminiKey()) {
        return { provider: 'none', endpoint: '', model: '', hasApiKey: false }
      }
      return {
        provider: 'ferry-builtin',
        endpoint: DEFAULT_GEMINI_ENDPOINT,
        model: DEFAULT_BUILTIN_GEMINI_MODEL,
        hasApiKey: false
      }
    }
    const keys = collectProviderSecrets(stored)
    const hasApiKey = Boolean(tryDecryptApiKey(keys[provider]))
    return {
      provider,
      endpoint: stored.endpoint || (provider === 'gemini' ? DEFAULT_GEMINI_ENDPOINT : ''),
      model: normalizeGeminiModel(stored.model),
      hasApiKey
    }
  }

  setCompanionAiConfig(input: CompanionAiConfigInput): CompanionAiConfigInfo {
    const provider = activeProvider(input.provider)
    const existing = this.store.get('companionAi')
    const secretApiKeys = collectProviderSecrets(existing)
    const secretApiKeyOrigins = collectProviderKeyOrigins(existing)

    if (provider === 'none') {
      const hasAnyKeys = Object.keys(secretApiKeys).length > 0
      this.store.set(
        'companionAi',
        hasAnyKeys
          ? { provider: 'none', endpoint: '', model: '', secretApiKeys, secretApiKeyOrigins }
          : { provider: 'none', endpoint: '', model: '' }
      )
      return { provider: 'none', endpoint: '', model: '', hasApiKey: false }
    }

    if (provider === 'ferry-builtin') {
      const next: StoredCompanionAi = {
        provider: 'ferry-builtin',
        endpoint: DEFAULT_GEMINI_ENDPOINT,
        model: DEFAULT_BUILTIN_GEMINI_MODEL,
        secretApiKeys,
        secretApiKeyOrigins
      }
      this.store.set('companionAi', next)
      return {
        provider: 'ferry-builtin',
        endpoint: DEFAULT_GEMINI_ENDPOINT,
        model: DEFAULT_BUILTIN_GEMINI_MODEL,
        hasApiKey: false
      }
    }

    const rawEndpoint = input.endpoint.trim()
    const resolvedEndpoint = rawEndpoint || (provider === 'gemini' ? DEFAULT_GEMINI_ENDPOINT : '')
    const nextOrigin = normalizeOrigin(resolvedEndpoint)

    if (input.apiKey !== undefined) {
      const trimmedKey = input.apiKey.trim()
      if (trimmedKey) {
        secretApiKeys[provider] = encrypt(trimmedKey)
        if (nextOrigin) {
          secretApiKeyOrigins[provider] = nextOrigin
        } else {
          delete secretApiKeyOrigins[provider]
        }
      } else {
        delete secretApiKeys[provider]
        delete secretApiKeyOrigins[provider]
      }
    } else {
      const storedOrigin =
        secretApiKeyOrigins[provider] ??
        (existing && normalizeProvider(existing.provider) === provider
          ? normalizeOrigin(existing.endpoint || (provider === 'gemini' ? DEFAULT_GEMINI_ENDPOINT : ''))
          : null)
      if (!storedOrigin || !nextOrigin || storedOrigin !== nextOrigin) {
        delete secretApiKeys[provider]
        delete secretApiKeyOrigins[provider]
      }
    }

    const next: StoredCompanionAi = {
      provider,
      endpoint: resolvedEndpoint,
      model: normalizeGeminiModel(input.model),
      secretApiKeys,
      secretApiKeyOrigins
    }
    this.store.set('companionAi', next)
    return {
      provider: next.provider,
      endpoint: next.endpoint,
      model: next.model,
      hasApiKey: Boolean(tryDecryptApiKey(secretApiKeys[provider]))
    }
  }

  getDecryptedCompanionAiConfig(): (CompanionAiConfigInfo & { apiKey?: string }) | null {
    const stored = this.store.get('companionAi')
    if (!stored && isCompanionAiProviderAvailable('ferry-builtin') && hasBuiltinGeminiKey()) {
      return {
        provider: 'ferry-builtin',
        endpoint: DEFAULT_GEMINI_ENDPOINT,
        model: DEFAULT_BUILTIN_GEMINI_MODEL,
        hasApiKey: true,
        apiKey: getBuiltinGeminiKey()
      }
    }
    const provider = activeProvider(stored?.provider)
    if (!stored || provider === 'none') return null
    if (provider === 'ferry-builtin') {
      const builtinKey = getBuiltinGeminiKey()
      if (!builtinKey) return null
      return {
        provider: 'ferry-builtin',
        endpoint: DEFAULT_GEMINI_ENDPOINT,
        model: DEFAULT_BUILTIN_GEMINI_MODEL,
        hasApiKey: true,
        apiKey: builtinKey
      }
    }
    const keys = collectProviderSecrets(stored)
    const apiKey = tryDecryptApiKey(keys[provider])
    return {
      provider,
      endpoint: stored.endpoint || (provider === 'gemini' ? DEFAULT_GEMINI_ENDPOINT : ''),
      model: normalizeGeminiModel(stored.model),
      hasApiKey: Boolean(apiKey),
      apiKey
    }
  }

  setBandwidthLimitKBps(limit: number | null): void {
    this.store.set('bandwidthLimitKBps', limit)
  }

  /** `null` clears the default proxy entirely. Omitting `password` (vs. an explicit empty string) preserves whatever password is already stored, mirroring `SiteStore.pickSecret`'s convention. */
  setDefaultProxy(proxy: ProxyConfig | null): void {
    if (!proxy) {
      this.store.set('defaultProxy', null)
      return
    }
    const existing = sanitizeStoredProxy(this.store.get('defaultProxy'))
    this.store.set('defaultProxy', {
      type: proxy.type,
      host: proxy.host,
      port: proxy.port,
      username: proxy.username,
      secretPassword: proxy.password !== undefined ? encrypt(proxy.password) : keepSecretIfSameEndpoint(proxy, existing, existing?.secretPassword)
    })
  }

  /** Fully hydrated with its decrypted password. Never returned to the renderer — main-process only, at connect-time. */
  getDecryptedDefaultProxy(): ProxyConfig | undefined {
    const proxy = sanitizeStoredProxy(this.store.get('defaultProxy'))
    if (!proxy) {
      return undefined
    }
    return { type: proxy.type, host: proxy.host, port: proxy.port, username: proxy.username, password: decrypt(proxy.secretPassword) }
  }

  getTerminalHighlightConfig(): TerminalHighlightConfig {
    return sanitizeTerminalHighlightConfig(this.store.get('terminalHighlight'))
  }

  setTerminalHighlightConfig(config: TerminalHighlightConfig): TerminalHighlightConfig {
    const clean = sanitizeTerminalHighlightConfig(config)
    this.store.set('terminalHighlight', clean)
    return clean
  }
}
