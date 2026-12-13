<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { KEYWORD_CLASSES } from '../../utils/keywordHighlight'
import FeatureTooltip from '../shell/FeatureTooltip.vue'
import { useAnimatedNumber } from '../../composables/useAnimatedNumber'
import { FERRY_INTERACTION_LIMITS } from '../../utils/motionTokens'

const props = withDefaults(defineProps<{
  modelValue: string
  matchCount: number
  currentMatch: number
  caseSensitive: boolean
  isRegex: boolean
  filterOnly?: boolean
  regexError?: string | null
  keywords?: string[]
  searchPending?: boolean
  placeholder?: string
  showLogControls?: boolean
  showClose?: boolean
}>(), {
  showLogControls: true,
  showClose: false
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  'update:caseSensitive': [value: boolean]
  'update:isRegex': [value: boolean]
  'update:filterOnly': [value: boolean]
  addKeyword: [keyword: string]
  removeKeyword: [index: number]
  clearKeywords: []
  next: []
  prev: []
  close: []
}>()

const keywordDraft = ref('')
const animatedCurrentMatch = useAnimatedNumber(() => props.currentMatch)
const animatedMatchCount = useAnimatedNumber(() => props.matchCount)

function submitKeyword(): void {
  const value = keywordDraft.value.trim()
  if (value) {
    emit('addKeyword', value)
  }
  keywordDraft.value = ''
}

const rootRef = ref<HTMLDivElement | null>(null)
const inputRef = ref<{ inputRef?: HTMLInputElement } | HTMLInputElement | null>(null)

function focusInput(): void {
  void nextTick(() => {
    const el =
      inputRef.value && 'inputRef' in inputRef.value
        ? inputRef.value.inputRef
        : (inputRef.value as HTMLInputElement | null)
    if (el) {
      el.focus()
      el.select()
    }
  })
}

function clearQuery(): void {
  emit('update:modelValue', '')
  focusInput()
}

function contains(target: EventTarget | null): boolean {
  return target instanceof Node && (rootRef.value?.contains(target) ?? false)
}

defineExpose({
  focusInput,
  contains
})

// The bar is always visible now; the keyword row only shows once opened or populated.
const highlightOpen = ref(false)

function closeKeywordInput(e: KeyboardEvent): void {
  highlightOpen.value = false
  keywordDraft.value = ''
  ;(e.target as HTMLElement | null)?.blur()
  if (!props.modelValue) {
    emit('close')
  }
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Enter') {
    e.preventDefault()
    if (e.shiftKey) {
      emit('prev')
    } else {
      emit('next')
    }
  } else if (e.key === 'Escape') {
    e.preventDefault()
    emit('close')
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
    e.preventDefault()
    focusInput()
  } else if (e.altKey && e.key.toLowerCase() === 'c') {
    e.preventDefault()
    emit('update:caseSensitive', !props.caseSensitive)
  } else if (e.altKey && e.key.toLowerCase() === 'r') {
    e.preventDefault()
    emit('update:isRegex', !props.isRegex)
  } else if (props.showLogControls && e.altKey && e.key.toLowerCase() === 'f') {
    e.preventDefault()
    emit('update:filterOnly', !props.filterOnly)
  }
}
</script>

<template>
  <div
    ref="rootRef"
    class="flex flex-col gap-1.5 border-b border-muted bg-muted/80 px-2.5 py-1.5 text-xs"
  >
    <div class="flex flex-wrap items-center gap-1.5">
    <div class="relative flex min-w-[140px] max-w-sm flex-1 items-center">
      <UInput
        ref="inputRef"
        :model-value="modelValue"
        :placeholder="placeholder || 'Find or filter log (Ctrl+F)…'"
        icon="i-lucide-search"
        size="xs"
        class="w-full"
        :ui="{ trailing: 'pointer-events-auto gap-0.5 pe-1', base: modelValue.length > 0 ? 'pe-24' : 'pe-[4.5rem]' }"
        :color="regexError ? 'error' : 'neutral'"
        @update:model-value="emit('update:modelValue', String($event))"
        @keydown="onKeydown"
      >
        <template #trailing>
          <button
            v-if="modelValue.length > 0"
            type="button"
            aria-label="Clear search"
            class="ferry-pressable cursor-pointer rounded p-0.5 text-muted transition-colors hover:text-default"
            title="Clear search"
            @click="clearQuery"
          >
            <UIcon name="i-lucide-x" class="size-3.5" />
          </button>
          <FeatureTooltip tooltip-id="logMatchCase">
            <button
              type="button"
              aria-label="Match Case (Alt+C)"
              :aria-pressed="caseSensitive"
              class="ferry-pressable h-5 min-w-6 cursor-pointer rounded px-1 font-mono text-2xs transition-colors"
              :class="caseSensitive ? 'bg-primary/15 text-primary' : 'text-muted hover:bg-muted hover:text-default'"
              @click="emit('update:caseSensitive', !caseSensitive)"
            >
              Aa
            </button>
          </FeatureTooltip>
          <FeatureTooltip tooltip-id="logRegex">
            <button
              type="button"
              aria-label="Use Regular Expression (Alt+R)"
              :aria-pressed="isRegex"
              class="ferry-pressable h-5 min-w-6 cursor-pointer rounded px-1 font-mono text-2xs transition-colors"
              :class="isRegex ? 'bg-primary/15 text-primary' : 'text-muted hover:bg-muted hover:text-default'"
              @click="emit('update:isRegex', !isRegex)"
            >
              .*
            </button>
          </FeatureTooltip>
        </template>
      </UInput>
    </div>

    <!-- Match counter / status -->
    <div aria-live="polite" role="status" class="flex items-center px-1 text-2xs font-mono shrink-0 select-none">
      <span
        v-if="regexError"
        class="rounded px-1.5 py-0.5 bg-error/15 text-error ring-1 ring-error/20 font-medium truncate max-w-[160px]"
        :title="regexError"
      >
        Invalid regex
      </span>
      <span
        v-else-if="modelValue.length > 0 && matchCount > 0"
        class="rounded px-1.5 py-0.5 bg-default/80 border border-muted text-muted font-medium"
      >
        <span class="font-bold text-default">{{ Math.round(animatedCurrentMatch) }}</span> of {{ Math.round(animatedMatchCount) }}
      </span>
      <span
        v-else-if="modelValue.length > 0 && !searchPending && matchCount === 0"
        class="rounded px-1.5 py-0.5 bg-error/15 text-error ring-1 ring-error/20 font-medium"
      >
        No matches
      </span>
    </div>

    <!-- Navigation buttons (only relevant when not in filter-only mode or when matches exist) -->
    <UTooltip text="Previous match (Shift+Enter)">
      <UButton
        aria-label="Previous match (Shift+Enter)"
        icon="i-lucide-chevron-up"
        color="neutral"
        variant="ghost"
        size="xs"
        class="ferry-pressable"
        :disabled="matchCount === 0 && !searchPending"
        @click="emit('prev')"
      />
    </UTooltip>
    <UTooltip text="Next match (Enter)">
      <UButton
        aria-label="Next match (Enter)"
        icon="i-lucide-chevron-down"
        color="neutral"
        variant="ghost"
        size="xs"
        class="ferry-pressable"
        :disabled="matchCount === 0 && !searchPending"
        @click="emit('next')"
      />
    </UTooltip>

    <!-- Options: Case Sensitivity, Regex & Filter Mode -->
    <div class="h-4 w-px bg-muted mx-0.5" />

    <template v-if="showLogControls">
      <FeatureTooltip tooltip-id="logFilterMode">
        <UButton
          aria-label="Filter mode: only display matching lines (Alt+F)"
          :aria-pressed="Boolean(filterOnly)"
          icon="i-lucide-filter"
          size="xs"
          :color="filterOnly ? 'primary' : 'neutral'"
          :variant="filterOnly ? 'soft' : 'ghost'"
          class="ferry-pressable px-1.5"
          @click="emit('update:filterOnly', !filterOnly)"
        />
      </FeatureTooltip>

      <FeatureTooltip tooltip-id="logHighlightKeywords">
        <UButton
          aria-label="Highlight keywords"
          :aria-expanded="highlightOpen || (keywords?.length ?? 0) > 0"
          :aria-pressed="highlightOpen || (keywords?.length ?? 0) > 0"
          icon="i-lucide-highlighter"
          size="xs"
          :color="highlightOpen || (keywords?.length ?? 0) > 0 ? 'primary' : 'neutral'"
          :variant="highlightOpen || (keywords?.length ?? 0) > 0 ? 'soft' : 'ghost'"
          class="ferry-pressable px-1.5"
          @click="highlightOpen = !highlightOpen"
        />
      </FeatureTooltip>
    </template>

    <slot />

    <UTooltip v-if="showClose" text="Close search (Esc)">
      <UButton
        aria-label="Close search"
        icon="i-lucide-x"
        color="neutral"
        variant="ghost"
        size="xs"
        class="ferry-pressable"
        @click="emit('close')"
      />
    </UTooltip>
    </div>

    <!-- Keyword Highlight Chips Row -->
    <Transition name="slide-down">
    <div v-if="showLogControls && (highlightOpen || (keywords?.length ?? 0) > 0)" class="flex flex-wrap items-center gap-1.5 border-t border-muted/60 pt-1.5">
      <span class="inline-flex items-center gap-1 text-2xs font-medium text-muted select-none">
        <UIcon name="i-lucide-highlighter" class="size-3.5" />
        Highlight
      </span>
      <TransitionGroup
        :name="(keywords?.length ?? 0) <= FERRY_INTERACTION_LIMITS.maxFlipListItems ? 'ferry-list' : undefined"
        tag="div"
        class="flex flex-wrap items-center gap-1.5"
      >
        <span
          v-for="(keyword, kIdx) in (keywords ?? [])"
          :key="keyword"
          class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-2xs font-medium"
          :class="KEYWORD_CLASSES[kIdx % KEYWORD_CLASSES.length]"
        >
          {{ keyword }}
          <button
            type="button"
            class="ferry-pressable leading-none opacity-70 hover:opacity-100 cursor-pointer"
            :aria-label="`Remove ${keyword}`"
            @click="emit('removeKeyword', kIdx)"
          >
            ×
          </button>
        </span>
      </TransitionGroup>
      <UInput
        v-if="(keywords?.length ?? 0) < KEYWORD_CLASSES.length"
        v-model="keywordDraft"
        size="xs"
        placeholder="Add keyword, press Enter…"
        class="w-44"
        @keyup.enter="submitKeyword"
        @keydown.escape.stop="closeKeywordInput"
      />
      <UButton
        v-if="(keywords?.length ?? 0) > 0"
        label="Clear"
        size="xs"
        color="neutral"
        variant="ghost"
        class="ferry-pressable"
        @click="emit('clearKeywords')"
      />
    </div>
    </Transition>
  </div>
</template>
