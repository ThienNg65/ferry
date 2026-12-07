// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EVENT_CHANNELS, INVOKE_CHANNELS } from '@shared/contract'
import * as api from '../../../api'
import { useSessionsStore } from '../../../stores/sessions.store'
import { useTailStreamsStore } from '../../../stores/tailStreams.store'
import { useTailLimitDialog } from '../../../composables/useTailLimitDialog'
import { useUpgradeDialog } from '../../../composables/useUpgradeDialog'
import TailLimitDialog from '../TailLimitDialog.vue'

const eventHandlers = new Map<string, Set<(payload: unknown) => void>>()

vi.mock('../../../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api')>()
  return {
    IpcError: actual.IpcError,
    invoke: vi.fn(),
    onEvent: vi.fn((channel: string, cb: (payload: unknown) => void) => {
      let set = eventHandlers.get(channel)
      if (!set) {
        set = new Set()
        eventHandlers.set(channel, set)
      }
      set.add(cb)
      return () => set?.delete(cb)
    })
  }
})

vi.mock('../../../composables/useNotify', () => ({
  useNotify: () => ({ success: vi.fn(), error: vi.fn(), prompt: vi.fn() })
}))

const stubs = {
  UModal: {
    props: ['open', 'title', 'description'],
    emits: ['update:open'],
    template: '<div v-if="open" data-tail-limit-modal><h2>{{ title }}</h2><slot name="body" /><slot name="footer" /></div>'
  },
  UButton: {
    props: ['disabled', 'loading'],
    emits: ['click'],
    template: '<button type="button" :disabled="disabled || loading" @click="$emit(\'click\', $event)"><slot /></button>'
  }
}

function emitEvent(channel: string, payload: unknown): void {
  for (const cb of eventHandlers.get(channel) ?? []) cb(payload)
}

describe('TailLimitDialog', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    eventHandlers.clear()
    vi.clearAllMocks()
    useTailLimitDialog().close()
    useUpgradeDialog().close()
  })

  it('stops a single row (keeping tab & lines), enables Open this log, and retries open()', async () => {
    let seq = 0
    vi.mocked(api.invoke).mockImplementation(async (channel) => {
      if (channel === INVOKE_CHANNELS.tailStart) {
        seq += 1
        return { tailId: `t-${seq}` }
      }
      return undefined
    })

    const sessions = useSessionsStore()
    sessions.tabs = [
      {
        tabId: 'tab-1',
        sessionId: 's1',
        siteId: null,
        label: 'prod-1',
        hostLabel: 'u@prod-1',
        status: 'connected',
        statusMessage: '',
        connecting: false,
        progressMessages: [],
        connectPromise: null,
        hadConnected: true,
        pendingHostKeyMismatch: null
      }
    ]

    const tails = useTailStreamsStore()
    await tails.open('s1', '/var/log/a.log')
    await tails.open('s1', '/var/log/b.log')
    await tails.open('s1', '/var/log/c.log')
    emitEvent(EVENT_CHANNELS.tailLine, { tailId: 't-1', line: 'preserved-line' })
    await new Promise((r) => setTimeout(r, 70))

    // Try opening a 4th log on the same site.
    await tails.open('s1', '/var/log/d.log')
    const dialog = useTailLimitDialog()
    expect(dialog.isOpen.value).toBe(true)

    const wrapper = mount(TailLimitDialog, { global: { stubs } })
    expect(wrapper.findAll('[data-live-tail-row]')).toHaveLength(3)
    // All live logs are on s1, so "Stop all on other sites & open" is hidden.
    expect(wrapper.text()).not.toContain('Stop all on other sites')

    const openBtn = wrapper.findAll('button').find((b) => b.text().includes('Open this log'))!
    expect((openBtn.element as HTMLButtonElement).disabled).toBe(true)

    // Stop the first row.
    const firstRowStop = wrapper.find('[data-live-tail-row="t-1"] button')
    await firstRowStop.trigger('click')
    await flushPromises()

    expect(api.invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.tailStop, 't-1')
    expect(tails.linesMap['t-1']).toEqual(['preserved-line'])
    expect(tails.statusMap['t-1']).toBe('ended')
    expect(wrapper.findAll('[data-live-tail-row]')).toHaveLength(2)
    expect((openBtn.element as HTMLButtonElement).disabled).toBe(false)

    await openBtn.trigger('click')
    await flushPromises()

    expect(dialog.isOpen.value).toBe(false)
    expect(tails.tabs.some((t) => t.remotePath === '/var/log/d.log')).toBe(true)
    wrapper.unmount()
  })

  it('awaits all tail:stop calls on Stop all on other sites & open before retrying tail:start', async () => {
    const order: string[] = []
    let seq = 0
    let resolveStop1!: () => void
    let resolveStop2!: () => void
    vi.mocked(api.invoke).mockImplementation((channel, arg) => {
      if (channel === INVOKE_CHANNELS.tailStart) {
        seq += 1
        order.push(`start:${(arg as { remotePath: string }).remotePath}`)
        return Promise.resolve({ tailId: `t-${seq}` })
      }
      if (channel === INVOKE_CHANNELS.tailStop) {
        order.push(`stop-begin:${arg}`)
        return new Promise<void>((resolve) => {
          if (arg === 't-1') resolveStop1 = () => { order.push('stop-done:t-1'); resolve() }
          else resolveStop2 = () => { order.push('stop-done:t-2'); resolve() }
        })
      }
      return Promise.resolve(undefined)
    })

    const tails = useTailStreamsStore()
    await tails.open('s1', '/var/log/1.log')
    await tails.open('s1', '/var/log/2.log')
    await tails.open('s2', '/var/log/3.log')
    await tails.open('s2', '/var/log/4.log')

    const wrapper = mount(TailLimitDialog, { global: { stubs } })
    const stopOthersBtn = wrapper.findAll('button').find((b) => b.text().includes('Stop all on other sites'))!
    expect(stopOthersBtn).toBeDefined()

    const clickPromise = stopOthersBtn.trigger('click')
    await flushPromises()
    // tail:start must NOT run before the stops resolve.
    expect(order.filter((x) => x.startsWith('start:'))).toHaveLength(3)

    resolveStop1()
    await flushPromises()
    expect(order.filter((x) => x.startsWith('start:'))).toHaveLength(3)

    resolveStop2()
    await clickPromise
    await flushPromises()

    expect(order).toEqual([
      'start:/var/log/1.log',
      'start:/var/log/2.log',
      'start:/var/log/3.log',
      'stop-begin:t-1',
      'stop-begin:t-2',
      'stop-done:t-1',
      'stop-done:t-2',
      'start:/var/log/4.log'
    ])
    wrapper.unmount()
  })

  it('opens UpgradeProDialog(log_tail) when Unlock Pro is clicked', async () => {
    const tails = useTailStreamsStore()
    vi.mocked(api.invoke).mockResolvedValueOnce({ tailId: 't-1' }).mockResolvedValueOnce({ tailId: 't-2' }).mockResolvedValueOnce({ tailId: 't-3' })
    await tails.open('s1', '/a')
    await tails.open('s1', '/b')
    await tails.open('s1', '/c')
    await tails.open('s1', '/d')

    const wrapper = mount(TailLimitDialog, { global: { stubs } })
    const proBtn = wrapper.findAll('button').find((b) => b.text().includes('Unlock Pro'))!
    await proBtn.trigger('click')

    expect(useTailLimitDialog().isOpen.value).toBe(false)
    expect(useUpgradeDialog().isOpen.value).toBe(true)
    expect(useUpgradeDialog().feature.value).toBe('log_tail')
    wrapper.unmount()
  })

  it('surfaces sidecarMessage on renderer/sidecar drift instead of claiming Slot freed', () => {
    const dialog = useTailLimitDialog()
    dialog.open({ kind: 'open', sessionId: 's1', remotePath: '/var/log/x.log' }, '3 of 3 free live logs are running.')

    const wrapper = mount(TailLimitDialog, { global: { stubs } })
    expect(wrapper.find('[data-tail-limit-sidecar-msg]').text()).toContain('3 of 3 free live logs are running.')
    expect(wrapper.text()).not.toContain('Slot freed, ready to open.')
    wrapper.unmount()
  })
})
