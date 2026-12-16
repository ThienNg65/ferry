import { splitByKeywords } from './keywordHighlight'

export type LogLevel = 'error' | 'warn' | 'info' | 'debug' | 'default'

export interface LogLevelStyles {
  borderClass: string
  bgClass: string
  textClass: string
  badgeClass: string
  badgeText: string
}

export interface LineMatchChunk {
  text: string
  isMatch: boolean
  isActiveMatch: boolean
}

const TIMESTAMP_REGEX =
  /^(\[?(?:\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}(?:[.,]\d+)?|\d{2}\/(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\/\d{4}:\d{2}:\d{2}:\d{2}(?:\s+[+-]\d{4})?|\d{2}:\d{2}:\d{2}(?:[.,]\d+)?)\]?)\s*/i

/**
 * Extracts a leading timestamp from a log line if present.
 */
export function parseTimestampPrefix(line: string): { timestamp: string | null; rest: string } {
  const match = TIMESTAMP_REGEX.exec(line)
  if (match) {
    return {
      timestamp: match[1],
      rest: line.slice(match[0].length)
    }
  }
  return {
    timestamp: null,
    rest: line
  }
}

const LEADING_ERROR_REGEX = /^\[?(?:FATAL|CRITICAL|CRIT|EMERG|EMERGENCY|ERROR|ERR|SEVERE)\]?(?:\b|\]|:)/i
const LEADING_WARN_REGEX = /^\[?(?:WARN|WARNING|WRN)\]?(?:\b|\]|:)/i
const LEADING_INFO_REGEX = /^\[?(?:INFO|INF|NOTICE)\]?(?:\b|\]|:)/i
const LEADING_DEBUG_REGEX = /^\[?(?:DEBUG|DBG|TRACE|TRC|VERBOSE|FINE|FINER|FINEST)\]?(?:\b|\]|:)/i

const ERROR_REGEX =
  /(?:^|\s|\[)(?:FATAL|CRITICAL|CRIT|EMERG|EMERGENCY|ERROR|ERR|SEVERE|EXCEPTION|FAILED|FAIL)(?:\b|\]|:)/i
const ERROR_STRUCTURED_REGEX = /(?:^|\s)level=["']?(?:fatal|error|err|critical)["']?/i
const ERROR_JSON_REGEX = /"level"\s*:\s*(?:"(?:fatal|error|err|critical)"|50|60)/i
const ERROR_JSON_KEY_REGEX = /^\s*\{\s*"error"\s*:/
const ERROR_STACK_REGEX =
  /^\s*(?:at\s+[\w$./]+|Caused by:|Traceback \(most recent call last\):|File\s+".*",\s+line\s+\d+|[A-Za-z0-9_.]*(?:Error|Exception):)/

const WARN_REGEX = /(?:^|\s|\[)(?:WARN|WARNING|WRN)(?:\b|\]|:)/i
const WARN_STRUCTURED_REGEX = /(?:^|\s)level=["']?(?:warn|warning)["']?/i
const WARN_JSON_REGEX = /"level"\s*:\s*(?:"(?:warn|warning)"|40)/i
const NOTICE_PREFIX_REGEX = /^⚠\s/

const INFO_REGEX = /(?:^|\s|\[)(?:INFO|INF|NOTICE)(?:\b|\]|:)/i
const INFO_STRUCTURED_REGEX = /(?:^|\s)level=["']?(?:info|notice)["']?/i
const INFO_JSON_REGEX = /"level"\s*:\s*(?:"(?:info|notice)"|30)/i

const DEBUG_REGEX = /(?:^|\s|\[)(?:DEBUG|DBG|TRACE|TRC|VERBOSE|FINE|FINER|FINEST)(?:\b|\]|:)/i
const DEBUG_STRUCTURED_REGEX = /(?:^|\s)level=["']?(?:debug|trace|verbose)["']?/i
const DEBUG_JSON_REGEX = /"level"\s*:\s*(?:"(?:debug|trace|verbose)"|10|20)/i

/**
 * Classifies a raw log line into a LogLevel.
 * Authoritative level tokens (structured fields, JSON level, or leading token after timestamp)
 * take precedence over heuristic keywords in the message body.
 */
export function parseLogLevel(line: string): LogLevel {
  // 1. Authoritative structured / JSON level fields
  if (ERROR_STRUCTURED_REGEX.test(line) || ERROR_JSON_REGEX.test(line)) return 'error'
  if (WARN_STRUCTURED_REGEX.test(line) || WARN_JSON_REGEX.test(line) || NOTICE_PREFIX_REGEX.test(line)) return 'warn'
  if (DEBUG_STRUCTURED_REGEX.test(line) || DEBUG_JSON_REGEX.test(line)) return 'debug'
  if (INFO_STRUCTURED_REGEX.test(line) || INFO_JSON_REGEX.test(line)) return 'info'

  // 2. Authoritative leading level token after optional timestamp (e.g. "2026-11-13 07:05:16,436 WARN ...")
  const { rest } = parseTimestampPrefix(line)
  if (LEADING_ERROR_REGEX.test(rest)) return 'error'
  if (LEADING_WARN_REGEX.test(rest)) return 'warn'
  if (LEADING_DEBUG_REGEX.test(rest)) return 'debug'
  if (LEADING_INFO_REGEX.test(rest)) return 'info'

  // 3. JSON error payload without an explicit "level" field
  if (ERROR_JSON_KEY_REGEX.test(line)) return 'error'
  if (line.trimStart().startsWith('{')) return 'default'

  // 4. Fallback heuristics for unstructured lines and stack traces
  if (ERROR_REGEX.test(line) || ERROR_STACK_REGEX.test(line)) return 'error'
  if (WARN_REGEX.test(line)) return 'warn'
  if (DEBUG_REGEX.test(line)) return 'debug'
  if (INFO_REGEX.test(line)) return 'info'
  return 'default'
}

/**
 * Returns Tailwind CSS styling classes associated with a LogLevel.
 * All colors tuned for WCAG 2.2 AA (>= 4.5:1) contrast against light & dark backgrounds.
 */
export function getLogLevelStyles(level: LogLevel): LogLevelStyles {
  switch (level) {
    case 'error':
      return {
        borderClass: 'border-l-2 border-error-500 dark:border-error-400',
        bgClass: 'bg-error/10 dark:bg-error/15',
        textClass: 'text-error-700 dark:text-error-300 font-medium',
        badgeClass: 'bg-error/15 text-error-700 dark:text-error-300 ring-1 ring-error/25 font-bold',
        badgeText: 'ERR'
      }
    case 'warn':
      return {
        borderClass: 'border-l-2 border-warning-500 dark:border-warning-400',
        bgClass: '',
        textClass: 'text-warning-800 dark:text-warning-300',
        badgeClass: 'bg-warning/15 text-warning-800 dark:text-warning-300 ring-1 ring-warning/25 font-bold',
        badgeText: 'WRN'
      }
    case 'info':
      return {
        borderClass: 'border-l-2 border-transparent',
        bgClass: '',
        textClass: 'text-default',
        badgeClass: 'bg-info/15 text-info-700 dark:text-info-300 ring-1 ring-info/25 font-medium',
        badgeText: 'INF'
      }
    case 'debug':
      return {
        borderClass: 'border-l-2 border-transparent',
        bgClass: '',
        textClass: 'text-muted font-normal',
        badgeClass: 'bg-muted text-muted ring-1 ring-default font-medium',
        badgeText: 'DBG'
      }
    default:
      return {
        borderClass: 'border-l-2 border-transparent',
        bgClass: '',
        textClass: 'text-default',
        badgeClass: '',
        badgeText: ''
      }
  }
}

/**
 * Splits a line into chunks of matching and non-matching text based on a search RegExp.
 * Distinguishes whether a match is the globally active match.
 */
const MAX_REGEX_LENGTH = 256

/**
 * Linear-time check for nested quantifiers or repeated alternations (e.g. `(a+)+`, `((a)+)+`, `(a|b){2,}`)
 * that can trigger catastrophic backtracking, while allowing bounded groups like `(\d{1,3}\.){3}`.
 */
function hasNestedQuantifier(pattern: string): boolean {
  interface Frame {
    hasUnboundedInner: boolean
    hasAlternation: boolean
  }
  const stack: Frame[] = [{ hasUnboundedInner: false, hasAlternation: false }]
  let inCharClass = false
  let lastTokenUnbounded = false

  const readQuantifier = (idx: number): { end: number; isRepeat: boolean; isUnbounded: boolean } => {
    const ch = pattern[idx]
    if (ch === '+' || ch === '*') {
      const lazy = pattern[idx + 1] === '?' || pattern[idx + 1] === '+'
      return { end: idx + (lazy ? 1 : 0), isRepeat: true, isUnbounded: true }
    }
    if (ch === '?') {
      const lazy = pattern[idx + 1] === '?' || pattern[idx + 1] === '+'
      return { end: idx + (lazy ? 1 : 0), isRepeat: true, isUnbounded: false }
    }
    if (ch === '{') {
      const m = /^\{\d+(?:,(\d*))?\}/.exec(pattern.slice(idx))
      if (m) {
        const end = idx + m[0].length - 1
        const lazy = pattern[end + 1] === '?' || pattern[end + 1] === '+'
        const isUnbounded = m[1] === ''
        return { end: end + (lazy ? 1 : 0), isRepeat: true, isUnbounded }
      }
    }
    return { end: idx - 1, isRepeat: false, isUnbounded: false }
  }

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]
    if (ch === '\\') {
      i++
      lastTokenUnbounded = false
      continue
    }
    if (inCharClass) {
      if (ch === ']') {
        inCharClass = false
        lastTokenUnbounded = false
      }
      continue
    }
    if (ch === '[') {
      inCharClass = true
      lastTokenUnbounded = false
      continue
    }
    if (ch === '(') {
      stack.push({ hasUnboundedInner: false, hasAlternation: false })
      lastTokenUnbounded = false
      continue
    }
    if (ch === ')') {
      const frame = stack.length > 1 ? stack.pop()! : null
      const q = readQuantifier(i + 1)
      if (q.isRepeat) {
        i = q.end
      }
      if (frame) {
        if ((frame.hasUnboundedInner && q.isRepeat) || (frame.hasAlternation && q.isRepeat)) {
          return true
        }
        const parent = stack[stack.length - 1]
        if (frame.hasUnboundedInner || q.isUnbounded) {
          parent.hasUnboundedInner = true
        }
      }
      lastTokenUnbounded = q.isUnbounded
      continue
    }
    if (ch === '|') {
      stack[stack.length - 1].hasAlternation = true
      lastTokenUnbounded = false
      continue
    }
    if (ch === '+' || ch === '*' || ch === '{') {
      const q = readQuantifier(i)
      if (q.isRepeat) {
        i = q.end
        if (q.isUnbounded) {
          if (lastTokenUnbounded) return true
          stack[stack.length - 1].hasUnboundedInner = true
        }
        lastTokenUnbounded = q.isUnbounded
        continue
      }
    }
    lastTokenUnbounded = false
  }
  return false
}

/** Builds a search RegExp safely, rejecting overly long or nested-quantifier ReDoS patterns. */
export function buildSafeSearchRegex(
  query: string,
  isRegex: boolean,
  caseSensitive: boolean
): { regex: RegExp | null; error: string | null } {
  if (!query) {
    return { regex: null, error: null }
  }
  if (isRegex) {
    if (query.length > MAX_REGEX_LENGTH) {
      return { regex: null, error: `Regex exceeds ${MAX_REGEX_LENGTH} character limit` }
    }
    if (hasNestedQuantifier(query)) {
      return { regex: null, error: 'Unsafe nested quantifier in regex' }
    }
  }
  try {
    const pattern = isRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return { regex: new RegExp(pattern, caseSensitive ? 'g' : 'gi'), error: null }
  } catch (e) {
    return { regex: null, error: e instanceof Error ? e.message : 'Invalid regex' }
  }
}

export const MAX_REGEX_LINE_LENGTH = 16_384
export const MAX_MATCHES_PER_LINE = 200

export function splitLineMatches(
  line: string,
  regex: RegExp | null,
  lineGlobalMatchStart = -1,
  activeGlobalMatchIndex = -1
): LineMatchChunk[] {
  if (!regex || !line || line.length > MAX_REGEX_LINE_LENGTH) {
    return [{ text: line, isMatch: false, isActiveMatch: false }]
  }

  // Clone regex with 'g' flag to ensure global iteration without altering original
  let flags = regex.flags
  if (!flags.includes('g')) {
    flags += 'g'
  }
  const re = new RegExp(regex.source, flags)

  const chunks: LineMatchChunk[] = []
  let lastIndex = 0
  let matchCount = 0
  let match: RegExpExecArray | null

  while (matchCount < MAX_MATCHES_PER_LINE && (match = re.exec(line)) !== null) {
    // Avoid infinite loops with zero-length matches
    if (match[0].length === 0) {
      re.lastIndex++
      continue
    }

    if (match.index > lastIndex) {
      chunks.push({
        text: line.slice(lastIndex, match.index),
        isMatch: false,
        isActiveMatch: false
      })
    }

    const currentMatchIndex = lineGlobalMatchStart + matchCount
    const isActive = lineGlobalMatchStart >= 0 && currentMatchIndex === activeGlobalMatchIndex

    chunks.push({
      text: match[0],
      isMatch: true,
      isActiveMatch: isActive
    })

    matchCount++
    lastIndex = match.index + match[0].length
  }

  if (lastIndex < line.length) {
    chunks.push({
      text: line.slice(lastIndex),
      isMatch: false,
      isActiveMatch: false
    })
  }

  return chunks.length > 0 ? chunks : [{ text: line, isMatch: false, isActiveMatch: false }]
}

export interface ExtractedJsonPayload {
  prefix: string
  data: unknown
  rawJson: string
}

const MAX_JSON_LINE_LENGTH = 65_536
const MAX_JSON_CANDIDATES = 8

/**
 * Detects and parses a JSON object/array payload at the start of a line or as a trailing suffix.
 */
export function extractJsonPayload(line: string): ExtractedJsonPayload | null {
  if (!line || line.length > MAX_JSON_LINE_LENGTH) return null
  const trimmed = line.trimEnd()
  if (!trimmed) return null

  const candidates: number[] = []
  let searchFrom = 0
  while (candidates.length < MAX_JSON_CANDIDATES) {
    const braceIdx = trimmed.indexOf('{', searchFrom)
    if (braceIdx === -1) break
    candidates.push(braceIdx)
    searchFrom = braceIdx + 1
  }

  const bracketIdx = trimmed.indexOf('[')
  // Only treat '[' as JSON array if it's at the start (after optional whitespace) or follows ': ' / '= '
  if (
    bracketIdx !== -1 &&
    (trimmed.slice(0, bracketIdx).trim() === '' || /[:=]\s*$/.test(trimmed.slice(0, bracketIdx)))
  ) {
    candidates.push(bracketIdx)
  }
  candidates.sort((a, b) => a - b)

  for (const idx of candidates.slice(0, MAX_JSON_CANDIDATES)) {
    const rawJson = trimmed.slice(idx)
    if (rawJson.length < 2) continue
    try {
      const data: unknown = JSON.parse(rawJson)
      if (data !== null && typeof data === 'object') {
        return {
          prefix: trimmed.slice(0, idx).trimEnd(),
          data,
          rawJson
        }
      }
    } catch {
      // Not valid JSON from this index; try next candidate
    }
  }
  return null
}

export interface LogTextToken {
  text: string
  isMatch: boolean
  isActiveMatch: boolean
  keywordGroup: number | null
  /** Set on the raw leading [LEVEL] token, which the badge already shows. */
  dim?: boolean
}

export interface TokenizedLogLine {
  timestamp: string | null
  timestampTokens: LogTextToken[]
  restTokens: LogTextToken[]
}

interface MatchRange {
  start: number
  end: number
  isActive: boolean
}

function findMatchRanges(
  line: string,
  regex: RegExp | null,
  lineGlobalMatchStart: number,
  activeGlobalMatchIndex: number
): MatchRange[] {
  if (!regex || !line || line.length > MAX_REGEX_LINE_LENGTH) return []
  const flags = regex.flags.includes('g') ? regex.flags : `${regex.flags}g`
  const re = new RegExp(regex.source, flags)
  const ranges: MatchRange[] = []
  let matchCount = 0
  let match: RegExpExecArray | null
  while (matchCount < MAX_MATCHES_PER_LINE && (match = re.exec(line)) !== null) {
    if (match[0].length === 0) {
      re.lastIndex++
      continue
    }
    ranges.push({
      start: match.index,
      end: match.index + match[0].length,
      isActive: lineGlobalMatchStart >= 0 && lineGlobalMatchStart + matchCount === activeGlobalMatchIndex
    })
    matchCount++
  }
  return ranges
}

function tokenizeSlice(
  line: string,
  sliceStart: number,
  sliceEnd: number,
  ranges: MatchRange[],
  keywordRegex: RegExp | null
): LogTextToken[] {
  if (sliceEnd <= sliceStart) return []
  const tokens: LogTextToken[] = []
  let cursor = sliceStart

  const pushPlain = (text: string): void => {
    if (!text) return
    for (const kw of splitByKeywords(text, keywordRegex)) {
      tokens.push({
        text: kw.text,
        isMatch: false,
        isActiveMatch: false,
        keywordGroup: kw.group
      })
    }
  }

  for (const r of ranges) {
    if (r.end <= cursor) continue
    if (r.start >= sliceEnd) break
    const matchStart = Math.max(r.start, cursor)
    const matchEnd = Math.min(r.end, sliceEnd)
    if (matchStart > cursor) {
      pushPlain(line.slice(cursor, matchStart))
    }
    tokens.push({
      text: line.slice(matchStart, matchEnd),
      isMatch: true,
      isActiveMatch: r.isActive,
      keywordGroup: null
    })
    cursor = matchEnd
  }

  if (cursor < sliceEnd) {
    pushPlain(line.slice(cursor, sliceEnd))
  }
  return tokens
}

const TIME_OF_DAY_REGEX = /(?<!\d)\d{2}:\d{2}:\d{2}(?:[.,]\d+)?/
const LEVEL_TOKEN_REGEX =
  /^\[?(?:FATAL|CRITICAL|CRIT|EMERG|EMERGENCY|ERROR|ERR|SEVERE|WARN|WARNING|WRN|INFO|INF|NOTICE|DEBUG|DBG|TRACE|TRC|VERBOSE|FINE|FINER|FINEST)(?:\]|:|(?=\s|$))\]?:?/i

/** The time of day of a timestamp ("03:32:05.000"); the full value belongs in a tooltip. */
export function formatLogTime(timestamp: string): string {
  return TIME_OF_DAY_REGEX.exec(timestamp)?.[0] ?? timestamp
}

/** The day of a timestamp, used to place a date divider where it changes; null for time-only timestamps. */
export function logDateKey(timestamp: string): string | null {
  const iso = /(\d{4}-\d{2}-\d{2})[T ]/.exec(timestamp)
  if (iso) return iso[1]
  const clf = /(\d{2}\/[A-Za-z]{3}\/\d{4}):/.exec(timestamp)
  if (clf) return clf[1]
  const syslog = /^\[?([A-Za-z]{3})\s+(\d{1,2})\s/.exec(timestamp)
  return syslog ? `${syslog[1]} ${syslog[2]}` : null
}

/** Length of a leading level token ("[WARN]", "ERROR:") in a message, or 0. */
export function leadingLevelTokenLength(rest: string): number {
  return LEVEL_TOKEN_REGEX.exec(rest)?.[0].length ?? 0
}

const SOURCE_REGEX = /^([A-Za-z0-9_.\-/]{2,40}):\s+/
const LEVEL_WORD_REGEX = /^(?:fatal|critical|error|exception|warn|warning|info|notice|debug|trace)$/i

/**
 * Tokens for the timestamp shown on a row: the time of day only, unless a search match sits outside that span
 * (e.g. searching "2026-12-01"), in which case the full timestamp is shown so the match stays visible.
 */
export function timestampDisplayTokens(tokens: LogTextToken[], timestamp: string): LogTextToken[] {
  const time = formatLogTime(timestamp)
  const start = timestamp.indexOf(time)
  const end = start + time.length
  let offset = 0
  for (const t of tokens) {
    const outside = offset < start || offset + t.text.length > end
    if (t.isMatch && outside) return tokens
    offset += t.text.length
  }
  return clipTokens(tokens, start, end)
}

/** The message of a log line without its timestamp and level token, plus its "source:" prefix when it has one. */
export function extractLogSource(line: string): { source: string | null; message: string } {
  let rest = parseTimestampPrefix(line).rest
  rest = rest.slice(leadingLevelTokenLength(rest)).trimStart()
  const m = SOURCE_REGEX.exec(rest)
  if (m && !LEVEL_WORD_REGEX.test(m[1])) return { source: m[1], message: rest.slice(m[0].length) }
  return { source: null, message: rest }
}

/** Clips tokens to the character range [from, to) of their concatenated text, splitting tokens at the edges. */
export function clipTokens(tokens: LogTextToken[], from: number, to: number): LogTextToken[] {
  const out: LogTextToken[] = []
  let offset = 0
  for (const t of tokens) {
    const start = Math.max(from - offset, 0)
    const end = Math.min(to - offset, t.text.length)
    if (end > start) out.push({ ...t, text: t.text.slice(start, end) })
    offset += t.text.length
  }
  return out
}

/**
 * Tokenizes a log line into timestamp and body tokens, composing search matches and keyword highlights.
 */
export function tokenizeLogLine(
  line: string,
  searchRegex: RegExp | null,
  keywordRegex: RegExp | null,
  lineGlobalMatchStart = -1,
  activeGlobalMatchIndex = -1,
  raw = false
): TokenizedLogLine {
  const ranges = findMatchRanges(line, searchRegex, lineGlobalMatchStart, activeGlobalMatchIndex)
  if (raw) {
    return {
      timestamp: null,
      timestampTokens: [],
      restTokens: tokenizeSlice(line, 0, line.length, ranges, keywordRegex)
    }
  }
  const { timestamp, rest } = parseTimestampPrefix(line)
  const tsEnd = timestamp ? line.indexOf(timestamp) + timestamp.length : 0
  const restStart = line.length - rest.length

  const restTokens = tokenizeSlice(line, restStart, line.length, ranges, keywordRegex)
  const levelLen = leadingLevelTokenLength(rest)

  return {
    timestamp,
    timestampTokens: timestamp ? tokenizeSlice(line, 0, tsEnd, ranges, null) : [],
    restTokens: levelLen
      ? [...clipTokens(restTokens, 0, levelLen).map((t) => ({ ...t, dim: true })), ...clipTokens(restTokens, levelLen, Infinity)]
      : restTokens
  }
}
