import { shouldInterruptAfterDeadline, type QuickJSWASMModule } from 'quickjs-emscripten-core'
import type { MacroRunContext, MacroRunResult } from './editorTransforms'

export const MACRO_MEMORY_LIMIT_BYTES = 16 * 1024 * 1024
export const MACRO_STACK_LIMIT_BYTES = 128 * 1024
export const MACRO_DEADLINE_MS = 1000

export interface MacroLimits {
  memoryBytes?: number
  stackBytes?: number
  deadlineMs?: number
}

const INPUT_GLOBAL = '__ferryMacroInput'

const RUNNER = `(function () {
  var input = JSON.parse(globalThis.${INPUT_GLOBAL});
  delete globalThis.${INPUT_GLOBAL};
  var target = globalThis.macros && globalThis.macros[input.name];
  if (typeof target !== 'function') {
    return JSON.stringify({ missing: true });
  }
  var ctx = input.ctx;
  ctx.lines = ctx.text.split('\\n');
  var out = target(ctx);
  var type = typeof out === 'string' ? 'string' : out && typeof out === 'object' ? 'object' : 'other';
  return JSON.stringify({ type: type, value: type === 'other' ? null : out });
})()`

interface RunnerOutput {
  missing?: boolean
  type?: 'string' | 'object' | 'other'
  value?: unknown
}

export function evaluateMacro(
  engine: QuickJSWASMModule,
  script: string,
  name: string,
  ctx: MacroRunContext,
  limits: MacroLimits = {}
): MacroRunResult {
  const deadlineMs = limits.deadlineMs ?? MACRO_DEADLINE_MS
  const runtime = engine.newRuntime()
  const vm = runtime.newContext()
  let timedOut = false
  try {
    runtime.setMemoryLimit(limits.memoryBytes ?? MACRO_MEMORY_LIMIT_BYTES)
    runtime.setMaxStackSize(limits.stackBytes ?? MACRO_STACK_LIMIT_BYTES)
    const pastDeadline = shouldInterruptAfterDeadline(Date.now() + deadlineMs)
    runtime.setInterruptHandler((rt) => {
      const stop = pastDeadline(rt)
      if (stop) timedOut = true
      return stop
    })

    const evaluate = (code: string, filename: string): string | undefined => {
      const result = vm.evalCode(code, filename)
      if (result.error) {
        const thrown = vm.dump(result.error) as { name?: string; message?: string } | string
        result.error.dispose()
        if (timedOut) throw new Error(`Macro "${name}" timed out after ${deadlineMs}ms.`)
        throw new Error(typeof thrown === 'object' && thrown ? `${thrown.name ?? 'Error'}: ${thrown.message ?? ''}` : String(thrown))
      }
      const text = vm.typeof(result.value) === 'string' ? vm.getString(result.value) : undefined
      result.value.dispose()
      return text
    }

    evaluate('globalThis.macros = {};', 'macros-init.js')
    evaluate(script, 'macros.js')

    const input = vm.newString(JSON.stringify({ name, ctx }))
    vm.setProp(vm.global, INPUT_GLOBAL, input)
    input.dispose()

    const raw = evaluate(RUNNER, 'macro-run.js')
    const output = JSON.parse(raw ?? '{}') as RunnerOutput
    if (output.missing) throw new Error(`Macro "${name}" not found on globalThis.macros.`)
    if (output.type === 'string') {
      return ctx.selection ? { replaceSelection: output.value as string } : { replaceAll: output.value as string }
    }
    if (output.type === 'object') {
      const value = output.value as { replaceSelection?: unknown; replaceAll?: unknown }
      return {
        replaceSelection: typeof value.replaceSelection === 'string' ? value.replaceSelection : undefined,
        replaceAll: typeof value.replaceAll === 'string' ? value.replaceAll : undefined
      }
    }
    throw new Error('Macro must return a string or { replaceSelection, replaceAll }.')
  } catch (err) {
    if (err instanceof RangeError) throw new Error(`Macro "${name}" exceeded the call stack limit.`)
    throw err
  } finally {
    disposeQuietly(vm, runtime)
  }
}

function disposeQuietly(vm: { dispose(): void }, runtime: { dispose(): void }): void {
  try {
    vm.dispose()
    runtime.dispose()
  } catch {
    return
  }
}
