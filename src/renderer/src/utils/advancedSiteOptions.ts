import type { Site } from '@shared/contract'

export function shouldExpandAdvanced(
  site: Pick<Site, 'jumpHosts' | 'proxyMode' | 'terminalHighlightProfile'> | null | undefined
): boolean {
  if (!site) {
    return false
  }
  if (site.jumpHosts && site.jumpHosts.length > 0) {
    return true
  }
  if (site.terminalHighlightProfile && site.terminalHighlightProfile !== 'inherit') {
    return true
  }
  return site.proxyMode === 'custom'
}
