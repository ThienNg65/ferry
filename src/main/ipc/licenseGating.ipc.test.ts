import { generateKeyPairSync, sign } from 'crypto'
import { mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { handlers } from './envelope'
import { host, setHost } from '../host/host'
import { testHost } from '../host/testHost.setup'
import { INVOKE_CHANNELS, type IpcResult } from '../../shared/contract'
import type { LicenseTokenPayload } from '../../shared/license'

vi.mock('../license/machineId', () => ({ getMachineHash: () => 'a'.repeat(64) }))
const tailMock = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn(), activeCount: vi.fn(() => 0) }))
const monitorMock = vi.hoisted(() => ({
  start: vi.fn(),
  stop: vi.fn(),
  refreshOnce: vi.fn(async () => {}),
  killProcess: vi.fn(async () => {})
}))
const syncMock = vi.hoisted(() => ({
  previewSync: vi.fn(async () => ({ toTransfer: [], toDelete: [] })),
  compareTrees: vi.fn(async () => []),
  runSync: vi.fn(),
  summarizeSync: vi.fn()
}))
vi.mock('../tail/TailManager', () => ({ TailManager: { getInstance: () => tailMock } }))
vi.mock('../monitor/MonitorManager', () => ({ MonitorManager: { getInstance: () => monitorMock } }))
vi.mock('../sync/SyncService', () => syncMock)

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
process.env.FERRY_TEST_LICENSE_PUBLIC_KEY = publicKey.export({ type: 'spki', format: 'pem' }).toString()
setHost({ ...testHost, dataDir: mkdtempSync(join(tmpdir(), 'ferry-gating-')) })

const { LicenseService } = await import('../license/LicenseService')
const { SiteStore } = await import('../sites/SiteStore')
const { SessionManager } = await import('../ssh/SessionManager')
const { registerSidecarHandlers } = await import('./registerSidecar')

const registered = handlers as unknown as Map<string, (...args: unknown[]) => Promise<unknown>>
const invoke = async (channel: string, ...args: unknown[]): Promise<any> => registered.get(channel)!({}, ...args)

function proToken(): string {
  const payload: LicenseTokenPayload = {
    v: 1,
    type: 'pro',
    tier: 'personal',
    machineHash: 'a'.repeat(64),
    issuedAt: new Date().toISOString(),
    updatesUntil: '2027-12-03'
  }
  const b64 = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `ferry1.${b64}.${sign(null, Buffer.from(b64, 'ascii'), privateKey).toString('base64url')}`
}

const license = () => LicenseService.getInstance()
const goPro = () => license().importOfflineToken(proToken())
const goFree = async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  await license().deactivate()
  vi.unstubAllGlobals()
}

const site = (n: number, extra: Record<string, unknown> = {}) => ({
  name: `s${n}`,
  host: `h${n}.example.com`,
  port: 22,
  username: 'u',
  authMethod: 'password',
  password: 'pw',
  ...extra
})
const hop = { host: 'bastion.example.com', port: 22, username: 'jump', authMethod: 'password', password: 'x' }
const proxy = { type: 'socks5', host: 'proxy.example.com', port: 1080 }

const expectPro = (r: IpcResult<unknown>, feature: string) =>
  expect(r).toMatchObject({ ok: false, code: 'PRO_REQUIRED', proFeature: feature })

let connect: ReturnType<typeof vi.fn>

beforeAll(() => {
  registerSidecarHandlers()
})

beforeEach(async () => {
  LicenseService.resetForTests()
  SiteStore.getInstance().clear()
  const { AppSettingsStore } = await import('../app/AppSettingsStore')
  AppSettingsStore.getInstance().setDefaultProxy(null)
  AppSettingsStore.getInstance().setCompanionAiConfig({ provider: 'none', endpoint: '', model: '' })
  writeFileSync(join(host().dataDir, 'license.json'), '{"schemaVersion":1,"trialUsed":false,"lastSeenAtMs":0}')
  vi.clearAllMocks()
  tailMock.activeCount.mockReturnValue(0)
  const sm = SessionManager.getInstance() as any
  sm.sessions.clear()
  sm.pendingConnects.clear()
  connect = vi.spyOn(sm, 'connect').mockImplementation((async (id: string) => ({ sessionId: id, status: 'connected' })) as any) as any
})

describe('Free-tier gates (authoritative sidecar enforcement)', () => {
  it('allows 4 saved sites and blocks the 5th, including duplicate', async () => {
    for (let i = 1; i <= 4; i++) expect((await invoke(INVOKE_CHANNELS.sitesCreate, site(i))).ok).toBe(true)
    expectPro(await invoke(INVOKE_CHANNELS.sitesCreate, site(5)), 'sites_limit')
    const [first] = (await invoke(INVOKE_CHANNELS.sitesList)).data
    expectPro(await invoke(INVOKE_CHANNELS.sitesDuplicate, first.id), 'sites_limit')
  })

  it('blocks creating a site with a jump host or a custom proxy', async () => {
    expectPro(await invoke(INVOKE_CHANNELS.sitesCreate, site(1, { jumpHosts: [hop] })), 'jump_host')
    expectPro(await invoke(INVOKE_CHANNELS.sitesCreate, site(1, { proxyMode: 'custom', proxy })), 'proxy_profile')
    expect((await invoke(INVOKE_CHANNELS.sitesCreate, site(1, { proxyMode: 'none' }))).ok).toBe(true)
  })

  it('blocks import beyond the free slots and lets an import that fits through', async () => {
    goPro()
    for (let i = 1; i <= 5; i++) await invoke(INVOKE_CHANNELS.sitesCreate, site(i))
    const backup = join(host().dataDir, 'backup.json')
    writeFileSync(backup, SiteStore.getInstance().exportSites())
    SiteStore.getInstance().clear()
    await goFree()
    expectPro(await invoke(INVOKE_CHANNELS.sitesImportJson, backup), 'sites_limit')
    expect(SiteStore.getInstance().list()).toHaveLength(0)
  })

  it('gates quick-connect jump hosts and custom proxies but not a plain quick connect', async () => {
    const qc = { host: 'q.example.com', port: 22, username: 'u', authMethod: 'password', password: 'p' }
    expectPro(await invoke(INVOKE_CHANNELS.sessionOpen, { sessionId: 's1', quickConnect: { ...qc, jumpHosts: [hop] } }), 'jump_host')
    expectPro(await invoke(INVOKE_CHANNELS.sessionOpen, { sessionId: 's1', quickConnect: { ...qc, proxyMode: 'custom', proxy } }), 'proxy_profile')
    expect((await invoke(INVOKE_CHANNELS.sessionOpen, { sessionId: 's1', quickConnect: qc })).ok).toBe(true)
  })

  it('gates sync preview/compare/run, tunnels:start, 3rd tail, and setting a default proxy, and clamps monitor:start on Free to 30s summary mode', async () => {
    tailMock.activeCount.mockReturnValue(2)
    const tailRes = await invoke(INVOKE_CHANNELS.tailStart, { sessionId: 's', remotePath: '/var/log/x' })
    expectPro(tailRes, 'log_tail')
    expect((tailRes as { message: string }).message).toContain('2 of 2')

    const rule = { id: 't1', type: 'local', bindPort: 5432, targetHost: '127.0.0.1', targetPort: 5432 }
    expectPro(await invoke(INVOKE_CHANNELS.tunnelsStart, { sessionId: 's', rule }), 'port_forwarding')
    expect((await invoke(INVOKE_CHANNELS.tunnelsList)).ok).toBe(true)
    expect(await invoke(INVOKE_CHANNELS.tunnelsStop, { sessionId: 's', ruleId: 't1' })).toMatchObject({ ok: false, code: 'NOT_FOUND' })

    expect((await invoke(INVOKE_CHANNELS.monitorStart, { sessionId: 's', intervalMs: 1000 })).ok).toBe(true)
    expect(monitorMock.start).toHaveBeenCalledWith('s', 30_000, { includeProcesses: true, maxProcesses: 5 })
    expect((await invoke(INVOKE_CHANNELS.monitorRefresh, 's')).ok).toBe(true)
    expect(monitorMock.refreshOnce).toHaveBeenLastCalledWith('s', { maxProcesses: 5 })
    expectPro(
      await invoke(INVOKE_CHANNELS.monitorKillProcess, { sessionId: 's', pid: 1234, signal: 'TERM' }),
      'resource_monitor'
    )
    expect(monitorMock.killProcess).not.toHaveBeenCalled()

    const opts = { sessionId: 's', localPath: 'C:\\a', remotePath: '/a', direction: 'push', deleteExtras: false }
    expectPro(await invoke(INVOKE_CHANNELS.syncPreview, opts), 'folder_sync')
    expectPro(await invoke(INVOKE_CHANNELS.syncCompare, { sessionId: 's', localPath: 'C:\\a', remotePath: '/a' }), 'folder_sync')
    expectPro(await invoke(INVOKE_CHANNELS.syncRun, { requestId: 'r', options: opts, approvedPlan: { toTransfer: [], toDelete: [] } }), 'folder_sync')
    expectPro(await invoke(INVOKE_CHANNELS.settingsSetDefaultProxy, proxy), 'proxy_profile')
    expect(tailMock.start).not.toHaveBeenCalled()
  })

  it('allows a third session tab only with Pro (reconnecting an existing tab stays free)', async () => {
    const sm = SessionManager.getInstance() as any
    const qc = { host: 'q.example.com', port: 22, username: 'u', authMethod: 'password', password: 'p' }
    sm.sessions.set('a', { status: 'connected' })
    sm.sessions.set('b', { status: 'connecting' })
    sm.pendingConnects.set('c-pending', () => {})
    expectPro(await invoke(INVOKE_CHANNELS.sessionOpen, { sessionId: 'new', quickConnect: qc }), 'tabs_limit')
    sm.pendingConnects.clear()
    expect((await invoke(INVOKE_CHANNELS.sessionOpen, { sessionId: 'a', quickConnect: qc })).ok).toBe(true) // reconnect of tab a
    sm.sessions.set('c', { status: 'error' }) // dead tabs do not count
    goPro()
    expect((await invoke(INVOKE_CHANNELS.sessionOpen, { sessionId: 'new', quickConnect: qc })).ok).toBe(true)
  })
})

describe('Pro unlocks every gate', () => {
  it('lets Pro create unlimited sites with jump hosts and proxies and use every Pro tool', async () => {
    goPro()
    for (let i = 1; i <= 5; i++) expect((await invoke(INVOKE_CHANNELS.sitesCreate, site(i))).ok).toBe(true)
    expect((await invoke(INVOKE_CHANNELS.sitesCreate, site(6, { jumpHosts: [hop], proxyMode: 'custom', proxy }))).ok).toBe(true)
    expect((await invoke(INVOKE_CHANNELS.settingsSetDefaultProxy, proxy)).ok).toBe(true)
    tailMock.activeCount.mockReturnValue(5)
    expect((await invoke(INVOKE_CHANNELS.tailStart, { sessionId: 's', remotePath: '/x' })).ok).toBe(true)
    const rule = { id: 't1', type: 'local', bindPort: 5432, targetHost: '127.0.0.1', targetPort: 5432 }
    expect(await invoke(INVOKE_CHANNELS.tunnelsStart, { sessionId: 's', rule })).toMatchObject({ ok: false, code: 'NOT_FOUND' })
    expect((await invoke(INVOKE_CHANNELS.monitorStart, { sessionId: 's', intervalMs: 2000 })).ok).toBe(true)
    expect(monitorMock.start).toHaveBeenLastCalledWith('s', 2000, { includeProcesses: true, maxProcesses: 200 })
    expect((await invoke(INVOKE_CHANNELS.monitorRefresh, 's')).ok).toBe(true)
    expect(monitorMock.refreshOnce).toHaveBeenLastCalledWith('s', { maxProcesses: 200 })
    expect((await invoke(INVOKE_CHANNELS.monitorKillProcess, { sessionId: 's', pid: 1234, signal: 'TERM' })).ok).toBe(true)
    expect(monitorMock.killProcess).toHaveBeenCalledWith('s', 1234, 'TERM')
    expect((await invoke(INVOKE_CHANNELS.syncCompare, { sessionId: 's', localPath: 'C:\\a', remotePath: '/a' })).ok).toBe(true)
    expect(
      (await invoke(INVOKE_CHANNELS.sessionOpen, {
        sessionId: 'q',
        quickConnect: { host: 'q', port: 22, username: 'u', authMethod: 'password', jumpHosts: [hop], proxyMode: 'custom', proxy }
      })).ok
    ).toBe(true)
  })
})

describe('Non-destructive behavior after Pro lapses (B2, zero-hostage)', () => {
  it('keeps 6 existing sites incl. a jump-host site and default proxy fully usable on Free', async () => {
    goPro()
    for (let i = 1; i <= 5; i++) await invoke(INVOKE_CHANNELS.sitesCreate, site(i))
    const jumpSite = (await invoke(INVOKE_CHANNELS.sitesCreate, site(6, { jumpHosts: [hop], proxyMode: 'custom', proxy }))).data
    await invoke(INVOKE_CHANNELS.settingsSetDefaultProxy, proxy)
    await goFree()
    expect(license().getStatus().isPro).toBe(false)

    const list = (await invoke(INVOKE_CHANNELS.sitesList)).data
    expect(list).toHaveLength(6)

    // Connect to the saved jump-host/proxy site (tab limit still allows 2).
    expect((await invoke(INVOKE_CHANNELS.sessionOpen, { sessionId: 't1', siteId: jumpSite.id })).ok).toBe(true)
    expect(connect).toHaveBeenCalledTimes(1)

    // Basic edit with the jump host and proxy re-sent unchanged (no new secrets) is free.
    const unchanged = {
      ...site(6, { name: 'renamed', password: undefined }),
      jumpHosts: [{ host: hop.host, port: hop.port, username: hop.username, authMethod: 'password', sourceIndex: 0 }],
      proxyMode: 'custom',
      proxy: { type: 'socks5', host: proxy.host, port: proxy.port }
    }
    expect((await invoke(INVOKE_CHANNELS.sitesUpdate, jumpSite.id, unchanged)).ok).toBe(true)
    // ...but changing the jump host or the proxy is a Pro action.
    expectPro(await invoke(INVOKE_CHANNELS.sitesUpdate, jumpSite.id, { ...unchanged, jumpHosts: [{ ...unchanged.jumpHosts[0], host: 'other.example.com' }] }), 'jump_host')
    expectPro(await invoke(INVOKE_CHANNELS.sitesUpdate, jumpSite.id, { ...unchanged, proxy: { ...unchanged.proxy, host: 'other.example.com' } }), 'proxy_profile')
    // Removing the jump host and proxy is always allowed.
    expect((await invoke(INVOKE_CHANNELS.sitesUpdate, jumpSite.id, { ...site(6, { password: undefined }), proxyMode: 'none' })).ok).toBe(true)

    // Default proxy: clearing is free, re-saving the same one is free, changing it is not.
    expect((await invoke(INVOKE_CHANNELS.settingsSetDefaultProxy, proxy)).ok).toBe(true)
    expectPro(await invoke(INVOKE_CHANNELS.settingsSetDefaultProxy, { ...proxy, host: 'new.example.com' }), 'proxy_profile')
    expect((await invoke(INVOKE_CHANNELS.settingsSetDefaultProxy, null)).ok).toBe(true)

    // Export and delete stay open.
    expect((await invoke(INVOKE_CHANNELS.sitesExport)).ok).toBe(true)
    expect((await invoke(INVOKE_CHANNELS.sitesDelete, list[0].id)).ok).toBe(true)
    expect((await invoke(INVOKE_CHANNELS.sitesList)).data).toHaveLength(5)
  })
})

describe('Review fixes: hop matching, tab limit by site, duplicate and import gates', () => {
  const hopA = { host: 'a.example.com', port: 22, username: 'jump', authMethod: 'password' }
  const hopB = { host: 'b.example.com', port: 22, username: 'jump', authMethod: 'password' }

  async function twoHopSiteOnFree() {
    goPro()
    const created = (await invoke(INVOKE_CHANNELS.sitesCreate, site(1, { jumpHosts: [{ ...hopA, password: 'x' }, { ...hopB, password: 'y' }] }))).data
    await goFree()
    const form = (hops: unknown[]) => ({ ...site(1, { password: undefined }), jumpHosts: hops })
    return { id: created.id as string, form }
  }

  it('lets a Free user remove the first saved hop and reorder unchanged hops, but not change a hop', async () => {
    const { id, form } = await twoHopSiteOnFree()
    expect((await invoke(INVOKE_CHANNELS.sitesUpdate, id, form([{ ...hopB, sourceIndex: 1 }]))).ok).toBe(true)

    const second = await twoHopSiteOnFree()
    expect((await invoke(INVOKE_CHANNELS.sitesUpdate, second.id, second.form([{ ...hopB, sourceIndex: 1 }, { ...hopA, sourceIndex: 0 }]))).ok).toBe(true)

    const third = await twoHopSiteOnFree()
    expectPro(
      await invoke(INVOKE_CHANNELS.sitesUpdate, third.id, third.form([{ ...hopA, host: 'changed.example.com', sourceIndex: 0 }, { ...hopB, sourceIndex: 1 }])),
      'jump_host'
    )
    expectPro(await invoke(INVOKE_CHANNELS.sitesUpdate, third.id, third.form([{ ...hopA, sourceIndex: 0 }, { ...hopB, sourceIndex: 1 }, { ...hopB, host: 'new.example.com', sourceIndex: -1 }])), 'jump_host')
  })

  it('blocks a third session tab opened by siteId', async () => {
    const created = (await invoke(INVOKE_CHANNELS.sitesCreate, site(1))).data
    const sm = SessionManager.getInstance() as any
    sm.sessions.set('a', { status: 'connected' })
    sm.sessions.set('b', { status: 'connected' })
    expectPro(await invoke(INVOKE_CHANNELS.sessionOpen, { sessionId: 'new', siteId: created.id }), 'tabs_limit')
    expect(connect).not.toHaveBeenCalled()
  })

  it('blocks duplicating a jump-host or custom-proxy site on Free even with free slots', async () => {
    goPro()
    const jump = (await invoke(INVOKE_CHANNELS.sitesCreate, site(1, { jumpHosts: [{ ...hop }] }))).data
    const prox = (await invoke(INVOKE_CHANNELS.sitesCreate, site(2, { proxyMode: 'custom', proxy }))).data
    await goFree()
    expectPro(await invoke(INVOKE_CHANNELS.sitesDuplicate, jump.id), 'jump_host')
    expectPro(await invoke(INVOKE_CHANNELS.sitesDuplicate, prox.id), 'proxy_profile')
    expect(SiteStore.getInstance().list()).toHaveLength(2)
  })

  it.each([
    ['a jump host', { jumpHosts: [{ ...hop }] }],
    ['a custom proxy', { proxyMode: 'custom', proxy }]
  ])('sites:import-json and sites:import-vault skip entries carrying %s on Free and import the rest', async (_n, extra) => {
    goPro()
    await invoke(INVOKE_CHANNELS.sitesCreate, site(1, extra))
    await invoke(INVOKE_CHANNELS.sitesCreate, site(2))
    const jsonPath = join(host().dataDir, 'gate-backup.json')
    writeFileSync(jsonPath, SiteStore.getInstance().exportSites())
    const vaultPath = join(host().dataDir, 'gate-backup.ferryvault')
    expect((await invoke(INVOKE_CHANNELS.sitesExportVault, { passphrase: 'correct horse', filePath: vaultPath })).ok).toBe(true)
    SiteStore.getInstance().clear()
    await goFree()

    expect((await invoke(INVOKE_CHANNELS.sitesImportJson, jsonPath)).data).toEqual({ imported: 1, skipped: 0, skippedPro: 1 })
    SiteStore.getInstance().clear()
    expect((await invoke(INVOKE_CHANNELS.sitesImportVault, { passphrase: 'correct horse', filePath: vaultPath })).data).toMatchObject({ imported: 1, skipped: 0, skippedPro: 1 })
    expect(SiteStore.getInstance().list().map((s) => s.host)).toEqual([site(2).host])
  })

  it('import on Free keeps a direct site that shares host/port/user with a jump-host entry', async () => {
    goPro()
    await invoke(INVOKE_CHANNELS.sitesCreate, site(1, { jumpHosts: [{ ...hop }] }))
    await invoke(INVOKE_CHANNELS.sitesCreate, site(1))
    const jsonPath = join(host().dataDir, 'gate-dup.json')
    writeFileSync(jsonPath, SiteStore.getInstance().exportSites())
    SiteStore.getInstance().clear()
    await goFree()

    expect((await invoke(INVOKE_CHANNELS.sitesImportJson, jsonPath)).data).toEqual({ imported: 1, skipped: 0, skippedPro: 1 })
  })
})

describe('Tail 2-log cap and Companion AI 5/day Free, 75/day Pro, unlimited BYOK quota', () => {
  it('allows 2 active tails on Free, gates the 3rd, and frees a slot on stop', async () => {
    let active = 0
    tailMock.activeCount.mockImplementation(() => active)
    tailMock.start.mockImplementation(() => {
      active += 1
    })
    tailMock.stop.mockImplementation(() => {
      active = Math.max(0, active - 1)
    })

    for (let i = 0; i < 2; i++) {
      expect((await invoke(INVOKE_CHANNELS.tailStart, { sessionId: 's', remotePath: `/var/log/${i}` })).ok).toBe(true)
    }
    expectPro(await invoke(INVOKE_CHANNELS.tailStart, { sessionId: 's', remotePath: '/var/log/2' }), 'log_tail')

    await invoke(INVOKE_CHANNELS.tailStop, 'tail-1')
    expect((await invoke(INVOKE_CHANNELS.tailStart, { sessionId: 's', remotePath: '/var/log/2' })).ok).toBe(true)
  })

  it('allows 5 built-in AI chats/day on Free, 75/day on Pro, refunds failures, and leaves BYOK unlimited', async () => {
    vi.stubEnv('FERRY_TEST_BUILTIN_GEMINI_KEY', 'AIza-test-builtin-key')
    const { AppSettingsStore } = await import('../app/AppSettingsStore')
    const { AiCompanionService } = await import('../companion/AiCompanionService')

    const chatSpy = vi.spyOn(AiCompanionService.getInstance(), 'chat').mockResolvedValue({ ok: false, error: 'AI provider is disabled' })
    AppSettingsStore.getInstance().setCompanionAiConfig({ provider: 'none', endpoint: '', model: '' })
    for (let i = 0; i < 12; i++) {
      await invoke(INVOKE_CHANNELS.companionAiChat, { prompt: 'hi' })
    }
    expect(license().getStatus().aiChatsUsedToday).toBe(0)

    AppSettingsStore.getInstance().setCompanionAiConfig({
      provider: 'gemini',
      endpoint: 'https://generativelanguage.googleapis.com',
      model: 'gemini-3.5-flash-lite',
      apiKey: 'secret-key'
    })
    chatSpy.mockResolvedValue({ ok: true, provider: 'gemini', text: 'byok-ok' })
    for (let i = 0; i < 8; i++) {
      expect((await invoke(INVOKE_CHANNELS.companionAiChat, { prompt: `byok-${i}` })).ok).toBe(true)
    }
    expect(license().getStatus().aiChatsUsedToday).toBe(0)

    AppSettingsStore.getInstance().setCompanionAiConfig({
      provider: 'ferry-builtin',
      endpoint: 'https://generativelanguage.googleapis.com',
      model: 'gemini-3.5-flash-lite'
    })
    chatSpy.mockResolvedValueOnce({ ok: false, provider: 'ferry-builtin', rateLimited: true, error: 'busy' })
    await invoke(INVOKE_CHANNELS.companionAiChat, { prompt: 'fail-429' })
    expect(license().getStatus().aiChatsUsedToday).toBe(0)

    chatSpy.mockRejectedValueOnce(new Error('boom'))
    await invoke(INVOKE_CHANNELS.companionAiChat, { prompt: 'fail-throw' })
    expect(license().getStatus().aiChatsUsedToday).toBe(0)

    chatSpy.mockResolvedValue({ ok: true, provider: 'ferry-builtin', text: 'ok' })
    for (let i = 0; i < 5; i++) {
      expect((await invoke(INVOKE_CHANNELS.companionAiChat, { prompt: `msg-${i}` })).ok).toBe(true)
    }
    expect(license().getStatus().aiChatsUsedToday).toBe(5)
    chatSpy.mockClear()
    expectPro(await invoke(INVOKE_CHANNELS.companionAiChat, { prompt: 'msg-6' }), 'companion_ai')
    expect(chatSpy).not.toHaveBeenCalled()

    goPro()
    expect((await invoke(INVOKE_CHANNELS.companionAiChat, { prompt: 'msg-pro' })).ok).toBe(true)
    expect(chatSpy).toHaveBeenCalledOnce()
    chatSpy.mockRestore()
    vi.unstubAllEnvs()
  })
})

describe('Mac App Store build is fully unlocked', () => {
  beforeEach(() => {
    vi.stubEnv('FERRY_DISTRIBUTION', 'mas')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('passes every gate a Free user would hit', async () => {
    for (let i = 1; i <= 4; i++) expect((await invoke(INVOKE_CHANNELS.sitesCreate, site(i))).ok).toBe(true)
    const [first] = (await invoke(INVOKE_CHANNELS.sitesList)).data
    expect((await invoke(INVOKE_CHANNELS.sitesDuplicate, first.id)).ok).toBe(true)
    expect((await invoke(INVOKE_CHANNELS.sitesCreate, site(6, { jumpHosts: [hop], proxyMode: 'custom', proxy }))).ok).toBe(true)
    expect((await invoke(INVOKE_CHANNELS.settingsSetDefaultProxy, proxy)).ok).toBe(true)

    const sm = SessionManager.getInstance() as any
    const qc = { host: 'q.example.com', port: 22, username: 'u', authMethod: 'password', password: 'p' }
    sm.sessions.set('a', { status: 'connected' })
    sm.sessions.set('b', { status: 'connecting' })
    expect((await invoke(INVOKE_CHANNELS.sessionOpen, { sessionId: 'new', quickConnect: qc })).ok).toBe(true)

    tailMock.activeCount.mockReturnValue(5)
    expect((await invoke(INVOKE_CHANNELS.tailStart, { sessionId: 's', remotePath: '/x' })).ok).toBe(true)
    expect((await invoke(INVOKE_CHANNELS.monitorStart, { sessionId: 's', intervalMs: 2000 })).ok).toBe(true)
    expect(monitorMock.start).toHaveBeenLastCalledWith('s', 2000, { includeProcesses: true, maxProcesses: 200 })
    expect((await invoke(INVOKE_CHANNELS.monitorRefresh, 's')).ok).toBe(true)
    expect(monitorMock.refreshOnce).toHaveBeenLastCalledWith('s', { maxProcesses: 200 })
    expect((await invoke(INVOKE_CHANNELS.monitorKillProcess, { sessionId: 's', pid: 1234, signal: 'KILL' })).ok).toBe(true)
    expect(monitorMock.killProcess).toHaveBeenCalledWith('s', 1234, 'KILL')
    expect((await invoke(INVOKE_CHANNELS.syncCompare, { sessionId: 's', localPath: 'C:\a', remotePath: '/a' })).ok).toBe(true)
    const rule = { id: 't1', type: 'local', bindPort: 5432, targetHost: '127.0.0.1', targetPort: 5432 }
    expect(await invoke(INVOKE_CHANNELS.tunnelsStart, { sessionId: 's', rule })).not.toMatchObject({ code: 'PRO_REQUIRED' })
  })
})

describe('Per-site terminalHighlightProfile gating', () => {
  it('gates creating/updating/duplicating non-inherit terminalHighlightProfile on Free while preserving B2 existing sites', async () => {
    expectPro(
      await invoke(INVOKE_CHANNELS.sitesCreate, site(1, { terminalHighlightProfile: 'network' })),
      'terminal_highlighting'
    )
    expect((await invoke(INVOKE_CHANNELS.sitesCreate, site(1, { terminalHighlightProfile: 'inherit' }))).ok).toBe(true)

    goPro()
    const proSite = (await invoke(INVOKE_CHANNELS.sitesCreate, site(2, { terminalHighlightProfile: 'network' }))).data
    await goFree()

    expectPro(await invoke(INVOKE_CHANNELS.sitesDuplicate, proSite.id), 'terminal_highlighting')
    expect((await invoke(INVOKE_CHANNELS.sitesUpdate, proSite.id, site(2, { name: 'renamed', terminalHighlightProfile: 'network', password: undefined }))).ok).toBe(true)
    expectPro(await invoke(INVOKE_CHANNELS.sitesUpdate, proSite.id, site(2, { terminalHighlightProfile: 'sysadmin', password: undefined })), 'terminal_highlighting')
    expect((await invoke(INVOKE_CHANNELS.sitesUpdate, proSite.id, site(2, { terminalHighlightProfile: 'inherit', password: undefined }))).ok).toBe(true)
  })
})
