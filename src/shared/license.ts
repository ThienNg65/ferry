export const FREE_MAX_SAVED_SITES = 4
export const FREE_MAX_ACTIVE_TABS = 2
export const FREE_MAX_ACTIVE_TAILS = 2
export const FREE_MAX_AI_CHATS_PER_DAY = 5
export const PRO_MAX_AI_CHATS_PER_DAY = 75
export const FREE_MAX_ACCENT_PRESETS = 3
export const FREE_MAX_SCROLLBACK = 5000
export const FREE_MONITOR_INTERVAL_MS = 30_000
export const FREE_MONITOR_MAX_PROCESSES = 5
export const LICENSE_TOKEN_PREFIX = 'ferry1'

export type ProFeatureId =
  | 'sites_limit'
  | 'tabs_limit'
  | 'folder_sync'
  | 'resource_monitor'
  | 'log_tail'
  | 'jump_host'
  | 'proxy_profile'
  | 'file_filters'
  | 'port_forwarding'
  | 'companion_ai'
  | 'custom_accent'
  | 'custom_layout'
  | 'terminal_customization'
  | 'terminal_highlighting'
  | 'editor_power_customization'

export type LicenseTier = 'free' | 'trial' | 'personal' | 'commercial'

export interface LicenseTokenPayload {
  v: 1
  type: 'trial' | 'pro'
  tier: 'trial' | 'personal' | 'commercial'
  machineHash: string
  issuedAt: string
  expiresAt?: string
  updatesUntil?: string
  licenseId?: string
  activationId?: string
}

export interface LicenseStatus {
  tier: LicenseTier
  isPro: boolean
  source: 'none' | 'trial' | 'license'
  trialActive: boolean
  trialDaysLeft: number | null
  trialExpiresAt: string | null
  trialUsed: boolean
  updatesUntil: string | null
  maskedKey: string | null
  machineHash: string
  storeBuild: boolean
  aiChatsUsedToday?: number
  aiChatsDailyLimit?: number
  aiChatsDay?: string
}

export type LicenseDeactivateResult = LicenseStatus & { deactivateConfirmed: boolean }

export const PRO_FEATURE_META: Record<ProFeatureId, { title: string; description: string }> = {
  sites_limit: {
    title: 'Unlimited saved sites',
    description: `Free includes ${FREE_MAX_SAVED_SITES} saved sites. Pro removes the limit.`
  },
  tabs_limit: {
    title: 'Unlimited session tabs',
    description: `Free includes ${FREE_MAX_ACTIVE_TABS} simultaneous connections. Pro removes the limit.`
  },
  folder_sync: {
    title: 'One-way folder sync',
    description: 'Preview, compare and run one-way folder synchronization.'
  },
  resource_monitor: {
    title: 'Remote resource monitor',
    description: 'Free refreshes CPU, memory, storage and top 5 processes every 30s. Pro unlocks live 1s-10s refresh, full searchable process list, SIGTERM/SIGKILL controls and spike diagnostics.'
  },
  log_tail: {
    title: 'Unlimited live log tailing',
    description: `Free includes ${FREE_MAX_ACTIVE_TAILS} concurrent live logs. Pro removes the limit.`
  },
  jump_host: {
    title: 'Jump hosts (bastion)',
    description: 'Connect through one or more SSH jump hosts.'
  },
  proxy_profile: {
    title: 'Proxy profiles',
    description: 'Use custom SOCKS/HTTP proxy profiles and a default proxy.'
  },
  file_filters: {
    title: 'File visibility filters',
    description: 'Hide files by pattern in the file browser.'
  },
  port_forwarding: {
    title: 'SSH port forwarding',
    description: 'Start local and remote SSH tunnels.'
  },
  companion_ai: {
    title: '75 Built-in Companion AI chats/day',
    description: `Free includes ${FREE_MAX_AI_CHATS_PER_DAY} built-in AI chats per day. Pro unlocks ${PRO_MAX_AI_CHATS_PER_DAY} built-in AI chats per day.`
  },
  custom_accent: {
    title: 'Custom accent colors',
    description: 'Free includes the first 3 accent presets. Pro unlocks all presets and the custom color picker.'
  },
  custom_layout: {
    title: 'Custom workspace layout',
    description: 'Free includes Modern Workbench and Classic layouts. Pro unlocks per-element custom layout controls.'
  },
  terminal_customization: {
    title: 'Pro terminal and editor themes',
    description: 'Unlock Dracula, One Dark, Nord, Gruvbox, Solarized, custom fonts, and 10k/50k scrollback.'
  },
  terminal_highlighting: {
    title: 'Pro terminal syntax highlighting',
    description: 'Unlock Network / Cisco highlighting, custom regex rules, per-site profiles, and JSON import/export.'
  },
  editor_power_customization: {
    title: 'Power editor customization',
    description: 'Unlock custom.css, macros.js, snippets.json, and raw config.json editing.'
  }
}

export interface ParsedSignedToken {
  payload: LicenseTokenPayload
  payloadB64: string
  sigB64: string
}

const B64URL = /^[A-Za-z0-9_-]+$/
const HEX64 = /^[0-9a-f]{64}$/

function decodeB64urlToString(b64: string): string {
  const padded = b64.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(b64.length / 4) * 4, '=')
  const bin = atob(padded)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new TextDecoder().decode(bytes)
}

function isIso(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}

export function validatePayload(raw: unknown): LicenseTokenPayload | null {
  if (!raw || typeof raw !== 'object') return null
  const p = raw as Record<string, unknown>
  if (p.v !== 1) return null
  if (p.type !== 'trial' && p.type !== 'pro') return null
  if (p.tier !== 'trial' && p.tier !== 'personal' && p.tier !== 'commercial') return null
  if (p.type === 'trial' && p.tier !== 'trial') return null
  if (p.type === 'pro' && p.tier === 'trial') return null
  if (typeof p.machineHash !== 'string' || !HEX64.test(p.machineHash)) return null
  if (!isIso(p.issuedAt)) return null
  if (p.type === 'trial' && !isIso(p.expiresAt)) return null
  if (p.expiresAt !== undefined && !isIso(p.expiresAt)) return null
  if (p.updatesUntil !== undefined && (typeof p.updatesUntil !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(p.updatesUntil))) {
    return null
  }
  for (const k of ['licenseId', 'activationId'] as const) {
    if (p[k] !== undefined && typeof p[k] !== 'string') return null
  }
  return p as unknown as LicenseTokenPayload
}

export function parseSignedToken(token: string): ParsedSignedToken | null {
  if (typeof token !== 'string') return null
  const parts = token.trim().split('.')
  if (parts.length !== 3 || parts[0] !== LICENSE_TOKEN_PREFIX) return null
  const [, payloadB64, sigB64] = parts
  if (!B64URL.test(payloadB64) || !B64URL.test(sigB64)) return null
  try {
    const payload = validatePayload(JSON.parse(decodeB64urlToString(payloadB64)))
    return payload ? { payload, payloadB64, sigB64 } : null
  } catch {
    return null
  }
}

export interface EvaluateContext {
  machineHash: string
  nowMs: number
  lastSeenAtMs: number
}

export type LicenseEvaluation =
  | {
      valid: true
      tier: LicenseTier
      isPro: true
      source: 'trial' | 'license'
      trialActive: boolean
      trialDaysLeft: number | null
      trialExpiresAt: string | null
      updatesUntil: string | null
    }
  | { valid: false; reason: 'machine_mismatch' | 'trial_expired' }

const DAY_MS = 86_400_000

export function evaluateLicensePayload(payload: LicenseTokenPayload, ctx: EvaluateContext): LicenseEvaluation {
  if (payload.machineHash !== ctx.machineHash) return { valid: false, reason: 'machine_mismatch' }
  if (payload.type === 'trial') {
    const expiresMs = Date.parse(payload.expiresAt as string)
    const now = Math.max(ctx.nowMs, ctx.lastSeenAtMs)
    if (now > expiresMs) return { valid: false, reason: 'trial_expired' }
    return {
      valid: true,
      tier: 'trial',
      isPro: true,
      source: 'trial',
      trialActive: true,
      trialDaysLeft: Math.max(1, Math.ceil((expiresMs - now) / DAY_MS)),
      trialExpiresAt: payload.expiresAt as string,
      updatesUntil: null
    }
  }
  return {
    valid: true,
    tier: payload.tier as LicenseTier,
    isPro: true,
    source: 'license',
    trialActive: false,
    trialDaysLeft: null,
    trialExpiresAt: null,
    updatesUntil: payload.updatesUntil ?? null
  }
}
