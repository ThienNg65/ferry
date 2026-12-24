import { describe, expect, it } from 'vitest'
import { IpcError } from '../api'
import {
  applyRelativeMove,
  computeRelativeMove,
  isMissingFolderError,
  parseSyncPath
} from './syncBrowsing'

describe('syncBrowsing path utilities', () => {
  describe('parseSyncPath', () => {
    it('parses POSIX paths and normalizes slashes and dot segments', () => {
      expect(parseSyncPath('/')).toEqual({ style: 'posix', root: '/', segments: [] })
      expect(parseSyncPath('/var/www/app/')).toEqual({
        style: 'posix',
        root: '/',
        segments: ['var', 'www', 'app']
      })
      expect(parseSyncPath('/var/www/./app/../api')).toEqual({
        style: 'posix',
        root: '/',
        segments: ['var', 'www', 'api']
      })
    })

    it('parses Windows drive paths with backslashes or forward slashes', () => {
      expect(parseSyncPath('C:\\')).toEqual({ style: 'windows', root: 'C:\\', segments: [] })
      expect(parseSyncPath('C:')).toEqual({ style: 'windows', root: 'C:\\', segments: [] })
      expect(parseSyncPath('C:\\Users\\Dev\\app\\src\\')).toEqual({
        style: 'windows',
        root: 'C:\\',
        segments: ['Users', 'Dev', 'app', 'src']
      })
      expect(parseSyncPath('D:/Projects/ferry/src')).toEqual({
        style: 'windows',
        root: 'D:\\',
        segments: ['Projects', 'ferry', 'src']
      })
    })

    it('parses UNC share paths', () => {
      expect(parseSyncPath('\\\\server\\share')).toEqual({
        style: 'unc',
        root: '\\\\server\\share',
        segments: []
      })
      expect(parseSyncPath('\\\\server\\share\\team\\docs\\')).toEqual({
        style: 'unc',
        root: '\\\\server\\share',
        segments: ['team', 'docs']
      })
    })

    it('returns null for relative paths, empty strings, or root-escaping dotdot segments', () => {
      expect(parseSyncPath('')).toBeNull()
      expect(parseSyncPath('   ')).toBeNull()
      expect(parseSyncPath('src/components')).toBeNull()
      expect(parseSyncPath('~/projects')).toBeNull()
      expect(parseSyncPath('/var/../../etc')).toBeNull()
      expect(parseSyncPath('C:\\app\\..\\..')).toBeNull()
    })
  })

  describe('computeRelativeMove', () => {
    it('detects entering direct and nested subfolders', () => {
      expect(computeRelativeMove('/var/www/app', '/var/www/app/src')).toEqual({
        kind: 'relative',
        upCount: 0,
        downSegments: ['src']
      })
      expect(computeRelativeMove('C:\\proj', 'C:\\proj\\src\\Components')).toEqual({
        kind: 'relative',
        upCount: 0,
        downSegments: ['src', 'Components']
      })
    })

    it('matches Windows prefixes case-insensitively while preserving new segment casing', () => {
      expect(computeRelativeMove('c:\\Users\\Dev\\App', 'C:\\users\\dev\\app\\Src\\Views')).toEqual({
        kind: 'relative',
        upCount: 0,
        downSegments: ['Src', 'Views']
      })
    })

    it('detects stepping up one or multiple levels including to root', () => {
      expect(computeRelativeMove('/var/www/app/src', '/var/www/app')).toEqual({
        kind: 'relative',
        upCount: 1,
        downSegments: []
      })
      expect(computeRelativeMove('/var/www/app', '/')).toEqual({
        kind: 'relative',
        upCount: 3,
        downSegments: []
      })
      expect(computeRelativeMove('C:\\proj\\src', 'C:\\')).toEqual({
        kind: 'relative',
        upCount: 2,
        downSegments: []
      })
    })

    it('detects sibling moves within the same tree and direct root siblings', () => {
      expect(computeRelativeMove('/var/www/app/src', '/var/www/app/dist')).toEqual({
        kind: 'relative',
        upCount: 1,
        downSegments: ['dist']
      })
      expect(computeRelativeMove('/alpha', '/beta')).toEqual({
        kind: 'relative',
        upCount: 1,
        downSegments: ['beta']
      })
    })

    it('returns same when paths resolve identically', () => {
      expect(computeRelativeMove('/var/www/app/', '/var/www/app')).toEqual({ kind: 'same' })
      expect(computeRelativeMove('C:\\Proj\\', 'c:\\proj')).toEqual({ kind: 'same' })
      expect(computeRelativeMove('/', '/')).toEqual({ kind: 'same' })
    })

    it('returns unrelated for cross-drive jumps or deep root-crossing jumps', () => {
      expect(computeRelativeMove('C:\\proj\\src', 'D:\\proj\\src')).toEqual({ kind: 'unrelated' })
      expect(computeRelativeMove('\\\\srv1\\share\\a', '\\\\srv2\\share\\a')).toEqual({ kind: 'unrelated' })
      expect(computeRelativeMove('/Users/dev/project/src', '/tmp/downloads')).toEqual({ kind: 'unrelated' })
    })
  })

  describe('applyRelativeMove', () => {
    it('mirrors relative moves across Windows, POSIX, and UNC paths', () => {
      expect(
        applyRelativeMove('/var/www/app', { kind: 'relative', upCount: 0, downSegments: ['src', 'components'] })
      ).toEqual({ kind: 'ok', targetPath: '/var/www/app/src/components' })

      expect(
        applyRelativeMove('C:\\Users\\Dev\\app', { kind: 'relative', upCount: 0, downSegments: ['src', 'components'] })
      ).toEqual({ kind: 'ok', targetPath: 'C:\\Users\\Dev\\app\\src\\components' })

      expect(
        applyRelativeMove('\\\\files\\web\\app', { kind: 'relative', upCount: 1, downSegments: ['api'] })
      ).toEqual({ kind: 'ok', targetPath: '\\\\files\\web\\api' })
    })

    it('allows stepping up exactly to root on POSIX, Windows, and UNC paths', () => {
      expect(applyRelativeMove('/app', { kind: 'relative', upCount: 1, downSegments: [] })).toEqual({
        kind: 'ok',
        targetPath: '/'
      })
      expect(applyRelativeMove('C:\\app', { kind: 'relative', upCount: 1, downSegments: [] })).toEqual({
        kind: 'ok',
        targetPath: 'C:\\'
      })
      expect(applyRelativeMove('\\\\files\\web\\app', { kind: 'relative', upCount: 1, downSegments: [] })).toEqual({
        kind: 'ok',
        targetPath: '\\\\files\\web'
      })
    })

    it('enforces dotdot traversal bounds instead of silently clamping to root', () => {
      expect(applyRelativeMove('/', { kind: 'relative', upCount: 1, downSegments: [] })).toEqual({
        kind: 'out-of-bounds'
      })
      expect(applyRelativeMove('/app', { kind: 'relative', upCount: 2, downSegments: [] })).toEqual({
        kind: 'out-of-bounds'
      })
      expect(applyRelativeMove('C:\\', { kind: 'relative', upCount: 1, downSegments: [] })).toEqual({
        kind: 'out-of-bounds'
      })
      expect(applyRelativeMove('\\\\files\\web', { kind: 'relative', upCount: 1, downSegments: [] })).toEqual({
        kind: 'out-of-bounds'
      })
    })

    it('rejects invalid opposite paths or unsafe segments', () => {
      expect(applyRelativeMove('relative/path', { kind: 'relative', upCount: 0, downSegments: ['a'] })).toEqual({
        kind: 'invalid'
      })
      expect(applyRelativeMove('/var/www', { kind: 'relative', upCount: 0, downSegments: ['..'] })).toEqual({
        kind: 'invalid'
      })
      expect(applyRelativeMove('/var/www', { kind: 'relative', upCount: 0, downSegments: ['a/b'] })).toEqual({
        kind: 'invalid'
      })
    })
  })

  describe('isMissingFolderError', () => {
    it('identifies NOT_FOUND IPC errors and missing-path messages', () => {
      expect(isMissingFolderError(new IpcError('NOT_FOUND', 'Cannot list directory'))).toBe(true)
      expect(isMissingFolderError(new Error('ENOENT: no such file or directory'))).toBe(true)
      expect(isMissingFolderError(new Error('Remote path does not exist'))).toBe(true)
      expect(isMissingFolderError(new IpcError('PERMISSION_DENIED', 'Permission denied'))).toBe(false)
      expect(isMissingFolderError(new Error('Connection timed out'))).toBe(false)
    })
  })
})
