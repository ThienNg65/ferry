import { FREE_MAX_SAVED_SITES } from '../../shared/license'
import type { JumpHostConfig, JumpHostInfo, ProxyConfig, ProxyInfo, SiteInput } from '../../shared/contract'
import { SiteStore } from '../sites/SiteStore'
import { LicenseService, requirePro } from './LicenseService'

export function withoutProOnlyConfigs<T extends { jumpHosts?: unknown[]; proxyMode?: string }>(inputs: T[]): T[] {
  if (LicenseService.getInstance().isPro()) return inputs
  return inputs.filter((input) => !(input.jumpHosts && input.jumpHosts.length > 0) && input.proxyMode !== 'custom')
}

export function requireSiteSlots(adding: number): void {
  if (adding > 0 && SiteStore.getInstance().list().length + adding > FREE_MAX_SAVED_SITES) {
    requirePro('sites_limit')
  }
}

export function requireJumpProxyForNew(input: { jumpHosts?: unknown[]; proxyMode?: string; terminalHighlightProfile?: string }): void {
  if (input.jumpHosts && input.jumpHosts.length > 0) requirePro('jump_host')
  if (input.proxyMode === 'custom') requirePro('proxy_profile')
  if (input.terminalHighlightProfile && input.terminalHighlightProfile !== 'inherit') {
    requirePro('terminal_highlighting')
  }
}

function hopChanged(prev: JumpHostInfo | undefined, next: JumpHostConfig): boolean {
  return (
    !prev ||
    prev.host !== next.host ||
    prev.port !== next.port ||
    prev.username !== next.username ||
    prev.authMethod !== next.authMethod ||
    (prev.privateKeyPath ?? '') !== (next.privateKeyPath ?? '') ||
    Boolean(next.password) ||
    Boolean(next.passphrase)
  )
}

function proxyChanged(prev: ProxyInfo | undefined, next: ProxyConfig | undefined): boolean {
  if (!next) return false
  return (
    !prev ||
    prev.type !== next.type ||
    prev.host !== next.host ||
    prev.port !== next.port ||
    (prev.username ?? '') !== (next.username ?? '') ||
    Boolean(next.password)
  )
}

export function requireJumpProxyForDuplicate(siteId: string): void {
  const source = SiteStore.getInstance().list().find((s) => s.id === siteId)
  if (source) requireJumpProxyForNew(source)
}

export function requireJumpProxyForUpdate(siteId: string, input: SiteInput): void {
  const existing = SiteStore.getInstance().list().find((s) => s.id === siteId)
  if (!existing) return
  const prevHops = existing.jumpHosts ?? []
  if (input.jumpHosts && input.jumpHosts.some((hop) => hopChanged(hop.sourceIndex !== undefined && hop.sourceIndex >= 0 ? prevHops[hop.sourceIndex] : undefined, hop))) {
    requirePro('jump_host')
  }
  if (input.proxyMode === 'custom' && (existing.proxyMode !== 'custom' || proxyChanged(existing.proxy, input.proxy))) {
    requirePro('proxy_profile')
  }
  const prevHighlight = existing.terminalHighlightProfile ?? 'inherit'
  const nextHighlight = input.terminalHighlightProfile ?? 'inherit'
  if (nextHighlight !== 'inherit' && nextHighlight !== prevHighlight) {
    requirePro('terminal_highlighting')
  }
}
