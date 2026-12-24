import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { INVOKE_CHANNELS, type FileListResult } from '@shared/contract'
import { invoke, IpcError } from '../api'
import { useLocalFsStore } from './localFs.store'
import { useRemoteFsStore } from './remoteFs.store'
import { useSessionsStore } from './sessions.store'
import { useSyncBrowsingStore } from './syncBrowsing.store'

const notifyMock = {
  success: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
  prompt: vi.fn(),
  dismiss: vi.fn()
}

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  invoke: vi.fn(),
  invokeQuiet: vi.fn(),
  onEvent: vi.fn(() => () => {})
}))

vi.mock('../composables/useNotify', () => ({
  useNotify: () => notifyMock
}))

function setupConnectedSession(localPath: string, remotePath: string) {
  const sessions = useSessionsStore()
  const localFs = useLocalFsStore()
  const remoteFs = useRemoteFsStore()
  const sync = useSyncBrowsingStore()

  sessions.tabs[0].sessionId = 'sess-1'
  sessions.tabs[0].status = 'connected'
  localFs.currentPath = localPath
  remoteFs.ensureBucket('sess-1').currentPath = remotePath

  return { sessions, localFs, remoteFs, sync, tabId: sessions.tabs[0].tabId }
}

describe('syncBrowsing.store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('tracks enabled state independently per tab and checks connection readiness', () => {
    const sessions = useSessionsStore()
    const localFs = useLocalFsStore()
    const remoteFs = useRemoteFsStore()
    const sync = useSyncBrowsingStore()

    expect(sync.canEnable).toBe(false)
    expect(sync.toggle()).toBe(false)

    sessions.tabs[0].sessionId = 'sess-1'
    sessions.tabs[0].status = 'connected'
    localFs.currentPath = '/local/app'
    remoteFs.ensureBucket('sess-1').currentPath = '/remote/app'

    expect(sync.canEnable).toBe(true)
    expect(sync.toggle()).toBe(true)
    expect(sync.isEnabled).toBe(true)

    sessions.openNewTab()
    const secondTab = sessions.activeTab
    secondTab.sessionId = 'sess-2'
    secondTab.status = 'connected'
    remoteFs.ensureBucket('sess-2').currentPath = '/other/app'

    expect(sync.isEnabled).toBe(false)
    sessions.setActiveTab(sessions.tabs[0].tabId)
    expect(sync.isEnabled).toBe(true)
  })

  it('mirrors subfolder navigation and goUp in lockstep between Windows local and POSIX remote paths', async () => {
    const { localFs, remoteFs, sync } = setupConnectedSession('C:\\Users\\Dev\\app', '/var/www/app')
    sync.toggle()

    vi.mocked(invoke).mockImplementation(async (channel, ...args) => {
      if (channel === INVOKE_CHANNELS.fsLocalList) {
        return { path: args[0] as string, entries: [] } satisfies FileListResult
      }
      if (channel === INVOKE_CHANNELS.fsRemoteList) {
        return { path: args[1] as string, entries: [] } satisfies FileListResult
      }
      return undefined
    })

    await sync.openDir('local', 'C:\\Users\\Dev\\app\\src\\components')
    expect(localFs.currentPath).toBe('C:\\Users\\Dev\\app\\src\\components')
    expect(remoteFs.currentPath).toBe('/var/www/app/src/components')

    await sync.goUp('remote')
    expect(remoteFs.currentPath).toBe('/var/www/app/src')
    expect(localFs.currentPath).toBe('C:\\Users\\Dev\\app\\src')

    await sync.openDir('remote', '/var/www/app/src/utils')
    expect(remoteFs.currentPath).toBe('/var/www/app/src/utils')
    expect(localFs.currentPath).toBe('C:\\Users\\Dev\\app\\src\\utils')
  })

  it('mirrors goBack and goForward history navigation', async () => {
    const { localFs, remoteFs, sync } = setupConnectedSession('/local/app', '/remote/app')
    sync.toggle()

    vi.mocked(invoke).mockImplementation(async (channel, ...args) => {
      if (channel === INVOKE_CHANNELS.fsLocalList) {
        return { path: args[0] as string, entries: [] } satisfies FileListResult
      }
      if (channel === INVOKE_CHANNELS.fsRemoteList) {
        return { path: args[1] as string, entries: [] } satisfies FileListResult
      }
      return undefined
    })

    await sync.openDir('local', '/local/app/src')
    expect(localFs.currentPath).toBe('/local/app/src')
    expect(remoteFs.currentPath).toBe('/remote/app/src')

    await sync.goBack('local')
    expect(localFs.currentPath).toBe('/local/app')
    expect(remoteFs.currentPath).toBe('/remote/app')

    await sync.goForward('local')
    expect(localFs.currentPath).toBe('/local/app/src')
    expect(remoteFs.currentPath).toBe('/remote/app/src')
  })

  it('auto-pauses with a warning toast when the mirrored remote folder is missing without showing a remote pane error', async () => {
    const { localFs, remoteFs, sync } = setupConnectedSession('/local/app', '/remote/app')
    sync.toggle()

    vi.mocked(invoke).mockImplementation(async (channel, ...args) => {
      if (channel === INVOKE_CHANNELS.fsLocalList) {
        return { path: args[0] as string, entries: [] } satisfies FileListResult
      }
      if (channel === INVOKE_CHANNELS.fsRemoteList) {
        throw new IpcError('NOT_FOUND', `No such file: ${args[1] as string}`)
      }
      return undefined
    })

    await sync.openDir('local', '/local/app/missing')

    expect(localFs.currentPath).toBe('/local/app/missing')
    expect(remoteFs.currentPath).toBe('/remote/app')
    expect(remoteFs.error).toBeNull()
    expect(remoteFs.failedPath).toBeNull()
    expect(sync.isEnabled).toBe(false)
    expect(notifyMock.warn).toHaveBeenCalledWith(
      'Folder not found on remote — Sync Browsing paused',
      '/remote/app/missing'
    )
  })

  it('auto-pauses with a warning toast when the mirrored local folder is missing without showing a local pane error', async () => {
    const { localFs, remoteFs, sync } = setupConnectedSession('/local/app', '/remote/app')
    sync.toggle()

    vi.mocked(invoke).mockImplementation(async (channel, ...args) => {
      if (channel === INVOKE_CHANNELS.fsRemoteList) {
        return { path: args[1] as string, entries: [] } satisfies FileListResult
      }
      if (channel === INVOKE_CHANNELS.fsLocalList) {
        throw new IpcError('NOT_FOUND', `Cannot list "${args[0] as string}": ENOENT`)
      }
      return undefined
    })

    await sync.openDir('remote', '/remote/app/server-only')

    expect(remoteFs.currentPath).toBe('/remote/app/server-only')
    expect(localFs.currentPath).toBe('/local/app')
    expect(localFs.error).toBeNull()
    expect(localFs.failedPath).toBeNull()
    expect(sync.isEnabled).toBe(false)
    expect(notifyMock.warn).toHaveBeenCalledWith(
      'Folder not found on local — Sync Browsing paused',
      '/local/app/server-only'
    )
  })

  it('auto-pauses when stepping up would traverse above root on the opposite pane', async () => {
    const { localFs, remoteFs, sync } = setupConnectedSession('/Users/dev/app', '/')
    sync.toggle()

    vi.mocked(invoke).mockImplementation(async (channel, ...args) => {
      if (channel === INVOKE_CHANNELS.fsLocalList) {
        return { path: args[0] as string, entries: [] } satisfies FileListResult
      }
      return undefined
    })

    await sync.goUp('local')

    expect(localFs.currentPath).toBe('/Users/dev')
    expect(remoteFs.currentPath).toBe('/')
    expect(sync.isEnabled).toBe(false)
    expect(notifyMock.warn).toHaveBeenCalledWith(
      'Sync Browsing paused',
      'Cannot move above the root folder on remote.'
    )
  })

  it('auto-pauses when navigating to an unrelated drive or root tree', async () => {
    const { localFs, remoteFs, sync } = setupConnectedSession('C:\\Users\\Dev\\app', '/var/www/app')
    sync.toggle()

    vi.mocked(invoke).mockImplementation(async (channel, ...args) => {
      if (channel === INVOKE_CHANNELS.fsLocalList) {
        return { path: args[0] as string, entries: [] } satisfies FileListResult
      }
      return undefined
    })

    await sync.openDir('local', 'D:\\Archive')

    expect(localFs.currentPath).toBe('D:\\Archive')
    expect(remoteFs.currentPath).toBe('/var/www/app')
    expect(sync.isEnabled).toBe(false)
    expect(notifyMock.warn).toHaveBeenCalledWith(
      'Sync Browsing paused',
      'Navigated outside the synced folder tree on local.'
    )
  })

  it('does not falsely pause when rapid navigation supersedes an in-flight mirror', async () => {
    const { localFs, remoteFs, sync } = setupConnectedSession('/local/app', '/remote/app')
    sync.toggle()

    let resolveFirstRemote!: (value: FileListResult) => void
    let markFirstRemoteStarted!: () => void
    const firstRemoteStarted = new Promise<void>((resolve) => {
      markFirstRemoteStarted = resolve
    })
    let remoteCallCount = 0

    vi.mocked(invoke).mockImplementation(async (channel, ...args) => {
      if (channel === INVOKE_CHANNELS.fsLocalList) {
        return { path: args[0] as string, entries: [] } satisfies FileListResult
      }
      if (channel === INVOKE_CHANNELS.fsRemoteList) {
        remoteCallCount += 1
        if (remoteCallCount === 1) {
          markFirstRemoteStarted()
          return new Promise<FileListResult>((resolve) => {
            resolveFirstRemote = resolve
          })
        }
        return { path: args[1] as string, entries: [] } satisfies FileListResult
      }
      return undefined
    })

    const firstNav = sync.openDir('local', '/local/app/first')
    await firstRemoteStarted
    const secondNav = sync.openDir('local', '/local/app/first/nested')
    await secondNav

    resolveFirstRemote({ path: '/remote/app/first', entries: [] })
    await firstNav

    expect(localFs.currentPath).toBe('/local/app/first/nested')
    expect(remoteFs.currentPath).toBe('/remote/app/first/nested')
    expect(sync.isEnabled).toBe(true)
    expect(notifyMock.warn).not.toHaveBeenCalled()
  })

  it('mirrors logical folder name when a remote symlink resolves to a different realpath', async () => {
    const { localFs, remoteFs, sync } = setupConnectedSession('/local/app', '/var/www/app')
    sync.toggle()

    vi.mocked(invoke).mockImplementation(async (channel, ...args) => {
      if (channel === INVOKE_CHANNELS.fsRemoteList) {
        return { path: '/var/www/releases/42', entries: [] } satisfies FileListResult
      }
      if (channel === INVOKE_CHANNELS.fsLocalList) {
        return { path: args[0] as string, entries: [] } satisfies FileListResult
      }
      return undefined
    })

    await sync.openDir('remote', '/var/www/app/current')

    expect(remoteFs.currentPath).toBe('/var/www/releases/42')
    expect(localFs.currentPath).toBe('/local/app/current')
    expect(sync.isEnabled).toBe(true)
  })

  it('does nothing on the opposite pane when Sync Browsing is off', async () => {
    const { localFs, remoteFs, sync } = setupConnectedSession('/local/app', '/remote/app')

    vi.mocked(invoke).mockImplementation(async (channel, ...args) => {
      if (channel === INVOKE_CHANNELS.fsLocalList) {
        return { path: args[0] as string, entries: [] } satisfies FileListResult
      }
      return undefined
    })

    await sync.openDir('local', '/local/app/src')
    expect(localFs.currentPath).toBe('/local/app/src')
    expect(remoteFs.currentPath).toBe('/remote/app')
    expect(sync.isEnabled).toBe(false)
  })

  it('clears sync state across tabs on clearAll and per tab on disconnectTab and closeTab', async () => {
    const { sessions, remoteFs, sync, tabId: firstTabId } = setupConnectedSession('/local/app', '/remote/app')
    sync.toggle()
    expect(sync.isTabEnabled(firstTabId)).toBe(true)

    sessions.openNewTab()
    const secondTab = sessions.activeTab
    secondTab.sessionId = 'sess-2'
    secondTab.status = 'connected'
    remoteFs.ensureBucket('sess-2').currentPath = '/remote/two'
    sync.toggle()
    expect(sync.isTabEnabled(secondTab.tabId)).toBe(true)

    sync.clearAll()
    expect(sync.isTabEnabled(firstTabId)).toBe(false)
    expect(sync.isTabEnabled(secondTab.tabId)).toBe(false)

    sync.setEnabled(firstTabId, true)
    sync.setEnabled(secondTab.tabId, true)
    vi.mocked(invoke).mockResolvedValue(undefined)

    await sessions.disconnectTab(firstTabId)
    expect(sync.isTabEnabled(firstTabId)).toBe(false)
    expect(sync.isTabEnabled(secondTab.tabId)).toBe(true)

    await sessions.closeTab(secondTab.tabId)
    expect(sync.isTabEnabled(secondTab.tabId)).toBe(false)
  })
})
