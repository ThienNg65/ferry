import { StringDecoder } from 'string_decoder'
import type { ClientChannel } from 'ssh2'
import { logAppEvent } from '../host/appLog'
import { host } from '../host/host'
import { SessionManager } from '../ssh/SessionManager'
import { isChannelLimitError, SshError } from '../ssh/errors'
import { shellEscape } from '../ssh/shellEscape'
import { FlowControl } from './FlowControl'
import { OutputBatcher } from './OutputBatcher'
import { EVENT_CHANNELS, type TerminalDataEvent, type TerminalExitEvent } from '../../shared/contract'

const EARLY_EXIT_MS = 1500

interface TerminalEntry {
  sessionId: string
  stream: ClientChannel
  exitCode: number | null
  flow: FlowControl
  exited: boolean
}

type StreamLifecycleLike = ClientChannel & {
  destroyed?: boolean
  writableEnded?: boolean
  writable?: boolean
  close?: () => void
  destroy?: () => void
}

function isStreamWritable(stream: ClientChannel): boolean {
  const s = stream as StreamLifecycleLike
  if (s.destroyed || s.writableEnded) {
    return false
  }
  return s.writable !== false
}

function safeWrite(stream: ClientChannel, data: string, terminalId: string): void {
  if (!isStreamWritable(stream)) {
    return
  }
  try {
    stream.write(data)
  } catch (err) {
    logAppEvent('warn', 'terminal.write_failed', {
      terminalId,
      message: err instanceof Error ? err.message : String(err)
    })
  }
}

function safeResize(stream: ClientChannel, cols: number, rows: number, terminalId: string): void {
  const s = stream as StreamLifecycleLike
  if (s.destroyed || s.writableEnded) {
    return
  }
  try {
    stream.setWindow(rows, cols, 0, 0)
  } catch (err) {
    logAppEvent('warn', 'terminal.resize_failed', {
      terminalId,
      message: err instanceof Error ? err.message : String(err)
    })
  }
}

function safeCloseStream(stream: ClientChannel): void {
  const s = stream as StreamLifecycleLike
  try {
    if (!s.destroyed && !s.writableEnded) {
      stream.end()
    }
  } catch {
    // Ignore errors when closing an already-ended or broken SSH channel.
  }
  try {
    s.close?.()
  } catch {
    // Ignore close errors.
  }
  try {
    if (!s.destroyed) {
      s.destroy?.()
    }
  } catch {
    // Ignore destroy errors.
  }
}

function attachCancelledStreamErrorHandler(stream: ClientChannel, terminalId: string): void {
  stream.on('error', (err: Error) => {
    logAppEvent('warn', 'terminal.cancelled_stream_error', {
      terminalId,
      message: err?.message ?? String(err)
    })
  })
  safeCloseStream(stream)
}

/**
 * TerminalManager — one interactive SSH shell (PTY) per `terminalId`, mirroring
 * {@link TailManager}'s shape. Unlike the tail subsystem there is no
 * auto-reconnect: a dropped shell is just gone, same as closing a real
 * terminal window.
 */
export class TerminalManager {
  private static instance: TerminalManager | null = null
  private readonly terminals = new Map<string, TerminalEntry>()
  private readonly openingTerminals = new Map<string, string>()
  private readonly cancelledOpens = new Set<string>()

  static getInstance(): TerminalManager {
    if (TerminalManager.instance === null) {
      TerminalManager.instance = new TerminalManager()
    }
    return TerminalManager.instance
  }

  private broadcastData(terminalId: string, data: string): void {
    const payload: TerminalDataEvent = { terminalId, data }
    host().broadcast(EVENT_CHANNELS.terminalData, payload)
  }

  private broadcastExit(terminalId: string, exitCode: number | null): void {
    const payload: TerminalExitEvent = { terminalId, exitCode }
    host().broadcast(EVENT_CHANNELS.terminalExit, payload)
  }

  /** Opens a PTY shell on `sessionId`'s connection. `terminalId` is caller-chosen. */
  async open(terminalId: string, sessionId: string, cols: number, rows: number, explicitCwd?: string): Promise<void> {
    if (this.terminals.has(terminalId)) {
      this.close(terminalId)
    }
    this.cancelledOpens.delete(terminalId)
    this.openingTerminals.set(terminalId, sessionId)
    try {
      const shell = SessionManager.getInstance().shell(sessionId)
      const cwd = explicitCwd && explicitCwd !== '.' ? explicitCwd : SessionManager.getInstance().cwd(sessionId)
      const hasCwd = Boolean(cwd) && cwd !== '.'
      const openPlain = async (): Promise<void> => {
        this.openingTerminals.set(terminalId, sessionId)
        try {
          let plain: ClientChannel
          try {
            plain = await shell.openShell({ cols, rows })
          } catch (err) {
            if (isChannelLimitError(err)) {
              throw new SshError(
                'SSH_EXEC',
                'SSH server channel limit (MaxSessions) reached. Close an unused terminal or log stream on this host, or increase MaxSessions on the server.',
                false
              )
            }
            throw err
          }
          if (this.cancelledOpens.has(terminalId)) {
            this.cancelledOpens.delete(terminalId)
            attachCancelledStreamErrorHandler(plain, terminalId)
            return
          }
          this.attach(terminalId, sessionId, plain)
          if (hasCwd) {
            safeWrite(plain, ` cd ${shellEscape(cwd)}\n`, terminalId)
          }
        } finally {
          this.cancelledOpens.delete(terminalId)
          this.openingTerminals.delete(terminalId)
        }
      }
      if (!hasCwd) {
        await openPlain()
        return
      }
      let stream: ClientChannel
      try {
        stream = await shell.openShellAt(cwd, { cols, rows })
      } catch (err) {
        if (isChannelLimitError(err)) {
          throw new SshError(
            'SSH_EXEC',
            'SSH server channel limit (MaxSessions) reached. Close an unused terminal or log stream on this host, or increase MaxSessions on the server.',
            false
          )
        }
        if (this.cancelledOpens.has(terminalId)) {
          this.cancelledOpens.delete(terminalId)
          return
        }
        await openPlain()
        return
      }
      if (this.cancelledOpens.has(terminalId)) {
        this.cancelledOpens.delete(terminalId)
        attachCancelledStreamErrorHandler(stream, terminalId)
        return
      }
      this.attach(terminalId, sessionId, stream, openPlain)
    } finally {
      this.cancelledOpens.delete(terminalId)
      this.openingTerminals.delete(terminalId)
    }
  }

  private attach(terminalId: string, sessionId: string, stream: ClientChannel, fallback?: () => Promise<void>): void {
    const startedAt = Date.now()
    let sawData = false
    const flow = new FlowControl(
      () => stream.pause(),
      () => stream.resume()
    )
    const entry: TerminalEntry = { sessionId, stream, exitCode: null, flow, exited: false }
    this.terminals.set(terminalId, entry)

    const decoder = new StringDecoder('utf8')
    const emitText = (text: string): void => {
      if (text.length === 0) {
        return
      }
      flow.sent(text.length)
      this.broadcastData(terminalId, text)
    }
    const batcher = new OutputBatcher((buf) => {
      if (this.terminals.get(terminalId) !== entry) {
        return
      }
      emitText(decoder.write(buf))
    })

    const finalizeClose = (allowFallback: boolean): void => {
      if (entry.exited) {
        return
      }
      entry.exited = true
      const closedByUser = this.terminals.get(terminalId) !== entry
      batcher.flush()
      if (!closedByUser) {
        emitText(decoder.end())
        this.terminals.delete(terminalId)
      }
      if (allowFallback && fallback && !closedByUser && !sawData && Date.now() - startedAt < EARLY_EXIT_MS) {
        void fallback().catch(() => this.broadcastExit(terminalId, entry.exitCode))
        return
      }
      if (!closedByUser) {
        this.broadcastExit(terminalId, entry.exitCode)
      }
    }

    stream.on('error', (err: Error) => {
      logAppEvent('warn', 'terminal.stream_error', {
        terminalId,
        sessionId,
        message: err?.message ?? String(err)
      })
      finalizeClose(false)
      safeCloseStream(stream)
    })
    stream.on('data', (chunk: Buffer) => {
      if (this.terminals.get(terminalId) !== entry) {
        return
      }
      sawData = true
      batcher.push(chunk)
    })
    stream.on('exit', (code: number | null) => {
      entry.exitCode = code
    })
    stream.on('close', () => {
      finalizeClose(true)
    })
  }

  /** Sends keystrokes/input to a shell. */
  write(terminalId: string, data: string): void {
    const entry = this.terminals.get(terminalId)
    if (!entry) return
    safeWrite(entry.stream, data, terminalId)
  }

  ack(terminalId: string, bytes: number): void {
    this.terminals.get(terminalId)?.flow.ack(bytes)
  }

  /** Resizes a shell's pseudo-terminal. */
  resize(terminalId: string, cols: number, rows: number): void {
    const entry = this.terminals.get(terminalId)
    if (!entry) return
    safeResize(entry.stream, cols, rows, terminalId)
  }

  /** Ends a shell. Safe to call on an already-closed terminal. */
  close(terminalId: string): void {
    const entry = this.terminals.get(terminalId)
    if (!entry) {
      if (this.openingTerminals.has(terminalId)) {
        this.cancelledOpens.add(terminalId)
      }
      return
    }
    this.terminals.delete(terminalId)
    safeCloseStream(entry.stream)
  }

  /** Closes every terminal bound to a session — called when that session closes. */
  closeAllForSession(sessionId: string): void {
    for (const [terminalId, openingSessionId] of this.openingTerminals) {
      if (openingSessionId === sessionId) {
        this.cancelledOpens.add(terminalId)
      }
    }
    for (const [terminalId, entry] of this.terminals) {
      if (entry.sessionId === sessionId) {
        this.close(terminalId)
      }
    }
  }
}
