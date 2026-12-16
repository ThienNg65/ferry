import { defineStore } from 'pinia'
import {
  EVENT_CHANNELS,
  INVOKE_CHANNELS,
  type ActiveTunnelInfo,
  type TunnelRule,
  type TunnelStatusEvent
} from '@shared/contract'
import { IpcError, invoke, onEvent } from '../api'
import { useNotify } from '../composables/useNotify'
import { useLicenseStore } from './license.store'

interface TunnelsState {
  unsubscribe: (() => void) | null
  unsubscribeSidecarDisconnected: (() => void) | null
  unsubscribeSidecarReady: (() => void) | null
  tunnels: ActiveTunnelInfo[]
  pendingKeys: Record<string, boolean>
  errorsByKey: Record<string, string>
  hydrated: boolean
}

function tunnelKey(sessionId: string, ruleId: string): string {
  return `${sessionId}:${ruleId}`
}

export const useTunnelsStore = defineStore('tunnels', {
  state: (): TunnelsState => ({
    unsubscribe: null,
    unsubscribeSidecarDisconnected: null,
    unsubscribeSidecarReady: null,
    tunnels: [],
    pendingKeys: {},
    errorsByKey: {},
    hydrated: false
  }),

  getters: {
    activeCount: (state): number => state.tunnels.filter((t) => t.status === 'active').length,
    forSession: (state) => {
      return (sessionId: string): ActiveTunnelInfo[] => state.tunnels.filter((t) => t.sessionId === sessionId)
    },
    isPending: (state) => {
      return (sessionId: string, ruleId: string): boolean => Boolean(state.pendingKeys[tunnelKey(sessionId, ruleId)])
    },
    errorFor: (state) => {
      return (sessionId: string, ruleId: string): string | undefined => state.errorsByKey[tunnelKey(sessionId, ruleId)]
    }
  },

  actions: {
    ensureSubscription(): void {
      if (!this.unsubscribeSidecarDisconnected) {
        this.unsubscribeSidecarDisconnected = onEvent(EVENT_CHANNELS.sidecarDisconnected, () => {
          this.tunnels = []
          this.pendingKeys = {}
          this.errorsByKey = {}
          this.hydrated = false
        })
      }
      if (!this.unsubscribeSidecarReady) {
        this.unsubscribeSidecarReady = onEvent(EVENT_CHANNELS.sidecarReady, () => {
          if (!this.hydrated) {
            this.hydrated = true
            void this.hydrate().catch(() => {
              this.hydrated = false
            })
          }
        })
      }
      if (this.unsubscribe) {
        return
      }
      this.unsubscribe = onEvent<TunnelStatusEvent>(EVENT_CHANNELS.tunnelsStatus, (evt) => {
        this.applyEvent(evt)
      })
      if (!this.hydrated) {
        this.hydrated = true
        void this.hydrate().catch(() => {
          this.hydrated = false
        })
      }
    },

    async hydrate(): Promise<void> {
      this.tunnels = await invoke<ActiveTunnelInfo[]>(INVOKE_CHANNELS.tunnelsList)
    },

    applyEvent(evt: TunnelStatusEvent): void {
      const key = tunnelKey(evt.sessionId, evt.ruleId)
      if (evt.status === 'starting') {
        this.pendingKeys[key] = true
        delete this.errorsByKey[key]
        return
      }

      delete this.pendingKeys[key]

      if (evt.status === 'stopped') {
        this.tunnels = this.tunnels.filter((t) => !(t.sessionId === evt.sessionId && t.ruleId === evt.ruleId))
        delete this.errorsByKey[key]
        return
      }

      if (evt.status === 'error') {
        if (evt.error?.message) {
          this.errorsByKey[key] = evt.error.message
        }
        if (evt.tunnel) {
          this.upsertTunnel(evt.tunnel)
        } else {
          this.tunnels = this.tunnels.filter((t) => !(t.sessionId === evt.sessionId && t.ruleId === evt.ruleId))
        }
        return
      }

      if (evt.status === 'active' && evt.tunnel) {
        if (evt.tunnel.lastError) {
          this.errorsByKey[key] = evt.tunnel.lastError
        } else {
          delete this.errorsByKey[key]
        }
        this.upsertTunnel(evt.tunnel)
      }
    },

    upsertTunnel(info: ActiveTunnelInfo): void {
      const idx = this.tunnels.findIndex((t) => t.sessionId === info.sessionId && t.ruleId === info.ruleId)
      if (idx === -1) {
        this.tunnels.push(info)
      } else {
        this.tunnels[idx] = info
      }
    },

    async start(sessionId: string, rule: TunnelRule): Promise<ActiveTunnelInfo | null> {
      if (!useLicenseStore().guard('port_forwarding')) return null
      const notify = useNotify()
      const key = tunnelKey(sessionId, rule.id)
      this.pendingKeys[key] = true
      delete this.errorsByKey[key]
      try {
        const info = await invoke<ActiveTunnelInfo>(INVOKE_CHANNELS.tunnelsStart, { sessionId, rule })
        this.upsertTunnel(info)
        return info
      } catch (e) {
        if (e instanceof IpcError && e.code === 'PRO_REQUIRED') {
          return null
        }
        const message = e instanceof Error ? e.message : String(e)
        this.errorsByKey[key] = message
        notify.error('Tunnel failed to start', message)
        return null
      } finally {
        delete this.pendingKeys[key]
      }
    },

    async stop(sessionId: string, ruleId: string): Promise<void> {
      const notify = useNotify()
      const key = tunnelKey(sessionId, ruleId)
      this.pendingKeys[key] = true
      try {
        await invoke<void>(INVOKE_CHANNELS.tunnelsStop, { sessionId, ruleId })
        this.tunnels = this.tunnels.filter((t) => !(t.sessionId === sessionId && t.ruleId === ruleId))
        delete this.errorsByKey[key]
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e)
        this.errorsByKey[key] = message
        notify.error('Failed to stop tunnel', message)
      } finally {
        delete this.pendingKeys[key]
      }
    }
  }
})
