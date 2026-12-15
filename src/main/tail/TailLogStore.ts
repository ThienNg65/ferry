import type {
  TailClearResult,
  TailLineMarker,
  TailLogLevelFilter,
  TailMetaEvent,
  TailRangeResult,
  TailSearchRequest,
  TailSearchResult,
  TailSliceItem,
  TailSliceResult
} from '../../shared/contract'

export const DEFAULT_MAX_LOG_LINES = 100_000

const ANSI_SGR_RE = /\x1b\[[0-9;]*m/g
const NON_SGR_ESCAPE_RE = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[A-Za-z]|\r/g
const CONTINUATION_RE = /^(?:\s+at\s|\t|Caused by:|\s+\.\.\.\s+\d+\s+more|\s+File "|(?:\s{2,}\S))/
const ERROR_LEVEL_RE = /\b(?:ERROR|FATAL|SEVERE|CRITICAL|PANIC)\b/i
const WARN_LEVEL_RE = /\b(?:WARN|WARNING)\b/i
const MAX_RETURNED_OFFSETS = 20_000
const RECENT_LINES_LIMIT = 15

export function stripAnsiForSearch(value: string): string {
  return value.replace(ANSI_SGR_RE, '').replace(NON_SGR_ESCAPE_RE, '')
}

function matchesLevel(plain: string, levelFilter: TailLogLevelFilter): boolean {
  if (levelFilter === 'all') return true
  if (levelFilter === 'error') return ERROR_LEVEL_RE.test(plain)
  return ERROR_LEVEL_RE.test(plain) || WARN_LEVEL_RE.test(plain)
}

interface StreamBuffer {
  raw: string[]
  plain: string[]
  markers: Array<TailLineMarker | undefined>
  continuations: boolean[]
  seqStart: number
  nextSeq: number
  filteredIndices: number[]
}

export class TailLogStore {
  private readonly maxLines: number
  private readonly streams = new Map<string, StreamBuffer>()

  constructor(maxLines = DEFAULT_MAX_LOG_LINES) {
    this.maxLines = Math.max(10, Math.trunc(maxLines))
  }

  private ensureStream(tailId: string): StreamBuffer {
    let stream = this.streams.get(tailId)
    if (!stream) {
      stream = {
        raw: [],
        plain: [],
        markers: [],
        continuations: [],
        seqStart: 0,
        nextSeq: 0,
        filteredIndices: []
      }
      this.streams.set(tailId, stream)
    }
    return stream
  }

  append(tailId: string, lines: string[], marker?: TailLineMarker): TailMetaEvent {
    const stream = this.ensureStream(tailId)
    const added = lines.length
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i]
      const plain = stripAnsiForSearch(raw)
      const isCont = !marker && stream.raw.length > 0 && CONTINUATION_RE.test(plain)
      stream.raw.push(raw)
      stream.plain.push(plain)
      stream.markers.push(marker)
      stream.continuations.push(isCont)
      stream.nextSeq += 1
    }

    let dropped = 0
    if (stream.raw.length > this.maxLines) {
      dropped = stream.raw.length - this.maxLines
      stream.raw.splice(0, dropped)
      stream.plain.splice(0, dropped)
      stream.markers.splice(0, dropped)
      stream.continuations.splice(0, dropped)
      stream.seqStart += dropped
      if (stream.filteredIndices.length > 0) {
        const adjusted: number[] = []
        for (let i = 0; i < stream.filteredIndices.length; i++) {
          const nextIdx = stream.filteredIndices[i] - dropped
          if (nextIdx >= 0) adjusted.push(nextIdx)
        }
        stream.filteredIndices = adjusted
      }
    }

    const recentStart = Math.max(0, stream.plain.length - RECENT_LINES_LIMIT)
    return {
      tailId,
      total: stream.raw.length,
      seqStart: stream.seqStart,
      nextSeq: stream.nextSeq,
      added,
      dropped,
      recentLines: stream.plain.slice(recentStart)
    }
  }

  slice(tailId: string, startOffset: number, count: number, filtered = false): TailSliceResult {
    const stream = this.streams.get(tailId)
    if (!stream) {
      return { total: 0, filteredTotal: 0, seqStart: 0, nextSeq: 0, items: [] }
    }
    const safeCount = Math.max(0, Math.min(2000, Math.trunc(count)))
    const safeStart = Math.max(0, Math.trunc(startOffset))
    const items: TailSliceItem[] = []

    if (filtered) {
      const indices = stream.filteredIndices
      const end = Math.min(indices.length, safeStart + safeCount)
      for (let i = safeStart; i < end; i++) {
        const idx = indices[i]
        items.push({
          seq: stream.seqStart + idx,
          raw: stream.raw[idx],
          marker: stream.markers[idx],
          isContinuation: stream.continuations[idx]
        })
      }
      return {
        total: stream.raw.length,
        filteredTotal: indices.length,
        seqStart: stream.seqStart,
        nextSeq: stream.nextSeq,
        items
      }
    }

    const end = Math.min(stream.raw.length, safeStart + safeCount)
    for (let i = safeStart; i < end; i++) {
      items.push({
        seq: stream.seqStart + i,
        raw: stream.raw[i],
        marker: stream.markers[i],
        isContinuation: stream.continuations[i]
      })
    }
    return {
      total: stream.raw.length,
      filteredTotal: stream.filteredIndices.length,
      seqStart: stream.seqStart,
      nextSeq: stream.nextSeq,
      items
    }
  }

  search(req: TailSearchRequest): TailSearchResult {
    const stream = this.streams.get(req.tailId)
    if (!stream) {
      return {
        searchGen: req.searchGen,
        matchCount: 0,
        filteredCount: 0,
        matchOffsets: []
      }
    }

    let regex: RegExp | null = null
    const hasQuery = req.query.length > 0
    if (hasQuery && req.isRegex) {
      try {
        regex = new RegExp(req.query, req.caseSensitive ? '' : 'i')
      } catch (err) {
        stream.filteredIndices = []
        return {
          searchGen: req.searchGen,
          matchCount: 0,
          filteredCount: 0,
          matchOffsets: [],
          regexError: err instanceof Error ? err.message : 'Invalid regular expression'
        }
      }
    }

    const needle = hasQuery && !req.isRegex ? (req.caseSensitive ? req.query : req.query.toLowerCase()) : ''
    const hasLevel = req.levelFilter !== 'all'
    const filterActive = req.grepMode || hasLevel
    const filteredIndices: number[] = []
    const matchOffsets: number[] = []
    let matchCount = 0
    let lastAnchorMatched = false

    for (let i = 0; i < stream.plain.length; i++) {
      const text = stream.plain[i]
      const isCont = stream.continuations[i]

      if (isCont && filterActive) {
        if (lastAnchorMatched) {
          filteredIndices.push(i)
        }
        if (hasQuery) {
          const textMatched = regex
            ? regex.test(text)
            : (req.caseSensitive ? text : text.toLowerCase()).includes(needle)
          if (textMatched) {
            matchCount += 1
            if (matchOffsets.length < MAX_RETURNED_OFFSETS) {
              matchOffsets.push(req.grepMode ? filteredIndices.length - 1 : i)
            }
          }
        }
        continue
      }

      const levelMatched = matchesLevel(text, req.levelFilter)
      const textMatched = !hasQuery
        ? true
        : regex
          ? regex.test(text)
          : (req.caseSensitive ? text : text.toLowerCase()).includes(needle)

      lastAnchorMatched = levelMatched && textMatched
      if (filterActive && lastAnchorMatched) {
        filteredIndices.push(i)
      }
      if ((hasQuery || hasLevel) && lastAnchorMatched) {
        matchCount += 1
        if (matchOffsets.length < MAX_RETURNED_OFFSETS) {
          matchOffsets.push(req.grepMode ? filteredIndices.length - 1 : i)
        }
      }
    }

    stream.filteredIndices = filterActive ? filteredIndices : []
    return {
      searchGen: req.searchGen,
      matchCount,
      filteredCount: stream.filteredIndices.length,
      matchOffsets
    }
  }

  getRange(tailId: string, startSeq: number, endSeq: number, stripAnsi = true): TailRangeResult {
    const stream = this.streams.get(tailId)
    if (!stream || stream.raw.length === 0) {
      return { text: '', lineCount: 0 }
    }
    const lo = Math.max(stream.seqStart, Math.min(startSeq, endSeq))
    const hi = Math.min(stream.nextSeq - 1, Math.max(startSeq, endSeq))
    if (hi < lo) {
      return { text: '', lineCount: 0 }
    }
    const startIdx = lo - stream.seqStart
    const endIdx = hi - stream.seqStart
    const source = stripAnsi ? stream.plain : stream.raw
    const out = source.slice(startIdx, endIdx + 1)
    return { text: out.join('\n'), lineCount: out.length }
  }

  clear(tailId: string): TailClearResult {
    const stream = this.streams.get(tailId)
    if (!stream) {
      return { seqStart: 0, nextSeq: 0 }
    }
    stream.raw = []
    stream.plain = []
    stream.markers = []
    stream.continuations = []
    stream.filteredIndices = []
    stream.seqStart = stream.nextSeq
    return { seqStart: stream.seqStart, nextSeq: stream.nextSeq }
  }

  delete(tailId: string): void {
    this.streams.delete(tailId)
  }

  getStats(tailId: string): { total: number; seqStart: number; nextSeq: number } | null {
    const stream = this.streams.get(tailId)
    if (!stream) return null
    return { total: stream.raw.length, seqStart: stream.seqStart, nextSeq: stream.nextSeq }
  }
}
