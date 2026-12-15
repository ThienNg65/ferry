import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const openDockMock = vi.fn()
const collapseDockMock = vi.fn()
const ensureTerminalMock = vi.fn().mockResolvedValue('pty-1')
const openTerminalForSessionMock = vi.fn().mockResolvedValue({ terminalItemId: 'term-new', terminalId: 'pty-new' })
const tailOpenMock = vi.fn().mockResolvedValue(true)

vi.mock('./useDockState', () => ({
  useDockState: () => ({
    collapsed: { value: false },
    tab: { value: 'monitor' },
    openDock: openDockMock,
    collapseDock: collapseDockMock
  })
}))

vi.mock('../stores/terminalStreams.store', () => ({
  useTerminalStreamsStore: () => ({
    ensureTerminal: ensureTerminalMock,
    openTerminalForSession: openTerminalForSessionMock
  })
}))

vi.mock('../stores/tailStreams.store', () => ({
  useTailStreamsStore: () => ({
    tabs: [{ tailId: 'tail-1', sessionId: 's1', remotePath: '/var/log/app.log' }],
    open: tailOpenMock
  })
}))

describe('useWorkspaceRouter', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('routes utility, files, terminal, and log stream actions through workspace store and dock', async () => {
    const { useWorkspaceStore } = await import('../stores/workspace.store')
    const { useWorkspaceRouter } = await import('./useWorkspaceRouter')

    const ws = useWorkspaceStore()
    const host = ws.ensureHostForSite({ id: 'site-1', name: 'Prod', host: '10.0.0.1', username: 'root' })
    ws.bindHostSession(host.hostId, 's1', 'connected')

    const router = useWorkspaceRouter()
    router.openUtility('transfers')
    expect(openDockMock).toHaveBeenCalledWith('transfers')
    expect(router.isUtilityOpen('monitor')).toBe(true)

    await router.openTerminal('s1', { newTerminal: true, cwd: '/srv' })
    expect(openDockMock).toHaveBeenCalledWith('terminal')
    expect(openTerminalForSessionMock).toHaveBeenCalledWith('s1', { cwd: '/srv' })
    expect(ws.activeItem?.kind).toBe('terminal')

    await router.openLogStream('s1', '/var/log/app.log')
    expect(openDockMock).toHaveBeenCalledWith('tail')
    expect(tailOpenMock).toHaveBeenCalledWith('s1', '/var/log/app.log')
    expect(ws.activeItem?.kind).toBe('tail')

    router.openFiles('s1')
    expect(collapseDockMock).toHaveBeenCalled()
    expect(ws.activeItem?.kind).toBe('files')
  })
})
