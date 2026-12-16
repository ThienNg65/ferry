import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { INVOKE_CHANNELS, type FileEntry, type FileListResult } from '@shared/contract'
import { invoke } from '../api'
import { useLocalFsStore } from './localFs.store'

vi.mock('../api', () => ({
  invoke: vi.fn(),
  onEvent: vi.fn(() => () => {})
}))

describe('localFs.store', () => {
  const fileA: FileEntry = { name: 'a.txt', path: '/dir/a.txt', isDir: false, isSymlink: false, size: 1, modifiedAt: null }
  const fileB: FileEntry = { name: 'b.txt', path: '/dir/b.txt', isDir: false, isSymlink: false, size: 2, modifiedAt: null }

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('clears loading and does not resurrect removed entries when remove() runs during an in-flight load()', async () => {
    let resolveLoad!: (val: FileListResult) => void
    vi.mocked(invoke).mockImplementation((channel) => {
      if (channel === INVOKE_CHANNELS.fsLocalList) {
        return new Promise<FileListResult>((r) => { resolveLoad = r })
      }
      return Promise.resolve(undefined)
    })

    const store = useLocalFsStore()
    store.currentPath = '/dir'
    store.entries = [fileA, fileB]

    const loadPromise = store.load('/dir')
    expect(store.loading).toBe(true)

    await store.remove(fileA)
    expect(store.entries.map((e) => e.name)).toEqual(['b.txt'])

    // Stale in-flight load resolves with [a.txt, b.txt]; loading must clear and refresh without resurrecting a.txt
    vi.mocked(invoke).mockResolvedValueOnce({ path: '/dir', entries: [fileB] } as FileListResult)
    resolveLoad({ path: '/dir', entries: [fileA, fileB] })
    await loadPromise

    expect(store.loading).toBe(false)
    expect(store.entries.map((e) => e.name)).toEqual(['b.txt'])
  })
  it('discards stale refreshIfViewing response when remove() mutates the directory mid-flight', async () => {
    let resolveRefresh!: (val: FileListResult) => void
    vi.mocked(invoke).mockImplementation((channel) => {
      if (channel === INVOKE_CHANNELS.fsLocalList) {
        return new Promise<FileListResult>((r) => { resolveRefresh = r })
      }
      return Promise.resolve(undefined)
    })

    const store = useLocalFsStore()
    store.currentPath = '/dir'
    store.entries = [fileA, fileB]

    const refreshPromise = store.refreshIfViewing('/dir')
    await store.remove(fileA)
    expect(store.entries.map((e) => e.name)).toEqual(['b.txt'])

    // Stale refresh resolves with old [a.txt, b.txt] -> must not resurrect a.txt
    resolveRefresh({ path: '/dir', entries: [fileA, fileB] })
    await refreshPromise

    expect(store.entries.map((e) => e.name)).toEqual(['b.txt'])
  })

  it('discards stale refreshIfViewing response when rename() or removeMany() runs mid-flight', async () => {
    let resolveRefresh!: (val: FileListResult) => void
    vi.mocked(invoke).mockImplementation((channel) => {
      if (channel === INVOKE_CHANNELS.fsLocalList) {
        return new Promise<FileListResult>((r) => { resolveRefresh = r })
      }
      return Promise.resolve(undefined)
    })

    const store = useLocalFsStore()
    store.currentPath = '/dir'
    store.entries = [fileA, fileB]

    const refreshPromise = store.refreshIfViewing('/dir')
    await store.rename(fileA, 'a-renamed.txt', false)
    expect(store.entries.map((e) => e.name)).toEqual(['a-renamed.txt', 'b.txt'])

    resolveRefresh({ path: '/dir', entries: [fileA, fileB] })
    await refreshPromise
    expect(store.entries.map((e) => e.name)).toEqual(['a-renamed.txt', 'b.txt'])

    const refreshPromise2 = store.refreshIfViewing('/dir')
    await store.removeMany([fileB])
    resolveRefresh({ path: '/dir', entries: [fileB] })
    await refreshPromise2
    expect(store.entries.map((e) => e.name)).toEqual(['a-renamed.txt'])
  })
  it('queues a refresh after an in-flight load so completed files appear in the listing', async () => {
    const store = useLocalFsStore()
    const existingEntry: FileEntry = {
      name: 'notes.txt',
      path: '/local/notes.txt',
      isDir: false,
      isSymlink: false,
      size: 10,
      modifiedAt: null
    }
    const archiveEntry: FileEntry = {
      name: 'notes.txt.zip',
      path: '/local/notes.txt.zip',
      isDir: false,
      isSymlink: false,
      size: 20,
      modifiedAt: null
    }

    vi.mocked(invoke).mockResolvedValueOnce({
      path: '/local',
      entries: [existingEntry]
    } as FileListResult)
    await store.load('/local')

    let resolveLoad!: (result: FileListResult) => void
    vi.mocked(invoke)
      .mockReturnValueOnce(new Promise<FileListResult>((resolve) => {
        resolveLoad = resolve
      }))
      .mockResolvedValueOnce({
        path: '/local',
        entries: [existingEntry, archiveEntry]
      } as FileListResult)

    const loadPromise = store.load('/local')
    expect(store.loading).toBe(true)

    await store.refreshIfViewing('/local')
    expect(invoke).toHaveBeenCalledTimes(2)

    resolveLoad({ path: '/local', entries: [existingEntry] })
    await loadPromise

    expect(invoke).toHaveBeenCalledTimes(3)
    expect(invoke).toHaveBeenNthCalledWith(3, INVOKE_CHANNELS.fsLocalList, '/local')
    expect(store.entries.map((entry) => entry.name)).toEqual(['notes.txt', 'notes.txt.zip'])
  })

  it('discards a queued refresh when the in-flight load navigates to another directory', async () => {
    const store = useLocalFsStore()
    const existingEntry: FileEntry = {
      name: 'notes.txt',
      path: '/local/notes.txt',
      isDir: false,
      isSymlink: false,
      size: 10,
      modifiedAt: null
    }

    vi.mocked(invoke).mockResolvedValueOnce({
      path: '/local',
      entries: [existingEntry]
    } as FileListResult)
    await store.load('/local')

    let resolveNavigation!: (result: FileListResult) => void
    vi.mocked(invoke).mockReturnValueOnce(new Promise<FileListResult>((resolve) => {
      resolveNavigation = resolve
    }))

    const navigationPromise = store.load('/other')
    await store.refreshIfViewing('/local')
    resolveNavigation({ path: '/other', entries: [] })
    await navigationPromise

    expect(invoke).toHaveBeenCalledTimes(2)
    expect(store.currentPath).toBe('/other')
    expect(store.entries).toEqual([])
  })

  it('keeps the latest listing when overlapping background refreshes finish out of order', async () => {
    const store = useLocalFsStore()
    const existingEntry: FileEntry = {
      name: 'notes.txt',
      path: '/local/notes.txt',
      isDir: false,
      isSymlink: false,
      size: 10,
      modifiedAt: null
    }
    const firstArchive: FileEntry = {
      name: 'first.zip',
      path: '/local/first.zip',
      isDir: false,
      isSymlink: false,
      size: 20,
      modifiedAt: null
    }
    const secondArchive: FileEntry = {
      name: 'second.zip',
      path: '/local/second.zip',
      isDir: false,
      isSymlink: false,
      size: 30,
      modifiedAt: null
    }

    vi.mocked(invoke).mockResolvedValueOnce({
      path: '/local',
      entries: [existingEntry]
    } as FileListResult)
    await store.load('/local')

    let resolveFirst!: (result: FileListResult) => void
    let resolveSecond!: (result: FileListResult) => void
    vi.mocked(invoke)
      .mockReturnValueOnce(new Promise<FileListResult>((resolve) => {
        resolveFirst = resolve
      }))
      .mockReturnValueOnce(new Promise<FileListResult>((resolve) => {
        resolveSecond = resolve
      }))

    const firstRefresh = store.refreshIfViewing('/local')
    const secondRefresh = store.refreshIfViewing('/local')
    expect(invoke).toHaveBeenCalledTimes(3)

    resolveSecond({ path: '/local', entries: [existingEntry, firstArchive, secondArchive] })
    await secondRefresh
    resolveFirst({ path: '/local', entries: [existingEntry, firstArchive] })
    await firstRefresh

    expect(store.entries.map((entry) => entry.name)).toEqual(['first.zip', 'notes.txt', 'second.zip'])
  })

  it('displays new directory entries and clears selection when navigating /old -> /other while /old mutates', async () => {
    const oldEntry: FileEntry = { name: 'old.txt', path: '/old/old.txt', isDir: false, isSymlink: false, size: 1, modifiedAt: null }
    const otherEntry: FileEntry = { name: 'other.txt', path: '/other/other.txt', isDir: false, isSymlink: false, size: 2, modifiedAt: null }
    let resolveOtherLoad!: (res: FileListResult) => void

    vi.mocked(invoke).mockImplementation(async (channel, ...args) => {
      if (channel === INVOKE_CHANNELS.fsLocalList && args[0] === '/old') {
        return { path: '/old', entries: [oldEntry] }
      }
      if (channel === INVOKE_CHANNELS.fsLocalList && args[0] === '/other') {
        return new Promise<FileListResult>((resolve) => {
          resolveOtherLoad = resolve
        })
      }
      if (channel === INVOKE_CHANNELS.fsLocalDelete) {
        return undefined
      }
      throw new Error(`Unexpected invoke: ${channel}`)
    })

    const store = useLocalFsStore()
    await store.load('/old')
    store.selectOnly('/old/old.txt')
    expect(store.selected.has('/old/old.txt')).toBe(true)

    const navPromise = store.load('/other')
    // Mutate /old while /other is loading
    await store.remove(oldEntry)

    resolveOtherLoad({ path: '/other', entries: [otherEntry] })
    await navPromise

    expect(store.currentPath).toBe('/other')
    expect(store.entries.map((e) => e.name)).toEqual(['other.txt'])
    expect(store.selected.size).toBe(0)
    expect(store.selectAnchor).toBeNull()
  })
})
