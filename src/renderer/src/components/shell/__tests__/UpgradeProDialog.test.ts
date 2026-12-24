// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { INVOKE_CHANNELS } from '@shared/contract'
import { invoke } from '../../../api'
import { openExternal } from '../../../bridge/neutralinoApi'
import { useLicenseStore } from '../../../stores/license.store'
import { useUpgradeDialog } from '../../../composables/useUpgradeDialog'
import { useSettingsDialog } from '../../../composables/useSettingsDialog'
import UpgradeProDialog from '../UpgradeProDialog.vue'
import SiteTabBar from '../SiteTabBar.vue'
import ProBadge from '../ProBadge.vue'
import { useHolidayPromo } from '../../../composables/useHolidayPromo'

vi.mock('@nuxt/ui/components/ContextMenu.vue', () => ({ default: { template: '<div><slot /></div>' } }))
vi.mock('../../sessions/SiteFormDialog.vue', () => ({ __esModule: true, default: { template: '<div />' } }))
vi.mock('@nuxt/ui/components/Switch.vue', () => ({
  default: { props: ['modelValue'], template: '<input type="checkbox" :checked="modelValue" />' }
}))
vi.mock('@nuxt/ui/components/Collapsible.vue', () => ({
  default: { template: '<div><slot /></div>' }
}))

vi.mock('../../../api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../api')>(),
  invoke: vi.fn(),
  onEvent: vi.fn(() => () => {})
}))

vi.mock('../../../bridge/neutralinoApi', () => ({
  openExternal: vi.fn(async () => {})
}))

vi.mock('../../../composables/useNotify', () => ({
  useNotify: () => ({ success: vi.fn(), error: vi.fn(), prompt: vi.fn() })
}))

const stubs = {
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
  UIcon: { template: '<span />' },
  UTooltip: { template: '<span><slot /></span>' },
  FeatureTooltip: { template: '<span><slot /></span>' },
  UDropdownMenu: { template: '<div><slot /></div>' },
  ContextMenu: { template: '<div><slot /></div>' },
  FerryLogo: { template: '<span />' },
  CompanionTrigger: { template: '<span />' },
  NotificationBell: { template: '<span />' }
}

describe('UpgradeProDialog and SiteTabBar tier CTA', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    useUpgradeDialog().close()
    useSettingsDialog().close()
    useLicenseStore().loaded = true
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1280 })
    window.dispatchEvent(new Event('resize'))
  })


  it('keeps Pro badges and holiday promotions hidden until license status loads', () => {
    const license = useLicenseStore()
    license.loaded = false

    const badge = mount(ProBadge, { global: { stubs: { UIcon: true } } })
    expect(badge.findComponent({ name: 'UIcon' }).exists()).toBe(false)
    expect(useHolidayPromo().isEligibleTier.value).toBe(false)

    license.loaded = true
    expect(useHolidayPromo().isEligibleTier.value).toBe(true)
    badge.unmount()
  })

  it('renders comparison table and bare-domain CTAs, and closes after Trial -> Key activation', async () => {
    const license = useLicenseStore()
    license.status = {
      ...license.status,
      tier: 'trial',
      isPro: true,
      source: 'trial',
      trialActive: true,
      trialDaysLeft: 10,
      trialUsed: true
    }

    vi.mocked(invoke).mockImplementation(async (channel) => {
      if (channel === INVOKE_CHANNELS.licenseActivate) {
        return {
          ...license.status,
          tier: 'personal',
          isPro: true,
          source: 'license',
          trialActive: false,
          trialDaysLeft: null,
          maskedKey: 'FERRY-****-ABCD'
        } as never
      }
      return undefined as never
    })

    const dialog = useUpgradeDialog()
    dialog.open()

    const wrapper = mount(UpgradeProDialog, { global: { stubs } })
    const tableText = wrapper.find('[data-pro-comparison-table]').text()
    expect(tableText).toContain('Saved Sites')
    expect(tableText).toContain('Up to 4')
    expect(tableText).toContain('1 active log')
    expect(tableText).toContain('5 / day')
    expect(tableText).toContain('75 / day')
    expect(tableText).toContain('Customization')

    const joinBtn = wrapper.findAll('button').find((b) => b.text().includes('Unlock Pro'))!
    await joinBtn.trigger('click')
    expect(openExternal).toHaveBeenCalledWith('https://www.ferryssh.com/pricing')

    const seeMoreBtn = wrapper.findAll('button').find((b) => b.text().includes('See full feature comparison'))!
    await seeMoreBtn.trigger('click')
    expect(openExternal).toHaveBeenLastCalledWith('https://www.ferryssh.com/pricing')

    await wrapper.find('#upgrade-license-key').setValue('FERRY-1111-2222-3333-4444')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(license.status.tier).toBe('personal')
    expect(dialog.isOpen.value).toBe(false)
    wrapper.unmount()
  })

  it('SiteTabBar shows Upgrade on Free, Trial pill opening UpgradeProDialog on Trial, and Pro badge opening License settings on Pro', async () => {
    const license = useLicenseStore()
    const upgrade = useUpgradeDialog()
    const settings = useSettingsDialog()
    const bar = mount(SiteTabBar, { global: { stubs } })

    expect(bar.find('[data-topbar-upgrade]').exists()).toBe(true)
    await bar.find('[data-topbar-upgrade]').trigger('click')
    expect(upgrade.isOpen.value).toBe(true)

    upgrade.close()
    license.status = { ...license.status, tier: 'trial', isPro: true, trialActive: true, trialDaysLeft: 7 }
    await flushPromises()
    expect(bar.find('[data-topbar-trial]').exists()).toBe(true)
    expect(bar.find('[data-topbar-trial]').text()).toContain('7d')
    await bar.find('[data-topbar-trial]').trigger('click')
    expect(upgrade.isOpen.value).toBe(true)

    upgrade.close()
    license.status = { ...license.status, tier: 'personal', isPro: true, trialActive: false, trialDaysLeft: null }
    await flushPromises()
    expect(bar.find('[data-topbar-pro]').exists()).toBe(true)
    await bar.find('[data-topbar-pro]').trigger('click')
    expect(settings.isOpen.value).toBe(true)
    expect(settings.consumeRequestedTab()).toBe('license')
    bar.unmount()
  })

  it('does not flash licensing actions before license status has loaded', async () => {
    const license = useLicenseStore()
    license.loaded = false
    const bar = mount(SiteTabBar, { global: { stubs } })
    expect(bar.find('[data-topbar-upgrade]').exists()).toBe(false)
    license.loaded = true
    await flushPromises()
    expect(bar.find('[data-topbar-upgrade]').exists()).toBe(true)
    bar.unmount()
  })

  it('SiteTabBar hides Upgrade, Trial, and Pro actions in Mac App Store builds', async () => {
    const license = useLicenseStore()
    license.status = {
      ...license.status,
      storeBuild: true,
      tier: 'commercial',
      isPro: true,
      trialActive: false,
      trialDaysLeft: null
    }
    const bar = mount(SiteTabBar, { global: { stubs } })
    expect(bar.find('[data-topbar-upgrade]').exists()).toBe(false)
    expect(bar.find('[data-topbar-trial]').exists()).toBe(false)
    expect(bar.find('[data-topbar-pro]').exists()).toBe(false)
    expect(bar.findAll('button').some((b) => {
      const label = b.attributes('aria-label') ?? ''
      return label.includes('Upgrade') || label.includes('Pro')
    })).toBe(false)

    license.status = { ...license.status, tier: 'free', isPro: false, trialActive: false }
    await flushPromises()
    expect(bar.find('[data-topbar-upgrade]').exists()).toBe(false)

    window.innerWidth = 600
    window.dispatchEvent(new Event('resize'))
    await flushPromises()
    expect(bar.find('[data-compact-upgrade]').exists()).toBe(false)
    expect(bar.find('[data-compact-trial]').exists()).toBe(false)
    expect(bar.find('[data-compact-pro]').exists()).toBe(false)

    license.status = { ...license.status, tier: 'trial', isPro: true, trialActive: true }
    await flushPromises()
    expect(bar.find('[data-compact-trial]').exists()).toBe(false)
    license.status = { ...license.status, tier: 'commercial', isPro: true, trialActive: false }
    await flushPromises()
    expect(bar.find('[data-compact-pro]').exists()).toBe(false)
    bar.unmount()
  })
})
