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
import UCheckbox from '@nuxt/ui/components/Checkbox.vue'

const props = withDefaults(
  defineProps<{
    selectedSite: Site | null
    duplicatingId?: string | null
    showBackButton?: boolean
    showVersionFooter?: boolean
  }>(),
  {
    duplicatingId: null,
    showBackButton: false,
    showVersionFooter: true
  }
)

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
const savePassword = ref(false)
const quickHostInput = ref<{ inputRef?: HTMLInputElement } | null>(null)
const quickPasswordInput = ref<{ inputRef?: HTMLInputElement } | null>(null)
const quickSubmitted = ref(false)
const quickTouched = reactive({ host: false, port: false, username: false, privateKeyPath: false })
let pendingFocusQuickPassword = false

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
  void nextTick(() => quickPasswordInput.value?.inputRef?.focus())
}

async function browseQuickKey(): Promise<void> {
  const picked = await invoke<string | null>(INVOKE_CHANNELS.dialogPickFile)
  if (picked) {
    form.privateKeyPath = picked
  } else if (!(window as { NL_ARGS?: unknown }).NL_ARGS) {
    notify.error('Native picker unavailable', 'Type or paste the private key path in browser mode.')
  }
}

const isPortValid = computed(() => {
  const port = Number(form.port)
  return Number.isInteger(port) && port >= 1 && port <= 65535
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

async function onSaveQuickAsSite(): Promise<void> {
  quickSubmitted.value = true
  if (!canQuickConnect.value || savingQuickSite.value) return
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
  form.username = qc.username
  form.authMethod = qc.authMethod
  form.privateKeyPath = qc.privateKeyPath ?? ''
  form.password = ''
  form.passphrase = ''
  bypassDefaultProxy.value = qc.proxyMode === 'none'
  void nextTick(() => {
    if (qc.authMethod === 'password') quickPasswordInput.value?.inputRef?.focus()
    else quickHostInput.value?.inputRef?.focus()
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

async function onReconnectQuickConnect(): Promise<void> {
  try {
    await sessions.reconnectTab(sessions.activeTabId)
  } catch {
    // Surfaced via sessions.status/statusMessage.
  }
}

async function onConnect(): Promise<void> {
  quickSubmitted.value = true
  if (!canQuickConnect.value || sessions.connecting) return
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

function siteIcon(site: Site): string {
  if (site.jumpHosts && site.jumpHosts.length > 0) return 'i-lucide-waypoints'
  if (site.authMethod === 'privateKey') return 'i-lucide-key-round'
  if (site.authMethod === 'agent') return 'i-lucide-shield-check'
  return 'i-lucide-server'
}

function isSiteOpenInTab(siteId: string): boolean {
  return sessions.tabs.some((t) => t.siteId === siteId && t.status === 'connected')
}

function isSiteConnecting(siteId: string): boolean {
  return sessions.tabs.some((t) => t.siteId === siteId && t.connecting)
}

function focusHostInput(): void {
  void nextTick(() => quickHostInput.value?.inputRef?.focus())
}

defineExpose({ focusHostInput })
</script>

<template>
  <div class="flex flex-col gap-4">
    <div v-if="showBackButton" class="flex items-center">
      <UButton
        icon="i-lucide-arrow-left"
        label="Back to Sites"
        size="sm"
        color="neutral"
        variant="ghost"
        class="min-h-11"
        @click="emit('backToSites')"
      />
    </div>

    <UCard
      v-if="activeTabSite || showQuickConnectBanner"
      :class="ui.glassUiEnabled ? 'ferry-glass-card border-primary/40' : 'border-primary/40 bg-primary/5'"
    >
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div class="flex min-w-0 items-center gap-3">
          <UIcon name="i-lucide-plug-zap" class="size-5 shrink-0 text-primary" />
          <div class="min-w-0">
            <div class="truncate text-sm font-medium text-highlighted">
              {{
                sessions.status === 'error'
                  ? sessions.activeTab.hadConnected
                    ? 'Connection lost:'
                    : 'Connection failed:'
                  : sessions.status === 'disconnected'
                    ? 'Disconnected:'
                    : 'Tab site:'
              }}
              {{ activeTabSite ? activeTabSite.name : (sessions.activeTab.label || activeTabQuickConnect?.host) }}
            </div>
            <div class="break-words [overflow-wrap:anywhere] text-xs text-muted">
              <template v-if="activeTabSite">
                {{ activeTabSite.username }}@{{ activeTabSite.host }}:{{ activeTabSite.port }}
              </template>
              <template v-else-if="activeTabQuickConnect">
                {{ activeTabQuickConnect.username }}@{{ activeTabQuickConnect.host }}:{{ activeTabQuickConnect.port }}
              </template>
              <span v-if="sessions.statusMessage" role="alert" class="text-error">: {{ sessions.statusMessage }}</span>
            </div>
          </div>
        </div>
        <div class="flex shrink-0 flex-wrap items-center gap-2">
          <template v-if="activeTabSite">
            <UButton
              v-if="sessions.restoredSiteTabs.length > 1"
              icon="i-lucide-plug-zap"
              size="sm"
              color="neutral"
              variant="outline"
              :disabled="sessions.connecting"
              @click="sessions.reconnectAll()"
            >
              Reconnect all ({{ sessions.restoredSiteTabs.length }})
            </UButton>
            <UButton
              icon="i-lucide-play"
              size="sm"
              :loading="sessions.connecting"
              :aria-busy="sessions.connecting || undefined"
              @click="emit('connectSite', activeTabSite)"
            >
              {{ sessions.status === 'error' || sessions.status === 'disconnected' ? 'Reconnect' : 'Connect' }}
            </UButton>
          </template>
          <template v-else>
            <UButton
              icon="i-lucide-pencil"
              size="sm"
              color="neutral"
              variant="outline"
              :disabled="sessions.connecting"
              @click="editQuickConnectFromBanner"
            >
              Edit Quick Connect
            </UButton>
            <UButton
              icon="i-lucide-play"
              size="sm"
              :loading="sessions.connecting"
              :aria-busy="sessions.connecting || undefined"
              @click="onReconnectQuickConnect"
            >
              Reconnect
            </UButton>
          </template>
        </div>
      </div>
    </UCard>

    <Transition name="slide-up" mode="out-in">
      <section v-if="selectedSite" :key="selectedSite.id" aria-labelledby="connect-panel-heading">
        <SiteDetailsPanel
          :class="ui.glassUiEnabled ? 'ferry-glass-card' : ''"
          :site="selectedSite"
          :icon="siteIcon(selectedSite)"
          :connected="isSiteOpenInTab(selectedSite.id)"
          :connecting="isSiteConnecting(selectedSite.id)"
          :busy="sessions.connecting"
          :duplicating="duplicatingId === selectedSite.id"
          @connect="emit('connectSite', selectedSite)"
          @connect-new-tab="emit('connectSite', selectedSite, { forceNewTab: true })"
          @disconnect="emit('disconnectSite', selectedSite)"
          @edit="emit('editSite', selectedSite)"
          @duplicate="emit('duplicateSite', selectedSite)"
          @delete="emit('deleteSite', selectedSite)"
          @close="emit('closeDetails')"
        />
      </section>
      <section v-else key="quick-connect" aria-labelledby="connect-panel-heading">
        <UCard :class="ui.glassUiEnabled ? 'ferry-glass-card' : ''">
          <template #header>
            <div class="flex items-center justify-between gap-2">
              <h2 id="connect-panel-heading" class="text-base font-medium text-highlighted">Quick Connect</h2>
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
                />
              </UDropdownMenu>
            </div>
          </template>

          <form id="ferry-quick-connect-form" class="flex flex-col gap-3" @submit.prevent="onConnect">
            <div class="flex flex-col gap-3 sm:flex-row">
              <UFormField label="Host" required :error="hostError || undefined" class="flex-1">
                <UInput
                  ref="quickHostInput"
                  v-model="form.host"
                  placeholder="example.com"
                  class="w-full"
                  @blur="quickTouched.host = true"
                />
              </UFormField>
              <UFormField label="Port" required :error="portError || undefined" class="w-full sm:w-28" :ui="{ error: 'text-xs leading-tight' }">
                <UInput
                  v-model.number="form.port"
                  type="number"
                  min="1"
                  max="65535"
                  class="w-full"
                  @blur="quickTouched.port = true"
                />
              </UFormField>
            </div>
            <UFormField label="Username" required :error="usernameError || undefined">
              <UInput
                v-model="form.username"
                placeholder="e.g. root"
                class="w-full"
                @blur="quickTouched.username = true"
              />
            </UFormField>
            <UFormField label="Authentication">
              <URadioGroup
                v-model="form.authMethod"
                :items="quickAuthOptions"
                orientation="horizontal"
                :ui="{ fieldset: 'flex-wrap gap-y-1.5' }"
              />
            </UFormField>
            <UFormField v-if="form.authMethod === 'password'" label="Password">
              <PasswordInput ref="quickPasswordInput" v-model="form.password" label="password" class="w-full" />
            </UFormField>
            <template v-else-if="form.authMethod === 'privateKey'">
              <UFormField label="Private key file" required :error="privateKeyError || undefined">
                <div class="flex flex-col gap-2 sm:flex-row">
                  <UInput
                    v-model="form.privateKeyPath"
                    placeholder="Path to private key"
                    class="w-full flex-1"
                    @blur="quickTouched.privateKeyPath = true"
                  />
                  <UButton color="neutral" variant="outline" aria-label="Browse private key file" @click="browseQuickKey">
                    Browse
                  </UButton>
                </div>
              </UFormField>
              <UFormField label="Passphrase">
                <PasswordInput v-model="form.passphrase" label="passphrase" placeholder="Optional" class="w-full" />
              </UFormField>
            </template>
            <UCheckbox
              v-if="form.authMethod === 'password'"
              v-model="savePassword"
              :disabled="!form.password"
              label="Also save the password when saving as a site"
            />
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
                class="flex-1 justify-center"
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

    <p v-if="showVersionFooter && version" class="text-center text-xs text-muted">Ferry v{{ version }}</p>
  </div>
</template>
