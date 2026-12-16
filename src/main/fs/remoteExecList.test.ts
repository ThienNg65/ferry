import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { shellOctalEscape } from '../ssh/shellEscape'
import { buildRemoteListCommand, parseRemoteListOutput } from './remoteExecList'

describe('remoteExecList', () => {
  it.runIf(process.platform !== 'win32' && spawnSync('python3', ['--version']).status === 0)(
    'exits without a partial listing when an entry cannot be inspected',
    () => {
      const dir = mkdtempSync(join(tmpdir(), 'ferry-list-'))
      try {
        writeFileSync(join(dir, 'sitecustomize.py'), [
          'import os',
          'from contextlib import nullcontext',
          'class Entry:',
          '  def __init__(self, name): self.name = name',
          '  def is_symlink(self): return False',
          '  def is_dir(self): return False',
          '  def stat(self, **kwargs):',
          '    if self.name == "unavailable": raise PermissionError("metadata denied")',
          '    return os.stat(__file__)',
          'os.scandir = lambda p: nullcontext([Entry("visible"), Entry("unavailable")])'
        ].join('\n'))
        const result = spawnSync('sh', ['-c', buildRemoteListCommand(dir)], {
          env: { ...process.env, PYTHONPATH: dir }, encoding: 'utf8'
        })
        expect(result.status).toBe(3)
        expect(result.stdout).toBe('')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }
  )

  it('generates a command targeting the requested path', () => {
    const cmd = buildRemoteListCommand('/var/log')
    expect(cmd).toContain(shellOctalEscape('/var/log'))
    expect(cmd.startsWith("/bin/sh -c '")).toBe(true)
  })

  it('parses valid JSON output with files, directories, and symlinks', () => {
    const sampleOutput = JSON.stringify({
      path: '/var/log',
      entries: [
        {
          name: 'nginx',
          path: '/var/log/nginx',
          isDir: true,
          size: 0,
          mtimeMs: 1700000000000,
          permissions: '0755',
          isSymlink: false,
          symlinkTarget: null,
          symlinkBroken: false
        },
        {
          name: 'syslog',
          path: '/var/log/syslog',
          isDir: false,
          size: 1024,
          mtimeMs: 1700000005000,
          permissions: '0640',
          isSymlink: false,
          symlinkTarget: null,
          symlinkBroken: false
        },
        {
          name: 'current_log',
          path: '/var/log/current_log',
          isDir: false,
          size: 512,
          mtimeMs: 1700000006000,
          permissions: '0777',
          isSymlink: true,
          symlinkTarget: '/var/log/syslog',
          symlinkBroken: false
        }
      ]
    })
    const result = parseRemoteListOutput(`FERRY_LIST_JSON:${sampleOutput}`)
    expect(result).not.toBeNull()
    expect(result?.path).toBe('/var/log')
    expect(result?.entries).toHaveLength(3)
    expect(result?.entries[0].isDir).toBe(true)
    expect(result?.entries[0].permissions).toBe('0755')
    expect(result?.entries[1].size).toBe(1024)
    expect(result?.entries[2].isSymlink).toBe(true)
    expect(result?.entries[2].symlinkTarget).toBe('/var/log/syslog')
    expect(result?.entries[2].symlinkBroken).toBeFalsy()
  })

  it('handles broken symlinks without failing', () => {
    const sampleOutput = JSON.stringify({
      path: '/tmp',
      entries: [
        {
          name: 'dead_link',
          path: '/tmp/dead_link',
          isDir: false,
          size: 0,
          mtimeMs: 0,
          permissions: '0777',
          isSymlink: true,
          symlinkTarget: '/non/existent',
          symlinkBroken: true
        }
      ]
    })
    const result = parseRemoteListOutput(`FERRY_LIST_JSON:${sampleOutput}`)
    expect(result?.entries[0].symlinkBroken).toBe(true)
    expect(result?.entries[0].isDir).toBe(false)
  })

  it('formats modifiedAt as ISO string if mtimeMs is valid, or null', () => {
    const sampleOutput = JSON.stringify({
      path: '/tmp',
      entries: [
        {
          name: 'a.txt',
          path: '/tmp/a.txt',
          isDir: false,
          size: 10,
          mtimeMs: 1700000000000,
          permissions: '0644',
          isSymlink: false
        },
        {
          name: 'b.txt',
          path: '/tmp/b.txt',
          isDir: false,
          size: 10,
          mtimeMs: 0,
          permissions: '0644',
          isSymlink: false
        }
      ]
    })
    const result = parseRemoteListOutput(`FERRY_LIST_JSON:${sampleOutput}`)
    expect(result?.entries[0].modifiedAt).toBe(new Date(1700000000000).toISOString())
    expect(result?.entries[1].modifiedAt).toBeNull()
  })

  it('returns null on invalid or non-JSON output', () => {
    expect(parseRemoteListOutput('sh: python3: command not found')).toBeNull()
    expect(parseRemoteListOutput('')).toBeNull()
    expect(parseRemoteListOutput('{ invalid json')).toBeNull()
  })

  it('tolerates MOTD banners and shell greetings surrounding JSON output', () => {
    const raw = `Welcome to Ubuntu 22.04 LTS {GNU/Linux}
Last login: Mon Nov 10 04:00:00 2026 from 10.0.0.1
FERRY_LIST_JSON:${JSON.stringify({ path: '/home/user', entries: [{ name: 'file.txt', path: '/untrusted/file.txt', isDir: false, size: 12, mtimeMs: 1000, permissions: '0644', isSymlink: false }] })}
`
    const result = parseRemoteListOutput(raw)
    expect(result).not.toBeNull()
    expect(result?.path).toBe('/home/user')
    expect(result?.entries).toHaveLength(1)
    expect(result?.entries[0].path).toBe('/home/user/file.txt')
  })

  it('rejects traversal and separator names and derives paths from the listed directory', () => {
    const raw = `FERRY_LIST_JSON:${JSON.stringify({ path: '/srv/data', entries: [
      { name: '../../etc/passwd', path: '/etc/passwd', isDir: false },
      { name: '..', path: '/srv', isDir: true },
      { name: 'nested/file', path: '/srv/data/nested/file', isDir: false },
      { name: 'safe.txt', path: '/attacker/safe.txt', isDir: false }
    ] })}`
    const result = parseRemoteListOutput(raw)
    expect(result?.entries.map((entry) => entry.name)).toEqual(['safe.txt'])
    expect(result?.entries[0].path).toBe('/srv/data/safe.txt')
  })

  it('does not treat a marker inside a JSON entry name as a frame boundary', () => {
    const raw = `FERRY_LIST_JSON:${JSON.stringify({ path: '/tmp', entries: [{ name: 'FERRY_LIST_JSON:notes.txt', path: '/ignored', isDir: false }] })}`
    const result = parseRemoteListOutput(raw)
    expect(result?.entries[0].name).toBe('FERRY_LIST_JSON:notes.txt')
    expect(result?.entries[0].path).toBe('/tmp/FERRY_LIST_JSON:notes.txt')
  })

  it('rejects non-absolute remote listing paths', () => {
    const raw = `FERRY_LIST_JSON:${JSON.stringify({ path: '../tmp', entries: [] })}`
    expect(parseRemoteListOutput(raw)).toBeNull()
  })

  it('does not parse arbitrary brace-delimited MOTD output without the sentinel', () => {
    expect(parseRemoteListOutput('Welcome {profile} login banner')).toBeNull()
  })
})
