import { PassThrough } from 'stream'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { handle, handlers, onSend, sendHandlers, type ChannelHandler } from '../main/ipc/envelope'
import { SshError } from '../main/ssh/errors'
import { decodeB64Deep, dispatchInvoke, dispatchWebSocketMessage, encodeLine, serve, type SidecarHooks } from './protocol'

function harness(): { input: PassThrough; out: unknown[]; hooks: SidecarHooks & { init: ReturnType<typeof vi.fn>; shutdown: ReturnType<typeof vi.fn> } } {
  const input = new PassThrough()
  const out: unknown[] = []
  const hooks = { init: vi.fn(), shutdown: vi.fn(async () => {}) }
  serve(input, (line) => out.push(JSON.parse(line)), hooks)
  return { input, out, hooks }
}

const send = (input: PassThrough, value: unknown): boolean => input.write(`${JSON.stringify(value)}\n`)
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20))

describe('sidecar protocol', () => {
  beforeEach(() => {
    handlers.clear()
    sendHandlers.clear()
  })

  it('passes the init line to the init hook', async () => {
    const { input, hooks } = harness()
    send(input, { type: 'init', key: 'a2V5', dataDir: 'C:\\data' })
    await settle()
    expect(hooks.init).toHaveBeenCalledWith({ type: 'init', key: 'a2V5', dataDir: 'C:\\data' })
  })

  it('answers overlapping requests by id, in completion order', async () => {
    let releaseSlow: () => void = () => {}
    handle('sites:list', () => new Promise((resolve) => (releaseSlow = () => resolve('slow'))))
    handle('bookmarks:list', () => 'fast')
    const { input, out } = harness()
    send(input, { id: 1, channel: 'sites:list', args: [] })
    send(input, { id: 2, channel: 'bookmarks:list', args: [] })
    await settle()
    expect(out).toEqual([{ id: 2, result: { ok: true, data: 'fast' } }])
    releaseSlow()
    await settle()
    expect(out[1]).toEqual({ id: 1, result: { ok: true, data: 'slow' } })
  })

  it('contains rejected and throwing handlers on stdin, replies once, and keeps serving', async () => {
    const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {})
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason)
    }
    process.on('unhandledRejection', onUnhandled)
    try {
      const secret = 'private-password-and-path'
      handlers.set('sites:list', (async () => { throw new Error(secret) }) as ChannelHandler)
      handlers.set('bookmarks:list', (() => { throw new Error(secret) }) as ChannelHandler)
      handle('session:close', () => 'still-responsive')
      const { input, out } = harness()
      send(input, { id: 10, channel: 'sites:list', args: [] })
      send(input, { id: 11, channel: 'bookmarks:list', args: [] })
      send(input, { id: 12, channel: 'session:close', args: [] })
      await settle()
      expect(out).toHaveLength(3)
      const replies = new Map((out as Array<{ id: number; result: unknown }>).map(({ id, result }) => [id, result] as const))
      expect([...replies.keys()].sort((a, b) => a - b)).toEqual([10, 11, 12])
      expect(replies.get(10)).toEqual({ ok: false, code: 'UNKNOWN', message: 'The operation failed unexpectedly' })
      expect(replies.get(11)).toEqual({ ok: false, code: 'UNKNOWN', message: 'The operation failed unexpectedly' })
      expect(replies.get(12)).toEqual({ ok: true, data: 'still-responsive' })
      expect(JSON.stringify(out)).not.toContain(secret)
      expect(JSON.stringify(diagnostic.mock.calls)).not.toContain(secret)
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
      diagnostic.mockRestore()
    }
  })

  it('sanitizes unexpected errors returned by the registered IPC envelope', async () => {
    const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const secret = 'password=private-value; path=C:\\Users\\private'
      handle('sites:list', () => {
        throw new Error(secret)
      })

      await expect(dispatchInvoke('sites:list', [])).resolves.toEqual({
        ok: false,
        code: 'UNKNOWN',
        message: 'The operation failed unexpectedly'
      })
      expect(JSON.stringify(diagnostic.mock.calls)).not.toContain(secret)
    } finally {
      diagnostic.mockRestore()
    }
  })

  it('contains rejected handlers and replies once through the shared WebSocket dispatcher', async () => {
    const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {})
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason)
    }
    process.on('unhandledRejection', onUnhandled)
    try {
      handlers.set('sites:list', (async () => {
        throw new Error('credential=secret')
      }) as ChannelHandler)
      const replies: unknown[] = []
      await dispatchWebSocketMessage(
        { event: 'rpc_invoke', data: { id: 'ws-1', channel: 'sites:list', args: [] } },
        (id, result) => replies.push(JSON.parse(encodeLine({ event: 'rpc_reply', data: { id, result } }))),
        vi.fn(),
        vi.fn()
      )
      expect(replies).toEqual([
        {
          event: 'rpc_reply',
          data: { id: 'ws-1', result: { ok: false, code: 'UNKNOWN', message: 'The operation failed unexpectedly' } }
        }
      ])

      handle('sites:list', () => new Uint8Array([0, 255]))
      await dispatchWebSocketMessage(
        { event: 'rpc_invoke', data: { id: 'ws-2', channel: 'sites:list', args: [] } },
        (id, result) => replies.push(JSON.parse(encodeLine({ event: 'rpc_reply', data: { id, result } }))),
        vi.fn(),
        vi.fn()
      )
      expect(replies[1]).toEqual({
        event: 'rpc_reply',
        data: { id: 'ws-2', result: { ok: true, data: { __b64: 'AP8=' } } }
      })
      await settle()
      expect(unhandled).toEqual([])
      expect(JSON.stringify(diagnostic.mock.calls)).not.toContain('credential=secret')
    } finally {
      process.off('unhandledRejection', onUnhandled)
      diagnostic.mockRestore()
    }
  })

  it('contains synchronous WebSocket handler throws and replies once', async () => {
    const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const secret = 'private-sync-credential'
      handlers.set('sites:list', (() => {
        throw new Error(secret)
      }) as ChannelHandler)
      const replies: unknown[] = []
      await dispatchWebSocketMessage(
        { event: 'rpc_invoke', data: { id: 'ws-sync', channel: 'sites:list', args: [] } },
        (id, result) => replies.push({ event: 'rpc_reply', data: { id, result } }),
        vi.fn(),
        vi.fn()
      )
      expect(replies).toHaveLength(1)
      expect(replies).toEqual([
        {
          event: 'rpc_reply',
          data: { id: 'ws-sync', result: { ok: false, code: 'UNKNOWN', message: 'The operation failed unexpectedly' } }
        }
      ])
      expect(JSON.stringify(replies)).not.toContain(secret)
      expect(JSON.stringify(diagnostic.mock.calls)).not.toContain(secret)
    } finally {
      diagnostic.mockRestore()
    }
  })

  it('routes fire-and-forget send messages to sendHandlers', async () => {
    const received: unknown[] = []
    onSend('terminal:input', (_e, payload) => received.push(payload))
    const { input } = harness()
    send(input, { type: 'send', channel: 'terminal:input', payload: { terminalId: 't1', data: 'ls\n' } })
    await settle()
    expect(received).toEqual([{ terminalId: 't1', data: 'ls\n' }])
  })

  it('passes args through and keeps SshError code and hostKey', async () => {
    handle('session:open', (host, port) => {
      throw new SshError('HOST_KEY_MISMATCH', `changed ${host}`, false, { host: host as string, port: port as number })
    })
    const { input, out } = harness()
    send(input, { id: 7, channel: 'session:open', args: ['h', 22] })
    await settle()
    expect(out).toEqual([
      { id: 7, result: { ok: false, code: 'HOST_KEY_MISMATCH', message: 'changed h', hostKey: { host: 'h', port: 22 } } }
    ])
  })

  it('answers an unknown channel with UNKNOWN instead of hanging', async () => {
    const { input, out } = harness()
    send(input, { id: 3, channel: 'window:close', args: [] })
    await settle()
    expect(out).toEqual([{ id: 3, result: { ok: false, code: 'UNKNOWN', message: 'IPC channel not handled by sidecar' } }])
  })

  it('rejects a non-string channel at the protocol boundary', async () => {
    const { input, out } = harness()
    send(input, { id: 5, channel: ['sites:list'], args: [] })
    await settle()
    expect(out).toEqual([{ id: 5, result: { ok: false, code: 'UNKNOWN', message: 'Invalid sidecar IPC channel' } }])
  })

  it('returns UNKNOWN when a registry entry is not callable', async () => {
    handlers.set('sites:list', {} as ChannelHandler)
    await expect(dispatchInvoke('sites:list', [])).resolves.toEqual({
      ok: false,
      code: 'UNKNOWN',
      message: 'IPC channel not handled by sidecar'
    })
  })

  it('ignores a malformed line and keeps serving', async () => {
    handle('sites:list', () => [])
    const { input, out } = harness()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    input.write('{not json\n')
    send(input, { id: 4, channel: 'sites:list', args: [] })
    await settle()
    expect(out).toEqual([{ id: 4, result: { ok: true, data: [] } }])
    error.mockRestore()
  })

  it('shuts down once on a shutdown line followed by stdin EOF', async () => {
    const { input, hooks } = harness()
    send(input, { type: 'shutdown' })
    input.end()
    await settle()
    expect(hooks.shutdown).toHaveBeenCalledTimes(1)
  })

  it('shuts down on stdin EOF alone', async () => {
    const { input, hooks } = harness()
    input.end()
    await settle()
    expect(hooks.shutdown).toHaveBeenCalledTimes(1)
  })

  it('ignores valid JSON null lines and catches throwing send handlers without crashing', async () => {
    handle('sites:list', () => [])
    const error = new Error('boom')
    onSend('terminal:input', () => {
      throw error
    })
    const { input, out } = harness()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    input.write('null\n')
    send(input, { type: 'send', channel: 'terminal:input', payload: { terminalId: 't1', data: 'x' } })
    send(input, { id: 9, channel: 'sites:list', args: [] })
    await settle()
    expect(out).toEqual([{ id: 9, result: { ok: true, data: [] } }])
    expect(errorSpy).toHaveBeenCalledExactlyOnceWith('sidecar: send handler failed for "%s":', 'terminal:input', error)
    errorSpy.mockRestore()
  })
})

describe('encodeLine', () => {
  it('encodes Buffer and Uint8Array payloads as base64', () => {
    const bytes = new Uint8Array([0xff, 0x00, 0x1b])
    expect(JSON.parse(encodeLine({ event: 'terminal:data', payload: { terminalId: 't', data: Buffer.from(bytes) } }))).toEqual({
      event: 'terminal:data',
      payload: { terminalId: 't', data: { __b64: '/wAb' } }
    })
    expect(JSON.parse(encodeLine({ data: bytes }))).toEqual({ data: { __b64: '/wAb' } })
  })

  it('encodes only the viewed slice of a typed array', () => {
    const backing = new Uint8Array([1, 2, 0xff, 0x00, 0x1b, 9])
    expect(JSON.parse(encodeLine({ data: backing.subarray(2, 5) }))).toEqual({ data: { __b64: '/wAb' } })
  })

  it('emits a single line', () => {
    expect(encodeLine({ text: 'a\nb' })).not.toContain('\n')
  })

  it('decodes nested { __b64 } markers back into Buffers', () => {
    const decoded = decodeB64Deep({ entries: [{ data: { __b64: '/wAb' } }] }) as { entries: [{ data: Buffer }] }
    expect(Buffer.isBuffer(decoded.entries[0].data)).toBe(true)
    expect(Array.from(decoded.entries[0].data)).toEqual([0xff, 0x00, 0x1b])
  })

  it('ignores __proto__ keys during decodeB64Deep', () => {
    const raw = JSON.parse('{"__proto__":{"polluted":true},"safe":1}') as unknown
    const decoded = decodeB64Deep(raw) as Record<string, unknown>
    expect(decoded.safe).toBe(1)
    expect((decoded as { polluted?: boolean }).polluted).toBeUndefined()
  })
})

describe('awaitNeutralinoStdinHandshake', () => {
  it('aborts cleanly on stdin EOF and timeout, and resolves valid JSON handshake lines', async () => {
    const { awaitNeutralinoStdinHandshake } = await import('./index')

    const eofInput = new PassThrough()
    const onAbortEof = vi.fn()
    awaitNeutralinoStdinHandshake({
      input: eofInput,
      timeoutMs: 1000,
      onHandshake: vi.fn(),
      onAbort: onAbortEof
    })
    eofInput.end()
    await settle()
    expect(onAbortEof).toHaveBeenCalledWith('close')

    vi.useFakeTimers()
    try {
      const slowInput = new PassThrough()
      const onAbortTimeout = vi.fn()
      awaitNeutralinoStdinHandshake({
        input: slowInput,
        timeoutMs: 500,
        onHandshake: vi.fn(),
        onAbort: onAbortTimeout
      })
      await vi.advanceTimersByTimeAsync(500)
      expect(onAbortTimeout).toHaveBeenCalledWith('timeout')
    } finally {
      vi.useRealTimers()
    }

    const okInput = new PassThrough()
    const onHandshake = vi.fn()
    awaitNeutralinoStdinHandshake({
      input: okInput,
      timeoutMs: 1000,
      onHandshake,
      onAbort: vi.fn()
    })
    okInput.write(`${JSON.stringify({ nlPort: 45123, nlToken: 'tok', nlConnectToken: 'ctok' })}\n`)
    await settle()
    expect(onHandshake).toHaveBeenCalledWith({ nlPort: '45123', nlToken: 'tok', nlConnectToken: 'ctok' })
  })
})
