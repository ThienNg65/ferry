// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EVENT_CHANNELS, INVOKE_CHANNELS } from '@shared/contract'
import * as api from '../../../api'
import { useSessionsStore } from '../../../stores/sessions.store'
import { useMonitorStore } from '../../../stores/monitor.store'
import { useUpgradeDialog } from '../../../composables/useUpgradeDialog'
import { useDockState } from '../../../composables/useDockState'
import ActivityRail from '../ActivityRail.vue'

const notifyErrorMock = vi.fn()

vi.mock('../../../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api')>()
  return {
    IpcError: actual.IpcError,
    invoke: vi.fn(),
    onEvent: vi.fn(() => () => {})
  }
})

vi.mock('../../../composables/useNotify', () => ({
  useNotify: () => ({ success: vi.fn(), error: notifyErrorMock, prompt: vi.fn() })
}))

const stubs = {
  UIcon: { template: '<span />' },
  FeatureTooltip: { template: '<span><slot /></span>' },
  CompanionTrigger: { template: '<span />' },
  ProBadge: { template: '<span data-pro-badge />' }
}

describe('Monitor Pro badge, top-right placement, and soft-gate toast suppression', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    useUpgradeDialog().close()
    useDockState().collapseDock()
  })

  it('places ProBadge at top-right on ActivityRail Monitor and Tunnels and soft-gates Monitor without error toast', async () => {
    const sessions = useSessionsStore()
    sessions.tabs = [
      {
        tabId: 'tab-1',
        sessionId: 's1',
        siteId: null,
        label: 'srv',
        hostLabel: 'u@srv',
        status: 'connected',
        statusMessage: '',
        connecting: false,
        progressMessages: [],
        connectPromise: null,
        hadConnected: true,
        pendingHostKeyMismatch: null
      }
    ]
    sessions.activeTabId = 'tab-1'

    const w = mount(ActivityRail, { global: { stubs } })

    const monitorBtn = w.find('button[aria-label="Monitor"]')
    const monitorBadge = monitorBtn.find('[data-pro-badge]')
    expect(monitorBadge.exists()).toBe(true)
    expect(monitorBadge.classes()).toContain('-top-0.5')
    expect(monitorBadge.classes()).toContain('-right-0.5')

    const tunnelsBadge = w.find('button[aria-label="Tunnels"] [data-pro-badge]')
    expect(tunnelsBadge.exists()).toBe(true)
    expect(tunnelsBadge.classes()).toContain('-top-0.5')
    expect(tunnelsBadge.classes()).toContain('-right-0.5')

    await monitorBtn.trigger('click')
    await vi.dynamicImportSettled()

    expect(useUpgradeDialog().isOpen.value).toBe(true)
    expect(useUpgradeDialog().feature.value).toBe('resource_monitor')
    expect(useDockState().collapsed.value).toBe(true)
    expect(notifyErrorMock).not.toHaveBeenCalled()
    w.unmount()
  })

  it('suppresses Monitor start failed toast on PRO_REQUIRED while still toasting other errors', async () => {
    const store = useMonitorStore()

    vi.mocked(api.invoke).mockRejectedValueOnce(new api.IpcError('PRO_REQUIRED', 'Requires Pro', undefined, 'resource_monitor'))
    await store.start('s1')
    expect(notifyErrorMock).not.toHaveBeenCalled()

    vi.mocked(api.invoke).mockRejectedValueOnce(new Error('SSH exec failed'))
    await store.start('s1')
    expect(notifyErrorMock).toHaveBeenCalledWith('Monitor start failed', 'SSH exec failed')
    expect(api.invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.monitorStart, { sessionId: 's1', intervalMs: store.intervalMs })
    expect(api.onEvent).toHaveBeenCalledWith(EVENT_CHANNELS.monitorSample, expect.any(Function))
  })
})
