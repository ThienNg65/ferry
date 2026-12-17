import { defineStore } from 'pinia'
import { openExternal, openMicrosoftStoreReview } from '../bridge/neutralinoApi'
import { PUBLIC_ISSUE_TRACKER_URL } from '../utils/companionPrivacy'
import { MAX_UI_PREF_LENGTH, readStored, writeStored } from '../utils/uiPref'
import { useCompanionStore } from './companion.store'

export type ReviewPromptStatus = 'eligible' | 'snoozed' | 'rated' | 'opted_out'
export type ReviewTriggerReason = 'ssh_connect' | 'sftp_transfer' | 'server_monitor'

export interface PersistedReviewPromptState {
  version: 1
  status: ReviewPromptStatus
  distinctLaunchDays: string[]
  sshSuccessCount: number
  transferSuccessCount: number
  stableMonitorCount: number
  snoozedUntil: string | null
  lastErrorAt: string | null
  lastPromptedAt: string | null
}

export const REVIEW_PROMPT_PREF_KEY = 'ferry:ui:reviewPrompt'
export const SNOOZE_DURATION_MS = 14 * 24 * 60 * 60 * 1000
export const ERROR_COOLDOWN_MS = 24 * 60 * 60 * 1000
export const TERMINAL_IDLE_MS = 3_000
export const TRIGGER_DELAY_MS = 1_000
export const MAX_LAUNCH_DAYS = 10
export const MIN_LAUNCH_DAYS = 2
export const MIN_SSH_SUCCESS = 3
export const MIN_TRANSFER_SUCCESS = 5
export const MIN_STABLE_MONITOR = 1
export const MONITOR_CLEAN_STREAK_TARGET = 15

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/

export function localCalendarDay(now = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function isWindowsPlatform(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  const platform = navigator.platform || ''
  return /windows/i.test(ua) || /^win/i.test(platform)
}

function defaultPersistedState(): PersistedReviewPromptState {
  return {
    version: 1,
    status: 'eligible',
    distinctLaunchDays: [],
    sshSuccessCount: 0,
    transferSuccessCount: 0,
    stableMonitorCount: 0,
    snoozedUntil: null,
    lastErrorAt: null,
    lastPromptedAt: null
  }
}

function sanitizeCount(raw: unknown): number {
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? Math.trunc(raw) : 0
}

function sanitizeIsoTimestamp(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw) return null
  return Number.isFinite(Date.parse(raw)) ? raw : null
}

export function parsePersistedReviewPromptState(raw: string | null): PersistedReviewPromptState {
  if (!raw || raw.length > MAX_UI_PREF_LENGTH) return defaultPersistedState()
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.version !== 1) {
      return defaultPersistedState()
    }
    const status: ReviewPromptStatus =
      parsed.status === 'eligible' ||
      parsed.status === 'snoozed' ||
      parsed.status === 'rated' ||
      parsed.status === 'opted_out'
        ? parsed.status
        : 'eligible'
    const rawDays = Array.isArray(parsed.distinctLaunchDays) ? parsed.distinctLaunchDays : []
    const uniqueDays: string[] = []
    for (const day of rawDays) {
      if (typeof day === 'string' && ISO_DAY_RE.test(day) && !uniqueDays.includes(day)) {
        uniqueDays.push(day)
      }
    }
    return {
      version: 1,
      status,
      distinctLaunchDays: uniqueDays.slice(-MAX_LAUNCH_DAYS),
      sshSuccessCount: sanitizeCount(parsed.sshSuccessCount),
      transferSuccessCount: sanitizeCount(parsed.transferSuccessCount),
      stableMonitorCount: sanitizeCount(parsed.stableMonitorCount),
      snoozedUntil: sanitizeIsoTimestamp(parsed.snoozedUntil),
      lastErrorAt: sanitizeIsoTimestamp(parsed.lastErrorAt),
      lastPromptedAt: sanitizeIsoTimestamp(parsed.lastPromptedAt)
    }
  } catch {
    return defaultPersistedState()
  }
}

function persistState(state: PersistedReviewPromptState): void {
  const payload = {
    ...state,
    distinctLaunchDays: state.distinctLaunchDays.slice(-MAX_LAUNCH_DAYS)
  }
  let serialized = JSON.stringify(payload)
  if (serialized.length > MAX_UI_PREF_LENGTH) {
    payload.distinctLaunchDays = payload.distinctLaunchDays.slice(-MIN_LAUNCH_DAYS)
    serialized = JSON.stringify(payload)
  }
  if (serialized.length <= MAX_UI_PREF_LENGTH) {
    writeStored(REVIEW_PROMPT_PREF_KEY, serialized)
  }
}

function isUiBusyForPrompt(lastTerminalInputAt: number, nowMs: number): boolean {
  if (nowMs - lastTerminalInputAt < TERMINAL_IDLE_MS) return true
  if (typeof document === 'undefined') return false
  if ('resizing' in document.documentElement.dataset) return true
  return Boolean(
    document.querySelector(
      '[role="dialog"]:not([data-state="closed"]), [role="menu"]:not([data-state="closed"]), [data-reka-popper-content-wrapper]'
    )
  )
}

export interface ReviewPromptStoreState {
  persisted: PersistedReviewPromptState
  hadErrorThisSession: boolean
  shownThisSession: boolean
  visible: boolean
  hasShownOnce: boolean
  triggerReason: ReviewTriggerReason | null
  lastTerminalInputAt: number
  monitorCleanStreak: number
  pendingTimer: ReturnType<typeof setTimeout> | null
}

export const useReviewPromptStore = defineStore('reviewPrompt', {
  state: (): ReviewPromptStoreState => ({
    persisted: parsePersistedReviewPromptState(readStored(REVIEW_PROMPT_PREF_KEY)),
    hadErrorThisSession: false,
    shownThisSession: false,
    visible: false,
    hasShownOnce: false,
    triggerReason: null,
    lastTerminalInputAt: 0,
    monitorCleanStreak: 0,
    pendingTimer: null
  }),

  getters: {
    isWindows: () => isWindowsPlatform()
  },

  actions: {
    clearPendingTimer(): void {
      if (this.pendingTimer !== null) {
        clearTimeout(this.pendingTimer)
        this.pendingTimer = null
      }
    },

    hydrateAndRecordLaunch(rawPref?: string, now = new Date()): void {
      const localRaw = readStored(REVIEW_PROMPT_PREF_KEY)
      const sourceRaw = localRaw ?? rawPref ?? null
      this.persisted = parsePersistedReviewPromptState(sourceRaw)
      const today = localCalendarDay(now)
      if (!this.persisted.distinctLaunchDays.includes(today)) {
        this.persisted.distinctLaunchDays = [...this.persisted.distinctLaunchDays, today].slice(-MAX_LAUNCH_DAYS)
        persistState(this.persisted)
      } else if (localRaw === null && rawPref) {
        persistState(this.persisted)
      }
    },

    markTerminalInput(nowMs = Date.now()): void {
      this.lastTerminalInputAt = nowMs
    },

    canShowPrompt(nowMs = Date.now()): boolean {
      if (!isWindowsPlatform()) return false
      if (this.shownThisSession || this.visible) return false
      if (this.hadErrorThisSession) return false
      if (this.persisted.status === 'rated' || this.persisted.status === 'opted_out') return false
      if (this.persisted.status === 'snoozed') {
        const until = this.persisted.snoozedUntil ? Date.parse(this.persisted.snoozedUntil) : Number.NaN
        if (!Number.isFinite(until) || nowMs < until) return false
      }
      if (this.persisted.distinctLaunchDays.length < MIN_LAUNCH_DAYS) return false
      const hasUsefulUsage =
        this.persisted.sshSuccessCount >= MIN_SSH_SUCCESS ||
        this.persisted.transferSuccessCount >= MIN_TRANSFER_SUCCESS ||
        this.persisted.stableMonitorCount >= MIN_STABLE_MONITOR
      if (!hasUsefulUsage) return false
      if (this.persisted.lastErrorAt) {
        const errAt = Date.parse(this.persisted.lastErrorAt)
        if (Number.isFinite(errAt) && nowMs - errAt < ERROR_COOLDOWN_MS) return false
      }
      if (isUiBusyForPrompt(this.lastTerminalInputAt, nowMs)) return false
      return true
    },

    schedulePrompt(reason: ReviewTriggerReason, nowMs = Date.now()): void {
      if (!this.canShowPrompt(nowMs)) return
      this.clearPendingTimer()
      this.pendingTimer = setTimeout(() => {
        this.pendingTimer = null
        if (!this.canShowPrompt()) return
        this.visible = true
        this.hasShownOnce = true
        this.shownThisSession = true
        this.triggerReason = reason
        this.persisted.lastPromptedAt = new Date().toISOString()
        persistState(this.persisted)
      }, TRIGGER_DELAY_MS)
    },

    recordSshSuccess(): void {
      this.persisted.sshSuccessCount += 1
      persistState(this.persisted)
      this.schedulePrompt('ssh_connect')
    },

    recordTransferBatchSuccess(completedCount = 1): void {
      const increment = Math.max(1, Math.trunc(completedCount))
      this.persisted.transferSuccessCount += increment
      persistState(this.persisted)
      this.schedulePrompt('sftp_transfer')
    },

    recordMonitorSample(isMonitorActive: boolean): void {
      if (!isMonitorActive) return
      this.monitorCleanStreak += 1
      if (this.monitorCleanStreak < MONITOR_CLEAN_STREAK_TARGET) return
      this.monitorCleanStreak = 0
      this.persisted.stableMonitorCount += 1
      persistState(this.persisted)
      this.schedulePrompt('server_monitor')
    },

    recordTechnicalError(now = new Date()): void {
      this.hadErrorThisSession = true
      this.monitorCleanStreak = 0
      this.clearPendingTimer()
      this.visible = false
      this.triggerReason = null
      this.persisted.lastErrorAt = now.toISOString()
      persistState(this.persisted)
    },

    async acceptRate(): Promise<void> {
      this.clearPendingTimer()
      this.visible = false
      this.triggerReason = null
      this.persisted.status = 'rated'
      persistState(this.persisted)
      await openMicrosoftStoreReview()
    },

    async reportIssue(): Promise<void> {
      if (this.persisted.status === 'eligible' || this.persisted.status === 'snoozed') {
        this.snooze()
      } else {
        this.clearPendingTimer()
        this.visible = false
        this.triggerReason = null
      }
      try {
        const companion = useCompanionStore()
        companion.reportCategory = 'feedback'
        companion.openPanel('report')
      } catch {
        await openExternal(PUBLIC_ISSUE_TRACKER_URL)
      }
    },

    snooze(nowMs = Date.now()): void {
      this.clearPendingTimer()
      this.visible = false
      this.triggerReason = null
      this.persisted.status = 'snoozed'
      this.persisted.snoozedUntil = new Date(nowMs + SNOOZE_DURATION_MS).toISOString()
      persistState(this.persisted)
    },

    optOut(): void {
      this.clearPendingTimer()
      this.visible = false
      this.triggerReason = null
      this.persisted.status = 'opted_out'
      this.persisted.snoozedUntil = null
      persistState(this.persisted)
    },

    reset(): void {
      this.clearPendingTimer()
      this.persisted = defaultPersistedState()
      this.hadErrorThisSession = false
      this.shownThisSession = false
      this.visible = false
      this.triggerReason = null
      this.monitorCleanStreak = 0
      persistState(this.persisted)
    }
  }
})
