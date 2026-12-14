import { connect as netConnect, type Socket } from 'net'
import type { Duplex } from 'stream'
import { SshError } from './errors'
import type { ProxyConfig } from '../../shared/contract'

/**
 * Independent of ssh2's own `readyTimeout` — a hung proxy shouldn't silently
 * consume the whole SSH connect budget without a distinguishable error.
 */
const DEFAULT_PROXY_TIMEOUT_MS = 15_000

async function connectSocks5(
  proxy: ProxyConfig,
  targetHost: string,
  targetPort: number,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<Duplex> {
  if (signal?.aborted) {
    throw new SshError('CANCELLED', 'Proxy connection cancelled')
  }
  try {
    const { SocksClient } = await import('socks')
    if (signal?.aborted) {
      throw new SshError('CANCELLED', 'Proxy connection cancelled')
    }
    const connectPromise = SocksClient.createConnection({
      command: 'connect',
      destination: { host: targetHost, port: targetPort },
      proxy: {
        host: proxy.host,
        port: proxy.port,
        type: 5,
        userId: proxy.username,
        password: proxy.password
      },
      timeout: timeoutMs
    })

    const { socket } = await new Promise<{ socket: Socket }>((resolve, reject) => {
      let settled = false
      const onAbort = (): void => {
        if (settled) return
        settled = true
        reject(new SshError('CANCELLED', 'Proxy connection cancelled'))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      connectPromise.then(
        (res) => {
          signal?.removeEventListener('abort', onAbort)
          if (settled) {
            res.socket.destroy()
            return
          }
          settled = true
          resolve(res)
        },
        (err) => {
          signal?.removeEventListener('abort', onAbort)
          if (settled) return
          settled = true
          reject(err)
        }
      )
    })
    socket.setNoDelay(true)
    return socket
  } catch (e) {
    if (e instanceof SshError) {
      throw e
    }
    throw new SshError(
      'PROXY_CONNECT',
      `SOCKS5 proxy ${proxy.host}:${proxy.port} failed to reach ${targetHost}:${targetPort}: ${e instanceof Error ? e.message : String(e)}`
    )
  }
}

/**
 * Minimal hand-rolled HTTP CONNECT tunnel — no small, well-maintained library
 * exists for "just issue a CONNECT and hand back the raw socket," and the
 * protocol itself (RFC 9110 §9.3.6) is simple enough to implement directly:
 * a plain-text request line + headers, then a status line + headers response,
 * after which the socket is a raw byte pipe to the target.
 */
function assertNoHeaderControlChars(value: string, field: string): void {
  if (/[\r\n\0]/.test(value)) {
    throw new SshError('VALIDATION', `Invalid control characters in ${field}`)
  }
}

function connectHttp(
  proxy: ProxyConfig,
  targetHost: string,
  targetPort: number,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<Duplex> {
  assertNoHeaderControlChars(targetHost, 'target host')
  if (proxy.username !== undefined) {
    assertNoHeaderControlChars(proxy.username, 'proxy username')
  }
  if (proxy.password !== undefined) {
    assertNoHeaderControlChars(proxy.password, 'proxy password')
  }
  if (signal?.aborted) {
    return Promise.reject(new SshError('CANCELLED', 'Proxy connection cancelled'))
  }
  return new Promise((resolve, reject) => {
    const socket: Socket = netConnect({ host: proxy.host, port: proxy.port })
    socket.setNoDelay(true)
    let settled = false
    let onData: ((chunk: Buffer) => void) | null = null

    const cleanupListeners = (keepErrorGuard = false): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      if (!keepErrorGuard) {
        socket.removeListener('error', onError)
      }
      socket.removeListener('close', onClose)
      socket.removeListener('connect', onConnect)
      if (onData) {
        socket.removeListener('data', onData)
        onData = null
      }
    }

    function fail(message: string, code: 'PROXY_CONNECT' | 'CANCELLED' = 'PROXY_CONNECT'): void {
      if (settled) {
        return
      }
      settled = true
      cleanupListeners()
      socket.destroy()
      reject(new SshError(code, message))
    }

    const onAbort = (): void => {
      fail(`HTTP proxy ${proxy.host}:${proxy.port} connection cancelled`, 'CANCELLED')
    }
    const onError = (e: Error): void => {
      if (settled) {
        // Keep the socket protected until ssh2 attaches its own error handler.
        // A failure during the handoff window must not become an unhandled error.
        socket.destroy()
        return
      }
      fail(`HTTP proxy ${proxy.host}:${proxy.port} connection failed: ${e.message}`)
    }
    const onClose = (): void => {
      fail(`HTTP proxy ${proxy.host}:${proxy.port} closed connection prematurely`)
    }

    const timer = setTimeout(() => {
      fail(`HTTP proxy ${proxy.host}:${proxy.port} timed out connecting to ${targetHost}:${targetPort}`)
    }, timeoutMs)

    const onConnect = (): void => {
      const authHeader = proxy.username
        ? `Proxy-Authorization: Basic ${Buffer.from(`${proxy.username}:${proxy.password ?? ''}`).toString('base64')}\r\n`
        : ''
      const formattedTargetHost = targetHost.includes(':') && !targetHost.startsWith('[') ? `[${targetHost}]` : targetHost
      const targetAuthority = `${formattedTargetHost}:${targetPort}`
      socket.write(
        `CONNECT ${targetAuthority} HTTP/1.1\r\nHost: ${targetAuthority}\r\n${authHeader}\r\n`
      )

      const MAX_HTTP_HEADER_BYTES = 64 * 1024
      let buffered = Buffer.alloc(0)
      onData = (chunk: Buffer): void => {
        if (buffered.length + chunk.length > MAX_HTTP_HEADER_BYTES) {
          fail(`HTTP proxy ${proxy.host}:${proxy.port} response headers exceeded ${MAX_HTTP_HEADER_BYTES} bytes`)
          return
        }
        buffered = Buffer.concat([buffered, chunk])
        const headerEnd = buffered.indexOf('\r\n\r\n')
        if (headerEnd === -1) {
          return // wait for the rest of the header block
        }
        if (onData) {
          socket.removeListener('data', onData)
          onData = null
        }
        const statusLine = buffered.subarray(0, buffered.indexOf('\r\n')).toString('utf-8')
        const match = /^HTTP\/1\.[01] (\d{3})/.exec(statusLine)
        if (!match || match[1] !== '200') {
          fail(`HTTP proxy ${proxy.host}:${proxy.port} refused CONNECT to ${targetHost}:${targetPort}: ${statusLine}`)
          return
        }
        if (settled) {
          return
        }
        settled = true
        cleanupListeners(true)
        socket.pause()
        // Any bytes the proxy sent after the header block already belong to
        // the tunneled connection — push them back onto the read queue before
        // handing the socket over, so nothing is silently dropped.
        const leftover = buffered.subarray(headerEnd + 4)
        if (leftover.length > 0) {
          socket.unshift(leftover)
        }
        resolve(socket)
      }
      socket.on('data', onData)
    }

    signal?.addEventListener('abort', onAbort, { once: true })
    socket.on('error', onError)
    socket.once('close', onClose)
    socket.once('connect', onConnect)
  })
}

/** Establishes the transport for hop 0 of an SSH connection (the first jump host, or the target if there's no chain) via a SOCKS5 or HTTP CONNECT proxy. */
export async function connectViaProxy(
  proxy: ProxyConfig,
  targetHost: string,
  targetPort: number,
  timeoutMs = DEFAULT_PROXY_TIMEOUT_MS,
  signal?: AbortSignal
): Promise<Duplex> {
  if (proxy.type === 'socks5') {
    return connectSocks5(proxy, targetHost, targetPort, timeoutMs, signal)
  }
  return connectHttp(proxy, targetHost, targetPort, timeoutMs, signal)
}
