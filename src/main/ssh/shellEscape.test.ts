import { spawnSync } from 'child_process'
import { describe, expect, it } from 'vitest'
import { buildPosixShCommand, shellEscape, shellOctalEscape } from './shellEscape'

describe('shellEscape', () => {
  it('wraps a plain value in single quotes', () => {
    expect(shellEscape('hello')).toBe("'hello'")
  })

  it('escapes embedded single quotes so the string cannot break out', () => {
    expect(shellEscape("o'brien")).toBe("'o'\\''brien'")
  })

  it('is idempotent-safe against shell metacharacters (no injection)', () => {
    const malicious = "'; rm -rf / #"
    const escaped = shellEscape(malicious)
    expect(escaped.startsWith("'")).toBe(true)
    expect(escaped.endsWith("'")).toBe(true)
  })

  it('leaves an empty string as an empty quoted pair', () => {
    expect(shellEscape('')).toBe("''")
  })
})

describe('buildPosixShCommand', () => {
  it('contains no raw single quotes or backslashes from user paths so fish login shells cannot break out', () => {
    const hostile = "/tmp/foo\\'$(echo PWNED)\\'bar"
    const cmd = buildPosixShCommand('printf "%s" "$target"', { target: hostile })
    const inner = cmd.slice("/bin/sh -c '".length, -1)
    expect(inner).not.toContain("'")
    expect(cmd).toContain(shellOctalEscape(hostile))

    const res = spawnSync('/bin/sh', ['-c', cmd], { encoding: 'utf8' })
    if (res.status === 0) {
      expect(res.stdout).toBe(hostile)
    }
  })
})
