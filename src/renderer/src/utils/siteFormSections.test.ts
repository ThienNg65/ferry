import { describe, expect, it } from 'vitest'
import { SITE_FORM_SECTIONS, siteFormBadge, type SiteFormBadgeState, type SiteFormSection } from './siteFormSections'

const base: SiteFormBadgeState = {
  useJumpHost: false,
  proxyMode: 'inherit',
  forwardAgent: false,
  highlightProfile: 'inherit',
  tunnelCount: 0
}

describe('siteFormBadge', () => {
  it('shows nothing for a site with default settings', () => {
    expect(SITE_FORM_SECTIONS.map(({ id }) => siteFormBadge(id, base))).toEqual(['', '', '', '', ''])
  })

  it.each<[SiteFormSection, Partial<SiteFormBadgeState>, string]>([
    ['network', { useJumpHost: true }, 'On'],
    ['network', { proxyMode: 'none' }, 'On'],
    ['network', { proxyMode: 'custom' }, 'On'],
    ['terminal', { forwardAgent: true }, 'On'],
    ['terminal', { highlightProfile: 'off' }, 'On'],
    ['tunnels', { tunnelCount: 2 }, '2']
  ])('marks %s for %o', (section, change, badge) => {
    expect(siteFormBadge(section, { ...base, ...change })).toBe(badge)
  })
})
