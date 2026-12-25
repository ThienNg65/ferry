import { handle } from './envelope'
import { failValidation, requireEnum, requireNonEmptyString, requireObject } from './validation'
import { INVOKE_CHANNELS, type MonitorKillProcessRequest, type MonitorStartRequest } from '../../shared/contract'
import { FREE_MONITOR_INTERVAL_MS, FREE_MONITOR_MAX_PROCESSES } from '../../shared/license'
import { MonitorManager } from '../monitor/MonitorManager'
import { MAX_PROCESSES } from '../monitor/procParse'
import { LicenseService, requirePro } from '../license/LicenseService'

const MAX_PID = 4_194_304

export function registerMonitorHandlers(): void {
  LicenseService.getInstance().onDowngrade(() =>
    MonitorManager.getInstance().downgradeAll(FREE_MONITOR_INTERVAL_MS, FREE_MONITOR_MAX_PROCESSES)
  )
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
    MonitorManager.getInstance().start(sessionId, isPro ? intervalMs : FREE_MONITOR_INTERVAL_MS, {
      includeProcesses: true,
      maxProcesses: isPro ? MAX_PROCESSES : FREE_MONITOR_MAX_PROCESSES
    })
  })
  handle<void>(INVOKE_CHANNELS.monitorStop, (sessionId) => {
    MonitorManager.getInstance().stop(requireNonEmptyString(sessionId, 'sessionId', INVOKE_CHANNELS.monitorStop))
  })
  handle<void>(INVOKE_CHANNELS.monitorRefresh, async (sessionIdArg) => {
    const sessionId = requireNonEmptyString(sessionIdArg, 'sessionId', INVOKE_CHANNELS.monitorRefresh)
    const isPro = LicenseService.getInstance().isPro()
    await MonitorManager.getInstance().refreshOnce(sessionId, {
      maxProcesses: isPro ? MAX_PROCESSES : FREE_MONITOR_MAX_PROCESSES
    })
  })
  handle<void>(INVOKE_CHANNELS.monitorKillProcess, async (req) => {
    const channel = INVOKE_CHANNELS.monitorKillProcess
    const request = requireObject(req, channel) as unknown as MonitorKillProcessRequest
    const sessionId = requireNonEmptyString(request.sessionId, 'sessionId', channel)
    if (typeof request.pid !== 'number' || !Number.isSafeInteger(request.pid) || request.pid < 1 || request.pid > MAX_PID) {
      failValidation(channel, `${channel} requires "pid" to be a positive integer`)
    }
    const signal = requireEnum(request.signal, ['TERM', 'KILL'] as const, 'signal', channel)
    requirePro('resource_monitor')
    await MonitorManager.getInstance().killProcess(sessionId, request.pid, signal)
  })
}
