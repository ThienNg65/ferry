import { newQuickJSWASMModuleFromVariant, newVariant, type QuickJSWASMModule } from 'quickjs-emscripten-core'
import releaseSync from '@jitl/quickjs-wasmfile-release-sync'
import wasmUrl from '@jitl/quickjs-wasmfile-release-sync/wasm?url'
import { evaluateMacro } from '../utils/macroEvaluator'
import type { MacroRunContext } from '../utils/editorTransforms'

interface MacroRequest {
  script: string
  name: string
  ctx: MacroRunContext
  timeoutMs: number
}

const scope = self as unknown as {
  onmessage: ((event: { data: MacroRequest }) => void) | null
  postMessage(message: unknown): void
}

let engine: Promise<QuickJSWASMModule> | undefined

function loadEngine(): Promise<QuickJSWASMModule> {
  engine ??= fetch(wasmUrl)
    .then((response) => {
      if (!response.ok) throw new Error(`Could not load the macro engine (HTTP ${response.status}).`)
      return response.arrayBuffer()
    })
    .then((wasmBinary) => newQuickJSWASMModuleFromVariant(newVariant(releaseSync, { wasmBinary })))
  return engine
}

scope.onmessage = async (event) => {
  const { script, name, ctx, timeoutMs } = event.data
  try {
    const result = evaluateMacro(await loadEngine(), script, name, ctx, { deadlineMs: timeoutMs })
    scope.postMessage({ ok: true, result })
  } catch (err) {
    scope.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
