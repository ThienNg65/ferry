import { snippetCompletion, type CompletionSource } from '@codemirror/autocomplete'
import type { EditorView } from '@codemirror/view'
import type { EditorSnippet } from './editorConfig'

export const BUILTIN_DEVOPS_SNIPPETS: EditorSnippet[] = [
  {
    prefix: 'bash-strict',
    label: 'Bash strict header',
    description: 'set -euo pipefail with IFS',
    scope: ['shell'],
    body: ['#!/usr/bin/env bash', 'set -euo pipefail', 'IFS=$\'\\n\\t\'', '', '${1:# commands}']
  },
  {
    prefix: 'compose-service',
    label: 'Docker Compose service',
    description: 'Standard restart-unless-stopped service block',
    scope: ['yaml'],
    body: [
      '  ${1:app}:',
      '    image: ${2:nginx:alpine}',
      '    restart: unless-stopped',
      '    ports:',
      '      - "${3:8080:80}"',
      '    environment:',
      '      - NODE_ENV=${4:production}'
    ]
  },
  {
    prefix: 'dockerfile-node',
    label: 'Dockerfile Node LTS',
    description: 'Multi-stage production Node.js Dockerfile',
    scope: ['dockerfile'],
    body: [
      'FROM node:${1:22}-alpine AS base',
      'WORKDIR /app',
      'COPY package*.json ./',
      'RUN npm ci --omit=dev',
      'COPY . .',
      'USER node',
      'CMD ["node", "${2:dist/index.js}"]'
    ]
  }
]

export function buildSnippetCompletionSource(
  getLanguageId: () => string,
  getUserSnippets: () => EditorSnippet[]
): CompletionSource {
  return (context) => {
    const word = context.matchBefore(/[\w-]+/)
    if (!word && !context.explicit) return null
    const lang = getLanguageId()
    const all = [...BUILTIN_DEVOPS_SNIPPETS, ...getUserSnippets()]
    const options = all
      .filter((s) => !s.scope || s.scope.length === 0 || s.scope.includes(lang))
      .map((s) => {
        const template = Array.isArray(s.body) ? s.body.join('\n') : s.body
        return snippetCompletion(template, {
          label: s.prefix,
          detail: s.label ?? 'snippet',
          info: s.description,
          type: 'keyword'
        })
      })
    return {
      from: word ? word.from : context.pos,
      options
    }
  }
}

export function formatJsonText(text: string, tabSize = 2): { ok: true; text: string } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(text)
    return { ok: true, text: `${JSON.stringify(parsed, null, tabSize)}\n` }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Invalid JSON' }
  }
}

export function minifyJsonText(text: string): { ok: true; text: string } | { ok: false; error: string } {
  try {
    return { ok: true, text: JSON.stringify(JSON.parse(text)) }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Invalid JSON' }
  }
}

export function trimTrailingWhitespace(text: string): string {
  return text.replace(/[ \t]+(\r?\n|$)/g, '$1')
}

export function detectTextLineEnding(text: string): 'LF' | 'CRLF' | 'Mixed' {
  let crlfCount = 0
  let lfCount = 0
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      if (i > 0 && text.charCodeAt(i - 1) === 13) {
        crlfCount++
      } else {
        lfCount++
      }
    }
  }
  if (crlfCount > 0 && lfCount > 0) return 'Mixed'
  return crlfCount > 0 ? 'CRLF' : 'LF'
}

export function convertLineEndings(text: string, target: 'LF' | 'CRLF'): string {
  const normalized = text.replace(/\r\n/g, '\n')
  return target === 'CRLF' ? normalized.replace(/\n/g, '\r\n') : normalized
}

export function formatTextForSave(
  text: string,
  lineEnding: 'LF' | 'CRLF' | 'Mixed',
  hasBom: boolean
): string {
  const stripped = text.replace(/^\uFEFF/, '')
  const targetEol: 'LF' | 'CRLF' = lineEnding === 'CRLF' ? 'CRLF' : 'LF'
  const formatted = convertLineEndings(stripped, targetEol)
  return hasBom ? `\uFEFF${formatted}` : formatted
}

export function sortLines(text: string, descending = false): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  lines.sort((a, b) => (descending ? b.localeCompare(a) : a.localeCompare(b)))
  return lines.join(eol)
}

export function dedupeLines(text: string): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  return [...new Set(text.split(/\r?\n/))].join(eol)
}

export function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin)
}

export function decodeBase64Utf8(text: string): string {
  const bin = atob(text.trim())
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
}

export function applyFullTextReplace(view: EditorView, nextText: string): void {
  const current = view.state.doc.toString()
  if (current === nextText) return
  view.dispatch({
    changes: { from: 0, to: current.length, insert: nextText }
  })
}

export function applySelectionOrDocTransform(
  view: EditorView,
  transform: (input: string) => string
): void {
  const sel = view.state.selection.main
  if (!sel.empty) {
    const selected = view.state.sliceDoc(sel.from, sel.to)
    const next = transform(selected)
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: next },
      selection: { anchor: sel.from, head: sel.from + next.length }
    })
  } else {
    applyFullTextReplace(view, transform(view.state.doc.toString()))
  }
}

export interface MacroRunContext {
  text: string
  selection: string
  filePath: string
  language: string
}

export interface MacroRunResult {
  replaceSelection?: string
  replaceAll?: string
}

export interface MacroWorkerLike {
  onmessage: ((event: { data: unknown }) => void) | null
  onerror: ((event: { message?: string }) => void) | null
  postMessage(data: unknown): void
  terminate(): void
}

export interface MacroRunOptions {
  createWorker?: () => MacroWorkerLike
  backstopGraceMs?: number
}

export const MACRO_BACKSTOP_GRACE_MS = 2000

function createMacroWorker(): MacroWorkerLike {
  return new Worker(new URL('../workers/macroWorker.ts', import.meta.url), { type: 'module' }) as unknown as MacroWorkerLike
}

export function runUserMacroInWorker(
  macrosScript: string,
  macroName: string,
  ctx: MacroRunContext,
  timeoutMs = 1000,
  options: MacroRunOptions = {}
): Promise<MacroRunResult> {
  return new Promise((resolve, reject) => {
    const createWorker = options.createWorker ?? (typeof Worker === 'undefined' ? undefined : createMacroWorker)
    if (!createWorker) {
      reject(new Error('Web Workers are unavailable in this environment.'))
      return
    }
    const worker = createWorker()

    const cleanup = () => {
      clearTimeout(timer)
      worker.terminate()
    }

    const timer = setTimeout(() => {
      cleanup()
      reject(new Error(`Macro "${macroName}" timed out after ${timeoutMs}ms.`))
    }, timeoutMs + (options.backstopGraceMs ?? MACRO_BACKSTOP_GRACE_MS))

    worker.onmessage = (event) => {
      cleanup()
      const data = event.data as { ok: boolean; result?: MacroRunResult; error?: string }
      if (data.ok && data.result) {
        resolve(data.result)
      } else {
        reject(new Error(data.error ?? 'Macro execution failed.'))
      }
    }

    worker.onerror = (err) => {
      cleanup()
      reject(new Error(err.message || 'Macro worker error.'))
    }

    worker.postMessage({ script: macrosScript, name: macroName, ctx, timeoutMs })
  })
}
