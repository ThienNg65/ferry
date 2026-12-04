<script setup lang="ts">
import { computed } from 'vue'
import type { CompanionEditorMode } from '../../../stores/companion.store'
import FeatureTooltip from '../../shell/FeatureTooltip.vue'

const props = defineProps<{
  wordWrap: boolean
  canFormat: boolean
  canReload: boolean
  canAskCompanion: boolean
  enableUserMacros: boolean
  macroNames: string[]
}>()

const emit = defineEmits<{
  find: []
  quickOpen: []
  format: []
  transform: [id: string]
  runMacro: [name: string]
  toggleWrap: []
  reload: []
  askCompanion: [mode: CompanionEditorMode]
}>()

const transformMenuItems = computed(() => {
  const base = [
    [
      { label: 'Format JSON (Prettify)', icon: 'i-lucide-align-left', onSelect: () => emit('transform', 'format-json') },
      { label: 'Minify JSON', icon: 'i-lucide-minimize-2', onSelect: () => emit('transform', 'minify-json') },
      { label: 'Trim trailing whitespace', icon: 'i-lucide-scissors', onSelect: () => emit('transform', 'trim-whitespace') }
    ],
    [
      { label: 'Sort lines (A → Z)', icon: 'i-lucide-arrow-up-az', onSelect: () => emit('transform', 'sort-asc') },
      { label: 'Sort lines (Z → A)', icon: 'i-lucide-arrow-down-za', onSelect: () => emit('transform', 'sort-desc') },
      { label: 'Deduplicate lines', icon: 'i-lucide-list-filter', onSelect: () => emit('transform', 'dedupe') }
    ],
    [
      { label: 'Base64 Encode', icon: 'i-lucide-lock', onSelect: () => emit('transform', 'b64-encode') },
      { label: 'Base64 Decode', icon: 'i-lucide-unlock', onSelect: () => emit('transform', 'b64-decode') },
      { label: 'URL Encode', icon: 'i-lucide-link', onSelect: () => emit('transform', 'url-encode') },
      { label: 'URL Decode', icon: 'i-lucide-unlink', onSelect: () => emit('transform', 'url-decode') },
      { label: 'Insert UUID v4', icon: 'i-lucide-fingerprint', onSelect: () => emit('transform', 'uuid') }
    ]
  ]
  if (props.enableUserMacros && props.macroNames.length > 0) {
    base.push(
      props.macroNames.map((name) => ({
        label: `Macro: ${name}`,
        icon: 'i-lucide-play',
        onSelect: () => emit('runMacro', name)
      }))
    )
  }
  return base
})

const companionMenuItems = computed(() => [
  [
    { label: 'Explain this config / code', icon: 'i-lucide-message-square-question', onSelect: () => emit('askCompanion', 'explain') },
    { label: 'Review for risks before save', icon: 'i-lucide-shield-check', onSelect: () => emit('askCompanion', 'review') },
    { label: 'Help fix syntax / issues', icon: 'i-lucide-wrench', onSelect: () => emit('askCompanion', 'fix') }
  ]
])
</script>

<template>
  <div class="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-muted bg-muted/25 px-2.5 py-1">
    <div class="flex flex-wrap items-center gap-1">
      <UTooltip text="Find & Replace (Ctrl+F / Ctrl+H)">
        <UButton icon="i-lucide-search" size="xs" color="neutral" variant="ghost" aria-label="Find and replace" @click="emit('find')" />
      </UTooltip>
      <UTooltip text="Quick Open / Commands / Go to Line (Ctrl+P)">
        <UButton icon="i-lucide-command" size="xs" color="neutral" variant="ghost" aria-label="Quick open and commands" @click="emit('quickOpen')" />
      </UTooltip>

      <USeparator orientation="vertical" class="mx-0.5 h-4" />

      <UTooltip text="Format document (Shift+Alt+F)">
        <UButton
          icon="i-lucide-align-left"
          size="xs"
          color="neutral"
          variant="ghost"
          :disabled="!canFormat"
          aria-label="Format document"
          @click="emit('format')"
        />
      </UTooltip>

      <UDropdownMenu :items="transformMenuItems">
        <FeatureTooltip tooltip-id="editorToolsMenu">
          <UButton
            icon="i-lucide-braces"
            trailing-icon="i-lucide-chevron-down"
            size="xs"
            color="neutral"
            variant="ghost"
            label="Tools"
            aria-label="Text transforms and macros"
          />
        </FeatureTooltip>
      </UDropdownMenu>

      <UTooltip text="Toggle word wrap">
        <UButton
          icon="i-lucide-wrap-text"
          size="xs"
          :color="wordWrap ? 'primary' : 'neutral'"
          :variant="wordWrap ? 'soft' : 'ghost'"
          :aria-pressed="wordWrap"
          aria-label="Toggle word wrap"
          @click="emit('toggleWrap')"
        />
      </UTooltip>
    </div>

    <div class="flex items-center gap-1">
      <UTooltip text="Reload from disk">
        <UButton
          icon="i-lucide-refresh-cw"
          size="xs"
          color="neutral"
          variant="ghost"
          :disabled="!canReload"
          aria-label="Reload file"
          @click="emit('reload')"
        />
      </UTooltip>

      <UDropdownMenu v-if="canAskCompanion" :items="companionMenuItems">
        <FeatureTooltip tooltip-id="editorAskAi">
          <UButton
            icon="i-lucide-sparkles"
            size="xs"
            color="neutral"
            variant="ghost"
            label="Ask AI"
            :ui="{ leadingIcon: 'text-primary' }"
            aria-label="Ask Ferry Companion"
          />
        </FeatureTooltip>
      </UDropdownMenu>
    </div>
  </div>
</template>
