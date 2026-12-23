import { ref } from 'vue'

export type EditorVirtualId = 'config' | 'css' | 'snippets' | 'macros'

export interface EditorTabInput {
  editId: string | null
  localTempPath: string | null
  remotePath: string | null
  viaSudo?: boolean
}

export interface EditorTabDescriptor extends EditorTabInput {
  key: string
  kind: 'local' | 'remote' | 'virtual'
  virtualId?: EditorVirtualId
  title: string
}

export const VIRTUAL_TAB_META: Record<EditorVirtualId, { title: string; key: string }> = {
  config: { title: 'editor.config.json', key: 'virtual:config' },
  css: { title: 'editor.custom.css', key: 'virtual:css' },
  snippets: { title: 'editor.snippets.json', key: 'virtual:snippets' },
  macros: { title: 'editor.macros.js', key: 'virtual:macros' }
}

export function makeFileTabKey(input: EditorTabInput): string {
  if (input.editId) return `edit:${input.editId}`
  if (input.localTempPath) return `local:${input.localTempPath}`
  return `remote:${input.remotePath ?? 'untitled'}`
}

function basename(path: string): string {
  return path.split(/[\\/]/).pop() || path
}

const isOpen = ref(false)
const tabs = ref<EditorTabDescriptor[]>([])
const activeTabKey = ref<string | null>(null)
const unsavedKeys = ref<string[]>([])

export function useEditorDialog() {
  function openFile(input: EditorTabInput): void {
    const key = makeFileTabKey(input)
    const existing = tabs.value.find((t) => t.key === key)
    if (!existing) {
      const target = input.remotePath ?? input.localTempPath ?? 'file'
      tabs.value.push({
        ...input,
        key,
        kind: input.editId ? 'remote' : 'local',
        title: basename(target)
      })
    }
    activeTabKey.value = key
    isOpen.value = true
  }

  function openVirtual(virtualId: EditorVirtualId): void {
    const meta = VIRTUAL_TAB_META[virtualId]
    const existing = tabs.value.find((t) => t.key === meta.key)
    if (!existing) {
      tabs.value.push({
        key: meta.key,
        kind: 'virtual',
        virtualId,
        title: meta.title,
        editId: null,
        localTempPath: null,
        remotePath: null
      })
    }
    activeTabKey.value = meta.key
    isOpen.value = true
  }

  function removeTab(key: string): void {
    const idx = tabs.value.findIndex((t) => t.key === key)
    if (idx === -1) return
    tabs.value.splice(idx, 1)
    if (activeTabKey.value === key) {
      const next = tabs.value[idx] ?? tabs.value[idx - 1] ?? null
      activeTabKey.value = next ? next.key : null
    }
    if (tabs.value.length === 0) {
      isOpen.value = false
    }
  }

  function clearTabs(): void {
    tabs.value = []
    activeTabKey.value = null
  }

  return {
    isOpen,
    tabs,
    activeTabKey,
    unsavedKeys,
    openFile,
    openVirtual,
    removeTab,
    clearTabs
  }
}
