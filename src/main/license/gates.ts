import { FREE_MAX_SAVED_SITES } from '../../shared/license'
import type { JumpHostConfig, JumpHostInfo, ProxyConfig, ProxyInfo, SiteInput } from '../../shared/contract'
import { SiteStore } from '../sites/SiteStore'
import { requirePro } from './LicenseService'

/** Gates adding `adding` new saved sites beyond the Free cap. Existing sites are never touched. */
export function requireSiteSlots(adding: number): void {
  if (adding > 0 && SiteStore.getInstance().list().length + adding > FREE_MAX_SAVED_SITES) {
    requirePro('sites_limit')
  }
}

/** Gates a brand-new site/quick-connect config that carries a jump-host chain or a custom proxy. */
export function requireJumpProxyForNew(input: { jumpHosts?: unknown[]; proxyMode?: string }): void {
  if (input.jumpHosts && input.jumpHosts.length > 0) requirePro('jump_host')
  if (input.proxyMode === 'custom') requirePro('proxy_profile')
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

/** Gates cloning a site whose source carries a jump-host chain or custom proxy (a new config of that kind). */
export function requireJumpProxyForDuplicate(siteId: string): void {
  const source = SiteStore.getInstance().list().find((s) => s.id === siteId)
  if (source) requireJumpProxyForNew(source)
}

/**
 * Gates `sites:update` only when it adds or modifies a jump-host chain or custom proxy. Basic edits, removals and
 * re-saving an unchanged saved config stay free so users with pre-existing Pro-style sites are never locked out.
 */
export function requireJumpProxyForUpdate(siteId: string, input: SiteInput): void {
  const existing = SiteStore.getInstance().list().find((s) => s.id === siteId)
  if (!existing) return
  const prevHops = existing.jumpHosts ?? []
  // Hops are matched by sourceIndex (as SiteStore does), so removing or reordering saved hops is not a change; a new hop (-1/undefined) is.
  if (input.jumpHosts && input.jumpHosts.some((hop) => hopChanged(hop.sourceIndex !== undefined && hop.sourceIndex >= 0 ? prevHops[hop.sourceIndex] : undefined, hop))) {
    requirePro('jump_host')
  }
  if (input.proxyMode === 'custom' && (existing.proxyMode !== 'custom' || proxyChanged(existing.proxy, input.proxy))) {
    requirePro('proxy_profile')
  }
}
