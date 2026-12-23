import { clearDiskUsageCache } from '../fs/RemoteFsService'
import { EditSessionManager } from '../edit/EditSessionManager'
import { MonitorManager } from '../monitor/MonitorManager'
import { OperationRegistry } from '../operations/OperationRegistry'
import { TailManager } from '../tail/TailManager'
import { TerminalManager } from '../terminal/TerminalManager'
import { TransferQueue } from '../transfer/TransferQueue'
import { PortForwardingManager } from './PortForwardingManager'
import { SessionManager } from './SessionManager'

let registered = false

export function registerSessionTeardown(): void {
  if (registered) return
  registered = true
  const sessions = SessionManager.getInstance()
  sessions.onSessionClosed('pre', (id, opts) =>
    opts?.skipRemoteKill
      ? TransferQueue.getInstance().interruptAllForSession(id)
      : TransferQueue.getInstance().cancelAllForSession(id, opts)
  )
  sessions.onSessionClosed('pre', (id, opts) => TailManager.getInstance().stopAllForSession(id, opts))
  sessions.onSessionClosed('post', (id) => TerminalManager.getInstance().closeAllForSession(id))
  sessions.onSessionClosed('post', (id) => OperationRegistry.getInstance().cancelAllForSession(id))
  sessions.onSessionClosed('post', (id) => MonitorManager.getInstance().stopAllForSession(id))
  sessions.onSessionClosed('post', (id) => EditSessionManager.getInstance().closeAllForSession(id))
  sessions.onSessionClosed('post', (id) => clearDiskUsageCache(id))
  sessions.onSessionClosed('post', (id) => {
    void PortForwardingManager.getInstance().stopAllForSession(id, { requestUnforwardIn: false })
  })
}
