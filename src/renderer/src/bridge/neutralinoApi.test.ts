import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it, vi } from 'vitest'
import { EVENT_CHANNELS, INVOKE_CHANNELS, SEND_CHANNELS, ok } from '../../../shared/contract'
import {
  createNeutralinoApi,
  decodeB64Deep,
  encodeB64Deep,
  registerBeforeWindowClose,
  registerWindowCloseGuard,
  type NeutralinoTransport
} from './neutralinoApi'

function createFakeTransport(connectedExtensions: string[] = ['js.ferry.sidecar']): {
  transport: NeutralinoTransport
  emit: (event: string, detail: unknown) => void
  dispatched: Array<{ extensionId: string; event: string; data: unknown }>
} {
  const eventHandlers = new Map<string, Set<(detail: unknown) => void>>()
  const dispatched: Array<{ extensionId: string; event: string; data: unknown }> = []

  const emit = (event: string, detail: unknown): void => {
    for (const h of [...(eventHandlers.get(event) ?? [])]) {
      h(detail)
    }
  }

  const transport: NeutralinoTransport = {
    init: vi.fn(),
    onEvent: (event, handler) => {
      let set = eventHandlers.get(event)
      if (!set) {
        set = new Set()
        eventHandlers.set(event, set)
      }
      set.add(handler)
      return () => set.delete(handler)
    },
    dispatchExtension: vi.fn(async (extensionId, event, data) => {
      if (event === 'sidecar:hello') {
        if (connectedExtensions.includes(extensionId)) {
          queueMicrotask(() => emit('sidecar:ready', { extensionId }))
        }
        return
      }
      dispatched.push({ extensionId, event, data })
    }),
    getExtensionStats: vi.fn(async () => ({
      loaded: ['js.ferry.sidecar'],
      connected: connectedExtensions
    })),
    minimizeWindow: vi.fn(async () => {}),
    isWindowMinimized: vi.fn(async () => false),
    maximizeWindow: vi.fn(async () => {}),
    unmaximizeWindow: vi.fn(async () => {}),
    isWindowMaximized: vi.fn(async () => false),
    setFullScreen: vi.fn(async () => {}),
    exitFullScreen: vi.fn(async () => {}),
    isWindowFullScreen: vi.fn(async () => false),
    showWindow: vi.fn(async () => {}),
    setWindowTitle: vi.fn(async () => {}),
    getWindowPosition: vi.fn(async () => ({ x: 100, y: 80 })),
    getWindowSize: vi.fn(async () => ({ width: 1280, height: 800 })),
    setWindowSize: vi.fn(async () => {}),
    moveWindow: vi.fn(async () => {}),
    exitApp: vi.fn(async () => {}),
    showOpenDialog: vi.fn(async () => ['C:\\tmp\\picked.json']),
    showFolderDialog: vi.fn(async () => 'C:\\tmp\\folder'),
    showSaveDialog: vi.fn(async () => 'C:\\tmp\\save.key'),
    readClipboardText: vi.fn(async () => 'pasted text'),
    getKnownPath: vi.fn(async () => 'C:\\Users\\test\\Downloads'),
    logDebug: vi.fn(async () => {}),
    openExternal: vi.fn(async (_url: string) => {}),
    getAppVersion: vi.fn(() => '0.22.0')
  }

  return {
    transport,
    dispatched,
    emit
  }
}

describe('neutralinoApi', () => {
  it('exposes the native external URL opener when supported by the transport', async () => {
    const { transport } = createFakeTransport()
    const api = createNeutralinoApi(transport)

    await expect(api.openExternal?.('https://example.com/path')).resolves.toBeUndefined()
    expect(transport.openExternal).toHaveBeenCalledWith('https://example.com/path')
  })

  it('enforces invoke, send, and on channel whitelists', async () => {
    const { transport } = createFakeTransport()
    const api = createNeutralinoApi(transport)

    await expect(api.invoke('evil:channel')).rejects.toThrow('Blocked invoke on non-whitelisted channel: evil:channel')
    expect(() => api.send('evil:send')).toThrow('Blocked send on non-whitelisted channel: evil:send')
    expect(() => api.on('evil:event', () => {})).toThrow('Blocked listener on non-whitelisted channel: evil:event')
  })

  it('routes host channels through Neutralino transport with IpcResult envelopes', async () => {
    const { transport } = createFakeTransport()
    const api = createNeutralinoApi(transport)

    expect(await api.invoke(INVOKE_CHANNELS.systemGetAppVersion)).toEqual(ok({ version: '0.22.0' }))
    expect(await api.invoke(INVOKE_CHANNELS.systemGetDownloadsPath)).toEqual(
      ok({ path: 'C:\\Users\\test\\Downloads' })
    )
    expect(await api.invoke(INVOKE_CHANNELS.systemClipboardReadText)).toEqual(ok({ text: 'pasted text' }))
    expect(await api.invoke(INVOKE_CHANNELS.dialogPickFile)).toEqual(ok('C:\\tmp\\picked.json'))
    expect(await api.invoke(INVOKE_CHANNELS.dialogPickFolder)).toEqual(ok('C:\\tmp\\folder'))
    expect(await api.invoke(INVOKE_CHANNELS.dialogPickSaveFile, 'id_ed25519')).toEqual(ok('C:\\tmp\\save.key'))
    expect(transport.showSaveDialog).toHaveBeenCalledWith('Save file', { defaultPath: 'id_ed25519' })

    const windowEvents: unknown[] = []
    api.on(EVENT_CHANNELS.windowStateChange, (payload) => windowEvents.push(payload))
    expect(await api.invoke(INVOKE_CHANNELS.windowIsMaximized)).toEqual(ok({ isMaximized: false }))
    expect(await api.invoke(INVOKE_CHANNELS.windowGetState)).toEqual(
      ok({ isMaximized: false, isMinimized: false, isFullScreen: false })
    )
    expect(await api.invoke(INVOKE_CHANNELS.windowMaximizeToggle)).toEqual(ok(undefined))
    expect(transport.maximizeWindow).toHaveBeenCalledTimes(1)
    expect(windowEvents).toEqual([{ isMaximized: true, isMinimized: false, isFullScreen: false }])

    expect(await api.invoke(INVOKE_CHANNELS.windowShow)).toEqual(ok(undefined))
    expect(transport.showWindow).toHaveBeenCalledTimes(1)
    expect(await api.invoke(INVOKE_CHANNELS.windowSetTitle, 'prod — Ferry')).toEqual(ok(undefined))
    expect(transport.setWindowTitle).toHaveBeenCalledWith('prod — Ferry')
    expect(await api.invoke(INVOKE_CHANNELS.windowFullScreenToggle)).toEqual(ok(undefined))
    expect(transport.setFullScreen).toHaveBeenCalledTimes(1)
    expect(await api.invoke(INVOKE_CHANNELS.windowMinimize)).toEqual(ok(undefined))
    expect(transport.minimizeWindow).toHaveBeenCalledTimes(1)
    expect(await api.invoke(INVOKE_CHANNELS.windowClose)).toEqual(ok(undefined))
    expect(transport.exitApp).toHaveBeenCalledTimes(1)
  })

  it('forwards native Neutralino window lifecycle events and flushes bounds before OS close', async () => {
    const { transport, emit } = createFakeTransport()
    const api = createNeutralinoApi(transport)
    const events: unknown[] = []
    api.on(EVENT_CHANNELS.windowStateChange, (payload) => events.push(payload))

    emit('windowMaximize', undefined)
    emit('windowRestore', undefined)
    emit('windowFullScreenEnter', undefined)
    emit('windowFullScreenExit', undefined)
    emit('windowMinimize', undefined)

    expect(events).toEqual([
      { isMaximized: true, isMinimized: false, isFullScreen: false },
      { isMaximized: false, isMinimized: false, isFullScreen: false },
      { isMaximized: false, isMinimized: false, isFullScreen: true },
      { isMaximized: false, isMinimized: false, isFullScreen: false },
      { isMaximized: false, isMinimized: true, isFullScreen: false }
    ])

    const flushed = vi.fn(async () => {})
    const unregister = registerBeforeWindowClose(flushed)
    try {
      emit('windowClose', undefined)
      await vi.waitFor(() => expect(transport.exitApp).toHaveBeenCalledTimes(1))
      expect(flushed).toHaveBeenCalledTimes(1)
    } finally {
      unregister()
    }
  })

  it('correlates concurrent sidecar rpc_invoke calls, queues until ready, and decodes { __b64 } bytes', async () => {
    const { transport, emit, dispatched } = createFakeTransport([])
    const api = createNeutralinoApi(transport)

    const p1 = api.invoke(INVOKE_CHANNELS.settingsGet)
    const p2 = api.invoke(INVOKE_CHANNELS.fsRemoteReadFile, 's1', '/etc/hosts')

    // Queued until sidecar:ready fires.
    await Promise.resolve()
    expect(dispatched).toHaveLength(0)

    emit('sidecar:ready', { extensionId: 'js.ferry.sidecar' })
    await vi.waitFor(() => expect(dispatched).toHaveLength(2))

    const call1 = dispatched[0].data as { id: string; channel: string; args: unknown[] }
    const call2 = dispatched[1].data as { id: string; channel: string; args: unknown[] }
    expect(call1.channel).toBe(INVOKE_CHANNELS.settingsGet)
    expect(call2.channel).toBe(INVOKE_CHANNELS.fsRemoteReadFile)

    // Reply out of order and verify base64 payload restores to Uint8Array.
    emit('rpc_reply', {
      id: call2.id,
      result: ok({ content: { __b64: Buffer.from('hello').toString('base64') } })
    })
    emit('rpc_reply', {
      id: call1.id,
      result: ok({ theme: 'dark' })
    })

    const r2 = (await p2) as { ok: true; data: { content: Uint8Array } }
    expect(r2.ok).toBe(true)
    expect(r2.data.content).toBeInstanceOf(Uint8Array)
    expect(Array.from(r2.data.content)).toEqual(Array.from(Buffer.from('hello')))
    expect(await p1).toEqual(ok({ theme: 'dark' }))
  })

  it('dispatches send channels and broadcasts rpc_event payloads with unsubscribe support', async () => {
    const { transport, emit, dispatched } = createFakeTransport()
    const api = createNeutralinoApi(transport)

    const received: unknown[] = []
    const offFn = (payload: unknown) => received.push(['offFn', payload])
    const dispose = api.on(EVENT_CHANNELS.terminalData, (payload) => received.push(['dispose', payload]))
    api.on(EVENT_CHANNELS.terminalData, offFn)

    emit('rpc_event', {
      channel: EVENT_CHANNELS.terminalData,
      payload: { terminalId: 't1', data: { __b64: Buffer.from('ls\n').toString('base64') } }
    })
    emit('rpc_event', {
      channel: EVENT_CHANNELS.terminalData,
      payload: { terminalId: 't1', data: 'utf8-fast-path\n' }
    })
    expect(received).toHaveLength(4)
    expect(received[2]).toEqual(['dispose', { terminalId: 't1', data: 'utf8-fast-path\n' }])

    dispose()
    api.off(EVENT_CHANNELS.terminalData, offFn)
    emit('rpc_event', {
      channel: EVENT_CHANNELS.terminalData,
      payload: { terminalId: 't1', data: 'ignored' }
    })
    expect(received).toHaveLength(4)

    api.send(SEND_CHANNELS.terminalInput, { terminalId: 't1', data: 'pwd\n' })
    await vi.waitFor(() => expect(dispatched).toHaveLength(1))
    expect(dispatched[0]).toEqual({
      extensionId: 'js.ferry.sidecar',
      event: 'rpc_send',
      data: { channel: SEND_CHANNELS.terminalInput, payload: { terminalId: 't1', data: 'pwd\n' } }
    })
  })

  it('picks a JSON backup via native dialog before forwarding sites:import-json to sidecar', async () => {
    const { transport, emit, dispatched } = createFakeTransport()
    const api = createNeutralinoApi(transport)

    const p = api.invoke(INVOKE_CHANNELS.sitesImportJson)
    await vi.waitFor(() => expect(dispatched).toHaveLength(1))
    expect(transport.showOpenDialog).toHaveBeenCalledWith('Import sites backup', {
      multiSelections: false,
      filters: [{ name: 'Ferry sites backup', extensions: ['json'] }]
    })
    const dispatchedCall = dispatched[0].data as { id: string; channel: string; args: unknown[] }
    expect(dispatchedCall.channel).toBe(INVOKE_CHANNELS.sitesImportJson)
    expect(dispatchedCall.args).toEqual(['C:\\tmp\\picked.json'])

    emit('rpc_reply', { id: dispatchedCall.id, result: ok({ imported: 2, skipped: 1 }) })
    expect(await p).toEqual(ok({ imported: 2, skipped: 1 }))

    // Canceled file picker returns ok(null) without invoking sidecar.
    ;(transport.showOpenDialog as ReturnType<typeof vi.fn>).mockResolvedValueOnce([])
    expect(await api.invoke(INVOKE_CHANNELS.sitesImportJson)).toEqual(ok(null))
    expect(dispatched).toHaveLength(1)
  })

  it('rejects in-flight invoke calls, emits sidecar:disconnected on disconnect, and emits sidecar:ready on reconnect', async () => {
    const { transport, emit, dispatched } = createFakeTransport()
    const api = createNeutralinoApi(transport)
    const disconnectedEvents: unknown[] = []
    const readyEvents: unknown[] = []
    api.on(EVENT_CHANNELS.sidecarDisconnected, (p) => disconnectedEvents.push(p))
    api.on(EVENT_CHANNELS.sidecarReady, (p) => readyEvents.push(p))

    const inFlight = api.invoke(INVOKE_CHANNELS.settingsGet)
    await vi.waitFor(() => expect(dispatched).toHaveLength(1))
    expect(readyEvents).toEqual([{}])
    readyEvents.length = 0

    ;(transport.getExtensionStats as ReturnType<typeof vi.fn>).mockResolvedValue({
      loaded: ['js.ferry.sidecar'],
      connected: []
    })
    emit('extClientDisconnect', 'js.ferry.sidecar')
    await expect(inFlight).rejects.toThrow('Sidecar disconnected before replying')
    expect(disconnectedEvents).toEqual([{ reason: 'Sidecar disconnected before replying' }])

    const nextCall = api.invoke(INVOKE_CHANNELS.settingsGet)
    await Promise.resolve()
    expect(dispatched).toHaveLength(1)

    emit('sidecar:ready', { extensionId: 'js.ferry.sidecar' })
    expect(readyEvents).toEqual([{}])
    await vi.waitFor(() => expect(dispatched).toHaveLength(2))
    const call2 = dispatched[1].data as { id: string }
    emit('rpc_reply', { id: call2.id, result: ok({ theme: 'light' }) })
    expect(await nextCall).toEqual(ok({ theme: 'light' }))
  })

  it('emits sidecar:disconnected on serverOffline and unlocks closeWindowGracefully if exitApp rejects', async () => {
    const { transport, emit } = createFakeTransport()
    const api = createNeutralinoApi(transport)
    const disconnectedEvents: unknown[] = []
    api.on(EVENT_CHANNELS.sidecarDisconnected, (p) => disconnectedEvents.push(p))

    emit('serverOffline', undefined)
    expect(disconnectedEvents).toEqual([{ reason: 'Neutralino server went offline' }])

    ;(transport.exitApp as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('exit blocked'))
    const firstClose = await api.invoke(INVOKE_CHANNELS.windowClose)
    expect(firstClose).toMatchObject({ ok: false, message: 'exit blocked' })

    // Second close attempt is not locked out and succeeds once exitApp resolves
    const secondClose = await api.invoke(INVOKE_CHANNELS.windowClose)
    expect(secondClose).toEqual(ok(undefined))
    expect(transport.exitApp).toHaveBeenCalledTimes(2)
  })

  it('lets the window close guard keep the window open, and closes when the guard fails', async () => {
    const { transport } = createFakeTransport()
    const api = createNeutralinoApi(transport)

    const unregister = registerWindowCloseGuard(async () => false)
    expect(await api.invoke(INVOKE_CHANNELS.windowClose)).toEqual(ok(undefined))
    expect(transport.exitApp).not.toHaveBeenCalled()
    unregister()

    const unregisterFailing = registerWindowCloseGuard(async () => {
      throw new Error('broken')
    })
    await api.invoke(INVOKE_CHANNELS.windowClose)
    expect(transport.exitApp).toHaveBeenCalledTimes(1)
    unregisterFailing()
  })

  it('closes on a second request when the guard is stuck without a dialog, and waits when one is open', async () => {
    const { transport } = createFakeTransport()
    const api = createNeutralinoApi(transport)
    const guard = vi.fn(() => new Promise<boolean>(() => {}))
    const unregister = registerWindowCloseGuard(guard)
    const querySelector = vi.fn((): object | null => ({}))
    vi.stubGlobal('document', { querySelector })

    void api.invoke(INVOKE_CHANNELS.windowClose)
    await api.invoke(INVOKE_CHANNELS.windowClose)
    expect(transport.exitApp).not.toHaveBeenCalled()

    querySelector.mockReturnValue(null)
    await api.invoke(INVOKE_CHANNELS.windowClose)
    expect(transport.exitApp).toHaveBeenCalledTimes(1)
    expect(guard).toHaveBeenCalledTimes(1)
    unregister()
    vi.unstubAllGlobals()
  })

  it('decodeB64Deep leaves normal objects untouched while decoding nested { __b64 }', () => {
    const input = { a: 1, b: [true, { __b64: Buffer.from('abc').toString('base64') }], c: { __b64: 123 } }
    const out = decodeB64Deep(input) as { a: number; b: [boolean, Uint8Array]; c: { __b64: number } }
    expect(out.a).toBe(1)
    expect(out.b[0]).toBe(true)
    expect(Array.from(out.b[1])).toEqual([97, 98, 99])
    expect(out.c).toEqual({ __b64: 123 })
  })

  it('encodeB64Deep encodes nested Uint8Arrays into { __b64 } markers', () => {
    const encoded = encodeB64Deep({ entries: [{ relativePath: 'a.bin', data: new Uint8Array([1, 2, 255]) }] })
    expect(encoded).toEqual({
      entries: [{ relativePath: 'a.bin', data: { __b64: Buffer.from([1, 2, 255]).toString('base64') } }]
    })
  })

  it('times out when sidecar never becomes ready or fails to reply within rpcTimeoutMs', async () => {
    vi.useFakeTimers()
    try {
      const { transport: coldTransport, emit: emitCold } = createFakeTransport([])
      const coldApi = createNeutralinoApi(coldTransport, { readyTimeoutMs: 500, rpcTimeoutMs: 500 })
      const readyPromise = coldApi.invoke(INVOKE_CHANNELS.settingsGet)
      const readyAssertion = expect(readyPromise).rejects.toThrow('Sidecar did not become ready within 500ms')
      await vi.advanceTimersByTimeAsync(500)
      await readyAssertion

      // Subsequent call succeeds once sidecar announces readiness, while slow RPC replies time out.
      emitCold('sidecar:ready', { extensionId: 'js.ferry.sidecar' })
      const slowCall = coldApi.invoke(INVOKE_CHANNELS.settingsGet)
      const rpcAssertion = expect(slowCall).rejects.toThrow('Sidecar RPC timed out after 500ms: settings:get')
      await vi.advanceTimersByTimeAsync(500)
      await rpcAssertion
    } finally {
      vi.useRealTimers()
    }
  })

  it('restricts neutralino.config.json nativeAllowList to explicit methods without shell execution or filesystem wildcards', () => {
    const configPath = join(process.cwd(), 'neutralino.config.json')
    const config = JSON.parse(readFileSync(configPath, 'utf8')) as { nativeAllowList: string[] }
    expect(config.nativeAllowList.length).toBeGreaterThan(0)
    for (const entry of config.nativeAllowList) {
      expect(entry).not.toContain('*')
      expect(entry).not.toMatch(/^filesystem\./)
    }
    expect(config.nativeAllowList).not.toContain('os.execCommand')
    expect(config.nativeAllowList).not.toContain('os.spawnProcess')
    expect(config.nativeAllowList).not.toContain('app.killProcess')
  })

  it('does not hang when sidecar:ready fires while getExtensionStats is in flight', async () => {
    let resolveStats!: (stats: { loaded: string[]; connected: string[] }) => void
    const { transport, emit, dispatched } = createFakeTransport([])
    transport.getExtensionStats = () =>
      new Promise((resolve) => {
        resolveStats = resolve
      })

    const api = createNeutralinoApi(transport, { readyTimeoutMs: 500, rpcTimeoutMs: 500 })
    const p = api.invoke(INVOKE_CHANNELS.settingsGet)

    // sidecar:ready arrives while getExtensionStats() is still pending, then getExtensionStats resolves empty
    emit('sidecar:ready', { extensionId: 'js.ferry.sidecar' })
    resolveStats({ loaded: [], connected: [] })

    await vi.waitFor(() => expect(dispatched).toHaveLength(1))
    const call = dispatched[0].data as { id: string }
    emit('rpc_reply', { id: call.id, result: ok({ bandwidthLimitKBps: null }) })
    await expect(p).resolves.toEqual(ok({ bandwidthLimitKBps: null }))
  })

  it('gates markReady strictly on sidecar:ready (extensionReady triggers sidecar:hello instead)', async () => {
    const { transport, emit, dispatched } = createFakeTransport([])
    const api = createNeutralinoApi(transport)
    const readyEvents: unknown[] = []
    api.on(EVENT_CHANNELS.sidecarReady, (p) => readyEvents.push(p))

    emit('extensionReady', 'js.ferry.sidecar')
    await Promise.resolve()
    expect(readyEvents).toEqual([])
    expect(transport.dispatchExtension).toHaveBeenCalledWith('js.ferry.sidecar', 'sidecar:hello', {})

    const p = api.invoke(INVOKE_CHANNELS.settingsGet)
    await Promise.resolve()
    expect(dispatched).toHaveLength(0)

    emit('sidecar:ready', { extensionId: 'js.ferry.sidecar' })
    expect(readyEvents).toEqual([{}])
    await vi.waitFor(() => expect(dispatched).toHaveLength(1))
    const call = dispatched[0].data as { id: string }
    emit('rpc_reply', { id: call.id, result: ok({ theme: 'dark' }) })
    await expect(p).resolves.toEqual(ok({ theme: 'dark' }))
  })

  it('applies per-channel RPC timeout overrides (600s for sync:run, 360s for session:open)', async () => {
    vi.useFakeTimers()
    try {
      const { transport, emit, dispatched } = createFakeTransport([])
      const api = createNeutralinoApi(transport)
      emit('sidecar:ready', { extensionId: 'js.ferry.sidecar' })

      const syncCall = api.invoke(INVOKE_CHANNELS.syncRun, {})
      const sessionCall = api.invoke(INVOKE_CHANNELS.sessionOpen, {})
      await vi.waitFor(() => expect(dispatched).toHaveLength(2))

      // 120s default timeout should NOT reject either call.
      await vi.advanceTimersByTimeAsync(120_000)

      const sessionAssertion = expect(sessionCall).rejects.toThrow('Sidecar RPC timed out after 360000ms: session:open')
      await vi.advanceTimersByTimeAsync(240_000)
      await sessionAssertion

      const syncAssertion = expect(syncCall).rejects.toThrow('Sidecar RPC timed out after 600000ms: sync:run')
      await vi.advanceTimersByTimeAsync(240_000)
      await syncAssertion
    } finally {
      vi.useRealTimers()
    }
  })

  it('filters prototype keys and rejects/drops malformed base64 in decodeB64Deep, rpc_reply, and rpc_event', async () => {
    const malicious = JSON.parse('{"__proto__":{"polluted":true},"constructor":{"x":1},"prototype":{"y":2},"ok":1}')
    const decoded = decodeB64Deep(malicious) as Record<string, unknown>
    expect(Object.prototype.hasOwnProperty.call(decoded, '__proto__')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(decoded, 'constructor')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(decoded, 'prototype')).toBe(false)
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined()
    expect(decoded.ok).toBe(1)

    expect(() => decodeB64Deep({ __b64: '!!!not-valid-base64!!!' })).toThrow('Invalid base64 payload')

    const { transport, emit, dispatched } = createFakeTransport()
    const api = createNeutralinoApi(transport)
    const p = api.invoke(INVOKE_CHANNELS.settingsGet)
    await vi.waitFor(() => expect(dispatched).toHaveLength(1))
    const call = dispatched[0].data as { id: string }

    emit('rpc_reply', { id: call.id, result: { __b64: '!!!bad!!!' } })
    await expect(p).rejects.toThrow('Invalid base64 payload')

    const received: unknown[] = []
    api.on(EVENT_CHANNELS.transferEvent, (payload) => received.push(payload))
    emit('rpc_event', { channel: EVENT_CHANNELS.transferEvent, payload: { __b64: '!!!bad!!!' } })
    expect(received).toEqual([])
  })

  it('quotes both ${NL_PATH} arguments in neutralino.config.json POSIX extension command', () => {
    const configPath = join(process.cwd(), 'neutralino.config.json')
    const config = JSON.parse(readFileSync(configPath, 'utf8')) as {
      extensions: Array<{ id: string; command: string }>
    }
    const sidecarExt = config.extensions.find((e) => e.id === 'js.ferry.sidecar')
    expect(sidecarExt?.command).toBe(
      '"${NL_PATH}/extensions/js.ferry.sidecar/node" "${NL_PATH}/extensions/js.ferry.sidecar/index.cjs" --nl-mode'
    )
  })
})
