import { request as httpRequest, type RequestOptions as HttpRequestOptions } from 'node:http'
import { request as httpsRequest, type RequestOptions as HttpsRequestOptions } from 'node:https'
import { isIP } from 'node:net'
import { Readable } from 'node:stream'

export interface PinnedDnsAddress {
  address: string
  family?: number
}

export type PinnedFetchImpl = (
  url: string,
  init: RequestInit,
  addresses: readonly PinnedDnsAddress[]
) => Promise<Response>

type PinnedLookupOptions = number | { family?: number; all?: boolean }
type PinnedLookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | Array<{ address: string; family: number }>,
  family?: number
) => void

function createPinnedLookup(addresses: readonly PinnedDnsAddress[]): NonNullable<HttpRequestOptions['lookup']> {
  const records = addresses.map(({ address, family }) => {
    const resolvedFamily = isIP(address)
    if (!resolvedFamily || (family !== undefined && family !== resolvedFamily)) {
      throw new TypeError('Pinned AI endpoint contains an invalid DNS address')
    }
    return { address, family: resolvedFamily }
  })
  if (records.length === 0) {
    throw new TypeError('Pinned AI endpoint has no validated DNS addresses')
  }

  return ((
    _hostname: string,
    options: PinnedLookupOptions,
    callback: PinnedLookupCallback
  ): void => {
    const requestedFamily = typeof options === 'number' ? options : options?.family ?? 0
    const matching = requestedFamily ? records.filter((record) => record.family === requestedFamily) : records
    if (matching.length === 0) {
      const error = Object.assign(new Error('No validated AI endpoint address matches the requested family'), {
        code: 'ENOTFOUND'
      }) as NodeJS.ErrnoException
      callback(error, '', 0)
      return
    }

    if (typeof options === 'object' && options?.all) {
      callback(null, matching)
      return
    }
    callback(null, matching[0].address, matching[0].family)
  }) as NonNullable<HttpRequestOptions['lookup']>
}

/**
 * Sends a request using only DNS addresses that were already resolved and
 * validated by AiCompanionService. The URL hostname remains unchanged so
 * HTTP Host routing, TLS SNI, and certificate hostname verification continue
 * to use the configured endpoint rather than the pinned IP address.
 */
export async function fetchWithPinnedDns(
  input: string,
  init: RequestInit,
  addresses: readonly PinnedDnsAddress[]
): Promise<Response> {
  const url = new URL(input)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new TypeError('Pinned AI endpoint must use HTTP or HTTPS')
  }
  if (init.redirect !== 'error') {
    throw new TypeError('Pinned AI requests must reject redirects')
  }

  const body = init.body
  let requestBody: string | Buffer | undefined
  if (body === null || body === undefined) {
    requestBody = undefined
  } else if (typeof body === 'string') {
    requestBody = body
  } else if (body instanceof Uint8Array) {
    requestBody = Buffer.from(body)
  } else if (body instanceof ArrayBuffer) {
    requestBody = Buffer.from(body)
  } else {
    throw new TypeError('Pinned AI requests require a string or binary request body')
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  const headers: Record<string, string> = {}
  new Headers(init.headers).forEach((value, name) => {
    headers[name] = value
  })
  headers['accept-encoding'] ??= 'identity'
  const method = (init.method ?? 'GET').toUpperCase()
  const options: HttpsRequestOptions = {
    hostname,
    port: url.port ? Number(url.port) : undefined,
    path: `${url.pathname}${url.search}`,
    method,
    headers,
    agent: false,
    lookup: createPinnedLookup(addresses),
    signal: init.signal ?? undefined,
    ...(url.protocol === 'https:' ? { servername: hostname } : {})
  }

  return new Promise<Response>((resolve, reject) => {
    const onResponse = (incoming: import('node:http').IncomingMessage): void => {
      try {
        const responseHeaders = new Headers()
        for (const [name, value] of Object.entries(incoming.headers)) {
          if (value === undefined) continue
          if (Array.isArray(value)) {
            for (const item of value) responseHeaders.append(name, item)
          } else {
            responseHeaders.set(name, value)
          }
        }

        const status = incoming.statusCode ?? 500
        if (status >= 300 && status < 400 && responseHeaders.has('location')) {
          incoming.destroy()
          reject(new TypeError('fetch failed: redirect not allowed'))
          return
        }
        if (status < 200 || status > 599) {
          incoming.destroy()
          reject(new RangeError(`fetch failed: invalid HTTP status ${status}`))
          return
        }

        const hasNoBody =
          method === 'HEAD' || status === 204 || status === 205 || status === 304
        if (hasNoBody) {
          incoming.destroy()
        }
        const responseBody = hasNoBody
          ? null
          : (Readable.toWeb(incoming) as ReadableStream<Uint8Array>)
        resolve(
          new Response(responseBody, {
            status,
            statusText: incoming.statusMessage,
            headers: responseHeaders
          })
        )
      } catch (error) {
        incoming.destroy()
        reject(error)
      }
    }

    const request =
      url.protocol === 'https:'
        ? httpsRequest(options, onResponse)
        : httpRequest(options as HttpRequestOptions, onResponse)
    request.once('error', reject)
    request.once('upgrade', (_response, socket) => {
      socket.destroy()
      reject(new TypeError('fetch failed: protocol upgrade not allowed'))
    })
    request.end(requestBody)
  })
}
