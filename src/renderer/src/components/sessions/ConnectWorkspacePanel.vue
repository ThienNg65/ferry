<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { INVOKE_CHANNELS } from '@shared/contract'
import type { AppVersionResult, AuthMethod, QuickConnectInput, Site } from '@shared/contract'
import { invoke } from '../../api'
import { useSessionsStore, type RecentQuickConnect } from '../../stores/sessions.store'
import { useSitesStore } from '../../stores/sites.store'
import { useSettingsStore } from '../../stores/settings.store'
import { useUiStore } from '../../stores/ui.store'
import { useNotify } from '../../composables/useNotify'
import PasswordInput from '../shell/PasswordInput.vue'
import SiteDetailsPanel from './SiteDetailsPanel.vue'
import { useMagneticHover } from '../../composables/useMagneticHover'
import { usePointerSpotlight } from '../../composables/usePointerSpotlight'
import ReconnectBanner from './ReconnectBanner.vue'
import HelpTooltip from '../shell/HelpTooltip.vue'
import UCheckbox from '@nuxt/ui/components/Checkbox.vue'

const props = withDefaults(
  defineProps<{
    selectedSite: Site | null
    duplicatingId?: string | null
    showBackButton?: boolean
    showVersionFooter?: boolean
    showBanner?: boolean
    equalHeight?: boolean
    headingTag?: 'h1' | 'h2'
  }>(),
  {
    duplicatingId: null,
    showBackButton: false,
    showVersionFooter: true,
    showBanner: true,
    equalHeight: false,
    headingTag: 'h2'
  }
)

const connectMagnetic = useMagneticHover()
const spotlight = usePointerSpotlight()

const emit = defineEmits<{
  closeDetails: []
  backToSites: []
  editSite: [site: Site]
  duplicateSite: [site: Site]
  deleteSite: [site: Site]
  connectSite: [site: Site, options?: { newTabIfBusy?: boolean; forceNewTab?: boolean }]
  disconnectSite: [site: Site]
}>()

const sessions = useSessionsStore()
const sites = useSitesStore()
const settings = useSettingsStore()
const ui = useUiStore()
const notify = useNotify()
const version = ref('')
const bypassDefaultProxy = ref(false)
const savingQuickSite = ref(false)

onMounted(() => {
  void settings.fetch()
  void invoke<AppVersionResult>(INVOKE_CHANNELS.systemGetAppVersion)
    .then((result) => {
      version.value = result?.version ?? ''
    })
    .catch(() => {})
})

const form = reactive<QuickConnectInput>({
  name: 'Quick Connect',
  host: '',
  port: 22,
  username: '',
  authMethod: 'password',
  password: '',
  privateKeyPath: '',
  passphrase: ''
})
const quickAuthOptions: { label: string; value: AuthMethod }[] = [
  { label: 'Password', value: 'password' },
  { label: 'Private key', value: 'privateKey' },
  { label: 'SSH agent', value: 'agent' }
]
const authMethodIndex = computed(() => {
  const idx = quickAuthOptions.findIndex((o) => o.value === form.authMethod)
  return idx >= 0 ? idx : 0
})
const portInput = ref(String(form.port))
const savePassword = ref(false)
type InputFieldRef = { inputRef?: HTMLInputElement; $el?: HTMLElement }
const quickHostInput = ref<InputFieldRef | null>(null)
const quickPortInput = ref<InputFieldRef | null>(null)
const quickUsernameInput = ref<InputFieldRef | null>(null)
const quickPrivateKeyInput = ref<InputFieldRef | null>(null)
const quickPasswordInput = ref<InputFieldRef | null>(null)
const quickSubmitted = ref(false)
const quickTouched = reactive({ host: false, port: false, username: false, privateKeyPath: false })
let pendingFocusQuickPassword = false

function focusFieldRef(fieldRef: InputFieldRef | null): void {
  const target =
    fieldRef?.inputRef ??
    (fieldRef?.$el instanceof HTMLInputElement ? fieldRef.$el : fieldRef?.$el?.querySelector('input'))
  target?.focus()
}

const recentQuickMenuItems = computed(() =>
  sessions.recentQuickConnects.map((entry) => ({
    label: `${entry.username}@${entry.host}:${entry.port}`,
    icon: entry.authMethod === 'privateKey' ? 'i-lucide-key-round' : entry.authMethod === 'agent' ? 'i-lucide-shield-check' : 'i-lucide-terminal',
    onSelect: () => applyRecentQuickConnect(entry)
  }))
)

function applyRecentQuickConnect(entry: RecentQuickConnect): void {
  form.host = entry.host
  form.port = entry.port
  portInput.value = String(entry.port)
  form.username = entry.username
  form.authMethod = entry.authMethod
  form.privateKeyPath = entry.privateKeyPath ?? ''
  form.password = ''
  form.passphrase = ''
  bypassDefaultProxy.value = entry.proxyMode === 'none'
  quickSubmitted.value = false
  pendingFocusQuickPassword = entry.authMethod === 'password'
}

function onRecentMenuCloseAutoFocus(event: Event): void {
  if (!pendingFocusQuickPassword) return
  pendingFocusQuickPassword = false
  event.preventDefault()
  void nextTick(() => focusFieldRef(quickPasswordInput.value))
}

async function browseQuickKey(): Promise<void> {
  const picked = await invoke<string | null>(INVOKE_CHANNELS.dialogPickFile)
  if (picked) {
    form.privateKeyPath = picked
  } else if (!(window as { NL_ARGS?: unknown }).NL_ARGS) {
    notify.error('Native picker unavailable', 'Type or paste the private key path in browser mode.', { transient: true })
  }
}

const parsedPort = computed(() => {
  const trimmed = portInput.value.trim()
  if (!/^\d+$/.test(trimmed)) return NaN
  return Number(trimmed)
})

const isPortValid = computed(() => {
  const port = parsedPort.value
  return Number.isInteger(port) && port >= 1 && port <= 65535
})

watch(portInput, (val) => {
  const trimmed = val.trim()
  if (/^\d+$/.test(trimmed)) {
    form.port = Number(trimmed)
  }
})
const hostError = computed(() =>
  (quickTouched.host || quickSubmitted.value) && !form.host.trim() ? 'Host is required' : ''
)
const usernameError = computed(() =>
  (quickTouched.username || quickSubmitted.value) && !form.username.trim() ? 'Username is required' : ''
)
const privateKeyError = computed(() =>
  form.authMethod === 'privateKey' &&
  (quickTouched.privateKeyPath || quickSubmitted.value) &&
  !(form.privateKeyPath ?? '').trim()
    ? 'Private key file is required'
    : ''
)
const portError = computed(() => {
  if (!quickTouched.port && !quickSubmitted.value) return ''
  return isPortValid.value ? '' : 'Port must be between 1 and 65535'
})

const canQuickConnect = computed(() => {
  return (
    form.host.trim().length > 0 &&
    form.username.trim().length > 0 &&
    isPortValid.value &&
    (form.authMethod !== 'privateKey' || (form.privateKeyPath ?? '').trim().length > 0)
  )
})

function focusFirstInvalidField(): void {
  if (hostError.value) focusFieldRef(quickHostInput.value)
  else if (portError.value) focusFieldRef(quickPortInput.value)
  else if (usernameError.value) focusFieldRef(quickUsernameInput.value)
  else if (privateKeyError.value) focusFieldRef(quickPrivateKeyInput.value)
}

async function onSaveQuickAsSite(): Promise<void> {
  quickSubmitted.value = true
  if (!canQuickConnect.value || savingQuickSite.value) {
    if (!canQuickConnect.value) focusFirstInvalidField()
    return
  }
  savingQuickSite.value = true
  try {
    await sites.createSite({
      ...form,
      host: form.host.trim(),
      username: form.username.trim(),
      name: `${form.username.trim()}@${form.host.trim()}`,
      password: savePassword.value && form.authMethod === 'password' ? form.password : undefined,
      passphrase: undefined,
      privateKeyPath: form.authMethod === 'privateKey' ? form.privateKeyPath?.trim() || undefined : undefined,
      proxyMode: bypassDefaultProxy.value ? 'none' : 'inherit'
    })
    notify.success('Site saved', `${form.username.trim()}@${form.host.trim()}`)
  } catch (e) {
    notify.error('Could not save site', e instanceof Error ? e.message : String(e))
  } finally {
    savingQuickSite.value = false
  }
}

const activeTabSite = computed<Site | null>(() => {
  const siteId = sessions.activeTab?.siteId
  if (!siteId) return null
  return sites.sites.find((s) => s.id === siteId) ?? null
})

const activeTabQuickConnect = computed(() => {
  if (activeTabSite.value) return null
  return sessions.activeTab?.quickConnectInput ?? null
})

const showQuickConnectBanner = computed(() =>
  Boolean(
    activeTabQuickConnect.value &&
      (sessions.status === 'disconnected' || (sessions.status === 'error' && sessions.activeTab.hadConnected))
  )
)

function prefillQuickConnect(qc: NonNullable<typeof activeTabQuickConnect.value>): void {
  form.host = qc.host
  form.port = qc.port
  portInput.value = String(qc.port)
  form.username = qc.username
  form.authMethod = qc.authMethod
  form.privateKeyPath = qc.privateKeyPath ?? ''
  form.password = ''
  form.passphrase = ''
  bypassDefaultProxy.value = qc.proxyMode === 'none'
  void nextTick(() => {
    if (qc.authMethod === 'password') focusFieldRef(quickPasswordInput.value)
    else focusFieldRef(quickHostInput.value)
  })
}

function editQuickConnectFromBanner(): void {
  if (activeTabQuickConnect.value) prefillQuickConnect(activeTabQuickConnect.value)
}

watch(
  () => [sessions.activeTabId, sessions.status] as const,
  ([tabId, status], prev) => {
    if (prev && prev[0] === tabId && status === 'error') return
    if ((status === null || (status === 'error' && !sessions.activeTab.hadConnected)) && activeTabQuickConnect.value) {
      prefillQuickConnect(activeTabQuickConnect.value)
    }
  },
  { immediate: true }
)

watch(
  () => form.authMethod,
  () => {
    sessions.clearQuickConnectError(sessions.activeTabId)
  }
)

async function onConnect(): Promise<void> {
  quickSubmitted.value = true
  if (!canQuickConnect.value || sessions.connecting) {
    if (!canQuickConnect.value) focusFirstInvalidField()
    return
  }
  try {
    await sessions.connect({
      ...form,
      host: form.host.trim(),
      username: form.username.trim(),
      privateKeyPath: form.authMethod === 'privateKey' ? form.privateKeyPath?.trim() || undefined : undefined,
      proxyMode: bypassDefaultProxy.value ? 'none' : 'inherit'
    })
  } catch {
    // Surfaced via sessions.status/statusMessage.
  }
}

function isSiteOpenInTab(siteId: string): boolean {
  return sessions.tabs.some((t) => t.siteId === siteId && t.status === 'connected')
}

function isSiteConnecting(siteId: string): boolean {
  return sessions.tabs.some((t) => t.siteId === siteId && t.connecting)
}

function focusHostInput(): void {
  void nextTick(() => focusFieldRef(quickHostInput.value))
}

defineExpose({ focusHostInput, editQuickConnectFromBanner })
</script>

<template>
  <div class="flex flex-col gap-4" :class="equalHeight ? 'h-full' : ''">
    <div v-if="showBackButton" class="flex items-center">
      <UButton
        icon="i-lucide-arrow-left"
        label="Back to Sites"
        size="sm"
        color="neutral"
        variant="ghost"
        class="ferry-pressable min-h-11"
        @click="emit('backToSites')"
      />
    </div>

    <Transition name="slide-down">
      <ReconnectBanner
        v-if="showBanner"
        @connect-site="(site) => emit('connectSite', site)"
        @edit-quick-connect="editQuickConnectFromBanner"
      />
    </Transition>

    <div class="ferry-pane-swap relative flex flex-col" :class="equalHeight ? 'flex-1' : ''">
      <Transition name="surface-settle">
        <section v-if="selectedSite" :key="`site-details-${selectedSite.id}`" aria-labelledby="connect-panel-heading" :class="equalHeight ? 'flex-1' : ''">
          <SiteDetailsPanel
            :class="['ferry-panel', 'ferry-panel-soft', equalHeight ? 'h-full' : '']"
            :site="selectedSite"
            :connected="isSiteOpenInTab(selectedSite.id)"
            :connecting="isSiteConnecting(selectedSite.id)"
            :busy="sessions.connecting"
            :duplicating="duplicatingId === selectedSite.id"
            :close-label="showBackButton ? 'Back to Sites' : 'Back to Quick Connect'"
            :equal-height="equalHeight"
            :heading-tag="headingTag"
            @connect="emit('connectSite', selectedSite)"
            @connect-new-tab="emit('connectSite', selectedSite, { forceNewTab: true })"
            @disconnect="emit('disconnectSite', selectedSite)"
            @edit="emit('editSite', selectedSite)"
            @duplicate="emit('duplicateSite', selectedSite)"
            @delete="emit('deleteSite', selectedSite)"
            @close="emit('closeDetails')"
          />
        </section>
        <section v-else key="quick-connect" aria-labelledby="connect-panel-heading" :class="equalHeight ? 'flex-1' : ''">
          <UCard
            v-bind="spotlight.handlers"
            :class="['ferry-panel', 'ferry-panel-soft', 'ferry-spotlight', equalHeight ? 'h-full' : '']"
            :ui="equalHeight ? { root: 'h-full flex flex-col', body: 'flex-1' } : undefined"
          >
            <template #header>
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-1.5">
                  <component :is="headingTag" id="connect-panel-heading" class="text-base font-semibold tracking-[-0.015em] text-highlighted">Quick Connect</component>
                  <HelpTooltip tooltip-id="quickConnect" />
                </div>
                <UDropdownMenu
                  v-if="sessions.recentQuickConnects.length > 0"
                  :items="recentQuickMenuItems"
                  :content="{ onCloseAutoFocus: onRecentMenuCloseAutoFocus }"
                >
                  <UButton
                    label="Recent"
                    icon="i-lucide-clock"
                    trailing-icon="i-lucide-chevron-down"
                    size="sm"
                    color="neutral"
                    variant="ghost"
                    class="ferry-pressable max-md:min-h-11"
                  />
                </UDropdownMenu>
              </div>
            </template>

          <form id="ferry-quick-connect-form" aria-labelledby="connect-panel-heading" novalidate class="flex flex-col gap-3.5" @submit.prevent="onConnect">
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_6.5rem]">
              <UFormField label="Host" required :error="hostError || undefined">
                <UInput
                  ref="quickHostInput"
                  v-model="form.host"
                  placeholder="example.com"
                  autocomplete="off"
                  autocorrect="off"
                  autocapitalize="none"
                  spellcheck="false"
                  enterkeyhint="next"
                  :ui="{ base: 'font-mono' }"
                  class="w-full"
                  @blur="quickTouched.host = true"
                />
              </UFormField>
              <UFormField label="Port" required :error="portError || undefined" :ui="{ error: 'text-xs leading-tight' }">
                <UInput
                  ref="quickPortInput"
                  v-model="portInput"
                  type="text"
                  inputmode="numeric"
                  autocomplete="off"
                  enterkeyhint="next"
                  :ui="{ base: 'font-mono tabular-nums' }"
                  class="w-full"
                  @blur="quickTouched.port = true"
                />
              </UFormField>
            </div>
            <UFormField label="Username" required :error="usernameError || undefined">
              <UInput
                ref="quickUsernameInput"
                v-model="form.username"
                placeholder="e.g. root"
                autocomplete="username"
                autocorrect="off"
                autocapitalize="none"
                spellcheck="false"
                enterkeyhint="next"
                class="w-full"
                @blur="quickTouched.username = true"
              />
            </UFormField>
            <UFormField>
              <template #label>
                <span id="quick-auth-label" class="inline-flex items-center gap-1">
                  <span>Authentication</span>
                  <HelpTooltip tooltip-id="siteAuthMethod" />
                </span>
              </template>
              <div class="ferry-segmented-track" role="radiogroup" aria-labelledby="quick-auth-label">
                <span
                  aria-hidden="true"
                  class="ferry-segmented-indicator"
                  :style="{ transform: `translate3d(calc(${authMethodIndex} * 100%), 0, 0)` }"
                />
                <label
                  v-for="opt in quickAuthOptions"
                  :key="opt.value"
                  class="ferry-segmented-label"
                  :data-checked="form.authMethod === opt.value ? 'true' : 'false'"
                >
                  <input
                    type="radio"
                    name="quick-auth-method"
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
              <PasswordInput ref="quickPasswordInput" v-model="form.password" label="password" class="w-full" />
            </UFormField>
            <template v-else-if="form.authMethod === 'privateKey'">
              <UFormField label="Private key file" required :error="privateKeyError || undefined">
                <div class="flex flex-col gap-2 sm:flex-row">
                  <UInput
                    ref="quickPrivateKeyInput"
                    v-model="form.privateKeyPath"
                    placeholder="Path to private key"
                    autocorrect="off"
                    autocapitalize="none"
                    spellcheck="false"
                    :ui="{ base: 'font-mono' }"
                    class="w-full flex-1"
                    @blur="quickTouched.privateKeyPath = true"
                  />
                  <UButton class="ferry-pressable" color="neutral" variant="outline" aria-label="Browse private key file" @click="browseQuickKey">
                    Browse
                  </UButton>
                </div>
              </UFormField>
              <UFormField label="Passphrase">
                <PasswordInput v-model="form.passphrase" label="passphrase" placeholder="Optional" class="w-full" />
              </UFormField>
            </template>
            <Transition name="slide-down">
              <UCheckbox
                v-if="form.authMethod === 'password' && Boolean(form.password)"
                v-model="savePassword"
                label="Also save the password when saving as a site"
              />
            </Transition>
            <UCheckbox
              v-if="settings.defaultProxy"
              v-model="bypassDefaultProxy"
              label="Bypass default proxy for this connection"
            />

            <UAlert
              v-if="sessions.status === 'error' && !activeTabSite && !showQuickConnectBanner"
              role="alert"
              color="error"
              variant="soft"
              :title="sessions.statusMessage ?? 'Connection failed'"
              :ui="{ title: 'break-words [overflow-wrap:anywhere]', description: 'break-words [overflow-wrap:anywhere]' }"
            />
          </form>

          <template #footer>
            <div class="flex flex-wrap gap-2">
              <UButton
                type="submit"
                form="ferry-quick-connect-form"
                class="ferry-pressable ferry-magnetic flex-1 justify-center max-md:min-h-11" v-bind="connectMagnetic.handlers"
                :disabled="sessions.connecting"
                :loading="sessions.connecting"
                :aria-busy="sessions.connecting || undefined"
              >
                Connect
              </UButton>
              <UButton
                color="neutral"
                variant="outline"
                icon="i-lucide-save"
                class="ferry-pressable max-md:min-h-11"
                :loading="savingQuickSite"
                :disabled="savingQuickSite"
                :aria-busy="savingQuickSite || undefined"
                @click="onSaveQuickAsSite"
              >
                Save as site
              </UButton>
            </div>
          </template>
        </UCard>
      </section>
      </Transition>
    </div>

    <p v-if="showVersionFooter && version" class="text-center font-mono text-2xs tabular-nums text-muted">Ferry v{{ version }}</p>
  </div>
</template>
