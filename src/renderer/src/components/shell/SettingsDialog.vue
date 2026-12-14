<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import ColorPicker from '@nuxt/ui/components/ColorPicker.vue'
import USwitch from '@nuxt/ui/components/Switch.vue'
import {
  DEFAULT_BUILTIN_GEMINI_MODEL,
  DEFAULT_GEMINI_ENDPOINT,
  DEFAULT_GEMINI_MODEL,
  GEMINI_MODEL_OPTIONS,
  INVOKE_CHANNELS,
  type CompanionAiProvider,
  type KnownHostEntry,
  type ProxyType
} from '@shared/contract'
import privacyMarkdown from '../../../../../PRIVACY.md?raw'
import termsMarkdown from '../../../../../TERMS.md?raw'
import { invoke } from '../../api'
import { openExternal } from '../../bridge/neutralinoApi'
import { renderLegalMarkdown } from '../../utils/renderLegalMarkdown'
import SettingsRow from './SettingsRow.vue'
import LicensePanel from './LicensePanel.vue'
import ProBadge from './ProBadge.vue'
import { useLicenseStore } from '../../stores/license.store'
import { useUpgradeDialog } from '../../composables/useUpgradeDialog'
import { FREE_MAX_ACCENT_PRESETS } from '@shared/license'
import HelpTooltip from './HelpTooltip.vue'
import PasswordInput from './PasswordInput.vue'
import TerminalAppearanceSettings from './TerminalAppearanceSettings.vue'
import { useSettingsStore } from '../../stores/settings.store'
import { useSitesStore } from '../../stores/sites.store'
import { useBookmarksStore } from '../../stores/bookmarks.store'
import { useHistoryStore } from '../../stores/history.store'
import { useUpdateStore } from '../../stores/update.store'
import { useCompanionStore } from '../../stores/companion.store'
import { useReviewPromptStore } from '../../stores/reviewPrompt.store'
import { useNotify } from '../../composables/useNotify'
import { useConfirm } from '../../composables/useConfirm'
import { useLayoutPickerDialog } from '../../composables/useLayoutPickerDialog'
import { useSettingsDialog, type SettingsTabId } from '../../composables/useSettingsDialog'
import { useTravelingIndicator } from '../../composables/useTravelingIndicator'
import { useAnimatedNumber } from '../../composables/useAnimatedNumber'
import { useUndoableDelete } from '../../composables/useUndoableDelete'
import { FERRY_INTERACTION_LIMITS } from '../../utils/motionTokens'
import {
  DEFAULT_ACCENT_COLOR,
  useUiStore,
  type Density,
  type LayoutPreset,
  type SitesSidebarMode,
  type ToolPlacement
} from '../../stores/ui.store'
import { useEditorPrefsStore } from '../../stores/editorPrefs.store'
import { useEditorDialog } from '../../composables/useEditorDialog'
import { formatBytes, formatDateTime, formatSpeed } from '../../utils/format'
import {
  BANDWIDTH_UNIT_OPTIONS,
  convertBandwidthValue,
  splitBandwidthLimit,
  toBandwidthKBps,
  type BandwidthUnit
} from '../../utils/bandwidth'
import { onTablistKeydown } from '../../utils/tablistKeys'
import { onDialogTabKeydown } from '../../composables/useDialogFocusTrap'

type TabId = SettingsTabId

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ 'update:open': [value: boolean] }>()

const settings = useSettingsStore()
const sites = useSitesStore()
const bookmarks = useBookmarksStore()
const historyStore = useHistoryStore()
const update = useUpdateStore()
const companion = useCompanionStore()
const reviewPrompt = useReviewPromptStore()
const notify = useNotify()
const settingsDialog = useSettingsDialog()
const confirm = useConfirm()
const ui = useUiStore()
const editorPrefs = useEditorPrefsStore()
const editorDialog = useEditorDialog()
const licenseStore = useLicenseStore()
const upgradeDialog = useUpgradeDialog()

const allTabs: { id: TabId; label: string; icon: string }[] = [
  { id: 'appearance', label: 'Appearance', icon: 'i-lucide-palette' },
  { id: 'companion', label: 'Companion & AI', icon: 'i-lucide-sparkles' },
  { id: 'terminal', label: 'Terminal', icon: 'i-lucide-square-terminal' },
  { id: 'network', label: 'Network', icon: 'i-lucide-network' },
  { id: 'license', label: 'License & Plan', icon: 'i-lucide-badge-check' },
  { id: 'privacy', label: 'Privacy & Legal', icon: 'i-lucide-shield-check' },
  { id: 'updates', label: 'Updates & About', icon: 'i-lucide-refresh-cw' }
]
const tabs = computed(() => allTabs.filter((t) => !(t.id === 'license' && licenseStore.storeBuild)))
const activeTab = ref<TabId>('appearance')
const showCustomPicker = ref(false)

const knownHosts = ref<KnownHostEntry[]>([])
const animatedKnownHostsCount = useAnimatedNumber(() => knownHosts.value.length)
const undoableKnownHost = useUndoableDelete<KnownHostEntry>()
const legalDoc = ref<'privacy' | 'terms' | 'licenses' | null>(null)
const licensesText = ref('')
const retentionOptions = [
  { label: '30 days', value: 30 },
  { label: '90 days', value: 90 },
  { label: '1 year', value: 365 },
  { label: 'Unlimited', value: 0 }
]

const unlimited = ref(true)
const limitInput = ref(1)
const limitUnit = ref<BandwidthUnit>('MB/s')
const saving = ref(false)
const autoCheckUpdates = ref(true)
const savingAutoCheck = ref(false)

const downloadPercent = computed(() => Math.min(100, Math.max(0, Math.round(update.progress?.percent ?? 0))))
const downloadDetailText = computed(() => {
  const prog = update.progress
  if (!prog) {
    return `${downloadPercent.value}%`
  }
  const speed = formatSpeed(prog.bytesPerSecond || 0)
  if (prog.total > 0) {
    return `${downloadPercent.value}% - ${formatBytes(prog.transferred)} / ${formatBytes(prog.total)} (${speed})`
  }
  return `${downloadPercent.value}% (${speed})`
})

const proxyEnabled = ref(false)
const proxyType = ref<ProxyType>('socks5')
const proxyHost = ref('')
const proxyPort = ref(1080)
const proxyUsername = ref('')
const proxyPassword = ref('')
const snapshot = ref('')

const densityOptions: { label: string; value: Density }[] = [
  { label: 'Comfortable', value: 'comfortable' },
  { label: 'Compact', value: 'compact' }
]
const themeOptions = [
  { label: 'Light', value: 'light' },
  { label: 'Dark', value: 'dark' }
]
const layoutPresetOptions: { label: string; value: LayoutPreset }[] = [
  { label: 'Modern Workbench', value: 'workbench' },
  { label: 'Classic', value: 'classic' },
  { label: 'Custom', value: 'custom' }
]
const sitesSidebarModeOptions: { label: string; value: SitesSidebarMode }[] = [
  { label: 'Off (Page)', value: 'page' },
  { label: 'Auto-collapse', value: 'auto' },
  { label: 'Pinned', value: 'pinned' }
]
const toolPlacementOptions: { label: string; value: ToolPlacement }[] = [
  { label: 'Bottom', value: 'bottom' },
  { label: 'Right', value: 'right' },
  { label: 'Full View', value: 'full' }
]
const layoutPicker = useLayoutPickerDialog()
function onLayoutPresetChange(preset: string): void {
  if (preset === 'workbench' || preset === 'classic') {
    ui.applyLayoutPreset(preset)
  } else if (preset === 'custom') {
    if (!licenseStore.status.isPro) {
      upgradeDialog.open('custom_layout')
      return
    }
    ui.setShowActivityRail(ui.showActivityRail, true)
  }
}
function onCustomLayoutToggle(fn: () => void): void {
  if (!licenseStore.status.isPro) {
    upgradeDialog.open('custom_layout')
    return
  }
  fn()
}
function openVisualLayoutPicker(): void {
  emit('update:open', false)
  layoutPicker.open()
}
const proxyTypeOptions: { label: string; value: ProxyType }[] = [
  { label: 'SOCKS5', value: 'socks5' },
  { label: 'HTTP CONNECT', value: 'http' }
]
const aiProviderOptions = computed<{ label: string; value: CompanionAiProvider }[]>(() => {
  const opts: { label: string; value: CompanionAiProvider }[] = [
    { label: 'Off (Local engine)', value: 'none' },
    { label: 'Ferry AI (Built-in)', value: 'ferry-builtin' },
    { label: 'Google Gemini (BYO Key, Unlimited)', value: 'gemini' }
  ]
  if (companion.aiConfig.provider === 'ferry-pro' || aiProvider.value === 'ferry-pro') {
    opts.push({ label: 'Ferry Pro Managed AI (legacy)', value: 'ferry-pro' })
  }
  return opts.filter((o) => companion.availableAiProviders.includes(o.value))
})
const aiProvider = ref<CompanionAiProvider>('none')
const aiEndpoint = ref('')
const aiModel = ref('')
const aiApiKey = ref('')
const aiSaving = ref(false)
const aiTesting = ref(false)
const aiError = ref<string | null>(null)
const aiTestStatus = ref<string | null>(null)

const hasSavedKeyForSelectedProvider = computed(() => {
  if (aiProvider.value === 'none') return false
  const cfg = companion.aiConfig as typeof companion.aiConfig & {
    hasGeminiApiKey?: boolean
    hasFerryProApiKey?: boolean
    hasApiKeyByProvider?: Partial<Record<CompanionAiProvider, boolean>>
  }
  if (cfg.hasApiKeyByProvider && typeof cfg.hasApiKeyByProvider[aiProvider.value] === 'boolean') {
    return Boolean(cfg.hasApiKeyByProvider[aiProvider.value])
  }
  if (aiProvider.value === 'gemini' && typeof cfg.hasGeminiApiKey === 'boolean') {
    return cfg.hasGeminiApiKey
  }
  if (aiProvider.value === 'ferry-pro' && typeof cfg.hasFerryProApiKey === 'boolean') {
    return cfg.hasFerryProApiKey
  }
  return cfg.provider === aiProvider.value && cfg.hasApiKey
})

let geminiEndpointDraft = DEFAULT_GEMINI_ENDPOINT
let geminiModelDraft = DEFAULT_GEMINI_MODEL

const aiDirty = computed(() => {
  if (!companion.aiConfigLoaded) return false
  if (aiApiKey.value.trim().length > 0) return true
  if (aiProvider.value !== companion.aiConfig.provider) return true
  if (aiProvider.value === 'gemini') {
    const savedEndpoint = companion.aiConfig.endpoint || DEFAULT_GEMINI_ENDPOINT
    const savedModel = companion.aiConfig.model || DEFAULT_GEMINI_MODEL
    return aiEndpoint.value.trim() !== savedEndpoint || aiModel.value.trim() !== savedModel
  }
  return false
})

watch(aiProvider, (next, prev) => {
  aiError.value = null
  aiTestStatus.value = null
  if (prev && prev !== next) {
    if (prev === 'gemini') {
      geminiEndpointDraft = aiEndpoint.value.trim() || DEFAULT_GEMINI_ENDPOINT
      geminiModelDraft = aiModel.value.trim() || DEFAULT_GEMINI_MODEL
    }
    aiApiKey.value = ''
  }
  if (next === 'gemini') {
    aiEndpoint.value = geminiEndpointDraft || DEFAULT_GEMINI_ENDPOINT
    aiModel.value = geminiModelDraft || DEFAULT_GEMINI_MODEL
  } else if (next === 'ferry-builtin') {
    aiEndpoint.value = DEFAULT_GEMINI_ENDPOINT
    aiModel.value = DEFAULT_BUILTIN_GEMINI_MODEL
  } else if (next === 'ferry-pro') {
    if (aiEndpoint.value.trim() === DEFAULT_GEMINI_ENDPOINT) aiEndpoint.value = ''
    if (!aiModel.value.trim() || aiModel.value === DEFAULT_BUILTIN_GEMINI_MODEL) aiModel.value = DEFAULT_GEMINI_MODEL
  }
})

async function syncCompanionAiForm(): Promise<void> {
  const cfg = await companion.loadAiConfig()
  if (!props.open) return
  if (cfg.provider === 'gemini') {
    geminiEndpointDraft = cfg.endpoint || DEFAULT_GEMINI_ENDPOINT
    geminiModelDraft = cfg.model || DEFAULT_GEMINI_MODEL
  }
  aiProvider.value = cfg.provider
  aiEndpoint.value = cfg.endpoint || (cfg.provider === 'gemini' || cfg.provider === 'ferry-builtin' ? DEFAULT_GEMINI_ENDPOINT : '')
  aiModel.value =
    cfg.model ||
    (cfg.provider === 'ferry-builtin'
      ? DEFAULT_BUILTIN_GEMINI_MODEL
      : cfg.provider !== 'none'
        ? DEFAULT_GEMINI_MODEL
        : '')
  aiApiKey.value = ''
  aiError.value = null
  aiTestStatus.value = null
}

async function saveCompanionAi(clearKey = false, silent = false): Promise<void> {
  aiSaving.value = true
  aiError.value = null
  aiTestStatus.value = null
  try {
    if (
      !clearKey &&
      (aiProvider.value === 'gemini' || aiProvider.value === 'ferry-pro') &&
      !aiApiKey.value.trim() &&
      !hasSavedKeyForSelectedProvider.value
    ) {
      aiError.value = aiProvider.value === 'ferry-pro'
        ? 'Please enter a Ferry Pro License Token before saving.'
        : 'Please enter a Gemini API key before saving.'
      return
    }
    const endpoint =
      aiProvider.value === 'gemini' && !aiEndpoint.value.trim()
        ? DEFAULT_GEMINI_ENDPOINT
        : aiEndpoint.value.trim()
    const model =
      aiProvider.value === 'none'
        ? ''
        : aiProvider.value === 'ferry-builtin'
          ? DEFAULT_BUILTIN_GEMINI_MODEL
          : aiModel.value.trim() || DEFAULT_GEMINI_MODEL
    await companion.saveAiConfig({
      provider: aiProvider.value,
      endpoint: aiProvider.value === 'none' ? '' : endpoint,
      model,
      apiKey: clearKey ? '' : (aiApiKey.value ? aiApiKey.value : undefined)
    })
    if (aiProvider.value === 'gemini') {
      geminiEndpointDraft = endpoint
      geminiModelDraft = model
    }
    aiApiKey.value = ''
    if (!silent) {
      notify.success(clearKey ? 'Saved API key cleared' : 'Companion AI settings saved')
    }
  } catch (err) {
    aiError.value = err instanceof Error ? err.message : String(err)
  } finally {
    aiSaving.value = false
  }
}

async function testCompanionAi(): Promise<void> {
  aiTesting.value = true
  aiError.value = null
  aiTestStatus.value = null
  try {
    if (aiProvider.value === 'none') return
    const endpoint =
      (aiProvider.value === 'gemini' || aiProvider.value === 'ferry-builtin') && !aiEndpoint.value.trim()
        ? DEFAULT_GEMINI_ENDPOINT
        : aiEndpoint.value.trim()
    const model =
      aiProvider.value === 'ferry-builtin'
        ? DEFAULT_BUILTIN_GEMINI_MODEL
        : aiModel.value.trim() || DEFAULT_GEMINI_MODEL
    const res = await companion.testAiConnection({
      provider: aiProvider.value,
      endpoint,
      model,
      apiKey: aiProvider.value === 'ferry-builtin' ? undefined : aiApiKey.value ? aiApiKey.value : undefined
    })
    if (res.ok) {
      aiTestStatus.value = `Connected (${res.provider ?? aiProvider.value}).`
    } else {
      aiError.value = res.error || 'Connection test failed.'
    }
  } catch (err) {
    aiError.value = err instanceof Error ? err.message : String(err)
  } finally {
    aiTesting.value = false
  }
}

const vaultMode = ref<'export' | 'import' | null>(null)
const vaultPassphrase = ref('')
const vaultPassphraseConfirm = ref('')
const vaultBusy = ref(false)
const vaultError = ref<string | null>(null)

function openVaultAction(mode: 'export' | 'import'): void {
  vaultMode.value = vaultMode.value === mode ? null : mode
  vaultPassphrase.value = ''
  vaultPassphraseConfirm.value = ''
  vaultError.value = null
}

async function submitVaultAction(): Promise<void> {
  if (!vaultMode.value || vaultBusy.value) return
  vaultError.value = null
  if (vaultPassphrase.value.length < 8) {
    vaultError.value = 'Passphrase must be at least 8 characters.'
    return
  }
  if (vaultMode.value === 'export' && vaultPassphrase.value !== vaultPassphraseConfirm.value) {
    vaultError.value = 'Passphrases do not match.'
    return
  }
  vaultBusy.value = true
  try {
    if (vaultMode.value === 'export') {
      const savePath = await invoke<string | null>(INVOKE_CHANNELS.dialogPickSaveFile, 'ferry-backup.ferryvault')
      if (!savePath) return
      const res = await invoke<{ filePath: string; siteCount: number; snippetCount: number } | null>(
        INVOKE_CHANNELS.sitesExportVault,
        {
          filePath: savePath,
          passphrase: vaultPassphrase.value,
          customSnippets: companion.customSnippets.map((s) => ({
            id: s.id,
            label: s.label,
            command: s.command,
            description: s.description
          }))
        }
      )
      if (res) {
        notify.success('Encrypted vault exported', `Saved ${res.siteCount} site(s) and ${res.snippetCount} snippet(s).`)
        vaultMode.value = null
      }
    } else {
      const res = await invoke<{
        imported: number
        skipped: number
        skippedPro: number
        customSnippets: Array<{ label: string; command: string; description: string }>
      } | null>(INVOKE_CHANNELS.sitesImportVault, {
        passphrase: vaultPassphrase.value
      })
      if (res) {
        const snippetsAdded = companion.mergeImportedSnippets(res.customSnippets)
        await useSitesStore().fetchSites()
        const proNote = res.skippedPro > 0 ? `, ${res.skippedPro} skipped: jump host/proxy needs Pro` : ''
        notify.success(
          'Encrypted vault imported',
          `Imported ${res.imported} site(s) (${res.skipped} duplicate skipped${proNote}) and ${snippetsAdded} snippet(s).`
        )
        vaultMode.value = null
      }
    }
  } catch (err) {
    vaultError.value = err instanceof Error ? err.message : String(err)
  } finally {
    vaultBusy.value = false
    vaultPassphrase.value = ''
    vaultPassphraseConfirm.value = ''
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      void syncCompanionAiForm()
    }
  },
  { immediate: true }
)

const ACCENT_PRESETS: { label: string; hex: string }[] = [
  { label: 'Blue', hex: DEFAULT_ACCENT_COLOR },
  { label: 'Purple', hex: '#8b5cf6' },
  { label: 'Green', hex: '#22c55e' },
  { label: 'Orange', hex: '#f97316' },
  { label: 'Red', hex: '#ef4444' },
  { label: 'Teal', hex: '#14b8a6' }
]

const HEX_6_RE = /^#?[0-9a-f]{6}$/i
const HEX_3_RE = /^#?[0-9a-f]{3}$/i
const customHexInput = ref(ui.accentColor)
const hexInputInvalid = ref(false)
const colorPickerHostRef = ref<HTMLElement | null>(null)

watch(
  () => ui.accentColor,
  (val) => {
    customHexInput.value = val
    hexInputInvalid.value = false
    syncColorPickerAria()
  }
)

function normalizeHex(raw: string, allowShort = false): string | null {
  const trimmed = raw.trim()
  if (HEX_6_RE.test(trimmed)) {
    return (trimmed.startsWith('#') ? trimmed : `#${trimmed}`).toLowerCase()
  }
  if (allowShort && HEX_3_RE.test(trimmed)) {
    const clean = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed
    return `#${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`.toLowerCase()
  }
  return null
}

function onCustomHexInput(val: string): void {
  if (!licenseStore.status.isPro) {
    upgradeDialog.open('custom_accent')
    return
  }
  customHexInput.value = val
  const normalized = normalizeHex(val, false)
  if (normalized) {
    hexInputInvalid.value = false
    ui.setAccentColor(normalized)
  }
}

function selectAccentPreset(hex: string, index: number): void {
  if (index >= FREE_MAX_ACCENT_PRESETS && !licenseStore.status.isPro) {
    upgradeDialog.open('custom_accent')
    return
  }
  ui.setAccentColor(hex)
  customHexInput.value = hex
  hexInputInvalid.value = false
}

function toggleCustomPicker(): void {
  if (!licenseStore.status.isPro) {
    upgradeDialog.open('custom_accent')
    return
  }
  showCustomPicker.value = !showCustomPicker.value
}

function commitCustomHex(): void {
  if (!licenseStore.status.isPro) {
    upgradeDialog.open('custom_accent')
    return
  }
  const normalized = normalizeHex(customHexInput.value, true)
  if (normalized) {
    hexInputInvalid.value = false
    customHexInput.value = normalized
    ui.setAccentColor(normalized)
  } else {
    hexInputInvalid.value = true
  }
}

function hexToHsv(hex: string): { h: number; s: number; v: number } {
  const clean = hex.replace('#', '')
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean
  const n = parseInt(full, 16)
  if (!Number.isFinite(n)) return { h: 210, s: 96, v: 100 }
  const r = ((n >> 16) & 255) / 255
  const g = ((n >> 8) & 255) / 255
  const b = (n & 255) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  let h = 0
  if (d !== 0) {
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60
    else if (max === g) h = ((b - r) / d + 2) * 60
    else h = ((r - g) / d + 4) * 60
  }
  return { h, s: max === 0 ? 0 : (d / max) * 100, v: max * 100 }
}

function hsvToHex(h: number, s: number, v: number): string {
  const sn = Math.max(0, Math.min(100, s)) / 100
  const vn = Math.max(0, Math.min(100, v)) / 100
  const c = vn * sn
  const hue = ((h % 360) + 360) % 360
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1))
  const m = vn - c
  let rf = 0
  let gf = 0
  let bf = 0
  if (hue < 60) [rf, gf, bf] = [c, x, 0]
  else if (hue < 120) [rf, gf, bf] = [x, c, 0]
  else if (hue < 180) [rf, gf, bf] = [0, c, x]
  else if (hue < 240) [rf, gf, bf] = [0, x, c]
  else if (hue < 300) [rf, gf, bf] = [x, 0, c]
  else [rf, gf, bf] = [c, 0, x]
  const toHex = (val: number): string => Math.round((val + m) * 255).toString(16).padStart(2, '0')
  return `#${toHex(rf)}${toHex(gf)}${toHex(bf)}`
}

function syncColorPickerAria(): void {
  const host = colorPickerHostRef.value
  if (!host) return
  const { h, s, v } = hexToHsv(ui.accentColor)
  const selectorThumb = host.querySelector<HTMLElement>('[data-slot="selectorThumb"]')
  const trackThumb = host.querySelector<HTMLElement>('[data-slot="trackThumb"]')
  if (selectorThumb) {
    selectorThumb.setAttribute('aria-valuenow', String(Math.round(v)))
    selectorThumb.setAttribute('aria-valuetext', `Saturation ${Math.round(s)}%, Brightness ${Math.round(v)}%`)
  }
  if (trackThumb) {
    trackThumb.setAttribute('aria-valuenow', String(Math.round((h / 360) * 100)))
    trackThumb.setAttribute('aria-valuetext', `Hue ${Math.round(h)}°`)
  }
}

watch(colorPickerHostRef, (host, _, onCleanup) => {
  if (!host) return
  const selectorThumb = host.querySelector<HTMLElement>('[data-slot="selectorThumb"]')
  const trackThumb = host.querySelector<HTMLElement>('[data-slot="trackThumb"]')

  const onSelectorKeydown = (e: KeyboardEvent): void => {
    const step = e.shiftKey ? 10 : 5
    const hsv = hexToHsv(ui.accentColor)
    let handled = true
    if (e.key === 'ArrowRight') hsv.s = Math.min(100, hsv.s + step)
    else if (e.key === 'ArrowLeft') hsv.s = Math.max(0, hsv.s - step)
    else if (e.key === 'ArrowUp') hsv.v = Math.min(100, hsv.v + step)
    else if (e.key === 'ArrowDown') hsv.v = Math.max(0, hsv.v - step)
    else handled = false
    if (!handled) return
    e.preventDefault()
    ui.setAccentColor(hsvToHex(hsv.h, hsv.s, hsv.v))
  }

  const onTrackKeydown = (e: KeyboardEvent): void => {
    const step = e.shiftKey ? 10 : 5
    const hsv = hexToHsv(ui.accentColor)
    let huePct = (hsv.h / 360) * 100
    let handled = true
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') huePct = Math.min(100, huePct + step)
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') huePct = Math.max(0, huePct - step)
    else if (e.key === 'Home') huePct = 0
    else if (e.key === 'End') huePct = 100
    else handled = false
    if (!handled) return
    e.preventDefault()
    ui.setAccentColor(hsvToHex((huePct / 100) * 360, hsv.s, hsv.v))
  }

  if (selectorThumb) {
    selectorThumb.setAttribute('role', 'slider')
    selectorThumb.setAttribute('tabindex', '0')
    selectorThumb.setAttribute('aria-label', 'Color saturation and brightness')
    selectorThumb.setAttribute('aria-valuemin', '0')
    selectorThumb.setAttribute('aria-valuemax', '100')
    selectorThumb.addEventListener('keydown', onSelectorKeydown)
  }
  if (trackThumb) {
    trackThumb.setAttribute('role', 'slider')
    trackThumb.setAttribute('tabindex', '0')
    trackThumb.setAttribute('aria-label', 'Color hue')
    trackThumb.setAttribute('aria-valuemin', '0')
    trackThumb.setAttribute('aria-valuemax', '100')
    trackThumb.addEventListener('keydown', onTrackKeydown)
  }
  syncColorPickerAria()

  onCleanup(() => {
    selectorThumb?.removeEventListener('keydown', onSelectorKeydown)
    trackThumb?.removeEventListener('keydown', onTrackKeydown)
  })
})

const draftKey = computed(() =>
  JSON.stringify([
    unlimited.value,
    limitInput.value,
    limitUnit.value,
    proxyEnabled.value,
    proxyType.value,
    proxyHost.value,
    proxyPort.value,
    proxyUsername.value,
    proxyPassword.value
  ])
)
const dirty = computed(() => draftKey.value !== snapshot.value)

const resolvedLimitKBps = computed(() => {
  if (unlimited.value) return null
  if (typeof limitInput.value === 'string' && String(limitInput.value).trim() === '') return undefined
  return toBandwidthKBps(Number(limitInput.value), limitUnit.value)
})
const limitError = computed(() =>
  !unlimited.value && resolvedLimitKBps.value === undefined
    ? 'Enter 0 for unlimited or a limit of at least 1 KB/s'
    : ''
)

function onBandwidthUnitChange(nextUnit: BandwidthUnit): void {
  if (nextUnit === limitUnit.value) return
  limitInput.value = convertBandwidthValue(Number(limitInput.value), limitUnit.value, nextUnit)
  limitUnit.value = nextUnit
}
const hostError = computed(() => (proxyEnabled.value && !proxyHost.value.trim() ? 'Host is required' : ''))
const portError = computed(() => {
  const port = Number(proxyPort.value)
  return proxyEnabled.value && !(Number.isInteger(port) && port >= 1 && port <= 65535)
    ? 'Port must be between 1 and 65535'
    : ''
})
const invalid = computed(() => Boolean(limitError.value || hostError.value || portError.value))

function seedNetwork(): void {
  unlimited.value = settings.bandwidthLimitKBps === null
  const seeded = splitBandwidthLimit(settings.bandwidthLimitKBps)
  limitInput.value = seeded.value
  limitUnit.value = seeded.unit
  proxyEnabled.value = Boolean(settings.defaultProxy)
  proxyType.value = settings.defaultProxy?.type ?? 'socks5'
  proxyHost.value = settings.defaultProxy?.host ?? ''
  proxyPort.value = settings.defaultProxy?.port ?? 1080
  proxyUsername.value = settings.defaultProxy?.username ?? ''
  proxyPassword.value = ''
  snapshot.value = draftKey.value
}

const verticalQuery = window.matchMedia('(min-width: 640px)')
const verticalTabs = ref(verticalQuery.matches)
function syncOrientation(): void {
  verticalTabs.value = verticalQuery.matches
}
verticalQuery.addEventListener('change', syncOrientation)
onBeforeUnmount(() => verticalQuery.removeEventListener('change', syncOrientation))

const settingsTablistRef = ref<HTMLElement | null>(null)
const verticalTabIndicator = useTravelingIndicator({
  containerRef: settingsTablistRef,
  activeSelector: '[role="tab"][aria-selected="true"]',
  watchSource: [activeTab, () => props.open, verticalTabs],
  axis: 'y',
  mode: 'bar',
  inset: 6,
  disabled: () => !props.open || !verticalTabs.value
})
const horizontalTabIndicator = useTravelingIndicator({
  containerRef: settingsTablistRef,
  activeSelector: '[role="tab"][aria-selected="true"]',
  watchSource: [activeTab, () => props.open, verticalTabs],
  axis: 'x',
  mode: 'bar',
  inset: 8,
  disabled: () => !props.open || verticalTabs.value
})

function onSettingsTablistKeydown(event: KeyboardEvent): void {
  if (verticalTabs.value) {
    verticalTabIndicator.onKeydown(event)
  } else {
    horizontalTabIndicator.onKeydown(event)
  }
  onTablistKeydown(event, true, verticalTabs.value)
}

watch(
  () => props.open,
  async (isOpen) => {
    if (!isOpen) {
      return
    }
    syncOrientation()
    activeTab.value = settingsDialog.consumeRequestedTab() ?? 'appearance'
    legalDoc.value = null
    autoCheckUpdates.value = settings.autoCheckUpdates
    seedNetwork()
    await settings.fetch()
    const hosts = await settings.listKnownHosts()
    knownHosts.value = Array.isArray(hosts) ? hosts.filter((h) => !undoableKnownHost.pendingIds.has(h.hostPort)) : []
    void update.init()
    if (!props.open) {
      return
    }
    if (!savingAutoCheck.value) {
      autoCheckUpdates.value = settings.autoCheckUpdates
    }
    if (!dirty.value) {
      seedNetwork()
    }
  },
  { immediate: true }
)

function formatTime(iso: string | null): string {
  return iso ? formatDateTime(iso) : 'Never'
}

async function handleCheckUpdate(): Promise<void> {
  if (!update.canCheck) {
    return
  }
  const res = await update.checkNow()
  if (res.status === 'not-available') {
    notify.success(
      'Up to date',
      update.currentVersion ? `Ferry v${update.currentVersion} is the latest version` : 'You are running the latest version'
    )
  } else if (res.status === 'disabled') {
    notify.error('Updates unavailable', 'Auto-update is disabled in development mode', { transient: true })
  } else if (res.status === 'error' && res.error) {
    notify.error('Update check failed', res.error)
  }
}

async function toggleAutoCheck(value: boolean): Promise<void> {
  if (savingAutoCheck.value) {
    return
  }
  const previous = autoCheckUpdates.value
  autoCheckUpdates.value = value
  savingAutoCheck.value = true
  try {
    await settings.setAutoCheckUpdates(value)
  } catch (err) {
    autoCheckUpdates.value = previous
    notify.error('Failed to save setting', err instanceof Error ? err.message : String(err))
  } finally {
    savingAutoCheck.value = false
  }
}

async function loadLicensesText(): Promise<string> {
  if (licensesText.value) return licensesText.value
  const { default: url } = await import('../../../../../THIRD_PARTY_LICENSES.txt?url')
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Failed to load licenses (${response.status})`)
  }
  licensesText.value = await response.text()
  return licensesText.value
}

async function toggleLegalDoc(doc: 'privacy' | 'terms' | 'licenses'): Promise<void> {
  if (legalDoc.value === doc) {
    legalDoc.value = null
    return
  }
  if (doc === 'licenses') {
    await loadLicensesText()
  }
  legalDoc.value = doc
}

async function onLegalLinkClick(event: MouseEvent): Promise<void> {
  const anchor = (event.target as HTMLElement | null)?.closest('a')
  if (!anchor) return
  event.preventDefault()
  if (anchor.dataset.legalDoc === 'licenses') {
    await loadLicensesText()
    legalDoc.value = 'licenses'
    return
  }
  const href = anchor.getAttribute('href')
  if (href) {
    void openExternal(href)
  }
}

async function onRetentionChange(value: number): Promise<void> {
  try {
    await settings.setHistoryRetentionDays(value === 0 ? null : value)
    notify.success('Retention updated', value === 0 ? 'History retention set to unlimited' : `History older than ${value} days will be removed`)
  } catch (err) {
    notify.error('Failed to update retention', err instanceof Error ? err.message : String(err))
  }
}

function onForgetHost(hostPort: string): void {
  const originalIndex = knownHosts.value.findIndex((h) => h.hostPort === hostPort)
  if (originalIndex === -1) return
  const followingIds = knownHosts.value.slice(originalIndex + 1).map((h) => h.hostPort)
  const [entry] = knownHosts.value.splice(originalIndex, 1)
  if (!entry) return
  const dismissToast = notify.undo('Host forgotten', hostPort, () => {
    undoableKnownHost.undo(hostPort)
  })
  undoableKnownHost.scheduleDelete({
    id: hostPort,
    item: entry,
    originalIndex,
    dismissToast,
    commit: async () => {
      await settings.forgetKnownHost(hostPort)
    },
    onError: async (err) => {
      notify.error('Failed to forget host', err instanceof Error ? err.message : String(err))
      const hosts = await settings.listKnownHosts()
      knownHosts.value = Array.isArray(hosts) ? hosts.filter((h) => !undoableKnownHost.pendingIds.has(h.hostPort)) : []
    },
    restore: (restored, idx) => {
      if (knownHosts.value.some((h) => h.hostPort === restored.hostPort)) return
      const anchorIdx = followingIds.reduce((found, id) => {
        if (found !== -1) return found
        return knownHosts.value.findIndex((h) => h.hostPort === id)
      }, -1)
      const insertAt = anchorIdx !== -1 ? anchorIdx : Math.min(idx, knownHosts.value.length)
      knownHosts.value.splice(insertAt, 0, restored)
    }
  })
}

async function onClearKnownHosts(): Promise<void> {
  const ok = await confirm({
    title: 'Clear all trusted SSH hosts?',
    body: 'You will be asked to re-verify host key fingerprints on your next connection.',
    confirmLabel: 'Clear all',
    confirmColor: 'warning'
  })
  if (!ok) return
  try {
    await settings.clearKnownHosts()
    undoableKnownHost.invalidateAll()
    knownHosts.value = []
  } catch (err) {
    notify.error('Failed to clear hosts', err instanceof Error ? err.message : String(err))
  }
}

async function onExportData(): Promise<void> {
  try {
    const json = await settings.exportUserData()
    const savePath = await invoke<string | null>(INVOKE_CHANNELS.dialogPickSaveFile, 'ferry-data-export.json')
    if (!savePath) return
    await invoke<void>(INVOKE_CHANNELS.fsLocalWriteFile, { path: savePath, content: json })
    notify.success('Data exported', `Saved local data export to ${savePath}`)
  } catch (err) {
    notify.error('Export failed', err instanceof Error ? err.message : String(err))
  }
}

async function onDeleteAllData(): Promise<void> {
  const ok = await confirm({
    title: 'Delete all local Ferry data?',
    body: 'This permanently erases all saved sites, encrypted credentials, bookmarks, history, trusted SSH hosts, and preferences.',
    confirmLabel: 'Delete everything',
    confirmColor: 'error'
  })
  if (!ok) return
  try {
    await settings.deleteAllLocalData()
    undoableKnownHost.invalidateAll()
    knownHosts.value = []
    bookmarks.reset()
    historyStore.reset()
    await sites.fetchSites()
    notify.success('Local data deleted', 'All saved local data has been erased')
    emit('update:open', false)
  } catch (err) {
    notify.error('Deletion failed', err instanceof Error ? err.message : String(err))
  }
}

async function close(): Promise<void> {
  if (dirty.value || aiDirty.value) {
    const discard = await confirm({
      title: dirty.value ? 'Discard network changes?' : 'Discard AI settings?',
      body: dirty.value
        ? 'You have unsaved bandwidth or proxy changes.'
        : 'You have unsaved Companion AI provider changes.',
      confirmLabel: 'Discard',
      confirmColor: 'warning'
    })
    if (!discard) {
      return
    }
  }
  emit('update:open', false)
}

async function saveNetwork(): Promise<void> {
  if (invalid.value) {
    return
  }
  saving.value = true
  try {
    const nextLimitKBps = resolvedLimitKBps.value ?? null
    await settings.setBandwidthLimitKBps(nextLimitKBps)
    if (nextLimitKBps === null) {
      unlimited.value = true
    }
    const host = proxyHost.value.trim()
    await settings.setDefaultProxy(
      proxyEnabled.value && host
        ? {
            type: proxyType.value,
            host,
            port: Number(proxyPort.value),
            username: proxyUsername.value.trim() || undefined,
            password: proxyPassword.value ? proxyPassword.value : undefined
          }
        : null
    )
    proxyPassword.value = ''
    snapshot.value = draftKey.value
    notify.success('Network settings saved', 'Preferences updated')
  } catch (err) {
    notify.error('Failed to save settings', err instanceof Error ? err.message : String(err))
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UModal
    :open="open"
    title="Settings"
    :content="{ onKeydown: (e: KeyboardEvent) => { if (e.key === 'Tab') onDialogTabKeydown(e) } }"
    :ui="{ overlay: ui.glassUiEnabled ? '' : 'bg-black/45 dark:bg-black/60', content: 'max-w-3xl h-[35rem] max-h-[85vh]', body: 'min-h-0 p-0 sm:p-0 overflow-hidden' }"
    @update:open="(v: boolean) => { if (!v) close() }"
  >
    <template #body>
      <div class="flex h-full flex-col sm:flex-row">
        <div
          ref="settingsTablistRef"
          role="tablist"
          aria-label="Settings sections"
          :aria-orientation="verticalTabs ? 'vertical' : 'horizontal'"
          class="relative flex shrink-0 gap-1 overflow-x-auto border-b border-muted bg-muted/30 p-2 sm:w-52 sm:flex-col sm:overflow-x-visible sm:border-b-0 sm:border-r sm:p-3"
          @keydown="onSettingsTablistKeydown"
        >
          <button
            v-for="tab in tabs"
            :id="`settings-tab-${tab.id}`"
            :key="tab.id"
            type="button"
            role="tab"
            :aria-selected="activeTab === tab.id"
            :aria-controls="`settings-panel-${tab.id}`"
            :tabindex="activeTab === tab.id ? 0 : -1"
            class="ferry-pressable flex items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-primary"
            :class="activeTab === tab.id ? 'bg-primary/15 font-semibold text-primary' : 'text-muted hover:bg-muted/70 hover:text-default'"
            @click="activeTab = tab.id"
          >
            <UIcon :name="tab.icon" class="size-4 shrink-0" />
            {{ tab.label }}
          </button>
          <span
            v-if="verticalTabs"
            aria-hidden="true"
            data-settings-tab-indicator
            class="pointer-events-none absolute left-1 top-0 z-10 w-0.5 rounded-full bg-primary"
            :style="verticalTabIndicator.indicatorStyle.value"
          />
          <span
            v-else
            aria-hidden="true"
            data-settings-tab-indicator
            class="pointer-events-none absolute bottom-0 left-0 z-10 h-0.5 rounded-full bg-primary"
            :style="horizontalTabIndicator.indicatorStyle.value"
          />
        </div>

        <div class="relative min-h-0 flex-1 overflow-y-auto">
          <div class="p-4 sm:p-6">
            <div
              v-show="activeTab === 'appearance'"
              id="settings-panel-appearance"
              role="tabpanel"
              aria-labelledby="settings-tab-appearance"
            >
              <h2 class="mb-2 border-b border-muted/60 pb-2.5 text-base font-semibold text-highlighted">Appearance</h2>
              <SettingsRow
                label="Workspace layout"
                description="Switch between Modern Workbench and Classic, or adjust individual panels."
                stacked
              >
                <template #label>
                  <span class="inline-flex items-center gap-1">
                    <span>Workspace layout</span>
                    <HelpTooltip tooltip-id="settingsLayout" />
                  </span>
                </template>
                <div class="flex flex-col gap-3">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <URadioGroup
                      :model-value="ui.layoutPreset"
                      :items="layoutPresetOptions"
                      orientation="horizontal"
                      :ui="{ fieldset: 'flex-wrap gap-y-1.5' }"
                      @update:model-value="(v: string) => onLayoutPresetChange(v)"
                    />
                    <UButton class="ferry-pressable"
                      size="xs"
                      color="neutral"
                      variant="outline"
                      icon="i-lucide-layout-panel-left"
                      @click="openVisualLayoutPicker"
                    >
                      Open visual layout picker…
                    </UButton>
                  </div>
                  <div class="divide-y divide-muted/60 rounded-xl border border-muted/80 bg-muted/20 px-3.5 text-xs">
                    <div v-if="!licenseStore.status.isPro" class="flex items-center justify-between gap-2 py-2 text-2xs text-muted">
                      <span>Custom layout controls require Ferry Pro.</span>
                      <ProBadge />
                    </div>
                    <label class="flex cursor-pointer items-center justify-between gap-3 py-2.5">
                      <span class="text-default">Activity rail</span>
                      <USwitch
                        :model-value="ui.showActivityRail"
                        aria-label="Activity rail"
                        size="xs"
                        @update:model-value="(v: boolean) => onCustomLayoutToggle(() => ui.setShowActivityRail(v, true))"
                      />
                    </label>
                    <label class="flex cursor-pointer items-center justify-between gap-3 py-2.5">
                      <span class="text-default">Dual-pane files</span>
                      <USwitch
                        :model-value="ui.showLocalPane"
                        aria-label="Dual-pane files"
                        size="xs"
                        @update:model-value="(v: boolean) => onCustomLayoutToggle(() => ui.setShowLocalPane(v, true))"
                      />
                    </label>
                    <div class="flex items-center justify-between gap-3 py-2.5">
                      <span class="text-default">Sites sidebar</span>
                      <URadioGroup
                        :model-value="ui.sitesSidebarMode"
                        :items="sitesSidebarModeOptions"
                        orientation="horizontal"
                        size="xs"
                        :ui="{ fieldset: 'flex-wrap gap-y-1' }"
                        @update:model-value="(v: string) => onCustomLayoutToggle(() => ui.setSitesSidebarMode(v as SitesSidebarMode, true))"
                      />
                    </div>
                    <div class="flex items-center justify-between gap-3 py-2.5">
                      <span class="text-default">Tool placement</span>
                      <URadioGroup
                        :model-value="ui.toolPlacement"
                        :items="toolPlacementOptions"
                        orientation="horizontal"
                        size="xs"
                        :ui="{ fieldset: 'flex-wrap gap-y-1' }"
                        @update:model-value="(v: string) => onCustomLayoutToggle(() => ui.setToolPlacement(v as ToolPlacement, true))"
                      />
                    </div>
                  </div>
                </div>
              </SettingsRow>
              <SettingsRow
                label="Reduce transparency"
                description="Use solid opaque panel and overlay surfaces."
              >
                <USwitch
                  :model-value="!ui.glassUiEnabled"
                  aria-label="Reduce transparency"
                  @update:model-value="(v: boolean) => ui.setGlassUiEnabled(!v)"
                />
              </SettingsRow>
              <SettingsRow label="Theme" description="Light or dark appearance (also in the command palette).">
                <URadioGroup
                  :model-value="ui.theme"
                  :items="themeOptions"
                  orientation="horizontal"
                  :ui="{ fieldset: 'flex-wrap gap-y-1.5' }"
                  @update:model-value="(v: string) => { if (v !== ui.theme) ui.toggleTheme() }"
                />
              </SettingsRow>
              <SettingsRow label="Accent color" description="Used for focus rings, selection and primary actions." stacked>
                <div class="flex flex-wrap items-start justify-between gap-4">
                  <div class="flex flex-col gap-2.5">
                    <div class="flex flex-wrap items-center gap-2">
                      <UTooltip v-for="(preset, idx) in ACCENT_PRESETS" :key="preset.hex" :text="idx >= FREE_MAX_ACCENT_PRESETS && !licenseStore.status.isPro ? `${preset.label} (Pro)` : preset.label">
                        <button
                          type="button"
                          class="ferry-pressable relative flex size-6 shrink-0 items-center justify-center rounded-full ring-2 ring-offset-2 ring-offset-default focus-visible:outline-2 focus-visible:outline-primary"
                          :class="[
                            ui.accentColor === preset.hex ? 'ring-primary' : 'ring-transparent',
                            idx >= FREE_MAX_ACCENT_PRESETS && !licenseStore.status.isPro ? 'opacity-75' : ''
                          ]"
                          :style="{ backgroundColor: preset.hex }"
                          :aria-label="idx >= FREE_MAX_ACCENT_PRESETS && !licenseStore.status.isPro ? `${preset.label} (Pro)` : preset.label"
                          :aria-pressed="ui.accentColor === preset.hex"
                          @click="selectAccentPreset(preset.hex, idx)"
                        >
                          <UIcon v-if="ui.accentColor === preset.hex" name="i-lucide-check" class="size-3.5 text-white" />
                        </button>
                      </UTooltip>
                      <button
                        type="button"
                        class="ferry-pressable flex h-6 items-center gap-1 rounded-full border border-default px-2 text-2xs text-muted transition-colors hover:text-default focus-visible:outline-2 focus-visible:outline-primary"
                        :aria-expanded="showCustomPicker"
                        @click="toggleCustomPicker"
                      >
                        <UIcon name="i-lucide-pipette" class="size-3" />
                        <span>Custom</span>
                        <ProBadge />
                      </button>
                    </div>
                    <div class="flex items-center gap-2">
                      <span
                        class="size-5 shrink-0 rounded-md border border-default"
                        :style="{ backgroundColor: ui.accentColor }"
                        aria-hidden="true"
                      />
                      <UInput
                        :model-value="customHexInput"
                        aria-label="Custom accent hex color"
                        :aria-invalid="hexInputInvalid"
                        :color="hexInputInvalid ? 'error' : undefined"
                        :highlight="hexInputInvalid"
                        placeholder="#0a84ff"
                        size="xs"
                        class="w-28 font-mono"
                        @update:model-value="(v: string) => onCustomHexInput(v)"
                        @blur="commitCustomHex"
                        @keydown.enter.prevent="commitCustomHex"
                      />
                      <span v-if="hexInputInvalid" role="alert" class="text-2xs text-error">Use #rrggbb</span>
                    </div>
                  </div>
                  <div v-show="showCustomPicker" ref="colorPickerHostRef" class="shrink-0 rounded-md border border-muted bg-muted/20 p-2">
                    <ColorPicker
                      :model-value="ui.accentColor"
                      format="hex"
                      size="xs"
                      :throttle="100"
                      :ui="{
                        selectorThumb: 'focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2',
                        trackThumb: 'focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2'
                      }"
                      @update:model-value="(v: string | undefined) => { if (v) ui.setAccentColor(v) }"
                    />
                  </div>
                </div>
              </SettingsRow>
              <SettingsRow label="Row density" description="Spacing of rows in the file lists.">
                <URadioGroup
                  :model-value="ui.density"
                  :items="densityOptions"
                  orientation="horizontal"
                  :ui="{ fieldset: 'flex-wrap gap-y-1.5' }"
                  @update:model-value="(v: string) => ui.setDensity(v as Density)"
                />
              </SettingsRow>
              <SettingsRow
                label="Shorten location path"
                description="Collapse middle folders in the path bar into a menu."
              >
                <USwitch
                  :model-value="ui.shortenPath"
                  aria-label="Shorten location path"
                  @update:model-value="(v: boolean) => ui.setShortenPath(v)"
                />
              </SettingsRow>
              <SettingsRow
                label="Code editor"
                description="Customize theme, layout, CSS, snippets, and macros directly in the built-in editor."
              >
                <div class="flex flex-wrap items-center gap-1.5">
                  <UButton class="ferry-pressable"
                    size="xs"
                    color="neutral"
                    variant="outline"
                    icon="i-lucide-braces"
                    @click="editorDialog.openVirtual('config'); close()"
                  >
                    Edit Config JSON
                  </UButton>
                  <UButton class="ferry-pressable"
                    size="xs"
                    color="neutral"
                    variant="ghost"
                    icon="i-lucide-rotate-ccw"
                    @click="editorPrefs.resetAll(); notify.success('Editor preferences reset')"
                  >
                    Reset
                  </UButton>
                </div>
              </SettingsRow>
            </div>

            <div
              v-show="activeTab === 'companion'"
              id="settings-panel-companion"
              role="tabpanel"
              aria-labelledby="settings-tab-companion"
            >
              <h2 class="mb-2 border-b border-muted/60 pb-2.5 text-base font-semibold text-highlighted">Companion &amp; AI</h2>
              <p class="mt-0.5 mb-2 text-xs text-muted">
                Optional workspace guide, release highlights, and guided issue reporting (Ctrl+Space).
              </p>
              <SettingsRow
                label="Quiet Mode"
                description="Mute all proactive bubbles, greetings, and tips. Companion stays available on click."
              >
                <USwitch
                  :model-value="companion.quietMode"
                  aria-label="Companion Quiet Mode"
                  @update:model-value="(v: boolean) => companion.setQuietMode(v)"
                />
              </SettingsRow>
              <SettingsRow
                v-if="!ui.showActivityRail"
                label="Show Companion in bottom/right dock"
                description="Also show the companion avatar in the connected dock (the top-bar icon remains available)."
              >
                <USwitch
                  :model-value="companion.showInDock"
                  aria-label="Show Companion in dock"
                  @update:model-value="(v: boolean) => companion.setShowInDock(v)"
                />
              </SettingsRow>
              <SettingsRow
                label="Release announcements"
                description="Show a one-time What's New notice after Ferry updates to a new version."
              >
                <USwitch
                  :model-value="companion.showReleaseAnnouncements"
                  aria-label="Companion release announcements"
                  @update:model-value="(v: boolean) => companion.setShowReleaseAnnouncements(v)"
                />
              </SettingsRow>
              <SettingsRow
                label="Contextual tips"
                description="Offer non-blocking daily greetings and optional transfer-error help."
              >
                <USwitch
                  :model-value="companion.contextualTips"
                  aria-label="Companion contextual tips"
                  @update:model-value="(v: boolean) => companion.setContextualTips(v)"
                />
              </SettingsRow>
              <div class="mt-3 rounded-lg border border-default/80 bg-muted/20 p-3">
                <div class="flex items-center gap-1">
                  <p class="text-xs font-semibold text-highlighted">AI provider</p>
                  <HelpTooltip tooltip-id="settingsAiProvider" />
                </div>
                  <p class="mt-1 text-xs text-muted">
                    Ferry AI works out of the box (5/day Free, 75/day Pro), or use your own Google AI Studio Gemini key without daily limits. Prompts are redacted locally before transit.
                  </p>
                <div class="mt-2.5 flex flex-col gap-2">
                  <URadioGroup
                    v-model="aiProvider"
                    :items="aiProviderOptions"
                    orientation="horizontal"
                    :ui="{ fieldset: 'flex-wrap gap-y-1.5' }"
                  />
                  <p v-if="aiProvider === 'ferry-builtin'" class="text-xs text-muted">
                    Uses built-in Gemini Flash-Lite with zero setup. {{ licenseStore.status.isPro ? 'Pro includes 75 chats/day.' : 'Free includes 5 chats/day.' }}
                  </p>
                  <template v-if="aiProvider === 'gemini' || aiProvider === 'ferry-pro'">
                    <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <label class="flex flex-col gap-1 text-xs">
                        <span class="text-muted">
                          {{ aiProvider === 'ferry-pro' ? 'Ferry Pro Proxy URL' : 'Gemini API Endpoint' }}
                        </span>
                        <UInput
                          v-model="aiEndpoint"
                          size="xs"
                          :placeholder="aiProvider === 'gemini' ? DEFAULT_GEMINI_ENDPOINT : 'https://api.ferry.example/companion'"
                        />
                      </label>
                      <label class="flex flex-col gap-1 text-xs">
                        <span class="text-muted">{{ aiProvider === 'ferry-pro' ? 'Model' : 'Gemini Model' }}</span>
                        <UInput
                          v-model="aiModel"
                          size="xs"
                          :placeholder="DEFAULT_GEMINI_MODEL"
                          list="ferry-gemini-models"
                        />
                        <datalist id="ferry-gemini-models">
                          <option v-for="m in GEMINI_MODEL_OPTIONS" :key="m" :value="m" />
                        </datalist>
                      </label>
                    </div>
                    <div class="flex flex-col gap-1 text-xs">
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <label for="companion-ai-api-key" class="text-muted">
                          {{ aiProvider === 'ferry-pro' ? 'Ferry Pro License Token' : 'Google AI Studio Gemini API Key' }}
                          {{ hasSavedKeyForSelectedProvider ? ' (saved, leave blank to keep)' : ' (encrypted via OS secret store)' }}
                        </label>
                        <button
                          v-if="aiProvider === 'gemini'"
                          type="button"
                          class="inline-flex cursor-pointer items-center gap-1 text-2xs font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                          @click="openExternal('https://aistudio.google.com/apikey').catch(() => {})"
                        >
                          <span>Get a free Gemini API key</span>
                          <UIcon name="i-lucide-external-link" class="size-3" />
                        </button>
                      </div>
                      <PasswordInput
                        id="companion-ai-api-key"
                        v-model="aiApiKey"
                        :placeholder="aiProvider === 'ferry-pro' ? 'ferry_pro_…' : 'AIza…'"
                      />
                    </div>
                  </template>
                  <p v-if="aiError" role="alert" class="text-xs text-error">{{ aiError }}</p>
                  <p v-else-if="aiTestStatus" role="status" aria-live="polite" class="text-xs text-success">{{ aiTestStatus }}</p>
                  <div class="flex flex-wrap items-center justify-end gap-1.5">
                    <UButton class="ferry-pressable"
                      v-if="(aiProvider === 'gemini' || aiProvider === 'ferry-pro') && hasSavedKeyForSelectedProvider"
                      size="xs"
                      color="neutral"
                      variant="ghost"
                      :disabled="aiSaving || aiTesting"
                      @click="saveCompanionAi(true)"
                    >
                      Clear key
                    </UButton>
                    <UButton class="ferry-pressable"
                      v-if="aiProvider !== 'none'"
                      size="xs"
                      color="neutral"
                      variant="outline"
                      :loading="aiTesting"
                      :disabled="aiSaving"
                      @click="testCompanionAi"
                    >
                      Test connection
                    </UButton>
                    <UButton class="ferry-pressable" size="xs" color="primary" variant="soft" :loading="aiSaving" :disabled="aiTesting" @click="saveCompanionAi(false)">
                      Save AI settings
                    </UButton>
                  </div>
                </div>
              </div>
            </div>

            <div
              v-show="activeTab === 'terminal'"
              id="settings-panel-terminal"
              role="tabpanel"
              aria-labelledby="settings-tab-terminal"
            >
              <TerminalAppearanceSettings />
            </div>

            <div
              v-show="activeTab === 'network'"
              id="settings-panel-network"
              role="tabpanel"
              aria-labelledby="settings-tab-network"
            >
              <h2 class="mb-2 border-b border-muted/60 pb-2.5 text-base font-semibold text-highlighted">Network</h2>
              <SettingsRow label="Unlimited bandwidth" description="Turn off to cap all transfers combined.">
                <USwitch v-model="unlimited" aria-label="Unlimited bandwidth" />
              </SettingsRow>
              <SettingsRow v-if="!unlimited" label="Bandwidth limit" for-id="settings-limit">
                <div class="flex flex-col items-start gap-1 sm:items-end">
                  <div class="flex items-center gap-2">
                    <UInput
                      id="settings-limit"
                      v-model.number="limitInput"
                      type="number"
                      :min="0"
                      :step="limitUnit === 'MB/s' ? 0.5 : 1"
                      :aria-invalid="Boolean(limitError)"
                      class="w-28"
                    />
                    <USelect
                      :model-value="limitUnit"
                      :items="BANDWIDTH_UNIT_OPTIONS"
                      class="w-24"
                      aria-label="Bandwidth limit unit"
                      @update:model-value="(v: string) => onBandwidthUnitChange(v as BandwidthUnit)"
                    />
                  </div>
                  <p v-if="limitError" class="text-xs text-error" role="alert">{{ limitError }}</p>
                </div>
              </SettingsRow>

              <SettingsRow
                label="Default proxy"
                description="Used by any site set to &quot;Use app default&quot;, for connecting through a corporate proxy with no bastion host."
              >
                <template #label>
                  <span class="inline-flex items-center gap-1">Default proxy <ProBadge /></span>
                </template>
                <USwitch v-model="proxyEnabled" aria-label="Enable default proxy" />
              </SettingsRow>
              <template v-if="proxyEnabled">
                <SettingsRow label="Type">
                  <URadioGroup
                    v-model="proxyType"
                    :items="proxyTypeOptions"
                    orientation="horizontal"
                    :ui="{ fieldset: 'flex-wrap gap-y-1.5' }"
                  />
                </SettingsRow>
                <SettingsRow label="Host and port" stacked>
                  <div class="flex gap-2">
                    <UInput v-model="proxyHost" placeholder="proxy.example.com" aria-label="Proxy host" class="w-full flex-1" />
                    <UInput
                      v-model.number="proxyPort"
                      type="number"
                      min="1"
                      max="65535"
                      aria-label="Proxy port"
                      :aria-invalid="Boolean(portError)"
                      class="w-28"
                    />
                  </div>
                  <p v-if="hostError || portError" class="mt-1 text-xs text-error" role="alert">
                    {{ hostError || portError }}
                  </p>
                </SettingsRow>
                <SettingsRow label="Credentials" description="Optional." stacked>
                  <div class="flex gap-2">
                    <UInput v-model="proxyUsername" placeholder="Username" aria-label="Proxy username" class="w-full flex-1" />
                    <PasswordInput
                      v-model="proxyPassword"
                      label="proxy password"
                      aria-label="Proxy password"
                      :placeholder="settings.defaultProxy?.hasPassword ? 'Leave blank to keep current' : 'Password'"
                      class="w-full flex-1"
                    />
                  </div>
                </SettingsRow>
              </template>
            </div>

            <div
              v-show="activeTab === 'license'"
              id="settings-panel-license"
              role="tabpanel"
              aria-labelledby="settings-tab-license"
            >
              <h2 class="mb-2 border-b border-muted/60 pb-2.5 text-base font-semibold text-highlighted">License & Plan</h2>
              <LicensePanel />
            </div>

            <div
              v-show="activeTab === 'privacy'"
              id="settings-panel-privacy"
              role="tabpanel"
              aria-labelledby="settings-tab-privacy"
            >
              <h2 class="mb-2 border-b border-muted/60 pb-2.5 text-base font-semibold text-highlighted">Privacy &amp; Legal</h2>
              <SettingsRow
                label="Maintainer & Contact"
                description="The Ferry Team, support@ferryssh.com, ferryssh.com. Zero telemetry, cookies, or AI training."
              >
                <span class="text-xs text-muted">
                  {{
                    settings.termsAcceptance
                      ? `Accepted v${settings.termsAcceptance.version} (${formatTime(settings.termsAcceptance.acceptedAt)})`
                      : 'Not accepted'
                  }}
                </span>
              </SettingsRow>
              <SettingsRow label="Legal & Open Source Notices" description="Review Privacy Policy, Terms of Service, and third-party licenses.">
                <div class="flex flex-wrap gap-1.5">
                  <UButton class="ferry-pressable" size="xs" variant="outline" color="neutral" @click="toggleLegalDoc('privacy')">
                    Privacy Policy
                  </UButton>
                  <UButton class="ferry-pressable" size="xs" variant="outline" color="neutral" @click="toggleLegalDoc('terms')">
                    Terms
                  </UButton>
                  <UButton class="ferry-pressable" size="xs" variant="outline" color="neutral" @click="toggleLegalDoc('licenses')">
                    Licenses
                  </UButton>
                </div>
              </SettingsRow>
              <div
                v-if="legalDoc === 'privacy' || legalDoc === 'terms'"
                class="ferry-legal-doc my-2 max-h-48 overflow-y-auto rounded-md border border-muted bg-elevated p-3 text-xs text-default"
                @click="onLegalLinkClick"
                v-html="renderLegalMarkdown(legalDoc === 'privacy' ? privacyMarkdown : termsMarkdown)"
              />
              <pre
                v-else-if="legalDoc === 'licenses'"
                class="my-2 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-md border border-muted bg-elevated p-3 font-sans text-xs text-default"
              >{{ licensesText }}</pre>

              <SettingsRow label="History retention limit" description="Automatically prune transfer & operation history older than this window.">
                <USelect
                  :model-value="settings.historyRetentionDays ?? 0"
                  :items="retentionOptions"
                  class="w-32"
                  aria-label="History retention limit"
                  @update:model-value="(v: number) => onRetentionChange(Number(v))"
                />
              </SettingsRow>

              <SettingsRow
                label="Encrypted Vault (.ferryvault)"
                description="Passphrase-encrypted portable backup including saved passwords, passphrases, and custom snippets."
              >
                <template #label>
                  <span class="inline-flex items-center gap-1">
                    <span>Encrypted Vault (.ferryvault)</span>
                    <HelpTooltip tooltip-id="settingsVault" />
                  </span>
                </template>
                <div class="flex flex-wrap gap-2">
                  <UButton class="ferry-pressable" size="xs" variant="outline" color="primary" icon="i-lucide-lock" @click="openVaultAction('export')">
                    Export Vault
                  </UButton>
                  <UButton class="ferry-pressable" size="xs" variant="outline" color="neutral" icon="i-lucide-unlock" @click="openVaultAction('import')">
                    Import Vault
                  </UButton>
                </div>
              </SettingsRow>
              <div
                v-if="vaultMode"
                data-vault-passphrase-box
                class="my-2 flex flex-col gap-2 rounded-md border border-primary/35 bg-primary/5 p-3 text-xs"
              >
                <p class="font-semibold text-highlighted">
                  {{ vaultMode === 'export' ? 'Export Encrypted .ferryvault' : 'Import Encrypted .ferryvault' }}
                </p>
                <PasswordInput
                  v-model="vaultPassphrase"
                  placeholder="Vault passphrase (min 8 characters)"
                />
                <PasswordInput
                  v-if="vaultMode === 'export'"
                  v-model="vaultPassphraseConfirm"
                  placeholder="Confirm vault passphrase"
                />
                <p v-if="vaultError" role="alert" class="text-2xs text-error">{{ vaultError }}</p>
                <div class="flex justify-end gap-1.5">
                  <UButton class="ferry-pressable" size="xs" color="neutral" variant="ghost" :disabled="vaultBusy" @click="vaultMode = null">
                    Cancel
                  </UButton>
                  <UButton class="ferry-pressable" size="xs" color="primary" :loading="vaultBusy" @click="submitVaultAction">
                    {{ vaultMode === 'export' ? 'Choose file & export' : 'Choose file & import' }}
                  </UButton>
                </div>
              </div>

              <SettingsRow label="Data access & deletion" description="Export local data (excluding passwords) or erase all local Ferry data.">
                <div class="flex flex-wrap gap-2">
                  <UButton class="ferry-pressable" size="xs" variant="outline" color="neutral" icon="i-lucide-download" @click="onExportData">
                    Export My Data
                  </UButton>
                  <UButton class="ferry-pressable" size="xs" variant="soft" color="error" icon="i-lucide-trash-2" @click="onDeleteAllData">
                    Delete All Data
                  </UButton>
                </div>
              </SettingsRow>

              <div class="mt-4">
                <div class="mb-2 flex items-center justify-between">
                  <div>
                    <div class="text-sm font-medium text-highlighted">Trusted SSH Hosts ({{ Math.round(animatedKnownHostsCount) }})</div>
                    <div class="text-xs text-muted">SHA-256 host-key fingerprints stored locally in known_hosts.json.</div>
                  </div>
                  <UButton class="ferry-pressable"
                    v-if="knownHosts.length > 0"
                    size="xs"
                    variant="ghost"
                    color="error"
                    @click="onClearKnownHosts"
                  >
                    Clear all
                  </UButton>
                </div>
                <div v-if="knownHosts.length === 0" class="rounded-md border border-muted p-3 text-xs text-muted">
                  No trusted SSH host keys stored.
                </div>
                <TransitionGroup
                  v-else
                  :name="knownHosts.length <= FERRY_INTERACTION_LIMITS.maxFlipListItems ? 'ferry-list' : undefined"
                  tag="div"
                  class="max-h-36 divide-y divide-muted overflow-y-auto rounded-md border border-muted"
                >
                  <div
                    v-for="entry in knownHosts"
                    :key="entry.hostPort"
                    class="flex items-center justify-between gap-2 px-3 py-1.5 text-xs"
                    :class="undoableKnownHost.restoredIds.has(entry.hostPort) ? 'ferry-undo-highlight' : ''"
                  >
                    <div class="min-w-0 flex-1">
                      <div class="truncate font-medium text-default">{{ entry.hostPort }}</div>
                      <div class="truncate font-mono text-2xs text-muted">{{ entry.fingerprint }}</div>
                    </div>
                    <UButton size="xs" variant="ghost" color="neutral" @click="onForgetHost(entry.hostPort)">
                      Forget
                    </UButton>
                  </div>
                </TransitionGroup>
              </div>
            </div>

            <div
              v-show="activeTab === 'updates'"
              id="settings-panel-updates"
              role="tabpanel"
              aria-labelledby="settings-tab-updates"
            >
              <h2 class="mb-2 border-b border-muted/60 pb-2.5 text-base font-semibold text-highlighted">Updates & About</h2>
              <SettingsRow label="Ferry" description="SSH, SFTP, terminal, live log tailing, and server monitor.">
                <span class="text-sm text-toned">{{ update.currentVersion ? `v${update.currentVersion}` : '' }}</span>
              </SettingsRow>
              <SettingsRow v-if="!update.managedBy" label="Automatically check for updates">
                <USwitch
                  :model-value="autoCheckUpdates"
                  :disabled="savingAutoCheck"
                  aria-label="Automatically check for updates"
                  @update:model-value="toggleAutoCheck"
                />
              </SettingsRow>

              <div v-if="update.isAvailable" class="mt-3 flex items-center gap-2 rounded-md bg-muted/30 p-3 text-xs text-toned">
                <UIcon name="i-lucide-download" class="size-4 shrink-0 text-primary" />
                <span>
                  {{ update.availableVersion ? `Ferry v${update.availableVersion}` : 'A new update' }} is available. Starting download…
                </span>
              </div>

              <div v-else-if="update.isDownloading" class="mt-3 flex flex-col gap-1.5 rounded-md bg-muted/30 p-3 text-xs">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="font-medium text-toned">
                    Downloading {{ update.availableVersion ? `Ferry v${update.availableVersion}` : 'update' }}...
                  </span>
                  <span class="text-muted">{{ downloadDetailText }}</span>
                </div>
                <div
                  role="progressbar"
                  aria-label="Update download progress"
                  :aria-valuenow="downloadPercent"
                  aria-valuemin="0"
                  aria-valuemax="100"
                  :aria-valuetext="`${downloadPercent}%`"
                  class="h-1.5 w-full overflow-hidden rounded bg-muted"
                >
                  <div
                    class="h-full w-full origin-left bg-primary transition-transform duration-[var(--ferry-motion-standard)]"
                    :style="{ transform: `scaleX(${downloadPercent / 100})` }"
                  />
                </div>
              </div>

              <div
                v-else-if="update.isDownloaded"
                class="mt-3 flex items-center justify-between gap-3 rounded-md border border-success/20 bg-success/10 p-3 text-xs text-success"
              >
                <span>{{ update.availableVersion ? `Ferry v${update.availableVersion}` : 'Update' }} is ready to install</span>
                <UButton class="ferry-pressable"
                  color="success"
                  size="xs"
                  icon="i-lucide-refresh-cw"
                  :loading="update.installing"
                  :disabled="update.installing"
                  @click="update.installNow()"
                >
                  Restart & Install
                </UButton>
              </div>

              <div
                v-else-if="update.status === 'error'"
                role="alert"
                class="mt-3 flex items-center justify-between gap-3 rounded-md border border-error/20 bg-error/10 p-3 text-xs text-error"
              >
                <div class="min-w-0 flex-1">
                  <div class="font-medium">Update failed</div>
                  <div class="mt-0.5 break-words text-error/90">{{ update.error || 'Could not check for or download updates.' }}</div>
                </div>
                <UButton class="ferry-pressable"
                  color="error"
                  variant="soft"
                  size="xs"
                  icon="i-lucide-refresh-cw"
                  :disabled="!update.canCheck"
                  @click="handleCheckUpdate"
                >
                  Retry
                </UButton>
              </div>

              <p v-if="update.managedBy" class="mt-3 text-sm text-muted">
                Updates are managed by {{ update.managedBy }}.
              </p>

              <div v-else class="mt-3 flex flex-wrap items-center gap-3">
                <UButton class="ferry-pressable"
                  size="sm"
                  variant="outline"
                  :loading="update.isChecking"
                  :disabled="!update.canCheck"
                  icon="i-lucide-refresh-cw"
                  @click="handleCheckUpdate"
                >
                  Check for updates
                </UButton>
                <span v-if="update.lastCheckedAt" class="text-xs text-muted">
                  Last checked: {{ formatTime(update.lastCheckedAt) }}
                </span>
                <span v-if="update.status === 'not-available'" class="text-xs text-muted">Latest version installed</span>
                <span v-else-if="update.status === 'disabled'" class="text-xs text-muted">Dev mode</span>
              </div>

              <div v-if="reviewPrompt.isWindows" class="mt-4 border-t border-muted/60 pt-3">
                <SettingsRow
                  label="Feedback & Rating"
                  description="Rate Ferry on the Microsoft Store or send a bug report."
                >
                  <div class="flex flex-wrap gap-2">
                    <UButton class="ferry-pressable"
                      size="xs"
                      variant="outline"
                      color="neutral"
                      icon="i-lucide-star"
                      @click="void reviewPrompt.acceptRate()"
                    >
                      Rate on Microsoft Store
                    </UButton>
                    <UButton class="ferry-pressable"
                      size="xs"
                      variant="outline"
                      color="neutral"
                      icon="i-lucide-message-square-warning"
                      @click="() => { emit('update:open', false); void reviewPrompt.reportIssue() }"
                    >
                      Report an issue
                    </UButton>
                  </div>
                </SettingsRow>
              </div>
            </div>
          </div>

          <div
            v-if="activeTab === 'network' && dirty"
            class="sticky bottom-0 flex items-center justify-end gap-2 border-t border-muted bg-default px-4 py-3 sm:px-6"
          >
            <span class="mr-auto text-xs text-muted">Unsaved changes</span>
            <UButton class="ferry-pressable" color="neutral" variant="outline" :disabled="saving" @click="seedNetwork">Discard</UButton>
            <UButton class="ferry-pressable" :loading="saving" :disabled="invalid" @click="saveNetwork">Save</UButton>
          </div>
        </div>
      </div>
    </template>
  </UModal>
</template>
