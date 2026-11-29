import * as path from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import type { Client, ClientChannel, SFTPWrapper, Stats } from 'ssh2'
import { BoundedLineBuffer } from './BoundedLineBuffer'
import { SshError } from './errors'
import { withRetry } from './retry'
import { shellEscape } from './shellEscape'

/** Result of a buffered remote command. */
export interface ExecResult {
  /** Full stdout captured. */
  stdout: string
  /** Full stderr captured. */
  stderr: string
  /** Process exit code (or null if the channel closed without one). */
  code: number | null
}

/** Options shared by all remote operations. */
export interface RemoteOptions {
  /** Hard timeout in ms; the operation rejects with SSH_TIMEOUT when exceeded. */
  timeoutMs?: number
  /** Abort signal — aborting destroys the channel and rejects with CANCELLED. */
  signal?: AbortSignal
  /** Retry attempts for transient failures (1 = no retry). Default 1. */
  attempts?: number
  /** Optional cap on combined stdout + stderr bytes before aborting with SSH_EXEC. */
  maxOutputBytes?: number
}

/** Options for {@link RemoteShell.execLines}. */
export interface ExecLinesOptions extends Omit<RemoteOptions, 'timeoutMs' | 'maxOutputBytes'> {
  /** Idle timeout after channel open. Null keeps a quiet stream connected. */
  timeoutMs?: number | null
  /** Called for each stdout line; oversized lines are capped and marked as truncated. */
  onLine: (line: string) => void
  /** Called for each chunk of stderr. */
  onStderr?: (chunk: string) => void
  /** Exposes stream pause/resume controls for downstream backpressure. */
  onStream?: (controls: { pause: () => void; resume: () => void }) => void
}

const DEFAULT_TIMEOUT_MS = 30_000

/** A directory entry as reported over SFTP. */
export interface SftpEntry {
  filename: string
  longname: string
  /**
   * Whether the raw (lstat-style) SFTP attrs report this entry as a
   * directory. For a symlink this reflects the *link itself*, not its
   * target — callers must resolve symlinked entries separately via `stat`.
   */
  isDirectory: boolean
  isSymlink: boolean
  size: number
  /** Modified time in epoch milliseconds. */
  mtimeMs: number
  /** Octal permission string, e.g. "0755". */
  permissions: string
}

/**
 * RemoteShell — resilient wrapper around a single connected `ssh2.Client`.
 *
 * Every buffered/streamed exec enforces a hard timeout, honours an
 * {@link AbortSignal}, and can retry transient failures with exponential
 * backoff. The shell does NOT own the connection lifecycle — the
 * SessionManager does. It only issues operations over a client it is handed.
 *
 * Covers both exec (buffered/streamed) and SFTP off the same connection —
 * a wrapper library that only exposes SFTP (e.g. ssh2-sftp-client) would give
 * no path to raw exec channels, which remote tail and remote unzip both need.
 */
export class RemoteShell {
  private readonly client: Client
  private sftpPromise: Promise<SFTPWrapper> | null = null

  /**
   * @param client - an already-connected ssh2 Client owned by the SessionManager.
   */
  constructor(client: Client) {
    this.client = client
  }

  // ── Buffered exec ──────────────────────────────────────────────────────────

  /**
   * Runs a remote command and resolves with its full output, including the
   * exit code — a non-zero exit is NOT rejected (the command may have had
   * side effects, and "failure" is command-specific); callers check
   * `result.code` themselves (see {@link UnzipService.extractRemote}).
   * Only rejects with {@link SshError} `SSH_TIMEOUT` on timeout, `SSH_EXEC` if
   * the channel itself fails to open, or `CANCELLED` when the signal aborts.
   *
   * @param command - shell command to run
   * @param opts    - timeout / signal / retry
   */
  exec(command: string, opts: RemoteOptions = {}): Promise<ExecResult> {
    return withRetry(() => this.execOnce(command, opts), {
      attempts: opts.attempts ?? 1,
      signal: opts.signal
    })
  }

  execWithStdin(
    command: string,
    input?: Buffer,
    opts: { timeoutMs?: number; signal?: AbortSignal; maxOutputBytes?: number } = {}
  ): Promise<{ stdout: Buffer; stderr: string; code: number | null }> {
    const timeoutMs = opts.timeoutMs ?? 120_000
    return new Promise((resolve, reject) => {
      if (opts.signal?.aborted) {
        reject(new SshError('CANCELLED', 'Command cancelled'))
        return
      }
      let settled = false
      let activeStream: ClientChannel | null = null
      let timer: ReturnType<typeof setTimeout> | null = null

      const cleanup = (): void => {
        if (timer) {
          clearTimeout(timer)
          timer = null
        }
        opts.signal?.removeEventListener('abort', onAbort)
      }
      const fail = (e: SshError): void => {
        if (settled) return
        settled = true
        cleanup()
        activeStream?.destroy()
        reject(e)
      }
      const onAbort = (): void => fail(new SshError('CANCELLED', 'Command cancelled'))
      opts.signal?.addEventListener('abort', onAbort, { once: true })

      timer = setTimeout(() => {
        fail(new SshError('SSH_TIMEOUT', `Command timed out after ${timeoutMs}ms`, true))
      }, timeoutMs)

      this.client.exec(command, (execErr, stream) => {
        if (execErr) {
          fail(new SshError('SSH_EXEC', execErr.message))
          return
        }
        if (settled) {
          stream.destroy()
          return
        }
        activeStream = stream
        const out: Buffer[] = []
        const stderr: Buffer[] = []
        let totalBytes = 0
        const checkOutputLimit = (chunk: Buffer): boolean => {
          totalBytes += chunk.length
          if (opts.maxOutputBytes !== undefined && totalBytes > opts.maxOutputBytes) {
            fail(new SshError('SSH_EXEC', `Command output exceeded ${opts.maxOutputBytes} bytes`))
            return false
          }
          return true
        }
        stream.on('data', (chunk: Buffer) => {
          if (checkOutputLimit(chunk)) out.push(chunk)
        })
        stream.stderr.on('data', (chunk: Buffer) => {
          if (checkOutputLimit(chunk)) stderr.push(chunk)
        })
        stream.on('close', (code: number | null) => {
          if (settled) return
          settled = true
          cleanup()
          resolve({ stdout: Buffer.concat(out), stderr: Buffer.concat(stderr).toString('utf8'), code })
        })
        stream.on('error', (e: Error) => fail(new SshError('SSH_EXEC', e.message)))
        stream.end(input)
      })
    })
  }

  execStream(
    command: string,
    opts: {
      stdinStream?: NodeJS.ReadableStream
      stdoutStream?: NodeJS.WritableStream
      timeoutMs?: number
      signal?: AbortSignal
    } = {}
  ): Promise<{ code: number | null; stderr: string }> {
    const timeoutMs = opts.timeoutMs ?? 120_000
    return new Promise((resolve, reject) => {
      if (opts.signal?.aborted) {
        reject(new SshError('CANCELLED', 'Command cancelled'))
        return
      }
      let settled = false
      let activeStream: ClientChannel | null = null
      let timer: ReturnType<typeof setTimeout> | null = null
      let streamClosed = false
      let exitCode: number | null = null
      let stdoutFinished = !opts.stdoutStream
      const stderrChunks: Buffer[] = []
      let stderrBytes = 0
      const MAX_STDERR_BYTES = 64 * 1024

      const maybeDestroy = (s: unknown): void => {
        if (s && typeof (s as { destroy?: unknown }).destroy === 'function') {
          ;(s as { destroy: () => void }).destroy()
        }
      }

      const destroyStdinStream = (): void => {
        const stdin = opts.stdinStream
        if (!stdin) return
        if (typeof (stdin as { unpipe?: unknown }).unpipe === 'function' && activeStream) {
          ;(stdin as { unpipe: (dest: unknown) => void }).unpipe(activeStream)
        }
        stdin.on('error', () => undefined)
        maybeDestroy(stdin)
      }

      const cleanup = (): void => {
        if (timer) {
          clearTimeout(timer)
          timer = null
        }
        opts.signal?.removeEventListener('abort', onAbort)
        if (opts.stdinStream) {
          opts.stdinStream.removeListener('error', onStdinError)
        }
        if (opts.stdoutStream) {
          opts.stdoutStream.removeListener('error', onStdoutError)
          opts.stdoutStream.removeListener('finish', onStdoutFinish)
          opts.stdoutStream.removeListener('close', onStdoutClose)
        }
      }

      const tryResolve = (): void => {
        if (settled || !streamClosed || !stdoutFinished) return
        settled = true
        destroyStdinStream()
        cleanup()
        resolve({ code: exitCode, stderr: Buffer.concat(stderrChunks).toString('utf8') })
      }

      const fail = (e: SshError): void => {
        if (settled) return
        settled = true
        destroyStdinStream()
        cleanup()
        activeStream?.destroy()
        maybeDestroy(opts.stdoutStream)
        reject(e)
      }

      const onAbort = (): void => fail(new SshError('CANCELLED', 'Command cancelled'))
      const onStdinError = (e: Error): void => fail(new SshError('UNKNOWN', e.message))
      const onStdoutError = (e: Error): void => fail(new SshError('UNKNOWN', e.message))
      const onStdoutFinish = (): void => {
        stdoutFinished = true
        tryResolve()
      }
      const onStdoutClose = (): void => {
        if (!stdoutFinished) {
          fail(new SshError('UNKNOWN', 'Output stream closed before finishing'))
        }
      }

      opts.signal?.addEventListener('abort', onAbort, { once: true })
      if (opts.stdinStream) {
        opts.stdinStream.on('error', onStdinError)
      }
      if (opts.stdoutStream) {
        opts.stdoutStream.on('error', onStdoutError)
        opts.stdoutStream.on('finish', onStdoutFinish)
        opts.stdoutStream.on('close', onStdoutClose)
      }

      timer = setTimeout(() => {
        fail(new SshError('SSH_TIMEOUT', `Command timed out after ${timeoutMs}ms`, true))
      }, timeoutMs)

      this.client.exec(command, (execErr, stream) => {
        if (execErr) {
          fail(new SshError('SSH_EXEC', execErr.message))
          return
        }
        if (settled) {
          stream.destroy()
          return
        }
        activeStream = stream
        stream.stderr.on('data', (chunk: Buffer) => {
          if (stderrBytes < MAX_STDERR_BYTES) {
            const slice = chunk.subarray(0, MAX_STDERR_BYTES - stderrBytes)
            stderrChunks.push(slice)
            stderrBytes += slice.length
          }
        })
        if (opts.stdoutStream) {
          stream.pipe(opts.stdoutStream)
        } else {
          stream.resume()
        }
        if (opts.stdinStream) {
          opts.stdinStream.pipe(stream)
        } else {
          stream.end()
        }
        stream.on('close', (code: number | null) => {
          streamClosed = true
          exitCode = code
          if (opts.stdoutStream && !stdoutFinished) {
            opts.stdoutStream.end()
          }
          tryResolve()
        })
        stream.on('error', (e: Error) => fail(new SshError('SSH_EXEC', e.message)))
      })
    })
  }

  private execOnce(command: string, opts: RemoteOptions): Promise<ExecResult> {
    const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS

    return new Promise<ExecResult>((resolve, reject) => {
      let settled = false
      let timer: ReturnType<typeof setTimeout> | null = null
      // Set once the channel opens — lets onAbort destroy it exactly like the timeout path
      // does, instead of leaving it open server-side until the remote command exits on its own.
      let activeStream: ClientChannel | null = null

      const cleanup = (): void => {
        if (timer) {
          clearTimeout(timer)
          timer = null
        }
        opts.signal?.removeEventListener('abort', onAbort)
      }
      const fail = (e: SshError): void => {
        if (settled) {
          return
        }
        settled = true
        cleanup()
        activeStream?.destroy()
        reject(e)
      }
      const onAbort = (): void => fail(new SshError('CANCELLED', 'Command cancelled'))

      if (opts.signal?.aborted) {
        reject(new SshError('CANCELLED', 'Command cancelled'))
        return
      }
      opts.signal?.addEventListener('abort', onAbort, { once: true })

      timer = setTimeout(() => {
        fail(new SshError('SSH_TIMEOUT', `Command timed out after ${timeoutMs}ms`, true))
      }, timeoutMs)

      this.client.exec(command, (execErr, stream) => {
        if (execErr) {
          fail(new SshError('SSH_EXEC', execErr.message, true))
          return
        }
        if (settled) {
          // Aborted (or timed out) in the window between the exec call and this callback.
          stream.destroy()
          return
        }
        activeStream = stream

        const stdout: Buffer[] = []
        const stderr: Buffer[] = []
        let totalBytes = 0
        const checkOutputLimit = (chunk: Buffer): boolean => {
          totalBytes += chunk.length
          if (opts.maxOutputBytes !== undefined && totalBytes > opts.maxOutputBytes) {
            fail(new SshError('SSH_EXEC', `Command output exceeded ${opts.maxOutputBytes} bytes`))
            return false
          }
          return true
        }
        stream.on('data', (chunk: Buffer) => {
          if (checkOutputLimit(chunk)) stdout.push(chunk)
        })
        stream.stderr.on('data', (chunk: Buffer) => {
          if (checkOutputLimit(chunk)) stderr.push(chunk)
        })
        stream.on('error', (e: Error) => fail(new SshError('SSH_EXEC', e.message, true)))
        stream.on('close', (code: number | null) => {
          if (settled) {
            return
          }
          settled = true
          cleanup()
          resolve({
            stdout: Buffer.concat(stdout).toString('utf8'),
            stderr: Buffer.concat(stderr).toString('utf8'),
            code
          })
        })
      })
    })
  }

  // ── Streamed exec ────────────────────────────────────────────────────────────

  /**
   * Runs a remote command and invokes `onLine` for each complete stdout line.
   *
   * Used for long-running commands (`tail -F`) where output must surface
   * incrementally. Resolves when the channel closes. Timeout and abort reject
   * as in {@link exec}.
   *
   * @param command - shell command to run
   * @param opts    - line callback plus timeout / signal
   */
  execLines(command: string, opts: ExecLinesOptions): Promise<number | null> {
    const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : opts.timeoutMs

    return new Promise<number | null>((resolve, reject) => {
      let settled = false
      let timer: ReturnType<typeof setTimeout> | null = null
      // Set once the channel opens — lets onAbort destroy it exactly like the timeout path
      // does, instead of leaving it open server-side until the remote command exits on its own.
      let activeStream: ClientChannel | null = null

      const cleanup = (): void => {
        if (timer) {
          clearTimeout(timer)
          timer = null
        }
        opts.signal?.removeEventListener('abort', onAbort)
      }
      const fail = (e: SshError): void => {
        if (settled) {
          return
        }
        settled = true
        cleanup()
        if (e.code === 'CANCELLED' && activeStream) {
          try {
            activeStream.signal?.('TERM')
            activeStream.close?.()
          } catch {
            // Ignore stream signal/close errors during abort
          }
        }
        activeStream?.destroy()
        reject(e)
      }
      const onAbort = (): void => fail(new SshError('CANCELLED', 'Stream cancelled'))

      if (opts.signal?.aborted) {
        reject(new SshError('CANCELLED', 'Stream cancelled'))
        return
      }
      opts.signal?.addEventListener('abort', onAbort, { once: true })

      const arm = (delayMs: number | null): void => {
        if (timer) {
          clearTimeout(timer)
          timer = null
        }
        if (delayMs !== null) {
          timer = setTimeout(() => {
            fail(new SshError('SSH_TIMEOUT', `Stream idle for ${delayMs}ms`, true))
          }, delayMs)
        }
      }
      // Even an indefinitely quiet stream must open its channel promptly.
      arm(timeoutMs ?? DEFAULT_TIMEOUT_MS)

      this.client.exec(command, (execErr, stream) => {
        if (execErr) {
          fail(new SshError('SSH_EXEC', execErr.message, true))
          return
        }
        if (settled) {
          // Aborted (or timed out) in the window between the exec call and this callback.
          stream.destroy()
          return
        }
        activeStream = stream
        opts.onStream?.({
          pause: () => stream.pause?.(),
          resume: () => stream.resume?.()
        })
        arm(timeoutMs)

        const stdoutDecoder = new StringDecoder('utf8')
        const stderrDecoder = new StringDecoder('utf8')
        const stdoutLines = new BoundedLineBuffer()
        const emitStdoutLine = (raw: string): void => {
          const line = raw.replace(/\r$/, '')
          if (line.length > 0) {
            opts.onLine(line)
          }
        }

        stream.on('data', (chunk: Buffer) => {
          arm(timeoutMs)
          stdoutLines.push(stdoutDecoder.write(chunk), emitStdoutLine)
        })
        stream.stderr.on('data', (chunk: Buffer) => {
          arm(timeoutMs)
          const decoded = stderrDecoder.write(chunk)
          if (decoded.length > 0) {
            opts.onStderr?.(decoded)
          }
        })
        stream.on('error', (e: Error) => fail(new SshError('SSH_EXEC', e.message, true)))
        stream.on('close', (code: number | null) => {
          if (settled) {
            return
          }
          settled = true
          cleanup()
          stdoutLines.push(stdoutDecoder.end(), emitStdoutLine)
          stdoutLines.flush(emitStdoutLine)
          const stderrRemainder = stderrDecoder.end()
          if (stderrRemainder.length > 0) {
            opts.onStderr?.(stderrRemainder)
          }
          resolve(code)
        })
      })
    })
  }

  // ── Interactive shell (PTY) ───────────────────────────────────────────────────

  /**
   * Opens an interactive shell channel with a pseudo-terminal attached — the
   * basis for the Terminal feature. Unlike {@link exec}/{@link execLines},
   * the caller owns the returned channel directly (writes keystrokes, reads
   * output, resizes via `setWindow`); there is no buffering/timeout wrapper
   * here since a shell has no natural "done" state.
   *
   * @param opts - initial terminal size
   */
  openShell(opts: { cols: number; rows: number }): Promise<ClientChannel> {
    return new Promise((resolve, reject) => {
      this.client.shell({ term: 'xterm-256color', cols: opts.cols, rows: opts.rows }, (err, stream) => {
        if (err) {
          reject(new SshError('SSH_EXEC', err.message))
          return
        }
        resolve(stream)
      })
    })
  }

  openShellAt(cwd: string, opts: { cols: number; rows: number }): Promise<ClientChannel> {
    return new Promise((resolve, reject) => {
      const command = `cd ${shellEscape(cwd)} 2>/dev/null; exec "\${SHELL:-/bin/sh}" -l`
      this.client.exec(command, { pty: { term: 'xterm-256color', cols: opts.cols, rows: opts.rows } }, (err, stream) => {
        if (err) {
          reject(new SshError('SSH_EXEC', err.message))
          return
        }
        resolve(stream)
      })
    })
  }

  // ── SFTP ─────────────────────────────────────────────────────────────────────

  private withSftpTimeout<T>(
    label: string,
    timeoutMs: number,
    start: (resolve: (value: T) => void, reject: (err: unknown) => void) => void
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        reject(new SshError('SSH_TIMEOUT', `${label} timed out after ${timeoutMs}ms`, true))
      }, timeoutMs)
      start(
        (value) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          resolve(value)
        },
        (err) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          reject(err)
        }
      )
    })
  }

  /** Lazily opens (and caches) the SFTP subsystem for this connection. */
  sftp(): Promise<SFTPWrapper> {
    if (!this.sftpPromise) {
      let timedOut = false
      const pending = this.withSftpTimeout<SFTPWrapper>('SFTP subsystem open', DEFAULT_TIMEOUT_MS, (resolve, reject) => {
        this.client.sftp((sftpErr, sftp) => {
          if (timedOut) {
            sftp?.end()
            return
          }
          if (sftpErr) {
            if (this.sftpPromise === pending) {
              this.sftpPromise = null
            }
            reject(new SshError('SFTP', `SFTP subsystem error: ${sftpErr.message}`, true))
            return
          }
          const clear = (): void => {
            if (this.sftpPromise === pending) {
              this.sftpPromise = null
            }
          }
          sftp.once('close', clear)
          sftp.on('error', clear)
          resolve(sftp)
        })
      }).catch((err) => {
        timedOut = true
        if (this.sftpPromise === pending) {
          this.sftpPromise = null
        }
        throw err
      })
      this.sftpPromise = pending
    }
    return this.sftpPromise
  }

  /** Lists a remote directory's entries. */
  async readdir(remotePath: string): Promise<SftpEntry[]> {
    const sftp = await this.sftp()
    return this.withSftpTimeout<SftpEntry[]>(`SFTP readdir "${remotePath}"`, 60_000, (resolve, reject) => {
      sftp.readdir(remotePath, (readErr, list) => {
        if (readErr) {
          const code = (readErr as { code?: number }).code === 2 ? 'NOT_FOUND' : 'SFTP'
          reject(new SshError(code, `Failed to list "${remotePath}": ${readErr.message}`))
          return
        }
        resolve(
          list.map((item) => ({
            filename: item.filename,
            longname: item.longname,
            isDirectory: (item.attrs.mode & 0o170000) === 0o040000,
            isSymlink: (item.attrs.mode & 0o170000) === 0o120000,
            size: item.attrs.size ?? 0,
            mtimeMs: (item.attrs.mtime ?? 0) * 1000,
            permissions: (item.attrs.mode & 0o7777).toString(8).padStart(4, '0')
          }))
        )
      })
    })
  }

  /** Resolves a (possibly relative) remote path to its canonical absolute form. */
  async realpath(remotePath: string): Promise<string> {
    const sftp = await this.sftp()
    return this.withSftpTimeout<string>(`SFTP realpath "${remotePath}"`, DEFAULT_TIMEOUT_MS, (resolve, reject) => {
      sftp.realpath(remotePath, (realErr, absPath) => {
        if (realErr) {
          reject(new SshError('SFTP', `Failed to resolve "${remotePath}": ${realErr.message}`))
          return
        }
        resolve(absPath)
      })
    })
  }

  /** Resolves a symlink's immediate target (not canonicalized — unlike `realpath`, does not follow chains). */
  async readlink(remotePath: string): Promise<string> {
    const sftp = await this.sftp()
    return this.withSftpTimeout<string>(`SFTP readlink "${remotePath}"`, DEFAULT_TIMEOUT_MS, (resolve, reject) => {
      sftp.readlink(remotePath, (linkErr, target) => {
        if (linkErr) {
          reject(new SshError('SFTP', `Failed to read link "${remotePath}": ${linkErr.message}`))
          return
        }
        resolve(target)
      })
    })
  }

  /** Stats a remote path (following symlinks). */
  async stat(remotePath: string): Promise<Stats> {
    const sftp = await this.sftp()
    return this.withSftpTimeout<Stats>(`SFTP stat "${remotePath}"`, DEFAULT_TIMEOUT_MS, (resolve, reject) => {
      sftp.stat(remotePath, (statErr, stats) => {
        if (statErr) {
          reject(new SshError('NOT_FOUND', `"${remotePath}" not found: ${statErr.message}`))
          return
        }
        resolve(stats)
      })
    })
  }

  /** Stats a remote path without following symlinks. */
  async lstat(remotePath: string): Promise<Stats> {
    const sftp = await this.sftp()
    return this.withSftpTimeout<Stats>(`SFTP lstat "${remotePath}"`, DEFAULT_TIMEOUT_MS, (resolve, reject) => {
      sftp.lstat(remotePath, (statErr, stats) => {
        if (statErr) {
          const code = (statErr as { code?: number }).code === 2 ? 'NOT_FOUND' : 'SFTP'
          reject(new SshError(code, `"${remotePath}" not found: ${statErr.message}`))
          return
        }
        resolve(stats)
      })
    })
  }

  /** Reads up to `maxBytes` of a remote file as a raw Buffer, reusing an optional `stat` result. */
  async readFileBuffer(
    remotePath: string,
    maxBytes: number,
    existingStats?: Stats,
    opts?: { timeoutMs?: number; signal?: AbortSignal }
  ): Promise<{ buffer: Buffer; truncated: boolean; size: number }> {
    if (!Number.isFinite(maxBytes) || maxBytes < 0) {
      throw new SshError('VALIDATION', `Invalid maxBytes (${maxBytes}) for "${remotePath}"`)
    }
    if (opts?.signal?.aborted) {
      throw new SshError('CANCELLED', 'Read cancelled')
    }
    const sftp = await this.sftp()
    const stats = existingStats ?? (await this.stat(remotePath))
    const size = stats.size ?? 0
    const length = Math.min(size, maxBytes)
    if (length === 0) {
      return { buffer: Buffer.alloc(0), truncated: size > length, size }
    }
    const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS
    return new Promise((resolve, reject) => {
      let settled = false
      let ended = false
      let receivedBytes = 0
      const stream = sftp.createReadStream(remotePath, { start: 0, end: length - 1 })
      const chunks: Buffer[] = []
      let timer: ReturnType<typeof setTimeout> | null = null

      const cleanup = (): void => {
        if (timer) {
          clearTimeout(timer)
          timer = null
        }
        opts?.signal?.removeEventListener('abort', onAbort)
      }
      const fail = (err: SshError): void => {
        if (settled) return
        settled = true
        cleanup()
        stream.destroy()
        reject(err)
      }
      const onAbort = (): void => fail(new SshError('CANCELLED', 'Read cancelled'))
      opts?.signal?.addEventListener('abort', onAbort, { once: true })

      timer = setTimeout(() => {
        fail(new SshError('SSH_TIMEOUT', `SFTP read "${remotePath}" timed out after ${timeoutMs}ms`, true))
      }, timeoutMs)

      stream.on('data', (chunk: Buffer) => {
        if (settled) return
        receivedBytes += chunk.length
        if (receivedBytes > maxBytes) {
          fail(new SshError('SFTP', `SFTP read "${remotePath}" exceeded ${maxBytes} bytes`))
          return
        }
        chunks.push(chunk)
      })
      stream.on('end', () => {
        ended = true
      })
      stream.on('error', (readErr: Error) => {
        fail(new SshError('SFTP', `Failed to read "${remotePath}": ${readErr.message}`))
      })
      stream.on('close', () => {
        if (settled) return
        if (!ended) {
          fail(new SshError('SFTP', `Failed to read "${remotePath}": stream closed prematurely`))
          return
        }
        settled = true
        cleanup()
        resolve({
          buffer: Buffer.concat(chunks),
          truncated: size > maxBytes,
          size
        })
      })
    })
  }

  /** Reads a remote file's content as text, capped at `maxBytes` (huge files are truncated, not rejected). */
  async readFile(remotePath: string, maxBytes: number): Promise<{ content: string; truncated: boolean; size: number }> {
    const { buffer, truncated, size } = await this.readFileBuffer(remotePath, maxBytes)
    return {
      content: buffer.toString('utf-8'),
      truncated,
      size
    }
  }

  /** Creates a remote directory. */
  async mkdir(remotePath: string): Promise<void> {
    const sftp = await this.sftp()
    return this.withSftpTimeout<void>(`SFTP mkdir "${remotePath}"`, DEFAULT_TIMEOUT_MS, (resolve, reject) => {
      sftp.mkdir(remotePath, (mkdirErr) => {
        if (mkdirErr) {
          reject(new SshError('SFTP', `Failed to create "${remotePath}": ${mkdirErr.message}`))
          return
        }
        resolve()
      })
    })
  }

  async touch(remotePath: string): Promise<void> {
    const sftp = await this.sftp()
    return this.withSftpTimeout<void>(`SFTP touch "${remotePath}"`, DEFAULT_TIMEOUT_MS, (resolve, reject) => {
      sftp.open(remotePath, 'wx', (openErr, handle) => {
        if (openErr) {
          reject(new SshError('SFTP', `Failed to create "${remotePath}": ${openErr.message}`))
          return
        }
        sftp.close(handle, () => resolve())
      })
    })
  }

  /** Sets a remote path's permissions. `mode` is an octal string (e.g. "0755" or "755"). */
  async chmod(remotePath: string, mode: string): Promise<void> {
    if (!/^[0-7]{3,4}$/.test(mode)) {
      throw new SshError('VALIDATION', `Invalid permission mode "${mode}" — expected an octal string like "755" or "0755"`)
    }
    const sftp = await this.sftp()
    return this.withSftpTimeout<void>(`SFTP chmod "${remotePath}"`, DEFAULT_TIMEOUT_MS, (resolve, reject) => {
      sftp.chmod(remotePath, parseInt(mode, 8), (chmodErr) => {
        if (chmodErr) {
          reject(new SshError('SFTP', `Failed to set permissions on "${remotePath}": ${chmodErr.message}`))
          return
        }
        resolve()
      })
    })
  }

  /** Renames/moves a remote path. */
  async rename(fromPath: string, toPath: string): Promise<void> {
    const sftp = await this.sftp()
    return this.withSftpTimeout<void>(`SFTP rename "${fromPath}"`, DEFAULT_TIMEOUT_MS, (resolve, reject) => {
      sftp.rename(fromPath, toPath, (renameErr) => {
        if (renameErr) {
          reject(new SshError('SFTP', `Failed to rename "${fromPath}": ${renameErr.message}`))
          return
        }
        resolve()
      })
    })
  }

  /** Deletes a remote file. */
  async unlink(remotePath: string): Promise<void> {
    const sftp = await this.sftp()
    return this.withSftpTimeout<void>(`SFTP unlink "${remotePath}"`, DEFAULT_TIMEOUT_MS, (resolve, reject) => {
      sftp.unlink(remotePath, (unlinkErr) => {
        if (unlinkErr) {
          reject(new SshError('SFTP', `Failed to delete "${remotePath}": ${unlinkErr.message}`))
          return
        }
        resolve()
      })
    })
  }

  /** Removes a remote (empty) directory. */
  async rmdir(remotePath: string): Promise<void> {
    const sftp = await this.sftp()
    return this.withSftpTimeout<void>(`SFTP rmdir "${remotePath}"`, DEFAULT_TIMEOUT_MS, (resolve, reject) => {
      sftp.rmdir(remotePath, (rmdirErr) => {
        if (rmdirErr) {
          reject(new SshError('SFTP', `Failed to remove directory "${remotePath}": ${rmdirErr.message}`))
          return
        }
        resolve()
      })
    })
  }

  /** Creates a remote directory and any missing parent directories (`mkdir -p`; no error if it already exists). */
  async mkdirRecursive(remotePath: string): Promise<void> {
    try {
      const result = await this.exec(`mkdir -p -- ${shellEscape(remotePath)}`)
      if (result.code === 0) {
        return
      }
    } catch (e) {
      if (e instanceof SshError && (e.code === 'CANCELLED' || e.code === 'SSH_TIMEOUT')) {
        throw e
      }
    }
    await this.mkdirRecursiveSftp(remotePath)
  }

  private async mkdirRecursiveSftp(remotePath: string): Promise<void> {
    const isAbsolute = remotePath.startsWith('/')
    const parts = remotePath.split('/').filter(Boolean)
    let current = isAbsolute ? '' : '.'
    for (const part of parts) {
      current = current === '.' ? part : `${current}/${part}`
      try {
        const existing = await this.stat(current)
        if (!existing.isDirectory()) {
          throw new SshError('SFTP', `Cannot create directory "${current}": path exists as a non-directory`)
        }
      } catch (e) {
        if (e instanceof SshError && e.code !== 'NOT_FOUND') {
          throw e
        }
        try {
          await this.mkdir(current)
        } catch (mkdirErr) {
          const check = await this.stat(current).catch(() => null)
          if (!check?.isDirectory()) {
            throw mkdirErr
          }
        }
      }
    }
  }

  /** Walks parents before children over SFTP. When requested, includes symlinks as leaves. */
  async readdirRecursive(
    remotePath: string,
    includeSymlinks = false
  ): Promise<{ relPath: string; isDir: boolean; isSymlink?: true; size: number; mtimeMs?: number }[]> {
    const results: { relPath: string; isDir: boolean; isSymlink?: true; size: number; mtimeMs?: number }[] = []

    const walk = async (currentPath: string, relBase: string): Promise<void> => {
      const entries = await this.readdir(currentPath)
      for (const entry of entries) {
        if (entry.filename === '.' || entry.filename === '..') {
          continue
        }
        // The server controls `filename` — a malicious/compromised server could name an entry
        // `../../evil` or embed a path separator to escape the destination root once this relPath
        // is joined against a local/remote base elsewhere (TransferQueue, SyncService).
        if (!entry.filename || entry.filename.includes('/') || entry.filename.includes('\\')) {
          throw new SshError(
            'SFTP',
            `Refusing to process unsafe remote entry name "${entry.filename}" under "${currentPath}"`
          )
        }
        const relPath = relBase ? `${relBase}/${entry.filename}` : entry.filename
        if (entry.isSymlink) {
          if (includeSymlinks) results.push({ relPath, isDir: false, isSymlink: true, size: 0 })
          continue
        }
        const childPath = `${currentPath.replace(/\/$/, '')}/${entry.filename}`
        if (entry.isDirectory) {
          results.push({ relPath, isDir: true, size: 0 })
          await walk(childPath, relPath)
        } else {
          results.push({ relPath, isDir: false, size: entry.size, mtimeMs: entry.mtimeMs })
        }
      }
    }

    await walk(remotePath, '')
    return results
  }

  /**
   * Recursively deletes a remote path (file or directory) via a single
   * `rm -rf` exec — one round-trip regardless of tree size, matching what a
   * user running `rm -rf` themselves over a plain SSH shell would see. Falls
   * back to {@link deleteRecursiveSftp}'s per-entry SFTP walk when exec is
   * unavailable or fails for another reason. Timeouts and cancellations are
   * propagated so a second delete path does not start after interruption.
   */
  async deleteRecursive(remotePath: string): Promise<void> {
    const trimmed = (remotePath ?? '').trim()
    if (!trimmed || trimmed === '/*') {
      throw new SshError(
        'INVALID_TARGET',
        `Refusing to delete remote root or empty path "${remotePath}"`
      )
    }
    const normalized = path.posix.normalize(trimmed)
    if (
      !normalized ||
      normalized === '/' ||
      normalized === '.' ||
      normalized === '..' ||
      normalized === '/*'
    ) {
      throw new SshError(
        'INVALID_TARGET',
        `Refusing to delete remote root or empty path "${remotePath}"`
      )
    }
    try {
      const result = await this.exec(`rm -rf -- ${shellEscape(normalized)}`, { timeoutMs: 5 * 60 * 1000 })
      if (result.code === 0) {
        return
      }
    } catch (e) {
      if (e instanceof SshError && (e.code === 'CANCELLED' || e.code === 'SSH_TIMEOUT')) {
        throw e
      }
      // Exec is unavailable or the shell command failed — use the SFTP-only fallback.
    }
    await this.deleteRecursiveSftp(normalized)
  }

  /**
   * Recursively deletes a remote path (file or directory) purely over SFTP,
   * one entry at a time. SFTP has no native recursive rm, so directories are
   * listed and their contents removed first. This is the fallback path for
   * servers with no shell/exec access — {@link deleteRecursive} is the one
   * normal callers should use.
   */
  private async deleteRecursiveSftp(remotePath: string, depth = 0): Promise<void> {
    if (depth > 100) {
      throw new SshError('SFTP', `Maximum directory depth exceeded while deleting "${remotePath}"`)
    }
    const stats = await this.lstat(remotePath)
    // Never follow symlinks during recursive delete — unlink the link itself.
    if (stats.isSymbolicLink() || !stats.isDirectory()) {
      await this.unlink(remotePath)
      return
    }
    const entries = await this.readdir(remotePath)
    for (const entry of entries) {
      if (entry.filename === '.' || entry.filename === '..') {
        continue
      }
      if (!entry.filename || entry.filename.includes('/') || entry.filename.includes('\\')) {
        throw new SshError(
          'SFTP',
          `Refusing to delete unsafe remote entry name "${entry.filename}" under "${remotePath}"`
        )
      }
      const childPath = `${remotePath.replace(/\/$/, '')}/${entry.filename}`
      await this.deleteRecursiveSftp(childPath, depth + 1)
    }
    await this.rmdir(remotePath)
  }
}
