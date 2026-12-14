// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, shallowMount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { invoke } from '../../../api'
import { useBookmarksStore } from '../../../stores/bookmarks.store'
import { COMPACT_HEADER_PX, useUiStore } from '../../../stores/ui.store'
import FilePane from '../FilePane.vue'

vi.mock('../../../composables/useConfirm', () => ({ useConfirm: () => vi.fn() }))
vi.mock('../../../composables/useNotify', () => ({
  useNotify: () => ({ success: vi.fn(), error: vi.fn(), prompt: vi.fn() })
}))
vi.mock('../../../api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../api')>(),
  invoke: vi.fn(),
  onEvent: vi.fn(() => () => {})
}))
vi.mock('../FileList.vue', () => ({ default: { name: 'FileList', template: '<div />' } }))
vi.mock('../FileToolbar.vue', () => ({ default: { name: 'FileToolbar', template: '<div />' } }))
vi.mock('../PathBreadcrumb.vue', () => ({ default: { name: 'PathBreadcrumb', template: '<div />' } }))
vi.mock('@nuxt/ui/components/Checkbox.vue', () => ({ default: { template: '<input type="checkbox" />' } }))

const stubs = {
  UModal: true,
  UButton: {
    props: ['ariaLabel'],
    template: '<button type="button" :aria-label="ariaLabel"><slot /></button>'
  },
  UFormField: true,
  UInput: true,
  URadioGroup: true,
  UAlert: true,
  UBadge: true,
  UTooltip: { template: '<div><slot /></div>' },
  UIcon: true,
  USkeleton: true
}

let wrapper: VueWrapper | undefined

beforeEach(() => {
  setActivePinia(createPinia())
  const bookmarks = useBookmarksStore()
  bookmarks.bookmarks = []
  bookmarks.loaded = true
  vi.resetAllMocks()
  vi.mocked(invoke).mockResolvedValue(undefined)
  vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.unstubAllGlobals()
})

describe('file pane header order', () => {
  it('puts Hide Local pane first, then navigation, then the breadcrumb and toolbar on the local side', async () => {
    wrapper = shallowMount(FilePane, { props: { side: 'local' }, global: { stubs } })
    await vi.dynamicImportSettled()
    await flushPromises()

    const header = wrapper.get('[role="toolbar"]')
    expect(header.classes()).toContain('@container')
    const labels = header.findAll('button').map((b) => b.attributes('aria-label'))
    expect(labels).toEqual(['Hide Local pane', 'Back', 'Forward', 'Go up one level', 'Refresh'])

    const back = header.get('[aria-label="Back"]').element
    const breadcrumb = wrapper.findComponent({ name: 'PathBreadcrumb' }).element
    const toolbar = wrapper.findComponent({ name: 'FileToolbar' }).element
    expect(back.compareDocumentPosition(breadcrumb) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(breadcrumb.compareDocumentPosition(toolbar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('has no Hide Local pane button on the remote side', async () => {
    wrapper = shallowMount(FilePane, { props: { side: 'remote' }, global: { stubs } })
    await vi.dynamicImportSettled()
    await flushPromises()

    const labels = wrapper.get('[role="toolbar"]').findAll('button').map((b) => b.attributes('aria-label'))
    expect(labels[0]).toBe('Back')
    expect(labels).not.toContain('Hide Local pane')
  })

  it('applies concentric active highlight only when dual panes are visible and removes the clipped left bar', async () => {
    const ui = useUiStore()
    ui.activePane = 'remote'
    ui.showLocalPane = true
    wrapper = shallowMount(FilePane, { props: { side: 'remote' }, global: { stubs } })
    await vi.dynamicImportSettled()
    await flushPromises()

    expect(wrapper.classes()).toContain('ferry-panel')
    expect(wrapper.classes()).toContain('ferry-panel-active')
    const header = wrapper.get('[role="toolbar"]')
    expect(header.classes()).not.toContain('shadow-[inset_3px_0_0_var(--ui-primary)]')

    ui.showLocalPane = false
    await flushPromises()
    expect(wrapper.classes()).not.toContain('ferry-panel-active')
  })

  it('switches header to a 2-row CSS Grid when compactHeader is active', async () => {
    const ui = useUiStore()
    ui.setPaneWidth('local', COMPACT_HEADER_PX - 1)
    wrapper = shallowMount(FilePane, { props: { side: 'remote' }, global: { stubs } })
    await vi.dynamicImportSettled()
    await flushPromises()

    const header = wrapper.get('[role="toolbar"]')
    expect(header.classes()).toContain('grid')
    expect(header.classes()).toContain('grid-cols-[auto_minmax(0,1fr)]')
    expect(header.classes()).not.toContain('flex-wrap')
  })
})
