import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { INVOKE_CHANNELS } from '@shared/contract'
import * as api from '../../api'
import { useEditorDialog } from '../../composables/useEditorDialog'
import { confirmWindowClose } from '../../utils/windowCloseGuard'
import { useEditSessionsStore } from '../editSessions.store'
import { useOperationsStore } from '../operations.store'
import { useSessionsStore } from '../sessions.store'
import { useTransferQueueStore } from '../transferQueue.store'
import { useUpdateStore } from '../update.store'

const confirm = vi.hoisted(() => vi.fn())

vi.mock('../../api', () => ({
  invoke: vi.fn(),
  onEvent: vi.fn(() => () => {}),
  IpcError: class IpcError extends Error {}
}))
vi.mock('../../composables/useConfirm', () => ({ useConfirm: () => confirm }))
vi.mock('../../composables/useNotify', () => ({
  useNotify: () => ({ success: vi.fn(), error: vi.fn(), prompt: vi.fn(), dismiss: vi.fn() })
}))

const quick = { name: '', host: '10.0.0.5', port: 22, username: 'alice', authMethod: 'password' as const, password: 'pw' }

async function connectedStore() {
  const store = useSessionsStore()
  await store.connect(quick)
  return store
}

function addTransfer(sessionId: string): void {
  useTransferQueueStore().items.set('t1', { transferId: 't1', sessionId, state: 'progress' } as never)
}

describe('ending a session with active work', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    useEditorDialog().unsavedKeys.value = []
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
    vi.mocked(api.invoke).mockImplementation((async (channel: string, request?: { sessionId: string }) =>
      channel === INVOKE_CHANNELS.sessionOpen ? { sessionId: request!.sessionId, status: 'connected' } : undefined) as never)
  })

  it('closes a tab at once when nothing is running', async () => {
    const store = await connectedStore()
    const tabId = store.activeTabId
    const closing = store.requestCloseTab(tabId)
    expect(store.tabs.some((t) => t.tabId === tabId)).toBe(false)
    await closing
    expect(confirm).not.toHaveBeenCalled()
  })

  it('asks before closing a tab with a running transfer and keeps it on "Keep open"', async () => {
    const store = await connectedStore()
    const tabId = store.activeTabId
    addTransfer(store.activeTab.sessionId!)
    confirm.mockResolvedValue(false)

    await store.requestCloseTab(tabId)

    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        cancelLabel: 'Keep open',
        destructive: true,
        items: ['1 active transfer will be interrupted']
      })
    )
    expect(store.tabs.some((t) => t.tabId === tabId)).toBe(true)
  })

  it('ignores work that belongs to another tab', async () => {
    const store = await connectedStore()
    addTransfer('some-other-session')

    await store.requestCloseTab(store.activeTabId)

    expect(confirm).not.toHaveBeenCalled()
  })

  it('asks before disconnecting when an operation or an unsaved editor belongs to the tab', async () => {
    const store = await connectedStore()
    const sessionId = store.activeTab.sessionId!
    useOperationsStore().items.set('o1', { operationId: 'o1', state: 'started', sessionId } as never)
    useEditSessionsStore().edits.push({ editId: 'e1', sessionId, dirty: false } as never)
    useEditorDialog().unsavedKeys.value = ['edit:e1']
    confirm.mockResolvedValue(false)

    await store.requestDisconnectTabs([store.activeTabId])

    expect(confirm.mock.calls[0][0].items).toEqual([
      '1 running operation will be interrupted',
      '1 open file edit has unsaved changes'
    ])
    expect(store.activeTab.status).toBe('connected')

    confirm.mockResolvedValue(true)
    await store.requestDisconnectTabs([store.activeTabId])
    expect(store.activeTab.status).toBe('disconnected')
  })

  it('asks before closing other tabs and closes none on "Keep open"', async () => {
    const store = await connectedStore()
    addTransfer(store.activeTab.sessionId!)
    const busyTabId = store.activeTabId
    store.openNewTab()
    confirm.mockResolvedValue(false)

    await store.closeOtherTabs(store.activeTabId)

    expect(store.tabs.some((t) => t.tabId === busyTabId)).toBe(true)
  })

  it('asks before a different server replaces the tab, not when reconnecting the same one', async () => {
    const store = await connectedStore()
    const sessionId = store.activeTab.sessionId!
    addTransfer(sessionId)
    confirm.mockResolvedValue(false)

    await store.connect({ ...quick, host: '10.0.0.6' })

    expect(confirm).toHaveBeenCalledTimes(1)
    expect(store.activeTab.sessionId).toBe(sessionId)
    expect(store.activeTab.quickConnectInput?.host).toBe('10.0.0.5')

    store.activeTab.status = 'error'
    await store.reconnectTab(store.activeTabId)

    expect(confirm).toHaveBeenCalledTimes(1)
    expect(store.activeTab.sessionId).not.toBe(sessionId)
  })

  it('lets the window close at once when nothing is running', async () => {
    await connectedStore()
    await expect(confirmWindowClose()).resolves.toBe(true)
    expect(confirm).not.toHaveBeenCalled()
  })

  it('asks before closing the window for unsaved editor text, unless an update is installing', async () => {
    useEditorDialog().unsavedKeys.value = ['virtual:config']
    confirm.mockResolvedValue(false)

    await expect(confirmWindowClose()).resolves.toBe(false)

    useUpdateStore().installing = true
    await expect(confirmWindowClose()).resolves.toBe(true)
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  it('lets the window close when the background service is gone', async () => {
    const store = await connectedStore()
    addTransfer(store.activeTab.sessionId!)
    store.sidecarDisconnectedReason = 'gone'

    await expect(confirmWindowClose()).resolves.toBe(true)
    expect(confirm).not.toHaveBeenCalled()
  })
})
