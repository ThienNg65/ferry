// @vitest-environment happy-dom
import { computed } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { INVOKE_CHANNELS, type FileEntry } from '@shared/contract'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { invoke, IpcError } from '../../../api'
import { useBookmarksStore } from '../../../stores/bookmarks.store'
import { useLocalFsStore } from '../../../stores/localFs.store'
import { useRemoteFsStore } from '../../../stores/remoteFs.store'
import { useSessionsStore } from '../../../stores/sessions.store'
import FileList from '../FileList.vue'
import FilePane from '../FilePane.vue'
import FileRow from '../FileRow.vue'

const notifyError = vi.hoisted(() => vi.fn())
vi.mock('../../../composables/useConfirm', () => ({ useConfirm: () => vi.fn() }))
vi.mock('../../../composables/useNotify', () => ({
  useNotify: () => ({ success: vi.fn(), error: notifyError, prompt: vi.fn() })
}))
vi.mock('../../../api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../api')>(),
  invoke: vi.fn(),
  invokeQuiet: vi.fn(),
  onEvent: vi.fn(() => () => {})
}))
vi.mock('@nuxt/ui/components/Checkbox.vue', () => ({ default: { template: '<input type="checkbox" />' } }))
vi.mock('../FileToolbar.vue', () => ({ default: { template: '<div />' } }))
vi.mock('../PathBreadcrumb.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@nuxt/ui/components/ContextMenu.vue', () => ({
  default: { name: 'ContextMenu', props: ['items', 'content'], emits: ['update:open'], template: '<div><slot /></div>' }
}))
vi.mock('@tanstack/vue-virtual', () => ({
  useVirtualizer: (opts: { value: { count: number; getItemKey: (i: number) => string } }) =>
    computed(() => ({
      getVirtualItems: () =>
        Array.from({ length: opts.value.count }, (_, index) => ({ index, key: opts.value.getItemKey(index), start: index * 34 })),
      getTotalSize: () => opts.value.count * 34,
      measureElement: () => {},
      scrollToIndex: () => {}
    }))
}))

const stubs = {
  UButton: { template: '<button><slot /></button>' },
  UDropdownMenu: { template: '<div><slot /></div>' },
  UTooltip: { template: '<div><slot /></div>' },
  UInput: { template: '<input />' },
  UBadge: { template: '<span><slot /></span>' },
  UIcon: true,
  UProgress: true,
  USkeleton: true,
  UPopover: true,
  UModal: true
}

const file = (dir: string, name: string): FileEntry => ({
  name, path: `${dir}/${name}`, isDir: false, isSymlink: false, size: 1, modifiedAt: null
})
const names = ['a.txt', 'b.txt', 'c.txt', 'd.txt']
const remoteEntries = names.map((name) => file('/remote', name))
const remoteFolder: FileEntry = { ...file('/remote', 'sub'), isDir: true }
const localFolder: FileEntry = { ...file('/local', 'inbox'), isDir: true }

let wrappers: VueWrapper[] = []
let enqueueFailsOn = 0

function enqueued(): string[] {
  return vi.mocked(invoke).mock.calls
    .filter(([channel]) => channel === INVOKE_CHANNELS.transferEnqueue)
    .map(([, request]) => (request as { remotePath: string }).remotePath)
}

function mountPane(side: 'local' | 'remote'): VueWrapper {
  const wrapper = mount(FilePane, { props: { side }, global: { stubs } })
  wrappers.push(wrapper)
  return wrapper
}

function row(pane: VueWrapper, name: string) {
  return pane.findAllComponents(FileRow).find((item) => item.props('entry').name === name)!
}

function dragEvent(): { dataTransfer: Record<string, unknown> } {
  return { dataTransfer: { types: [], setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: 'none' } }
}

async function drag(pane: VueWrapper, name: string): Promise<ReturnType<typeof dragEvent>> {
  const event = dragEvent()
  await row(pane, name).get('[role="row"]').trigger('dragstart', event)
  return event
}

beforeEach(async () => {
  setActivePinia(createPinia())
  localStorage.clear()
  const bookmarks = useBookmarksStore()
  bookmarks.bookmarks = []
  bookmarks.loaded = true
  notifyError.mockReset()
  enqueueFailsOn = 0
  let transfers = 0
  vi.mocked(invoke).mockReset()
  vi.mocked(invoke).mockImplementation(async (channel) => {
    if (channel === INVOKE_CHANNELS.transferEnqueue) {
      transfers += 1
      if (transfers === enqueueFailsOn) throw new IpcError('UNKNOWN', 'Queue is full')
      return { transferId: `t-${transfers}` } as never
    }
    if (channel === INVOKE_CHANNELS.fsLocalList || channel === INVOKE_CHANNELS.fsRemoteList) {
      return { path: '/x', entries: [] } as never
    }
    return undefined as never
  })
  vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
  HTMLElement.prototype.animate = vi.fn(() => ({ cancel: vi.fn() })) as never

  const sessions = useSessionsStore()
  Object.assign(sessions.activeTab, { sessionId: 'server-a', status: 'connected' })
  const localFs = useLocalFsStore()
  Object.assign(localFs, { currentPath: '/local', entries: [localFolder], load: vi.fn() })
  Object.assign(useRemoteFsStore().ensureBucket('server-a'), {
    currentPath: '/remote',
    entries: [remoteFolder, ...remoteEntries],
    selected: new Set(remoteEntries.map((entry) => entry.path))
  })
})

afterEach(() => {
  wrappers.forEach((wrapper) => wrapper.unmount())
  wrappers = []
  vi.unstubAllGlobals()
})

describe('actions on a selected row apply to the whole selection', () => {
  it('transfers every selected entry from a selected row and one from an unselected row', async () => {
    const pane = mountPane('remote')
    await flushPromises()
    pane.getComponent(FileList).vm.$emit('transfer', remoteEntries[1])
    await flushPromises()
    expect(enqueued()).toEqual(remoteEntries.map((entry) => entry.path))

    vi.mocked(invoke).mockClear()
    pane.getComponent(FileList).vm.$emit('transfer', remoteFolder)
    await flushPromises()
    expect(enqueued()).toEqual([remoteFolder.path])
  })

  it('labels the menu item with the number of items it will transfer', async () => {
    const pane = mountPane('remote')
    await flushPromises()
    const menu = row(pane, 'b.txt').getComponent({ name: 'ContextMenu' })
    menu.vm.$emit('update:open', true)
    await flushPromises()
    expect(menu.props('items')[0].label).toBe('Download 4 items')
    expect(row(pane, 'b.txt').find('[aria-label="Download 4 items"]').exists()).toBe(true)
  })

  it('carries the selection when a row is dragged onto the other pane', async () => {
    const remote = mountPane('remote')
    const local = mountPane('local')
    await flushPromises()
    const event = await drag(remote, 'b.txt')
    expect(event.dataTransfer.setDragImage).toHaveBeenCalled()
    await local.trigger('drop', dragEvent())
    await flushPromises()
    expect(enqueued()).toEqual(remoteEntries.map((entry) => entry.path))
  })

  it('carries the selection when dropped on a folder in the other pane', async () => {
    const remote = mountPane('remote')
    const local = mountPane('local')
    await flushPromises()
    await drag(remote, 'b.txt')
    local.getComponent(FileList).vm.$emit('drop-on', localFolder, dragEvent())
    await flushPromises()
    expect(enqueued()).toEqual(remoteEntries.map((entry) => entry.path))
  })

  it('still moves only the dragged row within one pane', async () => {
    const remote = mountPane('remote')
    await flushPromises()
    await drag(remote, 'b.txt')
    remote.getComponent(FileList).vm.$emit('drop-on', remoteFolder, dragEvent())
    await flushPromises()
    const moves = vi.mocked(invoke).mock.calls.filter(([channel]) => channel === INVOKE_CHANNELS.fsRemoteRename)
    expect(moves).toEqual([[INVOKE_CHANNELS.fsRemoteRename, 'server-a', '/remote/b.txt', '/remote/sub/b.txt']])
  })

  it.each(['row action', 'pane drop', 'folder drop'])('reports how many were queued when a %s fails part-way', async (path) => {
    enqueueFailsOn = 3
    const remote = mountPane('remote')
    const local = mountPane('local')
    await flushPromises()
    if (path === 'row action') {
      remote.getComponent(FileList).vm.$emit('transfer', remoteEntries[0])
    } else {
      await drag(remote, 'a.txt')
      if (path === 'pane drop') await local.trigger('drop', dragEvent())
      else local.getComponent(FileList).vm.$emit('drop-on', localFolder, dragEvent())
    }
    await flushPromises()
    expect(notifyError).toHaveBeenCalledExactlyOnceWith('Could not start transfer', '2 of 4 were queued. Queue is full')
  })
})
