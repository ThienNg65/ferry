import { useBookmarksStore } from './bookmarks.store'
import { defineStore } from 'pinia'
import { INVOKE_CHANNELS, EVENT_CHANNELS } from '@shared/contract'
import type {
  AppSettings,
  AuthMethod,
  HostKeyPromptEvent,
  KeyboardInteractiveRequestEvent,
  QuickConnectInput,
  RemoteHostInfo,
  SidecarDisconnectedEvent,
  Site,
  SessionHostInfoEvent,
  SessionOpenResult,
  SessionStatus,
  SessionStatusEvent,
  SessionProgressEvent
} from '@shared/contract'
import { invoke, IpcError, onEvent } from '../api'
import { useNotify } from '../composables/useNotify'
import { MAX_UI_PREF_LENGTH, migrateLegacyPref, readStored, writeStored } from '../utils/uiPref'
import { useCompanionStore } from './companion.store'
import { useIpcActivityStore } from './ipcActivity.store'
import { useLocalFsStore } from './localFs.store'
import { useRemoteFsStore } from './remoteFs.store'
import { useTerminalStreamsStore } from './terminalStreams.store'
import { useTailStreamsStore } from './tailStreams.store'
import { useSitesStore } from './sites.store'
import { useMonitorStore } from './monitor.store'
import { useReviewPromptStore } from './reviewPrompt.store'
import { useTerminalHighlightStore } from './terminalHighlight.store'
import { askToEndWork, listActiveWork } from '../utils/activeWork'
import {
  resolveConnectionFilterKey,
  resolveLegacyConnectionFilterKey,
  useFileFiltersStore
} from './fileFilters.store'
import { useSyncBrowsingStore } from './syncBrowsing.store'

export interface RecentQuickConnect {
  host: string
  port: number
  username: string
  authMethod: AuthMethod
  privateKeyPath?: string
  proxyMode?: 'inherit' | 'none' | 'custom'
}

const RECENT_QUICK_CONNECT_KEY = 'ferry:ui:recentQuickConnect'
const LEGACY_RECENT_QUICK_CONNECT_KEY = 'ferry:recentQuickConnect'
const MAX_RECENT_QUICK_CONNECTS = 8

/** Volatile in-memory Quick Connect credentials keyed by tabId — never persisted to localStorage. */
const ephemeralQuickSecrets = new Map<string, { password?: string; passphrase?: string }>()

function teardownSession(
  sessionId: string,
  rebindTailsTo?: string,
  options?: { preserveTails?: boolean }
): Promise<void> {
  useRemoteFsStore().clearSession(sessionId)
  useFileFiltersStore().clearEphemeralSession(sessionId)
  useMonitorStore().clearSession(sessionId)
  useTerminalHighlightStore().clearSession(sessionId)
  void useTerminalStreamsStore().disposeForSession(sessionId).catch(() => {})
  const tails = useTailStreamsStore()
  if (rebindTailsTo) {
    tails.rebindSession?.(sessionId, rebindTailsTo)
    return Promise.resolve()
  }
  if (options?.preserveTails) {
    return Promise.resolve()
  }
  return tails.closeForSession(sessionId)
}

function carrySessionState(oldSessionId: string, newSessionId: string): void {
  useRemoteFsStore().rebindSession(oldSessionId, newSessionId)
  useTerminalStreamsStore().rebindSession(oldSessionId, newSessionId)
  useTerminalHighlightStore().rebindSession(oldSessionId, newSessionId)
  useTailStreamsStore().rebindSession?.(oldSessionId, newSessionId)
  useFileFiltersStore().clearEphemeralSession(oldSessionId)
  useMonitorStore().clearSession(oldSessionId)
}

function sanitizeQuickConnectInput(
  input: QuickConnectInput
): Omit<QuickConnectInput, 'password' | 'passphrase'> {
  const { password: _pw, passphrase: _pp, ...rest } = input
  return { ...rest }
}

function toRecentEntry(
  input: Pick<RecentQuickConnect, 'host' | 'port' | 'username' | 'authMethod' | 'privateKeyPath' | 'proxyMode'>
): RecentQuickConnect {
  return {
    host: input.host,
    port: input.port,
    username: input.username,
    authMethod: input.authMethod,
    privateKeyPath: input.authMethod === 'privateKey' ? input.privateKeyPath || undefined : undefined,
    proxyMode: input.proxyMode
  }
}

function loadRecentQuickConnects(): RecentQuickConnect[] {
  try {
    migrateLegacyPref(LEGACY_RECENT_QUICK_CONNECT_KEY, RECENT_QUICK_CONNECT_KEY)
    const raw = readStored(RECENT_QUICK_CONNECT_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const entries: RecentQuickConnect[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const rec = item as Record<string, unknown>
      if (typeof rec.host !== 'string' || typeof rec.username !== 'string') continue
      const port = Number(rec.port)
      if (!Number.isInteger(port) || port < 1 || port > 65535) continue
      const authMethod: AuthMethod =
        rec.authMethod === 'privateKey' || rec.authMethod === 'agent' ? rec.authMethod : 'password'
      entries.push(
        toRecentEntry({
          host: rec.host,
          port,
          username: rec.username,
          authMethod,
          privateKeyPath: typeof rec.privateKeyPath === 'string' ? rec.privateKeyPath : undefined,
          proxyMode:
            rec.proxyMode === 'inherit' || rec.proxyMode === 'none' || rec.proxyMode === 'custom'
              ? rec.proxyMode
              : undefined
        })
      )
      if (entries.length >= MAX_RECENT_QUICK_CONNECTS) break
    }
    return entries
  } catch {
    return []
  }
}

export function serializeRecentQuickConnects(entries: RecentQuickConnect[]): string {
  const kept = entries.slice(0, MAX_RECENT_QUICK_CONNECTS)
  while (kept.length > 0 && JSON.stringify(kept).length > MAX_UI_PREF_LENGTH) kept.pop()
  return JSON.stringify(kept)
}

function saveRecentQuickConnects(entries: RecentQuickConnect[]): void {
  writeStored(RECENT_QUICK_CONNECT_KEY, serializeRecentQuickConnects(entries))
}

/** One open site tab — a browser-tab-like slot that is either "picker" (not yet connected) or bound to a live session. */
export interface SessionTab {
  /** Client-generated, stable for the tab's whole life (independent of `sessionId`, which can be reassigned on reconnect). */
  tabId: string
  /** Null while the tab is showing the site picker (not connected yet). */
  sessionId: string | null
  /** Session ID preserved across sidecar disconnects so reconnect can rebind tails and close the prior backend session. */
  disconnectedSessionId?: string | null
  /** Saved site id this tab is connected to, or null for quick-connect (ad-hoc, no stable identity to dedup on). */
  siteId: string | null
  label: string | null
  /** `username@host`, shown as the Terminal tab's live-shell label. */
  hostLabel: string | null
  /** Null means "picker" — no connection attempt has been made yet for this tab. */
  status: SessionStatus | null
  statusMessage: string | null
  connecting: boolean
  progressMessages: string[]
  /** The in-flight `openSession` call while `connecting` is true — lets `closeTab` wait for it
   * to settle instead of detaching the tab from a session that's still being opened underneath it. */
  connectPromise: Promise<void> | null
  /** True once this tab has reached `'connected'` at least once — distinguishes initial connect failures from mid-session drops. */
  hadConnected: boolean
  workspaceRetained?: boolean
  /** Snapshot of tab identity before an in-flight connect attempt so `cancelConnect` restores the picker cleanly. */
  preConnectSnapshot?: {
    siteId: string | null
    label: string | null
    hostLabel: string | null
    status: SessionStatus | null
    hadConnected: boolean
    quickConnectInput?: Omit<QuickConnectInput, 'password' | 'passphrase'>
  } | null
  /** Set when the last connect attempt failed because the server's host key changed — surfaced as a warning dialog, not a plain toast, since accepting it needs an explicit user decision. */
  pendingHostKeyMismatch: PendingHostKeyMismatch | null
  /** Sanitized Quick Connect parameters (secrets stripped) for promoting an active Quick Connect session to a saved site. */
  quickConnectInput?: Omit<QuickConnectInput, 'password' | 'passphrase'>
  /** Automatically probed remote OS/distro/shell/init metadata for this connected session. */
  remoteHostInfo?: RemoteHostInfo | null
}

type ConnectRequest = { siteId: string } | { quickConnect: QuickConnectInput }

interface PendingHostKeyMismatch {
  message: string
  request: ConnectRequest
  label: string
  hostLabel: string
  siteId: string | null
  /** The specific hop/target host:port that mismatched — retry only force-trusts this one. */
  hostKey?: { host: string; port: number }
}

interface SessionsState {
  tabs: SessionTab[]
  activeTabId: string
  recentQuickConnects: RecentQuickConnect[]
  unsubscribeStatus: (() => void) | null
  unsubscribeProgress: (() => void) | null
  unsubscribeHostInfo: (() => void) | null
  unsubscribeKeyboardInteractive: (() => void) | null
  /** Per-session queue of live keyboard-interactive (2FA/OTP) prompts so concurrent tab connects never overwrite each other. */
  pendingKeyboardPrompts: KeyboardInteractiveRequestEvent[]
  unsubscribeHostKey: (() => void) | null
  /** Per-session queue of first-use host-key confirmation prompts. */
  pendingHostKeyPrompts: HostKeyPromptEvent[]
  unsubscribeSidecarDisconnected: (() => void) | null
  unsubscribeSidecarReady: (() => void) | null
  /** Non-null while the background Node sidecar connection is down. */
  sidecarDisconnectedReason: string | null
  /** Generation counter bumped on cancelConnect so an in-flight reconnectAll() stops queuing remaining tabs. */
  reconnectAllGen: number
  restoringOpenTabs: boolean
  hasRestoredOpenTabs: boolean
}

function freshTab(): SessionTab {
  return {
    tabId: crypto.randomUUID(),
    sessionId: null,
    disconnectedSessionId: null,
    siteId: null,
    label: null,
    hostLabel: null,
    status: null,
    statusMessage: null,
    connecting: false,
    progressMessages: [],
    connectPromise: null,
    hadConnected: false,
    preConnectSnapshot: null,
    pendingHostKeyMismatch: null
  }
}

export const useSessionsStore = defineStore('sessions', {
  state: (): SessionsState => {
    const initial = freshTab()
    return {
      tabs: [initial],
      activeTabId: initial.tabId,
      recentQuickConnects: loadRecentQuickConnects(),
      unsubscribeStatus: null,
      unsubscribeProgress: null,
      unsubscribeHostInfo: null,
      unsubscribeKeyboardInteractive: null,
      pendingKeyboardPrompts: [],
      unsubscribeHostKey: null,
      pendingHostKeyPrompts: [],
      unsubscribeSidecarDisconnected: null,
      unsubscribeSidecarReady: null,
      sidecarDisconnectedReason: null,
      reconnectAllGen: 0,
      restoringOpenTabs: false,
      hasRestoredOpenTabs: false
    }
  },

  getters: {
    workspaceAvailable(): boolean {
      return this.activeTab.status === 'connected' || Boolean(this.activeTab.workspaceRetained)
    },
    activeTab(state): SessionTab {
      return state.tabs.find((t) => t.tabId === state.activeTabId) ?? state.tabs[0]
    },
    activeSessionId(): string | null {
      return this.activeTab?.sessionId ?? null
    },
    status(): SessionStatus | null {
      return this.activeTab?.status ?? null
    },
    statusMessage(): string | null {
      return this.activeTab?.statusMessage ?? null
    },
    connecting(): boolean {
      return this.activeTab?.connecting ?? false
    },
    pendingHostKeyMismatch(): PendingHostKeyMismatch | null {
      return this.activeTab?.pendingHostKeyMismatch ?? null
    },
    pendingKeyboardPrompt(state): KeyboardInteractiveRequestEvent | null {
      const activeSid = this.activeTab?.sessionId ?? null
      if (activeSid) {
        const match = state.pendingKeyboardPrompts.find((p) => p.sessionId === activeSid)
        if (match) return match
      }
      return state.pendingKeyboardPrompts[0] ?? null
    },
    pendingHostKeyPrompt(state): HostKeyPromptEvent | null {
      const activeSid = this.activeTab?.sessionId ?? null
      if (activeSid) {
        const match = state.pendingHostKeyPrompts.find((p) => p.sessionId === activeSid)
        if (match) return match
      }
      return state.pendingHostKeyPrompts[0] ?? null
    },
    pendingKeyboardPromptTab(state): SessionTab | null {
      const prompt = this.pendingKeyboardPrompt
      if (!prompt) return null
      return state.tabs.find((t) => t.sessionId === prompt.sessionId) ?? null
    },
    pendingHostKeyPromptTab(state): SessionTab | null {
      const prompt = this.pendingHostKeyPrompt
      if (!prompt) return null
      return state.tabs.find((t) => t.sessionId === prompt.sessionId) ?? null
    },
    restoredSiteTabs(): SessionTab[] {
      return this.tabs.filter((t) => t.siteId !== null && t.status === null && !t.connecting && t.sessionId === null)
    }
  },

  actions: {
    /** Writes the siteId of every currently open, saved-site-backed tab to disk — restored (not auto-connected) on next launch. */
    async persistOpenTabs(): Promise<void> {
      const siteIds = this.tabs.filter((t): t is SessionTab & { siteId: string } => t.siteId !== null).map((t) => t.siteId)
      await invoke<void>(INVOKE_CHANNELS.settingsSetOpenTabs, siteIds)
    },

    /**
     * Recreates picker tabs for whatever saved sites were open at last shutdown.
     * Deliberately does NOT auto-connect — restoring a tab is a UI-state
     * convenience, not a background connection attempt with saved credentials,
     * so the user still clicks to connect just like any other picker tab.
     */
    async restoreOpenTabs(): Promise<void> {
      if (this.restoringOpenTabs || this.hasRestoredOpenTabs) {
        return
      }
      this.restoringOpenTabs = true
      const initialActiveTabId = this.activeTabId
      const initialTabCount = this.tabs.length
      try {
        const sitesStore = useSitesStore()
        await sitesStore.fetchSites()
        if (sitesStore.error) {
          return
        }
        const settings = await invoke<AppSettings>(INVOKE_CHANNELS.settingsGet)
        const existingSiteIds = new Set(
          this.tabs.map((t) => t.siteId).filter((id): id is string => id !== null)
        )
        const restored: SessionTab[] = []
        for (const siteId of settings.openTabSiteIds) {
          if (existingSiteIds.has(siteId)) {
            continue
          }
          const site = sitesStore.sites.find((s) => s.id === siteId)
          if (!site) {
            continue
          }
          existingSiteIds.add(siteId)
          const tab = freshTab()
          tab.siteId = site.id
          tab.label = site.name
          tab.hostLabel = `${site.username}@${site.host}`
          restored.push(tab)
        }
        this.hasRestoredOpenTabs = true
        if (restored.length === 0) {
          return
        }
        const userMovedAway =
          this.activeTabId !== initialActiveTabId ||
          this.tabs.length !== initialTabCount ||
          this.activeTab.connecting ||
          this.activeTab.sessionId !== null ||
          this.activeTab.siteId !== null
        this.tabs = [...restored, ...this.tabs]
        if (!userMovedAway) {
          this.activeTabId = restored[0].tabId
        }
      } catch {
        // Non-fatal: failing to restore previous tabs must not block app startup.
      } finally {
        this.restoringOpenTabs = false
      }
    },

    ensureSidecarLifecycleSubscription(): void {
      if (!this.unsubscribeSidecarDisconnected) {
        this.unsubscribeSidecarDisconnected = onEvent<SidecarDisconnectedEvent>(
          EVENT_CHANNELS.sidecarDisconnected,
          (evt) => {
            this.handleSidecarDisconnected(evt?.reason || 'Background service disconnected')
          }
        )
      }
      if (!this.unsubscribeSidecarReady) {
        this.unsubscribeSidecarReady = onEvent(EVENT_CHANNELS.sidecarReady, () => {
          this.sidecarDisconnectedReason = null
        })
      }
    },

    handleSidecarDisconnected(reason: string): void {
      this.reconnectAllGen += 1
      this.sidecarDisconnectedReason = reason || 'Background service disconnected'
      this.pendingKeyboardPrompts = []
      this.pendingHostKeyPrompts = []
      try {
        const notify = useNotify()
        notify.dismiss('Connection lost')
        notify.dismiss('Connection failed')
      } catch {
      }
      try {
        useCompanionStore().clearErrorNotice()
      } catch {
      }
      try {
        useReviewPromptStore().recordTechnicalError()
      } catch {
      }
      try {
        useIpcActivityStore().reset()
      } catch {
        // Non-fatal in isolated store tests that mock pinia partially.
      }
      const sessionIdsToTeardown: string[] = []
      for (const tab of this.tabs) {
        if (tab.sessionId) {
          sessionIdsToTeardown.push(tab.sessionId)
          tab.disconnectedSessionId = tab.sessionId
        }
        if (tab.status === 'connected' || tab.status === 'connecting' || tab.connecting) {
          tab.status = 'error'
          tab.statusMessage = 'Background service disconnected'
        }
        tab.sessionId = null
        tab.connecting = false
        tab.connectPromise = null
        tab.preConnectSnapshot = null
        tab.pendingHostKeyMismatch = null
        tab.workspaceRetained = false
      }
      for (const sessionId of sessionIdsToTeardown) {
        void teardownSession(sessionId, undefined, { preserveTails: true }).catch(() => {})
      }
    },

    ensureStatusSubscription(): void {
      this.ensureSidecarLifecycleSubscription()
      if (this.unsubscribeStatus) {
        return
      }
      const notify = useNotify()
      this.unsubscribeStatus = onEvent<SessionStatusEvent>(EVENT_CHANNELS.sessionStatus, (evt) => {
        const tab = this.tabs.find((t) => t.sessionId === evt.sessionId)
        if (!tab) {
          return
        }
        // Publish connected alongside the first directory request when session:open resolves.
        if (evt.status === 'connected' && tab.connecting) return
        const wasConnected = tab.status === 'connected'
        tab.status = evt.status
        if (evt.status === 'connected') {
          tab.hadConnected = true
        }
        tab.statusMessage = evt.message ?? null
        if (wasConnected && (evt.status === 'error' || evt.status === 'disconnected') && !this.sidecarDisconnectedReason) {
          tab.workspaceRetained = true
        }
        if (wasConnected && evt.status === 'error') {
          if (this.sidecarDisconnectedReason) return
          const showsReconnectBanner =
            tab.tabId === this.activeTabId &&
            ((tab.siteId !== null && useSitesStore().sites.some((s) => s.id === tab.siteId)) ||
              (Boolean(tab.quickConnectInput) && tab.hadConnected))
          notify.error(
            'Connection lost',
            tab.label ? `${tab.label}: ${evt.message ?? ''}` : evt.message,
            showsReconnectBanner ? { toast: false } : undefined
          )
          try {
            useReviewPromptStore().recordTechnicalError()
          } catch {
          }
          try {
            useCompanionStore().notifyWorkspaceError({
              scopeKey: evt.sessionId,
              category: 'ssh-connect',
              hostLabel: tab.hostLabel ?? tab.label ?? undefined,
              error: evt.message || 'SSH connection dropped unexpectedly',
              suppressNotice: true
            })
          } catch {
            // Non-fatal in isolated store tests.
          }
        }
      })
      this.unsubscribeProgress = onEvent<SessionProgressEvent>(EVENT_CHANNELS.sessionProgress, (evt) => {
        const tab = this.tabs.find((t) => t.sessionId === evt.sessionId)
        if (!tab) return
        tab.progressMessages.push(evt.message)
      })
      this.unsubscribeHostInfo = onEvent<SessionHostInfoEvent>(EVENT_CHANNELS.sessionHostInfo, (evt) => {
        const tab = this.tabs.find((t) => t.sessionId === evt.sessionId)
        if (!tab) return
        tab.remoteHostInfo = evt.info
      })
    },

    /** Opens a new picker tab (site not chosen yet) and activates it. */
    openNewTab(): void {
      const tab = freshTab()
      this.tabs.push(tab)
      this.activeTabId = tab.tabId
    },

    setActiveTab(tabId: string): void {
      if (this.tabs.some((t) => t.tabId === tabId)) {
        this.activeTabId = tabId
      }
    },

    ensureKeyboardInteractiveSubscription(): void {
      if (this.unsubscribeKeyboardInteractive) {
        return
      }
      this.unsubscribeKeyboardInteractive = onEvent<KeyboardInteractiveRequestEvent>(
        EVENT_CHANNELS.keyboardInteractivePrompt,
        (evt) => {
          if (!this.tabs.some((t) => t.sessionId === evt.sessionId)) {
            return
          }
          this.pendingKeyboardPrompts.push(evt)
        }
      )
    },

    ensureHostKeySubscription(): void {
      if (this.unsubscribeHostKey) {
        return
      }
      this.unsubscribeHostKey = onEvent<HostKeyPromptEvent>(EVENT_CHANNELS.hostKeyPrompt, (evt) => {
        if (!this.tabs.some((t) => t.sessionId === evt.sessionId)) {
          return
        }
        this.pendingHostKeyPrompts.push(evt)
      })
    },

    clearPromptsForSession(sessionId: string | null): void {
      if (!sessionId) return
      this.pendingKeyboardPrompts = this.pendingKeyboardPrompts.filter((p) => p.sessionId !== sessionId)
      this.pendingHostKeyPrompts = this.pendingHostKeyPrompts.filter((p) => p.sessionId !== sessionId)
    },

    async respondHostKey(requestId: string, accept: boolean): Promise<void> {
      const pending = this.pendingHostKeyPrompts.find((p) => p.requestId === requestId)
      if (!pending) {
        return
      }
      await invoke<void>(INVOKE_CHANNELS.sessionHostKeyRespond, { requestId: pending.requestId, accept })
      this.pendingHostKeyPrompts = this.pendingHostKeyPrompts.filter((p) => p.requestId !== requestId)
    },

    /** Submits the user's answers to the specified keyboard-interactive challenge (e.g. a typed OTP code). */
    async respondKeyboardInteractive(requestId: string, responses: string[]): Promise<void> {
      const pending = this.pendingKeyboardPrompts.find((p) => p.requestId === requestId)
      if (!pending) {
        return
      }
      await invoke<void>(INVOKE_CHANNELS.sessionKeyboardInteractiveRespond, {
        requestId: pending.requestId,
        responses
      })
      this.pendingKeyboardPrompts = this.pendingKeyboardPrompts.filter((p) => p.requestId !== requestId)
    },

    /** User dismissed the challenge without answering — sends empty answers, which the server will simply reject as failed auth. */
    async cancelKeyboardInteractive(requestId: string): Promise<void> {
      const pending = this.pendingKeyboardPrompts.find((p) => p.requestId === requestId)
      if (!pending) {
        return
      }
      await this.respondKeyboardInteractive(requestId, pending.prompts.map(() => ''))
    },

    /** Shared connect path for both quick-connect and saved-site connect — defaults to the active tab unless `targetTabId` is given. */
    async openSession(
      request: ConnectRequest,
      label: string,
      hostLabel: string,
      siteId: string | null,
      trustedHostKey?: { host: string; port: number },
      targetTabId?: string
    ): Promise<void> {
      this.ensureStatusSubscription()
      this.ensureKeyboardInteractiveSubscription()
      this.ensureHostKeySubscription()
      const tab = (targetTabId ? this.tabs.find((t) => t.tabId === targetTabId) : undefined) ?? this.activeTab
      tab.preConnectSnapshot = {
        siteId: tab.siteId,
        label: tab.label,
        hostLabel: tab.hostLabel,
        status: tab.status,
        hadConnected: tab.hadConnected,
        quickConnectInput: tab.quickConnectInput ? { ...tab.quickConnectInput } : undefined
      }
      const priorSid = tab.sessionId ?? tab.disconnectedSessionId ?? null
      const retain = Boolean(priorSid && tab.workspaceRetained && tab.siteId === siteId)
      tab.workspaceRetained = retain
      tab.disconnectedSessionId = null
      tab.connecting = true
      tab.status = 'connecting'
      tab.hadConnected = retain
      const nextSessionId = crypto.randomUUID()
      tab.sessionId = nextSessionId
      if (priorSid) {
        this.clearPromptsForSession(priorSid)
        if (retain) {
          carrySessionState(priorSid, nextSessionId)
        } else {
          void teardownSession(priorSid, nextSessionId)
        }
        void invoke<void>(INVOKE_CHANNELS.sessionClose, priorSid).catch(() => {})
      }
      tab.progressMessages = []
      tab.statusMessage = null
      tab.pendingHostKeyMismatch = null
      tab.remoteHostInfo = null
      tab.label = label
      tab.hostLabel = hostLabel
      tab.siteId = siteId
      if (siteId !== null) {
        tab.quickConnectInput = undefined
        ephemeralQuickSecrets.delete(tab.tabId)
      }
      void this.persistOpenTabs()
      // Tracked on the tab itself so closeTab() can await this exact attempt instead of
      // detaching the tab while a session is still being opened underneath it (which would
      // otherwise orphan a real SSH connection with no UI path left to close it).
      const attempt = this.performOpenSession(tab, request, label, hostLabel, siteId, trustedHostKey)
      tab.connectPromise = attempt
      return attempt
    },

    /** The actual connect body, split out from {@link openSession} so its own promise can be assigned to `tab.connectPromise` before this starts running, instead of self-referencing a variable being initialized. */
    async performOpenSession(
      tab: SessionTab,
      request: ConnectRequest,
      label: string,
      hostLabel: string,
      siteId: string | null,
      trustedHostKey?: { host: string; port: number }
    ): Promise<void> {
      const notify = useNotify()
      const startedSessionId = tab.sessionId
      const isAbandoned = (): boolean =>
        tab.sessionId !== startedSessionId || !this.tabs.some((t) => t.tabId === tab.tabId)
      try {
        const result = await invoke<SessionOpenResult>(INVOKE_CHANNELS.sessionOpen, {
          ...request,
          sessionId: tab.sessionId,
          trustedHostKey
        })
        if (isAbandoned()) {
          return
        }
        if (tab.status === 'error' || tab.status === 'disconnected') return
        const siteRemotePath = 'quickConnect' in request
          ? request.quickConnect.remoteInitialPath
          : useSitesStore().sites.find((site) => site.id === request.siteId)?.remoteInitialPath
        const remoteFs = useRemoteFsStore()
        const retained = Boolean(tab.workspaceRetained)
        const loadStartPath = (): Promise<boolean> =>
          siteRemotePath
            ? remoteFs.loadForSession(result.sessionId, siteRemotePath)
            : remoteFs.loadForSession(result.sessionId)
        const retainedFolder = retained ? remoteFs.bySession[result.sessionId]?.currentPath : undefined
        const initialLoad = retainedFolder
          ? remoteFs.loadForSession(result.sessionId, retainedFolder, { forceRefresh: true }).then((ok) => {
              if (ok || isAbandoned()) return ok
              remoteFs.ensureBucket(result.sessionId).currentPath = ''
              return loadStartPath()
            })
          : loadStartPath()
        void initialLoad.then((ok) => {
          if (isAbandoned()) return
          if (!ok) {
            try {
              useReviewPromptStore().recordTechnicalError()
            } catch {
            }
            return
          }
          if (tab.status !== 'connected') return
          try {
            useReviewPromptStore().recordSshSuccess()
          } catch {
          }
        })
        tab.status = result.status
        tab.hadConnected = result.status === 'connected'
        if (result.status === 'connected') {
          try {
            useCompanionStore().clearWorkspaceError(tab.tabId)
          } catch {
            // Non-fatal in isolated store tests.
          }
        }
        tab.connecting = false
        tab.preConnectSnapshot = null
        tab.workspaceRetained = false
        notify.dismiss('Connection lost')
        notify.dismiss('Connection failed')
        notify.success(`Connected to ${label}`)
        const terminals = useTerminalStreamsStore()
        const staleTerminal = retained ? terminals.disposeForSession(result.sessionId).catch(() => {}) : null
        void (staleTerminal
          ? staleTerminal.then(() => terminals.ensureTerminal(result.sessionId))
          : terminals.ensureTerminal(result.sessionId)
        ).catch(() => {})
        const siteLocalPath =
          result.localInitialPath ??
          ('quickConnect' in request
            ? request.quickConnect.localInitialPath
            : useSitesStore().sites.find((s) => s.id === request.siteId)?.localInitialPath)
        if (siteLocalPath && !retained && this.activeTabId === tab.tabId) {
          const localFs = useLocalFsStore()
          await localFs.load(siteLocalPath)
          if (isAbandoned()) {
            return
          }
          if (localFs.error) {
            notify.error('Local start path unavailable', localFs.error)
            if (!localFs.currentPath) {
              await localFs.load()
              if (isAbandoned()) {
                return
              }
            }
          }
        }
      } catch (e) {
        if (startedSessionId) {
          this.clearPromptsForSession(startedSessionId)
          if (!tab.workspaceRetained || isAbandoned()) {
            void teardownSession(startedSessionId, undefined, { preserveTails: true }).catch(() => {})
          }
        }
        if (isAbandoned()) {
          return
        }
        tab.status = 'error'
        tab.statusMessage = e instanceof Error ? e.message : String(e)
        tab.preConnectSnapshot = null
        const errMsg = tab.statusMessage
        const category =
          e instanceof IpcError && e.code === 'HOST_KEY_MISMATCH'
            ? 'host-key'
            : /\b(proxy|socks5?)\b/i.test(errMsg)
              ? 'proxy'
              : /\b(jump\s*host|bastion|hop\s*\d)\b/i.test(errMsg)
                ? 'bastion'
                : 'ssh-connect'
        const sidecarDown = Boolean(this.sidecarDisconnectedReason)
        if (!sidecarDown) {
          try {
            useReviewPromptStore().recordTechnicalError()
          } catch {
          }
          try {
            useCompanionStore().notifyWorkspaceError({
              scopeKey: tab.tabId,
              category,
              hostLabel: hostLabel || label,
              error: errMsg,
              suppressNotice: true
            })
          } catch {
            // Non-fatal in isolated store tests.
          }
        }
        if (e instanceof IpcError && e.code === 'HOST_KEY_MISMATCH') {
          tab.pendingHostKeyMismatch = { message: e.message, request, label, hostLabel, siteId, hostKey: e.hostKey }
        } else if (!sidecarDown) {
          const showsReconnectBanner =
            tab.tabId === this.activeTabId &&
            ((siteId !== null && useSitesStore().sites.some((s) => s.id === siteId)) ||
              Boolean(tab.quickConnectInput))
          notify.error('Connection failed', tab.statusMessage, showsReconnectBanner ? { toast: false } : undefined)
        }
        throw e
      } finally {
        if (!isAbandoned()) {
          tab.connecting = false
          tab.connectPromise = null
        }
      }
    },

    reloadRecentQuickConnects(): void {
      this.recentQuickConnects = loadRecentQuickConnects()
    },

    recordRecentQuickConnect(input: Omit<QuickConnectInput, 'password' | 'passphrase'>): void {
      const entry = toRecentEntry(input)
      const filtered = this.recentQuickConnects.filter(
        (item) => !(item.host === entry.host && item.port === entry.port && item.username === entry.username)
      )
      this.recentQuickConnects = [entry, ...filtered].slice(0, MAX_RECENT_QUICK_CONNECTS)
      saveRecentQuickConnects(this.recentQuickConnects)
    },

    async promoteTabToSite(tabId: string, site: Site): Promise<void> {
      const tab = this.tabs.find((t) => t.tabId === tabId)
      if (!tab) {
        return
      }
      const fromKey = resolveConnectionFilterKey(tab)
      if (fromKey) {
        const filters = useFileFiltersStore()
        filters.getFilter(fromKey, resolveLegacyConnectionFilterKey(tab))
        filters.migrateConnectionFilter(fromKey, `site:${site.id}`)
      }
      const destinationKey = resolveConnectionFilterKey({ ...tab, siteId: null, quickConnectInput: site })
      if (!tab.siteId && tab.quickConnectInput && fromKey && fromKey === destinationKey) {
        await useBookmarksStore().copyEndpointToSite(fromKey, site.id)
        if (!this.tabs.includes(tab) || resolveConnectionFilterKey(tab) !== fromKey) return
      }
      tab.siteId = site.id
      tab.label = site.name
      tab.quickConnectInput = undefined
      ephemeralQuickSecrets.delete(tabId)
      void this.persistOpenTabs()
    },

    workInTabs(tabIds: string[]): string[] {
      const sessionIds = new Set(
        this.tabs
          .filter((t) => tabIds.includes(t.tabId))
          .flatMap((t) => [t.sessionId, t.disconnectedSessionId])
          .filter((id): id is string => Boolean(id))
      )
      return listActiveWork(sessionIds)
    },

    async requestCloseTab(tabId: string): Promise<void> {
      const work = this.workInTabs([tabId])
      if (work.length && !(await askToEndWork('Close this tab?', 'Close tab', work))) return
      await this.closeTab(tabId)
    },

    async requestDisconnectTabs(tabIds: string[]): Promise<boolean> {
      const work = this.workInTabs(tabIds)
      if (work.length && !(await askToEndWork('Disconnect?', 'Disconnect', work))) return false
      for (const tabId of tabIds) {
        await this.disconnectTab(tabId)
      }
      return true
    },

    async connect(input: QuickConnectInput): Promise<void> {
      const tab = this.activeTab
      const sameServer =
        tab.siteId === null &&
        tab.quickConnectInput?.host === input.host &&
        tab.quickConnectInput.port === input.port &&
        tab.quickConnectInput.username === input.username
      const work = sameServer ? [] : this.workInTabs([tab.tabId])
      if (work.length && !(await askToEndWork('Connect to a different server?', 'Disconnect and connect', work))) return
      if (!sameServer) {
        tab.workspaceRetained = false
        useSyncBrowsingStore().clearTab(tab.tabId)
      }
      const priorQuickConnect = tab.quickConnectInput ? { ...tab.quickConnectInput } : undefined
      const sanitized = sanitizeQuickConnectInput(input)
      tab.quickConnectInput = sanitized
      if (input.password || input.passphrase) {
        ephemeralQuickSecrets.set(tab.tabId, {
          password: input.password || undefined,
          passphrase: input.passphrase || undefined
        })
      } else {
        ephemeralQuickSecrets.delete(tab.tabId)
      }
      this.recordRecentQuickConnect(sanitized)
      const attempt = this.openSession(
        { quickConnect: input },
        input.name || input.host,
        `${input.username}@${input.host}`,
        null
      )
      if (tab.preConnectSnapshot) {
        tab.preConnectSnapshot.quickConnectInput = priorQuickConnect
      }
      await attempt
    },

    /** User accepted a changed host key after being warned — retries the exact same connect attempt with the override set. */
    async acceptHostKeyAndRetry(tabId: string): Promise<void> {
      const tab = this.tabs.find((t) => t.tabId === tabId)
      const pending = tab?.pendingHostKeyMismatch
      if (!tab || !pending) {
        return
      }
      tab.pendingHostKeyMismatch = null
      this.setActiveTab(tabId)
      await this.openSession(pending.request, pending.label, pending.hostLabel, pending.siteId, pending.hostKey)
    },

    /** User declined a changed host key — just clears the warning, leaving the tab in its error state. */
    dismissHostKeyMismatch(tabId: string): void {
      const tab = this.tabs.find((t) => t.tabId === tabId)
      if (tab) {
        tab.pendingHostKeyMismatch = null
      }
    },

    /** Clears an initial-connect Quick Connect error so switching auth modes removes stale alerts. */
    clearQuickConnectError(tabId: string): void {
      const tab = this.tabs.find((t) => t.tabId === tabId)
      if (!tab || tab.siteId !== null || tab.hadConnected || tab.status !== 'error') {
        return
      }
      tab.status = null
      tab.statusMessage = null
    },

    /** Connects to a saved site — switches to an already-open/connecting tab for the same site unless `forceNewTab` is set. */
    async connectToSite(site: Site, options?: { newTabIfBusy?: boolean; forceNewTab?: boolean }): Promise<void> {
      const existing = !options?.forceNewTab
        ? this.tabs.find(
            (t) => t.siteId === site.id && t.tabId !== this.activeTabId && (t.status === 'connected' || t.connecting)
          )
        : undefined
      if (existing) {
        const previousTab = this.activeTab
        const previousWasEmptyPicker =
          previousTab.sessionId === null &&
          previousTab.siteId === null &&
          previousTab.status === null &&
          !previousTab.connecting
        this.setActiveTab(existing.tabId)
        if (previousWasEmptyPicker && previousTab.tabId !== existing.tabId) {
          this.tabs = this.tabs.filter((t) => t.tabId !== previousTab.tabId)
        }
        return
      }
      if ((options?.newTabIfBusy || options?.forceNewTab) && (this.activeTab.connecting || this.activeTab.sessionId !== null || this.activeTab.siteId !== null)) {
        this.openNewTab()
      } else if (this.activeTab.connecting) {
        // A second request from the picker would redirect the in-flight picker tab to a different site.
        return
      } else if (this.activeTab.sessionId !== null) {
        // Never overwrite and orphan an already-live session on the active tab (e.g. via CommandPalette).
        this.openNewTab()
      }
      await this.openSession({ siteId: site.id }, site.name, `${site.username}@${site.host}`, site.id)
    },

    async reconnectAll(): Promise<void> {
      const sitesStore = useSitesStore()
      const notify = useNotify()
      const gen = this.reconnectAllGen
      const targets = [...this.restoredSiteTabs]
      let failed = 0
      for (const tab of targets) {
        if (this.reconnectAllGen !== gen) {
          break
        }
        const site = sitesStore.sites.find((s) => s.id === tab.siteId)
        if (!site) {
          continue
        }
        try {
          await this.openSession(
            { siteId: site.id },
            site.name,
            `${site.username}@${site.host}`,
            site.id,
            undefined,
            tab.tabId
          )
        } catch {
          failed += 1
        }
      }
      if (failed > 0 && this.reconnectAllGen === gen) {
        notify.error('Reconnect incomplete', `${failed} of ${targets.length} restored tabs failed to connect`)
      }
    },

    async cancelConnect(tabId: string): Promise<void> {
      this.reconnectAllGen += 1
      const tab = this.tabs.find((t) => t.tabId === tabId)
      if (!tab || !tab.connecting || !tab.sessionId) {
        return
      }
      const sessionId = tab.sessionId
      const snap = tab.preConnectSnapshot
      if (tab.workspaceRetained) {
        const parkedSessionId = crypto.randomUUID()
        carrySessionState(sessionId, parkedSessionId)
        tab.sessionId = parkedSessionId
        tab.status = 'error'
        tab.statusMessage = null
        tab.progressMessages = []
        tab.connecting = false
        tab.connectPromise = null
        tab.preConnectSnapshot = null
        this.clearPromptsForSession(sessionId)
        await invoke<void>(INVOKE_CHANNELS.sessionClose, sessionId)
        return
      }
      const preserveTails = snap?.hadConnected === true
      if (preserveTails) tab.disconnectedSessionId = sessionId
      tab.sessionId = null
      tab.status = snap?.status ?? null
      tab.statusMessage = null
      tab.progressMessages = []
      tab.connecting = false
      tab.connectPromise = null
      tab.hadConnected = snap?.hadConnected ?? false
      tab.siteId = snap?.siteId ?? null
      tab.label = snap?.label ?? null
      tab.hostLabel = snap?.hostLabel ?? null
      tab.quickConnectInput = snap?.quickConnectInput
      tab.preConnectSnapshot = null
      if (!snap?.quickConnectInput) {
        ephemeralQuickSecrets.delete(tab.tabId)
      }
      this.clearPromptsForSession(sessionId)
      void this.persistOpenTabs()
      try {
        await invoke<void>(INVOKE_CHANNELS.sessionClose, sessionId)
      } finally {
        await teardownSession(sessionId, undefined, { preserveTails })
      }
    },

    /** Disconnects a tab's live SSH/SFTP session while keeping the tab (and any ephemeral Quick Connect secrets) for reconnect. */
    async disconnectTab(tabId: string): Promise<void> {
      const tab = this.tabs.find((t) => t.tabId === tabId)
      if (!tab || (!tab.sessionId && tab.status !== 'connected' && !tab.connecting)) {
        return
      }
      const sid = tab.sessionId
      this.clearPromptsForSession(sid)
      useSyncBrowsingStore().clearTab(tabId)
      tab.workspaceRetained = false
      tab.sessionId = null
      tab.status = 'disconnected'
      tab.connecting = false
      tab.connectPromise = null
      tab.statusMessage = null
      tab.pendingHostKeyMismatch = null
      tab.remoteHostInfo = null
      tab.preConnectSnapshot = null
      if (sid) {
        try {
          await invoke<void>(INVOKE_CHANNELS.sessionClose, sid)
        } finally {
          await teardownSession(sid)
        }
      }
    },

    /** Reconnects a disconnected or errored tab (saved site or Quick Connect). */
    async reconnectTab(tabId: string): Promise<void> {
      const tab = this.tabs.find((t) => t.tabId === tabId)
      if (!tab || tab.connecting) {
        return
      }
      this.setActiveTab(tabId)
      if (tab.siteId) {
        const site = useSitesStore().sites.find((s) => s.id === tab.siteId)
        if (site) {
          await this.openSession({ siteId: site.id }, site.name, `${site.username}@${site.host}`, site.id)
        } else {
          tab.status = null
          tab.statusMessage = null
        }
        return
      }
      if (tab.quickConnectInput) {
        const secret = ephemeralQuickSecrets.get(tabId)
        if (tab.quickConnectInput.authMethod !== 'password' || secret?.password) {
          await this.connect({ ...tab.quickConnectInput, ...secret })
        } else {
          tab.status = null
          tab.statusMessage = null
        }
      }
    },

    /** Opens a new tab cloned from an existing tab and connects it (when backed by a site or reusable Quick Connect credentials). */
    async duplicateTab(tabId: string): Promise<void> {
      const source = this.tabs.find((t) => t.tabId === tabId)
      if (!source) {
        return
      }
      const newTab = freshTab()
      this.tabs.push(newTab)
      this.activeTabId = newTab.tabId
      const secret = ephemeralQuickSecrets.get(tabId)
      if (secret) {
        ephemeralQuickSecrets.set(newTab.tabId, { ...secret })
      }
      if (source.siteId) {
        const site = useSitesStore().sites.find((s) => s.id === source.siteId)
        if (site) {
          await this.openSession({ siteId: site.id }, site.name, `${site.username}@${site.host}`, site.id)
        }
      } else if (source.quickConnectInput) {
        if (source.quickConnectInput.authMethod !== 'password' || secret?.password) {
          await this.connect({ ...source.quickConnectInput, ...secret })
        } else {
          newTab.quickConnectInput = { ...source.quickConnectInput }
          newTab.label = source.label
          newTab.hostLabel = source.hostLabel
        }
      }
    },

    /** Closes every open tab except `keepTabId`. */
    async closeOtherTabs(keepTabId: string): Promise<void> {
      if (!this.tabs.some((t) => t.tabId === keepTabId)) {
        return
      }
      const toClose = this.tabs.filter((t) => t.tabId !== keepTabId)
      const work = this.workInTabs(toClose.map((t) => t.tabId))
      if (work.length && !(await askToEndWork('Close other tabs?', 'Close tabs', work))) return
      this.setActiveTab(keepTabId)
      // Every closeTab updates the visible tab list before its first await.
      // Do not serialize native SSH shutdowns: one hung close must not block the rest.
      const closing = toClose.map((tab) => this.closeTab(tab.tabId, false))
      if (toClose.length > 0) {
        void this.persistOpenTabs()
      }
      await Promise.allSettled(closing)
    },

    /** Unlinks or closes tabs referencing deleted saved sites so no ghost siteId remains. */
    async unlinkDeletedSites(siteIds: string[]): Promise<void> {
      if (siteIds.length === 0) return
      const deleted = new Set(siteIds)
      const toClose: string[] = []
      for (const tab of this.tabs) {
        if (tab.preConnectSnapshot?.siteId && deleted.has(tab.preConnectSnapshot.siteId)) {
          tab.preConnectSnapshot.siteId = null
        }
        if (!tab.siteId || !deleted.has(tab.siteId)) continue
        if (tab.status === 'connected' || tab.connecting) {
          tab.siteId = null
        } else {
          toClose.push(tab.tabId)
        }
      }
      const closing = toClose.map((tabId) => this.closeTab(tabId, false))
      void this.persistOpenTabs()
      await Promise.allSettled(closing)
    },

    /** Removes a tab immediately so a slow or failed SSH teardown never blocks the site picker. */
    async closeTab(tabId: string, persist = true): Promise<void> {
      const closedIndex = this.tabs.findIndex((t) => t.tabId === tabId)
      if (closedIndex === -1) {
        return
      }
      const tab = this.tabs[closedIndex]
      const sid = tab.sessionId
      const disconnectedSid = tab.disconnectedSessionId ?? null
      const pendingConnect = tab.connectPromise
      tab.sessionId = null
      tab.disconnectedSessionId = null
      tab.connecting = false
      tab.connectPromise = null
      this.clearPromptsForSession(sid ?? disconnectedSid)
      useSyncBrowsingStore().clearTab(tabId)
      ephemeralQuickSecrets.delete(tabId)

      // Update the visible tab state without ever exposing an empty `tabs` array
      // to synchronous watchers (e.g. CompareDialog/SyncDialog) before IPC teardown.
      const remaining = this.tabs.filter((t) => t.tabId !== tabId)
      if (remaining.length === 0) {
        const replacement = freshTab()
        this.$patch({
          tabs: [replacement],
          activeTabId: replacement.tabId
        })
      } else {
        const nextActiveTabId =
          this.activeTabId === tabId
            ? remaining[Math.min(closedIndex, remaining.length - 1)].tabId
            : this.activeTabId
        this.$patch({
          activeTabId: nextActiveTabId,
          tabs: remaining
        })
      }
      if (persist) {
        void this.persistOpenTabs()
      }

      if (!sid) {
        if (disconnectedSid) {
          void useTailStreamsStore().closeForSession(disconnectedSid).catch(() => {})
          void invoke<void>(INVOKE_CHANNELS.sessionClose, disconnectedSid).catch(() => {})
        }
        return
      }
      try {
        await invoke<void>(INVOKE_CHANNELS.sessionClose, sid)
        if (pendingConnect) {
          await pendingConnect.catch(() => undefined)
        }
      } catch (error) {
        useNotify().error(
          'Could not close SSH session',
          error instanceof Error ? error.message : String(error)
        )
      } finally {
        try {
          await teardownSession(sid)
        } catch (error) {
          useNotify().error(
            'Could not clean up session streams',
            error instanceof Error ? error.message : String(error)
          )
        }
      }
    }
  }
})
