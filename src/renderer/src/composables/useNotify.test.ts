// @vitest-environment happy-dom
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { NOTIFY_LIVE_REGION_ID, useNotify } from './useNotify'
import { useNotificationsStore } from '../stores/notifications.store'
import { copiedKey, copyConfirmation } from './useCopyConfirmation'

const toastMock = { add: vi.fn(() => ({ id: 'x' })), remove: vi.fn() }

describe('useNotify', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    toastMock.add.mockClear()
    toastMock.remove.mockClear()
    vi.stubGlobal('useToast', () => toastMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    delete (document as unknown as { ariaNotify?: unknown }).ariaNotify
    document.body.innerHTML = ''
  })

  it('success shows no toast and logs a read entry', () => {
    useNotify().success('Saved')
    expect(toastMock.add).not.toHaveBeenCalled()
    expect(useNotificationsStore().entries[0]).toMatchObject({ kind: 'success', title: 'Saved', unread: false })
  })

  it('success with log:false records nothing', () => {
    useNotify().success('Copied', undefined, { log: false })
    expect(toastMock.add).not.toHaveBeenCalled()
    expect(useNotificationsStore().entries).toHaveLength(0)
  })

  it('success with unread:true logs an unread entry', () => {
    useNotify().success('Done', undefined, { unread: true })
    expect(useNotificationsStore().entries[0].unread).toBe(true)
  })

  it('error shows a persistent toast with a stable id and logs an unread entry', () => {
    useNotify().error('Rename failed', 'x')
    expect(toastMock.add).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'notify:error:Rename failed', color: 'error', duration: 0 })
    )
    expect(useNotificationsStore().entries[0]).toMatchObject({ kind: 'error', unread: true })
  })

  it('error with toast:false logs an unread entry without showing a toast', () => {
    useNotify().error('Connection lost', 'site: dropped', { toast: false })
    expect(toastMock.add).not.toHaveBeenCalled()
    expect(useNotificationsStore().entries[0]).toMatchObject({ kind: 'error', title: 'Connection lost', unread: true })
  })

  it('dismiss removes the matching error toast id', () => {
    useNotify().dismiss('Connection lost')
    expect(toastMock.remove).toHaveBeenCalledWith('notify:error:Connection lost')
  })

  it('error with action adds it to the toast actions and the entry', () => {
    const onClick = vi.fn()
    useNotify().error('Transfers failed', 'x', { action: { label: 'Show', onClick } })
    const call = toastMock.add.mock.calls[0] as unknown as [{ actions: Array<{ label: string }> }]
    expect(call[0].actions.map((a) => a.label)).toEqual(['Copy', 'Show'])
    expect(useNotificationsStore().entries[0].action?.label).toBe('Show')
  })

  it('transient error auto-dismisses and is not logged', () => {
    useNotify().error('Nothing to copy', undefined, { transient: true })
    expect(toastMock.add).toHaveBeenCalledWith(expect.objectContaining({ duration: 5000, color: 'error' }))
    expect(useNotificationsStore().entries).toHaveLength(0)
  })

  it('repeated error merges', () => {
    const notify = useNotify()
    notify.error('Rename failed', 'a')
    notify.error('Rename failed', 'b')
    const ids = toastMock.add.mock.calls.map((c) => (c as unknown as [{ id: string }])[0].id)
    expect(ids[0]).toBe(ids[1])
    const store = useNotificationsStore()
    expect(store.entries).toHaveLength(1)
    expect(store.entries[0]).toMatchObject({ count: 2, description: 'b' })
  })

  it('prompt keeps a unique id per call and logs an unread prompt entry', () => {
    const notify = useNotify()
    notify.prompt('Changed', 'x', [{ label: 'Overwrite', onClick: vi.fn() }])
    notify.prompt('Changed', 'x', [{ label: 'Overwrite', onClick: vi.fn() }])
    const calls = toastMock.add.mock.calls as unknown as Array<[{ id?: string }]>
    expect(calls[0][0].id).toBeUndefined()
    expect(calls[1][0].id).toBeUndefined()
    const store = useNotificationsStore()
    expect(store.entries).toHaveLength(2)
    expect(store.entries[0]).toMatchObject({ kind: 'prompt', unread: true })
  })

  it('success is announced politely through ariaNotify', () => {
    const ariaNotify = vi.fn()
    ;(document as unknown as { ariaNotify: unknown }).ariaNotify = ariaNotify
    useNotify().success('Saved', 'x')
    expect(ariaNotify).toHaveBeenCalledWith('Saved. x')
  })

  it('success falls back to the live region', () => {
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 0
    })
    const el = document.createElement('div')
    el.id = NOTIFY_LIVE_REGION_ID
    document.body.appendChild(el)
    useNotify().success('Saved', 'x')
    expect(el.textContent).toBe('Saved. x')
  })

  it('repeating the same live-region text still changes it', () => {
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 0
    })
    const el = document.createElement('div')
    el.id = NOTIFY_LIVE_REGION_ID
    document.body.appendChild(el)
    const notify = useNotify()
    notify.success('Pasted', 'same')
    const first = el.textContent
    notify.success('Pasted', 'same')
    expect(el.textContent).not.toBe(first)
  })

  it('success with log:false and copyKey flashes the icon instead of the chip', () => {
    copyConfirmation.visible = false
    useNotify().success('Path copied', undefined, { log: false, copyKey: 'k1' })
    expect(copiedKey.value).toBe('k1')
    expect(copyConfirmation.visible).toBe(false)
  })

  it('success with log:false shows the copy confirmation', () => {
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 0
    })
    useNotify().success('Path copied', '/srv/x', { log: false })
    expect(copyConfirmation.visible).toBe(true)
    expect(copyConfirmation.message.trim()).toBe('Path copied')
    expect(toastMock.add).not.toHaveBeenCalled()
  })

  it('warn shows a transient warning toast and announces it', () => {
    const ariaNotify = vi.fn()
    ;(document as unknown as { ariaNotify: unknown }).ariaNotify = ariaNotify
    useNotify().warn('Folder not found on remote — Sync Browsing paused', '/var/www/missing')
    expect(toastMock.add).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'notify:warn:Folder not found on remote — Sync Browsing paused',
        color: 'warning',
        duration: 5000
      })
    )
    expect(ariaNotify).toHaveBeenCalledWith(
      'Folder not found on remote — Sync Browsing paused. /var/www/missing'
    )
  })
})
