// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import SiteTabBar from '../SiteTabBar.vue'
import { useUiStore } from '../../../stores/ui.store'

vi.mock('@nuxt/ui/components/ContextMenu.vue', () => ({ default: { template: '<div><slot /></div>' } }))
vi.mock('../../sessions/SiteFormDialog.vue', () => ({ __esModule: true, default: { template: '<div />' } }))

const BellStub = { name: 'NotificationBell', props: ['side'], template: '<i data-bell :data-side="side" />' }

function mountBar() {
  return mount(SiteTabBar, {
    global: {
      stubs: {
        NotificationBell: BellStub,
        UIcon: true,
        UTooltip: { template: '<div><slot /></div>' },
        UButton: { template: '<button type="button"><slot /></button>' },
        UDropdownMenu: { template: '<div><slot /></div>' },
        FeatureTooltip: { template: '<div><slot /></div>' },
        FerryLogo: true,
        ProBadge: true,
        CompanionTrigger: true
      }
    }
  })
}

function setWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: width })
  window.dispatchEvent(new Event('resize'))
}

describe('NotificationBell placement in the header', () => {
  beforeEach(() => {
    ;(window as unknown as { api: unknown }).api = {
      invoke: vi.fn().mockResolvedValue({}),
      on: vi.fn(() => () => {})
    }
    vi.stubGlobal('useToast', () => ({ add: vi.fn(), remove: vi.fn() }))
    localStorage.clear()
    setActivePinia(createPinia())
    setWidth(1280)
  })

  it('renders the bell in the header on desktop when the activity rail is hidden', async () => {
    useUiStore().showActivityRail = false
    const w = mountBar()
    await nextTick()
    expect(w.findAll('[data-bell]')).toHaveLength(1)
    expect(w.get('[data-bell]').attributes('data-side')).toBe('bottom')
  })

  it('does not render the bell in the header on desktop when the activity rail is shown', async () => {
    useUiStore().showActivityRail = true
    const w = mountBar()
    await nextTick()
    expect(w.find('[data-bell]').exists()).toBe(false)
  })

  it('renders the bell in the header at compact width', async () => {
    useUiStore().showActivityRail = true
    setWidth(600)
    const w = mountBar()
    await nextTick()
    expect(w.findAll('[data-bell]')).toHaveLength(1)
  })
})
