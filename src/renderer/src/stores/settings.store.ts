import { defineStore } from 'pinia'
import { INVOKE_CHANNELS } from '@shared/contract'
import type { AppSettings, KnownHostEntry, ProxyConfig, ProxyInfo, TermsAcceptance } from '@shared/contract'
import { invoke } from '../api'
import { useCompanionStore } from './companion.store'
import { useUiStore } from './ui.store'
import { useMonitorStore } from './monitor.store'
import { useSessionsStore } from './sessions.store'
import { useTerminalHighlightStore } from './terminalHighlight.store'
import { useDockState } from '../composables/useDockState'
import { REVIEW_PROMPT_PREF_KEY, useReviewPromptStore } from './reviewPrompt.store'

interface SettingsState {
  bandwidthLimitKBps: number | null
  defaultProxy: ProxyInfo | undefined
  autoCheckUpdates: boolean
  historyRetentionDays: number | null
  termsAcceptance: TermsAcceptance | null
  loaded: boolean
  loadError: string | null
  inFlightFetch: Promise<void> | null
}

/** Small app-wide settings persisted by the main process (`AppSettingsStore`) — the transfer bandwidth cap, the default proxy, update, retention, and legal settings. */
export const useSettingsStore = defineStore('settings', {
  state: (): SettingsState => ({
    bandwidthLimitKBps: null,
    defaultProxy: undefined,
    autoCheckUpdates: true,
    historyRetentionDays: 90,
    termsAcceptance: null,
    loaded: false,
    loadError: null,
    inFlightFetch: null
  }),

  actions: {
    async fetch(force = false): Promise<void> {
      if (this.inFlightFetch) {
        if (!force) {
          return this.inFlightFetch
        }
        await this.inFlightFetch.catch(() => {})
      }
      this.loadError = null
      this.inFlightFetch = (async () => {
        try {
          const settings = await invoke<AppSettings>(INVOKE_CHANNELS.settingsGet)
          if (!settings) return
          this.bandwidthLimitKBps = settings.bandwidthLimitKBps
          this.defaultProxy = settings.defaultProxy
          this.autoCheckUpdates = settings.autoCheckUpdates ?? true
          this.historyRetentionDays = settings.historyRetentionDays === undefined ? 90 : settings.historyRetentionDays
          this.termsAcceptance = settings.termsAcceptance ?? null
          if (!this.loaded) {
            const prefs = settings.uiPrefs ?? {}
            useUiStore().hydrateFromPrefs(prefs)
            useCompanionStore().hydrateFromPrefs(prefs)
            useDockState().reloadCollapsed()
            useMonitorStore().reloadIntervalMs()
            useSessionsStore().reloadRecentQuickConnects()
            void useTerminalHighlightStore().load()
            try {
              useReviewPromptStore().hydrateAndRecordLaunch(prefs[REVIEW_PROMPT_PREF_KEY])
            } catch {
            }
          }
          this.loaded = true
          this.loadError = null
        } catch (err) {
          this.loadError = err instanceof Error ? err.message : String(err)
          throw err
        } finally {
          this.inFlightFetch = null
        }
      })()
      return this.inFlightFetch
    },

    async setBandwidthLimitKBps(limit: number | null): Promise<void> {
      await invoke<void>(INVOKE_CHANNELS.settingsSetBandwidthLimit, limit)
      this.bandwidthLimitKBps = limit
    },

    /** `null` clears the default proxy. */
    async setDefaultProxy(proxy: ProxyConfig | null): Promise<void> {
      await invoke<void>(INVOKE_CHANNELS.settingsSetDefaultProxy, proxy)
      await this.fetch(true)
    },

    async setAutoCheckUpdates(enabled: boolean): Promise<void> {
      await invoke<void>(INVOKE_CHANNELS.settingsSetAutoCheckUpdates, enabled)
      this.autoCheckUpdates = enabled
    },

    async setHistoryRetentionDays(days: number | null): Promise<void> {
      await invoke<void>(INVOKE_CHANNELS.settingsSetHistoryRetention, days)
      this.historyRetentionDays = days
    },

    async acceptTerms(version: string): Promise<TermsAcceptance> {
      const record = await invoke<TermsAcceptance>(INVOKE_CHANNELS.settingsAcceptTerms, version)
      this.termsAcceptance = record
      return record
    },

    async listKnownHosts(): Promise<KnownHostEntry[]> {
      return invoke<KnownHostEntry[]>(INVOKE_CHANNELS.knownHostsList)
    },

    async forgetKnownHost(hostPort: string): Promise<void> {
      await invoke<void>(INVOKE_CHANNELS.knownHostsForget, hostPort)
    },

    async clearKnownHosts(): Promise<void> {
      await invoke<void>(INVOKE_CHANNELS.knownHostsClear)
    },

    async exportUserData(): Promise<string> {
      return invoke<string>(INVOKE_CHANNELS.privacyExportData)
    },

    async deleteAllLocalData(): Promise<void> {
      await invoke<void>(INVOKE_CHANNELS.privacyDeleteAllData)
      localStorage.clear()
      useUiStore().resetGlassUi()
      useCompanionStore().reset()
      useTerminalHighlightStore().reset()
      try {
        useReviewPromptStore().reset()
      } catch {
      }
      await this.fetch()
    }
  }
})
