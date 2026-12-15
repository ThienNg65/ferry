import { EventEmitter } from 'events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EVENT_CHANNELS } from '../../shared/contract'

import { testHost } from '../host/testHost.setup'
import { setHost } from '../host/host'

const sent: Array<{ channel: string; evt: unknown }> = []
setHost({
  ...testHost,
  broadcast: (channel, evt) => sent.push({ channel, evt })
})

/** Minimal stand-in for ssh2's ClientChannel — just the surface TerminalManager touches. */
class FakeStream extends EventEmitter {
  write = vi.fn()
  end = vi.fn()
  setWindow = vi.fn()
}

let openShellImpl: (opts: { cols: number; rows: number }) => Promise<FakeStream> = async () => new FakeStream()
let openShellAtImpl: (cwd: string, opts: { cols: number; rows: number }) => Promise<FakeStream> = async () => new FakeStream()
let cwdImpl: (sessionId: string) => string = () => '.'

vi.mock('../ssh/SessionManager', () => ({
  SessionManager: {
    getInstance: () => ({
      shell: (_sessionId: string) => ({
        openShell: (opts: { cols: number; rows: number }) => openShellImpl(opts),
        openShellAt: (cwd: string, opts: { cols: number; rows: number }) => openShellAtImpl(cwd, opts)
      }),
      cwd: (sessionId: string) => cwdImpl(sessionId)
    })
  }
}))

function dataEvents(): unknown[] {
  return sent.filter((s) => s.channel === EVENT_CHANNELS.terminalData).map((s) => s.evt)
}
function exitEvents(): unknown[] {
  return sent.filter((s) => s.channel === EVENT_CHANNELS.terminalExit).map((s) => s.evt)
}

describe('TerminalManager', () => {
  let TerminalManager: typeof import('./TerminalManager').TerminalManager

  beforeEach(async () => {
    vi.resetModules()
    sent.length = 0
    openShellImpl = async () => new FakeStream()
    openShellAtImpl = async () => new FakeStream()
    cwdImpl = () => '.'
    ;({ TerminalManager } = await import('./TerminalManager'))
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('opens the shell directly in the configured start path without writing a cd, and streams data', async () => {
    let stream: FakeStream | undefined
    let openedAt: string | undefined
    openShellAtImpl = async (cwd) => {
      openedAt = cwd
      stream = new FakeStream()
      return stream
    }
    cwdImpl = () => '/home/user/project'
    const manager = TerminalManager.getInstance()

    await manager.open('term-1', 'session-1', 80, 24)

    expect(openedAt).toBe('/home/user/project')
    expect(stream!.write).not.toHaveBeenCalled()

    stream!.emit('data', Buffer.from('hello'))
    await vi.waitFor(() =>
      expect(dataEvents()).toEqual([{ terminalId: 'term-1', data: 'hello' }])
    )
  })

  it('decodes multi-byte UTF-8 sequences split across chunks cleanly', async () => {
    let stream: FakeStream | undefined
    openShellImpl = async () => {
      stream = new FakeStream()
      return stream
    }
    const manager = TerminalManager.getInstance()
    await manager.open('term-utf8', 'session-1', 80, 24)

    const rocket = Buffer.from('🚀', 'utf8')
    stream!.emit('data', rocket.subarray(0, 2))
    stream!.emit('data', rocket.subarray(2))
    await vi.waitFor(() =>
      expect(dataEvents()).toEqual([{ terminalId: 'term-utf8', data: '🚀' }])
    )
  })

  it('falls back to a plain shell and a space-prefixed cd when the exec channel is refused', async () => {
    let stream: FakeStream | undefined
    openShellAtImpl = async () => {
      throw new Error('refused')
    }
    openShellImpl = async () => {
      stream = new FakeStream()
      return stream
    }
    cwdImpl = () => '/home/user/project'

    await TerminalManager.getInstance().open('term-1', 'session-1', 80, 24)

    expect(stream!.write).toHaveBeenCalledWith(" cd '/home/user/project'\n")
  })

  it('falls back to a plain shell when the exec shell closes straight away without output', async () => {
    const first = new FakeStream()
    const second = new FakeStream()
    openShellAtImpl = async () => first
    openShellImpl = async () => second
    cwdImpl = () => '/srv'

    await TerminalManager.getInstance().open('term-1', 'session-1', 80, 24)
    first.emit('close')

    await vi.waitFor(() => expect(second.write).toHaveBeenCalledWith(" cd '/srv'\n"))
    expect(exitEvents()).toEqual([])
  })

  it('skips the cd when cwd is "." (no configured start path)', async () => {
    let stream: FakeStream | undefined
    openShellImpl = async () => {
      stream = new FakeStream()
      return stream
    }
    cwdImpl = () => '.'
    const manager = TerminalManager.getInstance()

    await manager.open('term-1', 'session-1', 80, 24)

    expect(stream!.write).not.toHaveBeenCalled()
  })

  it('write() sends keystrokes to the shell stream', async () => {
    let stream: FakeStream | undefined
    openShellImpl = async () => {
      stream = new FakeStream()
      return stream
    }
    const manager = TerminalManager.getInstance()
    await manager.open('term-1', 'session-1', 80, 24)

    manager.write('term-1', 'ls -la\n')

    expect(stream!.write).toHaveBeenCalledWith('ls -la\n')
  })

  it('write()/resize() on an unknown terminalId are no-ops', () => {
    const manager = TerminalManager.getInstance()
    expect(() => manager.write('nope', 'x')).not.toThrow()
    expect(() => manager.resize('nope', 80, 24)).not.toThrow()
  })

  it('resize() forwards to setWindow as (rows, cols, 0, 0) per ssh2 convention', async () => {
    let stream: FakeStream | undefined
    openShellImpl = async () => {
      stream = new FakeStream()
      return stream
    }
    const manager = TerminalManager.getInstance()
    await manager.open('term-1', 'session-1', 80, 24)

    manager.resize('term-1', 100, 40)

    expect(stream!.setWindow).toHaveBeenCalledWith(40, 100, 0, 0)
  })

  it('close() ends the stream and removes the entry (subsequent write() is a no-op)', async () => {
    let stream: FakeStream | undefined
    openShellImpl = async () => {
      stream = new FakeStream()
      return stream
    }
    const manager = TerminalManager.getInstance()
    await manager.open('term-1', 'session-1', 80, 24)

    manager.close('term-1')

    expect(stream!.end).toHaveBeenCalledOnce()
    manager.write('term-1', 'x')
    expect(stream!.write).not.toHaveBeenCalled()
  })

  it('close() is safe to call on an already-closed or unknown terminal', async () => {
    const manager = TerminalManager.getInstance()
    expect(() => manager.close('never-opened')).not.toThrow()

    let stream: FakeStream | undefined
    openShellImpl = async () => {
      stream = new FakeStream()
      return stream
    }
    await manager.open('term-1', 'session-1', 80, 24)
    manager.close('term-1')
    expect(() => manager.close('term-1')).not.toThrow()
    expect(stream!.end).toHaveBeenCalledOnce() // not called again on the second close()
  })

  it('broadcasts terminal:exit with the exit code captured before the stream closed', async () => {
    let stream: FakeStream | undefined
    openShellImpl = async () => {
      stream = new FakeStream()
      return stream
    }
    const manager = TerminalManager.getInstance()
    await manager.open('term-1', 'session-1', 80, 24)

    stream!.emit('exit', 137)
    stream!.emit('close')

    expect(exitEvents()).toEqual([{ terminalId: 'term-1', exitCode: 137 }])
  })

  it('a stream closing on its own removes it from the manager (write() afterwards is a no-op)', async () => {
    let stream: FakeStream | undefined
    openShellImpl = async () => {
      stream = new FakeStream()
      return stream
    }
    const manager = TerminalManager.getInstance()
    await manager.open('term-1', 'session-1', 80, 24)

    stream!.emit('close')

    manager.write('term-1', 'x')
    expect(stream!.write).not.toHaveBeenCalled()
  })

  it('closeAllForSession closes every terminal bound to that session and leaves others open', async () => {
    const created: FakeStream[] = []
    openShellImpl = async () => {
      const s = new FakeStream()
      created.push(s)
      return s
    }
    const manager = TerminalManager.getInstance()

    await manager.open('term-a', 'session-1', 80, 24)
    await manager.open('term-b', 'session-1', 80, 24)
    await manager.open('term-c', 'session-2', 80, 24)

    manager.closeAllForSession('session-1')

    expect(created[0].end).toHaveBeenCalledOnce()
    expect(created[1].end).toHaveBeenCalledOnce()
    expect(created[2].end).not.toHaveBeenCalled()
  })

  // TailManager and MonitorManager both defensively tear down any prior entry
  // for a key before installing a new one (see MonitorManager.start(), which
  // calls stop() first). TerminalManager.open() currently does NOT do this —
  // it unconditionally `this.terminals.set(terminalId, entry)`s, so a
  // (normally unreachable, since every real open() call is given a
  // freshly-minted UUID by the caller) same-terminalId collision silently
  // supersedes the map entry without ending the superseded stream. This test
  it('open() called twice with the same terminalId closes the superseded stream and overwrites the entry', async () => {
    const created: FakeStream[] = []
    openShellImpl = async () => {
      const s = new FakeStream()
      created.push(s)
      return s
    }
    const manager = TerminalManager.getInstance()

    await manager.open('dup', 'session-1', 80, 24)
    await manager.open('dup', 'session-1', 80, 24)

    expect(created).toHaveLength(2)
    expect(created[0].end).toHaveBeenCalledOnce()

    manager.write('dup', 'x')
    expect(created[1].write).toHaveBeenCalledWith('x')
    expect(created[0].write).not.toHaveBeenCalledWith('x')
  })

  it('handles active and cancelled stream error events without throwing, closes errored stream, and broadcasts terminal:exit once (P1-5)', async () => {
    const activeStream = new FakeStream() as FakeStream & { destroy?: ReturnType<typeof vi.fn> }
    activeStream.destroy = vi.fn()
    openShellImpl = async () => activeStream
    const manager = TerminalManager.getInstance()
    await manager.open('term-err', 'session-1', 80, 24)

    expect(() => activeStream.emit('error', new Error('channel reset'))).not.toThrow()
    expect(activeStream.end).toHaveBeenCalledOnce()
    expect(activeStream.destroy).toHaveBeenCalledOnce()
    activeStream.emit('close')
    expect(exitEvents()).toEqual([{ terminalId: 'term-err', exitCode: null }])

    // Cancelled open: stream emits error after close() cancelled it
    let resolveSlow!: (s: FakeStream) => void
    openShellImpl = () =>
      new Promise<FakeStream>((resolve) => {
        resolveSlow = resolve
      })
    const cancelledStream = new FakeStream()
    const openPromise = manager.open('term-cancel-err', 'session-1', 80, 24)
    manager.close('term-cancel-err')
    resolveSlow(cancelledStream)
    await openPromise

    expect(cancelledStream.end).toHaveBeenCalledOnce()
    expect(() => cancelledStream.emit('error', new Error('late channel error'))).not.toThrow()

    // Rejected open after cancel cleans up cancelledOpens so reusing id later does not get aborted
    let rejectSlow!: (err: Error) => void
    openShellImpl = () =>
      new Promise<FakeStream>((_resolve, reject) => {
        rejectSlow = reject
      })
    const rejectedOpen = manager.open('term-cancel-reject', 'session-1', 80, 24)
    manager.close('term-cancel-reject')
    rejectSlow(new Error('connect failed'))
    await expect(rejectedOpen).rejects.toThrow('connect failed')

    const cleanStream = new FakeStream()
    openShellImpl = async () => cleanStream
    await manager.open('term-cancel-reject', 'session-1', 80, 24)
    expect(cleanStream.end).not.toHaveBeenCalled()
  })

  it('guards write(), resize(), and close() against destroyed/ended/throwing streams (P1-5)', async () => {
    const stream = new FakeStream() as FakeStream & {
      destroyed?: boolean
      writableEnded?: boolean
      destroy?: ReturnType<typeof vi.fn>
    }
    stream.destroy = vi.fn()
    openShellImpl = async () => stream
    const manager = TerminalManager.getInstance()
    await manager.open('term-guard', 'session-1', 80, 24)

    stream.destroyed = true
    manager.write('term-guard', 'ignored')
    manager.resize('term-guard', 100, 40)
    expect(stream.write).not.toHaveBeenCalled()
    expect(stream.setWindow).not.toHaveBeenCalled()
    expect(() => manager.close('term-guard')).not.toThrow()
    expect(stream.end).not.toHaveBeenCalled()

    const throwingStream = new FakeStream()
    throwingStream.write.mockImplementation(() => {
      throw new Error('stream destroyed')
    })
    throwingStream.setWindow.mockImplementation(() => {
      throw new Error('stream destroyed')
    })
    throwingStream.end.mockImplementation(() => {
      throw new Error('stream destroyed')
    })
    openShellImpl = async () => throwingStream
    await manager.open('term-throw', 'session-1', 80, 24)
    expect(() => manager.write('term-throw', 'abc')).not.toThrow()
    expect(() => manager.resize('term-throw', 80, 24)).not.toThrow()
    expect(() => manager.close('term-throw')).not.toThrow()
  })

  it('closeAllForSession cancels in-flight opens and open() closes prior stream on terminalId reuse (P3-5)', async () => {
    let resolveOpen!: (s: FakeStream) => void
    const stream1 = new FakeStream()
    const stream2 = new FakeStream()
    let call = 0
    openShellImpl = () => {
      call += 1
      if (call === 1) {
        return new Promise<FakeStream>((r) => { resolveOpen = r })
      }
      return Promise.resolve(stream2)
    }

    const manager = TerminalManager.getInstance()
    const pending = manager.open('term-inflight', 'session-cancel', 80, 24)
    manager.closeAllForSession('session-cancel')
    resolveOpen(stream1)
    await pending

    expect(stream1.end).toHaveBeenCalledOnce()

    // Reusing an active terminalId closes the prior stream
    openShellImpl = async () => stream2
    await manager.open('term-reuse', 'session-1', 80, 24)
    const stream3 = new FakeStream()
    openShellImpl = async () => stream3
    await manager.open('term-reuse', 'session-1', 80, 24)
    expect(stream2.end).toHaveBeenCalledOnce()
  })

  it('prefers explicit cwd when provided and surfaces actionable MaxSessions error on channel limit', async () => {
    const stream = new FakeStream()
    let seenCwd: string | undefined
    openShellAtImpl = async (cwd) => {
      seenCwd = cwd
      return stream
    }
    const manager = TerminalManager.getInstance()
    await manager.open('term-cwd', 'session-1', 80, 24, '/srv/app')
    expect(seenCwd).toBe('/srv/app')

    openShellAtImpl = async () => {
      throw Object.assign(new Error('(SSH) Channel open failure: open failed'), { reason: 2 })
    }
    await expect(manager.open('term-limit', 'session-1', 80, 24, '/srv/app')).rejects.toThrow(/MaxSessions/)
  })
})
