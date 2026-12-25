// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount, type VueWrapper } from '@vue/test-utils'
import HolidayPromoBanner from '../HolidayPromoBanner.vue'
import UpgradeProDialog from '../UpgradeProDialog.vue'
import LicensePanel from '../LicensePanel.vue'
import SiteTabBar from '../SiteTabBar.vue'
import ProBadge from '../ProBadge.vue'
import FileVisibilityPopover from '../../files/FileVisibilityPopover.vue'
import { useReviewPromptStore } from '../../../stores/reviewPrompt.store'
import { useLicenseStore } from '../../../stores/license.store'
import { useUpgradeDialog } from '../../../composables/useUpgradeDialog'
import { useHolidayPromo } from '../../../composables/useHolidayPromo'
import { openExternal } from '../../../bridge/neutralinoApi'

vi.mock('@nuxt/ui/components/ContextMenu.vue', () => ({ default: { template: '<div><slot /></div>' } }))
vi.mock('@nuxt/ui/components/Popover.vue', () => ({ default: { template: '<div><slot /></div>' } }))
vi.mock('../../sessions/SiteFormDialog.vue', () => ({ __esModule: true, default: { template: '<div />' } }))

vi.mock('../../../api', () => ({
  invoke: vi.fn(async () => ({})),
  onEvent: vi.fn(() => () => {})
}))

vi.mock('../../../bridge/neutralinoApi', () => ({
  openExternal: vi.fn(async () => {})
}))

vi.mock('../../../composables/useNotify', () => ({
  useNotify: () => ({ success: vi.fn(), error: vi.fn(), prompt: vi.fn() })
}))

const baseStubs = {
  UModal: {
    props: ['open', 'title', 'description'],
    emits: ['update:open'],
    template: '<div v-if="open" data-upgrade-modal><h2>{{ title }}</h2><slot name="body" /><slot name="footer" /></div>'
  },
  UButton: {
    props: ['type', 'disabled', 'loading'],
    emits: ['click'],
    template: '<button :type="type || \'button\'" :disabled="disabled || loading" @click="$emit(\'click\', $event)"><slot /></button>'
  },
  UInput: {
    props: ['modelValue', 'id', 'type', 'placeholder'],
    emits: ['update:modelValue'],
    template: '<input :id="id" :type="type || \'text\'" :value="modelValue" :placeholder="placeholder" @input="$emit(\'update:modelValue\', $event.target.value)" />'
  },
  UTextarea: {
    props: ['modelValue', 'id', 'placeholder'],
    emits: ['update:modelValue'],
    template: '<textarea :id="id" :value="modelValue" :placeholder="placeholder" @input="$emit(\'update:modelValue\', $event.target.value)" />'
  },
  UIcon: { template: '<span />' },
  UTooltip: { template: '<span><slot /></span>' },
  FeatureTooltip: { template: '<span><slot /></span>' },
  HelpTooltip: { template: '<span />' },
  UDropdownMenu: { template: '<div><slot /></div>' },
  ContextMenu: { template: '<div><slot /></div>' },
  FerryLogo: { template: '<span />' },
  CompanionTrigger: { template: '<span />' },
  CopyIcon: { template: '<span />' }
}

const stubs = {
  ...baseStubs,
  ProBadge: { template: '<span>PRO</span>' }
}

describe('Holiday discount promo eligibility, banner, and synced copy', () => {
  const wrappers: VueWrapper[] = []

  function track<T extends VueWrapper>(w: T): T {
    wrappers.push(w)
    return w
  }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-24T12:00:00Z'))
    setActivePinia(createPinia())
    useLicenseStore().loaded = true
    localStorage.clear()
    useReviewPromptStore().persisted.sshSuccessCount = 1
    vi.clearAllMocks()
    useUpgradeDialog().close()
  })

  afterEach(() => {
    while (wrappers.length) wrappers.pop()?.unmount()
    vi.useRealTimers()
  })

  it('shows banner, -25% pill, and $29.25 pricing for Free users and persists dismissal', async () => {
    const license = useLicenseStore()
    const upgrade = useUpgradeDialog()
    license.status = { ...license.status, tier: 'free', isPro: false, storeBuild: false }

    const banner = track(mount(HolidayPromoBanner, { global: { stubs } }))
    expect(banner.find('[data-holiday-promo-banner]').exists()).toBe(true)
    expect(banner.text()).toContain('Holiday Discount: 25% off')
    expect(banner.text()).toContain('$29.25')

    await banner.get('[data-holiday-promo-cta]').trigger('click')
    expect(upgrade.isOpen.value).toBe(true)

    const bar = track(mount(SiteTabBar, { global: { stubs } }))
    expect(bar.find('[data-topbar-upgrade] [data-holiday-discount-pill]').exists()).toBe(true)
    expect(bar.find('[data-topbar-upgrade] [data-holiday-discount-pill]').text()).toContain('-25%')

    const dialog = track(mount(UpgradeProDialog, { global: { stubs } }))
    expect(dialog.text()).toContain('Holiday Discount: 25% off')
    expect(dialog.text()).toContain('$29.25')

    const unlockBtn = dialog.findAll('button').find((b) => b.text().includes('Unlock Pro'))!
    await unlockBtn.trigger('click')
    expect(openExternal).toHaveBeenCalledWith('https://www.ferryssh.com/pricing')

    const panel = track(mount(LicensePanel, { global: { stubs } }))
    expect(panel.text()).toContain('$29.25')

    await banner.get('[data-holiday-promo-dismiss]').trigger('click')
    expect(banner.find('[data-holiday-promo-banner]').exists()).toBe(false)
    expect(localStorage.getItem('ferry:promo:dismissed:holiday-2026')).toBe('1')
    expect(bar.find('[data-topbar-upgrade] [data-holiday-discount-pill]').exists()).toBe(false)
  })

  it('suppresses Pro badges, FileVisibilityPopover badge, and holiday promotions until license status has loaded', async () => {
    const license = useLicenseStore()
    const upgrade = useUpgradeDialog()
    license.loaded = false
    license.status = { ...license.status, tier: 'free', isPro: false, storeBuild: false }

    const promo = useHolidayPromo()
    expect(promo.isEligibleTier.value).toBe(false)
    expect(promo.isPromoActive.value).toBe(false)
    expect(promo.showBanner.value).toBe(false)

    const badge = track(mount(ProBadge, { global: { stubs: baseStubs } }))
    expect(badge.find('[role="img"][aria-label="Ferry Pro feature"]').exists()).toBe(false)

    const emptyFilter = { include: [], exclude: [] }
    const activeFilter = { include: ['*.log'], exclude: [] }

    const inactivePopover = track(
      mount(FileVisibilityPopover, {
        props: { modelValue: emptyFilter },
        global: { stubs: baseStubs }
      })
    )
    expect(inactivePopover.find('[role="img"][aria-label="Ferry Pro feature"]').exists()).toBe(false)
    expect(inactivePopover.text().trim()).toBe('')

    const activePopover = track(
      mount(FileVisibilityPopover, {
        props: { modelValue: activeFilter },
        global: { stubs: baseStubs }
      })
    )
    expect(activePopover.text().trim()).toBe('1')
    expect(activePopover.find('[role="img"][aria-label="Ferry Pro feature"]').exists()).toBe(false)

    upgrade.open()
    const freeBanner = track(mount(HolidayPromoBanner, { global: { stubs } }))
    const freeBar = track(mount(SiteTabBar, { global: { stubs } }))
    const freeDialog = track(mount(UpgradeProDialog, { global: { stubs } }))
    const freePanel = track(mount(LicensePanel, { global: { stubs } }))

    expect(freeBanner.find('[data-holiday-promo-banner]').exists()).toBe(false)
    expect(freeBar.find('[data-holiday-discount-pill]').exists()).toBe(false)
    expect(freeBar.find('[data-topbar-upgrade]').exists()).toBe(false)
    expect(freeBar.find('[data-topbar-trial]').exists()).toBe(false)
    expect(freeDialog.text()).not.toContain('Holiday Discount')
    expect(freeDialog.text()).not.toContain('$29.25')
    expect(freePanel.text()).not.toContain('Holiday Discount')
    expect(freePanel.text()).not.toContain('$29.25')

    license.status = {
      ...license.status,
      tier: 'trial',
      isPro: true,
      source: 'trial',
      trialActive: true,
      trialDaysLeft: 5,
      storeBuild: false
    }
    await Promise.resolve()

    expect(promo.isEligibleTier.value).toBe(false)
    expect(promo.isPromoActive.value).toBe(false)
    expect(promo.showBanner.value).toBe(false)
    expect(freeBanner.find('[data-holiday-promo-banner]').exists()).toBe(false)
    expect(freeBar.find('[data-holiday-discount-pill]').exists()).toBe(false)
    expect(freeBar.find('[data-topbar-upgrade]').exists()).toBe(false)
    expect(freeBar.find('[data-topbar-trial]').exists()).toBe(false)
    expect(freeDialog.text()).not.toContain('Holiday Discount')
    expect(freeDialog.text()).not.toContain('$29.25')
    expect(freePanel.text()).not.toContain('Holiday Discount')
    expect(freePanel.text()).not.toContain('$29.25')

    license.status = {
      ...license.status,
      tier: 'free',
      isPro: false,
      source: 'none',
      trialActive: false,
      trialDaysLeft: null,
      storeBuild: false
    }
    license.loaded = true
    await Promise.resolve()

    expect(promo.isEligibleTier.value).toBe(true)
    expect(promo.isPromoActive.value).toBe(true)
    expect(promo.showBanner.value).toBe(true)
    expect(badge.find('[role="img"][aria-label="Ferry Pro feature"]').exists()).toBe(true)
    expect(inactivePopover.find('[role="img"][aria-label="Ferry Pro feature"]').exists()).toBe(true)
    expect(activePopover.text().trim()).toBe('1')
    expect(activePopover.find('[role="img"][aria-label="Ferry Pro feature"]').exists()).toBe(false)
  })

  it('keeps the banner and pill hidden until the first successful connection', () => {
    const license = useLicenseStore()
    license.status = { ...license.status, tier: 'free', isPro: false, storeBuild: false }
    useReviewPromptStore().persisted.sshSuccessCount = 0

    const banner = track(mount(HolidayPromoBanner, { global: { stubs } }))
    const bar = track(mount(SiteTabBar, { global: { stubs } }))

    expect(banner.find('[data-holiday-promo-banner]').exists()).toBe(false)
    expect(bar.find('[data-holiday-discount-pill]').exists()).toBe(false)
  })

  it('shows banner, -25% pill, and holiday dialog copy for Trial users', () => {
    const license = useLicenseStore()
    const upgrade = useUpgradeDialog()
    license.status = {
      ...license.status,
      tier: 'trial',
      isPro: true,
      source: 'trial',
      trialActive: true,
      trialDaysLeft: 5,
      storeBuild: false
    }
    upgrade.open()

    const banner = track(mount(HolidayPromoBanner, { global: { stubs } }))
    expect(banner.find('[data-holiday-promo-banner]').exists()).toBe(true)

    const bar = track(mount(SiteTabBar, { global: { stubs } }))
    expect(bar.find('[data-topbar-trial] [data-holiday-discount-pill]').exists()).toBe(true)

    const dialog = track(mount(UpgradeProDialog, { global: { stubs } }))
    expect(dialog.text()).toContain('$29.25')
  })

  it('never shows holiday promo banner or -25% pill to Paid Pro/Lifetime users', () => {
    const license = useLicenseStore()
    license.status = {
      ...license.status,
      tier: 'personal',
      isPro: true,
      source: 'license',
      trialActive: false,
      storeBuild: false
    }

    const banner = track(mount(HolidayPromoBanner, { global: { stubs } }))
    expect(banner.find('[data-holiday-promo-banner]').exists()).toBe(false)

    const bar = track(mount(SiteTabBar, { global: { stubs } }))
    expect(bar.find('[data-holiday-discount-pill]').exists()).toBe(false)
  })

  it('suppresses all holiday discount promos and discounted copy on Mac App Store builds', () => {
    const license = useLicenseStore()
    const upgrade = useUpgradeDialog()
    license.status = {
      ...license.status,
      tier: 'free',
      isPro: false,
      storeBuild: true
    }
    upgrade.open()

    const banner = track(mount(HolidayPromoBanner, { global: { stubs } }))
    expect(banner.find('[data-holiday-promo-banner]').exists()).toBe(false)

    const bar = track(mount(SiteTabBar, { global: { stubs } }))
    expect(bar.find('[data-holiday-discount-pill]').exists()).toBe(false)

    const dialog = track(mount(UpgradeProDialog, { global: { stubs } }))
    expect(dialog.text()).not.toContain('$29.25')
    expect(dialog.text()).not.toContain('Holiday Discount')

    const panel = track(mount(LicensePanel, { global: { stubs } }))
    expect(panel.text()).not.toContain('$29.25')
  })

  it('respects suppressed prop and automatically reverts to standard $39 copy after expiry', () => {
    const license = useLicenseStore()
    const upgrade = useUpgradeDialog()
    license.status = { ...license.status, tier: 'free', isPro: false, storeBuild: false }

    const suppressedBanner = track(mount(HolidayPromoBanner, { props: { suppressed: true }, global: { stubs } }))
    expect(suppressedBanner.find('[data-holiday-promo-banner]').exists()).toBe(false)

    vi.setSystemTime(new Date('2027-01-03T00:00:00Z'))
    upgrade.open()

    const expiredBanner = track(mount(HolidayPromoBanner, { global: { stubs } }))
    expect(expiredBanner.find('[data-holiday-promo-banner]').exists()).toBe(false)

    const dialog = track(mount(UpgradeProDialog, { global: { stubs } }))
    expect(dialog.text()).toContain('$39 Lifetime')
    expect(dialog.text()).not.toContain('$29.25')

    const panel = track(mount(LicensePanel, { global: { stubs } }))
    expect(panel.text()).toContain('$39 one-time')
    expect(panel.text()).not.toContain('$29.25')
  })
})
