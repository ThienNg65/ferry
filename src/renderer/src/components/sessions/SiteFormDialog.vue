<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { INVOKE_CHANNELS } from '@shared/contract'
import type { AuthMethod, JumpHostConfig, KeyGenerateResult, ProxyConfig, ProxyType, Site, SiteEnvironment, SiteHighlightProfile, SiteInput, TunnelRule, TunnelType } from '@shared/contract'
import { ENVIRONMENT_DOT, ENVIRONMENT_OPTIONS } from '../../utils/environment'
import { invoke } from '../../api'
import { useSitesStore } from '../../stores/sites.store'
import { useLicenseStore } from '../../stores/license.store'
import ProBadge from '../shell/ProBadge.vue'
import { useConfirm } from '../../composables/useConfirm'
import { useNotify } from '../../composables/useNotify'
import { useTravelingIndicator } from '../../composables/useTravelingIndicator'
import { onTablistKeydown } from '../../utils/tablistKeys'
// Not yet used elsewhere in the app, so not in the auto-generated global
// components.d.ts yet — deep-import instead of relying on <USwitch>/<UCollapsible>
// (see FileRow.vue's ContextMenu for the same pattern).
import USwitch from '@nuxt/ui/components/Switch.vue'
import UCollapsible from '@nuxt/ui/components/Collapsible.vue'
import PasswordInput from '../shell/PasswordInput.vue'
import { shouldExpandAdvanced } from '../../utils/advancedSiteOptions'
import JumpHostHopEditor, { type JumpHopForm } from './JumpHostHopEditor.vue'
import GenerateKeyDialog from './GenerateKeyDialog.vue'
import HelpTooltip from '../shell/HelpTooltip.vue'

const props = defineProps<{
  open: boolean
  initialTab?: 'general' | 'tunnels'
  site?: Site | null
  initialValues?: Partial<SiteInput> | null
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  saved: [site: Site]
  'saved-and-connect': [site: Site]
}>()

const sites = useSitesStore()
const license = useLicenseStore()
const confirm = useConfirm()
const generatingKey = ref(false)
const generateKeyOpen = ref(false)
const saving = ref(false)
const savingAndConnect = ref(false)
const error = ref<string | null>(null)
const showValidation = ref(false)
const touched = reactive({
  host: false,
  port: false,
  username: false,
  privateKeyPath: false,
  proxyHost: false,
  proxyPort: false
})

const form = reactive<SiteInput>({
  name: '',
  host: '',
  port: 22,
  username: '',
  authMethod: 'password',
  privateKeyPath: '',
  agentPath: '',
  forwardAgent: false,
  remoteInitialPath: '',
  localInitialPath: '',
  webBaseUrl: '',
  webRootPath: '',
  password: '',
  passphrase: '',
  group: ''
})
const environment = ref<SiteEnvironment | 'none'>('none')
const portInput = ref(String(form.port))

function emptyHop(): JumpHopForm {
  return {
    id: crypto.randomUUID(),
    host: '',
    port: 22,
    username: '',
    authMethod: 'password',
    privateKeyPath: '',
    password: '',
    passphrase: ''
  }
}

interface TunnelRuleForm {
  id: string
  name: string
  type: TunnelType
  bindHost: string
  bindPort: number
  targetHost: string
  targetPort: number
  autoStart: boolean
}

const activeTab = ref<'general' | 'tunnels'>('general')
const tunnelRules = ref<TunnelRuleForm[]>([])
const sectionTablistRef = ref<HTMLElement | null>(null)
const sectionTabIndicator = useTravelingIndicator({
  containerRef: sectionTablistRef,
  activeSelector: '[role="tab"][aria-selected="true"]',
  watchSource: [activeTab, () => props.open, () => tunnelRules.value.length],
  axis: 'x',
  mode: 'bar',
  inset: 6,
  disabled: () => !props.open
})

function onSectionTablistKeydown(event: KeyboardEvent): void {
  sectionTabIndicator.onKeydown(event)
  onTablistKeydown(event, true)
}
const tunnelTypeOptions: { label: string; value: TunnelType }[] = [
  { label: 'Local (-L)', value: 'local' },
  { label: 'Remote (-R)', value: 'remote' }
]

function emptyTunnelRule(): TunnelRuleForm {
  return {
    id: crypto.randomUUID(),
    name: '',
    type: 'local',
    bindHost: '127.0.0.1',
    bindPort: 5432,
    targetHost: '127.0.0.1',
    targetPort: 5432,
    autoStart: false
  }
}

function addTunnelRule(): void {
  tunnelRules.value.push(emptyTunnelRule())
}

function removeTunnelRule(index: number): void {
  tunnelRules.value.splice(index, 1)
}

function isExposedHost(rawHost: string): boolean {
  const normalized = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '')
  return normalized !== '' && !['127.0.0.1', 'localhost', '::1'].includes(normalized)
}

const useJumpHost = ref(false)
const jumpHops = ref<JumpHopForm[]>([])
const advancedOpen = ref(false)

function addHop(): void {
  jumpHops.value.push(emptyHop())
}

function removeHop(index: number): void {
  jumpHops.value.splice(index, 1)
  if (jumpHops.value.length === 0) {
    useJumpHost.value = false
  }
}

function moveHop(index: number, direction: -1 | 1): void {
  const target = index + direction
  if (target < 0 || target >= jumpHops.value.length) {
    return
  }
  const hops = jumpHops.value
  ;[hops[index], hops[target]] = [hops[target], hops[index]]
}

watch(useJumpHost, (enabled) => {
  if (enabled && jumpHops.value.length === 0) {
    if (!license.guard('jump_host')) {
      useJumpHost.value = false
      return
    }
    addHop()
  }
})

const proxyMode = ref<'inherit' | 'none' | 'custom'>('inherit')
const seedProxyMode = ref<'inherit' | 'none' | 'custom'>('inherit')

watch(proxyMode, (mode, prev) => {
  if (mode === 'custom' && prev !== 'custom' && mode !== seedProxyMode.value && !license.guard('proxy_profile')) {
    proxyMode.value = prev
  }
})

const highlightProfile = ref<SiteHighlightProfile>('inherit')
const seedHighlightProfile = ref<SiteHighlightProfile>('inherit')
const highlightProfileOptions: { label: string; value: SiteHighlightProfile }[] = [
  { label: 'Use app default', value: 'inherit' },
  { label: 'Off', value: 'off' },
  { label: 'Sysadmin / Linux', value: 'sysadmin' },
  { label: 'Network / Cisco', value: 'network' },
  { label: 'Custom rules only', value: 'custom' }
]

watch(highlightProfile, (profile, prev) => {
  if (profile !== 'inherit' && profile !== seedHighlightProfile.value && !license.guard('terminal_highlighting')) {
    highlightProfile.value = prev
  }
})
const proxyType = ref<ProxyType>('socks5')
const proxyHost = ref('')
const proxyPort = ref(1080)
const proxyUsername = ref('')
const proxyPassword = ref('')

const proxyModeOptions: { label: string; value: 'inherit' | 'none' | 'custom' }[] = [
  { label: 'App default', value: 'inherit' },
  { label: 'No proxy', value: 'none' },
  { label: 'Custom', value: 'custom' }
]
const proxyModeIndex = computed(() => proxyModeOptions.findIndex((o) => o.value === proxyMode.value))
const environmentIndex = computed(() => ENVIRONMENT_OPTIONS.findIndex((o) => o.value === environment.value))

async function chooseProxyMode(event: Event, mode: 'inherit' | 'none' | 'custom'): Promise<void> {
  const radios = (event.target as HTMLInputElement).closest('[role="radiogroup"]')!.querySelectorAll('input')
  proxyMode.value = mode
  await nextTick()
  radios.forEach((radio) => (radio.checked = radio.value === proxyMode.value))
}
const proxyTypeOptions: { label: string; value: ProxyType }[] = [
  { label: 'SOCKS5', value: 'socks5' },
  { label: 'HTTP CONNECT', value: 'http' }
]

const initialSnapshot = ref('')

function currentSnapshot(): string {
  return JSON.stringify({
    form: { ...form },
    environment: environment.value,
    useJumpHost: useJumpHost.value,
    jumpHops: jumpHops.value.map(({ id: _id, ...rest }) => rest),
    proxyMode: proxyMode.value,
    proxyType: proxyType.value,
    proxyHost: proxyHost.value,
    proxyPort: proxyPort.value,
    proxyUsername: proxyUsername.value,
    proxyPassword: proxyPassword.value,
    highlightProfile: highlightProfile.value,
    tunnelRules: tunnelRules.value
  })
}

const isDirty = computed(() => props.open && initialSnapshot.value !== '' && currentSnapshot() !== initialSnapshot.value)

const dirty = reactive({ host: false, port: false, username: false, privateKeyPath: false, proxyHost: false, proxyPort: false })

function resetForm(seed?: Site | Partial<SiteInput> | null): void {
  form.name = seed?.name ?? ''
  form.host = seed?.host ?? ''
  form.port = seed?.port ?? 22
  portInput.value = String(form.port)
  form.username = seed?.username ?? ''
  form.authMethod = seed?.authMethod ?? 'password'
  form.privateKeyPath = seed?.privateKeyPath ?? ''
  form.agentPath = seed?.agentPath ?? ''
  form.forwardAgent = Boolean(seed?.forwardAgent)
  form.remoteInitialPath = seed?.remoteInitialPath ?? ''
  form.localInitialPath = seed?.localInitialPath ?? ''
  form.webBaseUrl = seed?.webBaseUrl ?? ''
  form.webRootPath = seed?.webRootPath ?? ''
  form.password = ''
  form.passphrase = ''
  form.group = seed?.group ?? ''
  environment.value = seed?.environment ?? 'none'
  useJumpHost.value = Boolean(seed?.jumpHosts?.length)
  jumpHops.value = (seed?.jumpHosts ?? []).map((hop, index) => ({
    id: crypto.randomUUID(),
    sourceIndex: index,
    host: hop.host,
    port: hop.port,
    username: hop.username,
    authMethod: hop.authMethod,
    privateKeyPath: hop.privateKeyPath ?? '',
    password: '',
    passphrase: ''
  }))
  seedProxyMode.value = seed?.proxyMode ?? 'inherit'
  proxyMode.value = seedProxyMode.value
  proxyType.value = seed?.proxy?.type ?? 'socks5'
  proxyHost.value = seed?.proxy?.host ?? ''
  proxyPort.value = seed?.proxy?.port ?? 1080
  proxyUsername.value = seed?.proxy?.username ?? ''
  proxyPassword.value = ''
  seedHighlightProfile.value = seed?.terminalHighlightProfile ?? 'inherit'
  highlightProfile.value = seedHighlightProfile.value
  activeTab.value = props.initialTab ?? 'general'
  tunnelRules.value = (seed?.tunnels ?? []).map((rule) => ({
    id: rule.id || crypto.randomUUID(),
    name: rule.name ?? '',
    type: rule.type,
    bindHost: rule.bindHost ?? '127.0.0.1',
    bindPort: rule.bindPort,
    targetHost: rule.targetHost,
    targetPort: rule.targetPort,
    autoStart: Boolean(rule.autoStart)
  }))
  advancedOpen.value = shouldExpandAdvanced(
    seed
      ? {
          jumpHosts: seed.jumpHosts as Site['jumpHosts'],
          proxyMode: seed.proxyMode,
          terminalHighlightProfile: seed.terminalHighlightProfile
        }
      : null
  )
  showValidation.value = false
  touched.host = false
  touched.port = false
  touched.username = false
  touched.privateKeyPath = false
  touched.proxyHost = false
  touched.proxyPort = false
  dirty.host = false
  dirty.port = false
  dirty.username = false
  dirty.privateKeyPath = false
  dirty.proxyHost = false
  dirty.proxyPort = false
  generateKeyOpen.value = false
  error.value = null
  initialSnapshot.value = currentSnapshot()
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      resetForm(props.site ?? props.initialValues)
    }
  },
  { immediate: true }
)

function isValidPort(value: unknown): boolean {
  const n = Number(value)
  return (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) &&
    Number.isInteger(n) &&
    n >= 1 &&
    n <= 65535
}

const isEdit = computed(() => Boolean(props.site))
const passwordPlaceholder = computed(() =>
  props.site?.hasPassword ? 'Leave blank to keep current password' : 'Password'
)
const passphrasePlaceholder = computed(() =>
  props.site?.hasPassphrase ? 'Leave blank to keep current passphrase' : 'Passphrase (optional)'
)
const hostError = computed(() =>
  (touched.host || showValidation.value) && !form.host.trim() ? 'Host is required' : ''
)
const usernameError = computed(() =>
  (touched.username || showValidation.value) && !form.username.trim() ? 'Username is required' : ''
)
const privateKeyError = computed(() =>
  form.authMethod === 'privateKey' &&
  (touched.privateKeyPath || showValidation.value) &&
  !form.privateKeyPath?.trim()
    ? 'Private key file is required'
    : ''
)
const portError = computed(() => {
  if (!touched.port && !showValidation.value) return ''
  return isValidPort(form.port) ? '' : 'Port must be between 1 and 65535'
})
const proxyHostError = computed(() =>
  proxyMode.value === 'custom' && (touched.proxyHost || showValidation.value) && !proxyHost.value.trim()
    ? 'Proxy host is required'
    : ''
)
const proxyPortError = computed(() => {
  if (proxyMode.value !== 'custom' || (!touched.proxyPort && !showValidation.value)) return ''
  return !isValidPort(proxyPort.value) ? 'Port must be between 1 and 65535' : ''
})
const canSave = computed(
  () =>
    form.host.trim().length > 0 &&
    form.username.trim().length > 0 &&
    isValidPort(form.port) &&
    (form.authMethod !== 'privateKey' || (form.privateKeyPath ?? '').trim().length > 0) &&
    (!useJumpHost.value ||
      jumpHops.value.every(
        (hop) =>
          hop.host.trim().length > 0 &&
          hop.username.trim().length > 0 &&
          isValidPort(hop.port) &&
          (hop.authMethod !== 'privateKey' || hop.privateKeyPath.trim().length > 0)
      )) &&
    (proxyMode.value !== 'custom' ||
      (proxyHost.value.trim().length > 0 && isValidPort(proxyPort.value))) &&
    tunnelRules.value.every(
      (rule) =>
        rule.targetHost.trim().length > 0 &&
        isValidPort(rule.bindPort) &&
        isValidPort(rule.targetPort)
    )
)

const tunnelsIncomplete = computed(() =>
  tunnelRules.value.some(
    (rule) =>
      rule.targetHost.trim().length === 0 ||
      !isValidPort(rule.bindPort) ||
      !isValidPort(rule.targetPort)
  )
)

/** True while an incomplete jump host is the reason Save is disabled — used to force the Advanced section open so the offending fields are never hidden. */
const jumpHostIncomplete = computed(
  () =>
    useJumpHost.value &&
    jumpHops.value.some(
      (hop) =>
        hop.host.trim().length === 0 ||
        hop.username.trim().length === 0 ||
        !isValidPort(hop.port) ||
        (hop.authMethod === 'privateKey' && hop.privateKeyPath.trim().length === 0)
    )
)

const proxyIncomplete = computed(
  () => proxyMode.value === 'custom' && (proxyHost.value.trim().length === 0 || !isValidPort(proxyPort.value))
)

const authOptions: { label: string; value: AuthMethod }[] = [
  { label: 'Password', value: 'password' },
  { label: 'Private key', value: 'privateKey' },
  { label: 'SSH agent', value: 'agent' }
]
const authMethodIndex = computed(() => {
  const idx = authOptions.findIndex((o) => o.value === form.authMethod)
  return idx >= 0 ? idx : 0
})
type InputFieldRef = { inputRef?: HTMLInputElement; $el?: HTMLElement }
const hostInputRef = ref<InputFieldRef | null>(null)
const portInputRef = ref<InputFieldRef | null>(null)
const usernameInputRef = ref<InputFieldRef | null>(null)
const privateKeyInputRef = ref<InputFieldRef | null>(null)

watch(portInput, (val) => {
  const trimmed = val.trim()
  form.port = /^\d+$/.test(trimmed) ? Number(trimmed) : 0
})

function focusFieldRef(fieldRef: InputFieldRef | null): void {
  const target =
    fieldRef?.inputRef ??
    (fieldRef?.$el instanceof HTMLInputElement ? fieldRef.$el : fieldRef?.$el?.querySelector('input'))
  target?.focus()
}

function focusFirstInvalidField(): void {
  void nextTick(() => {
    if (hostError.value) focusFieldRef(hostInputRef.value)
    else if (portError.value) focusFieldRef(portInputRef.value)
    else if (usernameError.value) focusFieldRef(usernameInputRef.value)
    else if (privateKeyError.value) focusFieldRef(privateKeyInputRef.value)
  })
}

/** Looks up the matching saved hop's hasPassword/hasPassphrase via its original `sourceIndex` so reordering hops keeps accurate hints. */
function savedHopFor(hop: JumpHopForm): { hasPassword: boolean; hasPassphrase: boolean } | undefined {
  if (hop.sourceIndex === undefined) return undefined
  return props.site?.jumpHosts?.[hop.sourceIndex]
}

const proxyPasswordPlaceholder = computed(() =>
  props.site?.proxy?.hasPassword ? 'Leave blank to keep current password' : 'Password (optional)'
)

const notify = useNotify()

async function browsePrivateKey(): Promise<void> {
  const path = await invoke<string | null>(INVOKE_CHANNELS.dialogPickFile)
  if (path) {
    form.privateKeyPath = path
    dirty.privateKeyPath = true
  } else if (!(window as { NL_ARGS?: unknown }).NL_ARGS) {
    notify.error('Native picker unavailable', 'Type or paste the private key path in browser mode.', { transient: true })
  }
}

async function browseLocalPath(): Promise<void> {
  const path = await invoke<string | null>(INVOKE_CHANNELS.dialogPickFolder)
  if (path) {
    form.localInitialPath = path
  }
}

function onKeyGenerated(result: KeyGenerateResult): void {
  form.privateKeyPath = result.privateKeyPath
  form.authMethod = 'privateKey'
}

function onModalEscapeKeyDown(event: KeyboardEvent): void {
  const hasInteractiveOpenPopper = Boolean(
    document.querySelector(
      '[role="listbox"][data-state="open"], [role="menu"][data-state="open"], .ferry-toggletip-trigger[aria-expanded="true"]'
    )
  )
  if (hasInteractiveOpenPopper) {
    event.preventDefault()
  }
}

async function requestClose(): Promise<void> {
  if (saving.value || generatingKey.value) return
  if (generateKeyOpen.value) {
    generateKeyOpen.value = false
    return
  }
  if (isDirty.value) {
    const discard = await confirm({
      title: 'Discard unsaved changes?',
      body: 'You have unsaved site configuration changes. Discard them and close?',
      confirmLabel: 'Discard',
      confirmColor: 'error',
      destructive: true
    })
    if (!discard) return
  }
  emit('update:open', false)
}

async function save(andConnect = false): Promise<void> {
  showValidation.value = true
  if (!canSave.value) {
    if (jumpHostIncomplete.value || proxyIncomplete.value) {
      activeTab.value = 'general'
      advancedOpen.value = true
    } else if (tunnelsIncomplete.value) {
      activeTab.value = 'tunnels'
    } else {
      activeTab.value = 'general'
      focusFirstInvalidField()
    }
    return
  }
  saving.value = true
  savingAndConnect.value = andConnect
  error.value = null
  const jumpHosts: JumpHostConfig[] | undefined = useJumpHost.value
    ? jumpHops.value.map((hop) => ({
        host: hop.host.trim(),
        port: Number(hop.port),
        username: hop.username.trim(),
        authMethod: hop.authMethod,
        privateKeyPath: hop.authMethod === 'privateKey' ? hop.privateKeyPath.trim() || undefined : undefined,
        password: hop.password ? hop.password : undefined,
        passphrase: hop.passphrase ? hop.passphrase : undefined,
        sourceIndex: hop.sourceIndex ?? -1
      }))
    : undefined
  const proxy: ProxyConfig | undefined =
    proxyMode.value === 'custom'
      ? {
          type: proxyType.value,
          host: proxyHost.value.trim(),
          port: proxyPort.value,
          username: proxyUsername.value.trim() || undefined,
          password: proxyPassword.value ? proxyPassword.value : undefined
        }
      : undefined
  const input: SiteInput = {
    name: form.name.trim(),
    host: form.host.trim(),
    port: form.port,
    username: form.username.trim(),
    authMethod: form.authMethod,
    privateKeyPath: form.authMethod === 'privateKey' ? form.privateKeyPath?.trim() || undefined : undefined,
    agentPath: form.authMethod === 'agent' ? form.agentPath?.trim() || undefined : undefined,
    forwardAgent: form.forwardAgent ? true : undefined,
    remoteInitialPath: form.remoteInitialPath?.trim() || undefined,
    localInitialPath: form.localInitialPath?.trim() || undefined,
    webBaseUrl: form.webBaseUrl?.trim() || undefined,
    webRootPath: form.webRootPath?.trim() || undefined,
    password: form.password ? form.password : undefined,
    passphrase: form.passphrase ? form.passphrase : undefined,
    jumpHosts,
    proxyMode: proxyMode.value,
    proxy,
    group: (form.group ?? '').trim() || undefined,
    environment: environment.value === 'none' ? undefined : environment.value,
    terminalHighlightProfile: highlightProfile.value,
    tunnels:
      tunnelRules.value.length > 0
        ? tunnelRules.value.map(
            (rule): TunnelRule => ({
              id: rule.id,
              name: rule.name.trim() || undefined,
              type: rule.type,
              bindHost: rule.bindHost.trim() || '127.0.0.1',
              bindPort: Number(rule.bindPort),
              targetHost: rule.targetHost.trim(),
              targetPort: Number(rule.targetPort),
              autoStart: rule.autoStart
            })
          )
        : undefined
  }
  try {
    const saved = props.site
      ? await sites.updateSite(props.site.id, input)
      : await sites.createSite(input)
    emit('saved', saved)
    if (andConnect) {
      emit('saved-and-connect', saved)
    }
    emit('update:open', false)
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    saving.value = false
    savingAndConnect.value = false
  }
}
</script>

<template>
  <UModal
    :open="open"
    :dismissible="!saving && !generatingKey"
    :close="!saving && !generatingKey"
    :title="generateKeyOpen ? 'Generate SSH key' : isEdit ? 'Edit site' : 'Add site'"
    :description="
      generateKeyOpen
        ? 'Creates a new ed25519 keypair and links it to this site.'
        : 'Saved sites appear in the connect list for one-click access.'
    "
    :ui="{ footer: 'flex-wrap justify-end' }"
    :content="{ onEscapeKeyDown: onModalEscapeKeyDown }"
    @update:open="(v: boolean) => { if (!v) void requestClose() }"
  >
    <template #body>
      <GenerateKeyDialog
        v-if="generateKeyOpen"
        embedded
        :open="generateKeyOpen"
        :suggested-name="form.name || form.host"
        @update:open="(v: boolean) => { generateKeyOpen = v }"
        @update:generating="(v: boolean) => { generatingKey = v }"
        @generated="onKeyGenerated"
      />
      <form v-else id="ferry-site-form" novalidate class="flex flex-col gap-3" @submit.prevent="save(false)">
        <div ref="sectionTablistRef" role="tablist" aria-label="Site settings sections" class="relative flex gap-1 border-b border-default pb-2" @keydown="onSectionTablistKeydown">
          <UButton
            type="button"
            role="tab"
            size="xs"
            icon="i-lucide-server"
            class="max-md:min-h-11 max-md:px-3"
            :color="activeTab === 'general' ? 'primary' : 'neutral'"
            :variant="activeTab === 'general' ? 'soft' : 'ghost'"
            :aria-selected="activeTab === 'general'"
            @click="activeTab = 'general'"
          >
            General
          </UButton>
          <UButton
            type="button"
            role="tab"
            size="xs"
            icon="i-lucide-network"
            class="max-md:min-h-11 max-md:px-3"
            :color="activeTab === 'tunnels' ? 'primary' : 'neutral'"
            :variant="activeTab === 'tunnels' ? 'soft' : 'ghost'"
            :aria-selected="activeTab === 'tunnels'"
            @click="activeTab = 'tunnels'"
          >
            Tunnels
            <span
              v-if="tunnelRules.length > 0"
              class="ml-1 rounded-full bg-primary/15 px-1.5 py-0.2 font-mono text-3xs font-semibold tabular-nums text-primary"
            >
              {{ tunnelRules.length }}
            </span>
          </UButton>
          <span
            aria-hidden="true"
            data-site-form-tab-indicator
            class="pointer-events-none absolute bottom-0 left-0 z-10 h-0.5 rounded-full bg-primary"
            :style="sectionTabIndicator.indicatorStyle.value"
          />
        </div>

        <template v-if="activeTab === 'general'">
        <div class="flex flex-col gap-3 sm:flex-row">
          <UFormField label="Name" class="flex-1">
            <UInput v-model="form.name" :placeholder="form.host || 'Defaults to hostname'" class="w-full" />
          </UFormField>
          <UFormField label="Group" class="flex-1">
            <UInputMenu v-model="form.group" mode="autocomplete" :items="sites.groupNames" placeholder="Choose or type a new one" class="w-full" />
          </UFormField>
        </div>
        <UFormField label="Environment">
          <template #label>
            <span id="site-form-environment-label" class="inline-flex items-center gap-1">
              <span>Environment</span>
              <HelpTooltip tooltip-id="siteEnvironment" />
            </span>
          </template>
          <div class="ferry-segmented-track" :style="{ '--ferry-segments': ENVIRONMENT_OPTIONS.length }" role="radiogroup" aria-labelledby="site-form-environment-label">
            <span
              aria-hidden="true"
              class="ferry-segmented-indicator"
              :style="{ transform: `translate3d(calc(${environmentIndex} * 100%), 0, 0)` }"
            />
            <label
              v-for="opt in ENVIRONMENT_OPTIONS"
              :key="opt.value"
              class="ferry-segmented-label max-sm:px-1! max-md:min-h-11"
              :data-checked="environment === opt.value ? 'true' : 'false'"
            >
              <input
                type="radio"
                name="site-form-environment"
                :value="opt.value"
                :checked="environment === opt.value"
                class="sr-only"
                @change="environment = opt.value"
              />
              <span v-if="opt.value !== 'none'" aria-hidden="true" class="mr-1.5 size-1.5 shrink-0 rounded-full max-sm:hidden" :class="ENVIRONMENT_DOT[opt.value]" />
              <span>{{ opt.label }}</span>
            </label>
          </div>
        </UFormField>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_6.5rem]">
          <UFormField label="Host" required :error="hostError || undefined">
            <UInput
              ref="hostInputRef"
              v-model="form.host"
              placeholder="example.com"
              autocomplete="off"
              autocorrect="off"
              autocapitalize="none"
              spellcheck="false"
              :ui="{ base: 'font-mono' }"
              class="w-full"
              @input="dirty.host = true"
              @blur="dirty.host && (touched.host = true)"
            />
          </UFormField>
          <UFormField label="Port" required :error="portError || undefined" :ui="{ error: 'text-xs leading-tight' }">
            <UInput
              ref="portInputRef"
              v-model="portInput"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              :ui="{ base: 'font-mono tabular-nums' }"
              class="w-full"
              @input="dirty.port = true"
              @blur="dirty.port && (touched.port = true)"
            />
          </UFormField>
        </div>
        <UFormField label="Username" required :error="usernameError || undefined">
          <UInput
            ref="usernameInputRef"
            v-model="form.username"
            placeholder="e.g. root"
            autocomplete="username"
            autocorrect="off"
            autocapitalize="none"
            spellcheck="false"
            class="w-full"
            @input="dirty.username = true"
            @blur="dirty.username && (touched.username = true)"
          />
        </UFormField>
        <UFormField>
          <template #label>
            <span id="site-form-auth-label" class="inline-flex items-center gap-1">
              <span>Authentication</span>
              <HelpTooltip tooltip-id="siteAuthMethod" />
            </span>
          </template>
          <div class="ferry-segmented-track" role="radiogroup" aria-labelledby="site-form-auth-label">
            <span
              aria-hidden="true"
              class="ferry-segmented-indicator"
              :style="{ transform: `translate3d(calc(${authMethodIndex} * 100%), 0, 0)` }"
            />
            <label
              v-for="opt in authOptions"
              :key="opt.value"
              class="ferry-segmented-label max-md:min-h-11"
              :data-checked="form.authMethod === opt.value ? 'true' : 'false'"
            >
              <input
                type="radio"
                name="site-form-auth-method"
                :value="opt.value"
                :checked="form.authMethod === opt.value"
                class="sr-only"
                @change="form.authMethod = opt.value"
              />
              <span>{{ opt.label }}</span>
            </label>
          </div>
        </UFormField>
        <UFormField v-if="form.authMethod === 'password'" label="Password">
          <PasswordInput
            v-model="form.password"
            label="password"
            :placeholder="passwordPlaceholder"
            class="w-full"
          />
        </UFormField>
        <template v-else-if="form.authMethod === 'privateKey'">
          <UFormField label="Private key file" required :error="privateKeyError || undefined">
            <div class="flex flex-col gap-2 sm:flex-row">
              <UInput
                ref="privateKeyInputRef"
                v-model="form.privateKeyPath"
                placeholder="Path to private key"
                autocorrect="off"
                autocapitalize="none"
                spellcheck="false"
                :ui="{ base: 'font-mono' }"
                class="w-full flex-1"
                @input="dirty.privateKeyPath = true"
                @blur="dirty.privateKeyPath && (touched.privateKeyPath = true)"
              />
              <div class="flex gap-2">
                <UButton color="neutral" variant="outline" aria-label="Browse private key file" class="max-md:min-h-11" @click="browsePrivateKey">
                  Browse
                </UButton>
                <UButton color="neutral" variant="outline" icon="i-lucide-key-round" class="max-md:min-h-11" @click="generateKeyOpen = true">
                  Generate
                </UButton>
              </div>
            </div>
          </UFormField>
          <UFormField label="Passphrase">
            <PasswordInput
              v-model="form.passphrase"
              label="passphrase"
              :placeholder="passphrasePlaceholder"
              class="w-full"
            />
          </UFormField>
        </template>
        <UFormField
          v-else
          label="Agent path"
          description="Defaults to the Windows OpenSSH Agent pipe, or $SSH_AUTH_SOCK. Set to 'pageant' to use Pageant instead."
        >
          <UInput v-model="form.agentPath" placeholder="Leave blank for the platform default" class="w-full" />
        </UFormField>
        <div class="flex flex-col gap-3 sm:flex-row">
          <UFormField label="Remote start path" class="flex-1">
            <UInput v-model="form.remoteInitialPath" placeholder="/" :ui="{ base: 'font-mono' }" class="w-full" />
          </UFormField>
          <UFormField label="Local start path" class="flex-1">
            <div class="flex gap-2">
              <UInput v-model="form.localInitialPath" placeholder="Default folder" :ui="{ base: 'font-mono' }" class="w-full flex-1" />
              <UButton color="neutral" variant="outline" aria-label="Browse local start path" class="max-md:min-h-11" @click="browseLocalPath">
                Browse
              </UButton>
            </div>
          </UFormField>
        </div>
        <div class="flex flex-col gap-3 sm:flex-row">
          <UFormField label="Base web URL" class="flex-1">
            <UInput v-model="form.webBaseUrl" placeholder="https://example.com" :ui="{ base: 'font-mono' }" class="w-full" />
          </UFormField>
          <UFormField label="Web root path" class="flex-1">
            <UInput v-model="form.webRootPath" placeholder="/var/www/html" :ui="{ base: 'font-mono' }" class="w-full" />
          </UFormField>
        </div>

        <UCollapsible :open="advancedOpen || jumpHostIncomplete" @update:open="(value) => (advancedOpen = value)">
          <button
            type="button"
            class="flex w-full items-center justify-between rounded-md border border-default px-3 py-2 text-left transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-primary max-md:min-h-11"
          >
            <div>
              <div class="text-sm font-medium text-highlighted">Advanced connection options</div>
              <div class="text-xs text-muted">Jump host and proxy settings</div>
            </div>
            <UIcon
              name="i-lucide-chevron-down"
              class="size-4 shrink-0 transition-transform"
              :class="advancedOpen || jumpHostIncomplete ? 'rotate-180' : ''"
            />
          </button>
          <template #content>
            <div class="flex flex-col gap-3 pt-3">
              <div class="flex items-center justify-between gap-3 rounded-md border border-default px-3 py-2">
                <div>
                  <div class="text-sm font-medium text-highlighted">Allow SSH agent forwarding</div>
                  <div class="text-xs text-muted">Only for servers you trust. Root users there can use your agent.</div>
                </div>
                <USwitch v-model="form.forwardAgent" aria-label="Allow SSH agent forwarding" />
              </div>

              <UFormField>
                <template #label>
                  <span class="inline-flex items-center gap-1">
                    <span>Terminal syntax highlighting</span>
                    <ProBadge />
                    <HelpTooltip tooltip-id="siteHighlightProfile" />
                  </span>
                </template>
                <USelect
                  v-model="highlightProfile"
                  :items="highlightProfileOptions"
                  aria-label="Terminal syntax highlighting"
                  class="w-full"
                />
              </UFormField>

              <div class="flex items-center justify-between rounded-md border border-default px-3 py-2">
                <div>
                  <div class="flex items-center gap-1 text-sm font-medium text-highlighted">
                    <span>Connect through a jump host</span>
                    <ProBadge />
                    <HelpTooltip tooltip-id="siteJumpHost" />
                  </div>
                  <div class="text-xs text-muted">Tunnels the connection through one or more bastion hosts first.</div>
                </div>
                <USwitch v-model="useJumpHost" aria-label="Connect through a jump host" />
              </div>
              <template v-if="useJumpHost">
                <JumpHostHopEditor
                  v-for="(hop, index) in jumpHops"
                  :key="hop.id"
                  :model-value="hop"
                  :index="index"
                  :total="jumpHops.length"
                  :has-password="savedHopFor(hop)?.hasPassword"
                  :has-passphrase="savedHopFor(hop)?.hasPassphrase"
                  :show-validation="showValidation"
                  @update:model-value="(v) => (jumpHops[index] = v)"
                  @remove="removeHop(index)"
                  @move-up="moveHop(index, -1)"
                  @move-down="moveHop(index, 1)"
                />
                <UButton color="neutral" variant="outline" icon="i-lucide-plus" class="self-start" @click="addHop">
                  Add hop
                </UButton>
              </template>

              <UFormField label="Proxy">
                <template #label>
                  <span class="inline-flex items-center gap-1">
                    <span id="site-form-proxy-label">Proxy</span>
                    <ProBadge />
                    <HelpTooltip tooltip-id="siteProxy" />
                  </span>
                </template>
                <div class="ferry-segmented-track" role="radiogroup" aria-labelledby="site-form-proxy-label">
                  <span
                    aria-hidden="true"
                    class="ferry-segmented-indicator"
                    :style="{ transform: `translate3d(calc(${proxyModeIndex} * 100%), 0, 0)` }"
                  />
                  <label
                    v-for="opt in proxyModeOptions"
                    :key="opt.value"
                    class="ferry-segmented-label max-md:min-h-11"
                    :data-checked="proxyMode === opt.value ? 'true' : 'false'"
                  >
                    <input
                      type="radio"
                      name="site-form-proxy-mode"
                      :value="opt.value"
                      :checked="proxyMode === opt.value"
                      class="sr-only"
                      @change="chooseProxyMode($event, opt.value)"
                    />
                    <span>{{ opt.label }}</span>
                  </label>
                </div>
              </UFormField>
              <template v-if="proxyMode === 'custom'">
                <URadioGroup
                  v-model="proxyType"
                  :items="proxyTypeOptions"
                  orientation="horizontal"
                  :ui="{ fieldset: 'flex-wrap gap-y-1.5' }"
                />
                <div class="flex flex-col gap-3 sm:flex-row">
                  <UFormField label="Proxy host" required :error="proxyHostError || undefined" class="flex-1">
                    <UInput
                      v-model="proxyHost"
                      placeholder="proxy.example.com"
                      class="w-full"
                      @input="dirty.proxyHost = true"
                      @blur="dirty.proxyHost && (touched.proxyHost = true)"
                    />
                  </UFormField>
                  <UFormField label="Port" required :error="proxyPortError || undefined" class="w-full sm:w-28" :ui="{ error: 'text-xs leading-tight' }">
                    <UInput
                      v-model.number="proxyPort"
                      type="number"
                      min="1"
                      max="65535"
                      class="w-full"
                      @input="dirty.proxyPort = true"
                      @blur="dirty.proxyPort && (touched.proxyPort = true)"
                    />
                  </UFormField>
                </div>
                <div class="flex flex-col gap-3 sm:flex-row">
                  <UFormField label="Username" class="flex-1">
                    <UInput v-model="proxyUsername" class="w-full" />
                  </UFormField>
                  <UFormField label="Password" class="flex-1">
                    <PasswordInput
                      v-model="proxyPassword"
                      label="proxy password"
                      :placeholder="proxyPasswordPlaceholder"
                      class="w-full"
                    />
                  </UFormField>
                </div>
              </template>
            </div>
          </template>
        </UCollapsible>
        </template>

        <div v-else class="flex flex-col gap-3">
          <div class="flex items-center justify-between gap-3">
            <div class="flex min-w-0 flex-1 items-center gap-1.5">
              <p class="text-xs text-muted">
                Define Local (-L) or Remote (-R) SSH port-forwarding rules for this site.
              </p>
              <HelpTooltip tooltip-id="siteTunnels" class="shrink-0" />
            </div>
            <UButton
              type="button"
              color="neutral"
              variant="outline"
              size="xs"
              icon="i-lucide-plus"
              class="shrink-0 whitespace-nowrap max-md:min-h-11 max-md:px-3"
              @click="addTunnelRule"
            >
              Add tunnel
            </UButton>
          </div>

          <div
            v-if="tunnelRules.length === 0"
            class="flex flex-col items-center justify-center gap-1.5 rounded-md border border-dashed border-default px-4 py-6 text-center"
          >
            <UIcon name="i-lucide-network" class="size-8 text-muted" />
            <p class="text-xs font-medium text-default">No tunnels configured</p>
            <p class="text-2xs text-muted">Add a rule to forward local or remote ports when connected.</p>
          </div>

          <div
            v-for="(rule, index) in tunnelRules"
            :key="rule.id"
            class="flex flex-col gap-2.5 rounded-md border border-default p-3"
          >
            <div class="flex items-center justify-between gap-2">
              <UInput
                v-model="rule.name"
                placeholder="Rule name (e.g. Postgres)"
                size="sm"
                class="flex-1"
              />
              <USelect
                v-model="rule.type"
                :items="tunnelTypeOptions"
                size="sm"
                class="w-32"
              />
              <UTooltip text="Remove tunnel rule">
                <UButton
                  type="button"
                  icon="i-lucide-trash-2"
                  color="error"
                  variant="ghost"
                  size="xs"
                  class="max-md:min-h-11 max-md:min-w-11 max-md:justify-center"
                  aria-label="Remove tunnel rule"
                  @click="removeTunnelRule(index)"
                />
              </UTooltip>
            </div>

            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div class="flex gap-2">
                <UFormField label="Bind host" class="flex-1">
                  <template #label>
                    <span class="inline-flex items-center gap-1">
                      <span>Bind host</span>
                      <HelpTooltip tooltip-id="tunnelBindHost" />
                    </span>
                  </template>
                  <UInput v-model="rule.bindHost" placeholder="127.0.0.1" size="sm" class="w-full" />
                </UFormField>
                <UFormField
                  label="Bind port"
                  required
                  :error="showValidation && !isValidPort(rule.bindPort) ? '1-65535' : undefined"
                  class="w-24"
                >
                  <UInput v-model.number="rule.bindPort" type="number" min="1" max="65535" size="sm" class="w-full" />
                </UFormField>
              </div>
              <div class="flex gap-2">
                <UFormField
                  label="Target host"
                  required
                  :error="showValidation && !rule.targetHost.trim() ? 'Required' : undefined"
                  class="flex-1"
                >
                  <template #label>
                    <span class="inline-flex items-center gap-1">
                      <span>Target host</span>
                      <HelpTooltip tooltip-id="tunnelTargetHost" />
                    </span>
                  </template>
                  <UInput v-model="rule.targetHost" placeholder="127.0.0.1" size="sm" class="w-full" />
                </UFormField>
                <UFormField
                  label="Target port"
                  required
                  :error="showValidation && !isValidPort(rule.targetPort) ? '1-65535' : undefined"
                  class="w-24"
                >
                  <UInput v-model.number="rule.targetPort" type="number" min="1" max="65535" size="sm" class="w-full" />
                </UFormField>
              </div>
            </div>

            <div class="flex items-center justify-between gap-2 pt-0.5">
              <div class="flex flex-wrap items-center gap-2">
                <USwitch v-model="rule.autoStart" :aria-label="`Auto-start ${rule.name || 'tunnel'}`" />
                <span class="text-xs text-muted">Auto-start when connected</span>
                <ProBadge />
                <span v-if="!license.isPro" class="text-2xs text-warning">Auto-start needs Ferry Pro</span>
                <HelpTooltip tooltip-id="tunnelAutoStart" />
              </div>
              <span
                v-if="isExposedHost(rule.bindHost)"
                class="inline-flex items-center gap-1 text-2xs text-warning"
              >
                <UIcon name="i-lucide-shield-alert" class="size-3.5 shrink-0" />
                Exposes port beyond localhost
              </span>
            </div>
          </div>
        </div>

        <UAlert v-if="error" role="alert" color="error" variant="soft" :title="error" />
      </form>
    </template>

    <template v-if="!generateKeyOpen" #footer>
      <UButton color="neutral" variant="outline" class="max-md:min-h-11" :disabled="saving" @click="requestClose">Cancel</UButton>
      <UButton
        color="neutral"
        variant="soft"
        icon="i-lucide-play"
        class="max-md:min-h-11"
        :loading="saving && savingAndConnect"
        :disabled="saving"
        @click="save(true)"
      >
        Save &amp; Connect
      </UButton>
      <UButton type="submit" form="ferry-site-form" class="max-md:min-h-11" :loading="saving && !savingAndConnect" :disabled="saving">
        {{ isEdit ? 'Save' : 'Add site' }}
      </UButton>
    </template>
  </UModal>
</template>
