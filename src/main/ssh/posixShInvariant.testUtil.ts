import { expect } from 'vitest'
import { shellOctalEscape } from './shellEscape'

export const HOSTILE_VALUES = [
  "/tmp/a\\'b",
  "/tmp/it's",
  '/tmp/new\nline',
  '/tmp/$(echo PWNED)',
  '/tmp/`echo PWNED`',
  '/tmp/back\\\\slash',
  '-hostile-dash'
]

export function expectPosixShSafe(command: string, values: string[] = []): void {
  expect(command).toMatch(/^\/bin\/sh -c '[^'\n]*'$/)
  expect(command.slice("/bin/sh -c '".length, -1)).not.toContain('\\\\')
  for (const value of values) {
    expect(command).toContain(shellOctalEscape(value))
    expect(command).not.toContain(value)
  }
}

export function decodeOctalVar(command: string, name: string): string {
  const match = new RegExp(`${name}=\\$\\(printf %b "([^"]*)"`).exec(command)
  if (!match) {
    throw new Error(`Variable ${name} not found in command`)
  }
  const bytes = Array.from(match[1].matchAll(/\\0([0-7]{3})/g), (m) => parseInt(m[1], 8))
  return Buffer.from(bytes).toString('utf8')
}
