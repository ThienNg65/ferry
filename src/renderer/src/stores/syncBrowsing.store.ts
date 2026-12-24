import { defineStore } from 'pinia'
import { useNotify } from '../composables/useNotify'
import {
  applyRelativeMove,
  computeRelativeMove,
  isMissingFolderError,
  parseSyncPath
} from '../utils/syncBrowsing'
import { useLocalFsStore } from './localFs.store'
import { useRemoteFsStore } from './remoteFs.store'
import { useSessionsStore } from './sessions.store'

export type SyncPaneSide = 'local' | 'remote'
type SyncNavKind = 'openDir' | 'goUp' | 'goBack' | 'goForward'

interface SyncBrowsingState {
  enabledByTab: Record<string, boolean>
  seqByTab: Record<string, number>
  pendingMirrorByTab: Record<string, { side: SyncPaneSide; targetPath: string } | undefined>
}

export const useSyncBrowsingStore = defineStore('syncBrowsing', {
  state: (): SyncBrowsingState => ({
    enabledByTab: {},
    seqByTab: {},
    pendingMirrorByTab: {}
  }),

  getters: {
    isTabEnabled(state): (tabId: string | null | undefined) => boolean {
      return (tabId: string | null | undefined) => Boolean(tabId && state.enabledByTab[tabId])
    },
    isEnabled(): boolean {
      return this.isTabEnabled(useSessionsStore().activeTabId)
    },
    canEnable(): boolean {
      const sessions = useSessionsStore()
      if (sessions.status !== 'connected' || !sessions.activeSessionId) {
        return false
      }
      const localFs = useLocalFsStore()
      const remoteFs = useRemoteFsStore()
      return Boolean(localFs.currentPath && remoteFs.currentPath)
    }
  },

  actions: {
    setEnabled(tabId: string, enabled: boolean): void {
      if (enabled) {
        this.enabledByTab[tabId] = true
      } else {
        delete this.enabledByTab[tabId]
        delete this.pendingMirrorByTab[tabId]
        this.seqByTab[tabId] = (this.seqByTab[tabId] ?? 0) + 1
      }
    },

    toggle(tabId?: string): boolean {
      const sessions = useSessionsStore()
      const targetTabId = tabId ?? sessions.activeTabId
      if (!targetTabId) return false
      const notify = useNotify()

      if (this.enabledByTab[targetTabId]) {
        this.setEnabled(targetTabId, false)
        notify.success('Sync Browsing off')
        return false
      }

      if (!this.canEnable) {
        return false
      }

      this.setEnabled(targetTabId, true)
      const localFs = useLocalFsStore()
      const remoteFs = useRemoteFsStore()
      notify.success('Sync Browsing on', `${localFs.currentPath} ↔ ${remoteFs.currentPath}`)
      return true
    },

    pause(tabId: string, title: string, description?: string): void {
      if (!this.enabledByTab[tabId]) return
      this.setEnabled(tabId, false)
      const notify = useNotify()
      if (typeof notify.warn === 'function') {
        notify.warn(title, description)
      } else {
        notify.error(title, description, { transient: true })
      }
    },

    clearTab(tabId: string): void {
      delete this.enabledByTab[tabId]
      delete this.seqByTab[tabId]
      delete this.pendingMirrorByTab[tabId]
    },

    clearAll(): void {
      for (const tabId of Object.keys(this.enabledByTab)) {
        this.setEnabled(tabId, false)
      }
    },

    async navigate(side: SyncPaneSide, kind: SyncNavKind, targetPath?: string): Promise<void> {
      const sessions = useSessionsStore()
      const localFs = useLocalFsStore()
      const remoteFs = useRemoteFsStore()
      const tabId = sessions.activeTabId
      const sessionId = sessions.activeSessionId
      const shouldMirror = Boolean(
        tabId &&
        this.enabledByTab[tabId] &&
        sessions.status === 'connected' &&
        sessionId
      )

      const oppositeSide: SyncPaneSide = side === 'local' ? 'remote' : 'local'
      const sourceFrom = side === 'local' ? localFs.currentPath : remoteFs.currentPath
      const pendingMirror = tabId ? this.pendingMirrorByTab[tabId] : undefined
      const oppositeBefore =
        pendingMirror?.side === oppositeSide
          ? pendingMirror.targetPath
          : oppositeSide === 'remote'
            ? remoteFs.currentPath
            : localFs.currentPath
      let seq = 0
      if (shouldMirror && tabId) {
        seq = (this.seqByTab[tabId] ?? 0) + 1
        this.seqByTab[tabId] = seq
      }

      const primary = side === 'local' ? localFs : remoteFs
      let committed = false
      if (kind === 'openDir') {
        if (!targetPath) return
        committed = await primary.openDir(targetPath)
      } else if (kind === 'goUp') {
        committed = await primary.goUp()
      } else if (kind === 'goBack') {
        committed = await primary.goBack()
      } else {
        committed = await primary.goForward()
      }

      if (!shouldMirror || !committed || !tabId || !sessionId) {
        return
      }
      if (
        this.seqByTab[tabId] !== seq ||
        !this.enabledByTab[tabId] ||
        sessions.activeTabId !== tabId ||
        sessions.status !== 'connected' ||
        sessions.activeSessionId !== sessionId
      ) {
        return
      }

      const sourceAfter =
        side === 'local' ? localFs.currentPath : (remoteFs.bySession[sessionId]?.currentPath ?? '')
      if (!sourceFrom || !sourceAfter || !oppositeBefore) {
        return
      }

      const committedMove = computeRelativeMove(sourceFrom, sourceAfter)
      if (committedMove.kind === 'same') {
        return
      }

      const move =
        kind === 'openDir' && targetPath && parseSyncPath(targetPath)
          ? computeRelativeMove(sourceFrom, targetPath)
          : committedMove

      if (move.kind === 'same') {
        return
      }

      if (move.kind === 'unrelated') {
        this.pause(
          tabId,
          'Sync Browsing paused',
          `Navigated outside the synced folder tree on ${side}.`
        )
        return
      }

      const applied = applyRelativeMove(oppositeBefore, move)
      if (applied.kind === 'out-of-bounds') {
        this.pause(
          tabId,
          'Sync Browsing paused',
          `Cannot move above the root folder on ${oppositeSide}.`
        )
        return
      }
      if (applied.kind === 'invalid') {
        this.pause(
          tabId,
          'Sync Browsing paused',
          `Could not resolve matching folder on ${oppositeSide}.`
        )
        return
      }

      this.pendingMirrorByTab[tabId] = { side: oppositeSide, targetPath: applied.targetPath }
      let mirrorError: unknown = null
      let mirrorCommitted = false
      try {
        mirrorCommitted =
          oppositeSide === 'remote'
            ? await remoteFs.loadForSession(sessionId, applied.targetPath, {
                silentError: true,
                onError: (err) => {
                  mirrorError = err
                }
              })
            : await localFs.load(applied.targetPath, {
                silentError: true,
                onError: (err) => {
                  mirrorError = err
                }
              })
      } finally {
        if (this.seqByTab[tabId] === seq) {
          delete this.pendingMirrorByTab[tabId]
        }
      }

      if (this.seqByTab[tabId] !== seq || !this.enabledByTab[tabId]) {
        return
      }

      if (!mirrorCommitted && mirrorError !== null) {
        if (isMissingFolderError(mirrorError)) {
          this.pause(
            tabId,
            `Folder not found on ${oppositeSide} — Sync Browsing paused`,
            applied.targetPath
          )
        } else {
          const reason = mirrorError instanceof Error ? mirrorError.message : String(mirrorError)
          this.pause(
            tabId,
            `Could not open folder on ${oppositeSide} — Sync Browsing paused`,
            reason
          )
        }
      }
    },

    async openDir(side: SyncPaneSide, targetPath: string): Promise<void> {
      await this.navigate(side, 'openDir', targetPath)
    },

    async goUp(side: SyncPaneSide): Promise<void> {
      await this.navigate(side, 'goUp')
    },

    async goBack(side: SyncPaneSide): Promise<void> {
      await this.navigate(side, 'goBack')
    },

    async goForward(side: SyncPaneSide): Promise<void> {
      await this.navigate(side, 'goForward')
    }
  }
})
