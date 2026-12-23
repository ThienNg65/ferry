import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { EVENT_CHANNELS, INVOKE_CHANNELS } from '@shared/contract'
import * as api from '../../api'
import { useRemoteFsStore } from '../remoteFs.store'
import { useSessionsStore } from '../sessions.store'

const events = vi.hoisted(() => new Map<string, (payload: unknown) => void>())
const notify = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), prompt: vi.fn(), dismiss: vi.fn() }))
const terminals = vi.hoisted(() => ({
  ensureTerminal: vi.fn(async () => 'term'),
  disposeForSession: vi.fn(async () => {}),
  rebindSession: vi.fn()
}))

vi.mock('../../api', () => ({
  invoke: vi.fn(),
  onEvent: vi.fn((channel: string, handler: (payload: unknown) => void) => {
    events.set(channel, handler)
    return () => {}
  }),
  IpcError: class IpcError extends Error {}
}))
vi.mock('../../composables/useNotify', () => ({ useNotify: () => notify }))
vi.mock('../terminalStreams.store', () => ({ useTerminalStreamsStore: () => terminals }))

const quick = { name: '', host: '10.0.0.5', port: 22, username: 'alice', authMethod: 'password' as const, password: 'pw' }

let openFails = false
const missing = new Set<string>()

async function connected() {
  const store = useSessionsStore()
  await store.connect(quick)
  await useRemoteFsStore().loadForSession(store.activeTab.sessionId!, '/srv/app')
  return store
}

function drop(store: ReturnType<typeof useSessionsStore>): void {
  events.get(EVENT_CHANNELS.sessionStatus)!({ sessionId: store.activeTab.sessionId, status: 'error', message: 'gone' })
}

const folder = (store: ReturnType<typeof useSessionsStore>): string | undefined =>
  useRemoteFsStore().bySession[store.activeTab.sessionId!]?.currentPath

describe('workspace after a dropped connection', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    events.clear()
    openFails = false
    missing.clear()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
    vi.mocked(api.invoke).mockImplementation((async (channel: string, _sessionId: unknown, path?: string) => {
      if (channel === INVOKE_CHANNELS.sessionOpen) {
        if (openFails) throw new Error('unreachable')
        return { sessionId: (_sessionId as { sessionId: string }).sessionId, status: 'connected' }
      }
      if (channel === INVOKE_CHANNELS.fsRemoteList) {
        if (path && missing.has(path)) throw new Error('No such file')
        return { path: path ?? '/home/alice', entries: [] }
      }
      return undefined
    }) as never)
  })

  it('stays available after a drop', async () => {
    const store = await connected()
    drop(store)

    expect(store.status).toBe('error')
    expect(store.workspaceAvailable).toBe(true)
  })

  it('keeps the folder through a failed reconnect and reloads it after a successful one', async () => {
    const store = await connected()
    drop(store)

    openFails = true
    await store.reconnectTab(store.activeTabId).catch(() => {})
    expect(store.workspaceAvailable).toBe(true)
    expect(folder(store)).toBe('/srv/app')
    expect(terminals.disposeForSession).not.toHaveBeenCalled()

    openFails = false
    await store.reconnectTab(store.activeTabId)
    const sessionId = store.activeTab.sessionId!

    await vi.waitFor(() => expect(terminals.ensureTerminal).toHaveBeenLastCalledWith(sessionId))
    expect(store.status).toBe('connected')
    expect(store.activeTab.workspaceRetained).toBe(false)
    expect(folder(store)).toBe('/srv/app')
    expect(api.invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.fsRemoteList, sessionId, '/srv/app', false)
    expect(terminals.disposeForSession).toHaveBeenCalledWith(sessionId)
    expect(notify.dismiss).toHaveBeenCalled()
  })

  it('opens the start path when the folder is gone', async () => {
    const store = await connected()
    drop(store)
    missing.add('/srv/app')

    await store.reconnectTab(store.activeTabId)

    await vi.waitFor(() => expect(folder(store)).toBe('/home/alice'))
  })

  it('clears for a different server, a disconnect and a cancelled reconnect keeps it', async () => {
    const store = await connected()
    drop(store)
    openFails = true
    await store.connect({ ...quick, host: '10.0.0.9' }).catch(() => {})
    expect(store.workspaceAvailable).toBe(false)

    openFails = false
    await store.connect(quick)
    drop(store)
    await store.disconnectTab(store.activeTabId)
    expect(store.workspaceAvailable).toBe(false)

    await store.connect(quick)
    await useRemoteFsStore().loadForSession(store.activeTab.sessionId!, '/srv/app')
    drop(store)
    const attempt = store.reconnectTab(store.activeTabId)
    await store.cancelConnect(store.activeTabId)
    await attempt
    expect(store.workspaceAvailable).toBe(true)
    expect(store.status).toBe('error')
    expect(folder(store)).toBe('/srv/app')
  })

  it('asks for the password again without losing the workspace', async () => {
    const store = useSessionsStore()
    await store.connect({ ...quick, password: '' })
    drop(store)

    await store.reconnectTab(store.activeTabId)

    expect(store.status).toBeNull()
    expect(store.workspaceAvailable).toBe(true)
  })

  it('shows Quick Connect failures inline only', async () => {
    const store = useSessionsStore()
    openFails = true

    await store.connect(quick).catch(() => {})

    expect(notify.error).toHaveBeenCalledWith('Connection failed', 'unreachable', { toast: false })
  })

  it('does not affect the other tab', async () => {
    const store = await connected()
    const first = store.activeTabId
    store.openNewTab()
    await store.connect({ ...quick, host: '10.0.0.6' })
    drop(store)

    store.setActiveTab(first)

    expect(store.activeTab.workspaceRetained).toBeFalsy()
    expect(store.status).toBe('connected')
  })
})
