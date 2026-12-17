// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import { createDirectEndpointLatch, createNativeWebKitTransport } from '../wkwebviewTransport'

describe('wkwebviewTransport direct endpoint latch', () => {
  it('resolves waitForDirectEndpoint when sidecar:directEndpoint arrives', async () => {
    const latch = createDirectEndpointLatch()
    const promise = latch.waitForDirectEndpoint(1000)
    latch.resolve({ port: 41234, token: 'tok-abc' })
    await expect(promise).resolves.toEqual({ port: 41234, token: 'tok-abc' })
  })

  it('resolves transport.waitForDirectEndpoint from pushed rpc_event', async () => {
    const transport = createNativeWebKitTransport({ postMessage: () => {} })
    transport.init()
    const promise = transport.waitForDirectEndpoint!(1000)
    window.__ferryNative!.emit('rpc_event', {
      channel: 'sidecar:directEndpoint',
      payload: { port: 49999, token: 'secret-tok' }
    })
    await expect(promise).resolves.toEqual({ port: 49999, token: 'secret-tok' })
  })
})
