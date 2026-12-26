import { SshError } from '../ssh/errors'
import { logSecurityEvent } from '../host/securityLog'
import {
  SITE_HIGHLIGHT_PROFILES,
  type AuthMethod,
  type JumpHostConfig,
  type ProxyConfig,
  type SiteEnvironment,
  type SiteHighlightProfile,
  type SiteInput,
  type TunnelRule
} from '../../shared/contract'
import { validateTunnelRules } from '../ssh/PortForwardingManager'

const AUTH_METHODS: readonly AuthMethod[] = ['password', 'privateKey', 'agent']
const HOP_AUTH_METHODS = ['password', 'privateKey'] as const
const PROXY_MODES = ['inherit', 'none', 'custom'] as const
const PROXY_TYPES = ['socks5', 'http'] as const
const SITE_ENVIRONMENTS: readonly SiteEnvironment[] = ['prod', 'staging', 'dev']

export function failValidation(channel: string, message: string): never {
  logSecurityEvent('ipc.validation_rejected', { channel, message })
  throw new SshError('VALIDATION', message)
}

export function optionalBoolean(value: unknown, field: string, channel: string): boolean | undefined {
  if (value === undefined) return undefined
  return requireBoolean(value, field, channel)
}

export function requireStringArray(value: unknown, field: string, channel: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    failValidation(channel, `${channel} requires "${field}" to be a string array`)
  }
  return value
}

export function requireObject(value: unknown, channel: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    failValidation(channel, `${channel} requires an object payload`)
  }
  return value as Record<string, unknown>
}

export function requireNonEmptyString(value: unknown, field: string, channel: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    failValidation(channel, `${channel} requires a non-empty "${field}"`)
  }
  return value
}

export function requireString(value: unknown, field: string, channel: string): string {
  if (typeof value !== 'string') {
    failValidation(channel, `${channel} requires "${field}" to be a string`)
  }
  return value
}

export function requireBoolean(value: unknown, field: string, channel: string): boolean {
  if (typeof value !== 'boolean') {
    failValidation(channel, `${channel} requires "${field}" to be a boolean`)
  }
  return value
}

export function requireArray(value: unknown, field: string, channel: string): unknown[] {
  if (!Array.isArray(value)) {
    failValidation(channel, `${channel} requires "${field}" to be an array`)
  }
  return value
}

function validateOptionalWebUrl(value: unknown, field: string, channel: string): string | undefined {
  const raw = optionalString(value, field, channel)
  if (raw === undefined) return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    failValidation(channel, `${channel} requires "${field}" to be a valid http:// or https:// URL`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    failValidation(channel, `${channel} requires "${field}" to use http:// or https://`)
  }
  return trimmed
}

export function optionalString(value: unknown, field: string, channel: string): string | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined
  }
  if (typeof value !== 'string') {
    failValidation(channel, `${channel} requires "${field}" to be a string`)
  }
  return value
}

/** Like {@link optionalString}, but preserves `""` so callers can distinguish "clear secret" from "unchanged". */
export function optionalSecretString(value: unknown, field: string, channel: string): string | undefined {
  if (value === undefined || value === null) {
    return undefined
  }
  if (typeof value !== 'string') {
    failValidation(channel, `${channel} requires "${field}" to be a string`)
  }
  return value
}

export function requirePort(value: unknown, field: string, channel: string): number {
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 65535) {
    failValidation(channel, `${channel} requires "${field}" to be an integer between 1 and 65535`)
  }
  return value as number
}

export function requireEnum<T extends string>(value: unknown, allowed: readonly T[], field: string, channel: string): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    failValidation(channel, `${channel} requires "${field}" to be one of: ${allowed.join(', ')}`)
  }
  return value as T
}

export function validateProxyConfig(value: unknown, channel: string): ProxyConfig {
  const obj = requireObject(value, channel)
  return {
    type: requireEnum(obj.type, PROXY_TYPES, 'proxy.type', channel),
    host: requireNonEmptyString(obj.host, 'proxy.host', channel),
    port: requirePort(obj.port, 'proxy.port', channel),
    username: optionalString(obj.username, 'proxy.username', channel),
    password: optionalSecretString(obj.password, 'proxy.password', channel)
  }
}

export function validateJumpHosts(value: unknown, channel: string): JumpHostConfig[] | undefined {
  if (value === undefined) {
    return undefined
  }
  if (!Array.isArray(value)) {
    failValidation(channel, `${channel} requires "jumpHosts" to be an array`)
  }
  return value.map((hop) => {
    const h = requireObject(hop, channel)
    return {
      host: requireNonEmptyString(h.host, 'jumpHosts.host', channel),
      port: requirePort(h.port, 'jumpHosts.port', channel),
      username: requireNonEmptyString(h.username, 'jumpHosts.username', channel),
      authMethod: requireEnum(h.authMethod, HOP_AUTH_METHODS, 'jumpHosts.authMethod', channel),
      privateKeyPath: optionalString(h.privateKeyPath, 'jumpHosts.privateKeyPath', channel),
      password: optionalSecretString(h.password, 'jumpHosts.password', channel),
      passphrase: optionalSecretString(h.passphrase, 'jumpHosts.passphrase', channel),
      ...(typeof h.sourceIndex === 'number' && Number.isInteger(h.sourceIndex) && h.sourceIndex >= -1
        ? { sourceIndex: h.sourceIndex }
        : {})
    }
  })
}

export function validateTunnels(value: unknown, channel: string): TunnelRule[] | undefined {
  if (value === undefined) {
    return undefined
  }
  if (!Array.isArray(value)) {
    failValidation(channel, `${channel} requires "tunnels" to be an array`)
  }
  const rawRules: TunnelRule[] = value.map((item) => {
    const r = requireObject(item, channel)
    return {
      id: requireNonEmptyString(r.id, 'tunnels.id', channel),
      name: optionalString(r.name, 'tunnels.name', channel),
      type: requireEnum(r.type, ['local', 'remote'] as const, 'tunnels.type', channel),
      bindHost: optionalString(r.bindHost, 'tunnels.bindHost', channel),
      bindPort: requirePort(r.bindPort, 'tunnels.bindPort', channel),
      targetHost: requireNonEmptyString(r.targetHost, 'tunnels.targetHost', channel),
      targetPort: requirePort(r.targetPort, 'tunnels.targetPort', channel),
      autoStart: optionalBoolean(r.autoStart, 'tunnels.autoStart', channel)
    }
  })
  const validated = validateTunnelRules(rawRules)
  if (!validated.ok) {
    failValidation(channel, `${channel}: ${validated.error.message}`)
  }
  return validated.data
}

export function validateSiteInput(value: unknown, channel: string): SiteInput {
  const obj = requireObject(value, channel)
  const host = requireNonEmptyString(obj.host, 'host', channel)
  const name = optionalString(obj.name, 'name', channel) ?? host
  const port = requirePort(obj.port, 'port', channel)
  const username = requireNonEmptyString(obj.username, 'username', channel)
  const authMethod = requireEnum(obj.authMethod, AUTH_METHODS, 'authMethod', channel)
  const proxyMode =
    obj.proxyMode === undefined ? undefined : requireEnum(obj.proxyMode, PROXY_MODES, 'proxyMode', channel)
  const jumpHosts = validateJumpHosts(obj.jumpHosts, channel)
  const tunnels = validateTunnels(obj.tunnels, channel)
  const forwardAgent = optionalBoolean(obj.forwardAgent, 'forwardAgent', channel)
  const environment =
    obj.environment === undefined || obj.environment === null || obj.environment === ''
      ? undefined
      : requireEnum(obj.environment, SITE_ENVIRONMENTS, 'environment', channel)
  const terminalHighlightProfile =
    obj.terminalHighlightProfile === undefined || obj.terminalHighlightProfile === null || obj.terminalHighlightProfile === ''
      ? undefined
      : (requireEnum(obj.terminalHighlightProfile, SITE_HIGHLIGHT_PROFILES, 'terminalHighlightProfile', channel) as SiteHighlightProfile)

  const out: SiteInput = {
    name,
    host,
    port,
    username,
    authMethod,
    privateKeyPath: optionalString(obj.privateKeyPath, 'privateKeyPath', channel),
    agentPath: optionalString(obj.agentPath, 'agentPath', channel),
    ...(forwardAgent !== undefined ? { forwardAgent } : {}),
    remoteInitialPath: optionalString(obj.remoteInitialPath, 'remoteInitialPath', channel),
    localInitialPath: optionalString(obj.localInitialPath, 'localInitialPath', channel),
    webBaseUrl: validateOptionalWebUrl(obj.webBaseUrl, 'webBaseUrl', channel),
    webRootPath: optionalString(obj.webRootPath, 'webRootPath', channel),
    password: optionalSecretString(obj.password, 'password', channel),
    passphrase: optionalSecretString(obj.passphrase, 'passphrase', channel),
    group: optionalString(obj.group, 'group', channel),
    ...(environment !== undefined ? { environment } : {}),
    ...(terminalHighlightProfile !== undefined ? { terminalHighlightProfile } : {}),
    ...(proxyMode !== undefined ? { proxyMode } : {}),
    ...(jumpHosts !== undefined ? { jumpHosts } : {}),
    ...(tunnels !== undefined ? { tunnels } : {})
  }
  if (proxyMode === 'custom' && obj.proxy !== undefined) {
    out.proxy = validateProxyConfig(obj.proxy, channel)
  }
  return out
}
