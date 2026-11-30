import type { Extension } from '@codemirror/state'
import { linter, type Diagnostic } from '@codemirror/lint'

export interface EditorDiagnosticItem {
  from: number
  to: number
  severity: 'error' | 'warning'
  message: string
}

function lineOffset(text: string, lineOneBased: number, colOneBased: number): number {
  const lines = text.split('\n')
  const lineIdx = Math.max(0, Math.min(lines.length - 1, lineOneBased - 1))
  let offset = 0
  for (let i = 0; i < lineIdx; i++) {
    offset += lines[i].length + 1
  }
  return Math.min(text.length, offset + Math.max(0, colOneBased - 1))
}

function lintJson(text: string): EditorDiagnosticItem[] {
  if (!text.trim()) return []
  try {
    JSON.parse(text)
    return []
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Invalid JSON'
    let from = 0
    const posMatch = msg.match(/position\s+(\d+)/i)
    const lineColMatch = msg.match(/line\s+(\d+)\s+column\s+(\d+)/i)
    if (lineColMatch) {
      from = lineOffset(text, Number(lineColMatch[1]), Number(lineColMatch[2]))
    } else if (posMatch) {
      from = Math.min(text.length, Math.max(0, Number(posMatch[1])))
    }
    const to = Math.min(text.length, from + 1)
    return [{ from, to, severity: 'error', message: msg }]
  }
}

function lintYamlTabs(text: string): EditorDiagnosticItem[] {
  const results: EditorDiagnosticItem[] = []
  let offset = 0
  for (const line of text.split('\n')) {
    const match = line.match(/^ *\t+/)
    if (match) {
      results.push({
        from: offset,
        to: offset + match[0].length,
        severity: 'error',
        message: 'YAML indentation cannot use tab characters; use spaces.'
      })
    }
    offset += line.length + 1
  }
  return results
}

function lintNginxBraces(text: string): EditorDiagnosticItem[] {
  const stack: Array<{ ch: '{' | '('; pos: number }> = []
  const errors: EditorDiagnosticItem[] = []
  let quote: '"' | "'" | null = null
  let quoteStart = 0
  let inComment = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '\n') {
      inComment = false
      if (quote) {
        errors.push({ from: quoteStart, to: i, severity: 'error', message: `Unclosed ${quote} string literal.` })
        quote = null
      }
      continue
    }
    if (inComment) continue
    if (quote) {
      if (ch === '\\') {
        i++
        continue
      }
      if (ch === quote) quote = null
      continue
    }
    if (ch === '#') {
      inComment = true
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      quoteStart = i
      continue
    }
    if (ch === '{' || ch === '(') {
      stack.push({ ch, pos: i })
    } else if (ch === '}' || ch === ')') {
      const expected = ch === '}' ? '{' : '('
      const top = stack[stack.length - 1]
      if (!top || top.ch !== expected) {
        errors.push({ from: i, to: i + 1, severity: 'error', message: `Unexpected closing '${ch}'.` })
      } else {
        stack.pop()
      }
    }
  }
  if (quote) {
    errors.push({ from: quoteStart, to: text.length, severity: 'error', message: `Unclosed ${quote} string literal.` })
  }
  for (const unclosed of stack) {
    errors.push({ from: unclosed.pos, to: unclosed.pos + 1, severity: 'error', message: `Unclosed '${unclosed.ch}'.` })
  }
  return errors
}

function lintIniDuplicates(text: string): EditorDiagnosticItem[] {
  const results: EditorDiagnosticItem[] = []
  const seenBySection = new Map<string, Set<string>>()
  let currentSection = ''
  let offset = 0

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (line && !line.startsWith('#') && !line.startsWith(';')) {
      const secMatch = line.match(/^\[([^\]]+)\]$/)
      if (secMatch) {
        currentSection = secMatch[1].trim()
      } else {
        const eqIdx = line.indexOf('=')
        if (eqIdx > 0) {
          const key = line.slice(0, eqIdx).replace(/^export\s+/, '').trim()
          if (key) {
            let bucket = seenBySection.get(currentSection)
            if (!bucket) {
              bucket = new Set<string>()
              seenBySection.set(currentSection, bucket)
            }
            if (bucket.has(key)) {
              const keyStart = offset + rawLine.indexOf(key)
              results.push({
                from: keyStart,
                to: keyStart + key.length,
                severity: 'warning',
                message: `Duplicate key "${key}"${currentSection ? ` in [${currentSection}]` : ''}.`
              })
            } else {
              bucket.add(key)
            }
          }
        }
      }
    }
    offset += rawLine.length + 1
  }
  return results
}

export function lintDocumentText(text: string, languageId: string): EditorDiagnosticItem[] {
  switch (languageId) {
    case 'json':
      return lintJson(text)
    case 'yaml':
      return lintYamlTabs(text)
    case 'nginx':
      return lintNginxBraces(text)
    case 'ini':
      return lintIniDuplicates(text)
    default:
      return []
  }
}

export function createEditorLinter(getLanguageId: () => string, isEnabled: () => boolean): Extension {
  return linter(
    (view): Diagnostic[] => {
      if (!isEnabled()) return []
      return lintDocumentText(view.state.doc.toString(), getLanguageId())
    },
    { delay: 300 }
  )
}
