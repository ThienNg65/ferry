import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { INVOKE_CHANNELS, type FileEntry, type FileListResult } from '@shared/contract'
import { invoke } from '../api'
import { useLocalFsStore } from './localFs.store'

vi.mock('../api', () => ({
  invoke: vi.fn(),
  onEvent: vi.fn(() => () => {})
}))

describe('localFs.store (P3-4)', () => {
  const fileA: FileEntry = { name: 'a.txt', path: '/dir/a.txt', isDir: false, isSymlink: false, size: 1, modifiedAt: null }
  const fileB: FileEntry = { name: 'b.txt', path: '/dir/b.txt', isDir: false, isSymlink: false, size: 2, modifiedAt: null }

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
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
})
