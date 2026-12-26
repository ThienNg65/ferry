import { defineStore } from 'pinia'
import {
  INVOKE_CHANNELS,
  MAX_CUSTOM_HIGHLIGHT_RULES,
  defaultTerminalHighlightConfig,
  sanitizeTerminalHighlightConfig,
  type HighlightProfileId,
  type HighlightValidationResult,
  type TerminalHighlightConfig,
  type TerminalHighlightImportRequest,
  type TerminalHighlightImportResult,
  type TerminalHighlightRule
} from '@shared/contract'
import { invoke } from '../api'
import { useLicenseStore } from './license.store'
import { useSessionsStore } from './sessions.store'
import { useSitesStore } from './sites.store'
import { useTerminalStreamsStore } from './terminalStreams.store'
import { compileHighlightRules, type CompiledHighlightRule } from '../utils/terminalSyntaxHighlighter'

interface TerminalHighlightState {
  defaultProfile: HighlightProfileId
  customRules: TerminalHighlightRule[]
  sessionOverrides: Record<string, HighlightProfileId>
  lastNonOffProfile: Exclude<HighlightProfileId, 'off'>
  loaded: boolean
  inFlightLoad: Promise<void> | null
}

function isProProfile(profile: HighlightProfileId): boolean {
  return profile === 'network' || profile === 'custom'
}

export const useTerminalHighlightStore = defineStore('terminalHighlight', {
  state: (): TerminalHighlightState => ({
    defaultProfile: 'off',
    customRules: [],
    sessionOverrides: {},
    lastNonOffProfile: 'sysadmin',
    loaded: false,
    inFlightLoad: null
  }),

  actions: {
    async load(force = false): Promise<void> {
      if (this.inFlightLoad) {
        if (!force) return this.inFlightLoad
        await this.inFlightLoad.catch(() => {})
      }
      this.inFlightLoad = (async () => {
        try {
          const raw = await invoke<TerminalHighlightConfig | undefined>(INVOKE_CHANNELS.terminalHighlightGetConfig)
          const clean = sanitizeTerminalHighlightConfig(raw)
          this.defaultProfile = clean.defaultProfile
          this.customRules = clean.customRules
          if (clean.defaultProfile !== 'off') {
            this.lastNonOffProfile = clean.defaultProfile
          }
          this.loaded = true
          useTerminalStreamsStore().syncAllHighlighters?.()
        } catch {
        } finally {
          this.inFlightLoad = null
        }
      })()
      return this.inFlightLoad
    },

    siteProfileForSession(sessionId: string | null): HighlightProfileId | null {
      if (!sessionId) return null
      const sessions = useSessionsStore()
      const tab = sessions.tabs.find((t) => t.sessionId === sessionId)
      if (!tab?.siteId) return null
      const site = useSitesStore().sites.find((s) => s.id === tab.siteId)
      const siteProfile = site?.terminalHighlightProfile
      if (!siteProfile || siteProfile === 'inherit') return null
      return siteProfile
    },

    effectiveProfileForSession(sessionId: string | null): HighlightProfileId {
      const isPro = useLicenseStore().isPro
      let resolved: HighlightProfileId
      if (sessionId && this.sessionOverrides[sessionId]) {
        resolved = this.sessionOverrides[sessionId]
      } else {
        resolved = this.siteProfileForSession(sessionId) ?? this.defaultProfile
      }
      if (!isPro && isProProfile(resolved)) {
        return 'off'
      }
      return resolved
    },

    compiledRulesForSession(sessionId: string | null): CompiledHighlightRule[] {
      const isPro = useLicenseStore().isPro
      const profile = this.effectiveProfileForSession(sessionId)
      return compileHighlightRules(profile, this.customRules, isPro)
    },

    async saveConfig(next: TerminalHighlightConfig): Promise<TerminalHighlightConfig> {
      const saved = await invoke<TerminalHighlightConfig>(INVOKE_CHANNELS.terminalHighlightSetConfig, next)
      const clean = sanitizeTerminalHighlightConfig(saved)
      this.defaultProfile = clean.defaultProfile
      this.customRules = clean.customRules
      if (clean.defaultProfile !== 'off') {
        this.lastNonOffProfile = clean.defaultProfile
      }
      this.loaded = true
      useTerminalStreamsStore().syncAllHighlighters?.()
      return clean
    },

    async setDefaultProfile(profile: HighlightProfileId): Promise<boolean> {
      const license = useLicenseStore()
      if (isProProfile(profile) && !license.guard('terminal_highlighting')) {
        return false
      }
      await this.saveConfig({
        defaultProfile: profile,
        customRules: this.customRules
      })
      return true
    },

    async setSessionProfile(sessionId: string | null, profile: HighlightProfileId): Promise<boolean> {
      const license = useLicenseStore()
      if (isProProfile(profile) && !license.guard('terminal_highlighting')) {
        return false
      }
      if (profile !== 'off') {
        this.lastNonOffProfile = profile
      }
      if (sessionId) {
        this.sessionOverrides = {
          ...this.sessionOverrides,
          [sessionId]: profile
        }
        useTerminalStreamsStore().syncHighlighter?.(sessionId)
      }
      if (!sessionId || this.siteProfileForSession(sessionId) === null) {
        try {
          await this.saveConfig({
            defaultProfile: profile,
            customRules: this.customRules
          })
        } catch {
        }
      }
      return true
    },

    async toggleQuickForSession(sessionId: string | null): Promise<boolean> {
      const current = this.effectiveProfileForSession(sessionId)
      if (current !== 'off') {
        return this.setSessionProfile(sessionId, 'off')
      }
      const isPro = useLicenseStore().isPro
      const target: HighlightProfileId =
        isPro && this.lastNonOffProfile ? this.lastNonOffProfile : 'sysadmin'
      return this.setSessionProfile(sessionId, target)
    },

    async validateRule(pattern: string, caseInsensitive: boolean): Promise<HighlightValidationResult> {
      return invoke<HighlightValidationResult>(INVOKE_CHANNELS.terminalHighlightValidateRule, {
        pattern,
        caseInsensitive
      })
    },

    async addCustomRule(ruleInput: Omit<TerminalHighlightRule, 'id'> & { id?: string }): Promise<TerminalHighlightRule | null> {
      if (!useLicenseStore().guard('terminal_highlighting')) {
        return null
      }
      if (this.customRules.length >= MAX_CUSTOM_HIGHLIGHT_RULES) {
        throw new Error(`At most ${MAX_CUSTOM_HIGHLIGHT_RULES} custom rules are allowed.`)
      }
      const rule: TerminalHighlightRule = {
        ...ruleInput,
        id: ruleInput.id?.trim() || crypto.randomUUID()
      }
      const saved = await this.saveConfig({
        defaultProfile: this.defaultProfile,
        customRules: [...this.customRules, rule]
      })
      return saved.customRules.find((r) => r.id === rule.id) ?? rule
    },

    async updateCustomRule(id: string, patch: Partial<Omit<TerminalHighlightRule, 'id'>>): Promise<boolean> {
      if (!useLicenseStore().guard('terminal_highlighting')) {
        return false
      }
      const nextRules = this.customRules.map((rule) => (rule.id === id ? { ...rule, ...patch, id } : rule))
      await this.saveConfig({
        defaultProfile: this.defaultProfile,
        customRules: nextRules
      })
      return true
    },

    async toggleCustomRule(id: string, enabled: boolean): Promise<boolean> {
      if (enabled && !useLicenseStore().guard('terminal_highlighting')) {
        return false
      }
      const nextRules = this.customRules.map((rule) => (rule.id === id ? { ...rule, enabled } : rule))
      await this.saveConfig({
        defaultProfile: this.defaultProfile,
        customRules: nextRules
      })
      return true
    },

    async deleteCustomRule(id: string): Promise<void> {
      const nextRules = this.customRules.filter((rule) => rule.id !== id)
      await this.saveConfig({
        defaultProfile: this.defaultProfile,
        customRules: nextRules
      })
    },

    async moveCustomRule(index: number, direction: -1 | 1): Promise<boolean> {
      if (!useLicenseStore().guard('terminal_highlighting')) {
        return false
      }
      const target = index + direction
      if (index < 0 || index >= this.customRules.length || target < 0 || target >= this.customRules.length) {
        return false
      }
      const nextRules = [...this.customRules]
      ;[nextRules[index], nextRules[target]] = [nextRules[target], nextRules[index]]
      await this.saveConfig({
        defaultProfile: this.defaultProfile,
        customRules: nextRules
      })
      return true
    },

    async exportRulesJson(): Promise<string> {
      return invoke<string>(INVOKE_CHANNELS.terminalHighlightExportJson)
    },

    async importRulesJson(req: TerminalHighlightImportRequest = {}): Promise<TerminalHighlightImportResult | null> {
      if (!useLicenseStore().guard('terminal_highlighting')) {
        return null
      }
      const res = await invoke<TerminalHighlightImportResult | null>(INVOKE_CHANNELS.terminalHighlightImportJson, req)
      if (res) {
        const clean = sanitizeTerminalHighlightConfig(res.config)
        this.defaultProfile = clean.defaultProfile
        this.customRules = clean.customRules
        useTerminalStreamsStore().syncAllHighlighters?.()
      }
      return res
    },

    clearSession(sessionId: string): void {
      if (sessionId in this.sessionOverrides) {
        const next = { ...this.sessionOverrides }
        delete next[sessionId]
        this.sessionOverrides = next
      }
    },

    rebindSession(oldSessionId: string, newSessionId: string): void {
      if (oldSessionId in this.sessionOverrides) {
        const next = { ...this.sessionOverrides }
        next[newSessionId] = next[oldSessionId]
        delete next[oldSessionId]
        this.sessionOverrides = next
      }
      useTerminalStreamsStore().syncHighlighter?.(newSessionId)
    },

    reset(): void {
      const def = defaultTerminalHighlightConfig()
      this.defaultProfile = def.defaultProfile
      this.customRules = def.customRules
      this.sessionOverrides = {}
      this.lastNonOffProfile = 'sysadmin'
      this.loaded = false
      useTerminalStreamsStore().syncAllHighlighters?.()
    }
  }
})
