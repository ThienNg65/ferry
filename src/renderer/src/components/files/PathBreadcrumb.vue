<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId, watch } from 'vue'
import CopyIcon from '../shell/CopyIcon.vue'
import { useNotify } from '../../composables/useNotify'
import { useScrollFade } from '../../composables/useScrollFade'
import { useUiStore } from '../../stores/ui.store'
import { collapseBreadcrumbSegments, parseBreadcrumbSegments, type BreadcrumbSegment } from '../../utils/pathBreadcrumb'

const props = defineProps<{ path: string }>()
const emit = defineEmits<{ navigate: [path: string] }>()

const notify = useNotify()
const copyKey = `breadcrumb-path-${useId()}`
const ui = useUiStore()
const editing = ref(false)
const editFocusSettled = ref(false)
const draft = ref(props.path)
const rootEl = ref<HTMLElement | null>(null)
const editInputRef = ref<{ inputRef?: HTMLInputElement } | null>(null)

const segments = computed(() => (props.path.trim() ? parseBreadcrumbSegments(props.path) : []))
const breadcrumbs = computed(() => collapseBreadcrumbSegments(segments.value))
const collapsedMenuItems = computed(() =>
  breadcrumbs.value.collapsed.map((seg) => ({
    label: seg.label,
    icon: 'i-lucide-folder',
    onSelect: () => emit('navigate', seg.fullPath)
  }))
)
const strip = ref<HTMLElement | null>(null)
useScrollFade(strip, () => props.path)
const stripWidth = ref(0)
const effectiveShorten = computed(
  () => ui.shortenPath || (stripWidth.value > 0 && stripWidth.value < 300 && segments.value.length > 2)
)

function scrollToEnd(): void {
  if (!effectiveShorten.value && strip.value) {
    strip.value.scrollLeft = strip.value.scrollWidth
  }
}

watch(() => [props.path, editing.value, effectiveShorten.value], () => void nextTick(scrollToEnd), { flush: 'post' })
watch(
  strip,
  (el, _prev, onCleanup) => {
    if (!el || typeof ResizeObserver === 'undefined') return
    stripWidth.value = el.clientWidth
    const observer = new ResizeObserver(() => {
      stripWidth.value = el.clientWidth
      scrollToEnd()
    })
    observer.observe(el)
    onCleanup(() => observer.disconnect())
  },
  { flush: 'post', immediate: true }
)
onMounted(scrollToEnd)

function startEdit(): void {
  draft.value = props.path
  editFocusSettled.value = false
  editing.value = true
  void nextTick(() => {
    const el = editInputRef.value?.inputRef
    if (el) {
      el.focus()
      el.select()
    }
    requestAnimationFrame(() => {
      if (!editing.value) return
      const cur = editInputRef.value?.inputRef
      if (cur && document.activeElement !== cur) {
        cur.focus()
        cur.select()
      }
      editFocusSettled.value = true
    })
  })
}

function restorePaneFocus(): void {
  void nextTick(() => {
    rootEl.value?.closest<HTMLElement>('[data-pane]')?.focus({ preventScroll: true })
  })
}

function submit(): void {
  editing.value = false
  editFocusSettled.value = false
  if (draft.value && draft.value !== props.path) {
    emit('navigate', draft.value)
  }
  restorePaneFocus()
}

function cancelEdit(restoreFocus = false): void {
  draft.value = props.path
  editing.value = false
  editFocusSettled.value = false
  if (restoreFocus) {
    restorePaneFocus()
  }
}

function onEditBlur(event: FocusEvent): void {
  if (!editFocusSettled.value) return
  if (event.relatedTarget instanceof Node && rootEl.value?.contains(event.relatedTarget)) {
    return
  }
  cancelEdit()
}

function onSegmentClick(segment: BreadcrumbSegment, isLast: boolean): void {
  if (isLast) {
    startEdit()
    return
  }
  emit('navigate', segment.fullPath)
}

async function copyCurrentPath(): Promise<void> {
  if (!props.path) return
  try {
    await navigator.clipboard.writeText(props.path)
    notify.success('Path copied', props.path, { log: false, copyKey })
  } catch (e) {
    notify.error('Could not copy path', e instanceof Error ? e.message : String(e))
  }
}
</script>

<template>
  <div ref="rootEl" class="min-w-0 flex-1 px-0.5">
    <UInput
      v-if="editing"
      ref="editInputRef"
      v-model="draft"
      size="xs"
      class="w-full font-mono"
      autofocus
      @keyup.enter="submit"
      @keydown.esc.stop="cancelEdit(true)"
      @blur="onEditBlur"
    />
    <div v-else class="group flex min-w-0 flex-1 items-center gap-0.5 text-xs">
      <div
        ref="strip"
        class="flex min-w-0 flex-1 items-center gap-0.5"
        :class="effectiveShorten ? 'overflow-hidden' : 'ferry-scroll-fade-x overflow-x-auto scrollbar-none touch-pan-x'"
        @click.self="startEdit"
      >
        <template v-if="effectiveShorten">
          <button
            v-if="breadcrumbs.root"
            type="button"
            class="ferry-pressable shrink-0 min-h-6 rounded px-1 transition-colors hover:bg-elevated focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-primary"
            :class="
              !breadcrumbs.current
                ? 'font-medium text-highlighted'
                : 'text-default/80 hover:text-highlighted'
            "
            :title="!breadcrumbs.current ? 'Click to edit path' : `Go to ${breadcrumbs.root.fullPath}`"
            @click="onSegmentClick(breadcrumbs.root, !breadcrumbs.current)"
          >
            {{ breadcrumbs.root.label }}
          </button>
          <template v-if="breadcrumbs.collapsed.length > 0">
            <span
              v-if="breadcrumbs.root && breadcrumbs.root.label !== '/' && !breadcrumbs.root.label.endsWith('\\')"
              class="shrink-0 select-none text-muted"
            >
              /
            </span>
            <UDropdownMenu :items="collapsedMenuItems">
              <button
                type="button"
                aria-label="Parent directories"
                title="Parent directories"
                class="ferry-pressable shrink-0 min-h-6 rounded px-1 text-default/80 transition-colors hover:bg-elevated hover:text-highlighted focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-primary"
              >
                …
              </button>
            </UDropdownMenu>
            <span class="shrink-0 select-none text-muted">{{ breadcrumbs.root?.label.endsWith('\\') ? '\\' : '/' }}</span>
          </template>
          <button
            v-if="breadcrumbs.current"
            type="button"
            class="ferry-pressable min-w-0 truncate min-h-6 rounded px-1 font-medium text-highlighted transition-colors hover:bg-elevated focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-primary"
            :title="`${breadcrumbs.current.fullPath} (click to edit path)`"
            @click="onSegmentClick(breadcrumbs.current, true)"
          >
            {{ breadcrumbs.current.label }}
          </button>
        </template>
        <template v-else>
          <template v-for="(seg, idx) in segments" :key="seg.fullPath">
            <button
              type="button"
              class="ferry-pressable shrink-0 min-h-6 rounded px-1 transition-colors hover:bg-elevated focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-primary"
              :class="
                idx === segments.length - 1
                  ? 'font-medium text-highlighted'
                  : 'text-default/80 hover:text-highlighted'
              "
              :title="idx === segments.length - 1 ? 'Click to edit path' : `Go to ${seg.fullPath}`"
              @click="onSegmentClick(seg, idx === segments.length - 1)"
            >
              {{ seg.label }}
            </button>
            <span
              v-if="idx < segments.length - 1 && seg.label !== '/' && !seg.label.endsWith('\\')"
              class="shrink-0 select-none text-muted"
            >
              {{ segments[0]?.label.endsWith('\\') ? '\\' : '/' }}
            </span>
          </template>
        </template>
        <div
          aria-hidden="true"
          title="Click to edit path"
          class="min-w-4 flex-1 self-stretch cursor-text"
          @click="startEdit"
        />
      </div>
      <div
        class="flex shrink-0 items-center gap-0.5 opacity-60 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
      >
        <UTooltip text="Edit path">
          <UButton
            icon="i-lucide-pencil"
            color="neutral"
            variant="ghost"
            size="xs"
            class="ferry-pressable"
            aria-label="Edit path"
            @click="startEdit"
          />
        </UTooltip>
        <UTooltip text="Copy path">
          <UButton
            color="neutral"
            variant="ghost"
            size="xs"
            class="ferry-pressable"
            aria-label="Copy path"
            @click="copyCurrentPath"
          >
            <template #leading>
              <CopyIcon :copy-key="copyKey" icon-class="size-4" />
            </template>
          </UButton>
        </UTooltip>
      </div>
    </div>
  </div>
</template>
