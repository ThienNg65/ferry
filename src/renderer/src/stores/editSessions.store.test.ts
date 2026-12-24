import { createPinia, setActivePinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import { EVENT_CHANNELS, type EditEvent } from '@shared/contract'
import { onEvent } from '../api'
import { useNotify } from '../composables/useNotify'
import { useEditSessionsStore } from './editSessions.store'

vi.mock('../api', () => ({ invoke: vi.fn(), onEvent: vi.fn(() => () => {}) }))
vi.mock('../composables/useNotify', () => ({ useNotify: vi.fn() }))

it('marks a remote-changed edit dirty until overwrite succeeds', () => {
  setActivePinia(createPinia())
  const notify = { success: vi.fn(), error: vi.fn(), warn: vi.fn(), prompt: vi.fn(), dismiss: vi.fn() }
  vi.mocked(useNotify).mockReturnValue(notify)
  const store = useEditSessionsStore()
  store.hydrated = true
  vi.mocked(onEvent).mockClear()
  store.ensureSubscription()
  const onEditEvent = vi.mocked(onEvent).mock.calls.find(([ch]) => ch === EVENT_CHANNELS.editEvent)![1]
  const edit = { editId: 'edit-2', sessionId: 'session-1', remotePath: '/srv/conflict.txt', localTempPath: 'conflict.txt' }
  const emit = (state: EditEvent['state']) => onEditEvent({ ...edit, state, ...(state === 'opened' ? { viaSudo: true } : {}) } satisfies EditEvent)

  emit('opened')
  expect(store.edits[0].conflict).toBe(false)
  expect(store.edits[0].viaSudo).toBe(true)
  emit('remote-changed')

  expect(store.edits[0].dirty).toBe(true)
  expect(store.edits[0].conflict).toBe(true)
  expect(notify.prompt).toHaveBeenCalledWith(
    'File changed on the server',
    'conflict.txt was modified remotely since you opened it.',
    expect.any(Array)
  )

  emit('reuploaded')

  expect(store.edits[0].dirty).toBe(false)
  expect(store.edits[0].conflict).toBe(false)
})

it('keeps an interrupted editor save unsaved and tells the user how to retry', () => {
  setActivePinia(createPinia())
  const notify = { success: vi.fn(), error: vi.fn(), warn: vi.fn(), prompt: vi.fn(), dismiss: vi.fn() }
  vi.mocked(useNotify).mockReturnValue(notify)
  const store = useEditSessionsStore()
  store.hydrated = true
  vi.mocked(onEvent).mockClear()
  store.ensureSubscription()
  const onEditEvent = vi.mocked(onEvent).mock.calls.find(([ch]) => ch === EVENT_CHANNELS.editEvent)![1]
  const edit = { editId: 'edit-1', sessionId: 'session-1', remotePath: '/srv/edit.txt', localTempPath: 'edit.txt' }
  const emit = (state: EditEvent['state'], error?: string) => onEditEvent({ ...edit, state, error } satisfies EditEvent)

  emit('opened')
  emit('upload-error', 'Upload stream closed before finishing')

  expect(store.edits[0].dirty).toBe(true)
  expect(notify.error).toHaveBeenCalledWith(
    'Re-upload failed',
    'edit.txt: Upload stream closed before finishing. Your changes are still local. Save the file again to retry.'
  )
  expect(notify.success).not.toHaveBeenCalled()

  emit('reuploading')
  emit('reuploaded')

  expect(store.edits[0].dirty).toBe(false)
  expect(notify.success).toHaveBeenCalledWith('Re-uploaded', 'edit.txt')
})

it('marks open edits sessionClosed and resets hydrated on sidecar:disconnected (P1-1)', () => {
  setActivePinia(createPinia())
  const notify = { success: vi.fn(), error: vi.fn(), warn: vi.fn(), prompt: vi.fn(), dismiss: vi.fn() }
  vi.mocked(useNotify).mockReturnValue(notify)
  const store = useEditSessionsStore()
  store.hydrated = true
  vi.mocked(onEvent).mockClear()
  store.ensureSubscription()
  const onEditEvent = vi.mocked(onEvent).mock.calls.find(([ch]) => ch === EVENT_CHANNELS.editEvent)![1]
  const onDisconnect = vi.mocked(onEvent).mock.calls.find(([ch]) => ch === EVENT_CHANNELS.sidecarDisconnected)![1]

  onEditEvent({
    editId: 'edit-3',
    sessionId: 'session-1',
    remotePath: '/srv/a.txt',
    localTempPath: 'a.txt',
    state: 'opened'
  } satisfies EditEvent)

  onDisconnect({ reason: 'crashed' })
  expect(store.edits[0].sessionClosed).toBe(true)
  expect(store.hydrated).toBe(false)
})

it('merges live edit:event state during hydrate() instead of clobbering it (P3-4)', async () => {
  const { invoke, onEvent: onEventMock } = await import('../api')
  const { INVOKE_CHANNELS } = await import('@shared/contract')
  setActivePinia(createPinia())
  const notify = { success: vi.fn(), error: vi.fn(), warn: vi.fn(), prompt: vi.fn(), dismiss: vi.fn() }
  vi.mocked(useNotify).mockReturnValue(notify)
  vi.mocked(onEventMock).mockClear()

  let resolveList!: (val: unknown) => void
  vi.mocked(invoke).mockImplementation((ch) => {
    if (ch === INVOKE_CHANNELS.editList) {
      return new Promise((r) => { resolveList = r })
    }
    return Promise.resolve(undefined)
  })

  const store = useEditSessionsStore()
  store.hydrated = true
  store.ensureSubscription()
  const onEditEvent = vi.mocked(onEventMock).mock.calls.find(([ch]) => ch === EVENT_CHANNELS.editEvent)![1]

  const hydratePromise = store.hydrate()

  // Live events arrive while edit:list IPC is in flight
  onEditEvent({
    editId: 'edit-live',
    sessionId: 's1',
    remotePath: '/srv/live.txt',
    localTempPath: '/tmp/live.txt',
    state: 'opened'
  } satisfies EditEvent)
  onEditEvent({
    editId: 'edit-snap',
    sessionId: 's1',
    remotePath: '/srv/snap.txt',
    localTempPath: '/tmp/snap.txt',
    state: 'remote-changed',
    conflictRevision: 2
  } satisfies EditEvent)

  resolveList([
    {
      editId: 'edit-snap',
      sessionId: 's1',
      remotePath: '/srv/snap.txt',
      localTempPath: '/tmp/snap.txt',
      dirty: false,
      sessionClosed: false,
      conflict: false
    }
  ])
  await hydratePromise

  expect(store.edits.map((e) => e.editId).sort()).toEqual(['edit-live', 'edit-snap'])
  const snap = store.edits.find((e) => e.editId === 'edit-snap')!
  expect(snap.conflict).toBe(true)
  expect(snap.conflictRevision).toBe(2)
})
