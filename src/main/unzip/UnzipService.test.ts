import { spawnSync } from 'child_process'
import { existsSync, linkSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import * as path from 'path'
import { describe, expect, it } from 'vitest'
import { shellOctalEscape } from '../ssh/shellEscape'
import { expectPosixShSafe } from '../ssh/posixShInvariant.testUtil'
import { buildExtractCommand } from './UnzipService'

function hasShell(): boolean {
  // UnzipService validates POSIX absolute paths ('/...'); Windows tmpdir() paths fail under Git Bash sh.
  return process.platform !== 'win32' && spawnSync('sh', ['-c', 'true']).status === 0
}

describe('buildExtractCommand', () => {
  function assertPayloadNotExecuted(command: string): void {
    const result = spawnSync('sh', ['-c', command], { encoding: 'utf8' })
    const output = (result.stdout + result.stderr).replaceAll('$(echo INJECTED)', '')
    expect(output).not.toContain('INJECTED')
  }

  it.runIf(hasShell())('is safe against an archive path containing a command-substitution payload', () => {
    assertPayloadNotExecuted(buildExtractCommand('zip', '/tmp/$(echo INJECTED)archive.zip', '/tmp/target'))
  })

  it.runIf(hasShell())('is safe against a target directory containing a double quote and a payload', () => {
    assertPayloadNotExecuted(buildExtractCommand('tar', '/tmp/archive.tar', '/tmp/"$(echo INJECTED)"target'))
  })

  it.each(['zip', 'tar', 'targz', 'tarbz2'] as const)('builds a quote-free /bin/sh command for %s', (kind) => {
    expectPosixShSafe(buildExtractCommand(kind, '/tmp/a.arc', '/tmp/out'), ['/tmp/a.arc', '/tmp/out'])
  })

  it('rejects relative paths, .. segments, NUL bytes, and root targetDir', () => {
    expect(() => buildExtractCommand('zip', 'relative.zip', '/tmp/out')).toThrow(/absolute/i)
    expect(() => buildExtractCommand('zip', '/tmp/a.zip', 'relative-out')).toThrow(/absolute/i)
    expect(() => buildExtractCommand('tar', '/tmp/../etc/a.tar', '/tmp/out')).toThrow(/traversal/i)
    expect(() => buildExtractCommand('tar', '/tmp/a.tar', '/tmp/out/../escape')).toThrow(/traversal/i)
    expect(() => buildExtractCommand('zip', '/tmp/a\0.zip', '/tmp/out')).toThrow(/NUL/i)
    expect(() => buildExtractCommand('zip', '/tmp/a.zip', '/')).toThrow(/refusing/i)
    expect(() => buildExtractCommand('zip', '/tmp/a.zip', '/tmp/..')).toThrow(/traversal/i)
  })

  it('neutralizes leading-dash and GNU tar host: names via absolute POSIX path validation', () => {
    expect(() => buildExtractCommand('tar', '-evil.tar', '/tmp/out')).toThrow(/absolute/i)
    expect(() => buildExtractCommand('tar', 'host:evil.tar', '/tmp/out')).toThrow(/absolute/i)
    const cmd = buildExtractCommand('tar', '/tmp/-evil:archive.tar', '/tmp/-target')
    expect(cmd).toContain(shellOctalEscape('/tmp/-evil:archive.tar'))
    expect(cmd).toContain('mkdir -p -- ')
    expect(cmd).toContain(shellOctalEscape('/tmp/-target'))
  })

  it.runIf(hasShell())('blocks tar archives containing symlink entries before extraction', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ferry-unzip-test-'))
    try {
      const srcDir = path.join(dir, 'src')
      const outDir = path.join(dir, 'out')
      const archive = path.join(dir, 'evil.tar')
      spawnSync('mkdir', ['-p', srcDir, outDir])
      writeFileSync(path.join(srcDir, 'ok.txt'), 'ok')
      symlinkSync('/etc/passwd', path.join(srcDir, 'escape-link'))
      const tarCreate = spawnSync('tar', ['-cf', archive, '-C', srcDir, 'ok.txt', 'escape-link'])
      if (tarCreate.status !== 0) return

      const cmd = buildExtractCommand('tar', archive, outDir)
      const res = spawnSync('sh', ['-c', cmd], { encoding: 'utf8' })
      expect(res.status).toBe(126)
      expect(res.stderr).toContain('__EXTRACT_UNSAFE_ARCHIVE__')
      expect(existsSync(path.join(outDir, 'ok.txt'))).toBe(false)
      expect(existsSync(path.join(outDir, 'escape-link'))).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it.runIf(hasShell())('blocks tar archives containing hardlink entries before extraction', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ferry-unzip-hardlink-'))
    try {
      const srcDir = path.join(dir, 'src')
      const outDir = path.join(dir, 'out')
      const archive = path.join(dir, 'hardlink.tar')
      spawnSync('mkdir', ['-p', srcDir, outDir])
      writeFileSync(path.join(srcDir, 'orig.txt'), 'secret')
      linkSync(path.join(srcDir, 'orig.txt'), path.join(srcDir, 'alias.txt'))
      const tarCreate = spawnSync('tar', ['-cf', archive, '-C', srcDir, 'orig.txt', 'alias.txt'])
      if (tarCreate.status !== 0) return

      const cmd = buildExtractCommand('tar', archive, outDir)
      const res = spawnSync('sh', ['-c', cmd], { encoding: 'utf8' })
      expect(res.status).toBe(126)
      expect(res.stderr).toContain('__EXTRACT_UNSAFE_ARCHIVE__')
      expect(existsSync(path.join(outDir, 'orig.txt'))).toBe(false)
      expect(existsSync(path.join(outDir, 'alias.txt'))).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
