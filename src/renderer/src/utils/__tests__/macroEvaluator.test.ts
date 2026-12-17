import { beforeAll, describe, expect, it } from 'vitest'
import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule } from 'quickjs-emscripten-core'
import releaseSync from '@jitl/quickjs-wasmfile-release-sync'
import { evaluateMacro, MACRO_MEMORY_LIMIT_BYTES } from '../macroEvaluator'
import type { MacroRunContext } from '../editorTransforms'

let engine: QuickJSWASMModule

beforeAll(async () => {
  engine = await newQuickJSWASMModuleFromVariant(releaseSync)
})

const ctx = (over: Partial<MacroRunContext> = {}): MacroRunContext => ({
  text: 'alpha\nbeta\ngamma',
  selection: '',
  filePath: '/srv/app.conf',
  language: 'plaintext',
  ...over
})

const run = (script: string, over: Partial<MacroRunContext> = {}, limits = {}) =>
  evaluateMacro(engine, script, 'm', ctx(over), limits)

describe('evaluateMacro results', () => {
  it('replaces the whole document when nothing is selected', () => {
    expect(run('globalThis.macros = { m: (c) => c.text.toUpperCase() }')).toEqual({ replaceAll: 'ALPHA\nBETA\nGAMMA' })
  })

  it('replaces only the selection when one exists', () => {
    expect(run('globalThis.macros = { m: (c) => c.selection + "!" }', { selection: 'beta' })).toEqual({ replaceSelection: 'beta!' })
  })

  it('accepts an object result with replaceSelection and replaceAll', () => {
    expect(run('globalThis.macros = { m: () => ({ replaceSelection: "a", replaceAll: "b" }) }')).toEqual({
      replaceSelection: 'a',
      replaceAll: 'b'
    })
  })

  it('hands the macro text, selection, filePath, language and lines as plain values', () => {
    const script = 'globalThis.macros = { m: (c) => JSON.stringify([c.text, c.selection, c.filePath, c.language, c.lines]) }'
    const out = run(script, { selection: 's' })
    expect(JSON.parse(out.replaceSelection!)).toEqual(['alpha\nbeta\ngamma', 's', '/srv/app.conf', 'plaintext', ['alpha', 'beta', 'gamma']])
  })

  it('passes text containing quotes, backslashes and unicode through untouched', () => {
    const text = 'He said "hi" \\   \u{1F680} `tick` ${x}'
    expect(run('globalThis.macros = { m: (c) => c.text }', { text })).toEqual({ replaceAll: text })
  })

  it('looks the macro up by name even when the name is not a safe identifier', () => {
    const script = 'globalThis.macros = { "a-b\\"c": () => "ok" }'
    expect(evaluateMacro(engine, script, 'a-b"c', ctx(), {})).toEqual({ replaceAll: 'ok' })
  })
})

describe('evaluateMacro failures', () => {
  it('reports a macro that is not defined', () => {
    expect(() => run('globalThis.macros = {}')).toThrow('Macro "m" not found on globalThis.macros.')
  })

  it('rejects a macro that returns neither a string nor an object', () => {
    expect(() => run('globalThis.macros = { m: () => 42 }')).toThrow(/must return a string or \{ replaceSelection, replaceAll \}/)
  })

  it('surfaces a syntax error in the script', () => {
    expect(() => run('globalThis.macros = {')).toThrow(/SyntaxError/)
  })

  it('surfaces an error thrown by the macro', () => {
    expect(() => run('globalThis.macros = { m: () => { throw new Error("boom") } }')).toThrow(/boom/)
  })

  it('interrupts an infinite loop at the deadline', () => {
    const started = Date.now()
    expect(() => run('globalThis.macros = { m: () => { while (true) {} } }', {}, { deadlineMs: 150 })).toThrow(/timed out after 150ms/)
    expect(Date.now() - started).toBeLessThan(3000)
  })

  it('stops a macro that allocates without bound', () => {
    const script = 'globalThis.macros = { m: () => { const a = []; while (true) a.push({ k: 1, v: [1, 2, 3] }) } }'
    expect(() => run(script, {}, { memoryBytes: 4 * 1024 * 1024, deadlineMs: 5000 })).toThrow(/memory/i)
  })

  it('survives runaway recursion', () => {
    expect(() => run('globalThis.macros = { m: function f() { return f() } }')).toThrow(/stack overflow/i)
  })

  it('turns a host stack overflow into a clean error instead of a crash', async () => {
    const isolated = await newQuickJSWASMModuleFromVariant(releaseSync)
    const script = 'globalThis.macros = { m: function f() { return f() } }'
    expect(() => evaluateMacro(isolated, script, 'm', ctx(), { stackBytes: 512 * 1024 })).toThrow(
      'Macro "m" exceeded the call stack limit.'
    )
  })

  it('keeps the default memory limit at 16 MB', () => {
    expect(MACRO_MEMORY_LIMIT_BYTES).toBe(16 * 1024 * 1024)
  })
})

describe('evaluateMacro isolation', () => {
  it.each([
    'fetch',
    'XMLHttpRequest',
    'WebSocket',
    'importScripts',
    'process',
    'require',
    'window',
    'document',
    'self',
    'Worker',
    'indexedDB',
    'localStorage'
  ])('has no %s', (name) => {
    expect(run(`globalThis.macros = { m: () => typeof ${name} }`)).toEqual({ replaceAll: 'undefined' })
  })

  it('cannot reach the host through the Function constructor', () => {
    const script = 'globalThis.macros = { m: () => new Function("return typeof process + typeof window + typeof require")() }'
    expect(run(script)).toEqual({ replaceAll: 'undefinedundefinedundefined' })
  })

  it('cannot reach the host through a constructor chain', () => {
    const script = 'globalThis.macros = { m: () => (0).constructor.constructor("return typeof process")() }'
    expect(run(script)).toEqual({ replaceAll: 'undefined' })
  })

  it('does not leak globals from one run into the next', () => {
    run('globalThis.leak = "secret"; globalThis.macros = { m: () => "first" }')
    expect(run('globalThis.macros = { m: () => typeof globalThis.leak }')).toEqual({ replaceAll: 'undefined' })
  })

  it('leaves the engine reusable after a failed run', () => {
    expect(() => run('globalThis.macros = { m: () => { while (true) {} } }', {}, { deadlineMs: 50 })).toThrow()
    expect(run('globalThis.macros = { m: () => "still fine" }')).toEqual({ replaceAll: 'still fine' })
  })
})
