// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { INVOKE_CHANNELS, MAX_TEXT_EDITOR_BYTES } from '@shared/contract'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { invoke } from '../../../api'
import type { ConfirmOptions } from '../../../composables/useConfirm'
import { useEditorDialog } from '../../../composables/useEditorDialog'
import { useEditorPrefsStore } from '../../../stores/editorPrefs.store'
import { useEditSessionsStore } from '../../../stores/editSessions.store'
import EditorDialog from '../EditorDialog.vue'

const confirm = vi.hoisted(() => vi.fn<(options: ConfirmOptions) => Promise<boolean>>())
const notifySuccess = vi.hoisted(() => vi.fn())
const notifyError = vi.hoisted(() => vi.fn())

vi.mock('../../../composables/useConfirm', () => ({ useConfirm: () => confirm }))
vi.mock('../../../composables/useNotify', () => ({
  useNotify: () => ({ success: notifySuccess, error: notifyError, prompt: vi.fn() })
}))
vi.mock('../../../api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../api')>(),
  invoke: vi.fn(),
  onEvent: vi.fn(() => () => {})
}))
vi.mock('vue-codemirror', () => ({
  Codemirror: {
    name: 'Codemirror',
    props: ['modelValue'],
    template: '<textarea :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />'
  }
}))

const stubs = {
  UModal: {
    name: 'UModal',
    props: ['open', 'title', 'fullscreen'],
    emits: ['update:open'],
    template: '<section v-if="open"><slot name="actions" /><slot name="body" /><slot name="content" /></section>'
  },
  UButton: {
    props: ['disabled', 'loading', 'label'],
    template: '<button :disabled="disabled || loading">{{ label }}<slot /></button>'
  },
  UBadge: { template: '<span><slot /></span>' },
  UIcon: { template: '<i />' },
  UKbd: { template: '<kbd><slot /></kbd>' },
  USeparator: { template: '<hr />' },
  USkeleton: { template: '<div />' },
  USwitch: { template: '<input type="checkbox" />' },
  USelect: { template: '<select />' },
  UInput: { props: ['modelValue'], template: '<input :value="modelValue" />' },
  UInputNumber: { template: '<input type="number" />' },
  UTooltip: { template: '<div><slot /></div>' },
  UPopover: { template: '<div><slot /><slot name="content" /></div>' },
  UDropdownMenu: { template: '<div><slot /></div>' },
  FileDiffModal: { name: 'FileDiffModal', template: '<div />' }
}

describe('EditorDialog multi-tab & virtual config', () => {
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    vi.clearAllMocks()
    const dialog = useEditorDialog()
    dialog.clearTabs()
    dialog.isOpen.value = false
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  it('shares Local and Remote tabs, focuses without overwriting dirty edits, and closes single tab on external handoff', async () => {
    const dialog = useEditorDialog()
    vi.mocked(invoke)
      .mockResolvedValueOnce({ path: '/local/a.txt', content: 'local A', truncated: false, size: 7 } as never)
      .mockResolvedValueOnce({ path: '/tmp/b.yml', content: 'remote B', truncated: false, size: 8 } as never)
      .mockResolvedValueOnce(undefined as never)

    wrapper = mount(EditorDialog, {
      props: { open: true, editId: null, localTempPath: null, remotePath: null },
      global: { stubs }
    })

    dialog.openFile({ editId: null, localTempPath: '/local/a.txt', remotePath: null })
    await flushPromises()
    await wrapper.get('textarea').setValue('dirty local A')

    dialog.openFile({ editId: 'e1', localTempPath: '/tmp/b.yml', remotePath: '/srv/b.yml' })
    await flushPromises()
    expect(dialog.tabs.value).toHaveLength(2)
    expect(invoke).toHaveBeenNthCalledWith(1, INVOKE_CHANNELS.fsLocalReadFile, '/local/a.txt', MAX_TEXT_EDITOR_BYTES)
    expect(invoke).toHaveBeenNthCalledWith(2, INVOKE_CHANNELS.fsLocalReadFile, '/tmp/b.yml', MAX_TEXT_EDITOR_BYTES)
    expect(wrapper.get('textarea').element.value).toBe('remote B')

    // Re-focusing local tab must preserve unsaved edits
    dialog.openFile({ editId: null, localTempPath: '/local/a.txt', remotePath: null })
    await flushPromises()
    expect(wrapper.get('textarea').element.value).toBe('dirty local A')

    // Switch to remote tab and open externally -> closes only remote tab
    dialog.openFile({ editId: 'e1', localTempPath: '/tmp/b.yml', remotePath: '/srv/b.yml' })
    await flushPromises()
    await wrapper.get('button[aria-label="Open in external editor"]').trigger('click')
    await flushPromises()
    expect(invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.editOpenExternal, { editId: 'e1' })
    expect(dialog.tabs.value).toHaveLength(1)
    expect(dialog.tabs.value[0].localTempPath).toBe('/local/a.txt')
  })

  it.each([
    {
      kind: 'local',
      editId: null,
      localTempPath: '/local/oversized.txt',
      remotePath: null,
      expectedChannel: INVOKE_CHANNELS.editOpenLocal,
      expectedPayload: '/local/oversized.txt'
    },
    {
      kind: 'remote',
      editId: 'e2',
      localTempPath: '/tmp/oversized.txt',
      remotePath: '/remote/oversized.txt',
      expectedChannel: INVOKE_CHANNELS.editOpenExternal,
      expectedPayload: { editId: 'e2' }
    }
  ])('opens the external editor when a $kind file exceeds the editor limit', async ({
    editId,
    localTempPath,
    remotePath,
    expectedChannel,
    expectedPayload
  }) => {
    const dialog = useEditorDialog()
    vi.mocked(invoke)
      .mockResolvedValueOnce({
        path: localTempPath,
        content: 'partial content',
        truncated: true,
        size: MAX_TEXT_EDITOR_BYTES + 1
      } as never)
      .mockResolvedValueOnce(undefined as never)

    wrapper = mount(EditorDialog, {
      props: { open: true, editId: null, localTempPath: null, remotePath: null },
      global: { stubs }
    })
    dialog.openFile({ editId, localTempPath, remotePath })
    await flushPromises()

    expect(invoke).toHaveBeenNthCalledWith(1, INVOKE_CHANNELS.fsLocalReadFile, localTempPath, MAX_TEXT_EDITOR_BYTES)
    expect(invoke).toHaveBeenNthCalledWith(2, expectedChannel, expectedPayload)
    expect(dialog.tabs.value).toHaveLength(0)
    expect(notifyError).toHaveBeenCalledWith('File too large', expect.any(String))
  })

  it('applies virtual editor.config.json live on Save', async () => {
    const dialog = useEditorDialog()
    const prefs = useEditorPrefsStore()

    wrapper = mount(EditorDialog, {
      props: { open: true, editId: null, localTempPath: null, remotePath: null },
      global: { stubs }
    })

    dialog.openVirtual('config')
    await flushPromises()
    await wrapper.get('textarea').setValue('{"tabSize":4,"wordWrap":false}')
    const saveBtn = wrapper.findAll('button').find((b) => b.text().trim() === 'Save')!
    await saveBtn.trigger('click')
    await flushPromises()

    expect(prefs.config.tabSize).toBe(4)
    expect(prefs.config.wordWrap).toBe(false)
    expect(notifySuccess).toHaveBeenCalled()
  })

  it('triggers format on Shift+Alt+F and remounts Codemirror per tab key', async () => {
    const dialog = useEditorDialog()
    vi.mocked(invoke)
      .mockResolvedValueOnce({ path: '/local/a.json', content: '{"a":1}', truncated: false, size: 7 } as never)
      .mockResolvedValueOnce({ path: '/local/b.json', content: '{"b":2}', truncated: false, size: 7 } as never)

    wrapper = mount(EditorDialog, {
      props: { open: true, editId: null, localTempPath: null, remotePath: null },
      global: { stubs }
    })

    dialog.openFile({ editId: null, localTempPath: '/local/a.json', remotePath: null })
    await flushPromises()
    const cmA = wrapper.findComponent({ name: 'Codemirror' }).vm
    const dispatch = vi.fn()
    cmA.$emit('ready', {
      view: {
        state: { doc: { toString: () => '{"a":1}' } },
        dispatch
      }
    })

    await wrapper.get('#ferry-editor-surface').trigger('keydown', { key: 'F', shiftKey: true, altKey: true })
    expect(dispatch).toHaveBeenCalledWith({
      changes: { from: 0, to: 7, insert: '{\n  "a": 1\n}\n' }
    })

    dialog.openFile({ editId: null, localTempPath: '/local/b.json', remotePath: null })
    await flushPromises()
    const cmB = wrapper.findComponent({ name: 'Codemirror' }).vm
    expect(cmB).not.toBe(cmA)
  })

  it('ignores reload while resolving a conflict', async () => {
    const dialog = useEditorDialog()
    const editSessions = useEditSessionsStore()
    editSessions.edits = [
      {
        editId: 'e-conflict',
        sessionId: 'sess-1',
        remotePath: '/srv/c.txt',
        localTempPath: '/tmp/c.txt',
        conflict: true,
        viaSudo: false
      } as never
    ]
    let resolveReupload!: () => void
    vi.mocked(invoke).mockImplementation(async (channel) => {
      if (channel === INVOKE_CHANNELS.fsLocalReadFile) {
        return { path: '/tmp/c.txt', content: 'remote C', truncated: false, size: 8 } as never
      }
      if (channel === INVOKE_CHANNELS.editForceReupload) {
        return new Promise<void>((r) => {
          resolveReupload = r
        }) as never
      }
      return undefined as never
    })

    wrapper = mount(EditorDialog, {
      props: { open: true, editId: null, localTempPath: null, remotePath: null },
      global: { stubs }
    })

    dialog.openFile({ editId: 'e-conflict', localTempPath: '/tmp/c.txt', remotePath: '/srv/c.txt' })
    await flushPromises()
    await wrapper.get('textarea').setValue('edited C')

    const readCallsBefore = vi.mocked(invoke).mock.calls.filter(([c]) => c === INVOKE_CHANNELS.fsLocalReadFile).length

    const overwriteBtn = wrapper.findAll('button').find((b) => b.text().trim() === 'Overwrite server')!
    await overwriteBtn.trigger('click')
    await flushPromises()

    wrapper.findComponent({ name: 'EditorToolbar' }).vm.$emit('reload')
    await flushPromises()

    const readCallsDuring = vi.mocked(invoke).mock.calls.filter(([c]) => c === INVOKE_CHANNELS.fsLocalReadFile).length
    expect(readCallsDuring).toBe(readCallsBefore)
    expect(confirm).not.toHaveBeenCalled()

    resolveReupload()
    await flushPromises()
  })
})
