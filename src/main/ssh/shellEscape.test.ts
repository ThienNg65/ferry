import { spawnSync } from 'child_process'
import { describe, expect, it } from 'vitest'
import { buildPosixShCommand, shellEscape, shellOctalEscape } from './shellEscape'
import { expectPosixShSafe, HOSTILE_VALUES } from './posixShInvariant.testUtil'

const hasPosixSh = spawnSync('/bin/sh', ['-c', 'true']).status === 0
const hasFish = spawnSync('fish', ['-c', 'true']).status === 0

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
  it('contains no raw single quotes from user paths so fish login shells cannot break out', () => {
    const hostile = "/tmp/foo\\'$(echo PWNED)\\'bar"
    const cmd = buildPosixShCommand('printf "%s" "$target"', { target: hostile })
    const inner = cmd.slice("/bin/sh -c '".length, -1)
    expect(inner).not.toContain("'")
    expect(cmd).toContain(shellOctalEscape(hostile))
  })

  it.runIf(hasPosixSh)('round-trips hostile path verbatim through /bin/sh with zero exit status', () => {
    const hostile = "/tmp/foo\\'$(echo PWNED)\\'bar"
    const cmd = buildPosixShCommand('printf "%s" "$target"', { target: hostile })
    const res = spawnSync('/bin/sh', ['-c', cmd], { encoding: 'utf8' })
    expect(res.status).toBe(0)
    expect(res.stdout).toBe(hostile)
  })

  it.each([
    ["a quote", `printf '%s' "$target"`],
    ['a newline', 'true\nprintf "%s" "$target"'],
    ['a double backslash', 'printf "%s\\\\n" "$target"']
  ])('rejects a script body containing %s', (_label, body) => {
    expect(() => buildPosixShCommand(body, { target: '/tmp/x' })).toThrow(/script/i)
  })

  it('accepts a single backslash in the script body', () => {
    expect(() => buildPosixShCommand('printf "%s\\n" "$target"', { target: '/tmp/x' })).not.toThrow()
  })

  it.each(HOSTILE_VALUES)('keeps the whole command free of quote, newline and double-backslash for %j', (hostile) => {
    expectPosixShSafe(buildPosixShCommand('printf "%s" "$target"', { target: hostile }), [hostile])
  })

  it.runIf(hasPosixSh && hasFish)('round-trips hostile values through a fish login shell', () => {
    for (const hostile of HOSTILE_VALUES) {
      const cmd = buildPosixShCommand('printf "%s" "$target"', { target: hostile })
      const res = spawnSync('fish', ['-c', cmd], { encoding: 'utf8' })
      expect(res.status).toBe(0)
      expect(res.stdout).toBe(hostile)
    }
  })
})
