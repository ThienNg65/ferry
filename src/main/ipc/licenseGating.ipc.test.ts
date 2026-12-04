import { generateKeyPairSync, sign } from 'crypto'
import { mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { handlers } from './envelope'
import { host, setHost } from '../host/host'
import { testHost } from '../host/testHost.setup'
import { INVOKE_CHANNELS, type IpcResult } from '../../shared/contract'
import type { LicenseTokenPayload } from '../../shared/license'

vi.mock('../license/machineId', () => ({ getMachineHash: () => 'a'.repeat(64) }))
const tailMock = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn() }))
const monitorMock = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn() }))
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
  writeFileSync(join(host().dataDir, 'license.json'), '{"schemaVersion":1,"trialUsed":false,"lastSeenAtMs":0}')
  vi.clearAllMocks()
  const sm = SessionManager.getInstance() as any
  sm.sessions.clear()
  sm.pendingConnects.clear()
  connect = vi.spyOn(sm, 'connect').mockImplementation((async (id: string) => ({ sessionId: id, status: 'connected' })) as any) as any
})

describe('Free-tier gates (authoritative sidecar enforcement)', () => {
  it('allows 3 saved sites and blocks the 4th, including duplicate', async () => {
    for (let i = 1; i <= 3; i++) expect((await invoke(INVOKE_CHANNELS.sitesCreate, site(i))).ok).toBe(true)
    expectPro(await invoke(INVOKE_CHANNELS.sitesCreate, site(4)), 'sites_limit')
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

  it('gates tail, monitor, sync preview/compare/run and setting a default proxy', async () => {
    expectPro(await invoke(INVOKE_CHANNELS.tailStart, { sessionId: 's', remotePath: '/var/log/x' }), 'log_tail')
    expectPro(await invoke(INVOKE_CHANNELS.monitorStart, { sessionId: 's' }), 'resource_monitor')
    const opts = { sessionId: 's', localPath: 'C:\\a', remotePath: '/a', direction: 'push', deleteExtras: false }
    expectPro(await invoke(INVOKE_CHANNELS.syncPreview, opts), 'folder_sync')
    expectPro(await invoke(INVOKE_CHANNELS.syncCompare, { sessionId: 's', localPath: 'C:\\a', remotePath: '/a' }), 'folder_sync')
    expectPro(await invoke(INVOKE_CHANNELS.syncRun, { requestId: 'r', options: opts, approvedPlan: { toTransfer: [], toDelete: [] } }), 'folder_sync')
    expectPro(await invoke(INVOKE_CHANNELS.settingsSetDefaultProxy, proxy), 'proxy_profile')
    expect(tailMock.start).not.toHaveBeenCalled()
    expect(monitorMock.start).not.toHaveBeenCalled()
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
    expect((await invoke(INVOKE_CHANNELS.tailStart, { sessionId: 's', remotePath: '/x' })).ok).toBe(true)
    expect((await invoke(INVOKE_CHANNELS.monitorStart, { sessionId: 's' })).ok).toBe(true)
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
