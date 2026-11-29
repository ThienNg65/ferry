import { EventEmitter } from 'node:events'
import { PassThrough, Writable } from 'node:stream'
import type { Client, ClientChannel } from 'ssh2'
import { describe, expect, it, vi } from 'vitest'
import { MAX_BUFFERED_LINE_BYTES, TRUNCATED_LINE_SUFFIX } from './BoundedLineBuffer'
import { SshError } from './errors'
import { RemoteShell } from './RemoteShell'

class MockChannel extends EventEmitter {
  readonly stderr = new EventEmitter()

  end(_input?: Buffer): void {
    this.emit('finish')
  }

  destroy(): void {
    this.emit('close')
  }
}

function createHarness(): { shell: RemoteShell; channel: MockChannel } {
  const channel = new MockChannel()
  const client = {
    exec: (_command: string, callback: (error: Error | undefined, stream: ClientChannel) => void): void => {
      callback(undefined, channel as unknown as ClientChannel)
    }
  } as unknown as Client

  return { shell: new RemoteShell(client), channel }
}

function splitBuffer(value: string, split: number): [Buffer, Buffer] {
  const bytes = Buffer.from(value)
  return [bytes.subarray(0, split), bytes.subarray(split)]
}

const utf8Cases = ['é', '€', '😀'].flatMap((value) => {
  const byteLength = Buffer.byteLength(value)
  return Array.from({ length: byteLength - 1 }, (_, index) => ({
    value,
    split: index + 1
  }))
})

describe('RemoteShell UTF-8 output', () => {
  it.each(utf8Cases)('exec preserves split UTF-8 for $value at byte $split', async ({ value, split }) => {
    const { shell, channel } = createHarness()
    const execution = shell.exec('printf output')
    const [first, second] = splitBuffer(value, split)

    channel.emit('data', first)
    channel.emit('data', second)
    channel.stderr.emit('data', first)
    channel.stderr.emit('data', second)
    channel.emit('close', 0)

    await expect(execution).resolves.toEqual({ stdout: value, stderr: value, code: 0 })
  })

  it.each(utf8Cases)('execWithStdin preserves split UTF-8 for $value at byte $split', async ({ value, split }) => {
    const { shell, channel } = createHarness()
    const execution = shell.execWithStdin('cat', Buffer.from('input'))
    const [first, second] = splitBuffer(value, split)

    channel.stderr.emit('data', first)
    channel.stderr.emit('data', second)
    channel.emit('close', 0)

    await expect(execution).resolves.toEqual({
      stdout: Buffer.alloc(0),
      stderr: value,
      code: 0
    })
  })

  it.each(utf8Cases)('execLines preserves split UTF-8 for $value at byte $split', async ({ value, split }) => {
    const { shell, channel } = createHarness()
    const lines: string[] = []
    const stderr: string[] = []
    const stdoutText = 'before' + value + 'after\n'
    const stderrText = 'error' + value + 'end'
    const [stdoutFirst, stdoutSecond] = splitBuffer(stdoutText, Buffer.byteLength('before') + split)
    const [stderrFirst, stderrSecond] = splitBuffer(stderrText, Buffer.byteLength('error') + split)
    const execution = shell.execLines('tail -f output', {
      timeoutMs: null,
      onLine: (line) => lines.push(line),
      onStderr: (chunk) => stderr.push(chunk)
    })

    channel.emit('data', stdoutFirst)
    channel.emit('data', stdoutSecond)
    channel.stderr.emit('data', stderrFirst)
    channel.stderr.emit('data', stderrSecond)
    channel.emit('close', 0)

    await expect(execution).resolves.toBe(0)
    expect(lines).toEqual(['before' + value + 'after'])
    expect(stderr.join('')).toBe(stderrText)
  })

  it('bounds chunked unterminated stdout lines and resumes after the next newline', async () => {
    const { shell, channel } = createHarness()
    const lines: string[] = []
    const execution = shell.execLines('tail -f output', {
      timeoutMs: null,
      onLine: (line) => lines.push(line)
    })
    const chunk = 'x'.repeat(16 * 1024)

    for (let index = 0; index < 5; index++) {
      channel.emit('data', Buffer.from(chunk))
    }
    expect(lines).toEqual([])

    channel.emit('data', Buffer.from('\nnext line\n'))
    channel.emit('close', 0)

    await expect(execution).resolves.toBe(0)
    expect(lines).toEqual([
      'x'.repeat(MAX_BUFFERED_LINE_BYTES) + TRUNCATED_LINE_SUFFIX,
      'next line'
    ])
  })

  it('cancels cleanly when aborted mid-way through an oversized unterminated line', async () => {
    const { shell, channel } = createHarness()
    const controller = new AbortController()
    const lines: string[] = []
    const execution = shell.execLines('tail -f output', {
      timeoutMs: null,
      signal: controller.signal,
      onLine: (line) => lines.push(line)
    })

    const chunk = Buffer.from('x'.repeat(32 * 1024))
    channel.emit('data', chunk)
    channel.emit('data', chunk)
    channel.emit('data', chunk)
    controller.abort()

    await expect(execution).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(lines).toEqual([])
  })

  it('flushes incomplete UTF-8 sequences consistently when each command closes', async () => {
    const incomplete = Buffer.from([0xe2])

    const buffered = createHarness()
    const bufferedExecution = buffered.shell.exec('printf output')
    buffered.channel.emit('data', incomplete)
    buffered.channel.stderr.emit('data', incomplete)
    buffered.channel.emit('close', 0)
    await expect(bufferedExecution).resolves.toEqual({ stdout: '�', stderr: '�', code: 0 })

    const withStdin = createHarness()
    const stdinExecution = withStdin.shell.execWithStdin('cat', Buffer.from('input'))
    withStdin.channel.stderr.emit('data', incomplete)
    withStdin.channel.emit('close', 0)
    await expect(stdinExecution).resolves.toEqual({
      stdout: Buffer.alloc(0),
      stderr: '�',
      code: 0
    })

    const streamed = createHarness()
    const lines: string[] = []
    const stderr: string[] = []
    const streamExecution = streamed.shell.execLines('tail -f output', {
      timeoutMs: null,
      onLine: (line) => lines.push(line),
      onStderr: (chunk) => stderr.push(chunk)
    })
    streamed.channel.emit('data', incomplete)
    streamed.channel.stderr.emit('data', incomplete)
    streamed.channel.emit('close', 0)
    await expect(streamExecution).resolves.toBe(0)
    expect(lines).toEqual(['�'])
    expect(stderr.join('')).toBe('�')
  })
})

describe('RemoteShell recursive delete', () => {
  it('rejects a root target with INVALID_TARGET', async () => {
    const { shell } = createHarness()
    await expect(shell.deleteRecursive('/')).rejects.toMatchObject({ code: 'INVALID_TARGET' })
  })

  it.each(['SSH_TIMEOUT', 'CANCELLED'] as const)(
    'rethrows %s without starting the SFTP fallback',
    async (code) => {
      const { shell } = createHarness()
      vi.spyOn(shell, 'exec').mockRejectedValue(new SshError(code, 'Command interrupted'))
      const fallback = vi.spyOn(
        shell as unknown as { deleteRecursiveSftp: (remotePath: string) => Promise<void> },
        'deleteRecursiveSftp'
      ).mockResolvedValue(undefined)

      await expect(shell.deleteRecursive('/tmp/target')).rejects.toMatchObject({ code })
      expect(fallback).not.toHaveBeenCalled()
    }
  )

  it('falls back to SFTP when exec is unavailable', async () => {
    const { shell } = createHarness()
    vi.spyOn(shell, 'exec').mockRejectedValue(new SshError('SSH_EXEC', 'Exec disabled'))
    const fallback = vi.spyOn(
      shell as unknown as { deleteRecursiveSftp: (remotePath: string) => Promise<void> },
      'deleteRecursiveSftp'
    ).mockResolvedValue(undefined)

    await expect(shell.deleteRecursive('/tmp/target')).resolves.toBeUndefined()
    expect(fallback).toHaveBeenCalledWith('/tmp/target')
  })
})

describe('RemoteShell.execStream', () => {
  it('destroys stdinStream when remote command exits early', async () => {
    const channel = new PassThrough() as PassThrough & { stderr: EventEmitter }
    channel.stderr = new EventEmitter()
    const client = {
      exec: (_command: string, callback: (error: Error | undefined, stream: ClientChannel) => void): void => {
        callback(undefined, channel as unknown as ClientChannel)
      }
    } as unknown as Client
    const shell = new RemoteShell(client)

    const stdinStream = new PassThrough()
    const destroySpy = vi.spyOn(stdinStream, 'destroy')
    const execution = shell.execStream('sudo -n sh -c ...', { stdinStream })

    channel.stderr.emit('data', Buffer.from('Operation not permitted'))
    channel.emit('close', 1)

    await expect(execution).resolves.toEqual({ code: 1, stderr: 'Operation not permitted' })
    expect(destroySpy).toHaveBeenCalledTimes(1)
  })

  it('ends stdoutStream and resolves cleanly on abrupt channel close without end', async () => {
    let pipedTarget: NodeJS.WritableStream | null = null
    const channel = Object.assign(new EventEmitter(), {
      stderr: new EventEmitter(),
      pipe: (dest: NodeJS.WritableStream): NodeJS.WritableStream => {
        pipedTarget = dest
        return dest
      },
      resume: (): void => undefined,
      end: (): void => undefined
    })

    const client = {
      exec: (_command: string, callback: (error: Error | undefined, stream: ClientChannel) => void): void => {
        callback(undefined, channel as unknown as ClientChannel)
      }
    } as unknown as Client
    const shell = new RemoteShell(client)

    const chunks: Buffer[] = []
    const stdoutStream = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(Buffer.from(chunk))
        cb()
      }
    })
    const execution = shell.execStream('sudo -n cat -- /etc/secret', { stdoutStream, timeoutMs: 5_000 })
    ;(pipedTarget as NodeJS.WritableStream | null)?.write(Buffer.from('secret-bytes'))
    channel.emit('close', 0)

    await expect(execution).resolves.toEqual({ code: 0, stderr: '' })
    expect(Buffer.concat(chunks).toString('utf8')).toBe('secret-bytes')
  })
})

describe('RemoteShell P3-2/P3-3 hardening', () => {
  it('sends TERM signal on execLines abort and exposes onStream pause/resume', async () => {
    const { shell, channel } = createHarness()
    const signalSpy = vi.fn()
    const pauseSpy = vi.fn()
    const resumeSpy = vi.fn()
    Object.assign(channel, { signal: signalSpy, close: vi.fn(), pause: pauseSpy, resume: resumeSpy })

    let controls: { pause: () => void; resume: () => void } | undefined
    const controller = new AbortController()
    const execution = shell.execLines('tail -F /var/log/app.log', {
      timeoutMs: null,
      signal: controller.signal,
      onLine: () => undefined,
      onStream: (c) => { controls = c }
    })
    controls?.pause()
    controls?.resume()
    expect(pauseSpy).toHaveBeenCalledOnce()
    expect(resumeSpy).toHaveBeenCalledOnce()

    controller.abort()
    await expect(execution).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(signalSpy).toHaveBeenCalledWith('TERM')
  })

  it('aborts execOnce and execWithStdin when maxOutputBytes is exceeded', async () => {
    const { shell, channel } = createHarness()
    const execPromise = shell.exec('yes', { maxOutputBytes: 10 })
    channel.emit('data', Buffer.from('12345678901'))
    await expect(execPromise).rejects.toMatchObject({ code: 'SSH_EXEC', message: /exceeded 10 bytes/ })

    const h2 = createHarness()
    const stdinPromise = h2.shell.execWithStdin('cat', Buffer.from('x'), { maxOutputBytes: 5 })
    h2.channel.emit('data', Buffer.from('123456'))
    await expect(stdinPromise).rejects.toMatchObject({ code: 'SSH_EXEC', message: /exceeded 5 bytes/ })
  })

  it('rejects negative maxBytes and premature close in readFileBuffer', async () => {
    const { shell } = createHarness()
    await expect(shell.readFileBuffer('/a', -1)).rejects.toMatchObject({ code: 'VALIDATION' })

    const readStream = new EventEmitter() as EventEmitter & { destroy: () => void }
    readStream.destroy = vi.fn()
    vi.spyOn(shell, 'sftp').mockResolvedValue({
      createReadStream: () => readStream
    } as never)

    const p = shell.readFileBuffer('/a', 100, { size: 50 } as never)
    await Promise.resolve()
    readStream.emit('data', Buffer.from('partial'))
    readStream.emit('close')
    await expect(p).rejects.toMatchObject({ code: 'SFTP', message: /closed prematurely/ })
  })

  it.each(['//', '/..', '/tmp/..', '.', '..'])('deleteRecursive rejects normalized root/dot path "%s"', async (badPath) => {
    const { shell } = createHarness()
    await expect(shell.deleteRecursive(badPath)).rejects.toMatchObject({ code: 'INVALID_TARGET' })
  })
})
