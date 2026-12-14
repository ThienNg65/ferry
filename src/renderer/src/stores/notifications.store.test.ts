import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { NOTIFICATION_HISTORY_LIMIT, useNotificationsStore } from './notifications.store'

describe('notifications store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-08T10:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('adds newest first', () => {
    const store = useNotificationsStore()
    store.add({ kind: 'success', title: 'A', unread: false })
    store.add({ kind: 'success', title: 'B', unread: false })
    expect(store.entries.map((e) => e.title)).toEqual(['B', 'A'])
    expect(store.entries.every((e) => e.count === 1)).toBe(true)
  })

  it('merges a repeat of the newest non-prompt entry', () => {
    const store = useNotificationsStore()
    store.add({ kind: 'error', title: 'Rename failed', description: 'x', unread: true })
    const first = store.entries[0].at
    vi.advanceTimersByTime(5000)
    store.add({ kind: 'error', title: 'Rename failed', description: 'y', unread: true })
    expect(store.entries).toHaveLength(1)
    expect(store.entries[0].count).toBe(2)
    expect(store.entries[0].description).toBe('y')
    expect(store.entries[0].at).toBe(first + 5000)
  })

  it('does not merge prompts', () => {
    const store = useNotificationsStore()
    store.add({ kind: 'prompt', title: 'Changed', unread: true })
    store.add({ kind: 'prompt', title: 'Changed', unread: true })
    expect(store.entries).toHaveLength(2)
  })

  it('does not merge when the repeat is not the newest entry', () => {
    const store = useNotificationsStore()
    store.add({ kind: 'success', title: 'A', unread: false })
    store.add({ kind: 'success', title: 'B', unread: false })
    store.add({ kind: 'success', title: 'A', unread: false })
    expect(store.entries).toHaveLength(3)
  })

  it('caps at 100', () => {
    const store = useNotificationsStore()
    for (let i = 0; i < NOTIFICATION_HISTORY_LIMIT + 1; i++) {
      store.add({ kind: 'success', title: `T${i}`, unread: false })
    }
    expect(store.entries).toHaveLength(100)
    expect(store.entries.some((e) => e.title === 'T0')).toBe(false)
    expect(store.entries[0].title).toBe('T100')
  })

  it('exposes unread getters and markAllRead', () => {
    const store = useNotificationsStore()
    store.add({ kind: 'success', title: 'A', unread: true })
    expect(store.unreadCount).toBe(1)
    expect(store.hasUnreadError).toBe(false)
    store.add({ kind: 'error', title: 'B', unread: true })
    expect(store.hasUnreadError).toBe(true)
    store.markAllRead()
    expect(store.unreadCount).toBe(0)
    expect(store.hasUnreadError).toBe(false)
  })

  it('keeps unread on merge if either is unread', () => {
    const store = useNotificationsStore()
    store.add({ kind: 'success', title: 'A', unread: false })
    store.add({ kind: 'success', title: 'A', unread: true })
    expect(store.entries).toHaveLength(1)
    expect(store.entries[0].unread).toBe(true)
  })

  it('clear empties entries', () => {
    const store = useNotificationsStore()
    store.add({ kind: 'success', title: 'A', unread: false })
    store.clear()
    expect(store.entries).toEqual([])
  })
})
