// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest'
import { createNativeWebKitTransport, dispatchNativeBatch } from '../wkwebviewTransport'

describe('window.__ferryNative.emitBatch', () => {
  it('dispatches all queued events in strict FIFO order', () => {
    const received: Array<[string, unknown]> = []
    const emit = vi.fn((event: string, detail: unknown) => received.push([event, detail]))
    dispatchNativeBatch(emit, [
      { event: 'rpc_event', detail: { seq: 1 } },
      { event: 'rpc_reply', detail: { id: '1', result: 'ok' } },
      { event: 'rpc_event', detail: { seq: 2 } }
    ])
    expect(received).toEqual([
      ['rpc_event', { seq: 1 }],
      ['rpc_reply', { id: '1', result: 'ok' }],
      ['rpc_event', { seq: 2 }]
    ])
  })

  it('exposes emitBatch on window.__ferryNative', () => {
    const transport = createNativeWebKitTransport({ postMessage: () => {} })
    transport.init()
    const events: unknown[] = []
    transport.onEvent('rpc_event', (detail) => events.push(detail))
    window.__ferryNative!.emitBatch!([
      { event: 'rpc_event', detail: { channel: 'terminal:data', payload: 'a' } },
      { event: 'rpc_event', detail: { channel: 'terminal:data', payload: 'b' } }
    ])
    expect(events).toEqual([
      { channel: 'terminal:data', payload: 'a' },
      { channel: 'terminal:data', payload: 'b' }
    ])
  })
})
