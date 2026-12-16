import { host } from '../host/host'
import { handle } from './envelope'
import { optionalBoolean, optionalString, requireEnum, requireNonEmptyString, requireObject, requirePort } from './validation'
import {
  EVENT_CHANNELS,
  INVOKE_CHANNELS,
  type ActiveTunnelInfo,
  type IpcErrorCode,
  type TunnelError,
  type TunnelRule,
  type TunnelStartRequest,
  type TunnelStopRequest
} from '../../shared/contract'
import { SshError } from '../ssh/errors'
import { PortForwardingManager, type PortForwardingSshClient } from '../ssh/PortForwardingManager'
import { SessionManager } from '../ssh/SessionManager'
import { requirePro } from '../license/LicenseService'

const TUNNEL_TYPES = ['local', 'remote'] as const
let statusBridgeAttached = false

function mapTunnelErrorCode(code: TunnelError['code']): IpcErrorCode {
  switch (code) {
    case 'VALIDATION_ERROR':
      return 'VALIDATION'
    case 'PORT_IN_USE':
      return 'PORT_IN_USE'
    case 'PERMISSION_DENIED':
      return 'PERMISSION_DENIED'
    case 'SESSION_NOT_CONNECTED':
    case 'TUNNEL_NOT_FOUND':
      return 'NOT_FOUND'
    case 'TUNNEL_ALREADY_ACTIVE':
      return 'ALREADY_EXISTS'
    case 'SSH_FORWARD_FAILED':
    case 'TARGET_UNREACHABLE':
      return 'SSH_FORWARD_FAILED'
    default:
      return 'UNKNOWN'
  }
}

function parseTunnelRule(value: unknown, channel: string): TunnelRule {
  const obj = requireObject(value, channel)
  return {
    id: requireNonEmptyString(obj.id, 'rule.id', channel),
    name: optionalString(obj.name, 'rule.name', channel),
    type: requireEnum(obj.type, TUNNEL_TYPES, 'rule.type', channel),
    bindHost: optionalString(obj.bindHost, 'rule.bindHost', channel),
    bindPort: requirePort(obj.bindPort, 'rule.bindPort', channel),
    targetHost: requireNonEmptyString(obj.targetHost, 'rule.targetHost', channel),
    targetPort: requirePort(obj.targetPort, 'rule.targetPort', channel),
    autoStart: optionalBoolean(obj.autoStart, 'rule.autoStart', channel)
  }
}

export function registerTunnelsHandlers(): void {
  const manager = PortForwardingManager.getInstance()
  if (!statusBridgeAttached) {
    statusBridgeAttached = true
    manager.onChange((event) => {
      host().broadcast(EVENT_CHANNELS.tunnelsStatus, event)
    })
  }

  handle<ActiveTunnelInfo[]>(INVOKE_CHANNELS.tunnelsList, (sessionId) => {
    const filterSessionId = optionalString(sessionId, 'sessionId', INVOKE_CHANNELS.tunnelsList)
    return manager.getActiveTunnels(filterSessionId)
  })

  handle<ActiveTunnelInfo>(INVOKE_CHANNELS.tunnelsStart, async (req) => {
    const channel = INVOKE_CHANNELS.tunnelsStart
    const request = requireObject(req, channel) as unknown as TunnelStartRequest
    const sessionId = requireNonEmptyString(request.sessionId, 'sessionId', channel)
    const rule = parseTunnelRule(request.rule, channel)
    requirePro('port_forwarding')
    const sshClient = SessionManager.getInstance().client(sessionId) as unknown as PortForwardingSshClient | null
    const result = await manager.startTunnel(sessionId, sshClient, rule)
    if (!result.ok) {
      throw new SshError(mapTunnelErrorCode(result.error.code), result.error.message)
    }
    return result.data
  })

  handle<void>(INVOKE_CHANNELS.tunnelsStop, async (req) => {
    const channel = INVOKE_CHANNELS.tunnelsStop
    const request = requireObject(req, channel) as unknown as TunnelStopRequest
    const sessionId = requireNonEmptyString(request.sessionId, 'sessionId', channel)
    const ruleId = requireNonEmptyString(request.ruleId, 'ruleId', channel)
    const result = await manager.stopTunnel(sessionId, ruleId)
    if (!result.ok) {
      throw new SshError(mapTunnelErrorCode(result.error.code), result.error.message)
    }
  })
}
