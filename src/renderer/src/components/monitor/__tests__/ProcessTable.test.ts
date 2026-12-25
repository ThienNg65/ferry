// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { computed } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { INVOKE_CHANNELS, type MonitorProcessSample } from '@shared/contract'
import * as api from '../../../api'
import { useSessionsStore } from '../../../stores/sessions.store'
import { useSitesStore } from '../../../stores/sites.store'
import { useMonitorStore } from '../../../stores/monitor.store'
import { useLicenseStore } from '../../../stores/license.store'
import { useUpgradeDialog } from '../../../composables/useUpgradeDialog'
import ProcessTable from '../ProcessTable.vue'

const confirmMock = vi.fn(async (opts: { action?: () => Promise<void> }) => {
  await opts.action?.()
  return true
})
const notifySuccessMock = vi.fn()
const notifyErrorMock = vi.fn()

vi.mock('@tanstack/vue-virtual', () => ({
  useVirtualizer: (optsRef: { value: { count: number; getItemKey: (i: number) => string | number } }) =>
    computed(() => ({
      getVirtualItems: () =>
        Array.from({ length: optsRef.value.count }, (_, index) => ({
          index,
          start: index * 32,
          key: optsRef.value.getItemKey(index)
        })),
      getTotalSize: () => optsRef.value.count * 32,
      scrollToIndex: vi.fn()
    }))
}))

vi.mock('@nuxt/ui/components/ContextMenu.vue', () => ({
  default: { props: ['items'], template: '<div data-context-menu><slot /></div>' }
}))

vi.mock('@nuxt/ui/components/DropdownMenu.vue', () => ({
  default: { props: ['items'], template: '<div data-dropdown-menu><slot /></div>' }
}))

vi.mock('../../../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api')>()
  return {
    ...actual,
    invoke: vi.fn(async () => undefined),
    onEvent: vi.fn(() => () => {})
  }
})

vi.mock('../../../composables/useConfirm', () => ({
  useConfirm: () => confirmMock
}))

vi.mock('../../../composables/useNotify', () => ({
  useNotify: () => ({ success: notifySuccessMock, error: notifyErrorMock, prompt: vi.fn() })
}))

const stubs = {
  UIcon: { template: '<span />' },
  UTooltip: { template: '<span><slot /></span>' },
  CopyIcon: { template: '<span />' },
  UInput: {
    props: ['modelValue', 'placeholder', 'ariaLabel'],
    emits: ['update:modelValue'],
    template:
      '<input :value="modelValue" :placeholder="placeholder" @input="$emit(\'update:modelValue\', $event.target.value)" />'
  },
  UButton: {
    props: ['label', 'disabled', 'ariaLabel'],
    emits: ['click'],
    template:
      '<button type="button" :disabled="disabled" :aria-label="ariaLabel" @click="$emit(\'click\', $event)">{{ label }}<slot /></button>'
  },
  UModal: {
    props: ['open', 'title'],
    emits: ['update:open'],
    template: '<div v-if="open" role="dialog" data-inspect-modal><h2>{{ title }}</h2><slot name="body" /><slot name="footer" /></div>'
  }
}

const SAMPLE_PROCESSES: MonitorProcessSample[] = [
  { pid: 101, user: 'www-data', name: 'nginx', cmdline: 'nginx: worker process', cpuPct: 12.4, memPct: 4.1, rssBytes: 168_000_000 },
  { pid: 202, user: 'postgres', name: 'postgres', cmdline: 'postgres: main cluster', cpuPct: 8.7, memPct: 14.2, rssBytes: 584_000_000 },
  { pid: 303, user: 'deploy', name: 'node', cmdline: '/usr/bin/node /srv/api/server.js', cpuPct: 6.3, memPct: 9.8, rssBytes: 402_000_000 },
  { pid: 404, user: 'redis', name: 'redis-server', cmdline: 'redis-server *:6379', cpuPct: 2.1, memPct: 3.4, rssBytes: 140_000_000 },
  { pid: 1, user: 'root', name: 'sshd', cmdline: 'sshd: /usr/sbin/sshd -D', cpuPct: 0.9, memPct: 1.2, rssBytes: 49_000_000 },
  { pid: 606, user: 'root', name: 'cron', cmdline: '/usr/sbin/cron -f', cpuPct: 0.1, memPct: 0.2, rssBytes: 8_000_000 }
]

function seed(options: { isPro: boolean; prod?: boolean }): void {
  const license = useLicenseStore()
  license.status = { ...license.status, tier: options.isPro ? 'personal' : 'free', isPro: options.isPro }

  const sites = useSitesStore()
  sites.sites = options.prod
    ? [
        {
          id: 'site-1',
          name: 'prod-web',
          host: 'prod.example.com',
          port: 22,
          username: 'root',
          authMethod: 'password',
          hasPassword: true,
          hasPassphrase: false,
          environment: 'prod'
        } as never
      ]
    : []

  const sessions = useSessionsStore()
  sessions.tabs = [
    {
      tabId: 'tab-1',
      sessionId: 's1',
      siteId: options.prod ? 'site-1' : null,
      label: options.prod ? 'prod-web' : 'srv',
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

  const monitor = useMonitorStore()
  monitor.bySession['s1'] = {
    latest: {
      sessionId: 's1',
      timestamp: Date.now(),
      cpu: { aggregatePct: 30, perCorePct: [30], coreCount: 1 },
      memory: { totalBytes: 4_000_000_000, usedBytes: 1_500_000_000, availableBytes: 2_500_000_000, buffersBytes: 0, cachedBytes: 0 },
      swap: { totalBytes: 0, usedBytes: 0 },
      disk: null,
      processes: SAMPLE_PROCESSES,
      processTotalCount: 6,
      loadAvg: [0.5, 0.4, 0.3],
      uptimeSec: 3600
    },
    history: [],
    status: 'started',
    statusMessage: null,
    paused: false,
    processQuery: '',
    processSortKey: 'cpuPct',
    processSortDir: 'desc'
  }
}

describe('ProcessTable', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    useUpgradeDialog().close()
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn(async () => {}) }
    })
  })

  it('caps Free read-only mode to 5 rows with a single upgrade CTA and valid ARIA grid', async () => {
    seed({ isPro: false })
    const w = mount(ProcessTable, { props: { readOnly: true }, global: { stubs } })

    expect(w.find('[role="grid"]').exists()).toBe(true)
    expect(w.findAll('[role="row"][data-process-row]')).toHaveLength(5)
    expect(w.text()).toContain('www-data')
    expect(w.text()).not.toContain('cron')
    expect(w.find('input').exists()).toBe(false)
    expect(w.find('[data-process-sigterm]').exists()).toBe(false)
    expect(w.find('[data-process-sigkill]').exists()).toBe(false)
    expect(w.findAll('[data-monitor-upgrade-btn]')).toHaveLength(1)

    await w.find('[data-monitor-upgrade-btn]').trigger('click')
    expect(useUpgradeDialog().isOpen.value).toBe(true)
    expect(useUpgradeDialog().feature.value).toBe('resource_monitor')
    w.unmount()
  })

  it('supports ARIA columnheader sorting, deduplicated args, persisted filter across remount, keyboard nav, and empty-state clear', async () => {
    seed({ isPro: true })
    const w = mount(ProcessTable, { props: { readOnly: false }, global: { stubs } })

    const headers = w.findAll('[role="columnheader"]')
    expect(headers.find((h) => h.text().includes('CPU%'))?.attributes('aria-sort')).toBe('descending')
    expect(w.findAll('[role="columnheader"] button[aria-sort]')).toHaveLength(0)

    const rows = w.findAll('[role="row"][data-process-row]')
    expect(rows).toHaveLength(6)
    expect(rows[0].text()).toContain('nginx')
    expect(rows[0].text()).not.toContain('nginx nginx:')

    await w.findAll('button').find((b) => b.text().includes('MEM%'))!.trigger('click')
    expect(w.findAll('[role="row"][data-process-row]')[0].text()).toContain('202')

    await w.find('input').setValue('deploy')
    expect(w.findAll('[role="row"][data-process-row]')).toHaveLength(1)

    await w.find('[role="row"][data-process-row]').trigger('keydown', { key: 'Enter' })
    expect(w.find('[data-inspect-modal]').exists()).toBe(true)
    expect(w.find('[data-inspect-modal]').text()).toContain('/usr/bin/node /srv/api/server.js')

    await w.find('[data-process-copy-pid]').trigger('click')
    await flushPromises()
    expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith('303')

    await w.find('[data-process-copy-cmd]').trigger('click')
    await flushPromises()
    expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith('/usr/bin/node /srv/api/server.js')

    w.unmount()

    const w2 = mount(ProcessTable, { props: { readOnly: false }, global: { stubs } })
    expect(w2.findAll('[role="row"][data-process-row]')).toHaveLength(1)
    expect(w2.find('input').element.value).toBe('deploy')

    await w2.find('input').setValue('does-not-exist-xyz')
    expect(w2.find('[data-process-clear-filter]').exists()).toBe(true)
    await w2.find('[data-process-clear-filter]').trigger('click')
    expect(w2.findAll('[role="row"][data-process-row]')).toHaveLength(6)

    await w2.findAll('[role="row"][data-process-row]')[0].trigger('keydown', { key: 'ArrowDown' })
    expect(w2.findAll('[role="row"][data-process-row]')[1].attributes('aria-selected')).toBe('true')
    await w2.find('[role="grid"]').trigger('keydown', { key: 'Escape' })
    expect(w2.findAll('[role="row"][data-process-row]')[1].attributes('aria-selected')).toBe('false')
    w2.unmount()
  })

  it('confirms SIGTERM/SIGKILL with prod & critical warnings, sudo copy action, and handles NOT_FOUND gracefully', async () => {
    seed({ isPro: true, prod: true })
    const w = mount(ProcessTable, { props: { readOnly: false }, global: { stubs } })

    await w.find('[data-process-sigterm]').trigger('click')
    await flushPromises()

    expect(confirmMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: 'Stop PID 101?',
        confirmLabel: 'Graceful Stop (SIGTERM)',
        confirmColor: 'warning',
        destructive: true,
        secondaryLabel: 'Copy sudo kill',
        prodWarning: expect.stringContaining('prod-web'),
        items: ['PID: 101 · User: www-data', 'Command: nginx: worker process']
      })
    )
    expect(api.invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.monitorKillProcess, {
      sessionId: 's1',
      pid: 101,
      signal: 'TERM'
    })

    const sshdRow = w.find('[data-process-row="1"]')
    await sshdRow.find('[data-process-sigkill]').trigger('click')
    await flushPromises()
    expect(confirmMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        body: expect.stringContaining('terminate your SSH session')
      })
    )

    vi.mocked(api.invoke).mockRejectedValueOnce(new api.IpcError('NOT_FOUND', 'Process 101 no longer exists.'))
    await w.find('[data-process-sigkill]').trigger('click')
    await flushPromises()
    expect(notifySuccessMock).toHaveBeenCalledWith(
      'Process already exited',
      'PID 101 is no longer running. List refreshed.'
    )

    vi.mocked(api.invoke).mockClear()
    confirmMock.mockResolvedValueOnce(false)
    await w.find('[data-process-sigkill]').trigger('click')
    await flushPromises()
    expect(api.invoke).not.toHaveBeenCalled()
    w.unmount()
  })
})
