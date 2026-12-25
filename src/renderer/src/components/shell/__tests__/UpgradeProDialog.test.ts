// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { INVOKE_CHANNELS, type LicenseStatus } from '@shared/contract'
import { invoke } from '../../../api'
import { openExternal } from '../../../bridge/neutralinoApi'
import { useLicenseStore } from '../../../stores/license.store'
import { useUpgradeDialog } from '../../../composables/useUpgradeDialog'
import { useSettingsDialog } from '../../../composables/useSettingsDialog'
import App from '../../../App.vue'
import UpgradeProDialog from '../UpgradeProDialog.vue'
import SiteTabBar from '../SiteTabBar.vue'

const toastMock = {
  add: vi.fn((opts: Record<string, unknown>) => ({ id: 'toast-1', ...opts })),
  remove: vi.fn()
}

vi.mock('@nuxt/ui/locale', () => ({ en: {} }))
vi.mock('@nuxt/ui/composables', () => ({ extendLocale: (base: unknown) => base }))
vi.mock('@nuxt/ui/components/ColorPicker.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@nuxt/ui/components/Checkbox.vue', () => ({ default: { template: '<input type="checkbox" />' } }))
vi.mock('@nuxt/ui/components/CommandPalette.vue', () => ({ default: { template: '<div />' } }))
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
  openExternal: vi.fn(async () => {}),
  isNeutralinoRuntime: () => false,
  registerBeforeWindowClose: () => () => {},
  registerWindowCloseGuard: () => () => {}
}))

vi.mock('../../../composables/useNotify', () => ({
  NOTIFY_LIVE_REGION_ID: 'ferry-notify-live',
  useNotify: () => ({ success: vi.fn(), error: vi.fn(), prompt: vi.fn() })
}))

vi.mock('../../../composables/useConfirm', () => ({
  useConfirm: () => vi.fn(async () => true)
}))

vi.mock('../../../utils/windowBounds', () => ({
  initWindowBoundsPersistence: () => () => {}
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

const appStubs = {
  ...stubs,
  UApp: {
    props: ['tooltip', 'toaster', 'locale'],
    template: '<div><slot /></div>'
  },
  UAlert: {
    props: ['title', 'description'],
    template: '<div role="alert"><span>{{ title }}</span><span>{{ description }}</span></div>'
  },
  UBadge: { template: '<span><slot /></span>' },
  URadioGroup: { template: '<div />' },
  USelect: { template: '<select />' },
  TerminalAppearanceSettings: { template: '<div />' },
  SiteFormDialog: { template: '<div />' },
  SiteTabBar: { template: '<header />' },
  SessionManagerView: { template: '<div />' },
  SettingsDialog: { template: '<div />' },
  HistoryDialog: { template: '<div />' },
  ShortcutsDialog: { template: '<div />' },
  LegalConsentDialog: { template: '<div />' },
  LayoutPickerDialog: { template: '<div />' },
  CommandPalette: { template: '<div />' },
  ConnectionModals: { template: '<div />' },
  FilePane: { template: '<div />' },
  BottomDock: { template: '<div />' }
}

beforeAll(() => {
  if (typeof window.matchMedia !== 'function') {
    window.matchMedia = (() => ({
      matches: true,
      media: '',
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn()
    })) as unknown as typeof window.matchMedia
  }
})

describe('UpgradeProDialog and SiteTabBar tier CTA', () => {
  const wrappers: VueWrapper[] = []
  const pendingResolvers: Array<(value: unknown) => void> = []

  function trackMount<T extends VueWrapper>(wrapper: T): T {
    wrappers.push(wrapper)
    return wrapper
  }

  function createDeferred<T>() {
    let resolve!: (value: T) => void
    const promise = new Promise<T>((r) => {
      resolve = r
    })
    pendingResolvers.push((value) => resolve(value as T))
    return { promise, resolve }
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    vi.stubGlobal('useToast', () => toastMock)
    useUpgradeDialog().close()
    useSettingsDialog().close()
    useLicenseStore().loaded = true
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1280 })
    window.dispatchEvent(new Event('resize'))
  })

  afterEach(() => {
    while (wrappers.length > 0) {
      wrappers.pop()?.unmount()
    }
    while (pendingResolvers.length > 0) {
      pendingResolvers.pop()?.(undefined)
    }
    vi.mocked(invoke).mockReset()
    vi.unstubAllGlobals()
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

  it('App.vue defers mounting UpgradeProDialog until license status resolves and skips it on Store builds', async () => {
    const createDefaultInvokeHandler = (licensePromise: Promise<LicenseStatus>) => async (channel: string) => {
      switch (channel) {
        case INVOKE_CHANNELS.licenseGetStatus:
          return licensePromise as never
        case 'settings:get':
          return {
            bandwidthLimitKBps: null,
            autoCheckUpdates: true,
            historyRetentionDays: 90,
            openTabSiteIds: [],
            termsAcceptance: null,
            uiPrefs: {}
          } as never
        case 'sites:list':
        case 'edit:list':
        case 'operations:list':
        case 'transfer:list':
        case 'tunnels:list':
          return [] as never
        default:
          if (channel.startsWith('update:')) {
            return {
              status: 'idle',
              currentVersion: '0.30.1',
              availableVersion: null,
              progress: null,
              error: null
            } as never
          }
          return undefined as never
      }
    }

    const freeDeferred = createDeferred<LicenseStatus>()
    vi.mocked(invoke).mockImplementation(createDefaultInvokeHandler(freeDeferred.promise))

    const freeLicense = useLicenseStore()
    freeLicense.loaded = false
    const freeApp = trackMount(mount(App, { global: { stubs: appStubs } }))
    await flushPromises()

    useUpgradeDialog().open()
    await flushPromises()
    expect(freeLicense.loaded).toBe(false)
    expect(freeApp.findComponent(UpgradeProDialog).exists()).toBe(false)

    freeDeferred.resolve({ ...freeLicense.status, tier: 'free', isPro: false, storeBuild: false })
    await flushPromises()

    expect(freeLicense.loaded).toBe(true)
    expect(freeApp.findComponent(UpgradeProDialog).exists()).toBe(true)
    freeApp.unmount()

    setActivePinia(createPinia())
    useUpgradeDialog().close()
    const storeDeferred = createDeferred<LicenseStatus>()
    vi.mocked(invoke).mockImplementation(createDefaultInvokeHandler(storeDeferred.promise))

    const storeLicense = useLicenseStore()
    storeLicense.loaded = false
    const storeApp = trackMount(mount(App, { global: { stubs: appStubs } }))
    await flushPromises()

    expect(storeLicense.loaded).toBe(false)
    expect(storeApp.findComponent(UpgradeProDialog).exists()).toBe(false)

    storeDeferred.resolve({ ...storeLicense.status, tier: 'commercial', isPro: true, storeBuild: true })
    await flushPromises()

    expect(storeLicense.loaded).toBe(true)
    expect(storeApp.findComponent(UpgradeProDialog).exists()).toBe(false)
    storeApp.unmount()

    setActivePinia(createPinia())
    useUpgradeDialog().close()
    const proDeferred = createDeferred<LicenseStatus>()
    vi.mocked(invoke).mockImplementation(createDefaultInvokeHandler(proDeferred.promise))

    const proLicense = useLicenseStore()
    proLicense.loaded = false
    const proApp = trackMount(mount(App, { global: { stubs: appStubs } }))
    await flushPromises()

    useUpgradeDialog().open('file_filters')
    await flushPromises()
    expect(proLicense.loaded).toBe(false)
    expect(useUpgradeDialog().isOpen.value).toBe(true)
    expect(proApp.findComponent(UpgradeProDialog).exists()).toBe(false)

    proDeferred.resolve({ ...proLicense.status, tier: 'personal', isPro: true, storeBuild: false })
    await flushPromises()

    expect(proLicense.loaded).toBe(true)
    expect(useUpgradeDialog().isOpen.value).toBe(false)
    expect(proApp.findComponent(UpgradeProDialog).exists()).toBe(true)
    expect(proApp.find('[data-upgrade-modal]').exists()).toBe(false)
    proApp.unmount()
  })
})
