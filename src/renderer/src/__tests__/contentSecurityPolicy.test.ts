import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')
const policy = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/)?.[1] ?? ''
const directive = (name: string) =>
  policy
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name} `))
    ?.split(/\s+/)
    .slice(1) ?? []

describe('renderer Content-Security-Policy', () => {
  it('declares a policy', () => {
    expect(policy).not.toBe('')
  })

  it('never allows JavaScript eval or inline scripts', () => {
    const scriptSrc = directive('script-src')
    expect(scriptSrc).toContain("'self'")
    expect(scriptSrc).not.toContain("'unsafe-eval'")
    expect(scriptSrc).not.toContain("'unsafe-inline'")
  })

  it('allows WebAssembly compilation for the macro sandbox', () => {
    expect(directive('script-src')).toContain("'wasm-unsafe-eval'")
  })

  it('does not widen any other directive', () => {
    expect(directive('default-src')).toEqual(["'self'"])
    expect(directive('img-src')).toEqual(["'self'"])
    expect(policy).not.toMatch(/blob:|data:|https?:\/\/(?!localhost|127\.0\.0\.1)/)
  })
})
