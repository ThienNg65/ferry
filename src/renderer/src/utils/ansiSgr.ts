import type { TerminalTheme } from './terminalAppearance'

export interface AnsiSpan {
  text: string
  fg?: string
  bg?: string
  bold?: boolean
  dim?: boolean
  italic?: boolean
  underline?: boolean
}

export interface AnsiRenderedLine {
  spans: AnsiSpan[]
  plainText: string
  hasAnsi: boolean
  visuallyTruncated: boolean
  sidecarCapped: boolean
}

export interface ParseAnsiOptions {
  tintLevelToken?: boolean
  maxDisplayChars?: number
}

const DEFAULT_MAX_DISPLAY_CHARS = 12_288
const SIDECAR_TRUNCATED_SUFFIX = ' … [truncated]'
const NON_SGR_RE = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[A-Za-ln-zA-Z]|\r/g
const SGR_TOKEN_RE = /\x1b\[([0-9;]*)m/g
const LEVEL_TOKEN_RE = /\b(ERROR|FATAL|SEVERE|CRITICAL|PANIC|WARN|WARNING|DEBUG|TRACE)\b/

const THEME_ANSI_KEYS: Array<keyof TerminalTheme> = [
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'magenta',
  'cyan',
  'white',
  'brightBlack',
  'brightRed',
  'brightGreen',
  'brightYellow',
  'brightBlue',
  'brightMagenta',
  'brightCyan',
  'brightWhite'
]

function color256(index: number, theme: TerminalTheme): string | undefined {
  if (index < 0 || index > 255) return undefined
  if (index < 16) return theme[THEME_ANSI_KEYS[index]]
  if (index < 232) {
    const n = index - 16
    const b = n % 6
    const g = Math.floor(n / 6) % 6
    const r = Math.floor(n / 36)
    const ch = (v: number): number => (v === 0 ? 0 : 55 + v * 40)
    return `rgb(${ch(r)}, ${ch(g)}, ${ch(b)})`
  }
  const gray = 8 + (index - 232) * 10
  return `rgb(${gray}, ${gray}, ${gray})`
}

function levelTokenColor(token: string, theme: TerminalTheme): string {
  const upper = token.toUpperCase()
  if (upper === 'WARN' || upper === 'WARNING') return theme.yellow
  if (upper === 'DEBUG' || upper === 'TRACE') return theme.brightBlack
  return theme.red
}

export function parseAnsiLine(
  raw: string,
  theme: TerminalTheme,
  options: ParseAnsiOptions = {}
): AnsiRenderedLine {
  const maxChars = options.maxDisplayChars ?? DEFAULT_MAX_DISPLAY_CHARS
  const sidecarCapped = raw.endsWith(SIDECAR_TRUNCATED_SUFFIX)
  const cleaned = raw.replace(NON_SGR_RE, '')

  let hasAnsi = false
  let fg: string | undefined
  let bg: string | undefined
  let bold = false
  let dim = false
  let italic = false
  let underline = false
  let inverse = false

  const spans: AnsiSpan[] = []
  let plainOut = ''
  let displayedChars = 0
  let visuallyTruncated = false
  let lastIndex = 0

  SGR_TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null

  const pushSegment = (segment: string): void => {
    if (!segment || visuallyTruncated) return
    let text = segment
    if (displayedChars + text.length > maxChars) {
      text = text.slice(0, Math.max(0, maxChars - displayedChars))
      visuallyTruncated = true
    }
    if (!text) return
    displayedChars += text.length
    plainOut += text
    const effectiveFg = inverse ? bg ?? theme.background : fg
    const effectiveBg = inverse ? fg ?? theme.foreground : bg
    spans.push({
      text,
      ...(effectiveFg ? { fg: effectiveFg } : {}),
      ...(effectiveBg ? { bg: effectiveBg } : {}),
      ...(bold ? { bold: true } : {}),
      ...(dim ? { dim: true } : {}),
      ...(italic ? { italic: true } : {}),
      ...(underline ? { underline: true } : {})
    })
  }

  while ((match = SGR_TOKEN_RE.exec(cleaned)) !== null) {
    hasAnsi = true
    if (match.index > lastIndex) {
      pushSegment(cleaned.slice(lastIndex, match.index))
      if (visuallyTruncated) break
    }
    lastIndex = match.index + match[0].length

    const rawParams = match[1]
    const codes = rawParams === '' ? [0] : rawParams.split(';').map((n) => (n === '' ? 0 : Number(n)))

    for (let i = 0; i < codes.length; i++) {
      const code = codes[i]
      if (code === 0) {
        fg = undefined
        bg = undefined
        bold = false
        dim = false
        italic = false
        underline = false
        inverse = false
      } else if (code === 1) {
        bold = true
      } else if (code === 2) {
        dim = true
      } else if (code === 3) {
        italic = true
      } else if (code === 4) {
        underline = true
      } else if (code === 7) {
        inverse = true
      } else if (code === 22) {
        bold = false
        dim = false
      } else if (code === 23) {
        italic = false
      } else if (code === 24) {
        underline = false
      } else if (code === 27) {
        inverse = false
      } else if (code >= 30 && code <= 37) {
        fg = theme[THEME_ANSI_KEYS[code - 30]]
      } else if (code === 39) {
        fg = undefined
      } else if (code >= 40 && code <= 47) {
        bg = theme[THEME_ANSI_KEYS[code - 40]]
      } else if (code === 49) {
        bg = undefined
      } else if (code >= 90 && code <= 97) {
        fg = theme[THEME_ANSI_KEYS[8 + (code - 90)]]
      } else if (code >= 100 && code <= 107) {
        bg = theme[THEME_ANSI_KEYS[8 + (code - 100)]]
      } else if ((code === 38 || code === 48) && i + 1 < codes.length) {
        const mode = codes[i + 1]
        if (mode === 5 && i + 2 < codes.length) {
          const resolved = color256(codes[i + 2], theme)
          if (code === 38) fg = resolved
          else bg = resolved
          i += 2
        } else if (mode === 2 && i + 4 < codes.length) {
          const rgb = `rgb(${codes[i + 2]}, ${codes[i + 3]}, ${codes[i + 4]})`
          if (code === 38) fg = rgb
          else bg = rgb
          i += 4
        }
      }
    }
  }

  if (!visuallyTruncated && lastIndex < cleaned.length) {
    pushSegment(cleaned.slice(lastIndex))
  }

  if (!hasAnsi && options.tintLevelToken && plainOut.length > 0) {
    const levelMatch = LEVEL_TOKEN_RE.exec(plainOut)
    if (levelMatch && levelMatch.index !== undefined) {
      const idx = levelMatch.index
      const token = levelMatch[0]
      const tintedSpans: AnsiSpan[] = []
      if (idx > 0) tintedSpans.push({ text: plainOut.slice(0, idx) })
      tintedSpans.push({ text: token, fg: levelTokenColor(token, theme), bold: true })
      const after = idx + token.length
      if (after < plainOut.length) tintedSpans.push({ text: plainOut.slice(after) })
      return {
        spans: tintedSpans,
        plainText: plainOut,
        hasAnsi: false,
        visuallyTruncated,
        sidecarCapped
      }
    }
  }

  return {
    spans: spans.length > 0 ? spans : [{ text: '' }],
    plainText: plainOut,
    hasAnsi,
    visuallyTruncated,
    sidecarCapped
  }
}
