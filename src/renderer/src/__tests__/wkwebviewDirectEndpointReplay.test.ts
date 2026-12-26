import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNativeWebKitTransport } from '../bridge/wkwebviewTransport'
import { createNeutralinoApi } from '../bridge/neutralinoApi'

interface DirectEndpointPayload {
  port: number
  token: string
}

interface LinuxBridgeHarness {
  receiveSidecarDirectEndpoint: (payload: DirectEndpointPayload) => void
  attachBridge: () => void
  exitSidecar: () => void
  setSidecarRunning: (running: boolean) => void
  createClient: () => {
    transport: ReturnType<typeof createNativeWebKitTransport>
    api: ReturnType<typeof createNeutralinoApi>
  }
}

function createLinuxBridgeHarness(): LinuxBridgeHarness {
  let sidecarRunning = true
  let attached = false
  let pendingDirectEndpoint: string | null = null
  let lastDirectEndpointEvent: string | null = null

  const cacheEvent = (payload: DirectEndpointPayload): string =>
    JSON.stringify({ channel: 'sidecar:directEndpoint', payload })

  const receiveSidecarDirectEndpoint = (payload: DirectEndpointPayload): void => {
    const serialized = cacheEvent(payload)
    if (attached) {
      lastDirectEndpointEvent = serialized
    } else {
      pendingDirectEndpoint = serialized
    }
  }

  const attachBridge = (): void => {
    attached = true
    const drained = sidecarRunning ? pendingDirectEndpoint : null
    pendingDirectEndpoint = null
    if (drained) {
      lastDirectEndpointEvent = drained
    }
  }

  const exitSidecar = (): void => {
    sidecarRunning = false
    pendingDirectEndpoint = null
    lastDirectEndpointEvent = null
  }

  const setSidecarRunning = (running: boolean): void => {
    sidecarRunning = running
  }

  const createClient = () => {
    const transport = createNativeWebKitTransport({
      postMessage: (raw) => {
        const msg = raw as { id: number; op: string }
        if (msg.op === 'init') {
          const hook = window.__ferryNative
          hook?.reply(msg.id, null)
          if (sidecarRunning) {
            const cached = lastDirectEndpointEvent
            queueMicrotask(() => {
              if (!sidecarRunning || window.__ferryNative !== hook) {
                return
              }
              hook?.emit('sidecar:ready', {})
              if (cached) {
                hook?.emit('rpc_event', JSON.parse(cached))
              }
            })
          }
          return
        }
        if (msg.op === 'stats') {
          window.__ferryNative?.reply(msg.id, {
            loaded: ['js.ferry.sidecar'],
            connected: sidecarRunning ? ['js.ferry.sidecar'] : []
          })
          return
        }
        if (msg.op === 'sidecar') {
          window.__ferryNative?.reply(msg.id, null)
        }
      }
    })
    const api = createNeutralinoApi(transport)
    return { transport, api }
  }

  return {
    receiveSidecarDirectEndpoint,
    attachBridge,
    exitSidecar,
    setSidecarRunning,
    createClient
  }
}

describe('wkwebview direct endpoint replay', () => {
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>

  beforeEach(() => {
    fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('window', {})
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('replays pre-attach direct endpoint on cold start and again after WebKit renderer reload', async () => {
    const bridge = createLinuxBridgeHarness()
    bridge.receiveSidecarDirectEndpoint({ port: 43123, token: 'tok-cold' })
    bridge.attachBridge()
    bridge.attachBridge()

    const coldClient = bridge.createClient()
    coldClient.transport.init()
    await expect(coldClient.transport.waitForDirectEndpoint!(5_000)).resolves.toEqual({
      port: 43123,
      token: 'tok-cold'
    })
    await coldClient.api.stageDroppedFile!('stage-1', 'cold.txt', new File(['cold-start'], 'cold.txt'))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://127.0.0.1:43123/stage-drop?stageId=stage-1&relativePath=cold.txt')
    expect((fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>)['X-Ferry-Token']).toBe('tok-cold')

    const reloadClient = bridge.createClient()
    reloadClient.transport.init()
    await expect(reloadClient.transport.waitForDirectEndpoint!(5_000)).resolves.toEqual({
      port: 43123,
      token: 'tok-cold'
    })
    await reloadClient.api.stageDroppedFile!('stage-2', 'reload.txt', new File(['after-reload'], 'reload.txt'))
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1]?.[0]).toBe('http://127.0.0.1:43123/stage-drop?stageId=stage-2&relativePath=reload.txt')
    expect((fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>)['X-Ferry-Token']).toBe('tok-cold')
  })

  it('clears cached and pre-attach endpoints on sidecar exit and replays fresh endpoint after restart', async () => {
    const preAttachBridge = createLinuxBridgeHarness()
    preAttachBridge.receiveSidecarDirectEndpoint({ port: 43100, token: 'tok-pre-exit' })
    preAttachBridge.exitSidecar()
    preAttachBridge.attachBridge()
    preAttachBridge.setSidecarRunning(true)

    const preExitClient = preAttachBridge.createClient()
    preExitClient.transport.init()
    await expect(preExitClient.transport.waitForDirectEndpoint!(50)).resolves.toBeNull()

    const bridge = createLinuxBridgeHarness()
    bridge.receiveSidecarDirectEndpoint({ port: 43123, token: 'tok-cold' })
    bridge.attachBridge()
    bridge.exitSidecar()

    const stoppedClient = bridge.createClient()
    stoppedClient.transport.init()
    await expect(stoppedClient.transport.waitForDirectEndpoint!(50)).resolves.toBeNull()

    vi.useFakeTimers()
    try {
      bridge.setSidecarRunning(true)
      const clearedClient = bridge.createClient()
      clearedClient.transport.init()
      const uploadPromise = clearedClient.api.stageDroppedFile!(
        'stage-3',
        'after-exit.txt',
        new File(['stale-check'], 'after-exit.txt')
      )
      const rejection = expect(uploadPromise).rejects.toThrow('Direct sidecar streaming endpoint is unavailable')
      await vi.advanceTimersByTimeAsync(5_000)
      await rejection
      expect(fetchMock).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }

    bridge.receiveSidecarDirectEndpoint({ port: 44999, token: 'tok-fresh' })
    const restartedClient = bridge.createClient()
    restartedClient.transport.init()
    await expect(restartedClient.transport.waitForDirectEndpoint!(5_000)).resolves.toEqual({
      port: 44999,
      token: 'tok-fresh'
    })
  })
})
