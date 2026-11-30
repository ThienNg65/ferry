<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { EditorTabBarItem } from './EditorTabBar.vue'

export interface QuickOpenCommand {
  id: string
  label: string
  icon: string
  shortcut?: string
  onSelect: () => void
}

const props = defineProps<{
  open: boolean
  initialQuery?: string
  tabs: EditorTabBarItem[]
  commands: QuickOpenCommand[]
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  selectTab: [key: string]
  openVirtual: [id: 'config' | 'css' | 'snippets' | 'macros']
  goToLine: [line: number, col?: number]
}>()

const query = ref('')
const activeIdx = ref(0)
const inputHostRef = ref<{ inputRef?: HTMLInputElement } | null>(null)

watch(
  () => [props.open, props.initialQuery] as const,
  async ([isOpen, initial]) => {
    if (isOpen) {
      query.value = initial ?? ''
      activeIdx.value = 0
      await nextTick()
      inputHostRef.value?.inputRef?.focus()
    }
  }
)

interface QuickItem {
  id: string
  label: string
  hint?: string
  icon: string
  run: () => void
}

const VIRTUAL_FILES: Array<{ id: 'config' | 'css' | 'snippets' | 'macros'; label: string; icon: string }> = [
  { id: 'config', label: 'editor.config.json (Settings)', icon: 'i-lucide-braces' },
  { id: 'css', label: 'editor.custom.css (Scoped Styles)', icon: 'i-lucide-palette' },
  { id: 'snippets', label: 'editor.snippets.json (Snippets)', icon: 'i-lucide-code-2' },
  { id: 'macros', label: 'editor.macros.js (Worker Macros)', icon: 'i-lucide-terminal' }
]

const mode = computed<'line' | 'command' | 'files'>(() => {
  if (query.value.startsWith(':')) return 'line'
  if (query.value.startsWith('>')) return 'command'
  return 'files'
})

const items = computed<QuickItem[]>(() => {
  const raw = query.value
  if (mode.value === 'line') {
    const match = raw.slice(1).trim().match(/^(\d+)(?::(\d+))?$/)
    if (!match) {
      return [
        {
          id: 'line-hint',
          label: 'Type a line number, e.g. :42 or :42:10',
          icon: 'i-lucide-corner-down-right',
          run: () => {}
        }
      ]
    }
    const lineNum = Math.max(1, Number(match[1]))
    const colNum = match[2] ? Math.max(1, Number(match[2])) : undefined
    return [
      {
        id: 'line-jump',
        label: `Go to line ${lineNum}${colNum ? `, column ${colNum}` : ''}`,
        icon: 'i-lucide-corner-down-right',
        run: () => {
          emit('update:open', false)
          emit('goToLine', lineNum, colNum)
        }
      }
    ]
  }

  if (mode.value === 'command') {
    const needle = raw.slice(1).trim().toLowerCase()
    return props.commands
      .filter((c) => !needle || c.label.toLowerCase().includes(needle))
      .map((c) => ({
        id: c.id,
        label: c.label,
        hint: c.shortcut,
        icon: c.icon,
        run: () => {
          emit('update:open', false)
          c.onSelect()
        }
      }))
  }

  const needle = raw.trim().toLowerCase()
  const openItems: QuickItem[] = props.tabs
    .filter((t) => !needle || t.title.toLowerCase().includes(needle))
    .map((t) => ({
      id: `tab:${t.key}`,
      label: t.title,
      hint: t.dirty ? 'Unsaved' : t.kind === 'virtual' ? 'Config' : t.kind,
      icon: t.kind === 'virtual' ? 'i-lucide-sliders-horizontal' : 'i-lucide-file-text',
      run: () => {
        emit('update:open', false)
        emit('selectTab', t.key)
      }
    }))

  const virtualItems: QuickItem[] = VIRTUAL_FILES
    .filter((v) => !needle || v.label.toLowerCase().includes(needle))
    .map((v) => ({
      id: `virtual:${v.id}`,
      label: v.label,
      hint: 'Personalize',
      icon: v.icon,
      run: () => {
        emit('update:open', false)
        emit('openVirtual', v.id)
      }
    }))

  return [...openItems, ...virtualItems]
})

watch(items, (list) => {
  if (activeIdx.value >= list.length) {
    activeIdx.value = Math.max(0, list.length - 1)
  }
})

function onKeydown(e: KeyboardEvent): void {
  if (e.isComposing) return
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    if (items.value.length > 0) {
      activeIdx.value = (activeIdx.value + 1) % items.value.length
    }
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    if (items.value.length > 0) {
      activeIdx.value = (activeIdx.value - 1 + items.value.length) % items.value.length
    }
  } else if (e.key === 'Enter') {
    e.preventDefault()
    items.value[activeIdx.value]?.run()
  }
}
</script>

<template>
  <UModal
    :open="open"
    :ui="{
      overlay: 'z-[70]',
      content: 'z-[70] sm:max-w-lg p-0 overflow-hidden',
      body: 'p-0 sm:p-0'
    }"
    @update:open="emit('update:open', $event)"
  >
    <template #content>
      <div class="flex flex-col" @keydown="onKeydown">
        <div class="flex items-center gap-2 border-b border-muted px-3 py-2">
          <UIcon name="i-lucide-search" class="size-4 shrink-0 text-muted" />
          <UInput
            ref="inputHostRef"
            v-model="query"
            variant="none"
            size="sm"
            class="flex-1"
            placeholder="Switch file, type > for commands, or :42 for line…"
            aria-label="Quick open, command palette, or go to line"
          />
          <UKbd size="xs">Esc</UKbd>
        </div>

        <div role="listbox" aria-label="Quick open results" class="max-h-72 overflow-y-auto p-1.5">
          <button
            v-for="(item, idx) in items"
            :key="item.id"
            type="button"
            role="option"
            :aria-selected="idx === activeIdx"
            class="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors"
            :class="idx === activeIdx ? 'bg-primary/15 text-highlighted font-medium' : 'text-default hover:bg-muted/60'"
            @mouseenter="activeIdx = idx"
            @click="item.run()"
          >
            <span class="flex min-w-0 items-center gap-2">
              <UIcon :name="item.icon" class="size-3.5 shrink-0 text-muted" />
              <span class="truncate">{{ item.label }}</span>
            </span>
            <span v-if="item.hint" class="shrink-0 font-mono text-2xs text-muted">{{ item.hint }}</span>
          </button>
          <p v-if="items.length === 0" class="px-3 py-4 text-center text-xs text-muted">
            No matching files or commands.
          </p>
        </div>
      </div>
    </template>
  </UModal>
</template>
