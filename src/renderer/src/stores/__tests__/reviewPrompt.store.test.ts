// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import {
  ERROR_COOLDOWN_MS,
  MONITOR_CLEAN_STREAK_TARGET,
  REVIEW_PROMPT_PREF_KEY,
  SNOOZE_DURATION_MS,
  TERMINAL_IDLE_MS,
  TRIGGER_DELAY_MS,
  parsePersistedReviewPromptState,
  useReviewPromptStore
} from '../reviewPrompt.store'

const openExternalMock = vi.fn(async (_url: string) => {})
const openMicrosoftStoreReviewMock = vi.fn(async () => {})
const companionStoreMock = {
  reportCategory: 'bug',
  openPanel: vi.fn()
}

vi.mock('../../bridge/neutralinoApi', () => ({
  openExternal: (url: string) => openExternalMock(url),
  openMicrosoftStoreReview: () => openMicrosoftStoreReviewMock(),
  isNeutralinoRuntime: () => false,
  registerBeforeWindowClose: () => () => {}
}))

vi.mock('../companion.store', () => ({
  useCompanionStore: () => companionStoreMock
}))

vi.mock('../../utils/uiPref', () => ({
  MAX_UI_PREF_LENGTH: 4096,
  readStored: (key: string) => localStorage.getItem(key),
  writeStored: (key: string, value: string) => {
    localStorage.setItem(key, value)
  }
}))

function stubUserAgent(ua: string): void {
  Object.defineProperty(window.navigator, 'userAgent', {
    value: ua,
    configurable: true
  })
  Object.defineProperty(window.navigator, 'platform', {
    value: /windows/i.test(ua) ? 'Win32' : 'MacIntel',
    configurable: true
  })
}

describe('reviewPrompt.store', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-12T10:00:00Z'))
    localStorage.clear()
    document.body.innerHTML = ''
    delete document.documentElement.dataset.resizing
    setActivePinia(createPinia())
    stubUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('recovers safely from corrupt or oversized stored payloads', () => {
    expect(parsePersistedReviewPromptState('not-json')).toMatchObject({
      version: 1,
      status: 'eligible',
      distinctLaunchDays: []
    })
    expect(parsePersistedReviewPromptState('x'.repeat(5000))).toMatchObject({
      version: 1,
      status: 'eligible'
    })
  })

  it('does not trigger on non-Windows platforms', () => {
    stubUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)')
    const store = useReviewPromptStore()
    store.hydrateAndRecordLaunch(undefined, new Date('2026-12-11T10:00:00Z'))
    store.hydrateAndRecordLaunch(undefined, new Date('2026-12-12T10:00:00Z'))
    store.recordSshSuccess()
    store.recordSshSuccess()
    store.recordSshSuccess()
    vi.advanceTimersByTime(TRIGGER_DELAY_MS + 100)
    expect(store.visible).toBe(false)
  })

  it('requires at least 2 distinct launch days before showing', () => {
    const store = useReviewPromptStore()
    store.hydrateAndRecordLaunch(undefined, new Date('2026-12-12T08:00:00Z'))
    store.recordSshSuccess()
    store.recordSshSuccess()
    store.recordSshSuccess()
    vi.advanceTimersByTime(TRIGGER_DELAY_MS + 100)
    expect(store.visible).toBe(false)

    store.hydrateAndRecordLaunch(undefined, new Date('2026-12-13T08:00:00Z'))
    store.recordSshSuccess()
    vi.advanceTimersByTime(TRIGGER_DELAY_MS)
    expect(store.visible).toBe(true)
    expect(store.triggerReason).toBe('ssh_connect')
  })

  it('triggers after smooth SFTP batch transfers and stable server monitor streaks', () => {
    const store = useReviewPromptStore()
    store.hydrateAndRecordLaunch(undefined, new Date('2026-12-11T10:00:00Z'))
    store.hydrateAndRecordLaunch(undefined, new Date('2026-12-12T10:00:00Z'))

    store.recordTransferBatchSuccess(5)
    vi.advanceTimersByTime(TRIGGER_DELAY_MS)
    expect(store.visible).toBe(true)
    expect(store.triggerReason).toBe('sftp_transfer')

    store.snooze()
    vi.setSystemTime(Date.now() + SNOOZE_DURATION_MS + 1000)
    setActivePinia(createPinia())
    const nextSession = useReviewPromptStore()
    for (let i = 0; i < MONITOR_CLEAN_STREAK_TARGET; i += 1) {
      nextSession.recordMonitorSample(true)
    }
    vi.advanceTimersByTime(TRIGGER_DELAY_MS)
    expect(nextSession.visible).toBe(true)
    expect(nextSession.triggerReason).toBe('server_monitor')
  })

  it('blocks prompt for the current session and 24h after a technical error', () => {
    const store = useReviewPromptStore()
    store.hydrateAndRecordLaunch(undefined, new Date('2026-12-11T10:00:00Z'))
    store.hydrateAndRecordLaunch(undefined, new Date('2026-12-12T10:00:00Z'))
    store.recordSshSuccess()
    store.recordSshSuccess()
    store.recordTechnicalError(new Date('2026-12-12T10:00:00Z'))

    store.recordSshSuccess()
    vi.advanceTimersByTime(TRIGGER_DELAY_MS + 100)
    expect(store.visible).toBe(false)

    vi.setSystemTime(new Date('2026-12-12T20:00:00Z'))
    setActivePinia(createPinia())
    const sameDayRestart = useReviewPromptStore()
    sameDayRestart.recordSshSuccess()
    vi.advanceTimersByTime(TRIGGER_DELAY_MS + 100)
    expect(sameDayRestart.visible).toBe(false)

    vi.setSystemTime(Date.now() + ERROR_COOLDOWN_MS)
    setActivePinia(createPinia())
    const cleanNextDay = useReviewPromptStore()
    cleanNextDay.recordSshSuccess()
    vi.advanceTimersByTime(TRIGGER_DELAY_MS)
    expect(cleanNextDay.visible).toBe(true)
  })

  it('suppresses prompt while dialogs, resize drag, or terminal typing are active', () => {
    const store = useReviewPromptStore()
    store.hydrateAndRecordLaunch(undefined, new Date('2026-12-11T10:00:00Z'))
    store.hydrateAndRecordLaunch(undefined, new Date('2026-12-12T10:00:00Z'))

    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    document.body.appendChild(dialog)
    store.recordSshSuccess()
    store.recordSshSuccess()
    store.recordSshSuccess()
    vi.advanceTimersByTime(TRIGGER_DELAY_MS + 100)
    expect(store.visible).toBe(false)
    dialog.remove()

    store.markTerminalInput(Date.now())
    store.recordSshSuccess()
    vi.advanceTimersByTime(TRIGGER_DELAY_MS + 100)
    expect(store.visible).toBe(false)

    vi.advanceTimersByTime(TERMINAL_IDLE_MS)
    store.recordSshSuccess()
    vi.advanceTimersByTime(TRIGGER_DELAY_MS)
    expect(store.visible).toBe(true)
  })

  it('handles acceptRate, reportIssue, optOut, and reset cleanly', async () => {
    const store = useReviewPromptStore()
    store.visible = true

    await store.acceptRate()
    expect(store.visible).toBe(false)
    expect(store.persisted.status).toBe('rated')
    expect(openMicrosoftStoreReviewMock).toHaveBeenCalledOnce()

    store.reset()
    expect(store.persisted.status).toBe('eligible')

    await store.reportIssue()
    expect(store.persisted.status).toBe('snoozed')
    expect(companionStoreMock.reportCategory).toBe('feedback')
    expect(companionStoreMock.openPanel).toHaveBeenCalledWith('report')

    store.optOut()
    expect(store.persisted.status).toBe('opted_out')
    expect(localStorage.getItem(REVIEW_PROMPT_PREF_KEY)).toContain('opted_out')

    await store.reportIssue()
    expect(store.persisted.status).toBe('opted_out')

    localStorage.clear()
    setActivePinia(createPinia())
    const restored = useReviewPromptStore()
    restored.hydrateAndRecordLaunch(
      JSON.stringify({
        version: 1,
        status: 'rated',
        distinctLaunchDays: ['2026-12-10'],
        sshSuccessCount: 3,
        transferSuccessCount: 0,
        stableMonitorCount: 0,
        snoozedUntil: null,
        lastErrorAt: null,
        lastPromptedAt: null
      })
    )
    expect(restored.persisted.status).toBe('rated')
    expect(restored.persisted.distinctLaunchDays).toEqual(['2026-12-10', '2026-12-12'])
  })
})
