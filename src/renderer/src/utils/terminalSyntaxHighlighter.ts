import {
  BUILTIN_NETWORK_RULES,
  BUILTIN_SYSADMIN_RULES,
  HIGHLIGHT_HEX_COLOR_RE,
  MAX_HIGHLIGHT_LINE_LENGTH,
  validateHighlightPatternStatic,
  type AnsiPaletteColor,
  type HighlightProfileId,
  type TerminalHighlightRule
} from '@shared/terminalHighlight'

export interface CompiledHighlightRule {
  id: string
  name: string
  regex: RegExp
  fgSgr: string
  bgSgr?: string
  color: string
  ansiColor?: AnsiPaletteColor
  background?: string
  bold: boolean
  underline: boolean
}

export interface HighlightPreviewSegment {
  text: string
  rule?: CompiledHighlightRule
}

interface SgrState {
  fgActive: boolean
  bgActive: boolean
  boldActive: boolean
  underlineActive: boolean
}

type VtState = 'ground' | 'esc' | 'esc_inter' | 'csi' | 'osc' | 'osc_esc' | 'string' | 'string_esc'

const ANSI_FG_MAP: Record<AnsiPaletteColor, string> = {
  red: '31',
  green: '32',
  yellow: '33',
  blue: '34',
  magenta: '35',
  cyan: '36',
  gray: '90'
}

const MAX_MATCHES_PER_LINE = 64
const MAX_CHUNK_HIGHLIGHT_MS = 6

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.slice(1)
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16)
  ]
}

function fgSgrForRule(rule: TerminalHighlightRule): string {
  if (rule.ansiColor && ANSI_FG_MAP[rule.ansiColor]) {
    return ANSI_FG_MAP[rule.ansiColor]
  }
  const [r, g, b] = hexToRgbTuple(rule.color)
  return `38;2;${r};${g};${b}`
}

function bgSgrForRule(rule: TerminalHighlightRule): string | undefined {
  if (!rule.background || !HIGHLIGHT_HEX_COLOR_RE.test(rule.background)) {
    return undefined
  }
  const [r, g, b] = hexToRgbTuple(rule.background)
  return `48;2;${r};${g};${b}`
}

function compileRule(rule: TerminalHighlightRule): CompiledHighlightRule | null {
  if (!rule.enabled) return null
  if (!HIGHLIGHT_HEX_COLOR_RE.test(rule.color)) return null
  const check = validateHighlightPatternStatic(rule.pattern, rule.caseInsensitive)
  if (!check.valid) return null
  try {
    const regex = new RegExp(rule.pattern, rule.caseInsensitive ? 'gi' : 'g')
    return {
      id: rule.id,
      name: rule.name,
      regex,
      fgSgr: fgSgrForRule(rule),
      bgSgr: bgSgrForRule(rule),
      color: rule.color,
      ansiColor: rule.ansiColor,
      background: rule.background,
      bold: Boolean(rule.bold),
      underline: Boolean(rule.underline)
    }
  } catch {
    return null
  }
}

export function compileHighlightRules(
  profile: HighlightProfileId,
  customRules: readonly TerminalHighlightRule[],
  isPro: boolean
): CompiledHighlightRule[] {
  if (profile === 'off') {
    return []
  }
  if (!isPro && profile !== 'sysadmin') {
    return []
  }

  let source: TerminalHighlightRule[]
  if (!isPro) {
    source = [...BUILTIN_SYSADMIN_RULES]
  } else if (profile === 'sysadmin') {
    source = [...customRules, ...BUILTIN_SYSADMIN_RULES]
  } else if (profile === 'network') {
    source = [...customRules, ...BUILTIN_NETWORK_RULES]
  } else {
    source = [...customRules]
  }

  const compiled: CompiledHighlightRule[] = []
  for (const rule of source) {
    const c = compileRule(rule)
    if (c) compiled.push(c)
  }
  return compiled
}

interface MatchSpan {
  start: number
  end: number
  ruleIndex: number
  rule: CompiledHighlightRule
}

function findNonOverlappingMatches(line: string, rules: readonly CompiledHighlightRule[]): MatchSpan[] {
  if (!line || rules.length === 0) return []
  const accepted: MatchSpan[] = []

  for (let ruleIndex = 0; ruleIndex < rules.length; ruleIndex++) {
    const rule = rules[ruleIndex]
    const re = rule.regex
    re.lastIndex = 0
    let count = 0
    let match: RegExpExecArray | null
    while ((match = re.exec(line)) !== null) {
      if (match[0].length === 0) {
        re.lastIndex += 1
        continue
      }
      const start = match.index
      const end = start + match[0].length
      if (!accepted.some((s) => start < s.end && end > s.start)) {
        accepted.push({ start, end, ruleIndex, rule })
        if (accepted.length >= MAX_MATCHES_PER_LINE) {
          accepted.sort((a, b) => a.start - b.start)
          return accepted
        }
      }
      count += 1
      if (count >= MAX_MATCHES_PER_LINE) break
    }
  }

  accepted.sort((a, b) => a.start - b.start)
  return accepted
}

export function highlightLineSegments(
  line: string,
  rules: readonly CompiledHighlightRule[]
): HighlightPreviewSegment[] {
  if (!line) return []
  if (rules.length === 0 || line.length > MAX_HIGHLIGHT_LINE_LENGTH) {
    return [{ text: line }]
  }
  const matches = findNonOverlappingMatches(line, rules)
  if (matches.length === 0) {
    return [{ text: line }]
  }
  const segments: HighlightPreviewSegment[] = []
  let pos = 0
  for (const span of matches) {
    if (span.start > pos) {
      segments.push({ text: line.slice(pos, span.start) })
    }
    segments.push({ text: line.slice(span.start, span.end), rule: span.rule })
    pos = span.end
  }
  if (pos < line.length) {
    segments.push({ text: line.slice(pos) })
  }
  return segments
}

function wrapMatchWithSgr(text: string, rule: CompiledHighlightRule, sgr: SgrState): string {
  const openCodes: string[] = [rule.fgSgr]
  const closeCodes: string[] = ['39']
  if (rule.bgSgr && !sgr.bgActive) {
    openCodes.push(rule.bgSgr)
    closeCodes.push('49')
  }
  if (rule.bold && !sgr.boldActive) {
    openCodes.push('1')
    closeCodes.push('22')
  }
  if (rule.underline && !sgr.underlineActive) {
    openCodes.push('4')
    closeCodes.push('24')
  }
  return `\x1b[${openCodes.join(';')}m${text}\x1b[${closeCodes.join(';')}m`
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

export class TerminalSyntaxHighlighter {
  private rules: CompiledHighlightRule[] = []
  private vtState: VtState = 'ground'
  private csiBuf = ''
  private inAltScreen = false
  private lineLength = 0
  private pendingGround = ''
  private sgr: SgrState = {
    fgActive: false,
    bgActive: false,
    boldActive: false,
    underlineActive: false
  }

  setRules(rules: CompiledHighlightRule[]): void {
    this.rules = rules
  }

  hasRules(): boolean {
    return this.rules.length > 0
  }

  setAlternateScreen(active: boolean): void {
    this.inAltScreen = active
  }

  isAlternateScreen(): boolean {
    return this.inAltScreen
  }

  hasPending(): boolean {
    return this.pendingGround.length > 0
  }

  flush(): string {
    if (!this.pendingGround) return ''
    const buffered = this.pendingGround
    this.pendingGround = ''
    if (
      this.rules.length === 0 ||
      this.inAltScreen ||
      this.sgr.fgActive ||
      this.lineLength + buffered.length > MAX_HIGHLIGHT_LINE_LENGTH
    ) {
      this.lineLength += buffered.length
      return buffered
    }
    const out = this.highlightSingleLine(buffered)
    this.lineLength += buffered.length
    return out
  }

  reset(): void {
    this.vtState = 'ground'
    this.csiBuf = ''
    this.inAltScreen = false
    this.lineLength = 0
    this.pendingGround = ''
    this.sgr = {
      fgActive: false,
      bgActive: false,
      boldActive: false,
      underlineActive: false
    }
  }

  scanVtState(chunk: string): void {
    if (!chunk) return
    if (!chunk.includes('\x1b') && this.vtState === 'ground') {
      this.advanceLineLength(chunk)
      return
    }
    this.processChunk(chunk, false)
  }

  transform(chunk: string, options?: { flushTail?: boolean }): string {
    const flushTail = options?.flushTail === true
    if (!chunk) {
      return flushTail ? this.flush() : ''
    }
    if (this.rules.length === 0) {
      const prefix = this.pendingGround
      this.pendingGround = ''
      this.scanVtState(chunk)
      return prefix + chunk
    }
    if (this.inAltScreen && !chunk.includes('\x1b') && this.vtState === 'ground') {
      const prefix = this.pendingGround
      this.pendingGround = ''
      this.advanceLineLength(prefix + chunk)
      return prefix + chunk
    }
    if (!this.inAltScreen && this.vtState === 'ground' && !this.sgr.fgActive && !chunk.includes('\x1b')) {
      return this.highlightGroundRun(chunk, nowMs() + MAX_CHUNK_HIGHLIGHT_MS, !flushTail)
    }
    return this.processChunk(chunk, true, !flushTail)
  }

  private advanceLineLength(text: string): void {
    const lastLf = text.lastIndexOf('\n')
    const lastCr = text.lastIndexOf('\r')
    const lastBreak = Math.max(lastLf, lastCr)
    if (lastBreak === -1) {
      this.lineLength += text.length
    } else {
      this.lineLength = text.length - lastBreak - 1
    }
  }

  private highlightGroundRun(text: string, deadlineMs: number, holdTrailingLine = false): string {
    const combined = this.pendingGround ? this.pendingGround + text : text
    this.pendingGround = ''
    if (!combined) return combined
    let out = ''
    let start = 0
    let linesChecked = 0
    let timedOut = false

    for (let i = 0; i <= combined.length; i++) {
      const isEnd = i === combined.length
      const ch = isEnd ? '' : combined[i]
      const code = isEnd ? -1 : combined.charCodeAt(i)
      const isBreak = isEnd || ch === '\n' || ch === '\r' || (code < 0x20 && code !== 0x09) || code === 0x7f
      if (isBreak) {
        const segment = combined.slice(start, i)
        if (segment.length > 0) {
          if (
            isEnd &&
            holdTrailingLine &&
            !this.inAltScreen &&
            !this.sgr.fgActive &&
            !timedOut &&
            this.lineLength + segment.length <= MAX_HIGHLIGHT_LINE_LENGTH
          ) {
            this.pendingGround = segment
          } else {
            if (
              timedOut ||
              this.inAltScreen ||
              this.sgr.fgActive ||
              this.lineLength + segment.length > MAX_HIGHLIGHT_LINE_LENGTH
            ) {
              out += segment
            } else {
              out += this.highlightSingleLine(segment)
            }
            this.lineLength += segment.length
          }
        }
        if (!isEnd) {
          out += ch
          if (ch === '\n' || ch === '\r') {
            this.lineLength = 0
          }
        }
        start = i + 1
        linesChecked += 1
        if (!timedOut && linesChecked % 32 === 0 && nowMs() >= deadlineMs) {
          timedOut = true
        }
      }
    }
    return out
  }

  private highlightSingleLine(segment: string): string {
    const matches = findNonOverlappingMatches(segment, this.rules)
    if (matches.length === 0) {
      return segment
    }
    let out = ''
    let pos = 0
    for (const span of matches) {
      if (span.start > pos) {
        out += segment.slice(pos, span.start)
      }
      out += wrapMatchWithSgr(segment.slice(span.start, span.end), span.rule, this.sgr)
      pos = span.end
    }
    if (pos < segment.length) {
      out += segment.slice(pos)
    }
    return out
  }

  private processChunk(chunk: string, emitOutput: boolean, holdTrailingLine = false): string {
    const deadlineMs = emitOutput ? nowMs() + MAX_CHUNK_HIGHLIGHT_MS : 0
    let out = ''
    let groundStart = this.vtState === 'ground' ? 0 : -1
    let seqStart = this.vtState !== 'ground' ? 0 : -1

    for (let i = 0; i < chunk.length; i++) {
      const ch = chunk[i]
      const code = chunk.charCodeAt(i)

      if (code === 0x18 || code === 0x1a) {
        if (emitOutput && seqStart !== -1) {
          out += chunk.slice(seqStart, i + 1)
          seqStart = -1
        }
        this.vtState = 'ground'
        this.csiBuf = ''
        groundStart = i + 1
        continue
      }

      switch (this.vtState) {
        case 'ground':
          if (code === 0x1b) {
            const run = groundStart !== -1 && i > groundStart ? chunk.slice(groundStart, i) : ''
            if (run.length > 0 || this.pendingGround.length > 0) {
              if (emitOutput && !this.inAltScreen && !this.sgr.fgActive) {
                out += this.highlightGroundRun(run, deadlineMs, false)
              } else {
                const combined = this.pendingGround + run
                this.pendingGround = ''
                if (emitOutput) out += combined
                this.advanceLineLength(combined)
              }
            }
            groundStart = -1
            seqStart = i
            this.vtState = 'esc'
          }
          break

        case 'esc':
          if (ch === '[') {
            this.vtState = 'csi'
            this.csiBuf = ''
          } else if (ch === ']') {
            this.vtState = 'osc'
          } else if (ch === 'P' || ch === 'X' || ch === '^' || ch === '_') {
            this.vtState = 'string'
          } else if (code >= 0x20 && code <= 0x2f) {
            this.vtState = 'esc_inter'
          } else if (code >= 0x30 && code <= 0x7e) {
            if (emitOutput && seqStart !== -1) {
              out += chunk.slice(seqStart, i + 1)
            }
            seqStart = -1
            this.vtState = 'ground'
            groundStart = i + 1
          } else if (code === 0x1b) {
            if (emitOutput && seqStart !== -1) {
              out += chunk.slice(seqStart, i)
            }
            seqStart = i
            this.vtState = 'esc'
          }
          break

        case 'esc_inter':
          if (code >= 0x20 && code <= 0x2f) {
            break
          }
          if (code >= 0x30 && code <= 0x7e) {
            if (emitOutput && seqStart !== -1) {
              out += chunk.slice(seqStart, i + 1)
            }
            seqStart = -1
            this.vtState = 'ground'
            groundStart = i + 1
          } else if (code === 0x1b) {
            if (emitOutput && seqStart !== -1) {
              out += chunk.slice(seqStart, i)
            }
            seqStart = i
            this.vtState = 'esc'
          }
          break

        case 'csi':
          if (code >= 0x20 && code <= 0x3f) {
            if (this.csiBuf.length < 64) {
              this.csiBuf += ch
            }
          } else if (code >= 0x40 && code <= 0x7e) {
            this.dispatchCsi(this.csiBuf, ch)
            this.csiBuf = ''
            if (emitOutput && seqStart !== -1) {
              out += chunk.slice(seqStart, i + 1)
            }
            seqStart = -1
            this.vtState = 'ground'
            groundStart = i + 1
          } else if (code === 0x1b) {
            this.csiBuf = ''
            if (emitOutput && seqStart !== -1) {
              out += chunk.slice(seqStart, i)
            }
            seqStart = i
            this.vtState = 'esc'
          }
          break

        case 'osc':
          if (code === 0x07) {
            if (emitOutput && seqStart !== -1) {
              out += chunk.slice(seqStart, i + 1)
            }
            seqStart = -1
            this.vtState = 'ground'
            groundStart = i + 1
          } else if (code === 0x1b) {
            this.vtState = 'osc_esc'
          }
          break

        case 'osc_esc':
          if (ch === '\\' || code === 0x07) {
            if (emitOutput && seqStart !== -1) {
              out += chunk.slice(seqStart, i + 1)
            }
            seqStart = -1
            this.vtState = 'ground'
            groundStart = i + 1
          } else if (code === 0x1b) {
            this.vtState = 'osc_esc'
          } else {
            this.vtState = 'osc'
          }
          break

        case 'string':
          if (code === 0x1b) {
            this.vtState = 'string_esc'
          }
          break

        case 'string_esc':
          if (ch === '\\') {
            if (emitOutput && seqStart !== -1) {
              out += chunk.slice(seqStart, i + 1)
            }
            seqStart = -1
            this.vtState = 'ground'
            groundStart = i + 1
          } else if (code === 0x1b) {
            this.vtState = 'string_esc'
          } else {
            this.vtState = 'string'
          }
          break
      }
    }

    if (this.vtState === 'ground') {
      const run = groundStart !== -1 && groundStart < chunk.length ? chunk.slice(groundStart) : ''
      if (run.length > 0 || (this.pendingGround.length > 0 && !holdTrailingLine)) {
        if (emitOutput && !this.inAltScreen && !this.sgr.fgActive) {
          out += this.highlightGroundRun(run, deadlineMs, holdTrailingLine)
        } else {
          const combined = this.pendingGround + run
          this.pendingGround = ''
          if (emitOutput) out += combined
          this.advanceLineLength(combined)
        }
      }
    } else if (emitOutput && seqStart !== -1 && seqStart < chunk.length) {
      out += chunk.slice(seqStart)
    }

    return out
  }

  private dispatchCsi(params: string, finalChar: string): void {
    if ((finalChar === 'h' || finalChar === 'l') && params.startsWith('?')) {
      const nums = params.slice(1).split(';')
      if (nums.some((p) => p === '47' || p === '1047' || p === '1049')) {
        this.inAltScreen = finalChar === 'h'
        this.lineLength = 0
      }
      return
    }
    if (finalChar === 'm') {
      this.applySgr(params)
      return
    }
    if (finalChar === 'J' || finalChar === 'H' || finalChar === 'f') {
      this.lineLength = 0
    }
  }

  private applySgr(params: string): void {
    if (params === '' || params === '0') {
      this.sgr.fgActive = false
      this.sgr.bgActive = false
      this.sgr.boldActive = false
      this.sgr.underlineActive = false
      return
    }
    if (params.length > 0 && (params[0] < '0' || params[0] > '9') && params[0] !== ';') {
      return
    }
    const parts = params.split(';')
    for (let i = 0; i < parts.length; i++) {
      const code = parts[i] === '' ? 0 : Number.parseInt(parts[i], 10)
      if (!Number.isFinite(code)) continue
      if (code === 0) {
        this.sgr.fgActive = false
        this.sgr.bgActive = false
        this.sgr.boldActive = false
        this.sgr.underlineActive = false
      } else if (code === 1) {
        this.sgr.boldActive = true
      } else if (code === 22) {
        this.sgr.boldActive = false
      } else if (code === 4) {
        this.sgr.underlineActive = true
      } else if (code === 24) {
        this.sgr.underlineActive = false
      } else if ((code >= 30 && code <= 37) || (code >= 90 && code <= 97)) {
        this.sgr.fgActive = true
      } else if (code === 39) {
        this.sgr.fgActive = false
      } else if ((code >= 40 && code <= 47) || (code >= 100 && code <= 107)) {
        this.sgr.bgActive = true
      } else if (code === 49) {
        this.sgr.bgActive = false
      } else if (code === 38) {
        this.sgr.fgActive = true
        const mode = Number.parseInt(parts[i + 1] ?? '', 10)
        if (mode === 2) i += 4
        else if (mode === 5) i += 2
      } else if (code === 48) {
        this.sgr.bgActive = true
        const mode = Number.parseInt(parts[i + 1] ?? '', 10)
        if (mode === 2) i += 4
        else if (mode === 5) i += 2
      }
    }
  }
}
