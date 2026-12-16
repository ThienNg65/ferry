import { createHash } from 'crypto'
import { createServer } from 'http'
import { createReadStream, existsSync, readFileSync, rmSync, statSync } from 'fs'
import * as path from 'path'
import { Readable } from 'stream'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  abortStageDrop,
  beginStageDrop,
  cleanupStagedDropPath,
  finishStageDrop
} from '../main/fs/LocalFsService'
import { createStageDropHttpHandler } from './wsExtension'

describe('createStageDropHttpHandler', () => {
  const token = 'secret-test-token'
  const nlPort = '45123'
  const stagedRoots: string[] = []
  let server: ReturnType<typeof createServer>
  let baseUrl: string

  beforeEach(async () => {
    const handler = createStageDropHttpHandler(Buffer.from(token, 'utf8'), nlPort)
    server = createServer((req, res) => {
      void handler(req, res)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const addr = server.address() as { port: number }
    baseUrl = `http://127.0.0.1:${addr.port}`
  })

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    while (stagedRoots.length > 0) {
      const dir = stagedRoots.pop()
      if (dir) rmSync(dir, { recursive: true, force: true })
    }
  })

  it('rejects missing or invalid token and disallowed CORS origins', async () => {
    const badToken = await fetch(`${baseUrl}/stage-drop?stageId=x&relativePath=a.txt`, {
      method: 'POST',
      headers: { 'X-Ferry-Token': 'wrong-token' },
      body: 'hello'
    })
    expect(badToken.status).toBe(403)

    const badOrigin = await fetch(`${baseUrl}/stage-drop?stageId=x&relativePath=a.txt`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example' }
    })
    expect(badOrigin.status).toBe(403)
  })

  it('allows Neutralino localhost origin on preflight and streams uploaded bytes to disk', async () => {
    const preflight = await fetch(`${baseUrl}/stage-drop`, {
      method: 'OPTIONS',
      headers: { Origin: `http://localhost:${nlPort}` }
    })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-origin')).toBe(`http://localhost:${nlPort}`)

    const { stageId } = await beginStageDrop()
    const payload = Buffer.alloc(1024 * 1024, 0x7a)
    const upload = await fetch(`${baseUrl}/stage-drop?stageId=${encodeURIComponent(stageId)}&relativePath=big.bin`, {
      method: 'POST',
      headers: {
        Origin: `http://localhost:${nlPort}`,
        'X-Ferry-Token': token
      },
      body: payload
    })
    expect(upload.status).toBe(200)

    const entries = await finishStageDrop(stageId)
    expect(entries).toHaveLength(1)
    stagedRoots.push(path.dirname(entries[0].path))
    expect(readFileSync(entries[0].path)).toEqual(payload)
    expect(existsSync(entries[0].path)).toBe(true)
    await cleanupStagedDropPath(entries[0].path)
  })

  it('streams files larger than the inline staging limit without buffering the payload in memory', async () => {
    const payloadSize = 16 * 1024 * 1024 + 1
    const chunkSize = 64 * 1024
    const expectedHash = createHash('sha256')
    for (let offset = 0; offset < payloadSize; offset += chunkSize) {
      expectedHash.update(Buffer.alloc(Math.min(chunkSize, payloadSize - offset), 0x5a))
    }
    const expectedDigest = expectedHash.digest('hex')

    async function* createPayloadChunks(): AsyncGenerator<Buffer> {
      for (let offset = 0; offset < payloadSize; offset += chunkSize) {
        yield Buffer.alloc(Math.min(chunkSize, payloadSize - offset), 0x5a)
      }
    }

    let stageId: string | undefined
    try {
      const stage = await beginStageDrop()
      stageId = stage.stageId
      const upload = await fetch(
        `${baseUrl}/stage-drop?stageId=${encodeURIComponent(stageId)}&relativePath=over-inline-limit.bin`,
        {
          method: 'POST',
          headers: {
            Origin: `http://localhost:${nlPort}`,
            'X-Ferry-Token': token
          },
          body: Readable.from(createPayloadChunks()) as unknown as NonNullable<RequestInit['body']>,
          duplex: 'half'
        } as RequestInit & { duplex: 'half' }
      )
      expect(upload.status).toBe(200)

      const entries = await finishStageDrop(stageId)
      stageId = undefined
      expect(entries).toHaveLength(1)
      stagedRoots.push(path.dirname(entries[0].path))
      expect(existsSync(entries[0].path)).toBe(true)
      expect(statSync(entries[0].path).size).toBe(payloadSize)

      const actualHash = createHash('sha256')
      for await (const chunk of createReadStream(entries[0].path)) {
        actualHash.update(chunk)
      }
      expect(actualHash.digest('hex')).toBe(expectedDigest)
      await cleanupStagedDropPath(entries[0].path)
    } finally {
      if (stageId) {
        await abortStageDrop(stageId).catch(() => undefined)
      }
    }
  })

  it('writes startup errors to <dataDir>/app.log via setFallbackLogDataDir before setHost() is called', async () => {
    const { mkdtempSync } = await import('fs')
    const os = await import('os')
    const { setHost } = await import('../main/host/host')
    const { setFallbackLogDataDir } = await import('../main/host/securityLog')
    const { logAppEvent } = await import('../main/host/appLog')

    const logDir = mkdtempSync(path.join(os.tmpdir(), 'ferry-prehost-log-'))
    stagedRoots.push(logDir)
    const g = globalThis as typeof globalThis & { __ferryHost?: unknown }
    const prevHost = g.__ferryHost
    delete g.__ferryHost
    setFallbackLogDataDir(logDir)
    try {
      logAppEvent('error', 'sidecar.master_key_init_failed', { reason: 'keychain locked' })
      const content = readFileSync(path.join(logDir, 'app.log'), 'utf8')
      expect(content).toContain('sidecar.master_key_init_failed')
      expect(content).toContain('keychain locked')
    } finally {
      setFallbackLogDataDir(null)
      if (prevHost) {
        setHost(prevHost as Parameters<typeof setHost>[0])
      }
    }
  })

  it('does not immediately exit on windowClose; only triggers fallback if renderer never exits', async () => {
    const { vi } = await import('vitest')
    const { WebSocketServer } = await import('ws')
    const { mkdtempSync } = await import('fs')
    const os = await import('os')
    const { setHost } = await import('../main/host/host')
    const { startNeutralinoExtension } = await import('./wsExtension')

    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'ferry-wsext-close-'))
    stagedRoots.push(dataDir)
    const g = globalThis as typeof globalThis & { __ferryHost?: unknown }
    const prevHost = g.__ferryHost

    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
    await new Promise<void>((resolve) => wss.once('listening', resolve))
    const addr = wss.address() as { port: number }
    const exits: number[] = []
    let clientWs: import('ws').WebSocket | null = null
    const connected = new Promise<import('ws').WebSocket>((resolve) => {
      wss.once('connection', (sock) => resolve(sock))
    })

    const prevKeyfileEnv = process.env.FERRY_ALLOW_INSECURE_KEYFILE
    process.env.FERRY_ALLOW_INSECURE_KEYFILE = '1'
    let extWs: import('ws').WebSocket | null = null
    try {
      extWs = startNeutralinoExtension({
        nlPort: String(addr.port),
        nlToken: 'test-token',
        dataDir,
        windowCloseFallbackMs: 80,
        shutdownDeadlineMs: 200,
        onExit: (code) => {
          exits.push(code)
        }
      })
      clientWs = await connected
      await vi.waitFor(() => expect(extWs?.readyState).toBe(1))
      clientWs.send(JSON.stringify({ event: 'windowClose', data: {} }))

      // Must NOT immediately exit on windowClose (gives renderer beforeCloseHooks time to finish).
      await new Promise((r) => setTimeout(r, 25))
      expect(exits).toEqual([])

      // Once fallback deadline elapses with no WS close, sidecar cleans up and exits.
      await vi.waitFor(() => expect(exits).toEqual([0]), { timeout: 2000 })
    } finally {
      if (prevKeyfileEnv === undefined) {
        delete process.env.FERRY_ALLOW_INSECURE_KEYFILE
      } else {
        process.env.FERRY_ALLOW_INSECURE_KEYFILE = prevKeyfileEnv
      }
      extWs?.close()
      clientWs?.close()
      await new Promise<void>((resolve) => wss.close(() => resolve()))
      if (prevHost) {
        setHost(prevHost as Parameters<typeof setHost>[0])
      } else {
        delete g.__ferryHost
      }
    }
  })

  it('scrubs unexpected 500 error messages on /stage-drop while preserving 404 SshError messages', async () => {
    const notFound = await fetch(`${baseUrl}/stage-drop?stageId=missing-stage&relativePath=a.txt`, {
      method: 'POST',
      headers: { Origin: `http://localhost:${nlPort}`, 'X-Ferry-Token': token },
      body: 'hello'
    })
    expect(notFound.status).toBe(404)
    const notFoundBody = (await notFound.json()) as { error: string }
    expect(notFoundBody.error).toBeTruthy()

    const { vi } = await import('vitest')
    const LocalFs = await import('../main/fs/LocalFsService')
    const spy = vi.spyOn(LocalFs, 'openStageDropWriteStream').mockRejectedValueOnce(
      new Error('EACCES: /secret/internal/path/denied')
    )
    try {
      const errRes = await fetch(`${baseUrl}/stage-drop?stageId=any&relativePath=a.txt`, {
        method: 'POST',
        headers: { Origin: `http://localhost:${nlPort}`, 'X-Ferry-Token': token },
        body: 'hello'
      })
      expect(errRes.status).toBe(500)
      const body = (await errRes.json()) as { error: string }
      expect(body.error).toBe('Failed to stage dropped file')
      expect(body.error).not.toContain('/secret/internal/path')
    } finally {
      spy.mockRestore()
    }
  })

  it('aborts /stage-drop uploads with 408 when chunks stall past idleTimeoutMs', async () => {
    const { request: httpRequest } = await import('http')
    const idleHandler = createStageDropHttpHandler(Buffer.from(token, 'utf8'), nlPort, 50)
    const idleServer = createServer((req, res) => {
      void idleHandler(req, res)
    })
    await new Promise<void>((resolve) => idleServer.listen(0, '127.0.0.1', resolve))
    const addr = idleServer.address() as { port: number }

    let stageId: string | undefined
    try {
      const stage = await beginStageDrop()
      stageId = stage.stageId
      const status = await new Promise<number>((resolve, reject) => {
        const req = httpRequest(
          {
            hostname: '127.0.0.1',
            port: addr.port,
            path: `/stage-drop?stageId=${encodeURIComponent(stageId!)}&relativePath=stalled.bin`,
            method: 'POST',
            headers: {
              Origin: `http://localhost:${nlPort}`,
              'X-Ferry-Token': token
            }
          },
          (res) => {
            res.resume()
            req.destroy()
            resolve(res.statusCode ?? 0)
          }
        )
        req.on('error', reject)
        req.write('partial-chunk')
        // Intentionally do NOT call req.end() to simulate a stalled upload stream.
      })
      expect(status).toBe(408)
    } finally {
      if (stageId) {
        await abortStageDrop(stageId).catch(() => undefined)
      }
      await new Promise<void>((resolve) => idleServer.close(() => resolve()))
    }
  })
})
