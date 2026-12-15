<script setup lang="ts">
import { computed } from 'vue'
import { useEditorPrefsStore } from '../../../stores/editorPrefs.store'
import { useEditorDialog, type EditorVirtualId } from '../../../composables/useEditorDialog'
import {
  MAX_EDITOR_FONT_SIZE,
  MAX_EDITOR_LINE_HEIGHT,
  MIN_EDITOR_FONT_SIZE,
  MIN_EDITOR_LINE_HEIGHT,
  TAB_SIZE_OPTIONS
} from '../../../utils/editorConfig'
import { CUSTOM_FONT_ID, DEFAULT_SCHEME_ID, FONT_PRESETS, SCHEME_OPTIONS } from '../../../utils/terminalAppearance'
import { useLicenseStore } from '../../../stores/license.store'
import { useUpgradeDialog } from '../../../composables/useUpgradeDialog'
import ProBadge from '../../shell/ProBadge.vue'
import HelpTooltip from '../../shell/HelpTooltip.vue'

const emit = defineEmits<{
  setSizePreset: [preset: 'medium' | 'large' | 'fullscreen']
}>()

const prefs = useEditorPrefsStore()
const editorDialog = useEditorDialog()
const license = useLicenseStore()
const upgradeDialog = useUpgradeDialog()

const themeItems = computed(() => SCHEME_OPTIONS.map((s) => ({ label: s.name, value: s.id })))
const fontItems = computed(() => [
  ...FONT_PRESETS.map((f) => ({ label: f.label, value: f.id })),
  { label: 'Custom…', value: CUSTOM_FONT_ID }
])
const tabSizeItems = TAB_SIZE_OPTIONS.map((n) => ({ label: `${n} spaces`, value: n }))

function onSelectTheme(themeId: string): void {
  if (themeId !== DEFAULT_SCHEME_ID && !license.status.isPro) {
    upgradeDialog.open('terminal_customization')
    return
  }
  prefs.updateConfig({ theme: themeId })
}

function onSelectFont(fontId: string): void {
  if (fontId === CUSTOM_FONT_ID && !license.status.isPro) {
    upgradeDialog.open('terminal_customization')
    return
  }
  prefs.updateConfig({ font: fontId })
}

function onToggleMacros(enabled: boolean): void {
  if (enabled && !license.status.isPro) {
    upgradeDialog.open('editor_power_customization')
    return
  }
  prefs.updateConfig({ enableUserMacros: enabled })
}

function openCodeTab(id: EditorVirtualId): void {
  if (!license.status.isPro) {
    upgradeDialog.open('editor_power_customization')
    return
  }
  editorDialog.openVirtual(id)
}
</script>

<template>
  <UPopover :content="{ align: 'end', sideOffset: 6 }">
    <UTooltip text="Customize editor">
      <UButton
        icon="i-lucide-sliders-horizontal"
        size="xs"
        color="neutral"
        variant="ghost"
        aria-label="Customize editor"
      />
    </UTooltip>

    <template #content>
      <div class="flex w-80 max-h-[70vh] flex-col gap-3 overflow-y-auto p-3 text-xs">
        <div class="flex items-center justify-between">
          <span class="font-semibold text-highlighted">Editor Personalization</span>
          <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-rotate-ccw" @click="prefs.resetAll()">
            Reset
          </UButton>
        </div>

        <div class="grid grid-cols-3 gap-1">
          <UButton size="xs" color="neutral" variant="outline" @click="emit('setSizePreset', 'medium')">
            Medium
          </UButton>
          <UButton size="xs" color="neutral" variant="outline" @click="emit('setSizePreset', 'large')">
            Large
          </UButton>
          <UButton size="xs" color="neutral" variant="outline" @click="emit('setSizePreset', 'fullscreen')">
            Fullscreen
          </UButton>
        </div>

        <USeparator />

        <div class="grid grid-cols-2 gap-2">
          <label class="flex flex-col gap-1">
            <span class="inline-flex items-center gap-1 text-2xs text-muted">
              <span>Theme</span>
              <ProBadge />
            </span>
            <USelect
              size="xs"
              :model-value="prefs.config.theme"
              :items="themeItems"
              @update:model-value="(v: string) => onSelectTheme(v)"
            />
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-2xs text-muted">Tab Size</span>
            <USelect
              size="xs"
              :model-value="prefs.config.tabSize"
              :items="tabSizeItems"
              @update:model-value="(v: number) => prefs.updateConfig({ tabSize: Number(v) })"
            />
          </label>
        </div>

        <label class="flex flex-col gap-1">
          <span class="text-2xs text-muted">Font Family</span>
          <USelect
            size="xs"
            :model-value="prefs.config.font"
            :items="fontItems"
            @update:model-value="(v: string) => onSelectFont(v)"
          />
          <UInput
            v-if="prefs.config.font === CUSTOM_FONT_ID"
            size="xs"
            :model-value="prefs.config.fontCustom"
            placeholder="Installed font name"
            @update:model-value="(v: string) => prefs.updateConfig({ fontCustom: v })"
          />
        </label>

        <div class="grid grid-cols-2 gap-2">
          <label class="flex flex-col gap-1">
            <span class="text-2xs text-muted">Font Size (px)</span>
            <UInputNumber
              size="xs"
              :model-value="prefs.config.fontSize"
              :min="MIN_EDITOR_FONT_SIZE"
              :max="MAX_EDITOR_FONT_SIZE"
              @update:model-value="(v: number | null) => { if (typeof v === 'number') prefs.updateConfig({ fontSize: v }) }"
            />
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-2xs text-muted">Line Height</span>
            <UInputNumber
              size="xs"
              :model-value="prefs.config.lineHeight"
              :min="MIN_EDITOR_LINE_HEIGHT"
              :max="MAX_EDITOR_LINE_HEIGHT"
              :step="0.05"
              @update:model-value="(v: number | null) => { if (typeof v === 'number') prefs.updateConfig({ lineHeight: v }) }"
            />
          </label>
        </div>

        <USeparator />

        <div class="flex flex-col gap-2">
          <span class="text-2xs font-medium uppercase tracking-wide text-muted">Panels & Behavior</span>
          <div class="flex items-center justify-between">
            <span>Tab Bar</span>
            <USwitch
              size="xs"
              :model-value="prefs.config.layout.showTabBar"
              @update:model-value="(v: boolean) => prefs.updateLayout({ showTabBar: v })"
            />
          </div>
          <div class="flex items-center justify-between">
            <span>Toolbar</span>
            <USwitch
              size="xs"
              :model-value="prefs.config.layout.showToolbar"
              @update:model-value="(v: boolean) => prefs.updateLayout({ showToolbar: v })"
            />
          </div>
          <div class="flex items-center justify-between">
            <span>Status Bar</span>
            <USwitch
              size="xs"
              :model-value="prefs.config.layout.showStatusBar"
              @update:model-value="(v: boolean) => prefs.updateLayout({ showStatusBar: v })"
            />
          </div>
          <div class="flex items-center justify-between">
            <span>Line Numbers</span>
            <USwitch
              size="xs"
              :model-value="prefs.config.layout.showLineNumbers"
              @update:model-value="(v: boolean) => prefs.updateLayout({ showLineNumbers: v })"
            />
          </div>
          <div class="flex items-center justify-between">
            <span>Show Whitespace</span>
            <USwitch
              size="xs"
              :model-value="prefs.config.layout.showWhitespace"
              @update:model-value="(v: boolean) => prefs.updateLayout({ showWhitespace: v })"
            />
          </div>
          <div class="flex items-center justify-between">
            <span>Word Wrap</span>
            <USwitch
              size="xs"
              :model-value="prefs.config.wordWrap"
              @update:model-value="(v: boolean) => prefs.updateConfig({ wordWrap: v })"
            />
          </div>
          <div class="flex items-center justify-between">
            <span class="inline-flex items-center gap-1">
              <span>Live Lint Checks</span>
              <HelpTooltip tooltip-id="editorLintOnType" />
            </span>
            <USwitch
              size="xs"
              :model-value="prefs.config.lintOnType"
              @update:model-value="(v: boolean) => prefs.updateConfig({ lintOnType: v })"
            />
          </div>
          <div class="flex items-center justify-between">
            <span>Format on Save (JSON)</span>
            <USwitch
              size="xs"
              :model-value="prefs.config.formatOnSave"
              @update:model-value="(v: boolean) => prefs.updateConfig({ formatOnSave: v })"
            />
          </div>
          <div class="flex items-center justify-between">
            <span class="inline-flex items-center gap-1">
              <span>Vim Keymap</span>
              <HelpTooltip tooltip-id="editorVimKeymap" />
            </span>
            <USwitch
              size="xs"
              :model-value="prefs.config.keymap === 'vim'"
              @update:model-value="(v: boolean) => prefs.updateConfig({ keymap: v ? 'vim' : 'default' })"
            />
          </div>
          <div class="flex items-center justify-between">
            <span class="inline-flex items-center gap-1">
              <span>Allow User JS Macros</span>
              <HelpTooltip tooltip-id="editorUserMacros" />
              <ProBadge />
            </span>
            <USwitch
              size="xs"
              :model-value="prefs.config.enableUserMacros"
              @update:model-value="(v: boolean) => onToggleMacros(v)"
            />
          </div>
        </div>

        <USeparator />

        <div class="flex flex-col gap-1.5">
          <div class="flex items-center gap-1">
            <span class="text-2xs font-medium uppercase tracking-wide text-muted">Customize in Code</span>
            <HelpTooltip tooltip-id="editorCustomizeCode" />
            <ProBadge />
          </div>
          <div class="grid grid-cols-2 gap-1.5">
            <UButton size="xs" color="neutral" variant="soft" icon="i-lucide-braces" @click="openCodeTab('config')">
              config.json
            </UButton>
            <UButton size="xs" color="neutral" variant="soft" icon="i-lucide-palette" @click="openCodeTab('css')">
              custom.css
            </UButton>
            <UButton size="xs" color="neutral" variant="soft" icon="i-lucide-code-2" @click="openCodeTab('snippets')">
              snippets.json
            </UButton>
            <UButton size="xs" color="neutral" variant="soft" icon="i-lucide-terminal" @click="openCodeTab('macros')">
              macros.js
            </UButton>
          </div>
        </div>
      </div>
    </template>
  </UPopover>
</template>
