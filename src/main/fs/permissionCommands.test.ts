import { describe, expect, it } from 'vitest'
import { shellOctalEscape } from '../ssh/shellEscape'
import { buildChmodCommand, buildChownCommand } from './permissionCommands'

describe('buildChmodCommand', () => {
  it('builds a plain and a recursive command with the path escaped safely for POSIX and fish login shells', () => {
    const plain = buildChmodCommand('/srv/a b', '755', false)
    const rec = buildChmodCommand('/srv/x', '0644', true)
    expect(plain).toContain(shellOctalEscape('/srv/a b'))
    expect(plain).toContain('chmod 755 -- "$target"')
    expect(rec).toContain(shellOctalEscape('/srv/x'))
    expect(rec).toContain('chmod -R 0644 -- "$target"')
  })

  it('rejects modes that are not 3-4 octal digits', () => {
    for (const bad of ['', '75', '75555', '789', '755; rm -rf /', 'u+x']) {
      expect(() => buildChmodCommand('/x', bad, false)).toThrow(/Invalid permission mode/)
    }
  })
})

describe('buildChownCommand', () => {
  it('accepts owner, group, or both', () => {
    expect(buildChownCommand('/x', 'deploy', 'www-data', false)).toContain('chown deploy:www-data -- "$target"')
    expect(buildChownCommand('/x', '', 'staff', true)).toContain('chown -R :staff -- "$target"')
    expect(buildChownCommand('/x', 'bob', '', false)).toContain('chown bob -- "$target"')
    expect(buildChownCommand('/x', '1000', '1000', false)).toContain('chown 1000:1000 -- "$target"')
  })

  it('rejects empty and unsafe names', () => {
    expect(() => buildChownCommand('/x', '', '', false)).toThrow()
    for (const bad of ['a b', 'a;b', '$(id)', '-rf', '1abc', 'a:b']) {
      expect(() => buildChownCommand('/x', bad, '', false)).toThrow(/Invalid owner/)
    }
  })
})
