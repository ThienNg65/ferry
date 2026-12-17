import { randomBytes } from 'crypto'
import { createServer as createHttpServer, type Server as HttpServer } from 'http'
import type { Readable } from 'stream'
import { logAppEvent } from '../main/host/appLog'
import { setHost } from '../main/host/host'
import { registerSidecarHandlers } from '../main/ipc/registerSidecar'
import { initHistoryRecorder } from '../main/history/HistoryRecorder'
import { HistoryStore } from '../main/history/HistoryStore'
import { EditSessionManager } from '../main/edit/EditSessionManager'
import { TailManager } from '../main/tail/TailManager'
import { PortForwardingManager } from '../main/ssh/PortForwardingManager'
import { AppSettingsStore } from '../main/app/AppSettingsStore'
import { BookmarkStore } from '../main/bookmarks/BookmarkStore'
import { TransferQueue } from '../main/transfer/TransferQueue'
import { KnownHostsStore } from '../main/ssh/KnownHostsStore'
import { SessionManager } from '../main/ssh/SessionManager'
import { SiteStore } from '../main/sites/SiteStore'
import { LicenseService } from '../main/license/LicenseService'
import { initAutoUpdater } from '../main/update/AutoUpdater'
import { registerUpdaterExitHandler } from '../main/update/SidecarUpdater'
import { cleanupAllStagedDrops } from '../main/fs/LocalFsService'
import { host } from '../main/host/host'
import { createNodeHost } from './nodeHost'
import { encodeLine, serve, type WriteLine } from './protocol'
import { createStageDropHttpHandler } from './wsExtension'

export const SHUTDOWN_DEADLINE_MS = 5_000
const STAGE_DROP_CLOSE_TIMEOUT_MS = 1_000

export function initSidecarServices(): void {
  registerUpdaterExitHandler(requestSidecarShutdown)
  initHistoryRecorder()
  let settings: ReturnType<ReturnType<typeof AppSettingsStore.getInstance>['get']> | null = null
  try {
    settings = AppSettingsStore.getInstance().get()
  } catch (e) {
    console.error('sidecar: app-settings.json unreadable at startup:', e)
  }
  TransferQueue.getInstance().setBandwidthLimitKBps(settings?.bandwidthLimitKBps ?? null)
  const retention = settings?.historyRetentionDays === undefined ? 90 : settings.historyRetentionDays
  try {
    HistoryStore.getInstance().pruneExpired(retention)
  } catch (e) {
    console.error('sidecar: history.json unreadable at startup:', e)
  }
  try {
    KnownHostsStore.getInstance().list()
  } catch (e) {
    console.error('sidecar: known_hosts.json unreadable at startup:', e)
  }
  try {
    SiteStore.getInstance().list()
  } catch (e) {
    console.error('sidecar: sites.json unreadable at startup:', e)
  }
  try {
    BookmarkStore.getInstance().list()
  } catch (e) {
    console.error('sidecar: bookmarks.json unreadable at startup:', e)
  }
  void cleanupAllStagedDrops().catch(() => undefined)
  void EditSessionManager.getInstance().reapOrphanTempDirs().catch(() => undefined)
  LicenseService.getInstance().start()
  if (host().isPackaged && settings && settings.termsAcceptance !== null) {
    setTimeout(() => void initAutoUpdater(), 5000).unref?.()
  }
}

async function runTeardownStep(step: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn()
  } catch (err) {
    logAppEvent('warn', 'sidecar.shutdown_step_failed', {
      step,
      message: err instanceof Error ? err.message : String(err)
    })
  }
}

export async function shutdownSidecarServices(deadlineMs = SHUTDOWN_DEADLINE_MS): Promise<void> {
  const work = (async () => {
    await runTeardownStep('transfer.stopAll', () => TransferQueue.getInstance().stopAll())
    await runTeardownStep('tail.stopAll', () => TailManager.getInstance().stopAll())
    await runTeardownStep('portForwarding.stopAll', () => PortForwardingManager.getInstance().stopAll())
    await runTeardownStep('session.closeAll', () => SessionManager.getInstance().closeAll())
    await runTeardownStep('history.flush', () => HistoryStore.getInstance().flush())
    await runTeardownStep('edit.disposeAll', () => EditSessionManager.getInstance().disposeAll())
    await runTeardownStep('stagedDrops.cleanup', () => cleanupAllStagedDrops())
  })()

  let timer: ReturnType<typeof setTimeout> | null = null
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      logAppEvent('warn', 'sidecar.shutdown_deadline_exceeded', { deadlineMs })
      resolve()
    }, deadlineMs)
    timer.unref?.()
  })

  try {
    await Promise.race([work, deadline])
  } finally {
    if (timer !== null) {
      clearTimeout(timer)
    }
  }
}

type ShutdownHandler = (code?: number) => Promise<void> | void
let shutdownHandler: ShutdownHandler | null = null

/** Registers the active runtime's shutdown handler so subsystems (e.g. auto-updater) can exit cleanly. */
export function registerShutdownHandler(handler: ShutdownHandler | null): void {
  shutdownHandler = handler
}

/** Triggers clean sidecar service disposal and process exit via the registered runtime handler. */
export async function requestSidecarShutdown(code = 0): Promise<void> {
  if (shutdownHandler) {
    await shutdownHandler(code)
    return
  }
  await shutdownSidecarServices().catch(() => undefined)
  process.exit(code)
}

export interface StartSidecarOptions {
  enableStageDropServer?: boolean
}

export function startSidecar(
  input: Readable,
  write: WriteLine,
  exit: (code: number) => void,
  options?: StartSidecarOptions
): void {
  let ready = false
  let closing = false
  let stageDropServer: HttpServer | null = null

  const closeStageDropServer = async (): Promise<void> => {
    const srv = stageDropServer
    stageDropServer = null
    if (!srv) {
      return
    }
    await new Promise<void>((resolve) => {
      let settled = false
      const finish = (): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve()
      }
      const timer = setTimeout(finish, STAGE_DROP_CLOSE_TIMEOUT_MS)
      timer.unref?.()
      try {
        srv.close(finish)
        srv.closeAllConnections?.()
      } catch {
        finish()
      }
    })
  }

  const startStdioStageDropServer = (): void => {
    const token = randomBytes(32).toString('hex')
    const handler = createStageDropHttpHandler(Buffer.from(token, 'utf8'), '')
    const srv = createHttpServer((req, res) => {
      void handler(req, res)
    })
    srv.requestTimeout = 0
    srv.headersTimeout = 15_000
    stageDropServer = srv
    srv.on('error', (err) => {
      logAppEvent('warn', 'sidecar.stage_drop_server_error', {
        message: err instanceof Error ? err.message : String(err)
      })
    })
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      if (addr && typeof addr === 'object' && !closing) {
        write(encodeLine({ event: 'sidecar:directEndpoint', payload: { port: addr.port, token } }))
      }
    })
    srv.unref?.()
  }

  const runShutdown = async (code = 0): Promise<void> => {
    if (closing) {
      return
    }
    closing = true
    await closeStageDropServer()
    if (ready) {
      try {
        await shutdownSidecarServices()
      } catch (e) {
        console.error('sidecar: error during shutdown:', e)
      }
    }
    exit(code)
  }
  registerShutdownHandler(runShutdown)
  registerSidecarHandlers()
  serve(input, write, {
    init({ key, dataDir }) {
      setHost(createNodeHost(Buffer.from(key, 'base64'), dataDir, write))
      ready = true
      initSidecarServices()
      if (options?.enableStageDropServer) {
        startStdioStageDropServer()
      }
    },
    shutdown: () => runShutdown(0)
  })
}
