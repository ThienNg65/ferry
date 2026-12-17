import { installStdioStdoutGuard, rawStdoutWrite } from './stdoutGuard'
import { existsSync, readFileSync } from 'fs'
import * as path from 'path'
import { createInterface } from 'readline'
import { logAppEvent } from '../main/host/appLog'
import { setFallbackLogDataDir } from '../main/host/securityLog'
import { startSidecar } from './sidecar'
import { defaultFerryDataDir, startNeutralinoExtension } from './wsExtension'

const STDIN_HANDSHAKE_TIMEOUT_MS = 10_000

setFallbackLogDataDir(defaultFerryDataDir())

process.on('unhandledRejection', (reason) => {
  const message = reason instanceof Error ? reason.message : String(reason)
  const stack = reason instanceof Error ? reason.stack : undefined
  console.error('sidecar: unhandledRejection:', reason)
  logAppEvent('error', 'process.unhandled_rejection', { message, ...(stack ? { stack } : {}) })
  process.exit(1)
})

process.on('uncaughtException', (err) => {
  console.error('sidecar: uncaughtException:', err)
  logAppEvent('error', 'process.uncaught_exception', {
    message: err.message,
    ...(err.stack ? { stack: err.stack } : {})
  })
  process.exit(1)
})

function argValue(prefix: string): string {
  const match = process.argv.find((a) => a.startsWith(prefix))
  return match ? match.slice(prefix.length) : ''
}

let nlPort = argValue('--nl-port=') || process.env.NL_PORT || ''
let nlToken = argValue('--nl-token=') || process.env.NL_TOKEN || ''
let nlConnectToken = argValue('--nl-connect-token=') || process.env.NL_CONNECT_TOKEN || ''
const extensionId = argValue('--nl-extension-id=') || process.env.NL_EXT_ID || 'js.ferry.sidecar'
const nlMode = process.argv.includes('--nl-mode')

function parseHandshake<T>(raw: string): T {
  try {
    return JSON.parse(raw) as T
  } catch {
    console.error('sidecar: invalid Neutralino handshake payload')
    process.exit(1)
  }
}

if ((!nlPort || !nlToken) && nlMode) {
  const nlPath = process.env.NL_PATH || process.cwd()
  const authInfoPath = path.join(nlPath, '.nl', 'auth_info.json')
  if (existsSync(authInfoPath)) {
    const info = parseHandshake<{ port?: number | string; nlToken?: string; nlConnectToken?: string }>(
      readFileSync(authInfoPath, 'utf8')
    )
    nlPort = info.port ? String(info.port) : ''
    nlToken = info.nlToken || ''
    nlConnectToken = info.nlConnectToken || ''
  }
}

export interface StdinHandshakeOptions {
  input: NodeJS.ReadableStream
  timeoutMs?: number
  onHandshake: (info: { nlPort: string; nlToken: string; nlConnectToken?: string }) => void
  onAbort: (reason: 'close' | 'timeout' | 'invalid') => void
}

export function awaitNeutralinoStdinHandshake(options: StdinHandshakeOptions): void {
  const timeoutMs = options.timeoutMs ?? STDIN_HANDSHAKE_TIMEOUT_MS
  const rl = createInterface({ input: options.input, crlfDelay: Infinity })
  let settled = false

  const cleanup = (): void => {
    clearTimeout(timer)
    rl.removeListener('line', onLine)
    rl.removeListener('close', onClose)
    rl.close()
  }

  const timer = setTimeout(() => {
    if (settled) return
    settled = true
    cleanup()
    options.onAbort('timeout')
  }, timeoutMs)
  timer.unref?.()

  const onClose = (): void => {
    if (settled) return
    settled = true
    cleanup()
    options.onAbort('close')
  }

  const onLine = (line: string): void => {
    if (settled) return
    settled = true
    cleanup()
    let info: { nlPort?: number | string; nlToken?: string; nlConnectToken?: string }
    try {
      info = JSON.parse(line) as { nlPort?: number | string; nlToken?: string; nlConnectToken?: string }
    } catch {
      options.onAbort('invalid')
      return
    }
    if (!info || typeof info !== 'object' || !info.nlPort || !info.nlToken) {
      options.onAbort('invalid')
      return
    }
    options.onHandshake({
      nlPort: String(info.nlPort),
      nlToken: info.nlToken,
      nlConnectToken: info.nlConnectToken
    })
  }

  rl.once('line', onLine)
  rl.once('close', onClose)
}

if (!process.env.VITEST) {
  if (nlPort && nlToken) {
    startNeutralinoExtension({ nlPort, nlToken, nlConnectToken, extensionId })
  } else if (nlMode) {
    // Neutralino can also hand extension auth parameters on stdin's first JSON line.
    awaitNeutralinoStdinHandshake({
      input: process.stdin,
      onHandshake: (info) => {
        startNeutralinoExtension({
          nlPort: info.nlPort,
          nlToken: info.nlToken,
          nlConnectToken: info.nlConnectToken,
          extensionId
        })
      },
      onAbort: (reason) => {
        const message =
          reason === 'timeout'
            ? 'sidecar: timed out waiting for Neutralino stdin handshake'
            : reason === 'close'
              ? 'sidecar: stdin closed before Neutralino handshake'
              : 'sidecar: invalid or missing Neutralino stdin handshake'
        console.error(message)
        logAppEvent('error', 'sidecar.stdin_handshake_aborted', { reason })
        process.exit(1)
      }
    })
  } else {
    installStdioStdoutGuard()
    startSidecar(
      process.stdin,
      (line) => rawStdoutWrite(`${line}\n`),
      (code) => process.exit(code),
      { enableStageDropServer: true }
    )
  }
}
