import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EVENT_CHANNELS } from '../../shared/contract'

import { testHost } from '../host/testHost.setup'
import { setHost } from '../host/host'

const sent: Array<{ channel: string; evt: unknown }> = []
setHost({
  ...testHost,
  broadcast: (channel, evt) => sent.push({ channel, evt })
})

interface FakeExecResult {
  stdout: string
  stderr: string
  code: number
}
type ExecImpl = (command: string, opts: { timeoutMs?: number; maxOutputBytes?: number }) => Promise<FakeExecResult>
type ShellFactory = (sessionId: string) => { exec: ExecImpl }

let execImpl: ExecImpl = async () => ({ stdout: validTickOutput(), stderr: '', code: 0 })
let shellFactory: ShellFactory = (_sessionId: string) => ({ exec: (command, opts) => execImpl(command, opts) })
const execCommands: string[] = []
const execOpts: Array<{ timeoutMs?: number; maxOutputBytes?: number }> = []

vi.mock('../ssh/SessionManager', () => ({
  SessionManager: {
    getInstance: () => ({
      shell: (sessionId: string) => {
        const { exec } = shellFactory(sessionId)
        return {
          exec: (command: string, opts: { timeoutMs?: number; maxOutputBytes?: number }) => {
            execCommands.push(command)
            execOpts.push(opts)
            return exec(command, opts)
          }
        }
      }
    })
  }
}))

/** Minimal valid tick output: one CPU row, parseable meminfo/loadavg/uptime/disk, no processes. */
function validTickOutput(): string {
  const stat = 'cpu  100 0 100 700 100 0 0 0 0 0'
  const mem = [
    'MemTotal:        8000000 kB',
    'MemFree:         2000000 kB',
    'MemAvailable:    5000000 kB',
    'Buffers:          300000 kB',
    'Cached:          2500000 kB',
    'SwapTotal:       1000000 kB',
    'SwapFree:         750000 kB'
  ].join('\n')
  const load = '0.10 0.20 0.30 1/200 1234'
  const uptime = '12345.67 6789.01'
  const disk = ['Filesystem     1024-blocks   Used  Available Capacity Mounted on', '/dev/sda1        100000000 50000000 45000000  53% /'].join(
    '\n'
  )
  const proc = ''
  return [stat, mem, load, uptime, disk, proc].join('\n@@@\n')
}

/** A tick output whose /proc/stat section is empty — the "not Linux/no procfs" signal. */
function unsupportedTickOutput(): string {
  return ['', 'MemTotal: 100 kB', '0.1 0.1 0.1', '10', '', ''].join('\n@@@\n')
}

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void } {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function sampleEvents(): unknown[] {
  return sent.filter((s) => s.channel === EVENT_CHANNELS.monitorSample).map((s) => s.evt)
}
function statusEvents(): unknown[] {
  return sent.filter((s) => s.channel === EVENT_CHANNELS.monitorStatus).map((s) => s.evt)
}

describe('MonitorManager', () => {
  let MonitorManager: typeof import('./MonitorManager').MonitorManager

  beforeEach(async () => {
    vi.useFakeTimers()
    vi.resetModules()
    sent.length = 0
    execCommands.length = 0
    execOpts.length = 0
    execImpl = async () => ({ stdout: validTickOutput(), stderr: '', code: 0 })
    shellFactory = (_sessionId: string) => ({ exec: (command, opts) => execImpl(command, opts) })
    ;({ MonitorManager } = await import('./MonitorManager'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('start() broadcasts "started" and the first tick broadcasts a sample once exec resolves', async () => {
    const manager = MonitorManager.getInstance()

    manager.start('session-1')
    expect(statusEvents()).toEqual([{ sessionId: 'session-1', state: 'started', message: undefined }])

    await vi.advanceTimersByTimeAsync(0)

    expect(execCommands).toHaveLength(1)
    const samples = sampleEvents() as Array<{ sessionId: string; cpu: unknown }>
    expect(samples).toHaveLength(1)
    expect(samples[0].sessionId).toBe('session-1')
    expect(samples[0].cpu).toBeNull() // no prior reading yet on the first tick
  })

  it('reschedules and broadcasts another sample once the configured interval elapses', async () => {
    const manager = MonitorManager.getInstance()

    manager.start('session-1', 5000)
    await vi.advanceTimersByTimeAsync(0)
    expect(execCommands).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(4999)
    expect(execCommands).toHaveLength(1) // not yet

    await vi.advanceTimersByTimeAsync(1)
    expect(execCommands).toHaveLength(2)
    expect(sampleEvents()).toHaveLength(2)
  })

  it('stop() halts future ticks', async () => {
    const manager = MonitorManager.getInstance()

    manager.start('session-1', 1000)
    await vi.advanceTimersByTimeAsync(0)
    expect(execCommands).toHaveLength(1)

    manager.stop('session-1')
    await vi.advanceTimersByTimeAsync(60_000)

    expect(execCommands).toHaveLength(1) // no further ticks after stop()
  })

  it('stop() on a session with no active monitor is a no-op (no status broadcast)', () => {
    const manager = MonitorManager.getInstance()
    manager.stop('never-started')
    expect(statusEvents()).toEqual([])
  })

  it('stopAllForSession is an alias of stop()', async () => {
    const manager = MonitorManager.getInstance()

    manager.start('session-1', 1000)
    await vi.advanceTimersByTimeAsync(0)
    expect(execCommands).toHaveLength(1)

    manager.stopAllForSession('session-1')
    await vi.advanceTimersByTimeAsync(60_000)

    expect(execCommands).toHaveLength(1)
    expect(statusEvents().at(-1)).toEqual({ sessionId: 'session-1', state: 'stopped', message: undefined })
  })

  it('a second start() for the same session restarts cleanly (stops the prior monitor first)', async () => {
    const manager = MonitorManager.getInstance()

    manager.start('session-1', 1000)
    await vi.advanceTimersByTimeAsync(0)
    manager.start('session-1', 1000) // restart — must not leave two competing timer chains
    await vi.advanceTimersByTimeAsync(0)

    execCommands.length = 0
    await vi.advanceTimersByTimeAsync(1000)
    expect(execCommands).toHaveLength(1) // exactly one tick per interval, not two
  })

  it(
    'a stop() that fires while a tick is awaiting exec() suppresses that tick\'s sample/status and does not ' +
      'schedule another timer once the stale exec resolves',
    async () => {
      const inFlight = deferred<FakeExecResult>()
      execImpl = async () => inFlight.promise
      const manager = MonitorManager.getInstance()

      manager.start('session-1', 1000)
      await vi.advanceTimersByTimeAsync(0) // tick starts, is now awaiting exec()
      expect(execCommands).toHaveLength(1)

      manager.stop('session-1')
      sent.length = 0 // clear the 'started'/'stopped' broadcasts already fired synchronously

      inFlight.resolve({ stdout: validTickOutput(), stderr: '', code: 0 })
      await vi.advanceTimersByTimeAsync(0)

      expect(sampleEvents()).toEqual([]) // stale tick must not broadcast
      expect(statusEvents()).toEqual([]) // and must not broadcast any further status either

      // The stale tick also must not have scheduled a follow-up timer.
      await vi.advanceTimersByTimeAsync(60_000)
      expect(execCommands).toHaveLength(1)
    }
  )

  it('reports "unsupported" and stops when /proc/stat is empty (non-Linux remote)', async () => {
    execImpl = async () => ({ stdout: unsupportedTickOutput(), stderr: '', code: 0 })
    const manager = MonitorManager.getInstance()

    manager.start('session-1')
    await vi.advanceTimersByTimeAsync(0)

    expect(statusEvents()).toEqual([
      { sessionId: 'session-1', state: 'started', message: undefined },
      { sessionId: 'session-1', state: 'unsupported', message: 'Resource monitoring requires a Linux /proc filesystem' },
      { sessionId: 'session-1', state: 'stopped', message: undefined } // 'unsupported' internally calls stop()
    ])

    await vi.advanceTimersByTimeAsync(60_000)
    expect(execCommands).toHaveLength(1) // no retry after "unsupported"
  })

  it('gives up and reports "error" after MAX_CONSECUTIVE_FAILURES exec failures in a row', async () => {
    execImpl = async () => {
      throw new Error('ECONNRESET')
    }
    const manager = MonitorManager.getInstance()

    manager.start('session-1', 1000)
    await vi.advanceTimersByTimeAsync(0) // failure 1
    await vi.advanceTimersByTimeAsync(1000) // failure 2
    await vi.advanceTimersByTimeAsync(1000) // failure 3 -> gives up

    expect(execCommands).toHaveLength(3)
    // 'error' internally calls stop(), which broadcasts its own 'stopped' status right after —
    // so 'error' is the second-to-last event, not the last.
    expect(statusEvents().at(-2)).toEqual({ sessionId: 'session-1', state: 'error', message: 'ECONNRESET' })
    expect(statusEvents().at(-1)).toEqual({ sessionId: 'session-1', state: 'stopped', message: undefined })

    await vi.advanceTimersByTimeAsync(60_000)
    expect(execCommands).toHaveLength(3) // no further attempts
  })

  it('recovers after a transient failure without giving up, once a later tick succeeds', async () => {
    let call = 0
    execImpl = async () => {
      call += 1
      if (call === 1) {
        throw new Error('transient')
      }
      return { stdout: validTickOutput(), stderr: '', code: 0 }
    }
    const manager = MonitorManager.getInstance()

    manager.start('session-1', 1000)
    await vi.advanceTimersByTimeAsync(0) // failure 1 (below MAX_CONSECUTIVE_FAILURES)
    await vi.advanceTimersByTimeAsync(1000) // success — resets the failure counter

    expect(execCommands).toHaveLength(2)
    expect(sampleEvents()).toHaveLength(1)
    expect(statusEvents().some((e) => (e as { state: string }).state === 'error')).toBe(false)
  })

  it('stops quietly with no error broadcast when the underlying session is already gone', async () => {
    shellFactory = () => {
      throw new Error('Session session-1 is not connected')
    }
    const manager = MonitorManager.getInstance()

    manager.start('session-1')
    await vi.advanceTimersByTimeAsync(0)

    expect(execCommands).toHaveLength(0)
    expect(statusEvents()).toEqual([
      { sessionId: 'session-1', state: 'started', message: undefined },
      { sessionId: 'session-1', state: 'stopped', message: undefined }
    ])
  })

  it('omits process enumeration and returns empty processes when includeProcesses is false (Free summary mode)', async () => {
    const manager = MonitorManager.getInstance()
    manager.start('session-1', 30_000, { includeProcesses: false })
    await vi.advanceTimersByTimeAsync(0)

    expect(execCommands).toHaveLength(1)
    expect(execCommands[0]).not.toContain('/proc/[0-9]*')
    const [sample] = sampleEvents() as Array<{ processes: unknown[]; processTotalCount: number; memory: { totalBytes: number } }>
    expect(sample.memory.totalBytes).toBeGreaterThan(0)
    expect(sample.processes).toEqual([])
    expect(sample.processTotalCount).toBe(0)
  })

  it('parses GNU ps output and caps to maxProcesses, including after downgradeAll', async () => {
    const psOut = [
      'PID USER %CPU %MEM RSS COMMAND',
      '101 app 30.0 2.0 20480 node server.js',
      '102 app 25.0 2.0 20480 nginx: worker',
      '103 app 20.0 2.0 20480 postgres',
      '104 app 15.0 2.0 20480 redis-server',
      '105 app 10.0 2.0 20480 cron',
      '106 app 5.0 1.0 10240 bash'
    ].join('\n')
    const base = validTickOutput().split('\n@@@\n')
    base.push(psOut)
    execImpl = async () => ({ stdout: base.join('\n@@@\n'), stderr: '', code: 0 })

    const manager = MonitorManager.getInstance()
    manager.start('session-ps', 2000, { includeProcesses: true, maxProcesses: 5 })
    await vi.advanceTimersByTimeAsync(0)

    const samples = sampleEvents() as Array<{ processes: Array<{ pid: number; user?: string; memPct?: number | null }>; processTotalCount: number }>
    expect(samples).toHaveLength(1)
    expect(samples[0].processTotalCount).toBe(6)
    expect(samples[0].processes).toHaveLength(5)
    expect(samples[0].processes[0]).toMatchObject({ pid: 101, user: 'app', memPct: 2 })

    sent.length = 0
    manager.start('session-ps', 2000, { includeProcesses: true, maxProcesses: 200 })
    await vi.advanceTimersByTimeAsync(0)
    expect((sampleEvents()[0] as { processes: unknown[] }).processes).toHaveLength(6)

    sent.length = 0
    manager.downgradeAll(30_000, 5)
    await vi.advanceTimersByTimeAsync(2000)
    expect((sampleEvents()[0] as { processes: unknown[] }).processes).toHaveLength(5)
  })

  it('falls back to ps-only mode with hostMetricsUnavailable on non-Linux hosts', async () => {
    const psOut = ['PID USER %CPU %MEM RSS COMMAND', '501 dev 8.5 3.2 32768 /usr/bin/node app.js'].join('\n')
    const disk = ['Filesystem 1024-blocks Used Available Capacity Mounted on', '/dev/disk1 1000 500 500 50% /'].join('\n')
    execImpl = async () => ({ stdout: ['', '', '', '', disk, '', psOut].join('\n@@@\n'), stderr: '', code: 0 })

    const manager = MonitorManager.getInstance()
    manager.start('session-mac', 2000, { includeProcesses: true })
    await vi.advanceTimersByTimeAsync(0)

    const [sample] = sampleEvents() as Array<{
      hostMetricsUnavailable?: boolean
      cpu: unknown
      processes: Array<{ pid: number; name: string }>
      disk: { mountPoint?: string } | null
    }>
    expect(sample.hostMetricsUnavailable).toBe(true)
    expect(sample.cpu).toBeNull()
    expect(sample.disk?.mountPoint).toBe('/')
    expect(sample.processes).toEqual([
      expect.objectContaining({ pid: 501, name: 'node' })
    ])
  })

  it('killProcess validates pid/signal, executes kill, refreshes immediately, and maps stderr errors', async () => {
    const manager = MonitorManager.getInstance()
    manager.start('session-k', 30_000)
    await vi.advanceTimersByTimeAsync(0)
    execCommands.length = 0

    await expect(manager.killProcess('session-k', 0, 'TERM')).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(manager.killProcess('session-k', -3, 'KILL')).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(manager.killProcess('session-k', 1.5, 'TERM')).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(manager.killProcess('session-k', 99999999, 'TERM')).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(manager.killProcess('session-k', 123, 'HUP' as 'TERM')).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(execCommands).toHaveLength(0)

    await manager.killProcess('session-k', 1234, 'TERM')
    await vi.advanceTimersByTimeAsync(0)
    expect(execCommands[0]).toContain("kill -TERM 1234")
    expect(execCommands.length).toBeGreaterThanOrEqual(2)

    execImpl = async () => ({ stdout: '', stderr: 'kill: (1): Operation not permitted', code: 1 })
    await expect(manager.killProcess('session-k', 1, 'KILL')).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
      message: expect.stringContaining('sudo kill -KILL 1')
    })

    execImpl = async () => ({ stdout: '', stderr: 'kill: (999): No such process', code: 1 })
    await expect(manager.killProcess('session-k', 999, 'TERM')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('overlays live /proc delta CPU% onto ps rows on tick 2+ and caps stdout with maxOutputBytes', async () => {
    const psOut = ['PID USER %CPU %MEM RSS COMMAND', '101 app 0.5 2.0 20480 /usr/bin/node server.js'].join('\n')
    const makeTick = (aggTotal: number, utime: number) => {
      const base = validTickOutput().split('\n@@@\n')
      base[0] = `cpu 100 0 100 ${aggTotal - 200} 0 0 0 0 0 0`
      base.push(psOut)
      base.push(`@P@101\n101 (node) S 1 1 1 0 -1 0 0 0 0 0 ${utime} 0 0 0 20 0 1 0 0 0 5000`)
      return base.join('\n@@@\n')
    }
    let call = 0
    execImpl = async () => {
      call += 1
      return { stdout: call === 1 ? makeTick(1000, 10) : makeTick(1100, 60), stderr: '', code: 0 }
    }

    const manager = MonitorManager.getInstance()
    manager.start('session-delta', 2000, { includeProcesses: true, maxProcesses: 50 })
    await vi.advanceTimersByTimeAsync(0)
    expect(execOpts[0]?.maxOutputBytes).toBe(2 * 1024 * 1024)
    expect((sampleEvents()[0] as { processes: Array<{ cpuPct: number | null }> }).processes[0].cpuPct).toBe(0.5)

    await vi.advanceTimersByTimeAsync(2000)
    expect((sampleEvents()[1] as { processes: Array<{ cpuPct: number | null; user?: string }> }).processes[0]).toMatchObject({
      user: 'app',
      cpuPct: 50
    })
  })

  it('refreshOnce and killProcess refresh even when paused, and TERM schedules a 450ms follow-up refresh', async () => {
    const manager = MonitorManager.getInstance()
    await manager.refreshOnce('session-paused', { maxProcesses: 5 })
    expect(execCommands).toHaveLength(1)
    expect(sampleEvents()).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(60_000)
    expect(execCommands).toHaveLength(1)

    execCommands.length = 0
    await manager.killProcess('session-paused', 1234, 'TERM')
    await vi.advanceTimersByTimeAsync(0)
    expect(execCommands).toHaveLength(2)
    expect(execCommands[0]).toContain('kill -TERM 1234')

    await vi.advanceTimersByTimeAsync(450)
    expect(execCommands).toHaveLength(3)
  })

  it('catches post-kill refreshOnce rejection on success path when paused without emitting unhandledRejection', async () => {
    let call = 0
    execImpl = async () => {
      call += 1
      if (call === 1) {
        return { stdout: '', stderr: '', code: 0 }
      }
      throw new Error('post-kill refresh failed')
    }
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason)
    }
    process.on('unhandledRejection', onUnhandled)
    try {
      const manager = MonitorManager.getInstance()
      await expect(manager.killProcess('session-paused', 1234, 'KILL')).resolves.toBeUndefined()
      await vi.advanceTimersByTimeAsync(0)
      vi.useRealTimers()
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(execCommands).toHaveLength(2)
      expect(execCommands[0]).toContain('kill -KILL 1234')
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  it('catches post-kill refreshOnce rejection on ESRCH path when paused and still throws NOT_FOUND', async () => {
    let call = 0
    execImpl = async () => {
      call += 1
      if (call === 1) {
        return { stdout: '', stderr: 'kill: (999): No such process', code: 1 }
      }
      throw new Error('post-kill refresh failed')
    }
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason)
    }
    process.on('unhandledRejection', onUnhandled)
    try {
      const manager = MonitorManager.getInstance()
      await expect(manager.killProcess('session-paused', 999, 'TERM')).rejects.toMatchObject({
        name: 'SshError',
        code: 'NOT_FOUND',
        message: 'Process 999 no longer exists.'
      })
      await vi.advanceTimersByTimeAsync(0)
      vi.useRealTimers()
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(execCommands).toHaveLength(2)
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  it('cancels pending paused TERM follow-up timer on stopAllForSession without broadcasting stopped', async () => {
    const manager = MonitorManager.getInstance()
    await manager.killProcess('session-paused', 1234, 'TERM')
    await vi.advanceTimersByTimeAsync(0)
    expect(execCommands).toHaveLength(2)

    await vi.advanceTimersByTimeAsync(200)
    manager.stopAllForSession('session-paused')
    expect(statusEvents()).toEqual([])

    await vi.advanceTimersByTimeAsync(10_000)
    expect(execCommands).toHaveLength(2)
  })

  it('cancels back-to-back paused TERM follow-up timers and isolates cancellation per session', async () => {
    const sessionCalls: string[] = []
    shellFactory = (sessionId: string) => ({
      exec: (command, opts) => {
        sessionCalls.push(sessionId)
        return execImpl(command, opts)
      }
    })
    const manager = MonitorManager.getInstance()

    await manager.killProcess('session-a', 1001, 'TERM')
    await vi.advanceTimersByTimeAsync(200)
    await manager.killProcess('session-a', 1002, 'TERM')
    await manager.killProcess('session-b', 2002, 'TERM')
    await vi.advanceTimersByTimeAsync(0)
    expect(execCommands).toHaveLength(6)

    await vi.advanceTimersByTimeAsync(200)
    manager.stopAllForSession('session-a')
    expect(statusEvents()).toEqual([])

    await vi.advanceTimersByTimeAsync(250)
    expect(execCommands).toHaveLength(7)
    expect(sessionCalls.at(-1)).toBe('session-b')

    await vi.advanceTimersByTimeAsync(10_000)
    expect(execCommands).toHaveLength(7)
  })
})

describe('sanitizeIntervalMs', () => {
  let sanitizeIntervalMs: typeof import('./MonitorManager').sanitizeIntervalMs

  beforeEach(async () => {
    vi.resetModules()
    ;({ sanitizeIntervalMs } = await import('./MonitorManager'))
  })

  it('defaults to 2000ms when undefined', () => {
    expect(sanitizeIntervalMs(undefined)).toBe(2000)
  })

  it('passes through a valid in-range value unchanged', () => {
    expect(sanitizeIntervalMs(5000)).toBe(5000)
  })

  it('clamps a too-small value up to the 1000ms floor', () => {
    expect(sanitizeIntervalMs(1)).toBe(1000)
    expect(sanitizeIntervalMs(999)).toBe(1000)
  })

  it('clamps a too-large value down to the 30000ms ceiling', () => {
    expect(sanitizeIntervalMs(30_001)).toBe(30_000)
    expect(sanitizeIntervalMs(1_000_000)).toBe(30_000)
  })

  it('falls back to the default for zero or negative values', () => {
    expect(sanitizeIntervalMs(0)).toBe(2000)
    expect(sanitizeIntervalMs(-1)).toBe(2000)
    expect(sanitizeIntervalMs(-1000)).toBe(2000)
  })

  it('falls back to the default for non-finite/garbage runtime values (IPC payload is untrusted)', () => {
    expect(sanitizeIntervalMs(NaN)).toBe(2000)
    expect(sanitizeIntervalMs(Infinity)).toBe(2000)
    expect(sanitizeIntervalMs('5000' as unknown as number)).toBe(5000) // Number('5000') coerces fine
    expect(sanitizeIntervalMs('not a number' as unknown as number)).toBe(2000)
  })

  it('truncates a fractional value to an integer before clamping', () => {
    expect(sanitizeIntervalMs(1500.9)).toBe(1500)
  })
})

describe('MonitorManager P3-5 shell wrapping & abort', () => {
  let MonitorManager: typeof import('./MonitorManager').MonitorManager
  const execCalls: Array<{ command: string; signal?: AbortSignal }> = []

  beforeEach(async () => {
    vi.useFakeTimers()
    vi.resetModules()
    execCalls.length = 0
    vi.doMock('../ssh/SessionManager', () => ({
      SessionManager: {
        getInstance: () => ({
          shell: () => ({
            exec: (command: string, opts?: { signal?: AbortSignal }) => {
              execCalls.push({ command, signal: opts?.signal })
              return new Promise(() => {})
            }
          })
        })
      }
    }))
    ;({ MonitorManager } = await import('./MonitorManager'))
  })

  afterEach(() => {
    vi.doUnmock('../ssh/SessionManager')
    vi.useRealTimers()
  })

  it('wraps commands in /bin/sh -c and aborts in-flight exec signal on stop()', async () => {
    const manager = MonitorManager.getInstance()
    manager.start('sess-sh', 2000)
    await vi.advanceTimersByTimeAsync(0)

    expect(execCalls).toHaveLength(1)
    expect(execCalls[0].command.startsWith('/bin/sh -c ')).toBe(true)
    expect(execCalls[0].signal?.aborted).toBe(false)

    manager.stop('sess-sh')
    expect(execCalls[0].signal?.aborted).toBe(true)
  })
})
