// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useGlobalActivity } from './useGlobalActivity'
import { useIpcActivityStore } from '../stores/ipcActivity.store'
import { useSessionsStore } from '../stores/sessions.store'
import { formatBytes } from '../utils/format'

describe('useGlobalActivity staging drop', () => {
  beforeEach(() => {
    ;(window as unknown as { api: unknown }).api = {
      invoke: vi.fn().mockResolvedValue({}),
      on: vi.fn(() => () => {})
    }
    setActivePinia(createPinia())
  })

  it('labels staging before everything else', () => {
    const sessions = useSessionsStore()
    sessions.tabs[0].connecting = true
    const activity = useIpcActivityStore()
    const { isBusy, label } = useGlobalActivity()
    activity.beginStagingDrop(1258291200)
    expect(isBusy.value).toBe(true)
    expect(label.value).toBe('Preparing dropped files… (' + formatBytes(1258291200) + ')')
  })

  it('endStagingDrop clears it', () => {
    const activity = useIpcActivityStore()
    const { isBusy } = useGlobalActivity()
    const token = activity.beginStagingDrop(100)
    expect(isBusy.value).toBe(true)
    activity.endStagingDrop(token)
    expect(isBusy.value).toBe(false)
  })

  it('stays busy until every concurrent staging drop has ended', () => {
    const activity = useIpcActivityStore()
    const { isBusy, label } = useGlobalActivity()
    const first = activity.beginStagingDrop(1000)
    const second = activity.beginStagingDrop(2000)
    activity.endStagingDrop(first)
    expect(isBusy.value).toBe(true)
    expect(label.value).toBe('Preparing dropped files… (' + formatBytes(2000) + ')')
    activity.endStagingDrop(second)
    expect(isBusy.value).toBe(false)
  })
})
