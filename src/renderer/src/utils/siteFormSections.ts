import type { SiteHighlightProfile } from '@shared/contract'

export type SiteFormSection = 'connection' | 'files' | 'network' | 'terminal' | 'tunnels'

export const SITE_FORM_SECTIONS: { id: SiteFormSection; label: string }[] = [
  { id: 'connection', label: 'Connection' },
  { id: 'files', label: 'Folders and web links' },
  { id: 'network', label: 'Jump host and proxy' },
  { id: 'terminal', label: 'Terminal and agent' },
  { id: 'tunnels', label: 'Tunnels' }
]

export interface SiteFormBadgeState {
  useJumpHost: boolean
  proxyMode: 'inherit' | 'none' | 'custom'
  forwardAgent: boolean
  highlightProfile: SiteHighlightProfile
  tunnelCount: number
}

export function siteFormBadge(section: SiteFormSection, state: SiteFormBadgeState): string {
  if (section === 'network') return state.useJumpHost || state.proxyMode !== 'inherit' ? 'On' : ''
  if (section === 'terminal') return state.forwardAgent || state.highlightProfile !== 'inherit' ? 'On' : ''
  if (section === 'tunnels') return state.tunnelCount > 0 ? String(state.tunnelCount) : ''
  return ''
}
