import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * `conf` is mocked here with a minimal in-memory implementation mirroring the
 * two methods `AppSettingsStore.ts` actually uses (`get`/`set`), keyed by the
 * `configName` option so a fresh `new AppSettingsStore()` reads back whatever a
 * previous instance wrote without touching disk. Encryption uses `testHost`.
 */
const disks = new Map<string, Record<string, unknown>>()

vi.mock('conf', () => {
  class FakeConf {
    private readonly name: string
    constructor(opts: { configName: string; defaults: Record<string, unknown> }) {
      this.name = opts.configName
      if (!disks.has(this.name)) {
        disks.set(this.name, { ...opts.defaults })
      }
    }
    get store(): Record<string, unknown> {
      return JSON.parse(JSON.stringify(disks.get(this.name)!))
    }
    set store(val: Record<string, unknown>) {
      disks.set(this.name, JSON.parse(JSON.stringify(val)))
    }
    get(key: string): unknown {
      return JSON.parse(JSON.stringify(disks.get(this.name)![key]))
    }
    set(key: string | Record<string, unknown>, value?: unknown): void {
      if (typeof key === 'object' && key !== null) {
        disks.set(this.name, JSON.parse(JSON.stringify(key)))
        return
      }
      disks.get(this.name)![key] = JSON.parse(JSON.stringify(value))
    }
  }
  return { default: FakeConf }
})

const { testHost } = await import('../host/testHost.setup')
const { AppSettingsStore } = await import('./AppSettingsStore')

describe('AppSettingsStore', () => {
  beforeEach(() => {
    disks.clear()
  })

  it('defaults to empty tabs, unlimited bandwidth, and no default proxy', () => {
    const store = new AppSettingsStore()
    expect(store.get()).toEqual({
      openTabSiteIds: [],
      bandwidthLimitKBps: null,
      defaultProxy: undefined,
      autoCheckUpdates: true,
      historyRetentionDays: 90,
      termsAcceptance: null,
      uiPrefs: {}
    })
  })

  it('round-trips open tab site ids through a fresh instance (same underlying store)', () => {
    const store = new AppSettingsStore()
    store.setOpenTabSiteIds(['site-a', 'site-b'])

    const reloaded = new AppSettingsStore()
    expect(reloaded.get().openTabSiteIds).toEqual(['site-a', 'site-b'])
  })

  it('round-trips the bandwidth limit, including clearing it back to null', () => {
    const store = new AppSettingsStore()
    store.setBandwidthLimitKBps(512)
    expect(new AppSettingsStore().get().bandwidthLimitKBps).toBe(512)

    store.setBandwidthLimitKBps(null)
    expect(new AppSettingsStore().get().bandwidthLimitKBps).toBeNull()
  })

  it('round-trips the autoCheckUpdates setting', () => {
    const store = new AppSettingsStore()
    expect(store.get().autoCheckUpdates).toBe(true)
    store.setAutoCheckUpdates(false)
    expect(new AppSettingsStore().get().autoCheckUpdates).toBe(false)
    store.setAutoCheckUpdates(true)
    expect(new AppSettingsStore().get().autoCheckUpdates).toBe(true)
  })

  it('round-trips a default proxy, exposing hasPassword instead of the plaintext password', () => {
    const store = new AppSettingsStore()
    store.setDefaultProxy({ type: 'socks5', host: 'proxy.example.com', port: 1080, username: 'alice', password: 'hunter2' })

    const reloaded = new AppSettingsStore().get()
    expect(reloaded.defaultProxy).toEqual({
      type: 'socks5',
      host: 'proxy.example.com',
      port: 1080,
      username: 'alice',
      hasPassword: true
    })
  })

  it('clears the default proxy entirely when set to null', () => {
    const store = new AppSettingsStore()
    store.setDefaultProxy({ type: 'http', host: 'proxy.example.com', port: 8080, password: 'secret' })
    store.setDefaultProxy(null)
    expect(new AppSettingsStore().get().defaultProxy).toBeUndefined()
  })

  it('preserves the existing encrypted password when the proxy endpoint is unchanged and no new one is provided', () => {
    const store = new AppSettingsStore()
    store.setDefaultProxy({ type: 'http', host: 'proxy.example.com', port: 8080, username: 'bob', password: 'hunter2' })
    store.setDefaultProxy({ type: 'http', host: 'proxy.example.com', port: 8080, username: 'robert' })

    const decrypted = store.getDecryptedDefaultProxy()
    expect(decrypted?.username).toBe('robert')
    expect(decrypted?.password).toBe('hunter2')
  })

  it.each([
    ['host', { host: 'proxy2.example.com' }],
    ['port', { port: 3128 }],
    ['type', { type: 'socks5' as const }]
  ])('drops the saved password when the proxy %s changes without a new one', (_name, change) => {
    const store = new AppSettingsStore()
    store.setDefaultProxy({ type: 'http', host: 'proxy.example.com', port: 8080, username: 'bob', password: 'hunter2' })
    store.setDefaultProxy({ type: 'http', host: 'proxy.example.com', port: 8080, username: 'bob', ...change })

    expect(store.getDecryptedDefaultProxy()?.password).toBeUndefined()
    expect(new AppSettingsStore().get().defaultProxy?.hasPassword).toBe(false)
  })

  it('decrypts a saved default proxy password via getDecryptedDefaultProxy', () => {
    const store = new AppSettingsStore()
    store.setDefaultProxy({ type: 'socks5', host: 'h', port: 1, password: 'p4ss' })
    expect(store.getDecryptedDefaultProxy()?.password).toBe('p4ss')
  })

  it('returns undefined from getDecryptedDefaultProxy when no default proxy is set', () => {
    const store = new AppSettingsStore()
    expect(store.getDecryptedDefaultProxy()).toBeUndefined()
  })

  it('throws a wrapped SshError (not the raw native error) when decrypting a corrupted secret fails', () => {
    const store = new AppSettingsStore()
    store.setDefaultProxy({ type: 'socks5', host: 'h', port: 1, password: 'p4ss' })

    // Corrupt the on-disk ciphertext so decryptString's mock throws.
    const savedProxy = disks.get('app-settings')!.defaultProxy as { secretPassword: string }
    disks.get('app-settings')!.defaultProxy = { ...savedProxy, secretPassword: Buffer.from('not-encrypted').toString('base64') }

    expect(() => store.getDecryptedDefaultProxy()).toThrow(/Could not decrypt a saved secret/)
  })

  it('throws when encryption is unavailable and a proxy password is set', () => {
    const store = new AppSettingsStore()
    const spy = vi.spyOn(testHost, 'isEncryptionAvailable').mockReturnValueOnce(false)
    try {
      expect(() => store.setDefaultProxy({ type: 'http', host: 'h', port: 1, password: 'p' })).toThrow(
        /OS credential encryption is unavailable/
      )
    } finally {
      spy.mockRestore()
    }
  })

  it('throws when encryption is unavailable and a saved proxy password needs decrypting', () => {
    const store = new AppSettingsStore()
    store.setDefaultProxy({ type: 'http', host: 'h', port: 1, password: 'p' })
    const spy = vi.spyOn(testHost, 'isEncryptionAvailable').mockReturnValueOnce(false)
    try {
      expect(() => store.getDecryptedDefaultProxy()).toThrow(/saved secrets cannot be decrypted/)
    } finally {
      spy.mockRestore()
    }
  })

  it('persists historyRetentionDays (including null for unlimited), termsAcceptance, and resets cleanly', () => {
    const store = new AppSettingsStore()
    store.setHistoryRetentionDays(30)
    const acceptance = store.acceptTerms('1.0')
    expect(acceptance.version).toBe('1.0')
    expect(new AppSettingsStore().get().historyRetentionDays).toBe(30)
    expect(new AppSettingsStore().get().termsAcceptance?.version).toBe('1.0')

    store.setHistoryRetentionDays(null)
    expect(new AppSettingsStore().get().historyRetentionDays).toBeNull()

    store.reset()
    expect(new AppSettingsStore().get().historyRetentionDays).toBe(90)
    expect(new AppSettingsStore().get().termsAcceptance).toBeNull()
  })

  it('persists uiPrefs across fresh instances, deletes null entries, and clears on reset', () => {
    const store = new AppSettingsStore()
    store.setUiPref('ferry:ui:glassUi', 'true')
    store.setUiPref('ferry:ui:glassUiPromoDismissed', 'true')
    expect(new AppSettingsStore().get().uiPrefs).toEqual({
      'ferry:ui:glassUi': 'true',
      'ferry:ui:glassUiPromoDismissed': 'true'
    })

    store.setUiPref('ferry:ui:glassUi', null)
    expect(new AppSettingsStore().get().uiPrefs).toEqual({
      'ferry:ui:glassUiPromoDismissed': 'true'
    })

    store.reset()
    expect(new AppSettingsStore().get().uiPrefs).toEqual({})
  })

  it('encrypts companion AI API keys at rest, preserves on omit, normalizes legacy providers, and wipes when disabled', () => {
    const store = new AppSettingsStore()
    const saved = store.setCompanionAiConfig({
      provider: 'gemini',
      endpoint: '',
      model: 'gemini-2.5-flash',
      apiKey: 'AIza-live-secret'
    })
    expect(saved).toEqual({
      provider: 'gemini',
      endpoint: 'https://generativelanguage.googleapis.com',
      model: 'gemini-4-hydrogen',
      hasApiKey: true
    })
    expect(JSON.stringify(disks.get('app-settings'))).not.toContain('AIza-live-secret')
    expect(store.getDecryptedCompanionAiConfig()?.apiKey).toBe('AIza-live-secret')

    // Omitting apiKey preserves the encrypted secret
    store.setCompanionAiConfig({
      provider: 'gemini',
      endpoint: 'https://generativelanguage.googleapis.com',
      model: 'gemini-4-argon'
    })
    expect(store.getDecryptedCompanionAiConfig()?.apiKey).toBe('AIza-live-secret')
    expect(store.getCompanionAiConfig().model).toBe('gemini-4-argon')

    // Switching provider with the key left blank must not carry the old provider's secret over
    const switched = store.setCompanionAiConfig({
      provider: 'ferry-pro',
      endpoint: 'https://proxy.ferry.example',
      model: 'gemini-4-hydrogen'
    })
    expect(switched.hasApiKey).toBe(false)
    expect(store.getDecryptedCompanionAiConfig()?.apiKey).toBeUndefined()

    // Legacy stored providers normalize safely to 'none'
    disks.get('app-settings')!.companionAi = {
      provider: 'ollama',
      endpoint: 'http://localhost:11434',
      model: 'llama3.2'
    }
    expect(store.getCompanionAiConfig()).toEqual({ provider: 'none', endpoint: '', model: '', hasApiKey: false })
    expect(store.getDecryptedCompanionAiConfig()).toBeNull()

    // Disabling AI returns none/hasApiKey:false while preserving per-provider keys across switches
    store.setCompanionAiConfig({
      provider: 'gemini',
      endpoint: '',
      model: 'gemini-4-hydrogen',
      apiKey: 'AIza-kept-across-switch'
    })
    store.setCompanionAiConfig({
      provider: 'ferry-pro',
      endpoint: 'https://proxy.ferry.example',
      model: 'gemini-4-hydrogen',
      apiKey: 'ferry-pro-secret'
    })
    const disabled = store.setCompanionAiConfig({ provider: 'none', endpoint: '', model: '' })
    expect(disabled).toEqual({ provider: 'none', endpoint: '', model: '', hasApiKey: false })
    expect(store.getDecryptedCompanionAiConfig()).toBeNull()

    // Re-enabling gemini restores the saved gemini key without re-entry
    const restoredGemini = store.setCompanionAiConfig({
      provider: 'gemini',
      endpoint: '',
      model: 'gemini-4-hydrogen'
    })
    expect(restoredGemini.hasApiKey).toBe(true)
    expect(store.getDecryptedCompanionAiConfig()?.apiKey).toBe('AIza-kept-across-switch')

    // Explicit empty string clears only the active provider's key
    const clearedGemini = store.setCompanionAiConfig({
      provider: 'gemini',
      endpoint: '',
      model: 'gemini-4-hydrogen',
      apiKey: ''
    })
    expect(clearedGemini.hasApiKey).toBe(false)
    const restoredPro = store.setCompanionAiConfig({
      provider: 'ferry-pro',
      endpoint: 'https://proxy.ferry.example',
      model: 'gemini-4-hydrogen'
    })
    expect(restoredPro.hasApiKey).toBe(true)
    expect(store.getDecryptedCompanionAiConfig()?.apiKey).toBe('ferry-pro-secret')
  })

  it('reads a saved Ferry Pro provider as none in the Mac App Store build and keeps its key', () => {
    const store = new AppSettingsStore()
    store.setCompanionAiConfig({
      provider: 'ferry-pro',
      endpoint: 'https://proxy.ferry.example',
      model: 'gemini-4-hydrogen',
      apiKey: 'ferry-pro-secret'
    })
    const prev = process.env['FERRY_DISTRIBUTION']
    process.env['FERRY_DISTRIBUTION'] = 'mas'
    try {
      expect(store.getCompanionAiConfig()).toEqual({ provider: 'none', endpoint: '', model: '', hasApiKey: false })
      expect(store.getDecryptedCompanionAiConfig()).toBeNull()
      // Saving Ferry Pro is turned into none, without dropping the saved key
      const saved = store.setCompanionAiConfig({
        provider: 'ferry-pro',
        endpoint: 'https://proxy.ferry.example',
        model: 'gemini-4-hydrogen'
      })
      expect(saved).toEqual({ provider: 'none', endpoint: '', model: '', hasApiKey: false })
    } finally {
      if (prev === undefined) delete process.env['FERRY_DISTRIBUTION']
      else process.env['FERRY_DISTRIBUTION'] = prev
    }
    const restored = store.setCompanionAiConfig({
      provider: 'ferry-pro',
      endpoint: 'https://proxy.ferry.example',
      model: 'gemini-4-hydrogen'
    })
    expect(restored.hasApiKey).toBe(true)
    expect(store.getDecryptedCompanionAiConfig()?.apiKey).toBe('ferry-pro-secret')
  })

  it('migrates legacy secretApiKey and reports hasApiKey: false when ciphertext cannot be decrypted', () => {
    const store = new AppSettingsStore()
    store.setCompanionAiConfig({
      provider: 'gemini',
      endpoint: '',
      model: 'gemini-4-hydrogen',
      apiKey: 'AIza-legacy-key'
    })
    const saved = disks.get('app-settings')!.companionAi as { secretApiKeys: { gemini: string } }
    // Simulate legacy on-disk format with only `secretApiKey`
    disks.get('app-settings')!.companionAi = {
      provider: 'gemini',
      endpoint: 'https://generativelanguage.googleapis.com',
      model: 'gemini-4-hydrogen',
      secretApiKey: saved.secretApiKeys.gemini
    }
    expect(store.getCompanionAiConfig().hasApiKey).toBe(true)
    expect(store.getDecryptedCompanionAiConfig()?.apiKey).toBe('AIza-legacy-key')

    // Corrupt ciphertext -> must verify decryption and report hasApiKey: false
    disks.get('app-settings')!.companionAi = {
      provider: 'gemini',
      endpoint: 'https://generativelanguage.googleapis.com',
      model: 'gemini-4-hydrogen',
      secretApiKeys: { gemini: Buffer.from('corrupt-bytes').toString('base64') }
    }
    expect(store.getCompanionAiConfig().hasApiKey).toBe(false)
    expect(store.getDecryptedCompanionAiConfig()?.apiKey).toBeUndefined()
  })

  it('clears saved companion API key when endpoint origin changes without providing a new key, including across provider switches (P1-3)', () => {
    const store = new AppSettingsStore()
    store.setCompanionAiConfig({
      provider: 'ferry-pro',
      endpoint: 'https://pro-1.example.com',
      model: 'gemini-4-hydrogen',
      apiKey: 'pro-secret-1'
    })
    expect(store.getDecryptedCompanionAiConfig()?.apiKey).toBe('pro-secret-1')

    // Same origin (trailing slash/path differs) preserves key when apiKey is omitted
    const sameOrigin = store.setCompanionAiConfig({
      provider: 'ferry-pro',
      endpoint: 'https://pro-1.example.com/custom',
      model: 'gemini-4-hydrogen'
    })
    expect(sameOrigin.hasApiKey).toBe(true)
    expect(store.getDecryptedCompanionAiConfig()?.apiKey).toBe('pro-secret-1')

    // Switching to 'none' then back to the SAME origin preserves the key
    store.setCompanionAiConfig({ provider: 'none', endpoint: '', model: '' })
    const backToSameOrigin = store.setCompanionAiConfig({
      provider: 'ferry-pro',
      endpoint: 'https://pro-1.example.com/v2',
      model: 'gemini-4-hydrogen'
    })
    expect(backToSameOrigin.hasApiKey).toBe(true)
    expect(store.getDecryptedCompanionAiConfig()?.apiKey).toBe('pro-secret-1')

    // Switching to 'none' then to a DIFFERENT origin (with omitted apiKey) must clear the saved key
    store.setCompanionAiConfig({ provider: 'none', endpoint: '', model: '' })
    const crossOriginAfterNone = store.setCompanionAiConfig({
      provider: 'ferry-pro',
      endpoint: 'https://pro-2.example.com',
      model: 'gemini-4-hydrogen'
    })
    expect(crossOriginAfterNone.hasApiKey).toBe(false)
    expect(store.getDecryptedCompanionAiConfig()?.apiKey).toBeUndefined()

    // Direct origin change without intervening 'none' also clears the saved key
    store.setCompanionAiConfig({
      provider: 'ferry-pro',
      endpoint: 'https://pro-1.example.com',
      model: 'gemini-4-hydrogen',
      apiKey: 'pro-secret-2'
    })
    const changedOrigin = store.setCompanionAiConfig({
      provider: 'ferry-pro',
      endpoint: 'https://attacker.example.com',
      model: 'gemini-4-hydrogen'
    })
    expect(changedOrigin.hasApiKey).toBe(false)
    expect(store.getDecryptedCompanionAiConfig()?.apiKey).toBeUndefined()
  })

  it('recovers from non-array/malformed settings values and performs atomic reset() replacing stale keys (P1-4)', () => {
    const store = new AppSettingsStore()
    // Ensure underlying Conf store is initialized before mutating disks directly
    expect(store.get().historyRetentionDays).toBe(90)
    const raw = disks.get('app-settings')!
    raw.openTabSiteIds = 'not-an-array'
    raw.bandwidthLimitKBps = -5
    raw.defaultProxy = { type: 'ftp', host: '', port: 99999 }
    raw.autoCheckUpdates = 'yes'
    raw.historyRetentionDays = 0
    raw.termsAcceptance = { version: 123 }
    raw.uiPrefs = ['bad']
    raw.legacyStaleKey = 'should-be-removed-atomically'

    expect(store.get()).toEqual({
      openTabSiteIds: [],
      bandwidthLimitKBps: null,
      defaultProxy: undefined,
      autoCheckUpdates: true,
      historyRetentionDays: 90,
      termsAcceptance: null,
      uiPrefs: {}
    })

    const internalStore = (store as unknown as { store: { store: Record<string, unknown> } }).store
    let storeAssignments = 0
    const protoDescriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(internalStore), 'store')!
    Object.defineProperty(internalStore, 'store', {
      configurable: true,
      get: () => protoDescriptor.get!.call(internalStore),
      set: (val: Record<string, unknown>) => {
        storeAssignments += 1
        protoDescriptor.set!.call(internalStore, val)
      }
    })
    try {
      store.reset()
      expect(storeAssignments).toBe(1)
      expect(disks.get('app-settings')).not.toHaveProperty('legacyStaleKey')
      expect(store.get().historyRetentionDays).toBe(90)
    } finally {
      delete (internalStore as unknown as Record<string, unknown>).store
    }
  })

  it('defaults to ferry-builtin when built-in key exists and persists explicit none off state', () => {
    const prevKey = process.env.FERRY_TEST_BUILTIN_GEMINI_KEY
    process.env.FERRY_TEST_BUILTIN_GEMINI_KEY = 'AIza-test-builtin'
    try {
      const store = new AppSettingsStore()
      expect(store.getCompanionAiConfig()).toMatchObject({ provider: 'ferry-builtin', hasApiKey: false })
      expect(store.getDecryptedCompanionAiConfig()).toMatchObject({
        provider: 'ferry-builtin',
        apiKey: 'AIza-test-builtin'
      })

      expect(store.setCompanionAiConfig({ provider: 'none', endpoint: '', model: '' })).toEqual({
        provider: 'none',
        endpoint: '',
        model: '',
        hasApiKey: false
      })
      expect(store.getCompanionAiConfig().provider).toBe('none')
      expect(store.getDecryptedCompanionAiConfig()).toBeNull()
    } finally {
      if (prevKey === undefined) delete process.env.FERRY_TEST_BUILTIN_GEMINI_KEY
      else process.env.FERRY_TEST_BUILTIN_GEMINI_KEY = prevKey
    }
  })

  it('persists terminalHighlight config, sanitizes malformed state, and resets cleanly', () => {
    const store = new AppSettingsStore()
    expect(store.getTerminalHighlightConfig()).toEqual({ defaultProfile: 'off', customRules: [] })

    store.setTerminalHighlightConfig({
      defaultProfile: 'sysadmin',
      customRules: [
        {
          id: 'rule-1',
          name: 'Deploy',
          pattern: 'DEPLOY_OK',
          caseInsensitive: false,
          color: '#23d18b',
          bold: true,
          enabled: true
        }
      ]
    })
    expect(new AppSettingsStore().getTerminalHighlightConfig()).toEqual({
      defaultProfile: 'sysadmin',
      customRules: [
        {
          id: 'rule-1',
          name: 'Deploy',
          pattern: 'DEPLOY_OK',
          caseInsensitive: false,
          color: '#23d18b',
          bold: true,
          enabled: true
        }
      ]
    })

    disks.get('app-settings')!.terminalHighlight = {
      defaultProfile: 'bogus',
      customRules: [{ id: 'bad', name: 'Bad', pattern: '(a+)+', color: '#ff0000', enabled: true }]
    }
    expect(store.getTerminalHighlightConfig()).toEqual({ defaultProfile: 'off', customRules: [] })

    store.reset()
    expect(store.getTerminalHighlightConfig()).toEqual({ defaultProfile: 'off', customRules: [] })
  })
})
