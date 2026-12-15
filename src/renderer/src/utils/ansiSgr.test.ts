import { describe, expect, it } from 'vitest'
import { resolveTheme } from './terminalAppearance'
import { parseAnsiLine } from './ansiSgr'

const theme = resolveTheme('ferry', 'dark')

describe('parseAnsiLine', () => {
  it('parses 16-color, 256-color, and truecolor RGB ANSI SGR sequences', () => {
    const res = parseAnsiLine('\x1b[32mOK\x1b[0m \x1b[38;5;208mWARN\x1b[0m \x1b[38;2;10;20;30mRGB\x1b[0m', theme)
    expect(res.hasAnsi).toBe(true)
    expect(res.plainText).toBe('OK WARN RGB')
    expect(res.spans[0]).toEqual({ text: 'OK', fg: theme.green })
    expect(res.spans[2]).toEqual({ text: 'WARN', fg: 'rgb(255, 135, 0)' })
    expect(res.spans[4]).toEqual({ text: 'RGB', fg: 'rgb(10, 20, 30)' })
  })

  it('strips non-SGR control sequences without leaving artifacts', () => {
    const res = parseAnsiLine('hello\x1b[2K\r world', theme)
    expect(res.plainText).toBe('hello world')
  })

  it('tints only the detected level token when line has no ANSI and tintLevelToken is true', () => {
    const res = parseAnsiLine('2026-12-14 ERROR [App] failed', theme, { tintLevelToken: true })
    expect(res.hasAnsi).toBe(false)
    expect(res.spans).toEqual([
      { text: '2026-12-14 ' },
      { text: 'ERROR', fg: theme.red, bold: true },
      { text: ' [App] failed' }
    ])
  })

  it('keeps monochrome output when tintLevelToken is false', () => {
    const res = parseAnsiLine('2026-12-14 ERROR [App] failed', theme, { tintLevelToken: false })
    expect(res.spans).toEqual([{ text: '2026-12-14 ERROR [App] failed' }])
  })

  it('truncates oversized display lines and flags sidecar cap suffix', () => {
    const long = 'a'.repeat(500) + ' … [truncated]'
    const res = parseAnsiLine(long, theme, { maxDisplayChars: 100 })
    expect(res.visuallyTruncated).toBe(true)
    expect(res.sidecarCapped).toBe(true)
    expect(res.plainText).toHaveLength(100)
  })
})
