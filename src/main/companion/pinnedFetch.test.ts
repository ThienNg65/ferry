import { createServer } from 'node:http'
import { createServer as createTcpServer, type AddressInfo, type Socket } from 'node:net'
import { expect, it, vi } from 'vitest'
import { fetchWithPinnedDns } from './pinnedFetch'

async function withRawTcpResponse(
  rawResponse: string,
  run: (port: number, state: { socketClosed: boolean }) => Promise<void>
): Promise<void> {
  const sockets = new Set<Socket>()
  const state = { socketClosed: false }
  const server = createTcpServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => {
      state.socketClosed = true
      sockets.delete(socket)
    })
    socket.once('data', () => {
      socket.write(rawResponse)
    })
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })

  const address = server.address() as AddressInfo
  try {
    await run(address.port, state)
  } finally {
    for (const socket of sockets) {
      socket.destroy()
    }
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()))
    })
  }
}

it('connects to a vetted IP while preserving the configured hostname', async () => {
  let received: { host?: string; method?: string; body?: string } | undefined
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      received = {
        host: request.headers.host,
        method: request.method,
        body: Buffer.concat(chunks).toString('utf8')
      }
      response.writeHead(200, { 'content-type': 'text/plain' })
      response.end('ok')
    })
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })

  const address = server.address() as AddressInfo
  try {
    const result = await fetchWithPinnedDns(
      `http://ferry-public.test:${address.port}/v1/chat`,
      {
        method: 'POST',
        redirect: 'error',
        headers: { 'content-type': 'application/json' },
        body: '{"prompt":"hello"}'
      },
      [{ address: '127.0.0.1', family: 4 }]
    )

    expect(result.status).toBe(200)
    await expect(result.text()).resolves.toBe('ok')
    expect(received).toEqual({
      host: `ferry-public.test:${address.port}`,
      method: 'POST',
      body: '{"prompt":"hello"}'
    })
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()))
    })
  }
})

it('rejects an empty validated address set before opening a connection', async () => {
  await expect(fetchWithPinnedDns('https://example.com', { redirect: 'error' }, [])).rejects.toThrow(
    /no validated DNS addresses/
  )
})

it('rejects out-of-range HTTP status codes cleanly inside onResponse', async () => {
  await withRawTcpResponse('HTTP/1.1 600 Custom\r\nContent-Length: 0\r\n\r\n', async (port) => {
    await expect(
      fetchWithPinnedDns(
        `http://ferry-public.test:${port}/v1/chat`,
        { method: 'GET', redirect: 'error' },
        [{ address: '127.0.0.1', family: 4 }]
      )
    ).rejects.toThrow(/invalid HTTP status 600/i)
  })
})

it('rejects 101 protocol upgrade responses instead of hanging', async () => {
  await withRawTcpResponse(
    'HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n',
    async (port) => {
      await expect(
        fetchWithPinnedDns(
          `http://ferry-public.test:${port}/v1/chat`,
          {
            method: 'GET',
            redirect: 'error',
            headers: { connection: 'Upgrade', upgrade: 'websocket' }
          },
          [{ address: '127.0.0.1', family: 4 }]
        )
      ).rejects.toThrow(/protocol upgrade not allowed/i)
    }
  )
})

it('destroys the underlying socket before returning null body on 205 responses', async () => {
  await withRawTcpResponse('HTTP/1.1 205 Reset Content\r\n\r\n', async (port, state) => {
    const result = await fetchWithPinnedDns(
      `http://ferry-public.test:${port}/v1/chat`,
      { method: 'POST', redirect: 'error', body: '{}' },
      [{ address: '127.0.0.1', family: 4 }]
    )
    expect(result.status).toBe(205)
    expect(result.body).toBeNull()
    await vi.waitFor(() => expect(state.socketClosed).toBe(true))
  })
})
