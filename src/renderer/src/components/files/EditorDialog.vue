<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, onScopeDispose, reactive, ref, shallowRef, watch, watchEffect } from 'vue'
import { Codemirror } from 'vue-codemirror'
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap
} from '@codemirror/autocomplete'
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  toggleComment
} from '@codemirror/commands'
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  indentUnit
} from '@codemirror/language'
import { diagnosticCount as cmDiagnosticCount, lintGutter, lintKeymap, nextDiagnostic } from '@codemirror/lint'
import { highlightSelectionMatches, openSearchPanel, closeSearchPanel, search, searchKeymap } from '@codemirror/search'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  highlightWhitespace,
  keymap,
  lineNumbers,
  rectangularSelection
} from '@codemirror/view'
import { INVOKE_CHANNELS, type FileReadResult, type TextLineEnding } from '@shared/contract'
import { invoke } from '../../api'
import { useConfirm } from '../../composables/useConfirm'
import { useEditorDialog, VIRTUAL_TAB_META, type EditorTabDescriptor, type EditorVirtualId } from '../../composables/useEditorDialog'
import { useNotify } from '../../composables/useNotify'
import { useCompanionStore, type CompanionEditorMode } from '../../stores/companion.store'
import { useEditSessionsStore } from '../../stores/editSessions.store'
import { useEditorPrefsStore } from '../../stores/editorPrefs.store'
import { useLocalFsStore } from '../../stores/localFs.store'
import { useUiStore } from '../../stores/ui.store'
import {
  clampModalDimension,
  getMediumModalSize,
  MIN_MODAL_HEIGHT,
  MIN_MODAL_WIDTH
} from '../../utils/editorConfig'
import { applyEditorCustomCss, removeEditorCustomCss } from '../../utils/editorCustomCss'
import { createEditorLinter, lintDocumentText } from '../../utils/editorDiagnostics'
import { detectLanguageId, getEditorLanguage } from '../../utils/editorLanguages'
import { buildEditorTheme } from '../../utils/editorThemes'
import {
  applyFullTextReplace,
  applySelectionOrDocTransform,
  buildSnippetCompletionSource,
  detectTextLineEnding,
  formatTextForSave,
  decodeBase64Utf8,
  dedupeLines,
  encodeBase64Utf8,
  formatJsonText,
  minifyJsonText,
  runUserMacroInWorker,
  sortLines,
  trimTrailingWhitespace
} from '../../utils/editorTransforms'
import { buildFontFamily } from '../../utils/terminalAppearance'
import FileDiffModal from './FileDiffModal.vue'
import EditorCustomizePopover from './editor/EditorCustomizePopover.vue'
import EditorQuickOpen, { type QuickOpenCommand } from './editor/EditorQuickOpen.vue'
import EditorStatusBar, { type EditorSyncStatus } from './editor/EditorStatusBar.vue'
import EditorTabBar, { type EditorTabBarItem } from './editor/EditorTabBar.vue'
import EditorToolbar from './editor/EditorToolbar.vue'

function parentLocalDir(localPath: string): string {
  const trimmed = localPath.replace(/[/\\]+$/, '')
  const idx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  if (idx < 0) return ''
  if (idx === 0) return '/'
  if (idx === 2 && /^[A-Za-z]:/.test(trimmed)) return trimmed.slice(0, 3)
  return trimmed.slice(0, idx)
}

interface TabBuffer {
  content: string
  savedContent: string
  lineEnding: TextLineEnding
  savedLineEnding: TextLineEnding
  hasBom: boolean
  savedHasBom: boolean
  loading: boolean
  saving: boolean
  fileSize: number | null
  languageOverride: string | null
  loadToken: number
}

const props = defineProps<{
  open: boolean
  editId: string | null
  localTempPath: string | null
  remotePath: string | null
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
}>()

const confirm = useConfirm()
const notify = useNotify()
const editSessions = useEditSessionsStore()
const localFs = useLocalFsStore()
const ui = useUiStore()
const prefs = useEditorPrefsStore()
const companion = useCompanionStore()
const sharedDialog = useEditorDialog()

const buffers = reactive<Record<string, TabBuffer>>({})
const propTabs = ref<EditorTabDescriptor[]>([])
const propActiveKey = ref<string | null>(null)

const isPropDriven = computed(() => Boolean(props.localTempPath || props.editId || props.remotePath))
const tabs = computed(() => (isPropDriven.value ? propTabs.value : sharedDialog.tabs.value))
const activeKey = computed({
  get: () => (isPropDriven.value ? propActiveKey.value : sharedDialog.activeTabKey.value),
  set: (val: string | null) => {
    if (isPropDriven.value) {
      propActiveKey.value = val
    } else {
      sharedDialog.activeTabKey.value = val
    }
  }
})

const activeTab = computed(() => tabs.value.find((t) => t.key === activeKey.value) ?? null)

function ensureBuffer(key: string): TabBuffer {
  if (!buffers[key]) {
    buffers[key] = {
      content: '',
      savedContent: '',
      lineEnding: 'LF',
      savedLineEnding: 'LF',
      hasBom: false,
      savedHasBom: false,
      loading: false,
      saving: false,
      fileSize: null,
      languageOverride: null,
      loadToken: 0
    }
  }
  return buffers[key]
}

const activeBuffer = computed<TabBuffer | null>(() => (activeKey.value ? buffers[activeKey.value] ?? null : null))

const contentModel = computed({
  get: () => activeBuffer.value?.content ?? '',
  set: (val: string) => {
    if (activeKey.value) {
      ensureBuffer(activeKey.value).content = val
    }
  }
})

const loading = computed(() => activeBuffer.value?.loading ?? false)
const saving = computed(() => activeBuffer.value?.saving ?? false)
const resolvingConflict = ref(false)
const diffOpen = ref(false)
const quickOpenVisible = ref(false)
const quickOpenInitial = ref('')

function isTabDirty(key: string): boolean {
  const buf = buffers[key]
  return Boolean(
    buf &&
      !buf.loading &&
      (buf.content !== buf.savedContent ||
        buf.lineEnding !== buf.savedLineEnding ||
        buf.hasBom !== buf.savedHasBom)
  )
}

watchEffect(() => {
  sharedDialog.unsavedKeys.value = tabs.value.filter((t) => isTabDirty(t.key)).map((t) => t.key)
})
onScopeDispose(() => {
  sharedDialog.unsavedKeys.value = []
})
const isDirty = computed(() => (activeKey.value ? isTabDirty(activeKey.value) : false))
const isLocal = computed(() => activeTab.value?.kind === 'local')
const isVirtual = computed(() => activeTab.value?.kind === 'virtual')
const activeEdit = computed(() =>
  activeTab.value?.editId ? editSessions.edits.find((e) => e.editId === activeTab.value?.editId) ?? null : null
)
const hasConflict = computed(() => Boolean(activeEdit.value?.conflict))
const canDiff = computed(() =>
  Boolean(activeEdit.value?.sessionId && activeTab.value?.remotePath && activeTab.value?.localTempPath)
)

const activeLanguageId = computed(() => {
  if (!activeTab.value) return 'plaintext'
  if (activeBuffer.value?.languageOverride) return activeBuffer.value.languageOverride
  if (activeTab.value.kind === 'virtual') {
    if (activeTab.value.virtualId === 'css') return 'css'
    if (activeTab.value.virtualId === 'macros') return 'javascript'
    return 'json'
  }
  return detectLanguageId(activeTab.value.remotePath ?? activeTab.value.localTempPath)
})

const tabBarItems = computed<EditorTabBarItem[]>(() =>
  tabs.value.map((t) => {
    const edit = t.editId ? editSessions.edits.find((e) => e.editId === t.editId) : null
    return {
      key: t.key,
      title: t.title,
      kind: t.kind,
      viaSudo: Boolean(edit?.viaSudo ?? t.viaSudo),
      dirty: isTabDirty(t.key),
      conflict: Boolean(edit?.conflict),
      sessionClosed: Boolean(edit?.sessionClosed)
    }
  })
)

const cursorState = ref({ line: 1, col: 1, selectionLength: 0 })
const lineEnding = computed<TextLineEnding>(() => activeBuffer.value?.lineEnding ?? 'LF')
const hasBom = computed<boolean>(() => activeBuffer.value?.hasBom ?? false)

const diagnosticsSummary = computed(() => {
  if (!prefs.config.lintOnType) return { errors: 0, warnings: 0 }
  const items = lintDocumentText(contentModel.value, activeLanguageId.value)
  let errors = 0
  let warnings = 0
  for (const item of items) {
    if (item.severity === 'error') errors++
    else warnings++
  }
  return { errors, warnings }
})

const syncStatus = computed<EditorSyncStatus>(() => {
  if (isVirtual.value) return 'virtual'
  if (hasConflict.value) return 'conflict'
  if (activeEdit.value?.sessionClosed) return 'session-closed'
  if (saving.value) return 'reuploading'
  if (isDirty.value) return 'unsaved'
  if (activeTab.value?.kind === 'remote') return activeEdit.value?.dirty ? 'reuploading' : 'synced'
  return 'local'
})

// --- CodeMirror Compartments & View ---
const view = shallowRef<EditorView | null>(null)
const languageCompartment = new Compartment()
const vimCompartment = new Compartment()

const handleReady = (payload: { view: unknown }) => {
  view.value = payload.view as EditorView
  void syncLanguageExtension(activeLanguageId.value)
  void syncVimExtension(prefs.config.keymap === 'vim')
}

async function syncLanguageExtension(langId: string): Promise<void> {
  if (!view.value) return
  try {
    const langExt = await getEditorLanguage(langId).load()
    view.value?.dispatch({
      effects: languageCompartment.reconfigure(langExt)
    })
  } catch {
    view.value?.dispatch({
      effects: languageCompartment.reconfigure([])
    })
  }
}

async function syncVimExtension(enabled: boolean): Promise<void> {
  if (!view.value) return
  if (!enabled) {
    view.value.dispatch({ effects: vimCompartment.reconfigure([]) })
    return
  }
  try {
    const { vim } = await import('@replit/codemirror-vim')
    view.value?.dispatch({ effects: vimCompartment.reconfigure(vim()) })
  } catch {
    view.value?.dispatch({ effects: vimCompartment.reconfigure([]) })
  }
}

watch(activeLanguageId, (langId) => {
  void syncLanguageExtension(langId)
})

watch(
  () => prefs.config.keymap === 'vim',
  (enabled) => {
    void syncVimExtension(enabled)
  }
)

const editorFontFamily = computed(() => buildFontFamily(prefs.config.font, prefs.config.fontCustom))

const extensions = computed<Extension[]>(() => {
  const cfg = prefs.config
  const indentStr = cfg.indentMode === 'tabs' ? '\t' : ' '.repeat(cfg.tabSize)
  const list: Extension[] = [
    highlightSpecialChars(),
    history(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    bracketMatching(),
    rectangularSelection(),
    crosshairCursor(),
    highlightSelectionMatches(),
    search(),
    lintGutter(),
    createEditorLinter(() => activeLanguageId.value, () => prefs.config.lintOnType),
    autocompletion({
      override: [buildSnippetCompletionSource(() => activeLanguageId.value, () => prefs.snippets)]
    }),
    indentUnit.of(indentStr),
    EditorState.tabSize.of(cfg.tabSize),
    buildEditorTheme(
      cfg.theme,
      ui.theme,
      ui.glassUiEnabled,
      editorFontFamily.value,
      cfg.fontSize,
      cfg.lineHeight
    ),
    languageCompartment.of([]),
    vimCompartment.of([]),
    keymap.of([
      indentWithTab,
      { key: 'Mod-/', run: toggleComment },
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...foldKeymap,
      ...lintKeymap
    ]),
    EditorView.updateListener.of((update) => {
      if (update.selectionSet || update.docChanged) {
        const sel = update.state.selection.main
        const lineObj = update.state.doc.lineAt(sel.head)
        cursorState.value = {
          line: lineObj.number,
          col: sel.head - lineObj.from + 1,
          selectionLength: Math.abs(sel.to - sel.from)
        }
      }
    })
  ]

  if (cfg.layout.showLineNumbers) list.push(lineNumbers(), highlightActiveLineGutter())
  if (cfg.layout.showFoldGutter) list.push(foldGutter())
  if (cfg.layout.highlightActiveLine) list.push(highlightActiveLine())
  if (cfg.layout.showWhitespace) list.push(highlightWhitespace())
  if (cfg.autoCloseBrackets) list.push(closeBrackets())
  if (cfg.wordWrap) list.push(EditorView.lineWrapping)

  return list
})

// --- Virtual & File Tab Loading ---
function loadVirtualContent(virtualId: EditorVirtualId): string {
  switch (virtualId) {
    case 'config':
      return prefs.configJson
    case 'css':
      return prefs.customCss
    case 'snippets':
      return prefs.snippetsRaw
    case 'macros':
      return prefs.macrosScript
  }
}

async function loadTab(tab: EditorTabDescriptor, forceReload = false): Promise<void> {
  const buf = ensureBuffer(tab.key)
  if (!forceReload && buf.savedContent !== '' && !buf.loading) return

  if (tab.kind === 'virtual' && tab.virtualId) {
    const raw = loadVirtualContent(tab.virtualId)
    buf.content = raw
    buf.savedContent = raw
    buf.fileSize = raw.length
    buf.loading = false
    return
  }

  if (!tab.localTempPath) return
  const token = ++buf.loadToken
  buf.loading = true
  try {
    const res = await invoke<FileReadResult>(INVOKE_CHANNELS.fsLocalReadFile, tab.localTempPath)
    if (token !== buf.loadToken || !props.open) return
    if (res.truncated) {
      notify.error('File too large', 'This file is too large to edit in the built-in editor. Opening externally...')
      await openExternalForTab(tab)
      return
    }
    const detectedBom = Boolean(res.hasBom) || res.content.startsWith('\uFEFF')
    const withoutBom = res.content.startsWith('\uFEFF') ? res.content.slice(1) : res.content
    const detectedLineEnding = res.lineEnding ?? detectTextLineEnding(withoutBom)
    const normalized = withoutBom.replace(/\r\n/g, '\n')
    buf.content = normalized
    buf.savedContent = normalized
    buf.lineEnding = detectedLineEnding
    buf.savedLineEnding = detectedLineEnding
    buf.hasBom = detectedBom
    buf.savedHasBom = detectedBom
    buf.fileSize = res.size ?? res.content.length
  } catch (e) {
    if (token !== buf.loadToken) return
    notify.error('Could not load file', e instanceof Error ? e.message : String(e))
    removeTabOnly(tab.key)
  } finally {
    if (token === buf.loadToken) {
      buf.loading = false
    }
  }
}

function removeTabOnly(key: string): void {
  delete buffers[key]
  if (isPropDriven.value) {
    const idx = propTabs.value.findIndex((t) => t.key === key)
    if (idx !== -1) {
      propTabs.value.splice(idx, 1)
      if (propActiveKey.value === key) {
        const next = propTabs.value[idx] ?? propTabs.value[idx - 1] ?? null
        propActiveKey.value = next ? next.key : null
      }
      if (propTabs.value.length === 0) {
        emit('update:open', false)
      }
    }
  } else {
    sharedDialog.removeTab(key)
    if (sharedDialog.tabs.value.length === 0) {
      emit('update:open', false)
    }
  }
}

// Sync prop-driven mode (tests / direct mounts)
watch(
  () => [props.open, props.localTempPath, props.editId, props.remotePath] as const,
  async ([isOpen, tempPath, editId, remotePath]) => {
    if (!isOpen) {
      diffOpen.value = false
      quickOpenVisible.value = false
      if (isPropDriven.value) {
        propTabs.value = []
        propActiveKey.value = null
        for (const k of Object.keys(buffers)) delete buffers[k]
      }
      return
    }
    if (isPropDriven.value && tempPath) {
      const key = editId ? `edit:${editId}` : `local:${tempPath}`
      const target = remotePath ?? tempPath
      const name = target.split(/[\\/]/).pop() || target
      const existing = propTabs.value.find((t) => t.key === key)
      const tab: EditorTabDescriptor = existing ?? {
        key,
        kind: editId ? 'remote' : 'local',
        editId,
        localTempPath: tempPath,
        remotePath,
        title: name
      }
      if (!existing) {
        propTabs.value.push(tab)
      }
      propActiveKey.value = key
      await loadTab(tab)
    }
  },
  { immediate: true }
)

// Sync shared-mode tab switches
watch(
  () => [props.open, activeTab.value?.key] as const,
  ([isOpen, key]) => {
    if (!isOpen || !key || isPropDriven.value) return
    const tab = tabs.value.find((t) => t.key === key)
    if (tab && !buffers[key]) {
      void loadTab(tab)
    }
  },
  { immediate: true }
)

// Scoped Custom CSS lifecycle
watch(
  () => [props.open, prefs.customCss] as const,
  ([isOpen, css]) => {
    if (isOpen) {
      applyEditorCustomCss(css)
    } else {
      removeEditorCustomCss()
    }
  },
  { immediate: true }
)

// --- Save, Reload, External Handoff, Conflict ---
async function onSave(): Promise<void> {
  const tab = activeTab.value
  const buf = activeBuffer.value
  if (!tab || !buf || buf.loading || buf.saving || resolvingConflict.value || !isTabDirty(tab.key)) return

  if (tab.kind === 'virtual' && tab.virtualId) {
    const nextText = buf.content
    if (tab.virtualId === 'config') {
      const res = prefs.applyJsonConfig(nextText)
      if (!res.ok) {
        notify.error('Invalid editor config JSON', res.error)
        return
      }
    } else if (tab.virtualId === 'css') {
      prefs.applyCustomCss(nextText)
    } else if (tab.virtualId === 'snippets') {
      const res = prefs.applySnippetsJson(nextText)
      if (!res.ok) {
        notify.error('Invalid snippets JSON', res.error)
        return
      }
    } else if (tab.virtualId === 'macros') {
      prefs.applyMacrosScript(nextText)
    }
    buf.savedContent = nextText
    notify.success('Saved', `${tab.title} applied live.`)
    return
  }

  if (!tab.localTempPath) return
  if (prefs.config.trimTrailingWhitespaceOnSave) {
    buf.content = trimTrailingWhitespace(buf.content)
  }
  if (prefs.config.formatOnSave && activeLanguageId.value === 'json') {
    const formatted = formatJsonText(buf.content, prefs.config.tabSize)
    if (formatted.ok) buf.content = formatted.text
  }

  const token = buf.loadToken
  const path = tab.localTempPath
  const submittedLineEnding: TextLineEnding = buf.lineEnding === 'CRLF' ? 'CRLF' : 'LF'
  const submittedHasBom = buf.hasBom
  const submittedEditorContent = buf.content
  const submittedContent = formatTextForSave(submittedEditorContent, submittedLineEnding, submittedHasBom)
  const wasLocal = tab.kind === 'local'
  buf.saving = true
  try {
    await invoke<void>(INVOKE_CHANNELS.fsLocalWriteFile, { path, content: submittedContent })
    if (token === buf.loadToken) {
      buf.savedContent = submittedEditorContent
      buf.lineEnding = submittedLineEnding
      buf.savedLineEnding = submittedLineEnding
      buf.savedHasBom = submittedHasBom
      buf.fileSize = new TextEncoder().encode(submittedContent).byteLength
      notify.success('Saved', wasLocal ? 'Changes saved to disk.' : 'Changes saved and uploading...')
    }
    if (wasLocal) {
      const targetDir = parentLocalDir(path)
      if (targetDir) {
        void localFs.refreshIfViewing(targetDir)
      }
    }
  } catch (e) {
    notify.error('Could not save file', e instanceof Error ? e.message : String(e))
  } finally {
    buf.saving = false
  }
}

async function openExternalForTab(tab: EditorTabDescriptor): Promise<void> {
  const buf = ensureBuffer(tab.key)
  const token = buf.loadToken
  const previousContent = buf.content
  try {
    if (tab.kind === 'local') {
      if (!tab.localTempPath) return
      await invoke<void>(INVOKE_CHANNELS.editOpenLocal, tab.localTempPath)
      notify.success('Opened in external editor', tab.localTempPath)
    } else {
      if (!tab.editId) return
      await invoke<void>(INVOKE_CHANNELS.editOpenExternal, { editId: tab.editId })
    }
    if (token === buf.loadToken && props.open && buf.content === previousContent && !buf.saving) {
      removeTabOnly(tab.key)
    }
  } catch (e) {
    if (token === buf.loadToken) {
      notify.error('Could not open external editor', e instanceof Error ? e.message : String(e))
    }
  }
}

async function confirmDiscardTab(tab: EditorTabDescriptor, external: boolean): Promise<boolean> {
  if (!isTabDirty(tab.key)) return true
  const buf = ensureBuffer(tab.key)
  const token = buf.loadToken
  const previousContent = buf.content
  const approved = await confirm({
    title: 'Discard unsaved changes?',
    body: external
      ? 'Opening in an external editor will discard your unsaved changes in this window.'
      : `You have unsaved changes in ${tab.title}.`,
    confirmLabel: external ? 'Discard & Open' : 'Discard',
    confirmColor: 'warning'
  })
  return approved && token === buf.loadToken && props.open && buf.content === previousContent && !buf.saving
}

async function onOpenExternal(): Promise<void> {
  const tab = activeTab.value
  const buf = activeBuffer.value
  if (!tab || tab.kind === 'virtual' || (!tab.editId && !tab.localTempPath) || buf?.loading || buf?.saving || resolvingConflict.value) return
  if (isDirty.value && !(await confirmDiscardTab(tab, true))) return
  await openExternalForTab(tab)
}

async function onCloseTab(key: string): Promise<void> {
  const tab = tabs.value.find((t) => t.key === key)
  if (!tab) return
  const buf = buffers[key]
  if (buf?.saving || resolvingConflict.value) return
  if (isTabDirty(key) && !(await confirmDiscardTab(tab, false))) return
  removeTabOnly(key)
}

async function onUpdateOpen(nextOpen: boolean): Promise<void> {
  if (!nextOpen) {
    if (saving.value || resolvingConflict.value) return
    const dirtyTabs = tabs.value.filter((t) => isTabDirty(t.key))
    for (const tab of dirtyTabs) {
      if (!(await confirmDiscardTab(tab, false))) return
    }
    diffOpen.value = false
    quickOpenVisible.value = false
    if (!isPropDriven.value) {
      sharedDialog.clearTabs()
      for (const k of Object.keys(buffers)) delete buffers[k]
    }
  }
  emit('update:open', nextOpen)
}

async function onReload(): Promise<void> {
  const tab = activeTab.value
  if (!tab || tab.kind === 'virtual' || resolvingConflict.value) return
  if (isTabDirty(tab.key)) {
    const ok = await confirm({
      title: 'Reload from disk?',
      body: 'Reloading will discard your unsaved changes in this tab.',
      confirmLabel: 'Reload',
      confirmColor: 'warning'
    })
    if (!ok) return
  }
  await loadTab(tab, true)
}

async function onOverwriteServer(): Promise<void> {
  const tab = activeTab.value
  const buf = activeBuffer.value
  const editId = tab?.editId
  if (!editId || !buf || buf.loading || buf.saving || resolvingConflict.value) return
  const token = buf.loadToken
  resolvingConflict.value = true
  try {
    if (isDirty.value && tab.localTempPath) {
      const submittedLineEnding: TextLineEnding = buf.lineEnding === 'CRLF' ? 'CRLF' : 'LF'
      const submittedHasBom = buf.hasBom
      const submittedEditorContent = buf.content
      const submittedContent = formatTextForSave(submittedEditorContent, submittedLineEnding, submittedHasBom)
      await invoke<void>(INVOKE_CHANNELS.fsLocalWriteFile, { path: tab.localTempPath, content: submittedContent })
      if (token !== buf.loadToken || activeTab.value?.key !== tab.key) return
      buf.savedContent = submittedEditorContent
      buf.lineEnding = submittedLineEnding
      buf.savedLineEnding = submittedLineEnding
      buf.savedHasBom = submittedHasBom
      buf.fileSize = new TextEncoder().encode(submittedContent).byteLength
    }
    await invoke<void>(INVOKE_CHANNELS.editForceReupload, editId)
    if (token === buf.loadToken && activeTab.value?.key === tab.key) {
      diffOpen.value = false
    }
  } catch (e) {
    notify.error('Overwrite failed', e instanceof Error ? e.message : String(e))
  } finally {
    resolvingConflict.value = false
  }
}

async function onDiscardConflict(): Promise<void> {
  const tab = activeTab.value
  const buf = activeBuffer.value
  const editId = tab?.editId
  if (!editId || buf?.loading || buf?.saving || resolvingConflict.value) return
  const token = buf?.loadToken
  resolvingConflict.value = true
  try {
    await editSessions.close(editId)
    if (token === buf?.loadToken) {
      diffOpen.value = false
      removeTabOnly(tab.key)
    }
  } catch (e) {
    notify.error('Could not discard edit', e instanceof Error ? e.message : String(e))
  } finally {
    resolvingConflict.value = false
  }
}

// --- Formatting, Transforms, Macros, Navigation ---
function onFormat(): void {
  if (!view.value) return
  if (activeLanguageId.value === 'json') {
    const res = formatJsonText(view.value.state.doc.toString(), prefs.config.tabSize)
    if (res.ok) {
      applyFullTextReplace(view.value, res.text)
    } else {
      notify.error('Cannot format JSON', res.error)
    }
    return
  }
  applyFullTextReplace(view.value, trimTrailingWhitespace(view.value.state.doc.toString()))
}

function onTransform(id: string): void {
  if (!view.value) return
  try {
    switch (id) {
      case 'format-json': {
        const res = formatJsonText(view.value.state.doc.toString(), prefs.config.tabSize)
        if (!res.ok) throw new Error(res.error)
        applyFullTextReplace(view.value, res.text)
        break
      }
      case 'minify-json': {
        const res = minifyJsonText(view.value.state.doc.toString())
        if (!res.ok) throw new Error(res.error)
        applyFullTextReplace(view.value, res.text)
        break
      }
      case 'trim-whitespace':
        applyFullTextReplace(view.value, trimTrailingWhitespace(view.value.state.doc.toString()))
        break
      case 'sort-asc':
        applySelectionOrDocTransform(view.value, (s) => sortLines(s, false))
        break
      case 'sort-desc':
        applySelectionOrDocTransform(view.value, (s) => sortLines(s, true))
        break
      case 'dedupe':
        applySelectionOrDocTransform(view.value, dedupeLines)
        break
      case 'b64-encode':
        applySelectionOrDocTransform(view.value, encodeBase64Utf8)
        break
      case 'b64-decode':
        applySelectionOrDocTransform(view.value, decodeBase64Utf8)
        break
      case 'url-encode':
        applySelectionOrDocTransform(view.value, encodeURIComponent)
        break
      case 'url-decode':
        applySelectionOrDocTransform(view.value, decodeURIComponent)
        break
      case 'uuid':
        applySelectionOrDocTransform(view.value, () => crypto.randomUUID())
        break
    }
  } catch (e) {
    notify.error('Transform failed', e instanceof Error ? e.message : String(e))
  }
}

async function onRunMacro(name: string): Promise<void> {
  if (!view.value || !prefs.config.enableUserMacros) return
  const sel = view.value.state.selection.main
  const selected = sel.empty ? '' : view.value.state.sliceDoc(sel.from, sel.to)
  try {
    const res = await runUserMacroInWorker(prefs.macrosScript, name, {
      text: view.value.state.doc.toString(),
      selection: selected,
      filePath: activeTab.value?.remotePath ?? activeTab.value?.localTempPath ?? activeTab.value?.title ?? '',
      language: activeLanguageId.value
    })
    if (res.replaceSelection !== undefined && !sel.empty) {
      view.value.dispatch({ changes: { from: sel.from, to: sel.to, insert: res.replaceSelection } })
    } else if (res.replaceAll !== undefined) {
      applyFullTextReplace(view.value, res.replaceAll)
    } else if (res.replaceSelection !== undefined) {
      applyFullTextReplace(view.value, res.replaceSelection)
    }
  } catch (e) {
    notify.error('Macro failed', e instanceof Error ? e.message : String(e))
  }
}

function goToLine(lineNum: number, colNum = 1): void {
  if (!view.value) return
  const maxLine = view.value.state.doc.lines
  const safeLine = Math.max(1, Math.min(lineNum, maxLine))
  const lineObj = view.value.state.doc.line(safeLine)
  const pos = Math.min(lineObj.to, lineObj.from + Math.max(0, colNum - 1))
  view.value.dispatch({
    selection: { anchor: pos },
    effects: EditorView.scrollIntoView(pos, { y: 'center' })
  })
  view.value.focus()
}

function onNextDiagnostic(): void {
  if (!view.value) return
  if (cmDiagnosticCount(view.value.state) > 0) {
    nextDiagnostic(view.value)
    view.value.focus()
  }
}

function onToggleLineEnding(): void {
  if (!activeBuffer.value) return
  activeBuffer.value.lineEnding = activeBuffer.value.lineEnding === 'LF' ? 'CRLF' : 'LF'
}

function onToggleBom(): void {
  if (!activeBuffer.value) return
  activeBuffer.value.hasBom = !activeBuffer.value.hasBom
}

function onAskCompanion(mode: CompanionEditorMode): void {
  if (!view.value || !activeTab.value) return
  const sel = view.value.state.selection.main
  const selectionSnippet = sel.empty ? '' : view.value.state.sliceDoc(sel.from, sel.to).slice(0, 4000)
  const contentSnippet = view.value.state.doc.toString().slice(0, 6000)
  void companion.askAboutEditorFile({
    path: activeTab.value.remotePath ?? activeTab.value.localTempPath ?? activeTab.value.title,
    language: activeLanguageId.value,
    contentSnippet,
    selectionSnippet,
    mode
  })
}

function openQuickOpen(initial = ''): void {
  quickOpenInitial.value = initial
  quickOpenVisible.value = true
}

const quickCommands = computed<QuickOpenCommand[]>(() => {
  const list: QuickOpenCommand[] = [
    { id: 'cmd-save', label: 'File: Save', icon: 'i-lucide-save', shortcut: 'Ctrl+S', onSelect: () => void onSave() },
    { id: 'cmd-find', label: 'Edit: Find & Replace', icon: 'i-lucide-search', shortcut: 'Ctrl+F', onSelect: () => view.value && openSearchPanel(view.value) },
    { id: 'cmd-format', label: 'Format Document', icon: 'i-lucide-wand-sparkles', shortcut: 'Shift+Alt+F', onSelect: onFormat },
    { id: 'cmd-wrap', label: 'View: Toggle Word Wrap', icon: 'i-lucide-wrap-text', onSelect: () => prefs.updateConfig({ wordWrap: !prefs.config.wordWrap }) },
    { id: 'cmd-fullscreen', label: 'View: Toggle Fullscreen', icon: 'i-lucide-maximize-2', shortcut: 'F11', onSelect: toggleFullscreen },
    { id: 'cmd-medium', label: 'View: Size Medium (Default)', icon: 'i-lucide-square', onSelect: () => setSizePreset('medium') },
    { id: 'cmd-large', label: 'View: Size Large', icon: 'i-lucide-expand', onSelect: () => setSizePreset('large') },
    { id: 'cmd-reload', label: 'File: Reload from Disk', icon: 'i-lucide-refresh-cw', onSelect: () => void onReload() }
  ]
  if (prefs.config.enableUserMacros) {
    for (const name of prefs.macroNames) {
      list.push({
        id: `macro-${name}`,
        label: `Macro: ${name}`,
        icon: 'i-lucide-play',
        onSelect: () => void onRunMacro(name)
      })
    }
  }
  return list
})

// --- Medium Default & Smooth 60fps Drag-Resizing ---
const isFullscreen = ref(prefs.config.layout.defaultFullscreen)
const isResizing = ref(false)
const viewport = ref({
  width: typeof window !== 'undefined' ? window.innerWidth : 1280,
  height: typeof window !== 'undefined' ? window.innerHeight : 800
})

const liveWidth = ref<number>(
  clampModalDimension(prefs.config.layout.modalWidth, MIN_MODAL_WIDTH, Infinity) ??
    getMediumModalSize(viewport.value.width, viewport.value.height).width
)
const liveHeight = ref<number>(
  clampModalDimension(prefs.config.layout.modalHeight, MIN_MODAL_HEIGHT, Infinity) ??
    getMediumModalSize(viewport.value.width, viewport.value.height).height
)

const shownWidth = computed(
  () => clampModalDimension(liveWidth.value, MIN_MODAL_WIDTH, viewport.value.width - 32) ?? liveWidth.value
)
const shownHeight = computed(
  () => clampModalDimension(liveHeight.value, MIN_MODAL_HEIGHT, viewport.value.height - 32) ?? liveHeight.value
)

function onWindowResize(): void {
  viewport.value = { width: window.innerWidth, height: window.innerHeight }
}

function setSizePreset(preset: 'medium' | 'large' | 'fullscreen'): void {
  if (preset === 'fullscreen') {
    isFullscreen.value = true
    return
  }
  isFullscreen.value = false
  if (preset === 'medium') {
    const med = getMediumModalSize(viewport.value.width, viewport.value.height)
    liveWidth.value = med.width
    liveHeight.value = med.height
    prefs.updateLayout({ modalWidth: null, modalHeight: null })
  } else {
    const w = Math.round(Math.max(MIN_MODAL_WIDTH, viewport.value.width * 0.85))
    const h = Math.round(Math.max(MIN_MODAL_HEIGHT, viewport.value.height * 0.85))
    liveWidth.value = w
    liveHeight.value = h
    prefs.updateLayout({ modalWidth: w, modalHeight: h })
  }
}

function toggleFullscreen(): void {
  isFullscreen.value = !isFullscreen.value
}

type ResizeEdge = 'left' | 'right' | 'bottom' | 'bottom-right'
let activeEdge: ResizeEdge | null = null
let startX = 0
let startY = 0
let startW = 0
let startH = 0
let latestX = 0
let latestY = 0
let dragRaf: number | null = null

function onResizePointerDown(edge: ResizeEdge, e: PointerEvent): void {
  if (e.button !== 0 || isFullscreen.value) return
  e.preventDefault()
  activeEdge = edge
  isResizing.value = true
  startX = e.clientX
  startY = e.clientY
  latestX = e.clientX
  latestY = e.clientY
  startW = shownWidth.value
  startH = shownHeight.value
  liveWidth.value = startW
  liveHeight.value = startH
  ;(e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId)
  window.addEventListener('pointermove', onResizePointerMove)
  window.addEventListener('pointerup', onResizePointerUp)
  window.addEventListener('pointercancel', onResizePointerUp)
}

function onResizePointerMove(e: PointerEvent): void {
  if (!isResizing.value) return
  latestX = e.clientX
  latestY = e.clientY
  if (dragRaf !== null) return
  dragRaf = requestAnimationFrame(() => {
    dragRaf = null
    if (!isResizing.value || !activeEdge) return
    const dx = latestX - startX
    const dy = latestY - startY
    const maxW = Math.max(MIN_MODAL_WIDTH, viewport.value.width - 32)
    const maxH = Math.max(MIN_MODAL_HEIGHT, viewport.value.height - 32)
    if (activeEdge === 'right' || activeEdge === 'bottom-right') {
      liveWidth.value = clampModalDimension(startW + dx * 2, MIN_MODAL_WIDTH, maxW) ?? startW
    } else if (activeEdge === 'left') {
      liveWidth.value = clampModalDimension(startW - dx * 2, MIN_MODAL_WIDTH, maxW) ?? startW
    }
    if (activeEdge === 'bottom' || activeEdge === 'bottom-right') {
      liveHeight.value = clampModalDimension(startH + dy * 2, MIN_MODAL_HEIGHT, maxH) ?? startH
    }
  })
}

function onResizePointerUp(): void {
  if (!isResizing.value) return
  if (dragRaf !== null) {
    cancelAnimationFrame(dragRaf)
    dragRaf = null
  }
  isResizing.value = false
  activeEdge = null
  window.removeEventListener('pointermove', onResizePointerMove)
  window.removeEventListener('pointerup', onResizePointerUp)
  window.removeEventListener('pointercancel', onResizePointerUp)
  prefs.updateLayout({ modalWidth: liveWidth.value, modalHeight: liveHeight.value })
}

function onResizeKeydown(axis: 'x' | 'y', e: KeyboardEvent): void {
  if (isFullscreen.value) return
  const step = e.shiftKey ? 48 : 16
  const maxW = Math.max(MIN_MODAL_WIDTH, viewport.value.width - 32)
  const maxH = Math.max(MIN_MODAL_HEIGHT, viewport.value.height - 32)
  if (axis === 'x' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault()
    const delta = e.key === 'ArrowRight' ? step : -step
    liveWidth.value = clampModalDimension(shownWidth.value + delta, MIN_MODAL_WIDTH, maxW) ?? liveWidth.value
    prefs.updateLayout({ modalWidth: liveWidth.value })
  } else if (axis === 'y' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    e.preventDefault()
    const delta = e.key === 'ArrowDown' ? step : -step
    liveHeight.value = clampModalDimension(shownHeight.value + delta, MIN_MODAL_HEIGHT, maxH) ?? liveHeight.value
    prefs.updateLayout({ modalHeight: liveHeight.value })
  }
}

const dialogContentProps = computed(() => ({
  ...(isFullscreen.value
    ? {}
    : {
        'data-resizing': isResizing.value ? 'true' : undefined,
        style: {
          width: `${shownWidth.value}px`,
          height: `${shownHeight.value}px`
        }
      }),
  onEscapeKeyDown: (e: KeyboardEvent) => {
    if (view.value && document.querySelector('#ferry-editor-surface .cm-search')) {
      e.preventDefault()
      closeSearchPanel(view.value)
    }
  }
}))

const headerUi = {
  header: 'py-2.5 pe-14 sm:pe-14',
  wrapper: 'min-w-0 flex-1',
  title: 'truncate',
  description: 'mt-0 text-xs'
}
const modalUi = computed(() =>
  isFullscreen.value
    ? { ...headerUi, content: 'flex flex-col', body: 'p-0 sm:p-0 flex-1 min-h-0 flex flex-col overflow-hidden' }
    : {
        ...headerUi,
        content: 'max-w-none max-h-[calc(100dvh-2rem)] sm:max-h-[calc(100dvh-2rem)] flex flex-col',
        body: 'p-0 sm:p-0 flex-1 min-h-0 flex flex-col overflow-hidden'
      }
)

// --- Keyboard Shortcuts inside Editor ---
function onWheel(e: WheelEvent): void {
  if (e.ctrlKey || e.metaKey) {
    e.preventDefault()
    const delta = e.deltaY < 0 ? 2 : -2
    prefs.updateConfig({ fontSize: prefs.config.fontSize + delta })
  }
}

function onEditorKeydown(e: KeyboardEvent): void {
  const mod = e.ctrlKey || e.metaKey
  if (e.key === 'F11' && !mod && !e.altKey && !e.shiftKey) {
    e.preventDefault()
    e.stopPropagation()
    toggleFullscreen()
    return
  }
  const key = e.key.toLowerCase()
  if (!mod && e.shiftKey && e.altKey && key === 'f') {
    e.preventDefault()
    onFormat()
    return
  }
  if (!mod || e.altKey) return
  if (key === 's' && !e.shiftKey) {
    e.preventDefault()
    void onSave()
  } else if (key === 'p' && !e.shiftKey) {
    e.preventDefault()
    openQuickOpen('')
  } else if (key === 'p' && e.shiftKey) {
    e.preventDefault()
    openQuickOpen('>')
  } else if (key === 'g' && !e.shiftKey) {
    e.preventDefault()
    openQuickOpen(':')
  } else if (key === 'w' && !e.shiftKey && activeKey.value) {
    e.preventDefault()
    void onCloseTab(activeKey.value)
  }
}

onMounted(() => window.addEventListener('resize', onWindowResize))
onBeforeUnmount(() => {
  window.removeEventListener('resize', onWindowResize)
  onResizePointerUp()
  removeEditorCustomCss()
})

const filePath = computed(() =>
  activeTab.value && activeTab.value.kind !== 'virtual'
    ? activeTab.value.remotePath ?? activeTab.value.localTempPath ?? null
    : null
)
const modalTitle = computed(() => {
  if (!activeTab.value) return 'Editor'
  if (activeTab.value.kind === 'virtual') return `Personalize: ${activeTab.value.title}`
  return filePath.value?.split(/[\\/]/).pop() || activeTab.value.title
})
const modalDescription = computed(() => {
  if (!filePath.value) return undefined
  const cut = Math.max(filePath.value.lastIndexOf('/'), filePath.value.lastIndexOf('\\'))
  return filePath.value.slice(0, cut) || '/'
})
</script>

<template>
  <UModal
    :open="open"
    :title="modalTitle"
    :description="modalDescription"
    :fullscreen="isFullscreen"
    :content="dialogContentProps"
    :ui="modalUi"
    @update:open="onUpdateOpen"
  >
    <template #description>
      <span class="block truncate" :title="filePath ?? undefined">{{ modalDescription }}</span>
    </template>
    <template #actions>
      <UBadge v-if="isDirty" color="warning" variant="subtle" size="sm">Unsaved</UBadge>
      <UTooltip v-if="canDiff" text="View diff against server">
        <UButton
          icon="i-lucide-file-diff"
          size="xs"
          :color="hasConflict ? 'warning' : 'neutral'"
          :variant="hasConflict ? 'soft' : 'ghost'"
          aria-label="View diff against server"
          @click="diffOpen = true"
        />
      </UTooltip>
      <UTooltip v-if="!isVirtual" text="Open in external editor">
        <UButton
          icon="i-lucide-external-link"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Open in external editor"
          @click="onOpenExternal"
        />
      </UTooltip>
      <EditorCustomizePopover @set-size-preset="setSizePreset" />
      <UTooltip :text="isFullscreen ? 'Exit fullscreen (F11)' : 'Fullscreen (F11)'">
        <UButton
          :icon="isFullscreen ? 'i-lucide-minimize-2' : 'i-lucide-maximize-2'"
          size="xs"
          color="neutral"
          variant="ghost"
          :aria-label="isFullscreen ? 'Exit fullscreen' : 'Fullscreen'"
          @click="toggleFullscreen"
        />
      </UTooltip>
      <UButton
        icon="i-lucide-save"
        size="xs"
        color="primary"
        :loading="saving"
        :disabled="!isDirty"
        @click="onSave"
      >
        Save
      </UButton>
    </template>

    <template #body>
      <div
        id="ferry-editor-surface"
        class="relative flex h-full flex-col overflow-hidden"
        :class="isResizing ? '!transition-none select-none' : ''"
        @keydown="onEditorKeydown"
        @wheel="onWheel"
      >
        <EditorTabBar
          v-if="prefs.config.layout.showTabBar && tabs.length > 0"
          :tabs="tabBarItems"
          :active-key="activeKey"
          @select="(k) => { activeKey = k }"
          @close="onCloseTab"
          @quick-open="openQuickOpen('')"
        />

        <EditorToolbar
          v-if="prefs.config.layout.showToolbar"
          :word-wrap="prefs.config.wordWrap"
          :can-format="activeLanguageId === 'json' || !isVirtual"
          :can-reload="!isVirtual"
          :can-ask-companion="!isVirtual"
          :enable-user-macros="prefs.config.enableUserMacros"
          :macro-names="prefs.macroNames"
          @find="view && openSearchPanel(view)"
          @quick-open="openQuickOpen('>')"
          @format="onFormat"
          @transform="onTransform"
          @run-macro="onRunMacro"
          @toggle-wrap="prefs.updateConfig({ wordWrap: !prefs.config.wordWrap })"
          @reload="onReload"
          @ask-companion="onAskCompanion"
        />

        <div
          v-if="hasConflict"
          role="alert"
          class="flex flex-wrap items-center justify-between gap-2 border-b border-warning/30 bg-warning/10 px-4 py-2 text-xs"
        >
          <span class="font-medium text-warning">This file changed on the server since you opened it.</span>
          <div class="flex items-center gap-1.5">
            <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-file-diff" @click="diffOpen = true">
              View Diff
            </UButton>
            <UButton size="xs" color="warning" :loading="resolvingConflict" @click="onOverwriteServer">
              Overwrite server
            </UButton>
            <UButton size="xs" color="neutral" variant="ghost" :disabled="resolvingConflict" @click="onDiscardConflict">
              Discard
            </UButton>
          </div>
        </div>

        <div v-if="loading" role="status" aria-label="Loading file editor" class="flex h-full flex-col gap-2.5 p-4">
          <USkeleton v-for="i in 8" :key="i" class="h-3.5" :style="{ width: `${45 + ((i * 23) % 45)}%` }" />
        </div>

        <div v-else class="ferry-editor min-h-0 flex-1 w-full overflow-hidden text-sm">
          <Codemirror
            :key="activeKey ?? 'empty'"
            v-model="contentModel"
            :extensions="extensions"
            :autofocus="true"
            :indent-with-tab="true"
            :tab-size="prefs.config.tabSize"
            @ready="handleReady"
          />
        </div>

        <EditorStatusBar
          v-if="prefs.config.layout.showStatusBar"
          :line="cursorState.line"
          :col="cursorState.col"
          :selection-length="cursorState.selectionLength"
          :language-id="activeLanguageId"
          :indent-mode="prefs.config.indentMode"
          :tab-size="prefs.config.tabSize"
          :line-ending="lineEnding"
          :has-bom="hasBom"
          :file-size="activeBuffer?.fileSize ?? null"
          :error-count="diagnosticsSummary.errors"
          :warning-count="diagnosticsSummary.warnings"
          :sync-status="syncStatus"
          :via-sudo="Boolean(activeEdit?.viaSudo)"
          @go-to-line="openQuickOpen(':')"
          @next-diagnostic="onNextDiagnostic"
          @toggle-indent-mode="prefs.updateConfig({ indentMode: prefs.config.indentMode === 'spaces' ? 'tabs' : 'spaces' })"
          @toggle-line-ending="onToggleLineEnding"
          @toggle-bom="onToggleBom"
          @select-language="(id) => { if (activeKey) ensureBuffer(activeKey).languageOverride = id }"
        />

        <!-- Smooth pointer/keyboard resize handles (hidden in Fullscreen) -->
        <template v-if="!isFullscreen">
          <div
            role="separator"
            tabindex="0"
            aria-orientation="vertical"
            aria-label="Resize editor left edge"
            class="absolute inset-y-0 left-0 z-20 w-2 cursor-ew-resize hover:bg-primary/20 focus-visible:bg-primary/60 focus-visible:outline-none"
            @pointerdown="onResizePointerDown('left', $event)"
            @dblclick="setSizePreset('medium')"
            @keydown="onResizeKeydown('x', $event)"
          />
          <div
            role="separator"
            tabindex="0"
            aria-orientation="vertical"
            aria-label="Resize editor right edge"
            class="absolute inset-y-0 right-0 z-20 w-2 cursor-ew-resize hover:bg-primary/20 focus-visible:bg-primary/60 focus-visible:outline-none"
            @pointerdown="onResizePointerDown('right', $event)"
            @dblclick="setSizePreset('medium')"
            @keydown="onResizeKeydown('x', $event)"
          />
          <div
            role="separator"
            tabindex="0"
            aria-orientation="horizontal"
            aria-label="Resize editor bottom edge"
            class="absolute inset-x-0 bottom-0 z-20 h-2 cursor-ns-resize hover:bg-primary/20 focus-visible:bg-primary/60 focus-visible:outline-none"
            @pointerdown="onResizePointerDown('bottom', $event)"
            @dblclick="setSizePreset('medium')"
            @keydown="onResizeKeydown('y', $event)"
          />
          <div
            aria-hidden="true"
            class="absolute right-0 bottom-0 z-30 size-3 cursor-nwse-resize"
            @pointerdown="onResizePointerDown('bottom-right', $event)"
            @dblclick="setSizePreset('medium')"
          />
        </template>
      </div>
    </template>
  </UModal>

  <EditorQuickOpen
    v-model:open="quickOpenVisible"
    :initial-query="quickOpenInitial"
    :tabs="tabBarItems"
    :commands="quickCommands"
    @select-tab="(k) => { activeKey = k }"
    @open-virtual="(id) => sharedDialog.openVirtual(id)"
    @go-to-line="goToLine"
  />

  <FileDiffModal
    v-if="activeEdit && activeTab"
    v-model:open="diffOpen"
    :session-id="activeEdit.sessionId"
    :local-path="activeTab.localTempPath"
    :remote-path="activeTab.remotePath"
    :local-content="contentModel"
    :via-sudo="Boolean(activeEdit.viaSudo)"
    local-label="Your edits"
    remote-label="Server version"
  />
</template>

<style>
.ferry-editor .cm-editor {
  height: 100% !important;
}
.ferry-editor .cm-scroller {
  overflow: auto !important;
}
</style>
