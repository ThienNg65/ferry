// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { FileEntry } from '@shared/contract'
import { usePaneKeyboard } from './usePaneKeyboard'

function setup() {
  setActivePinia(createPinia())
  const selectOnly = vi.fn()
  const scrollToIndex = vi.fn()
  const renamingPath = ref<string | null>(null)
  const entries = ['alpha', 'beta', 'bravo'].map((name) => ({ name, path: `/${name}` }) as FileEntry)
  const onKeydown = usePaneKeyboard({
    side: 'remote',
    store: { selectOnly, selected: new Set<string>() } as never,
    renamingPath,
    filterText: ref(''),
    filteredEntries: ref(entries),
    toolbarRef: ref(null),
    fileListRef: ref({ scrollToIndex }),
    onTransferSelected: vi.fn(),
    onOpen: vi.fn(),
    confirmDeleteEntries: vi.fn()
  })
  const press = (key: string, timeStamp: number) =>
    onKeydown({ key, timeStamp, target: null, preventDefault: vi.fn() } as unknown as KeyboardEvent)
  return { press, selectOnly, scrollToIndex, renamingPath }
}

describe('type-ahead', () => {
  it('builds a prefix, selects and scrolls to the first match', async () => {
    const { press, selectOnly, scrollToIndex } = setup()
    await press('b', 1000)
    await press('r', 1200)
    expect(selectOnly.mock.calls).toEqual([['/beta'], ['/bravo']])
    expect(scrollToIndex).toHaveBeenLastCalledWith(2)
  })

  it('starts over after a pause', async () => {
    const { press, selectOnly } = setup()
    await press('b', 1000)
    await press('a', 2000)
    expect(selectOnly).toHaveBeenLastCalledWith('/alpha')
  })

  it('does nothing without a match or while renaming', async () => {
    const { press, selectOnly, renamingPath } = setup()
    await press('z', 1000)
    renamingPath.value = '/alpha'
    await press('a', 3000)
    expect(selectOnly).not.toHaveBeenCalled()
  })
})
