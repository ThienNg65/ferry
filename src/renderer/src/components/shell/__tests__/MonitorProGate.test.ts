// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EVENT_CHANNELS, INVOKE_CHANNELS } from '@shared/contract'
import * as api from '../../../api'
import { useSessionsStore } from '../../../stores/sessions.store'
import { useMonitorStore } from '../../../stores/monitor.store'
import { useLicenseStore } from '../../../stores/license.store'
import { useUpgradeDialog } from '../../../composables/useUpgradeDialog'
import { useDockState } from '../../../composables/useDockState'
import ActivityRail from '../ActivityRail.vue'
import MonitorPanel from '../../monitor/MonitorPanel.vue'

const notifyErrorMock = vi.fn()

vi.mock('@nuxt/ui/components/ContextMenu.vue', () => ({
  default: { props: ['items'], template: '<div><slot /></div>' }
}))

vi.mock('@nuxt/ui/components/DropdownMenu.vue', () => ({
  default: { props: ['items'], template: '<div><slot /></div>' }
}))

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
  UBadge: { props: ['label'], template: '<span>{{ label }}</span>' },
  UButton: {
    props: ['label', 'disabled'],
    emits: ['click'],
    template: '<button type="button" :disabled="disabled" @click="$emit(\'click\', $event)">{{ label }}<slot /><slot name="trailing" /></button>'
  },
  USelect: { props: ['modelValue'], template: '<select :value="modelValue" />' },
  UProgress: { template: '<div />' },
  UTooltip: { template: '<span><slot /></span>' },
  FeatureTooltip: { template: '<span><slot /></span>' },
  HelpTooltip: { template: '<span />' },
  CompanionTrigger: { template: '<span />' },
  ProBadge: { template: '<span data-pro-badge />' },
  ProcessTable: { props: ['readOnly'], template: '<div data-process-table :data-read-only="String(readOnly)" />' }
}

function seedConnectedSession(): void {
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
}

describe('Monitor Free 30s summary mode, ProBadge placement, and blurred Pro process details', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    useUpgradeDialog().close()
    useDockState().collapseDock()
  })

  it('places ProBadge at top-right on ActivityRail Monitor and Tunnels and lets Free users open Monitor dock', async () => {
    seedConnectedSession()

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
    await flushPromises()

    expect(useDockState().collapsed.value).toBe(false)
    expect(useDockState().tab.value).toBe('monitor')
    expect(notifyErrorMock).not.toHaveBeenCalled()
    w.unmount()
  })

  it('shows big 3 summary panels on Free with 30s polling and read-only ProcessTable, and unlocks full controls on Pro', async () => {
    seedConnectedSession()
    const monitor = useMonitorStore()
    const license = useLicenseStore()
    const upgrade = useUpgradeDialog()

    monitor.bySession['s1'] = {
      latest: {
        sessionId: 's1',
        timestamp: Date.now(),
        cpu: { aggregatePct: 24.5, perCorePct: [20, 29], coreCount: 2 },
        memory: { totalBytes: 8_000_000_000, usedBytes: 3_000_000_000, availableBytes: 5_000_000_000, buffersBytes: 200_000_000, cachedBytes: 800_000_000 },
        swap: { totalBytes: 0, usedBytes: 0 },
        disk: { totalBytes: 100_000_000_000, usedBytes: 40_000_000_000, availableBytes: 60_000_000_000 },
        processes: [],
        processTotalCount: 0,
        loadAvg: [0.42, 0.35, 0.28],
        uptimeSec: 86400
      },
      history: [{ timestamp: Date.now(), cpuPct: 24.5 }],
      status: 'started',
      statusMessage: null,
      paused: false,
      processQuery: '',
      processSortKey: 'cpuPct',
      processSortDir: 'desc'
    }

    const w = mount(MonitorPanel, { global: { stubs } })
    await flushPromises()

    expect(api.invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.monitorStart, { sessionId: 's1', intervalMs: 30_000 })
    expect(w.text()).toContain('Snapshot (30s)')
    expect(w.text()).toContain('CPU')
    expect(w.text()).toContain('Memory')
    expect(w.text()).toContain('Storage')
    expect(w.find('[data-monitor-free-interval]').exists()).toBe(true)
    expect(w.find('[data-monitor-pro-blur]').exists()).toBe(false)
    expect(w.find('[data-process-table]').attributes('data-read-only')).toBe('true')

    await w.find('[data-monitor-refresh]').trigger('click')
    await flushPromises()
    expect(api.invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.monitorRefresh, 's1')

    await w.find('[data-monitor-free-interval]').trigger('click')
    expect(upgrade.isOpen.value).toBe(true)
    expect(upgrade.feature.value).toBe('resource_monitor')

    upgrade.close()
    await w.find('[data-diagnose-spike]').trigger('click')
    await vi.dynamicImportSettled()
    expect(upgrade.isOpen.value).toBe(true)
    expect(upgrade.feature.value).toBe('resource_monitor')

    upgrade.close()
    license.status = { ...license.status, tier: 'personal', isPro: true }
    await flushPromises()
    expect(w.text()).toContain('Live')
    expect(w.find('[data-process-table]').attributes('data-read-only')).toBe('false')
    expect(w.find('[data-monitor-pro-blur]').exists()).toBe(false)
    expect(api.invoke).toHaveBeenLastCalledWith(INVOKE_CHANNELS.monitorStart, { sessionId: 's1', intervalMs: monitor.intervalMs })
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
    expect(api.invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.monitorStart, { sessionId: 's1', intervalMs: 30_000 })
    expect(api.onEvent).toHaveBeenCalledWith(EVENT_CHANNELS.monitorSample, expect.any(Function))
  })
})
