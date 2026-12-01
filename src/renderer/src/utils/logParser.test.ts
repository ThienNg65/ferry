import { describe, expect, it } from 'vitest'
import {
  buildSafeSearchRegex,
  extractJsonPayload,
  clipTokens,
  extractLogSource,
  formatLogTime,
  getLogLevelStyles,
  leadingLevelTokenLength,
  logDateKey,
  timestampDisplayTokens,
  parseLogLevel,
  parseTimestampPrefix,
  splitLineMatches,
  tokenizeLogLine
} from './logParser'

describe('parseTimestampPrefix', () => {
  it('extracts ISO 8601 timestamps', () => {
    const res = parseTimestampPrefix('2026-11-09 18:38:49.123 [INFO] worker started')
    expect(res.timestamp).toBe('2026-11-09 18:38:49.123')
    expect(res.rest).toBe('[INFO] worker started')
  })

  it('extracts bracketed ISO timestamps', () => {
    const res = parseTimestampPrefix('[2026-11-09T18:38:49Z] error occurred')
    expect(res.timestamp).toBe('[2026-11-09T18:38:49Z]')
    expect(res.rest).toBe('error occurred')
  })

  it('extracts syslog-style timestamps', () => {
    const res = parseTimestampPrefix('Nov  9 18:38:49 myserver kernel: eth0 up')
    expect(res.timestamp).toBe('Nov  9 18:38:49')
    expect(res.rest).toBe('myserver kernel: eth0 up')
  })

  it('extracts time-only prefixes', () => {
    const res = parseTimestampPrefix('18:38:49.102 task done')
    expect(res.timestamp).toBe('18:38:49.102')
    expect(res.rest).toBe('task done')
  })

  it('returns null timestamp when no timestamp prefix exists', () => {
    const res = parseTimestampPrefix('hello world without time')
    expect(res.timestamp).toBeNull()
    expect(res.rest).toBe('hello world without time')
  })
})

describe('parseLogLevel', () => {
  it('detects standard bracketed log levels', () => {
    expect(parseLogLevel('[ERROR] Something failed')).toBe('error')
    expect(parseLogLevel('[WARN] Memory high')).toBe('warn')
    expect(parseLogLevel('[INFO] Server started')).toBe('info')
    expect(parseLogLevel('[DEBUG] Payload dump')).toBe('debug')
  })

  it('detects colon-separated and plain log levels', () => {
    expect(parseLogLevel('ERROR: unable to connect to db')).toBe('error')
    expect(parseLogLevel('WARNING: deprecated API called')).toBe('warn')
    expect(parseLogLevel('INFO: worker 2 spawned')).toBe('info')
    expect(parseLogLevel('DEBUG: cache miss key=123')).toBe('debug')
  })

  it('detects structured log lines with key=value', () => {
    expect(parseLogLevel('time=123 level=error msg="failed"')).toBe('error')
    expect(parseLogLevel('time=123 level=warn msg="slow"')).toBe('warn')
    expect(parseLogLevel('time=123 level=info msg="ok"')).toBe('info')
    expect(parseLogLevel('time=123 level=debug msg="verbose"')).toBe('debug')
  })

  it('detects JSON formatted log lines', () => {
    expect(parseLogLevel('{"level":"error","message":"disk full"}')).toBe('error')
    expect(parseLogLevel('{"level": 50, "msg": "fatal crash"}')).toBe('error')
    expect(parseLogLevel('{"level":"warn","message":"rate limit"}')).toBe('warn')
    expect(parseLogLevel('{"level": 40, "msg": "slow query"}')).toBe('warn')
    expect(parseLogLevel('{"level":"info","message":"request received"}')).toBe('info')
    expect(parseLogLevel('{"level":"debug","message":"parsing headers"}')).toBe('debug')
  })

  it('detects stack traces and exceptions as error', () => {
    expect(parseLogLevel('  at Object.<anonymous> (/app/index.js:12:3)')).toBe('error')
    expect(parseLogLevel('\tat com.example.service.User.login(User.java:45)')).toBe('error')
    expect(parseLogLevel('Caused by: java.io.IOException: Broken pipe')).toBe('error')
    expect(parseLogLevel('Traceback (most recent call last):')).toBe('error')
    expect(parseLogLevel('  File "/app/main.py", line 12, in <module>')).toBe('error')
    expect(parseLogLevel('NullPointerException: object is null')).toBe('error')
  })

  it('detects internal SSH / Ferry notice lines as warn', () => {
    expect(parseLogLevel('⚠ tail: cannot open file')).toBe('warn')
    expect(parseLogLevel('⚠ connection dropped')).toBe('warn')
  })

  it('defaults to "default" for unstructured lines', () => {
    expect(parseLogLevel('hello world')).toBe('default')
    expect(parseLogLevel('127.0.0.1 - - [09/Nov/2026:14:16:01 +0000] "GET / HTTP/1.1" 200 123')).toBe('default')
  })
})

describe('getLogLevelStyles', () => {
  it('returns valid styles for each level', () => {
    const errorStyles = getLogLevelStyles('error')
    expect(errorStyles.borderClass).toContain('border-error-500')
    expect(errorStyles.badgeText).toBe('ERR')

    const warnStyles = getLogLevelStyles('warn')
    expect(warnStyles.borderClass).toContain('border-warning-500')
    expect(warnStyles.bgClass).toBe('')
    expect(errorStyles.bgClass).toContain('bg-error')
    expect(warnStyles.badgeText).toBe('WRN')

    const infoStyles = getLogLevelStyles('info')
    expect(infoStyles.badgeText).toBe('INF')

    const debugStyles = getLogLevelStyles('debug')
    expect(debugStyles.badgeText).toBe('DBG')

    const defaultStyles = getLogLevelStyles('default')
    expect(defaultStyles.badgeText).toBe('')
  })

  it('uses semantic theme colours instead of raw palette names', () => {
    const all = (['error', 'warn', 'info', 'debug', 'default'] as const).map((l) => JSON.stringify(getLogLevelStyles(l))).join('')
    expect(all).not.toMatch(/rose|amber|sky|neutral-[0-9]/)
  })
})

describe('splitLineMatches', () => {
  it('returns whole line when regex is null or empty', () => {
    const chunks = splitLineMatches('hello world', null)
    expect(chunks).toEqual([{ text: 'hello world', isMatch: false, isActiveMatch: false }])
  })

  it('splits line into matches and non-matches', () => {
    const chunks = splitLineMatches('foo bar foo', /foo/gi)
    expect(chunks).toHaveLength(3)
    expect(chunks[0]).toEqual({ text: 'foo', isMatch: true, isActiveMatch: false })
    expect(chunks[1]).toEqual({ text: ' bar ', isMatch: false, isActiveMatch: false })
    expect(chunks[2]).toEqual({ text: 'foo', isMatch: true, isActiveMatch: false })
  })

  it('correctly marks the active global match', () => {
    // If this line has 2 matches, starting at global match index 5
    // match 0 -> global index 5
    // match 1 -> global index 6
    // Suppose activeGlobalMatchIndex is 6
    const chunks = splitLineMatches('cat and cat', /cat/g, 5, 6)
    expect(chunks).toHaveLength(3)
    expect(chunks[0]).toEqual({ text: 'cat', isMatch: true, isActiveMatch: false })
    expect(chunks[1]).toEqual({ text: ' and ', isMatch: false, isActiveMatch: false })
    expect(chunks[2]).toEqual({ text: 'cat', isMatch: true, isActiveMatch: true })
  })

  it('handles regex with case sensitivity', () => {
    const chunks = splitLineMatches('Error and error', /Error/g)
    expect(chunks).toHaveLength(2)
    expect(chunks[0]).toEqual({ text: 'Error', isMatch: true, isActiveMatch: false })
    expect(chunks[1]).toEqual({ text: ' and error', isMatch: false, isActiveMatch: false })
  })

  it('caps matches per line and skips regex on oversized lines', () => {
    const many = splitLineMatches('a'.repeat(300), /a/g)
    const matchChunks = many.filter((c) => c.isMatch)
    expect(matchChunks).toHaveLength(200)

    const longLine = 'a'.repeat(16_385)
    expect(splitLineMatches(longLine, /a/g)).toEqual([
      { text: longLine, isMatch: false, isActiveMatch: false },
    ])
  })
})

describe('buildSafeSearchRegex', () => {
  it('rejects nested quantifiers and oversized patterns', () => {
    expect(buildSafeSearchRegex('(a+)+', true, false).error).toBeTruthy()
    expect(buildSafeSearchRegex('((a)+)+', true, false).error).toBeTruthy()
    expect(buildSafeSearchRegex('(?:(a+))+', true, false).error).toBeTruthy()
    expect(buildSafeSearchRegex('(a{1,}){1,}', true, false).error).toBeTruthy()
    expect(buildSafeSearchRegex('(a+){2,}', true, false).error).toBeTruthy()
    expect(buildSafeSearchRegex('(a|b){2,5}', true, false).error).toBeTruthy()
    expect(buildSafeSearchRegex('a'.repeat(257), true, false).error).toBeTruthy()
    // Bounded repeat groups such as IPv4 octets remain valid
    expect(buildSafeSearchRegex('(\\d{1,3}\\.){3}\\d{1,3}', true, false).error).toBeNull()
  })

  it('escapes plain text queries and compiles valid regexes', () => {
    const plain = buildSafeSearchRegex('err.log[1]', false, false)
    expect(plain.error).toBeNull()
    expect(plain.regex?.test('err.log[1]')).toBe(true)
    expect(plain.regex?.test('errXlog1')).toBe(false)

    const valid = buildSafeSearchRegex('err(or|no)', true, true)
    expect(valid.error).toBeNull()
    expect(valid.regex?.flags).toBe('g')
  })
})

describe('tokenizeLogLine and extractJsonPayload limits', () => {
  it('caps search match tokens per line and skips oversized lines in tokenizeLogLine', () => {
    const many = tokenizeLogLine('a'.repeat(300), /a/g, null)
    expect(many.restTokens.filter((t) => t.isMatch)).toHaveLength(200)

    const longLine = 'a'.repeat(16_385)
    const skipped = tokenizeLogLine(longLine, /a/g, null)
    expect(skipped.restTokens).toEqual([
      { text: longLine, isMatch: false, isActiveMatch: false, keywordGroup: null }
    ])
  })

  it('skips non-JSON braces to extract a trailing JSON payload and guards oversized lines', () => {
    const parsed = extractJsonPayload('INFO user {alice} payload {"status":502}')
    expect(parsed).toEqual({
      prefix: 'INFO user {alice} payload',
      data: { status: 502 },
      rawJson: '{"status":502}'
    })

    expect(extractJsonPayload(`{"a":"${'x'.repeat(70_000)}"}`)).toBeNull()
  })
})

describe('formatLogTime and logDateKey', () => {
  it('shows only the time of day for common timestamp formats', () => {
    expect(formatLogTime('2026-12-01T03:32:05.000Z')).toBe('03:32:05.000')
    expect(formatLogTime('[2026-11-09 18:38:49,123]')).toBe('18:38:49,123')
    expect(formatLogTime('Nov  9 18:38:49')).toBe('18:38:49')
    expect(formatLogTime('01/Dec/2026:09:31:00 +0000')).toBe('09:31:00')
    expect(formatLogTime('18:38:49.102')).toBe('18:38:49.102')
  })

  it('extracts a day key, or null when the timestamp has no date', () => {
    expect(logDateKey('2026-12-01T03:32:05.000Z')).toBe('2026-12-01')
    expect(logDateKey('[2026-11-09 18:38:49]')).toBe('2026-11-09')
    expect(logDateKey('Nov  9 18:38:49')).toBe('Nov 9')
    expect(logDateKey('01/Dec/2026:09:31:00 +0000')).toBe('01/Dec/2026')
    expect(logDateKey('18:38:49.102')).toBeNull()
  })
})

describe('clipTokens and the dimmed level token', () => {
  it('clips tokens to a character range, splitting a token that straddles it', () => {
    const tokens = [
      { text: 'abc', isMatch: false, isActiveMatch: false, keywordGroup: null },
      { text: 'def', isMatch: true, isActiveMatch: false, keywordGroup: null }
    ]
    expect(clipTokens(tokens, 1, 4).map((t) => t.text)).toEqual(['bc', 'd'])
    expect(clipTokens(tokens, 1, 4)[1].isMatch).toBe(true)
  })

  it('measures a leading level token, with or without brackets', () => {
    expect(leadingLevelTokenLength('[WARN] slow query')).toBe(6)
    expect(leadingLevelTokenLength('ERROR: boom')).toBe(6)
    expect(leadingLevelTokenLength('billing-api: [WARN] later')).toBe(0)
    expect(leadingLevelTokenLength('plain text')).toBe(0)
    expect(leadingLevelTokenLength('WARN slow query')).toBe(4)
  })

  it('does not treat a level word inside a name as a level token', () => {
    expect(leadingLevelTokenLength('error-handler: failed')).toBe(0)
    expect(leadingLevelTokenLength('info.service: ready')).toBe(0)
    expect(leadingLevelTokenLength('warning_count=3')).toBe(0)
    expect(extractLogSource('2026-12-01T03:32:05Z error-handler: failed')).toEqual({ source: 'error-handler', message: 'failed' })
    expect(extractLogSource('2026-12-01T03:32:05Z info.service: ready')).toEqual({ source: 'info.service', message: 'ready' })
  })

  it('flags the level token as dim without changing the text', () => {
    const t = tokenizeLogLine('2026-12-01T03:32:05.000Z [WARN] slow query', null, null)
    expect(t.restTokens.map((x) => x.text).join('')).toBe('[WARN] slow query')
    expect(t.restTokens[0]).toMatchObject({ text: '[WARN]', dim: true })
    expect(t.restTokens.slice(1).some((x) => x.dim)).toBe(false)
  })
})

describe('extractLogSource', () => {
  it('splits the source and message after the timestamp and level token', () => {
    expect(extractLogSource('2026-12-01T03:32:05.000Z [WARN] billing-api: Slow query seq=4368')).toEqual({
      source: 'billing-api',
      message: 'Slow query seq=4368'
    })
    expect(extractLogSource('2026-12-01 03:32:05 ERROR auth.service: token expired')).toEqual({
      source: 'auth.service',
      message: 'token expired'
    })
  })

  it('returns no source when the message has none, and ignores level words', () => {
    expect(extractLogSource('2026-12-01T03:32:05Z [INFO] Heartbeat tick')).toEqual({ source: null, message: 'Heartbeat tick' })
    expect(extractLogSource('Exception: boom')).toEqual({ source: null, message: 'Exception: boom' })
    expect(extractLogSource('plain line')).toEqual({ source: null, message: 'plain line' })
  })
})

describe('timestampDisplayTokens', () => {
  const ts = '2026-12-01T03:32:05.000Z'
  const plain = [{ text: ts, isMatch: false, isActiveMatch: false, keywordGroup: null }]

  it('shows the time of day only when no search match is hidden', () => {
    expect(timestampDisplayTokens(plain, ts).map((t) => t.text).join('')).toBe('03:32:05.000')
  })

  it('keeps a match inside the time span visible in the time-only text', () => {
    const tokens = [
      { text: '2026-12-01T', isMatch: false, isActiveMatch: false, keywordGroup: null },
      { text: '03:32', isMatch: true, isActiveMatch: true, keywordGroup: null },
      { text: ':05.000Z', isMatch: false, isActiveMatch: false, keywordGroup: null }
    ]
    const out = timestampDisplayTokens(tokens, ts)
    expect(out.map((t) => t.text).join('')).toBe('03:32:05.000')
    expect(out.some((t) => t.isMatch)).toBe(true)
  })

  it('shows the full timestamp when a match falls outside the time span', () => {
    const tokens = [
      { text: '2026-12-01', isMatch: true, isActiveMatch: true, keywordGroup: null },
      { text: 'T03:32:05.000Z', isMatch: false, isActiveMatch: false, keywordGroup: null }
    ]
    expect(timestampDisplayTokens(tokens, ts).map((t) => t.text).join('')).toBe(ts)
  })
})
