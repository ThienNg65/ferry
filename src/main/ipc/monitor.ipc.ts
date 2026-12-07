import { handle } from './envelope'
import { failValidation, requireNonEmptyString, requireObject } from './validation'
import { INVOKE_CHANNELS, type MonitorStartRequest } from '../../shared/contract'
import { FREE_MONITOR_INTERVAL_MS } from '../../shared/license'
import { MonitorManager } from '../monitor/MonitorManager'
import { LicenseService } from '../license/LicenseService'

/** Registers the remote resource monitor's start/stop handlers. */
export function registerMonitorHandlers(): void {
  handle<void>(INVOKE_CHANNELS.monitorStart, (req) => {
    const channel = INVOKE_CHANNELS.monitorStart
    const request = requireObject(req, channel) as unknown as MonitorStartRequest
    const sessionId = requireNonEmptyString(request.sessionId, 'sessionId', channel)
    let intervalMs: number | undefined
    if (request.intervalMs !== undefined) {
      if (
        typeof request.intervalMs !== 'number' ||
        !Number.isFinite(request.intervalMs) ||
        request.intervalMs < 500 ||
        request.intervalMs > 300_000
      ) {
        failValidation(channel, `${channel} requires "intervalMs" to be a finite number between 500 and 300000`)
      }
      intervalMs = request.intervalMs
    }
    const isPro = LicenseService.getInstance().isPro()
    // Free tier gets CPU/memory/storage summary every 30s without process details; Pro unlocks full polling and processes.
    MonitorManager.getInstance().start(sessionId, isPro ? intervalMs : FREE_MONITOR_INTERVAL_MS, {
      includeProcesses: isPro
    })
  })
  handle<void>(INVOKE_CHANNELS.monitorStop, (sessionId) => {
    MonitorManager.getInstance().stop(requireNonEmptyString(sessionId, 'sessionId', INVOKE_CHANNELS.monitorStop))
  })
}
