import { beforeEach, describe, expect, it, vi } from 'vitest'
import { watch } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { EVENT_CHANNELS, INVOKE_CHANNELS, type Site } from '@shared/contract'
import * as api from '../../api'

vi.mock('../../api', () => ({
  invoke: vi.fn(),
  onEvent: vi.fn(() => () => {}),
  IpcError: class IpcError extends Error {
    code: string
    constructor(code: string, message: string) {
      super(message)
      this.code = code
    }
  }
}))

const mockNotifyError = vi.fn()
const mockNotifyDismiss = vi.fn()

vi.mock('../../composables/useNotify', () => ({
  useNotify: () => ({
    success: vi.fn(),
    error: mockNotifyError,
    prompt: vi.fn(),
    dismiss: mockNotifyDismiss
  })
}))

const mockRemoteFs = {
  loadForSession: vi.fn().mockResolvedValue(undefined),
  clearSession: vi.fn()
}
const mockTerminalStreams = {
  ensureTerminal: vi.fn().mockResolvedValue('term-1'),
  disposeForSession: vi.fn().mockResolvedValue(undefined)
}
const mockTailStreams = {
  closeForSession: vi.fn().mockResolvedValue(undefined),
  rebindSession: vi.fn()
}
const mockMonitor = {
  clearSession: vi.fn()
}
const mockSites = {
  sites: [] as Site[],
  fetchSites: vi.fn().mockResolvedValue(undefined)
}
const mockLocalFs = {
  currentPath: '',
  error: null as string | null,
  load: vi.fn().mockResolvedValue(undefined)
}

const copyEndpointToSite = vi.fn().mockResolvedValue(undefined)
vi.mock('../bookmarks.store', () => ({
  useBookmarksStore: () => ({ copyEndpointToSite })
}))

vi.mock('../remoteFs.store', () => ({
  useRemoteFsStore: () => mockRemoteFs
}))

vi.mock('../terminalStreams.store', () => ({
  useTerminalStreamsStore: () => mockTerminalStreams
}))

vi.mock('../tailStreams.store', () => ({
  useTailStreamsStore: () => mockTailStreams
}))

vi.mock('../monitor.store', () => ({
  useMonitorStore: () => mockMonitor
}))

vi.mock('../sites.store', () => ({
  useSitesStore: () => mockSites
}))

vi.mock('../localFs.store', () => ({
  useLocalFsStore: () => mockLocalFs
}))

describe('sessions.store quick connect and promotion', () => {
  let storageData: Map<string, string>

  beforeEach(() => {
    storageData = new Map()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storageData.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storageData.set(key, value)
      },
      removeItem: (key: string) => {
        storageData.delete(key)
      }
    })
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mockSites.sites = []
    mockLocalFs.currentPath = ''
    mockLocalFs.error = null
    vi.mocked(api.invoke).mockImplementation(async (channel) => {
      if (channel === INVOKE_CHANNELS.sessionOpen) {
        return { sessionId: 'sess-1', status: 'connected' }
      }
      return undefined
    })
  })

  it('trims the recent quick-connect list to fit the 4096-char sync cap', async () => {
    const { serializeRecentQuickConnects } = await import('../sessions.store')
    const entries = Array.from({ length: 8 }, (_, i) => ({
      host: `h${i}.${'x'.repeat(900)}`, port: 22, username: 'u', authMethod: 'password' as const
    }))
    const out = serializeRecentQuickConnects(entries)
    expect(out.length).toBeLessThanOrEqual(4096)
    expect(JSON.parse(out).length).toBeGreaterThan(0)
    expect(JSON.parse(out)[0].host).toBe(entries[0].host)
  })

  it('stores quickConnectInput on tab without password or passphrase and records non-secret MRU up to 8 entries', async () => {
    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()

    for (let i = 1; i <= 10; i++) {
      await store.connect({
        name: 'Quick Connect',
        host: `host-${i}.example.com`,
        port: 2220 + i,
        username: `user${i}`,
        authMethod: i % 2 === 0 ? 'privateKey' : 'password',
        password: `super-secret-${i}`,
        passphrase: `passphrase-${i}`,
        privateKeyPath: i % 2 === 0 ? `C:\\keys\\id_${i}` : undefined,
        proxyMode: i % 3 === 0 ? 'none' : 'inherit'
      })
    }

    const active = store.activeTab
    expect(active.quickConnectInput).toBeDefined()
    expect(active.quickConnectInput?.host).toBe('host-10.example.com')
    expect('password' in (active.quickConnectInput ?? {})).toBe(false)
    expect('passphrase' in (active.quickConnectInput ?? {})).toBe(false)

    expect(store.recentQuickConnects).toHaveLength(8)
    expect(store.recentQuickConnects[0]).toEqual({
      host: 'host-10.example.com',
      port: 2230,
      username: 'user10',
      authMethod: 'privateKey',
      privateKeyPath: 'C:\\keys\\id_10',
      proxyMode: 'inherit'
    })
    expect(store.recentQuickConnects[7].host).toBe('host-3.example.com')

    const persistedRaw = storageData.get('ferry:ui:recentQuickConnect') ?? ''
    expect(persistedRaw).not.toContain('super-secret')
    expect(persistedRaw).not.toContain('passphrase-')

    // Re-connecting to an older entry moves it to front without duplicating
    await store.connect({
      name: 'Quick Connect',
      host: 'host-3.example.com',
      port: 2223,
      username: 'user3',
      authMethod: 'password',
      password: 'secret-again',
      proxyMode: 'none'
    })
    expect(store.recentQuickConnects).toHaveLength(8)
    expect(store.recentQuickConnects[0].host).toBe('host-3.example.com')
  })

  it('promotes an active Quick Connect tab to a saved site and persists open tabs', async () => {
    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()

    await store.connect({
      name: 'Quick Connect',
      host: '127.0.0.1',
      port: 2222,
      username: 'agent1',
      authMethod: 'password',
      password: 'pw'
    })

    const savedSite: Site = {
      id: 'site-123',
      name: 'agent1@127.0.0.1',
      host: '127.0.0.1',
      port: 2222,
      username: 'agent1',
      authMethod: 'password',
      remoteInitialPath: '/config',
      hasPassword: false,
      hasPassphrase: false,
      createdAt: '2026-11-15T00:00:00.000Z',
      updatedAt: '2026-11-15T00:00:00.000Z'
    }

    await store.promoteTabToSite(store.activeTab.tabId, savedSite)

    expect(store.activeTab.siteId).toBe('site-123')
    expect(store.activeTab.label).toBe('agent1@127.0.0.1')
    expect(api.invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.settingsSetOpenTabs, ['site-123'])
  })

  it('ignores corrupt or out-of-range entries and strips secrets when loading recentQuickConnects from localStorage', async () => {
    const { vi } = await import('vitest')
    vi.resetModules()
    storageData.set(
      'ferry:recentQuickConnect',
      JSON.stringify([
        { host: 'valid.example.com', port: 2222, username: 'alice', authMethod: 'password', password: 'leaked', passphrase: 'leaked' },
        { host: 'bad-port.example.com', port: 70000, username: 'bob', authMethod: 'password' },
        { host: 123, port: 22, username: 'nope' }
      ])
    )
    setActivePinia(createPinia())
    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()

    expect(store.recentQuickConnects).toEqual([
      {
        host: 'valid.example.com',
        port: 2222,
        username: 'alice',
        authMethod: 'password',
        privateKeyPath: undefined,
        proxyMode: undefined
      }
    ])
    expect(storageData.has('ferry:recentQuickConnect')).toBe(false)
    expect(JSON.parse(storageData.get('ferry:ui:recentQuickConnect') ?? '[]')).toHaveLength(3)

    storageData.set('ferry:ui:recentQuickConnect', '{not-valid-json')
    vi.resetModules()
    setActivePinia(createPinia())
    const { useSessionsStore: useSessionsStoreCorrupt } = await import('../sessions.store')
    expect(useSessionsStoreCorrupt().recentQuickConnects).toEqual([])
  })

  it('disconnectTab clears active state synchronously before session:close resolves, cleans up session stores, and preserves Quick Connect secrets for reconnectTab', async () => {
    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()

    await store.connect({
      name: 'Quick Connect',
      host: '10.0.0.5',
      port: 2222,
      username: 'alice',
      authMethod: 'password',
      password: 'top-secret-password'
    })

    const tabId = store.activeTab.tabId
    const sid = store.activeTab.sessionId
    expect(sid).toBeTruthy()
    expect(store.activeTab.status).toBe('connected')

    let resolveClose!: () => void
    let deferredFirstClose = false
    vi.mocked(api.invoke).mockImplementation((channel) => {
      if (channel === INVOKE_CHANNELS.sessionClose && !deferredFirstClose) {
        deferredFirstClose = true
        return new Promise<void>((resolve) => {
          resolveClose = resolve
        })
      }
      if (channel === INVOKE_CHANNELS.sessionOpen) {
        return Promise.resolve({ sessionId: 'sess-reconnected', status: 'connected' })
      }
      return Promise.resolve(undefined)
    })

    const disconnectPromise = store.disconnectTab(tabId)
    // Synchronously cleared before sessionClose resolves:
    expect(store.activeTab.sessionId).toBeNull()
    expect(store.activeTab.status).toBe('disconnected')
    expect(store.activeTab.connecting).toBe(false)

    resolveClose()
    await disconnectPromise

    expect(api.invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.sessionClose, sid)
    expect(mockRemoteFs.clearSession).toHaveBeenCalledWith(sid)
    expect(mockMonitor.clearSession).toHaveBeenCalledWith(sid)
    expect(mockTailStreams.closeForSession).toHaveBeenCalledWith(sid)
    expect(mockTerminalStreams.disposeForSession).toHaveBeenCalledWith(sid)

    // Reconnect reuses the in-memory Quick Connect secret directly:
    await store.reconnectTab(tabId)
    expect(api.invoke).toHaveBeenCalledWith(
      INVOKE_CHANNELS.sessionOpen,
      expect.objectContaining({
        quickConnect: expect.objectContaining({
          host: '10.0.0.5',
          username: 'alice',
          password: 'top-secret-password'
        })
      })
    )
    expect(store.activeTab.status).toBe('connected')

    // closeTab clears the ephemeral secret so no secret lingers after tab close
    await store.closeTab(tabId)
    expect(store.tabs).toHaveLength(1)
    expect(store.tabs[0].tabId).not.toBe(tabId)
  })

  it('restores the site picker synchronously when closing the last connected tab', async () => {
    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()
    await store.connect({
      name: 'Quick Connect',
      host: 'pending-close.example.com',
      port: 22,
      username: 'alice',
      authMethod: 'password',
      password: 'secret'
    })
    const closedTabId = store.activeTabId
    const sessionId = store.activeSessionId
    let resolveClose!: () => void
    vi.mocked(api.invoke).mockImplementation((channel) => {
      if (channel === INVOKE_CHANNELS.sessionClose) {
        return new Promise<void>((resolve) => {
          resolveClose = resolve
        })
      }
      return Promise.resolve(undefined)
    })

    const closing = store.closeTab(closedTabId)
    // The UI must show Site Management even if the SSH close request is still pending.
    expect(store.tabs).toHaveLength(1)
    expect(store.activeTabId).not.toBe(closedTabId)
    expect(store.activeTab.status).toBeNull()
    expect(store.activeTab.sessionId).toBeNull()
    expect(store.activeTab.connecting).toBe(false)
    expect(api.invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.sessionClose, sessionId)
    expect(api.invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.settingsSetOpenTabs, [])

    // A second close from an overlapping mouse or keyboard event must not close the replacement tab.
    await store.closeTab(closedTabId)
    expect(store.tabs).toHaveLength(1)
    resolveClose()
    await closing
    expect(
      vi.mocked(api.invoke).mock.calls.filter(([channel]) => channel === INVOKE_CHANNELS.sessionClose)
    ).toHaveLength(1)
    expect(mockRemoteFs.clearSession).toHaveBeenCalledWith(sessionId)
    expect(mockTailStreams.closeForSession).toHaveBeenCalledWith(sessionId)
  })

  it('keeps the site picker usable even if native session close fails', async () => {
    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()
    await store.connect({
      name: 'Quick Connect',
      host: 'failed-close.example.com',
      port: 22,
      username: 'alice',
      authMethod: 'password',
      password: 'secret'
    })
    const sessionId = store.activeSessionId
    vi.mocked(api.invoke).mockImplementation((channel) => {
      if (channel === INVOKE_CHANNELS.sessionClose) {
        return Promise.reject(new Error('close failed'))
      }
      return Promise.resolve(undefined)
    })

    await expect(store.closeTab(store.activeTabId)).resolves.toBeUndefined()
    expect(store.tabs).toHaveLength(1)
    expect(store.activeTab.status).toBeNull()
    expect(store.activeSessionId).toBeNull()
    expect(mockRemoteFs.clearSession).toHaveBeenCalledWith(sessionId)
    expect(mockTerminalStreams.disposeForSession).toHaveBeenCalledWith(sessionId)
  })

  it('never exposes an empty tabs array to sync watchers when closing the last connected tab', async () => {
    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()
    await store.connect({
      name: 'Quick Connect',
      host: 'sync-watch.example.com',
      port: 22,
      username: 'alice',
      authMethod: 'agent'
    })
    const closedTabId = store.activeTabId
    const closedSessionId = store.activeSessionId
    const observed: Array<{ count: number; status: string | null }> = []
    const stop = watch(
      () => [store.tabs.length, store.activeTab.tabId, store.activeSessionId, store.status] as const,
      ([count, , , status]) => {
        observed.push({ count, status })
      },
      { flush: 'sync' }
    )

    try {
      await store.closeTab(closedTabId)
    } finally {
      stop()
    }

    expect(observed.length).toBeGreaterThan(0)
    expect(observed.every((entry) => entry.count === 1)).toBe(true)
    expect(store.tabs).toHaveLength(1)
    expect(store.activeTabId).not.toBe(closedTabId)
    expect(store.activeTab.status).toBeNull()
    expect(store.activeSessionId).toBeNull()
    expect(api.invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.sessionClose, closedSessionId)
  })

  it('keeps the current picker active when a background connected tab is closed', async () => {
    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()
    await store.connect({
      name: 'Quick Connect',
      host: 'background.example.com',
      port: 22,
      username: 'bob',
      authMethod: 'agent'
    })
    const backgroundTabId = store.activeTabId
    store.openNewTab()
    const pickerTabId = store.activeTabId
    await store.closeTab(backgroundTabId)
    expect(store.tabs).toHaveLength(1)
    expect(store.activeTabId).toBe(pickerTabId)
    expect(store.activeTab.status).toBeNull()
  })

  it('closes all other tabs without waiting for a stalled SSH teardown and persists once', async () => {
    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()
    vi.mocked(api.invoke).mockImplementation(async (channel, request) => {
      if (channel === INVOKE_CHANNELS.sessionOpen) {
        return { sessionId: (request as { sessionId: string }).sessionId, status: 'connected' }
      }
      return undefined
    })
    for (const host of ['first.test', 'second.test', 'keep.test']) {
      if (host !== 'first.test') store.openNewTab()
      await store.connect({ name: host, host, port: 22, username: 'user', authMethod: 'agent' })
    }
    const keepTabId = store.activeTabId
    let releaseFirst!: () => void
    const closedSessionIds: string[] = []
    vi.mocked(api.invoke).mockClear()
    vi.mocked(api.invoke).mockImplementation((channel, sessionId) => {
      if (channel === INVOKE_CHANNELS.sessionClose) {
        closedSessionIds.push(sessionId as string)
        if (closedSessionIds.length === 1) {
          return new Promise<void>((resolve) => {
            releaseFirst = resolve
          })
        }
      }
      return Promise.resolve(undefined)
    })

    const closing = store.closeOtherTabs(keepTabId)
    expect(store.tabs.map((tab) => tab.tabId)).toEqual([keepTabId])
    expect(store.activeTabId).toBe(keepTabId)
    expect(closedSessionIds).toHaveLength(2)
    expect(vi.mocked(api.invoke).mock.calls.filter(([ch]) => ch === INVOKE_CHANNELS.settingsSetOpenTabs)).toHaveLength(1)

    releaseFirst()
    await closing
    expect(closedSessionIds).toHaveLength(2)
  })

  it('reconnectTab reconnects saved sites and falls back to picker if Quick Connect password is missing', async () => {
    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()

    const site: Site = {
      id: 'site-1',
      name: 'Prod Box',
      host: 'prod.example.com',
      port: 22,
      username: 'deploy',
      authMethod: 'agent',
      hasPassword: false,
      hasPassphrase: false,
      createdAt: '2026-11-15T00:00:00.000Z',
      updatedAt: '2026-11-15T00:00:00.000Z'
    }
    mockSites.sites = [site]

    await store.connectToSite(site)
    const siteTabId = store.activeTab.tabId
    await store.disconnectTab(siteTabId)
    expect(store.activeTab.status).toBe('disconnected')

    await store.reconnectTab(siteTabId)
    expect(store.activeTab.status).toBe('connected')
    expect(api.invoke).toHaveBeenCalledWith(
      INVOKE_CHANNELS.sessionOpen,
      expect.objectContaining({ siteId: 'site-1' })
    )

    // Quick Connect tab without cached password drops to picker (status = null) instead of connecting empty
    store.openNewTab()
    const qcTab = store.activeTab
    qcTab.quickConnectInput = {
      name: 'Quick Connect',
      host: 'qc.example.com',
      port: 22,
      username: 'bob',
      authMethod: 'password'
    }
    qcTab.status = 'error'

    vi.clearAllMocks()
    await store.reconnectTab(qcTab.tabId)
    expect(qcTab.status).toBeNull()
    expect(api.invoke).not.toHaveBeenCalledWith(INVOKE_CHANNELS.sessionOpen, expect.anything())
  })

  it('duplicateTab clones saved-site and Quick Connect tabs and closeOtherTabs closes all other tabs', async () => {
    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()

    const site: Site = {
      id: 'site-dup',
      name: 'Dup Site',
      host: 'dup.example.com',
      port: 22,
      username: 'root',
      authMethod: 'agent',
      hasPassword: false,
      hasPassphrase: false,
      createdAt: '2026-11-15T00:00:00.000Z',
      updatedAt: '2026-11-15T00:00:00.000Z'
    }
    mockSites.sites = [site]

    await store.connectToSite(site)
    const firstTabId = store.activeTab.tabId

    await store.duplicateTab(firstTabId)
    expect(store.tabs).toHaveLength(2)
    const dupSiteTabId = store.activeTab.tabId
    expect(dupSiteTabId).not.toBe(firstTabId)
    expect(store.activeTab.siteId).toBe('site-dup')
    expect(store.activeTab.status).toBe('connected')

    store.openNewTab()
    await store.connect({
      name: 'Quick Connect',
      host: 'qc2.example.com',
      port: 2222,
      username: 'carol',
      authMethod: 'password',
      password: 'pw2'
    })
    const qcTabId = store.activeTab.tabId
    await store.duplicateTab(qcTabId)
    expect(store.tabs).toHaveLength(4)
    const dupQcTabId = store.activeTab.tabId
    expect(store.activeTab.status).toBe('connected')
    expect(store.activeTab.quickConnectInput?.host).toBe('qc2.example.com')

    await store.closeOtherTabs(dupQcTabId)
    expect(store.tabs).toHaveLength(1)
    expect(store.tabs[0].tabId).toBe(dupQcTabId)
    expect(store.activeTabId).toBe(dupQcTabId)
  })

  it('connectToSite ignores a second site while the first is still connecting', async () => {
    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()
    const mk = (id: string): Site => ({
      id,
      name: id,
      host: `${id}.example.com`,
      port: 22,
      username: 'root',
      authMethod: 'agent',
      hasPassword: false,
      hasPassphrase: false,
      createdAt: '2026-11-17T00:00:00.000Z',
      updatedAt: '2026-11-17T00:00:00.000Z'
    })
    let resolveOpen!: (v: { sessionId: string; status: string }) => void
    vi.mocked(api.invoke).mockImplementation((channel) =>
      channel === INVOKE_CHANNELS.sessionOpen
        ? new Promise((resolve) => {
            resolveOpen = resolve as typeof resolveOpen
          })
        : Promise.resolve(undefined)
    )

    const first = store.connectToSite(mk('site-a'))
    await store.connectToSite(mk('site-b'))
    resolveOpen({ sessionId: 'sess-a', status: 'connected' })
    await first

    const opens = vi.mocked(api.invoke).mock.calls.filter(([c]) => c === INVOKE_CHANNELS.sessionOpen)
    expect(opens).toHaveLength(1)
    expect(opens[0][1]).toMatchObject({ siteId: 'site-a' })
  })

  it('promoteTabToSite copies active Quick Connect visibility filters to the promoted site without overwriting existing site filters', async () => {
    const { useSessionsStore } = await import('../sessions.store')
    const { useFileFiltersStore } = await import('../fileFilters.store')
    const sessions = useSessionsStore()
    const filters = useFileFiltersStore()

    await sessions.connect({
      name: 'QC Logs',
      host: 'logs.example.com',
      port: 22,
      username: 'ops',
      authMethod: 'password',
      password: 'pw'
    })
    const tabId = sessions.activeTab.tabId
    filters.setFilter('host:ops@logs.example.com', {
      include: ['*.log'],
      exclude: ['*.log.????-??-??']
    })

    const savedSite: Site = {
      id: 'site-promoted-1',
      name: 'Prod Logs',
      host: 'logs.example.com',
      port: 22,
      username: 'ops',
      authMethod: 'password',
      hasPassword: true,
      hasPassphrase: false,
      createdAt: '2026-11-17T00:00:00.000Z',
      updatedAt: '2026-11-17T00:00:00.000Z'
    }
    await sessions.promoteTabToSite(tabId, savedSite)

    expect(copyEndpointToSite).toHaveBeenCalledWith('host:v2:ops@logs.example.com:22', savedSite.id)
    expect(filters.getFilter('site:site-promoted-1')).toEqual({
      include: ['*.log'],
      exclude: ['*.log.????-??-??']
    })
  })

  it('connectToSite opens a new tab instead of overwriting an already-connected activeTab', async () => {
    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()
    const mk = (id: string): Site => ({
      id,
      name: id,
      host: `${id}.example.com`,
      port: 22,
      username: 'root',
      authMethod: 'agent',
      hasPassword: false,
      hasPassphrase: false,
      createdAt: '2026-11-17T00:00:00.000Z',
      updatedAt: '2026-11-17T00:00:00.000Z'
    })

    await store.connectToSite(mk('site-1'))
    const tab1 = store.activeTab.tabId
    expect(store.activeTab.status).toBe('connected')

    await store.connectToSite(mk('site-2'), { newTabIfBusy: true })
    expect(store.tabs).toHaveLength(2)
    expect(store.tabs[0].tabId).toBe(tab1)
    expect(store.tabs[0].siteId).toBe('site-1')
    expect(store.tabs[0].status).toBe('connected')
    expect(store.activeTab.siteId).toBe('site-2')
  })

  it('cancelConnect restores fresh tab identity and disposes pre-warmed terminal stream', async () => {
    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()
    vi.mocked(api.invoke).mockImplementation((channel) =>
      channel === INVOKE_CHANNELS.sessionOpen ? new Promise(() => {}) : Promise.resolve(undefined)
    )

    void store.connect({
      name: 'Quick Connect',
      host: 'slow.example.com',
      port: 22,
      username: 'alice',
      authMethod: 'password',
      password: 'pw'
    })
    const sid = store.activeTab.sessionId!
    expect(store.activeTab.connecting).toBe(true)

    await store.cancelConnect(store.activeTab.tabId)
    expect(store.activeTab.connecting).toBe(false)
    expect(store.activeTab.sessionId).toBeNull()
    expect(store.activeTab.siteId).toBeNull()
    expect(store.activeTab.label).toBeNull()
    expect(store.activeTab.hostLabel).toBeNull()
    expect(store.activeTab.quickConnectInput).toBeUndefined()
    expect(mockTerminalStreams.disposeForSession).toHaveBeenCalledWith(sid)
    expect(mockMonitor.clearSession).toHaveBeenCalledWith(sid)
    expect(mockTailStreams.closeForSession).toHaveBeenCalledWith(sid)
  })

  it('finishes SSH authentication while the initial remote listing is still pending', async () => {
    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()
    let finishListing!: (loaded: boolean) => void
    mockRemoteFs.loadForSession.mockReturnValueOnce(new Promise<boolean>((resolve) => { finishListing = resolve }))
    vi.mocked(api.invoke).mockImplementation(async (channel) => channel === INVOKE_CHANNELS.sessionOpen
      ? { sessionId: store.activeTab.sessionId, status: 'connected' }
      : undefined
    )

    await store.connect({
      name: 'Test', host: 'example.com', port: 22, username: 'alice', authMethod: 'password', password: 'pw',
      remoteInitialPath: '/denied'
    })
    expect(store.activeTab.connecting).toBe(false)
    expect(store.status).toBe('connected')
    expect(mockRemoteFs.loadForSession).toHaveBeenCalledWith(store.activeSessionId, '/denied')

    finishListing(false)
    await Promise.resolve()
    expect(store.status).toBe('connected')
    expect(store.activeSessionId).toBeTruthy()
  })

  it('reconnectAll stops remaining tabs when cancelConnect is triggered mid-batch', async () => {
    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()
    const mk = (id: string): Site => ({
      id,
      name: id,
      host: `${id}.example.com`,
      port: 22,
      username: 'root',
      authMethod: 'agent',
      hasPassword: false,
      hasPassphrase: false,
      createdAt: '2026-11-17T00:00:00.000Z',
      updatedAt: '2026-11-17T00:00:00.000Z'
    })
    mockSites.sites = [mk('s1'), mk('s2')]
    store.tabs[0].siteId = 's1'
    store.openNewTab()
    store.tabs[1].siteId = 's2'
    store.setActiveTab(store.tabs[0].tabId)

    let resolveFirst!: (v: { sessionId: string; status: string }) => void
    vi.mocked(api.invoke).mockImplementation((channel) => {
      if (channel === INVOKE_CHANNELS.sessionOpen) {
        return new Promise((resolve) => {
          resolveFirst = resolve as typeof resolveFirst
        })
      }
      return Promise.resolve(undefined)
    })

    const batch = store.reconnectAll()
    await store.cancelConnect(store.tabs[0].tabId)
    resolveFirst({ sessionId: 'sess-1', status: 'connected' })
    await batch

    const opens = vi.mocked(api.invoke).mock.calls.filter(([c]) => c === INVOKE_CHANNELS.sessionOpen)
    expect(opens).toHaveLength(1)
  })

  it('rebinds tail streams on reconnect and still calls closeForSession if sessionClose fails', async () => {
    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()
    await store.connect({
      name: 'QC',
      host: 'a.example.com',
      port: 22,
      username: 'alice',
      authMethod: 'password',
      password: 'pw'
    })
    const firstSid = store.activeTab.sessionId!
    store.activeTab.status = 'error'

    await store.reconnectTab(store.activeTab.tabId)
    const secondSid = store.activeTab.sessionId!
    expect(secondSid).not.toBe(firstSid)
    expect(mockTailStreams.rebindSession).toHaveBeenCalledWith(firstSid, secondSid)

    vi.mocked(api.invoke).mockRejectedValueOnce(new Error('close failed'))
    await expect(store.disconnectTab(store.activeTab.tabId)).rejects.toThrow('close failed')
    expect(mockTailStreams.closeForSession).toHaveBeenCalledWith(secondSid)
  })

  describe('tail streams survive a reconnect that does not complete', () => {
    const quickConnect = {
      name: 'QC',
      host: 'a.example.com',
      port: 22,
      username: 'alice',
      authMethod: 'password' as const,
      password: 'pw'
    }

    async function connectedTabInError() {
      const { useSessionsStore } = await import('../sessions.store')
      const store = useSessionsStore()
      await store.connect(quickConnect)
      const firstSid = store.activeTab.sessionId!
      const tabId = store.activeTab.tabId
      store.activeTab.status = 'error'
      return { store, firstSid, tabId }
    }

    it('keeps tails when the reconnect attempt fails, and closes them when the tab is closed afterwards', async () => {
      const { store, tabId } = await connectedTabInError()
      vi.mocked(api.invoke).mockImplementation((channel) =>
        channel === INVOKE_CHANNELS.sessionOpen ? Promise.reject(new Error('connection refused')) : Promise.resolve(undefined)
      )

      await store.reconnectTab(tabId).catch(() => undefined)
      const failedSid = store.activeTab.sessionId!
      expect(store.activeTab.status).toBe('error')
      expect(mockTailStreams.closeForSession).not.toHaveBeenCalled()

      vi.mocked(api.invoke).mockResolvedValue(undefined)
      await store.closeTab(tabId)
      expect(mockTailStreams.closeForSession).toHaveBeenCalledWith(failedSid)
    })

    it('keeps tails when a reconnect is cancelled, and closes them when the tab is closed afterwards', async () => {
      const { store, tabId } = await connectedTabInError()
      vi.mocked(api.invoke).mockImplementation((channel) =>
        channel === INVOKE_CHANNELS.sessionOpen ? new Promise(() => {}) : Promise.resolve(undefined)
      )

      void store.reconnectTab(tabId)
      const pendingSid = store.activeTab.sessionId!
      expect(store.activeTab.connecting).toBe(true)

      await store.cancelConnect(tabId)
      expect(mockTailStreams.closeForSession).not.toHaveBeenCalled()
      expect(store.activeTab.sessionId).toBeNull()
      expect(store.activeTab.disconnectedSessionId).toBe(pendingSid)

      await store.closeTab(tabId)
      expect(mockTailStreams.closeForSession).toHaveBeenCalledWith(pendingSid)
    })
  })

  it('loads localInitialPath into localFs when connecting to a site and falls back to home dir if unavailable', async () => {
    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()

    const site: Site = {
      id: 'site-local-path',
      name: 'Work Box',
      host: '10.2.100.11',
      port: 22,
      username: 'gravity',
      authMethod: 'password',
      remoteInitialPath: '/opt/app',
      localInitialPath: 'C:/work/1.repos',
      hasPassword: true,
      hasPassphrase: false,
      createdAt: '2026-11-18T00:00:00.000Z',
      updatedAt: '2026-11-18T00:00:00.000Z'
    }
    mockSites.sites = [site]

    let openResponse = {
      sessionId: 'sess-local-1',
      status: 'connected',
      localInitialPath: 'C:/work/1.repos'
    }
    vi.mocked(api.invoke).mockImplementation(async (channel) => {
      if (channel === INVOKE_CHANNELS.sessionOpen) {
        return openResponse
      }
      return undefined
    })

    await store.connectToSite(site)
    expect(mockLocalFs.load).toHaveBeenCalledWith('C:/work/1.repos')

    mockLocalFs.load.mockClear()
    mockLocalFs.load.mockImplementationOnce(async () => {
      mockLocalFs.error = 'Cannot list "C:\\missing"'
      mockLocalFs.currentPath = ''
    })
    openResponse = {
      sessionId: 'sess-local-2',
      status: 'connected',
      localInitialPath: 'C:/missing'
    }

    await store.connectToSite({ ...site, id: 'site-missing-local', localInitialPath: 'C:/missing' })
    expect(mockLocalFs.load).toHaveBeenNthCalledWith(1, 'C:/missing')
    expect(mockLocalFs.load).toHaveBeenNthCalledWith(2)
  })

  it('holds tab.status at connecting when sessionStatus connected arrives before sessionOpen resolves', async () => {
    const statusListener: { fn: ((evt: { sessionId: string; status: string; message?: string }) => void) | null } = {
      fn: null
    }
    vi.mocked(api.onEvent).mockImplementation((channel, cb) => {
      if (channel === 'session:status') {
        statusListener.fn = cb as typeof statusListener.fn
      }
      return () => {}
    })

    let resolveOpen!: (v: { sessionId: string; status: string }) => void
    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()
    vi.mocked(api.invoke).mockImplementation((channel) =>
      channel === INVOKE_CHANNELS.sessionOpen
        ? new Promise((resolve) => {
            resolveOpen = resolve as typeof resolveOpen
          })
        : Promise.resolve(undefined)
    )

    const connectPromise = store.connect({
      name: 'Slow Open',
      host: 'host.example.com',
      port: 22,
      username: 'user',
      authMethod: 'password',
      password: 'pw'
    })

    const reqSessionId = store.activeTab.sessionId!
    statusListener.fn?.({ sessionId: reqSessionId, status: 'connected' })
    expect(store.activeTab.connecting).toBe(true)
    expect(store.activeTab.status).toBe('connecting')

    resolveOpen({ sessionId: reqSessionId, status: 'connected' })
    await connectPromise
    expect(store.activeTab.connecting).toBe(false)
    expect(store.activeTab.status).toBe('connected')
  })

  it('transitions active tabs, clears prompts and ipcActivity, and sets sidecarDisconnectedReason on sidecar:disconnected (P1-1)', async () => {
    const handlers = new Map<string, (evt: unknown) => void>()
    vi.mocked(api.onEvent).mockImplementation((channel, cb) => {
      handlers.set(channel, cb as (evt: unknown) => void)
      return () => {}
    })

    const { useSessionsStore } = await import('../sessions.store')
    const { useIpcActivityStore } = await import('../ipcActivity.store')
    const store = useSessionsStore()
    const ipcActivity = useIpcActivityStore()

    await store.connect({
      name: 'Live Box',
      host: 'live.example.com',
      port: 22,
      username: 'alice',
      authMethod: 'agent'
    })
    const liveSid = store.activeTab.sessionId!

    store.openNewTab()
    vi.mocked(api.invoke).mockImplementation((channel) =>
      channel === INVOKE_CHANNELS.sessionOpen ? new Promise(() => {}) : Promise.resolve(undefined)
    )
    void store.connect({
      name: 'Connecting Box',
      host: 'slow.example.com',
      port: 22,
      username: 'bob',
      authMethod: 'agent'
    })
    const connectingSid = store.activeTab.sessionId!

    store.pendingHostKeyPrompts.push({
      requestId: 'hk-1',
      sessionId: connectingSid,
      host: 'slow.example.com',
      port: 22,
      fingerprint: 'SHA256:abc'
    })
    store.pendingKeyboardPrompts.push({
      requestId: 'kbi-1',
      sessionId: connectingSid,
      name: '2FA',
      instructions: '',
      prompts: [{ prompt: 'Code:', echo: true }]
    })
    ipcActivity.increment()
    ipcActivity.increment()

    handlers.get('sidecar:disconnected')?.({ reason: 'Sidecar exited unexpectedly' })

    expect(store.sidecarDisconnectedReason).toBe('Sidecar exited unexpectedly')
    expect(ipcActivity.isBusy).toBe(false)
    expect(store.pendingHostKeyPrompts).toEqual([])
    expect(store.pendingKeyboardPrompts).toEqual([])
    for (const tab of store.tabs) {
      expect(tab.status).toBe('error')
      expect(tab.statusMessage).toBe('Background service disconnected')
      expect(tab.sessionId).toBeNull()
      expect(tab.connecting).toBe(false)
    }
    expect(mockRemoteFs.clearSession).toHaveBeenCalledWith(liveSid)
    expect(mockRemoteFs.clearSession).toHaveBeenCalledWith(connectingSid)

    handlers.get('sidecar:ready')?.({})
    expect(store.sidecarDisconnectedReason).toBeNull()
  })

  it('pins host-key and 2FA prompts by requestId, awaits IPC before removing, and ignores closed sessions (P3-4)', async () => {
    const handlers = new Map<string, (evt: unknown) => void>()
    vi.mocked(api.onEvent).mockImplementation((channel, cb) => {
      handlers.set(channel, cb as (evt: unknown) => void)
      return () => {}
    })

    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()
    store.ensureHostKeySubscription()
    store.ensureKeyboardInteractiveSubscription()

    store.activeTab.sessionId = 'sess-live'

    // Closed/unknown session prompts are ignored
    handlers.get(EVENT_CHANNELS.hostKeyPrompt)?.({
      requestId: 'hk-dead',
      sessionId: 'sess-closed',
      host: 'dead.example',
      port: 22,
      fingerprint: 'SHA256:dead'
    })
    handlers.get(EVENT_CHANNELS.keyboardInteractivePrompt)?.({
      requestId: 'kbi-dead',
      sessionId: 'sess-closed',
      name: '2FA',
      instructions: '',
      prompts: [{ prompt: 'Code:', echo: true }]
    })
    expect(store.pendingHostKeyPrompts).toHaveLength(0)
    expect(store.pendingKeyboardPrompts).toHaveLength(0)

    handlers.get(EVENT_CHANNELS.hostKeyPrompt)?.({
      requestId: 'hk-1',
      sessionId: 'sess-live',
      host: 'live.example',
      port: 22,
      fingerprint: 'SHA256:1'
    })
    handlers.get(EVENT_CHANNELS.keyboardInteractivePrompt)?.({
      requestId: 'kbi-1',
      sessionId: 'sess-live',
      name: '2FA',
      instructions: '',
      prompts: [{ prompt: 'Code:', echo: true }]
    })

    let resolveHk!: () => void
    let resolveKbi!: () => void
    vi.mocked(api.invoke).mockImplementation((channel) => {
      if (channel === INVOKE_CHANNELS.sessionHostKeyRespond) {
        return new Promise<void>((r) => { resolveHk = r })
      }
      if (channel === INVOKE_CHANNELS.sessionKeyboardInteractiveRespond) {
        return new Promise<void>((r) => { resolveKbi = r })
      }
      return Promise.resolve(undefined)
    })

    const hkPromise = store.respondHostKey('hk-1', true)
    const kbiPromise = store.respondKeyboardInteractive('kbi-1', ['123456'])
    // Prompts stay queued until IPC resolves
    expect(store.pendingHostKeyPrompts.map((p) => p.requestId)).toEqual(['hk-1'])
    expect(store.pendingKeyboardPrompts.map((p) => p.requestId)).toEqual(['kbi-1'])

    resolveHk()
    resolveKbi()
    await Promise.all([hkPromise, kbiPromise])
    expect(store.pendingHostKeyPrompts).toEqual([])
    expect(store.pendingKeyboardPrompts).toEqual([])
  })

  it('guards restoreOpenTabs against startup user navigation and sitesList errors (P3-4)', async () => {
    let resolveSites!: () => void
    mockSites.fetchSites.mockImplementationOnce(
      () => new Promise<void>((r) => { resolveSites = r })
    )
    mockSites.sites = [
      {
        id: 'site-restored',
        name: 'Restored',
        host: 'r.example',
        port: 22,
        username: 'u',
        authMethod: 'agent',
        hasPassword: false,
        hasPassphrase: false,
        createdAt: '2026-11-18T00:00:00.000Z',
        updatedAt: '2026-11-18T00:00:00.000Z'
      }
    ]
    vi.mocked(api.invoke).mockImplementation(async (channel) => {
      if (channel === INVOKE_CHANNELS.settingsGet) {
        return { openTabSiteIds: ['site-restored'] }
      }
      return undefined
    })

    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()
    const restorePromise = store.restoreOpenTabs()

    // User opens a new tab before restoreOpenTabs resolves
    store.openNewTab()
    const userActiveTabId = store.activeTabId

    resolveSites()
    await restorePromise

    expect(store.activeTabId).toBe(userActiveTabId)
    expect(store.tabs.some((t) => t.siteId === 'site-restored')).toBe(true)
  })

  it('preserves disconnectedSessionId across sidecar disconnect so openSession rebinds tails and closes prior session', async () => {
    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()
    await store.connect({
      name: 'QC',
      host: 'a.example.com',
      port: 22,
      username: 'alice',
      authMethod: 'password',
      password: 'pw'
    })
    const firstSid = store.activeTab.sessionId!

    store.handleSidecarDisconnected('bridge lost')
    expect(store.activeTab.sessionId).toBeNull()
    expect(store.activeTab.disconnectedSessionId).toBe(firstSid)
    expect(mockTailStreams.closeForSession).not.toHaveBeenCalled()

    await store.reconnectTab(store.activeTab.tabId)
    const secondSid = store.activeTab.sessionId!
    expect(secondSid).not.toBe(firstSid)
    expect(store.activeTab.disconnectedSessionId).toBeNull()
    expect(mockTailStreams.rebindSession).toHaveBeenCalledWith(firstSid, secondSid)
    expect(vi.mocked(api.invoke)).toHaveBeenCalledWith(INVOKE_CHANNELS.sessionClose, firstSid)
  })

  it('cleans up tails and best-effort closes disconnectedSessionId when closing a disconnected tab', async () => {
    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()
    await store.connect({
      name: 'QC',
      host: 'a.example.com',
      port: 22,
      username: 'alice',
      authMethod: 'password',
      password: 'pw'
    })
    const firstSid = store.activeTab.sessionId!
    const tabId = store.activeTab.tabId

    store.handleSidecarDisconnected('bridge lost')
    vi.mocked(api.invoke).mockImplementation(async (channel) => {
      if (channel === INVOKE_CHANNELS.sessionClose) {
        throw new Error('sidecar restarted')
      }
      return undefined
    })

    await expect(store.closeTab(tabId)).resolves.toBeUndefined()
    expect(mockTailStreams.closeForSession).toHaveBeenCalledWith(firstSid)
    expect(vi.mocked(api.invoke)).toHaveBeenCalledWith(INVOKE_CHANNELS.sessionClose, firstSid)
  })

  it('deduplicates overlapping connection error notifications across active tab, background tab, and sidecar disconnect', async () => {
    const handlers = new Map<string, (evt: unknown) => void>()
    vi.mocked(api.onEvent).mockImplementation((channel, cb) => {
      handlers.set(channel, cb as (evt: unknown) => void)
      return () => {}
    })

    const { useSessionsStore } = await import('../sessions.store')
    const { useCompanionStore } = await import('../companion.store')
    const companion = useCompanionStore()
    const notifySpy = vi.spyOn(companion, 'notifyWorkspaceError')
    const clearSpy = vi.spyOn(companion, 'clearErrorNotice')
    const store = useSessionsStore()
    store.ensureStatusSubscription()

    const site: Site = {
      id: 'site-1',
      name: 'Prod',
      host: 'prod.example.com',
      port: 22,
      username: 'root',
      authMethod: 'agent',
      hasPassword: false,
      hasPassphrase: false,
      createdAt: '2026-12-21T00:00:00.000Z',
      updatedAt: '2026-12-21T00:00:00.000Z'
    }
    mockSites.sites = [site]
    store.activeTab.siteId = 'site-1'
    store.activeTab.sessionId = 'sess-active'
    store.activeTab.status = 'connected'
    store.activeTab.label = 'Prod'

    handlers.get(EVENT_CHANNELS.sessionStatus)?.({
      sessionId: 'sess-active',
      status: 'error',
      message: 'Connection closed unexpectedly'
    })
    expect(mockNotifyError).toHaveBeenCalledWith('Connection lost', 'Prod: Connection closed unexpectedly', { toast: false })
    expect(notifySpy).toHaveBeenCalledWith(expect.objectContaining({ scopeKey: 'sess-active', suppressNotice: true }))

    mockNotifyError.mockClear()
    notifySpy.mockClear()

    store.openNewTab()
    const bgTab = store.tabs[0]
    bgTab.sessionId = 'sess-bg'
    bgTab.status = 'connected'
    bgTab.label = 'Staging'
    handlers.get(EVENT_CHANNELS.sessionStatus)?.({
      sessionId: 'sess-bg',
      status: 'error',
      message: 'Connection closed unexpectedly'
    })
    expect(mockNotifyError).toHaveBeenCalledWith('Connection lost', 'Staging: Connection closed unexpectedly', undefined)
    expect(notifySpy).toHaveBeenCalledWith(expect.objectContaining({ scopeKey: 'sess-bg', suppressNotice: true }))

    mockNotifyError.mockClear()
    notifySpy.mockClear()
    mockNotifyDismiss.mockClear()
    clearSpy.mockClear()

    handlers.get(EVENT_CHANNELS.sidecarDisconnected)?.({ reason: 'Neutralino server went offline' })
    expect(mockNotifyDismiss).toHaveBeenCalledWith('Connection lost')
    expect(mockNotifyDismiss).toHaveBeenCalledWith('Connection failed')
    expect(clearSpy).toHaveBeenCalledOnce()

    store.activeTab.sessionId = 'sess-late'
    store.activeTab.status = 'connected'
    handlers.get(EVENT_CHANNELS.sessionStatus)?.({
      sessionId: 'sess-late',
      status: 'error',
      message: 'Connection closed unexpectedly'
    })
    expect(mockNotifyError).not.toHaveBeenCalled()
    expect(notifySpy).not.toHaveBeenCalled()
  })
})
