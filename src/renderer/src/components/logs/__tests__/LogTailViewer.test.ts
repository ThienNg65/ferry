// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useTailStreamsStore } from '../../../stores/tailStreams.store'
import LogTailViewer from '../LogTailViewer.vue'

vi.mock('../../../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api')>()
  return {
    ...actual,
    invoke: vi.fn().mockResolvedValue(undefined),
    onEvent: vi.fn(() => () => {})
  }
})

vi.mock('../../../composables/useNotify', () => ({
  useNotify: () => ({ success: vi.fn(), error: vi.fn(), prompt: vi.fn() })
}))

vi.mock('@tanstack/vue-virtual', () => ({
  useVirtualizer: (opts: { value: { count: number } }) => ({
    value: {
      getVirtualItems: () =>
        Array.from({ length: opts.value.count }, (_, index) => ({
          key: index,
          index,
          start: index * 22
        })),
      getTotalSize: () => opts.value.count * 22,
      measureElement: vi.fn(),
      measure: vi.fn(),
      scrollToIndex: vi.fn()
    }
  })
}))

const stubs = {
  UIcon: { props: ['name'], template: '<span />' },
  UTooltip: { template: '<div><slot /></div>' },
  UButton: {
    props: ['label'],
    emits: ['click'],
    template: '<button type="button" @click="$emit(\'click\', $event)">{{ label }}<slot /></button>'
  },
  FeatureTooltip: { template: '<div><slot /></div>' },
  CopyIcon: { template: '<span />' },
  LogSearchBar: {
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template: '<div><slot /></div>'
  },
  LogLineInspector: {
    props: ['lineNumber', 'text', 'level'],
    template: '<div data-inspector :data-level="level" :data-line-number="lineNumber">{{ text }}</div>'
  },
  LogRail: { template: '<div />' }
}

describe('LogTailViewer', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    vi.clearAllMocks()
  })

  it('toggles raw log format mode, resets active levelFilter, preserves search & inspector level, and keeps accurate line numbers across evictions', async () => {
    const store = useTailStreamsStore()
    store.linesMap = {
      't-1': ['2026-12-16 09:00:00 ERROR boom {"code":500}', '2026-12-16 09:00:01 INFO ok']
    }
    store.statusMap = { 't-1': 'streaming' }
    store.droppedCountMap = { 't-1': 5 }

    const wrapper = mount(LogTailViewer, {
      props: { tailId: 't-1', active: true },
      global: { stubs }
    })

    const hasExactBadge = (text: string) =>
      wrapper.findAll('span').some((s) => s.text().trim() === text)
    const gutterNumbers = () =>
      wrapper.findAll('[role="option"] > div > div:nth-child(2)').map((el) => el.text().trim())

    expect(wrapper.find('[aria-label="Filter by log level"]').exists()).toBe(true)
    expect(hasExactBadge('ERR')).toBe(true)
    expect(hasExactBadge('JSON')).toBe(true)
    expect(hasExactBadge('2026-12-16')).toBe(true)
    expect(gutterNumbers()).toEqual(['1', '2'])

    const errorsBtn = wrapper.findAll('[aria-label="Filter by log level"] button').find((b) => b.text().includes('Errors'))!
    await errorsBtn.trigger('click')
    await nextTick()
    expect(wrapper.findAll('[role="option"]')).toHaveLength(1)

    const rawBtn = wrapper.find('button[aria-label="Raw log format"]')
    expect(rawBtn.attributes('aria-pressed')).toBe('false')

    await rawBtn.trigger('click')
    await nextTick()

    expect(rawBtn.attributes('aria-pressed')).toBe('true')
    expect(localStorage.getItem('ferry:tail:rawFormat')).toBe('true')
    expect(wrapper.find('[aria-label="Filter by log level"]').exists()).toBe(false)
    expect(wrapper.findAll('[role="option"]')).toHaveLength(2)
    expect(hasExactBadge('ERR')).toBe(false)
    expect(hasExactBadge('JSON')).toBe(false)
    expect(hasExactBadge('2026-12-16')).toBe(false)
    expect(wrapper.text()).toContain('2026-12-16 09:00:00 ERROR boom {"code":500}')

    await wrapper.find('[role="option"] > div').trigger('click')
    await nextTick()
    expect(wrapper.find('[data-inspector]').attributes('data-level')).toBe('error')
    expect(wrapper.find('[data-inspector]').attributes('data-line-number')).toBe('1')

    vi.useFakeTimers()
    try {
      const searchBar = wrapper.findComponent(stubs.LogSearchBar)
      searchBar.vm.$emit('update:modelValue', 'boom')
      await nextTick()
      vi.advanceTimersByTime(200)
      await nextTick()
      const marks = wrapper.findAll('mark')
      expect(marks.some((m) => m.text() === 'boom')).toBe(true)
    } finally {
      vi.useRealTimers()
    }

    store.linesMap = {
      't-1': ['2026-12-16 09:00:01 INFO ok', '2026-12-16 09:00:02 WARN disk']
    }
    store.droppedCountMap = { 't-1': 6 }
    await nextTick()
    expect(gutterNumbers()).toEqual(['1', '2'])

    await rawBtn.trigger('click')
    await nextTick()

    expect(rawBtn.attributes('aria-pressed')).toBe('false')
    expect(localStorage.getItem('ferry:tail:rawFormat')).toBe('false')
    expect(wrapper.find('[aria-label="Filter by log level"]').exists()).toBe(true)
    expect(hasExactBadge('WRN')).toBe(true)
    wrapper.unmount()
  })
})
