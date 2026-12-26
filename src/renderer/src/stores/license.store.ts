import { defineStore } from 'pinia'
import { EVENT_CHANNELS, INVOKE_CHANNELS, type LicenseDeactivateResult, type LicenseStatus } from '@shared/contract'
import { FREE_MAX_AI_CHATS_PER_DAY, type ProFeatureId } from '@shared/license'
import { invoke, onEvent } from '../api'

export function localCalendarDay(now = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function effectiveAiChatsUsedToday(status: LicenseStatus, now = new Date()): number {
  if (status.aiChatsDay && status.aiChatsDay !== localCalendarDay(now)) {
    return 0
  }
  const used = status.aiChatsUsedToday
  return typeof used === 'number' && Number.isFinite(used) && used >= 0 ? Math.trunc(used) : 0
}

const FREE_STATUS: LicenseStatus = {
  tier: 'free',
  isPro: false,
  source: 'none',
  trialActive: false,
  trialDaysLeft: null,
  trialExpiresAt: null,
  trialUsed: false,
  updatesUntil: null,
  maskedKey: null,
  machineHash: '',
  storeBuild: false,
  aiChatsUsedToday: 0,
  aiChatsDailyLimit: FREE_MAX_AI_CHATS_PER_DAY
}

export const useLicenseStore = defineStore('license', {
  state: () => ({
    status: { ...FREE_STATUS } as LicenseStatus,
    loaded: false,
    unsubscribe: null as (() => void) | null
  }),

  getters: {
    isPro: (state) => state.status.isPro,
    storeBuild: (state) => state.status.storeBuild === true,
    tierLabel: (state): string =>
      state.status.tier === 'trial'
        ? `Pro Trial${state.status.trialDaysLeft ? ` · ${state.status.trialDaysLeft}d left` : ''}`
        : state.status.tier === 'personal'
          ? 'Pro Personal'
          : state.status.tier === 'commercial'
            ? 'Pro Commercial'
            : 'Free'
  },

  actions: {
    async load(): Promise<void> {
      try {
        const next = await invoke<LicenseStatus | undefined>(INVOKE_CHANNELS.licenseGetStatus)
        if (next && typeof next.isPro === 'boolean') this.status = next
      } catch {
      }
      this.loaded = true
      void import('./terminalStreams.store').then((m) => m.useTerminalStreamsStore().syncAllHighlighters()).catch(() => {})
    },

    subscribe(): void {
      if (this.unsubscribe) return
      this.unsubscribe = onEvent<LicenseStatus>(EVENT_CHANNELS.licenseStatusChanged, (s) => {
        this.status = s
        void import('./terminalStreams.store').then((m) => m.useTerminalStreamsStore().syncAllHighlighters()).catch(() => {})
      })
    },

    async startTrial(email: string): Promise<void> {
      this.status = await invoke<LicenseStatus>(INVOKE_CHANNELS.licenseStartTrial, { email })
      void import('./terminalStreams.store').then((m) => m.useTerminalStreamsStore().syncAllHighlighters()).catch(() => {})
    },

    async activate(licenseKey: string): Promise<void> {
      this.status = await invoke<LicenseStatus>(INVOKE_CHANNELS.licenseActivate, { licenseKey })
      void import('./terminalStreams.store').then((m) => m.useTerminalStreamsStore().syncAllHighlighters()).catch(() => {})
    },

    async importOfflineToken(token: string): Promise<void> {
      this.status = await invoke<LicenseStatus>(INVOKE_CHANNELS.licenseImportToken, { token })
      void import('./terminalStreams.store').then((m) => m.useTerminalStreamsStore().syncAllHighlighters()).catch(() => {})
    },

    async deactivate(): Promise<boolean> {
      const { deactivateConfirmed, ...status } = await invoke<LicenseDeactivateResult>(INVOKE_CHANNELS.licenseDeactivate)
      this.status = status
      void import('./terminalStreams.store').then((m) => m.useTerminalStreamsStore().syncAllHighlighters()).catch(() => {})
      return deactivateConfirmed
    },

    guard(feature: ProFeatureId): boolean {
      if (this.status.isPro) return true
      void import('../composables/useUpgradeDialog').then((m) => m.useUpgradeDialog().open(feature))
      return false
    }
  }
})
