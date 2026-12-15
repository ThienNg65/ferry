import { useDockState } from './useDockState'
import { useWorkspaceStore } from '../stores/workspace.store'
import { useTerminalStreamsStore } from '../stores/terminalStreams.store'
import { useTailStreamsStore } from '../stores/tailStreams.store'

export type WorkspaceUtilityKind = 'transfers' | 'activity' | 'edits' | 'monitor' | 'tunnels'

export function useWorkspaceRouter() {
  const dock = useDockState()

  function openFiles(sessionId?: string): void {
    if (sessionId) {
      const ws = useWorkspaceStore()
      const host = ws.findHostBySessionId(sessionId)
      if (host) {
        const item = ws.openFilesItem(host.hostId)
        ws.activateItem(item.itemId)
      }
    }
    dock.collapseDock()
  }

  async function openTerminal(
    sessionId?: string,
    opts?: { cwd?: string; newTerminal?: boolean }
  ): Promise<string | null> {
    dock.openDock('terminal')
    if (!sessionId) return null
    const ws = useWorkspaceStore()
    const host = ws.findHostBySessionId(sessionId)
    const terminalStreams = useTerminalStreamsStore()
    if (opts?.newTerminal) {
      const opened = await terminalStreams.openTerminalForSession(sessionId, { cwd: opts.cwd })
      if (host) {
        const item = ws.addTerminalItem(host.hostId, { terminalItemId: opened.terminalItemId, dormant: false })
        ws.activateItem(item.itemId)
      }
      return opened.terminalId
    }
    const terminalId = await terminalStreams.ensureTerminal(sessionId)
    if (host) {
      const existing = host.items.find((i) => i.kind === 'terminal')
      const item = existing ?? ws.addTerminalItem(host.hostId, { terminalItemId: sessionId, dormant: false })
      ws.activateItem(item.itemId)
    }
    return terminalId
  }

  async function openLogStream(sessionId: string, remotePath: string): Promise<boolean> {
    dock.openDock('tail')
    const tailStreams = useTailStreamsStore()
    const opened = await tailStreams.open(sessionId, remotePath)
    if (opened) {
      const ws = useWorkspaceStore()
      const host = ws.findHostBySessionId(sessionId)
      if (host) {
        const tab = tailStreams.tabs.find((t) => t.sessionId === sessionId && t.remotePath === remotePath)
        const item = ws.openLogStreamItem(host.hostId, remotePath, { tailId: tab?.tailId, dormant: false })
        ws.activateItem(item.itemId)
      }
    }
    return opened
  }

  function openUtility(utility: WorkspaceUtilityKind): void {
    dock.openDock(utility)
  }

  function openLogsView(): void {
    dock.openDock('tail')
  }

  function isUtilityOpen(utility: WorkspaceUtilityKind): boolean {
    return !dock.collapsed.value && dock.tab.value === utility
  }

  return {
    openFiles,
    openTerminal,
    openLogStream,
    openLogsView,
    openUtility,
    isUtilityOpen
  }
}
