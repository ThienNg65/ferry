import { EventEmitter } from 'events'
import { spawn, type ChildProcess, type SpawnOptions } from 'child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import * as path from 'path'
import { tmpdir } from 'os'
import { describe, expect, it, vi } from 'vitest'
import { createPlatformOpenPath } from './nodeHost'

const existingPath = path.resolve(process.cwd(), 'package.json')
type SpawnFunction = typeof import('child_process').spawn

function createChild(): ChildProcess {
  return new EventEmitter() as unknown as ChildProcess
}

describe('createPlatformOpenPath', () => {
  it.each([
    { platform: 'darwin' as NodeJS.Platform, command: 'open' },
    { platform: 'linux' as NodeJS.Platform, command: 'xdg-open' }
  ])('uses $command on $platform and waits for a successful exit', async ({ platform, command }) => {
    const child = createChild()
    const spawnProcess = vi.fn(() => child) as unknown as SpawnFunction
    const result = createPlatformOpenPath(platform, spawnProcess)(existingPath)
    let settled = false
    void result.then(() => { settled = true })

    child.emit('spawn')
    await Promise.resolve()
    expect(settled).toBe(false)

    child.emit('close', 0, null)
    await expect(result).resolves.toBe('')
    expect(spawnProcess).toHaveBeenCalledWith(command, [existingPath], {
      detached: true,
      stdio: 'ignore'
    })
  })

  it('uses explorer.exe and resolves after the process is spawned', async () => {
    const unref = vi.fn()
    const child = Object.assign(new EventEmitter(), { unref }) as unknown as ChildProcess
    const spawnProcess = vi.fn(() => child) as unknown as SpawnFunction
    const result = createPlatformOpenPath('win32', spawnProcess)(existingPath)

    child.emit('spawn')

    await expect(result).resolves.toBe('')
    expect(spawnProcess).toHaveBeenCalledWith('explorer.exe', [existingPath], {
      detached: true,
      stdio: 'ignore'
    })
    expect(unref).toHaveBeenCalledOnce()
  })

  it('passes relative filenames as absolute operands to avoid option parsing', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'ferry-open-relative-'))
    const filename = '-ferry-open-path.txt'
    const targetPath = path.join(directory, filename)
    const previousDirectory = process.cwd()
    writeFileSync(targetPath, 'Ferry relative path test\n')

    try {
      process.chdir(directory)
      const child = createChild()
      const spawnProcess = vi.fn(() => child) as unknown as SpawnFunction
      const result = createPlatformOpenPath('darwin', spawnProcess)(filename)

      child.emit('close', 0, null)

      await expect(result).resolves.toBe('')
      expect(spawnProcess).toHaveBeenCalledWith('open', [path.resolve(filename)], {
        detached: true,
        stdio: 'ignore'
      })
    } finally {
      process.chdir(previousDirectory)
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('returns a non-empty error when the platform opener cannot be spawned', async () => {
    const child = createChild()
    const spawnProcess = vi.fn(() => child) as unknown as SpawnFunction
    const error = Object.assign(new Error('spawn xdg-open ENOENT'), { code: 'ENOENT' })

    const result = createPlatformOpenPath('linux', spawnProcess)(existingPath)
    child.emit('error', error)

    await expect(result).resolves.toBe(`Could not open ${existingPath}: ${error.message}`)
  })

  it.each([
    { code: 1, signal: null, reason: 'exit code 1' },
    { code: null, signal: 'SIGTERM' as NodeJS.Signals, reason: 'signal SIGTERM' },
    { code: null, signal: null, reason: 'unknown exit status' }
  ])('reports opener failure when it exits with $reason', async ({ code, signal, reason }) => {
    const child = createChild()
    const spawnProcess = vi.fn(() => child) as unknown as SpawnFunction
    const result = createPlatformOpenPath('linux', spawnProcess)(existingPath)

    child.emit('spawn')
    child.emit('close', code, signal)

    await expect(result).resolves.toBe(`Could not open ${existingPath}: opener exited with ${reason}`)
  })

  it('returns an error without spawning when the target does not exist', async () => {
    const spawnProcess = vi.fn() as unknown as SpawnFunction
    const missingPath = path.join(process.cwd(), 'missing-open-path-target')

    await expect(createPlatformOpenPath('linux', spawnProcess)(missingPath))
      .resolves.toBe(`Could not open ${missingPath}: not found`)
    expect(spawnProcess).not.toHaveBeenCalled()
  })

  it('fails clearly on unsupported platforms', async () => {
    const spawnProcess = vi.fn() as unknown as SpawnFunction

    await expect(createPlatformOpenPath('freebsd', spawnProcess)(existingPath))
      .resolves.toBe(`Could not open ${existingPath}: unsupported platform freebsd`)
    expect(spawnProcess).not.toHaveBeenCalled()
  })

  it('returns an error when spawning throws synchronously', async () => {
    const spawnProcess = vi.fn(() => {
      throw new Error('spawn denied')
    }) as unknown as SpawnFunction

    await expect(createPlatformOpenPath('darwin', spawnProcess)(existingPath))
      .resolves.toBe(`Could not open ${existingPath}: spawn denied`)
  })

  it.skipIf(process.platform !== 'darwin')('launches a real file through macOS Launch Services', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'ferry-open-path-'))
    const target = path.join(directory, 'ferry-open-path.txt')
    writeFileSync(target, 'Ferry macOS open-path smoke test\n')

    let childExit: Promise<number | null> | null = null
    const spawnProcess = ((command: string, args: string[], options: SpawnOptions) => {
      const child = spawn(command, args, options)
      childExit = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('macOS open command did not exit within 15 seconds')), 15_000)
        child.once('error', (error) => {
          clearTimeout(timeout)
          reject(error)
        })
        child.once('close', (code) => {
          clearTimeout(timeout)
          resolve(code)
        })
      })
      return child
    }) as SpawnFunction

    try {
      await expect(createPlatformOpenPath('darwin', spawnProcess)(target)).resolves.toBe('')
      const exit = childExit
      if (!exit) throw new Error('macOS opener process was not created')
      await expect(exit).resolves.toBe(0)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }, 20_000)
})
