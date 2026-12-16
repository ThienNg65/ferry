import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs'
import * as os from 'os'
import * as path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  abortStageDrop,
  beginStageDrop,
  cleanupAllStagedDrops,
  cleanupStagedDropPath,
  cleanupStagedDropPaths,
  copyLocal,
  finishStageDrop,
  inspectTextBuffer,
  list,
  MAX_STAGE_DROP_BYTES,
  MAX_STAGE_DROP_DEPTH,
  MAX_STAGE_DROP_ENTRIES,
  openStageDropWriteStream,
  readFileText,
  remove,
  rename,
  stageDroppedEntries,
  touchStageDropSession
} from './LocalFsService'

describe('LocalFsService.stageDroppedEntries', () => {
  const stagedRoots: string[] = []

  afterEach(() => {
    while (stagedRoots.length > 0) {
      const dir = stagedRoots.pop()
      if (dir) rmSync(dir, { recursive: true, force: true })
    }
  })

  it('stages single files and nested folders into a temp directory and returns top-level FileEntry items', async () => {
    const result = await stageDroppedEntries({
      entries: [
        { relativePath: 'deploy.sh', isDir: false, data: new TextEncoder().encode('#!/bin/sh\necho ok\n') },
        { relativePath: 'bundle', isDir: true },
        { relativePath: 'bundle/sub/config.json', isDir: false, data: new TextEncoder().encode('{"ok":true}') }
      ]
    })

    expect(result).toHaveLength(2)
    stagedRoots.push(path.dirname(result[0].path))

    expect(result[0]).toMatchObject({ name: 'deploy.sh', isDir: false })
    expect(existsSync(result[0].path)).toBe(true)
    expect(readFileSync(result[0].path, 'utf8')).toContain('echo ok')

    expect(result[1]).toMatchObject({ name: 'bundle', isDir: true })
    expect(readFileSync(path.join(result[1].path, 'sub', 'config.json'), 'utf8')).toBe('{"ok":true}')
  })

  it('reserves the staging ownership marker path for both staging transports', async () => {
    await expect(
      stageDroppedEntries({
        entries: [{ relativePath: '.ferry-stage-owner', isDir: false, data: new Uint8Array([1]) }]
      })
    ).rejects.toThrow(/ownership marker path is reserved/)
    await expect(
      stageDroppedEntries({
        entries: [{ relativePath: '.FERRY-STAGE-OWNER', isDir: false, data: new Uint8Array([1]) }]
      })
    ).rejects.toThrow(/ownership marker path is reserved/)

    const { stageId } = await beginStageDrop()
    await expect(openStageDropWriteStream(stageId, '.ferry-stage-owner')).rejects.toThrow(/ownership marker path is reserved/)
    await expect(openStageDropWriteStream(stageId, '.FERRY-STAGE-OWNER')).rejects.toThrow(/ownership marker path is reserved/)
    await abortStageDrop(stageId)
  })

  it('rejects path-traversal and drive-prefixed relative paths', async () => {
    await expect(
      stageDroppedEntries({
        entries: [{ relativePath: '../escape.txt', isDir: false, data: new Uint8Array([1]) }]
      })
    ).rejects.toThrow(/Unsafe dropped relative path/)

    await expect(
      stageDroppedEntries({
        entries: [{ relativePath: 'C:/Windows/win.ini', isDir: false, data: new Uint8Array([1]) }]
      })
    ).rejects.toThrow(/Invalid dropped relative path/)
  })

  it('enforces one shared streaming entry limit across explicit and implied directories and files', async () => {
    const dirs = Array.from({ length: 499 }, (_, index) => `parent-${index}/child`)
    dirs.push('last')
    const { stageId } = await beginStageDrop({ dirs })
    const { stream, targetPath } = await openStageDropWriteStream(stageId, 'last-file.txt')
    const stageRoot = path.dirname(targetPath)
    stream.end()

    await expect(openStageDropWriteStream(stageId, 'overflow.txt')).rejects.toThrow(
      new RegExp(`${MAX_STAGE_DROP_ENTRIES}-item staging limit`)
    )
    await abortStageDrop(stageId)
    expect(existsSync(stageRoot)).toBe(false)
    await expect(finishStageDrop(stageId)).rejects.toThrow(/not found or expired/)
  })

  it('rejects an oversized streaming directory list before creating a staging root', async () => {
    const stagingRoots = () => readdirSync(os.tmpdir()).filter((name) => name.startsWith('ferry-drop-')).sort()
    const before = stagingRoots()
    const dirs = Array.from({ length: MAX_STAGE_DROP_ENTRIES + 1 }, (_, index) => `dir-${index}`)

    await expect(beginStageDrop({ dirs })).rejects.toThrow(
      new RegExp(`${MAX_STAGE_DROP_ENTRIES}-item staging limit`)
    )
    expect(stagingRoots()).toEqual(before)
  })

  it('enforces the maximum directory depth for streaming and inline staging', async () => {
    const atLimit = Array.from({ length: MAX_STAGE_DROP_DEPTH }, () => 'd').join('/')
    const tooDeep = `${atLimit}/overflow`

    const { stageId } = await beginStageDrop({ dirs: [atLimit] })
    await abortStageDrop(stageId)
    await expect(beginStageDrop({ dirs: [tooDeep] })).rejects.toThrow(
      new RegExp(`${MAX_STAGE_DROP_DEPTH}-level staging limit`)
    )

    const fileStage = await beginStageDrop()
    const { stream } = await openStageDropWriteStream(fileStage.stageId, `${atLimit}/f`)
    stream.end()
    await abortStageDrop(fileStage.stageId)

    const tooDeepFileStage = await beginStageDrop()
    await expect(openStageDropWriteStream(tooDeepFileStage.stageId, `${tooDeep}/file.txt`)).rejects.toThrow(
      new RegExp(`${MAX_STAGE_DROP_DEPTH}-level staging limit`)
    )
    await abortStageDrop(tooDeepFileStage.stageId)

    await expect(
      stageDroppedEntries({ entries: [{ relativePath: tooDeep, isDir: true }] })
    ).rejects.toThrow(new RegExp(`${MAX_STAGE_DROP_DEPTH}-level staging limit`))
  })

  it('stages exactly MAX_STAGE_DROP_ENTRIES inline files and directories', async () => {
    const entries = Array.from({ length: MAX_STAGE_DROP_ENTRIES / 2 }, (_, index) => [
      { relativePath: `dir-${index}`, isDir: true },
      { relativePath: `dir-${index}/file.txt`, isDir: false, data: new Uint8Array() }
    ]).flat()
    const result = await stageDroppedEntries({ entries })
    expect(result).toHaveLength(MAX_STAGE_DROP_ENTRIES / 2)
    expect(result[0]).toMatchObject({ name: 'dir-0', isDir: true })
    expect(existsSync(path.join(result[0].path, 'file.txt'))).toBe(true)
    stagedRoots.push(path.dirname(result[0].path))
  })

  it('rejects inline files whose implied directories exceed the shared entry limit', async () => {
    const stagingRoots = () => readdirSync(os.tmpdir()).filter((name) => name.startsWith('ferry-drop-')).sort()
    const before = stagingRoots()
    const entries = Array.from({ length: MAX_STAGE_DROP_ENTRIES / 2 + 1 }, (_, index) => ({
      relativePath: `dir-${index}/file.txt`,
      isDir: false,
      data: new Uint8Array()
    }))

    await expect(stageDroppedEntries({ entries })).rejects.toThrow(
      new RegExp(`${MAX_STAGE_DROP_ENTRIES}-item staging limit`)
    )
    expect(stagingRoots()).toEqual(before)
  })

  it('rejects oversized inline selections before creating a staging root', async () => {
    const stagingRoots = () => readdirSync(os.tmpdir()).filter((name) => name.startsWith('ferry-drop-')).sort()
    const before = stagingRoots()
    const entries = Array.from({ length: MAX_STAGE_DROP_ENTRIES + 1 }, (_, index) => ({
      relativePath: `file-${index}.txt`,
      isDir: false,
      data: new Uint8Array()
    }))

    await expect(stageDroppedEntries({ entries })).rejects.toThrow(
      new RegExp(`${MAX_STAGE_DROP_ENTRIES}-item staging limit`)
    )
    expect(stagingRoots()).toEqual(before)
  })

  it('cleans up staged drop paths and removes empty ferry-drop directories after upload', async () => {
    const result = await stageDroppedEntries({
      entries: [{ relativePath: 'temp-upload.txt', isDir: false, data: new TextEncoder().encode('upload-me') }]
    })
    const stageRoot = path.dirname(result[0].path)
    stagedRoots.push(stageRoot)

    expect(existsSync(result[0].path)).toBe(true)
    await cleanupStagedDropPath(result[0].path)
    expect(existsSync(result[0].path)).toBe(false)
    expect(existsSync(stageRoot)).toBe(false)
  })

  it('leaves ordinary files under matching-prefix directories untouched', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'ferry-drop-user-data-'))
    const file = path.join(root, 'keep.txt')
    stagedRoots.push(root)
    writeFileSync(file, 'user data')

    await cleanupStagedDropPath(file)

    expect(existsSync(file)).toBe(true)
    expect(readFileSync(file, 'utf8')).toBe('user data')
  })

  it('does not sweep matching-prefix directories with missing or malformed ownership markers', async () => {
    const missingMarkerRoot = mkdtempSync(path.join(os.tmpdir(), 'ferry-drop-unowned-'))
    const malformedMarkerRoot = mkdtempSync(path.join(os.tmpdir(), 'ferry-drop-malformed-'))
    stagedRoots.push(missingMarkerRoot, malformedMarkerRoot)
    const missingMarkerFile = path.join(missingMarkerRoot, 'keep.txt')
    const malformedMarkerFile = path.join(malformedMarkerRoot, 'keep.txt')
    writeFileSync(missingMarkerFile, 'user data')
    writeFileSync(malformedMarkerFile, 'user data')
    writeFileSync(path.join(malformedMarkerRoot, '.ferry-stage-owner'), 'not a Ferry marker')

    await cleanupStagedDropPath(missingMarkerFile)
    await cleanupStagedDropPath(malformedMarkerFile)
    await cleanupAllStagedDrops(0)

    expect(existsSync(missingMarkerFile)).toBe(true)
    expect(existsSync(malformedMarkerFile)).toBe(true)
  })

  it('cleans a marked staging root through the restart fallback during per-transfer cleanup', async () => {
    const result = await stageDroppedEntries({
      entries: [{ relativePath: 'restart-upload.txt', isDir: false, data: new TextEncoder().encode('upload-me') }]
    })
    const stageRoot = path.dirname(result[0].path)
    stagedRoots.push(stageRoot)

    vi.resetModules()
    const restartedFs = await import('./LocalFsService')
    await restartedFs.cleanupStagedDropPath(result[0].path)

    expect(existsSync(result[0].path)).toBe(false)
    expect(existsSync(stageRoot)).toBe(false)
  })

  it('sweeps marked stale staging roots left by a previous process', async () => {
    const result = await stageDroppedEntries({
      entries: [{ relativePath: 'restart-sweep.txt', isDir: false, data: new TextEncoder().encode('staged') }]
    })
    const stageRoot = path.dirname(result[0].path)
    stagedRoots.push(stageRoot)

    vi.resetModules()
    const restartedFs = await import('./LocalFsService')
    await restartedFs.cleanupAllStagedDrops(0)

    expect(existsSync(stageRoot)).toBe(false)
  })

  it('removes expired active staging sessions after validating their ownership marker', async () => {
    const initialTime = Date.now()
    const now = vi.spyOn(Date, 'now').mockReturnValue(initialTime)
    try {
      const { stageId } = await beginStageDrop()
      const { stream, targetPath } = await openStageDropWriteStream(stageId, 'expired.txt')
      const stageRoot = path.dirname(targetPath)
      stagedRoots.push(stageRoot)
      await new Promise<void>((resolve, reject) => {
        stream.once('error', reject)
        stream.once('close', resolve)
        stream.end()
      })

      now.mockReturnValue(initialTime + 31 * 60 * 1000)
      const nextSession = await beginStageDrop()
      await abortStageDrop(nextSession.stageId)

      expect(existsSync(stageRoot)).toBe(false)
    } finally {
      now.mockRestore()
    }
  })

  it('closes active streams and removes tracked staging roots during shutdown cleanup', async () => {
    const { stageId } = await beginStageDrop({ dirs: ['shutdown'] })
    const { stream, targetPath } = await openStageDropWriteStream(stageId, 'shutdown/file.txt')
    const stageRoot = path.dirname(path.dirname(targetPath))
    stagedRoots.push(stageRoot)
    stream.on('error', () => {})
    await new Promise<void>((resolve, reject) => {
      stream.once('open', () => resolve())
      stream.once('error', reject)
    })
    const closed = new Promise<void>((resolve) => stream.once('close', resolve))

    await cleanupAllStagedDrops()
    await closed

    expect(stream.closed).toBe(true)
    expect(existsSync(stageRoot)).toBe(false)
  })

  it('keeps a streaming session alive when data progresses after its creation TTL', async () => {
    const initialTime = Date.now()
    const now = vi.spyOn(Date, 'now').mockReturnValue(initialTime)
    try {
      const { stageId } = await beginStageDrop()
      const { stream, targetPath } = await openStageDropWriteStream(stageId, 'active.txt')
      const stageRoot = path.dirname(targetPath)
      stagedRoots.push(stageRoot)
      const closed = new Promise<void>((resolve, reject) => {
        stream.once('error', reject)
        stream.once('close', resolve)
      })

      stream.write('first')
      now.mockReturnValue(initialTime + 31 * 60 * 1000)
      stream.write('second')
      touchStageDropSession(stageId)

      const nextSession = await beginStageDrop()
      await abortStageDrop(nextSession.stageId)

      expect(existsSync(stageRoot)).toBe(true)
      await expect(finishStageDrop(stageId)).rejects.toMatchObject({ code: 'VALIDATION' })

      stream.end('third')
      await closed
      const entries = await finishStageDrop(stageId)
      expect(entries).toHaveLength(1)
      expect(readFileSync(entries[0].path, 'utf8')).toBe('firstsecondthird')
    } finally {
      now.mockRestore()
    }
  })


  it('keeps a session alive while a write remains buffered beyond the inactivity TTL', async () => {
    const initialTime = Date.now()
    const now = vi.spyOn(Date, 'now').mockReturnValue(initialTime)
    try {
      const { stageId } = await beginStageDrop()
      const { stream, targetPath } = await openStageDropWriteStream(stageId, 'pending.txt')
      const stageRoot = path.dirname(targetPath)
      stagedRoots.push(stageRoot)
      stream.on('error', () => {})
      await new Promise<void>((resolve, reject) => {
        stream.once('open', () => resolve())
        stream.once('error', reject)
      })

      stream.cork()
      stream.write('pending')
      expect(stream.writableLength).toBeGreaterThan(0)

      now.mockReturnValue(initialTime + 31 * 60 * 1000)
      const nextSession = await beginStageDrop()
      expect(existsSync(stageRoot)).toBe(true)
      await abortStageDrop(nextSession.stageId)

      const closed = new Promise<void>((resolve, reject) => {
        stream.once('error', reject)
        stream.once('close', resolve)
      })
      stream.uncork()
      stream.end('complete')
      await closed

      const entries = await finishStageDrop(stageId)
      expect(entries).toHaveLength(1)
      expect(readFileSync(entries[0].path, 'utf8')).toBe('pendingcomplete')
    } finally {
      now.mockRestore()
    }
  })

  it('expires an idle open stream and closes it before removing its staging root', async () => {
    const initialTime = Date.now()
    const now = vi.spyOn(Date, 'now').mockReturnValue(initialTime)
    try {
      const { stageId } = await beginStageDrop()
      const { stream, targetPath } = await openStageDropWriteStream(stageId, 'idle.txt')
      const stageRoot = path.dirname(targetPath)
      stagedRoots.push(stageRoot)
      await new Promise<void>((resolve, reject) => {
        stream.once('open', () => resolve())
        stream.once('error', reject)
      })
      const closed = new Promise<void>((resolve) => stream.once('close', resolve))

      now.mockReturnValue(initialTime + 31 * 60 * 1000)
      const nextSession = await beginStageDrop()
      await closed

      expect(stream.closed).toBe(true)
      expect(existsSync(stageRoot)).toBe(false)
      await abortStageDrop(nextSession.stageId)
      await expect(finishStageDrop(stageId)).rejects.toThrow(/not found or expired/)
    } finally {
      now.mockRestore()
    }
  })

  it('refreshes an idle session when streamed activity is recorded', async () => {
    const initialTime = Date.now()
    const now = vi.spyOn(Date, 'now').mockReturnValue(initialTime)
    try {
      const { stageId } = await beginStageDrop()
      const { stream, targetPath } = await openStageDropWriteStream(stageId, 'completed.txt')
      const stageRoot = path.dirname(targetPath)
      stagedRoots.push(stageRoot)
      await new Promise<void>((resolve, reject) => {
        stream.once('error', reject)
        stream.once('close', resolve)
        stream.end('payload')
      })

      now.mockReturnValue(initialTime + 20 * 60 * 1000)
      touchStageDropSession(stageId)
      now.mockReturnValue(initialTime + 40 * 60 * 1000)

      const nextSession = await beginStageDrop()
      await abortStageDrop(nextSession.stageId)
      const entries = await finishStageDrop(stageId)

      expect(existsSync(stageRoot)).toBe(true)
      expect(entries).toHaveLength(1)
      expect(readFileSync(entries[0].path, 'utf8')).toBe('payload')
    } finally {
      now.mockRestore()
    }
  })

  it('closes active write streams before removing an aborted staging session', async () => {
    const { stageId } = await beginStageDrop()
    const { stream, targetPath } = await openStageDropWriteStream(stageId, 'aborted.txt')
    const stageRoot = path.dirname(targetPath)
    stagedRoots.push(stageRoot)
    stream.on('error', () => {})
    await new Promise<void>((resolve, reject) => {
      stream.once('open', () => resolve())
      stream.once('error', reject)
    })
    const closed = new Promise<void>((resolve) => stream.once('close', resolve))

    await abortStageDrop(stageId)
    await closed

    expect(stream.closed).toBe(true)
    expect(existsSync(stageRoot)).toBe(false)
    await expect(finishStageDrop(stageId)).rejects.toThrow(/not found or expired/)
  })

  it('refreshes the inactivity window across a multi-file staging session', async () => {
    const initialTime = Date.now()
    const now = vi.spyOn(Date, 'now').mockReturnValue(initialTime)
    try {
      const { stageId } = await beginStageDrop()
      const first = await openStageDropWriteStream(stageId, 'first.txt')
      const stageRoot = path.dirname(first.targetPath)
      stagedRoots.push(stageRoot)
      await new Promise<void>((resolve, reject) => {
        first.stream.once('error', reject)
        first.stream.once('close', resolve)
        first.stream.end('first')
      })

      now.mockReturnValue(initialTime + 20 * 60 * 1000)
      const second = await openStageDropWriteStream(stageId, 'second.txt')
      await new Promise<void>((resolve, reject) => {
        second.stream.once('error', reject)
        second.stream.once('close', resolve)
        second.stream.end('second')
      })

      now.mockReturnValue(initialTime + 40 * 60 * 1000)
      const nextSession = await beginStageDrop()
      await abortStageDrop(nextSession.stageId)
      const entries = await finishStageDrop(stageId)

      expect(entries.map((entry) => entry.name)).toEqual(['first.txt', 'second.txt'])
    } finally {
      now.mockRestore()
    }
  })

  it('rejects staged drops larger than MAX_STAGE_DROP_BYTES', async () => {
    const oversized = new Uint8Array(MAX_STAGE_DROP_BYTES + 1)
    await expect(
      stageDroppedEntries({
        entries: [{ relativePath: 'too-big.bin', isDir: false, data: oversized }]
      })
    ).rejects.toThrow(/16 MB in-memory staging limit/)
  })

  it('streams files larger than 16 MB via begin/openStageDropWriteStream/finish without memory cap', async () => {
    const { stageId } = await beginStageDrop({ dirs: ['empty-dir', 'nested/sub'] })
    const { stream, targetPath } = await openStageDropWriteStream(stageId, 'nested/sub/big.bin', '2026-01-01T00:00:00.000Z')
    const chunk = Buffer.alloc(1024 * 1024, 0x41) // 1 MB chunk x 18 = 18 MB (> 16 MB)
    for (let i = 0; i < 18; i++) {
      if (!stream.write(chunk)) {
        await new Promise<void>((resolve) => stream.once('drain', resolve))
      }
    }
    await new Promise<void>((resolve, reject) => {
      stream.on('error', reject)
      stream.end(resolve)
    })

    const result = await finishStageDrop(stageId)
    expect(result.map((e) => e.name)).toEqual(['empty-dir', 'nested'])
    const stageRoot = path.dirname(result[0].path)
    stagedRoots.push(stageRoot)

    expect(existsSync(path.join(stageRoot, 'empty-dir'))).toBe(true)
    expect(existsSync(targetPath)).toBe(true)
    const listed = await list(path.dirname(targetPath).replace(/\\/g, '/'))
    expect(listed.path).toBe(path.resolve(path.dirname(targetPath)))
    expect(listed.entries.find((e) => e.name === 'big.bin')?.size).toBe(18 * 1024 * 1024)

    await cleanupStagedDropPaths([result[0].path, result[1].path])
    expect(existsSync(stageRoot)).toBe(false)
  })

  it('rejects traversal paths in streaming stage drop and cleans up on abort', async () => {
    await expect(beginStageDrop({ dirs: ['../escape'] })).rejects.toThrow(/Unsafe dropped relative path/)
    const { stageId } = await beginStageDrop({ dirs: ['ok-dir'] })
    const { stream, targetPath } = await openStageDropWriteStream(stageId, 'ok-dir/file.txt')
    const stageRoot = path.dirname(path.dirname(targetPath))
    stagedRoots.push(stageRoot)
    await new Promise<void>((resolve, reject) => {
      stream.once('error', reject)
      stream.once('close', resolve)
      stream.end()
    })

    await expect(openStageDropWriteStream(stageId, 'C:/Windows/win.ini')).rejects.toThrow(/Invalid dropped relative path/)
    await abortStageDrop(stageId)
    expect(existsSync(stageRoot)).toBe(false)
    await expect(finishStageDrop(stageId)).rejects.toThrow(/not found/)
  })

  it('rejects duplicate relativePath writes within the same staging session', async () => {
    const { stageId } = await beginStageDrop()
    const first = await openStageDropWriteStream(stageId, 'dup.txt')
    first.stream.end()
    await expect(openStageDropWriteStream(stageId, 'dup.txt')).rejects.toThrow(/Duplicate staged relative path/)
    await abortStageDrop(stageId)
  })

  it('normalizes mixed slashes in list() via path.resolve', async () => {
    const tmpSub = path.join(os.tmpdir(), `ferry-list-norm-${Date.now()}`)
    mkdirSync(tmpSub, { recursive: true })
    stagedRoots.push(tmpSub)
    const mixed = tmpSub.replace(/\\/g, '/') + '/'
    const res = await list(mixed)
    expect(res.path).toBe(path.resolve(tmpSub))
  })
})

it('keeps both files when inline rename has no replacement approval', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'ferry-rename-'))
  try {
    const source = path.join(root, 'source.txt')
    const destination = path.join(root, 'destination.txt')
    writeFileSync(source, 'source')
    writeFileSync(destination, 'destination')
    await expect(rename(source, destination, false)).rejects.toMatchObject({ code: 'ALREADY_EXISTS' })
    expect(readFileSync(source, 'utf8')).toBe('source')
    expect(readFileSync(destination, 'utf8')).toBe('destination')
    await rename(source, destination, true)
    expect(readFileSync(destination, 'utf8')).toBe('source')
    expect(existsSync(source)).toBe(false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

describe('LocalFsService.copyLocal', () => {
  it('copies files and nested folders recursively into another directory', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'ferry-copy-'))
    try {
      const srcDir = path.join(root, 'src')
      const destDir = path.join(root, 'dest')
      mkdirSync(path.join(srcDir, 'folder', 'sub'), { recursive: true })
      mkdirSync(destDir, { recursive: true })
      writeFileSync(path.join(srcDir, 'alpha.txt'), 'hello')
      writeFileSync(path.join(srcDir, 'folder', 'sub', 'nested.txt'), 'world')

      const res = await copyLocal([path.join(srcDir, 'alpha.txt'), path.join(srcDir, 'folder')], destDir)
      expect(res.failures).toEqual([])
      expect(res.copied).toHaveLength(2)
      expect(readFileSync(path.join(destDir, 'alpha.txt'), 'utf8')).toBe('hello')
      expect(readFileSync(path.join(destDir, 'folder', 'sub', 'nested.txt'), 'utf8')).toBe('world')
      expect(existsSync(path.join(srcDir, 'alpha.txt'))).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('creates non-destructive numbered duplicates when pasting into the same directory', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'ferry-copy-dup-'))
    try {
      const file = path.join(root, 'notes.txt')
      const folder = path.join(root, 'bundle')
      writeFileSync(file, 'v1')
      mkdirSync(folder)
      writeFileSync(path.join(folder, 'item.txt'), 'inside')

      const first = await copyLocal([file, folder], root)
      expect(first.failures).toEqual([])
      expect(first.copied.map((c) => path.basename(c.targetPath))).toEqual(['notes (1).txt', 'bundle (1)'])

      const second = await copyLocal([file, folder], root)
      expect(second.failures).toEqual([])
      expect(second.copied.map((c) => path.basename(c.targetPath))).toEqual(['notes (2).txt', 'bundle (2)'])
      expect(readFileSync(file, 'utf8')).toBe('v1')
      expect(readFileSync(path.join(root, 'notes (2).txt'), 'utf8')).toBe('v1')
      expect(readFileSync(path.join(root, 'bundle (2)', 'item.txt'), 'utf8')).toBe('inside')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it.runIf(process.platform !== 'win32')('rejects copying into a symlink that resolves inside the source folder', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'ferry-copy-symlink-'))
    try {
      const source = path.join(root, 'source')
      const nested = path.join(source, 'nested')
      const alias = path.join(root, 'alias')
      mkdirSync(nested, { recursive: true })
      writeFileSync(path.join(source, 'file.txt'), 'data')
      await import('fs').then(({ promises }) => promises.symlink(nested, alias, 'dir'))

      const result = await copyLocal([source], alias)
      expect(result.copied).toEqual([])
      expect(result.failures[0].error).toMatch(/itself or one of its subdirectories/i)
      expect(readdirSync(nested)).toEqual([])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it.runIf(process.platform !== 'win32')('allows a sibling directory whose name starts with two dots', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'ferry-copy-dotname-'))
    try {
      const source = path.join(root, 'source')
      const sibling = path.join(root, '..cache')
      mkdirSync(source)
      mkdirSync(sibling)
      writeFileSync(path.join(source, 'item.txt'), 'ok')
      const result = await copyLocal([source], sibling)
      expect(result.failures).toEqual([])
      expect(result.copied).toHaveLength(1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('rejects copying a folder into itself or a descendant and isolates per-item failures', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'ferry-copy-guard-'))
    try {
      const folder = path.join(root, 'parent')
      const child = path.join(folder, 'child')
      const goodFile = path.join(root, 'good.txt')
      mkdirSync(child, { recursive: true })
      writeFileSync(goodFile, 'ok')

      const selfRes = await copyLocal([folder], folder)
      expect(selfRes.copied).toEqual([])
      expect(selfRes.failures[0].error).toMatch(/itself or one of its subdirectories/i)

      const descRes = await copyLocal([folder, goodFile], child)
      expect(descRes.copied.map((c) => path.basename(c.targetPath))).toEqual(['good.txt'])
      expect(descRes.failures).toHaveLength(1)
      expect(descRes.failures[0].error).toMatch(/itself or one of its subdirectories/i)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('LocalFsService.remove', () => {
  it('rejects an empty path with INVALID_TARGET', async () => {
    await expect(remove('', true)).rejects.toMatchObject({ code: 'INVALID_TARGET' })
  })

  it.runIf(process.platform !== 'win32')('preserves literal trailing backslashes in POSIX filenames', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'ferry-remove-backslash-'))
    try {
      const original = path.join(root, 'item')
      const selected = original + '\\'
      writeFileSync(original, 'keep')
      writeFileSync(selected, 'delete')
      await remove(selected, false)
      expect(existsSync(selected)).toBe(false)
      expect(readFileSync(original, 'utf8')).toBe('keep')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it.runIf(process.platform !== 'win32')('rejects a trailing-slash regular file when deleting as a file', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'ferry-remove-file-slash-'))
    try {
      const file = path.join(root, 'item.txt')
      writeFileSync(file, 'keep')
      await expect(remove(file + '/', false)).rejects.toBeDefined()
      expect(readFileSync(file, 'utf8')).toBe('keep')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it.runIf(process.platform !== 'win32')('preserves a trailing-slash symlink when deletion is requested as a file', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'ferry-remove-link-file-'))
    try {
      const target = path.join(root, 'target')
      const link = path.join(root, 'link')
      mkdirSync(target)
      writeFileSync(path.join(target, 'keep.txt'), 'safe')
      await import('fs').then(({ promises }) => promises.symlink(target, link, 'dir'))
      await expect(remove(link + path.sep, false)).rejects.toBeDefined()
      expect(existsSync(link)).toBe(true)
      expect(readFileSync(path.join(target, 'keep.txt'), 'utf8')).toBe('safe')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it.runIf(process.platform !== 'win32')('rejects recursive trailing-slash symlinks to files and dangling targets', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'ferry-remove-link-invalid-target-'))
    try {
      const file = path.join(root, 'target.txt')
      const fileLink = path.join(root, 'file-link')
      const danglingLink = path.join(root, 'dangling-link')
      writeFileSync(file, 'keep')
      await import('fs').then(({ promises }) => promises.symlink(file, fileLink))
      await import('fs').then(({ promises }) => promises.symlink(path.join(root, 'missing'), danglingLink))

      await expect(remove(fileLink + path.sep, true)).rejects.toBeDefined()
      await expect(remove(danglingLink + path.sep, true)).rejects.toBeDefined()
      expect(existsSync(fileLink)).toBe(true)
      expect(lstatSync(danglingLink).isSymbolicLink()).toBe(true)
      expect(readFileSync(file, 'utf8')).toBe('keep')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it.runIf(process.platform !== 'win32')('unlinks a trailing-slash directory symlink without deleting its target', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'ferry-remove-link-'))
    try {
      const target = path.join(root, 'target')
      const link = path.join(root, 'link')
      mkdirSync(target)
      writeFileSync(path.join(target, 'keep.txt'), 'safe')
      await import('fs').then(({ promises }) => promises.symlink(target, link, 'dir'))
      await remove(link + path.sep, true)
      expect(existsSync(link)).toBe(false)
      expect(readFileSync(path.join(target, 'keep.txt'), 'utf8')).toBe('safe')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('LocalFsService.list default directory', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('starts in the shell-provided folder for store-managed builds', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ferry-default-'))
    try {
      writeFileSync(path.join(dir, 'marker.txt'), 'x')
      vi.stubEnv('FERRY_DISTRIBUTION', 'mas')
      vi.stubEnv('FERRY_DEFAULT_LOCAL_DIR', dir)
      const res = await list()
      expect(res.path).toBe(dir)
      expect(res.entries.map((e) => e.name)).toContain('marker.txt')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('ignores the override outside store builds', async () => {
    vi.stubEnv('FERRY_DISTRIBUTION', '')
    vi.stubEnv('FERRY_STORE_BUILD', '')
    vi.stubEnv('FERRY_DEFAULT_LOCAL_DIR', '/nonexistent-ferry-dir')
    const res = await list()
    expect(res.path).toBe(os.homedir())
  })
})

describe('LocalFsService.inspectTextBuffer & readFileText EOL/BOM', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()
      if (dir) rmSync(dir, { recursive: true, force: true })
    }
  })

  it('detects LF, CRLF, Mixed line endings and UTF-8 BOM', () => {
    expect(inspectTextBuffer(Buffer.from('echo hi\necho bye\n', 'utf8'))).toEqual({
      content: 'echo hi\necho bye\n',
      lineEnding: 'LF',
      hasBom: false
    })
    expect(inspectTextBuffer(Buffer.from('a\r\nb\r\n', 'utf8'))).toEqual({
      content: 'a\r\nb\r\n',
      lineEnding: 'CRLF',
      hasBom: false
    })
    expect(inspectTextBuffer(Buffer.from('a\r\nb\nc', 'utf8'))).toEqual({
      content: 'a\r\nb\nc',
      lineEnding: 'Mixed',
      hasBom: false
    })
    const bomBuf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('hello\r\n', 'utf8')])
    expect(inspectTextBuffer(bomBuf)).toEqual({
      content: 'hello\r\n',
      lineEnding: 'CRLF',
      hasBom: true
    })
  })

  it('returns lineEnding and hasBom metadata from readFileText', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ferry-eol-'))
    tempDirs.push(dir)
    const filePath = path.join(dir, 'script.sh')
    writeFileSync(filePath, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('#!/bin/sh\necho ok\n', 'utf8')]))

    const res = await readFileText(filePath)
    expect(res.content).toBe('#!/bin/sh\necho ok\n')
    expect(res.lineEnding).toBe('LF')
    expect(res.hasBom).toBe(true)
  })
})
