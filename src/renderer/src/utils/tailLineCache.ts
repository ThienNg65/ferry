import { parseLogLevel, type LogLevel } from './logParser'

export interface ParsedTailLine {
  /** Stable across rolling-buffer evictions; safe as a virtualizer row key. */
  sequence: number
  text: string
  level: LogLevel
}

export interface TailLineCache {
  lines: readonly string[]
  dropped: number
  rawFormat: boolean
  items: ParsedTailLine[]
}

/**
 * Parse only newly appended lines. Existing classifications survive buffer updates,
 * while evicted lines are sliced without cloning retained entries.
 * A clear/reset, format mode change, or unexpected replacement falls back to a full rebuild.
 */
export function reconcileTailLines(
  lines: readonly string[],
  dropped: number,
  previous: TailLineCache | null,
  rawFormat = false
): TailLineCache {
  if (previous && previous.rawFormat === rawFormat && dropped >= previous.dropped) {
    const evicted = dropped - previous.dropped
    const retainedCount = previous.items.length - evicted
    const appendCount = lines.length - retainedCount
    const samePrefix =
      retainedCount === 0 ||
      (previous.lines[evicted] === lines[0] &&
        previous.lines[previous.lines.length - 1] === lines[retainedCount - 1])

    if (retainedCount >= 0 && appendCount >= 0 && samePrefix) {
      const retained = evicted === 0 ? previous.items : previous.items.slice(evicted)
      const appended = lines.slice(retainedCount).map((text, index) => ({
        sequence: dropped + retainedCount + index,
        text,
        level: rawFormat ? 'default' : parseLogLevel(text)
      }))
      return { lines, dropped, rawFormat, items: retained.concat(appended) }
    }
  }

  return {
    lines,
    dropped,
    rawFormat,
    items: lines.map((text, index) => ({
      sequence: dropped + index,
      text,
      level: rawFormat ? 'default' : parseLogLevel(text)
    }))
  }
}
