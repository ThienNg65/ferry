// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useWorkspaceStore } from './workspace.store'

const SITE_A = { id: 'site-a', name: 'Prod API', host: '10.0.0.1', username: 'deploy', port: 22 }
const SITE_B = { id: 'site-b', name: 'DB Primary', host: '10.0.0.2', username: 'postgres', port: 2222 }

describe('workspace.store', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it('deduplicates saved sites 1:1 into Host Groups and supports multi-item terminals and logs', () => {
    const ws = useWorkspaceStore()
    const h1 = ws.ensureHostForSite(SITE_A)
    const h2 = ws.ensureHostForSite(SITE_A)
    expect(h1.hostId).toBe(h2.hostId)
    expect(ws.hosts).toHaveLength(1)

    const f1 = ws.openFilesItem(h1.hostId, '/var/www')
    const f2 = ws.openFilesItem(h1.hostId, '/opt/app')
    expect(f1.itemId).toBe(f2.itemId)
    expect(f2.remotePath).toBe('/opt/app')

    const t1 = ws.addTerminalItem(h1.hostId)
    const t2 = ws.addTerminalItem(h1.hostId)
    expect(t1.title).toBe('Terminal 1')
    expect(t2.title).toBe('Terminal 2')

    ws.renameItem(t2.itemId, 'app-runner')
    expect(t2.title).toBe('app-runner')

    const l1 = ws.openLogStreamItem(h1.hostId, '/var/log/app.log')
    const l2 = ws.openLogStreamItem(h1.hostId, '/var/log/app.log')
    expect(l1.itemId).toBe(l2.itemId)
    expect(l1.title).toBe('app.log')
  })

  it('keeps the Host connected when closing its last Workspace Item and updates MRU order', () => {
    const ws = useWorkspaceStore()
    const host = ws.ensureHostForSite(SITE_A)
    ws.bindHostSession(host.hostId, 'sess-1', 'connected')
    const t1 = ws.addTerminalItem(host.hostId)
    const t2 = ws.addTerminalItem(host.hostId)

    ws.activateItem(t1.itemId)
    ws.activateItem(t2.itemId)
    expect(ws.mruItemIds).toEqual([t2.itemId, t1.itemId])

    ws.closeItem(t2.itemId)
    expect(ws.activeItemId).toBe(t1.itemId)

    ws.closeItem(t1.itemId)
    expect(ws.activeItemId).toBeNull()
    expect(ws.activeHostId).toBe(host.hostId)
    expect(ws.findHostById(host.hostId)?.status).toBe('connected')
  })

  it('persists only saved-site Hosts as dormant and performs one-time migration of legacy openTabSiteIds', () => {
    const ws = useWorkspaceStore()
    ws.restoreDormant([SITE_A, SITE_B], ['site-b'])
    expect(ws.hosts).toHaveLength(1)
    expect(ws.hosts[0].siteId).toBe('site-b')
    expect(ws.hosts[0].status).toBe('dormant')
    expect(ws.hosts[0].items[0].kind).toBe('files')
    expect(ws.hosts[0].items[0].dormant).toBe(true)

    const qc = ws.createQuickConnectHost('temp', 'root@1.2.3.4', 'sess-qc')
    ws.addTerminalItem(qc.hostId)
    const hA = ws.ensureHostForSite(SITE_A)
    ws.addTerminalItem(hA.hostId, { title: 'java-run' })
    ws.openLogStreamItem(hA.hostId, '/var/log/service.log')
    ws.persistDormant()

    setActivePinia(createPinia())
    const ws2 = useWorkspaceStore()
    ws2.restoreDormant([SITE_A, SITE_B], ['site-b'])
    expect(ws2.hosts).toHaveLength(2)
    expect(ws2.hosts.some((h) => h.siteId === null)).toBe(false)
    const restoredA = ws2.hosts.find((h) => h.siteId === 'site-a')!
    expect(restoredA.status).toBe('dormant')
    expect(restoredA.items.map((i) => [i.kind, i.title, i.dormant])).toEqual([
      ['terminal', 'java-run', true],
      ['tail', 'service.log', true]
    ])
  })
})
