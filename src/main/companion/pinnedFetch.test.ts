import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, it } from 'vitest'
import { fetchWithPinnedDns } from './pinnedFetch'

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
