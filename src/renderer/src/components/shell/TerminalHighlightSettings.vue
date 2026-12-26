<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import {
  HIGHLIGHT_HEX_COLOR_RE,
  HIGHLIGHT_PROFILE_OPTIONS,
  INVOKE_CHANNELS,
  MAX_CUSTOM_HIGHLIGHT_RULES,
  validateHighlightPatternStatic,
  type HighlightProfileId,
  type TerminalHighlightRule
} from '@shared/contract'
import { invoke } from '../../api'
import { useLicenseStore } from '../../stores/license.store'
import { useTerminalHighlightStore } from '../../stores/terminalHighlight.store'
import { useUiStore } from '../../stores/ui.store'
import { useUpgradeDialog } from '../../composables/useUpgradeDialog'
import { useNotify } from '../../composables/useNotify'
import { compileHighlightRules, highlightLineSegments } from '../../utils/terminalSyntaxHighlighter'
import ProBadge from './ProBadge.vue'
import SettingsRow from './SettingsRow.vue'

const highlightStore = useTerminalHighlightStore()
const license = useLicenseStore()
const ui = useUiStore()
const upgradeDialog = useUpgradeDialog()

onMounted(() => {
  if (!highlightStore.loaded) {
    void highlightStore.load()
  }
})

const SWATCH_COLORS = [
  '#f14c4c',
  '#e5c07b',
  '#23d18b',
  '#29b8db',
  '#3b8eea',
  '#d670d6',
  '#f97316',
  '#8b949e'
]

const SAMPLE_LINES_BY_PROFILE: Record<HighlightProfileId, string[]> = {
  off: [
    '2026-12-26 10:35:22 ERROR upstream timeout at 10.0.1.42/24 HTTP/1.1 502',
    'systemd[1]: nginx.service active (running) on /etc/nginx/nginx.conf'
  ],
  sysadmin: [
    '2026-12-26 10:35:22 ERROR upstream timeout at 10.0.1.42/24 HTTP/1.1 502',
    'WARN retrying connection to 192.168.10.5 OK active (running) /var/log/nginx/error.log'
  ],
  network: [
    'GigabitEthernet0/1 is up/up, VLAN 120, BGP state Established 10.20.0.1/30',
    'TenGigabitEthernet1/0/2 is administratively down, err-disabled MAC 00:1b:44:11:3a:b7'
  ],
  custom: [
    'DEPLOY_ID=rel-2026-12 ERROR worker failed on 10.0.4.12 status=500',
    'WARN cache miss on /var/cache/app OK active (running)'
  ]
}

const previewTestLine = ref('')

const previewCompiledRules = computed(() =>
  compileHighlightRules(highlightStore.defaultProfile, highlightStore.customRules, license.isPro)
)

const previewLines = computed(() => {
  const base = SAMPLE_LINES_BY_PROFILE[highlightStore.defaultProfile] ?? SAMPLE_LINES_BY_PROFILE.sysadmin
  const custom = previewTestLine.value.trim()
  return custom ? [custom, ...base] : base
})

const appearance = computed(() => ui.terminalAppearance)

function previewColorForRule(rule: { color: string; ansiColor?: keyof typeof ANSI_PREVIEW_KEYS }): string {
  if (!rule.ansiColor) return rule.color
  const t = appearance.value.theme
  const map: Record<string, string> = {
    red: t.red,
    green: t.green,
    yellow: t.yellow,
    blue: t.blue,
    magenta: t.magenta,
    cyan: t.cyan,
    gray: t.brightBlack
  }
  return map[rule.ansiColor] ?? rule.color
}

const ANSI_PREVIEW_KEYS = {
  red: true,
  green: true,
  yellow: true,
  blue: true,
  magenta: true,
  cyan: true,
  gray: true
} as const

async function onSelectDefaultProfile(profile: HighlightProfileId): Promise<void> {
  await highlightStore.setDefaultProfile(profile)
}

const editorOpen = ref(false)
const editingRuleId = ref<string | null>(null)
const savingRule = ref(false)
const ruleError = ref<string | null>(null)

const draft = reactive({
  name: '',
  pattern: '',
  caseInsensitive: true,
  color: '#f14c4c',
  background: '',
  bold: false,
  underline: false,
  enabled: true
})

const livePatternCheck = computed(() => {
  if (!draft.pattern) return { valid: true }
  return validateHighlightPatternStatic(draft.pattern, draft.caseInsensitive)
})

function openAddRule(): void {
  if (!license.guard('terminal_highlighting')) return
  editingRuleId.value = null
  draft.name = ''
  draft.pattern = ''
  draft.caseInsensitive = true
  draft.color = '#f14c4c'
  draft.background = ''
  draft.bold = true
  draft.underline = false
  draft.enabled = true
  ruleError.value = null
  editorOpen.value = true
}

function openEditRule(rule: TerminalHighlightRule): void {
  if (!license.guard('terminal_highlighting')) return
  editingRuleId.value = rule.id
  draft.name = rule.name
  draft.pattern = rule.pattern
  draft.caseInsensitive = rule.caseInsensitive
  draft.color = rule.color
  draft.background = rule.background ?? ''
  draft.bold = Boolean(rule.bold)
  draft.underline = Boolean(rule.underline)
  draft.enabled = rule.enabled
  ruleError.value = null
  editorOpen.value = true
}

function cancelEditRule(): void {
  editorOpen.value = false
  editingRuleId.value = null
  ruleError.value = null
}

async function saveRule(): Promise<void> {
  if (savingRule.value) return
  ruleError.value = null
  const name = draft.name.trim()
  if (!name) {
    ruleError.value = 'Rule name is required.'
    return
  }
  const staticCheck = validateHighlightPatternStatic(draft.pattern, draft.caseInsensitive)
  if (!staticCheck.valid) {
    ruleError.value = staticCheck.error ?? 'Invalid pattern.'
    return
  }
  const color = draft.color.trim().toLowerCase()
  if (!HIGHLIGHT_HEX_COLOR_RE.test(color)) {
    ruleError.value = 'Color must be a #rrggbb hex value.'
    return
  }
  const bg = draft.background.trim().toLowerCase()
  if (bg && !HIGHLIGHT_HEX_COLOR_RE.test(bg)) {
    ruleError.value = 'Background must be empty or a #rrggbb hex value.'
    return
  }

  savingRule.value = true
  try {
    const safeCheck = await highlightStore.validateRule(draft.pattern, draft.caseInsensitive)
    if (!safeCheck.valid) {
      ruleError.value = safeCheck.error ?? 'Unsafe pattern.'
      return
    }
    const payload = {
      name,
      pattern: draft.pattern,
      caseInsensitive: draft.caseInsensitive,
      color,
      background: bg || undefined,
      bold: draft.bold,
      underline: draft.underline,
      enabled: draft.enabled
    }
    if (editingRuleId.value) {
      await highlightStore.updateCustomRule(editingRuleId.value, payload)
      useNotify().success('Highlight rule updated', name)
    } else {
      await highlightStore.addCustomRule(payload)
      useNotify().success('Highlight rule added', name)
    }
    editorOpen.value = false
    editingRuleId.value = null
  } catch (err) {
    ruleError.value = err instanceof Error ? err.message : String(err)
  } finally {
    savingRule.value = false
  }
}

async function onToggleRule(rule: TerminalHighlightRule, enabled: boolean): Promise<void> {
  try {
    await highlightStore.toggleCustomRule(rule.id, enabled)
  } catch (err) {
    useNotify().error('Failed to update rule', err instanceof Error ? err.message : String(err))
  }
}

async function onMoveRule(index: number, direction: -1 | 1): Promise<void> {
  try {
    await highlightStore.moveCustomRule(index, direction)
  } catch (err) {
    useNotify().error('Failed to reorder rule', err instanceof Error ? err.message : String(err))
  }
}

async function onDeleteRule(rule: TerminalHighlightRule): Promise<void> {
  try {
    await highlightStore.deleteCustomRule(rule.id)
    if (editingRuleId.value === rule.id) {
      cancelEditRule()
    }
  } catch (err) {
    useNotify().error('Failed to delete rule', err instanceof Error ? err.message : String(err))
  }
}

async function onExportRules(): Promise<void> {
  try {
    const json = await highlightStore.exportRulesJson()
    const savePath = await invoke<string | null>(
      INVOKE_CHANNELS.dialogPickSaveFile,
      'ferry-terminal-highlights.json'
    )
    if (savePath) {
      await invoke<void>(INVOKE_CHANNELS.fsLocalWriteFile, { path: savePath, content: json })
      useNotify().success('Rules exported', `Saved to ${savePath}`)
      return
    }
    if (typeof document !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const blob = new Blob([json], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = 'ferry-terminal-highlights.json'
      anchor.click()
      URL.revokeObjectURL(url)
      useNotify().success('Rules exported', 'Downloaded ferry-terminal-highlights.json')
    }
  } catch (err) {
    useNotify().error('Export failed', err instanceof Error ? err.message : String(err))
  }
}

async function onImportRules(): Promise<void> {
  if (!license.guard('terminal_highlighting')) return
  try {
    const res = await highlightStore.importRulesJson({ mode: 'merge' })
    if (!res) return
    useNotify().success(
      'Rules imported',
      `Imported ${res.imported} rule(s)${res.skipped > 0 ? `, ${res.skipped} duplicate skipped` : ''}`
    )
  } catch (err) {
    useNotify().error('Import failed', err instanceof Error ? err.message : String(err))
  }
}

function onLockedProAction(): void {
  upgradeDialog.open('terminal_highlighting')
}
</script>

<template>
  <div id="settings-terminal-highlight" data-terminal-highlight-settings class="mt-4 flex flex-col gap-3 border-t border-muted pt-4">
    <div class="flex items-center justify-between gap-2">
      <div>
        <h3 class="text-sm font-semibold text-highlighted">Syntax highlighting</h3>
        <p class="text-2xs text-muted">
          Colorize errors, states, IP addresses, and custom regex matches live without altering copied plain text.
        </p>
      </div>
    </div>

    <SettingsRow label="Default profile" description="Applied to SSH terminals unless overridden per site or per tab." stacked>
      <div role="radiogroup" aria-label="Default syntax highlighting profile" class="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button
          v-for="opt in HIGHLIGHT_PROFILE_OPTIONS"
          :key="opt.id"
          type="button"
          role="radio"
          :aria-checked="highlightStore.defaultProfile === opt.id"
          :data-settings-highlight-profile="opt.id"
          class="flex cursor-pointer items-start gap-2 rounded-lg border p-2 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-primary"
          :class="
            highlightStore.defaultProfile === opt.id
              ? 'border-primary bg-primary/8 text-highlighted'
              : 'border-muted hover:border-accented text-default'
          "
          @click="void onSelectDefaultProfile(opt.id)"
        >
          <UIcon
            :name="highlightStore.defaultProfile === opt.id ? 'i-lucide-check-circle-2' : 'i-lucide-circle'"
            class="mt-0.5 size-3.5 shrink-0"
            :class="highlightStore.defaultProfile === opt.id ? 'text-primary' : 'text-muted'"
          />
          <span class="min-w-0 flex-1">
            <span class="flex items-center gap-1 font-medium">
              <span>{{ opt.label }}</span>
              <ProBadge v-if="opt.proOnly" />
            </span>
            <span class="block text-2xs text-muted">{{ opt.description }}</span>
          </span>
        </button>
      </div>
    </SettingsRow>

    <div class="flex flex-col gap-1.5">
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs font-medium text-muted">Highlight preview</span>
        <UInput
          v-model="previewTestLine"
          size="xs"
          placeholder="Type a sample log line to test..."
          aria-label="Sample line for highlight preview"
          class="w-60 font-mono"
        />
      </div>
      <pre
        data-highlight-preview
        class="m-0 overflow-x-auto rounded-lg border border-muted p-2.5"
        :style="{
          background: appearance.theme.background,
          color: appearance.theme.foreground,
          fontFamily: appearance.fontFamily,
          fontSize: `${appearance.fontSize}px`,
          lineHeight: appearance.lineHeight
        }"
      ><template v-for="(line, lineIdx) in previewLines" :key="lineIdx"><template v-for="(seg, segIdx) in highlightLineSegments(line, previewCompiledRules)" :key="segIdx"><span
          v-if="seg.rule"
          :style="{
            color: previewColorForRule(seg.rule),
            backgroundColor: seg.rule.background,
            fontWeight: seg.rule.bold ? '700' : undefined,
            textDecoration: seg.rule.underline ? 'underline' : undefined
          }"
        >{{ seg.text }}</span><template v-else>{{ seg.text }}</template></template><template v-if="lineIdx < previewLines.length - 1">{{ '\n' }}</template></template></pre>
    </div>

    <div class="flex flex-col gap-2 rounded-lg border border-muted/80 bg-muted/15 p-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-1.5">
          <span class="text-xs font-semibold text-highlighted">Custom regex rules</span>
          <ProBadge />
          <span class="rounded-full bg-muted px-1.5 py-0.5 font-mono text-3xs tabular-nums text-muted">
            {{ highlightStore.customRules.length }}/{{ MAX_CUSTOM_HIGHLIGHT_RULES }}
          </span>
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <UButton
            data-import-highlight-rules
            size="xs"
            color="neutral"
            variant="outline"
            icon="i-lucide-upload"
            @click="void onImportRules()"
          >
            Import JSON
          </UButton>
          <UButton
            data-export-highlight-rules
            size="xs"
            color="neutral"
            variant="outline"
            icon="i-lucide-download"
            :disabled="highlightStore.customRules.length === 0"
            @click="void onExportRules()"
          >
            Export JSON
          </UButton>
          <UButton
            data-add-highlight-rule
            size="xs"
            color="primary"
            variant="soft"
            icon="i-lucide-plus"
            @click="openAddRule"
          >
            Add rule
          </UButton>
        </div>
      </div>

      <div
        v-if="editorOpen"
        data-highlight-rule-editor
        class="flex flex-col gap-2.5 rounded-lg border border-primary/30 bg-default p-3 text-xs"
      >
        <div class="flex items-center justify-between">
          <span class="font-semibold text-highlighted">
            {{ editingRuleId ? 'Edit regex rule' : 'New regex rule' }}
          </span>
          <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-x" aria-label="Close rule editor" @click="cancelEditRule" />
        </div>

        <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label class="flex flex-col gap-1">
            <span class="text-2xs text-muted">Rule name</span>
            <UInput v-model="draft.name" size="xs" placeholder="e.g. Trace IDs" />
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-2xs text-muted">Regex pattern</span>
            <UInput
              v-model="draft.pattern"
              size="xs"
              placeholder="e.g. trace-[a-f0-9]{8}"
              class="font-mono"
              :color="!livePatternCheck.valid ? 'error' : undefined"
            />
          </label>
        </div>

        <p v-if="!livePatternCheck.valid" role="alert" class="text-2xs text-error">
          {{ livePatternCheck.error }}
        </p>

        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="text-2xs text-muted">Color:</span>
            <button
              v-for="hex in SWATCH_COLORS"
              :key="hex"
              type="button"
              class="size-5 cursor-pointer rounded-full border border-default transition-transform focus-visible:outline-2 focus-visible:outline-primary"
              :class="draft.color.toLowerCase() === hex ? 'ring-2 ring-primary ring-offset-1' : ''"
              :style="{ backgroundColor: hex }"
              :aria-label="`Select color ${hex}`"
              @click="draft.color = hex"
            />
            <input
              v-model="draft.color"
              type="color"
              aria-label="Pick custom highlight color"
              class="h-6 w-7 cursor-pointer rounded border border-default bg-transparent p-0"
            />
            <UInput v-model="draft.color" size="xs" class="w-24 font-mono" aria-label="Highlight color hex" />
          </div>

          <div class="flex flex-wrap items-center gap-3">
            <label class="flex cursor-pointer items-center gap-1.5 text-2xs text-default">
              <USwitch v-model="draft.caseInsensitive" size="xs" aria-label="Case insensitive" />
              <span>Ignore case</span>
            </label>
            <label class="flex cursor-pointer items-center gap-1.5 text-2xs text-default">
              <USwitch v-model="draft.bold" size="xs" aria-label="Bold text" />
              <span>Bold</span>
            </label>
            <label class="flex cursor-pointer items-center gap-1.5 text-2xs text-default">
              <USwitch v-model="draft.underline" size="xs" aria-label="Underline text" />
              <span>Underline</span>
            </label>
          </div>
        </div>

        <p v-if="ruleError" role="alert" class="text-2xs text-error">{{ ruleError }}</p>

        <div class="flex justify-end gap-1.5">
          <UButton size="xs" color="neutral" variant="ghost" :disabled="savingRule" @click="cancelEditRule">
            Cancel
          </UButton>
          <UButton
            data-save-highlight-rule
            size="xs"
            color="primary"
            :loading="savingRule"
            :disabled="!livePatternCheck.valid"
            @click="void saveRule()"
          >
            {{ editingRuleId ? 'Save rule' : 'Create rule' }}
          </UButton>
        </div>
      </div>

      <div v-if="highlightStore.customRules.length === 0" class="py-3 text-center text-xs text-muted">
        No custom rules yet. Add a regex rule or import a JSON ruleset.
      </div>

      <div v-else class="flex flex-col divide-y divide-default/60 rounded-md border border-default/80 bg-default/50">
        <div
          v-for="(rule, idx) in highlightStore.customRules"
          :key="rule.id"
          :data-highlight-rule-row="rule.id"
          class="flex items-center gap-2 px-2.5 py-2 text-xs"
        >
          <USwitch
            :model-value="rule.enabled"
            size="xs"
            :aria-label="`Toggle ${rule.name}`"
            @update:model-value="(v: boolean) => void onToggleRule(rule, v)"
          />
          <span
            class="size-3 shrink-0 rounded-full border border-default/50"
            :style="{ backgroundColor: rule.color }"
            aria-hidden="true"
          />
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5">
              <span class="truncate font-medium text-highlighted" :class="!rule.enabled ? 'opacity-50' : ''">
                {{ rule.name }}
              </span>
              <span v-if="rule.bold" class="rounded bg-muted px-1 py-0.2 text-3xs font-semibold text-muted">B</span>
              <span v-if="rule.underline" class="rounded bg-muted px-1 py-0.2 text-3xs underline text-muted">U</span>
            </div>
            <div class="truncate font-mono text-2xs text-muted">
              /{{ rule.pattern }}/{{ rule.caseInsensitive ? 'i' : '' }}
            </div>
          </div>
          <div class="flex shrink-0 items-center gap-0.5">
            <UButton
              icon="i-lucide-arrow-up"
              color="neutral"
              variant="ghost"
              size="xs"
              aria-label="Move rule up"
              :disabled="idx === 0"
              @click="license.isPro ? void onMoveRule(idx, -1) : onLockedProAction()"
            />
            <UButton
              icon="i-lucide-arrow-down"
              color="neutral"
              variant="ghost"
              size="xs"
              aria-label="Move rule down"
              :disabled="idx === highlightStore.customRules.length - 1"
              @click="license.isPro ? void onMoveRule(idx, 1) : onLockedProAction()"
            />
            <UButton
              icon="i-lucide-pencil"
              color="neutral"
              variant="ghost"
              size="xs"
              aria-label="Edit rule"
              @click="openEditRule(rule)"
            />
            <UButton
              icon="i-lucide-trash-2"
              color="error"
              variant="ghost"
              size="xs"
              aria-label="Delete rule"
              @click="void onDeleteRule(rule)"
            />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
