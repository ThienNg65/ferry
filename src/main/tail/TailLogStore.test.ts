import { describe, expect, it } from 'vitest'
import { TailLogStore, stripAnsiForSearch } from './TailLogStore'

describe('TailLogStore', () => {
  it('evicts oldest lines past maxLines while keeping monotonic seqStart and nextSeq', () => {
    const store = new TailLogStore(10)
    const meta1 = store.append('t1', Array.from({ length: 14 }, (_, i) => `line-${i}`))

    expect(meta1.total).toBe(10)
    expect(meta1.seqStart).toBe(4)
    expect(meta1.nextSeq).toBe(14)
    expect(meta1.dropped).toBe(4)

    const slice = store.slice('t1', 0, 3)
    expect(slice.items.map((x) => [x.seq, x.raw])).toEqual([
      [4, 'line-4'],
      [5, 'line-5'],
      [6, 'line-6']
    ])
  })

  it('strips ANSI SGR and non-SGR sequences for search and plain copy', () => {
    expect(stripAnsiForSearch('\x1b[32mINFO\x1b[0m\x1b[2K ok\r')).toBe('INFO ok')

    const store = new TailLogStore(100)
    store.append('t1', ['\x1b[31mERROR\x1b[0m database failed\r', '\x1b[32mINFO\x1b[0m healthy'])

    const res = store.search({
      tailId: 't1',
      query: 'ERROR database',
      caseSensitive: true,
      isRegex: false,
      grepMode: true,
      levelFilter: 'all',
      searchGen: 1
    })
    expect(res.matchCount).toBe(1)
    expect(res.filteredCount).toBe(1)

    const plain = store.getRange('t1', 0, 1, true)
    expect(plain.text).toBe('ERROR database failed\nINFO healthy')
    const raw = store.getRange('t1', 0, 1, false)
    expect(raw.text).toContain('\x1b[31mERROR\x1b[0m')
  })

  it('keeps multiline Java stack traces attached to matching ERROR lines in grep mode', () => {
    const store = new TailLogStore(100)
    store.append('t1', [
      '2026-12-14T10:00:00Z INFO  [App] Booting',
      '2026-12-14T10:00:01Z ERROR [Order] NullPointerException',
      '\tat com.ferry.Order.run(Order.java:42)',
      'Caused by: java.sql.SQLException: timeout',
      '\t... 12 more',
      '2026-12-14T10:00:02Z INFO  [App] Ready'
    ])

    const res = store.search({
      tailId: 't1',
      query: 'NullPointerException',
      caseSensitive: false,
      isRegex: false,
      grepMode: true,
      levelFilter: 'error',
      searchGen: 2
    })

    expect(res.matchCount).toBe(1)
    expect(res.filteredCount).toBe(4)

    const filteredSlice = store.slice('t1', 0, 10, true)
    expect(filteredSlice.items.map((x) => x.seq)).toEqual([1, 2, 3, 4])
  })

  it('returns regexError on invalid regex without throwing', () => {
    const store = new TailLogStore(100)
    store.append('t1', ['hello world'])
    const res = store.search({
      tailId: 't1',
      query: '[unclosed',
      caseSensitive: false,
      isRegex: true,
      grepMode: false,
      levelFilter: 'all',
      searchGen: 3
    })
    expect(res.regexError).toBeTruthy()
    expect(res.matchCount).toBe(0)
  })

  it('clears buffer while preserving monotonic sequence numbers', () => {
    const store = new TailLogStore(100)
    store.append('t1', ['a', 'b', 'c'])
    const cleared = store.clear('t1')
    expect(cleared).toEqual({ seqStart: 3, nextSeq: 3 })
    const meta = store.append('t1', ['d'])
    expect(meta.seqStart).toBe(3)
    expect(meta.nextSeq).toBe(4)
  })
})
