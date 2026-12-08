// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import NotificationBell from '../NotificationBell.vue'
import { useNotificationsStore } from '../../../stores/notifications.store'

const popoverStub = {
  props: ['open'],
  emits: ['update:open'],
  template:
    '<div><span data-trigger @click="$emit(\'update:open\', !open)"><slot /></span><div v-if="open" data-panel><slot name="content" /></div></div>'
}

function mountBell() {
  return mount(NotificationBell, {
    props: { side: 'top' },
    global: { stubs: { UIcon: true, UPopover: popoverStub } }
  })
}

describe('NotificationBell', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('shows no dot when nothing is unread', () => {
    const w = mountBell()
    expect(w.find('[data-unread]').exists()).toBe(false)
    expect(w.get('button').attributes('aria-label')).toBe('Notifications')
  })

  it('shows an accent dot for unread successes and a red dot for unread errors', async () => {
    const store = useNotificationsStore()
    const w = mountBell()
    store.add({ kind: 'success', title: 'Done', unread: true })
    await nextTick()
    expect(w.get('[data-unread]').attributes('data-unread')).toBe('info')
    store.add({ kind: 'error', title: 'Boom', unread: true })
    await nextTick()
    expect(w.get('[data-unread]').attributes('data-unread')).toBe('error')
    expect(w.get('button').attributes('aria-label')).toBe('Notifications, 2 unread')
  })

  it('opening the panel marks all read', async () => {
    const store = useNotificationsStore()
    store.add({ kind: 'error', title: 'Boom', unread: true })
    const w = mountBell()
    await w.get('[data-trigger]').trigger('click')
    await nextTick()
    expect(store.unreadCount).toBe(0)
  })

  it('entries arriving while open stay read', async () => {
    const store = useNotificationsStore()
    const w = mountBell()
    await w.get('[data-trigger]').trigger('click')
    store.add({ kind: 'error', title: 'Late', unread: true })
    await nextTick()
    await nextTick()
    expect(store.unreadCount).toBe(0)
  })

  it('renders title, description, count and an action button', async () => {
    const store = useNotificationsStore()
    const onClick = vi.fn()
    store.add({ kind: 'error', title: 'Transfers failed', description: 'first', unread: true, action: { label: 'Show', onClick } })
    store.add({ kind: 'error', title: 'Transfers failed', description: 'latest', unread: true, action: { label: 'Show', onClick } })
    const w = mountBell()
    await w.get('[data-trigger]').trigger('click')
    const text = w.get('[data-panel]').text()
    expect(text).toContain('Transfers failed')
    expect(text).toContain('latest')
    expect(text).toContain('×2')
    await w.get('[data-notification-action]').trigger('click')
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('closes the panel after an entry action runs', async () => {
    const store = useNotificationsStore()
    store.add({ kind: 'error', title: 'Transfers failed', unread: true, action: { label: 'Show', onClick: vi.fn() } })
    const w = mountBell()
    await w.get('[data-trigger]').trigger('click')
    await w.get('[data-notification-action]').trigger('click')
    await nextTick()
    expect(w.find('[data-panel]').exists()).toBe(false)
  })

  it('Clear all empties the list and shows the empty state', async () => {
    const store = useNotificationsStore()
    store.add({ kind: 'success', title: 'Saved', unread: false })
    const w = mountBell()
    await w.get('[data-trigger]').trigger('click')
    await w.get('[data-clear-notifications]').trigger('click')
    expect(store.entries).toHaveLength(0)
    expect(w.get('[data-panel]').text()).toContain('No notifications yet')
  })
})
