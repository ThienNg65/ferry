import { describe, expect, it } from 'vitest'
import {
  TerminalSyntaxHighlighter,
  compileHighlightRules,
  highlightLineSegments
} from './terminalSyntaxHighlighter'
import type { TerminalHighlightRule } from '@shared/terminalHighlight'

function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
}

describe('terminalSyntaxHighlighter', () => {
  const customRule: TerminalHighlightRule = {
    id: 'custom-trace',
    name: 'Trace ID',
    pattern: 'trace-[a-f0-9]{6}',
    caseInsensitive: true,
    color: '#ff6b6b',
    bold: true,
    underline: true,
    enabled: true
  }

  it('colorizes Sysadmin / Linux tokens while keeping stripped plain text identical', () => {
    const hl = new TerminalSyntaxHighlighter()
    hl.setRules(compileHighlightRules('sysadmin', [], false))

    const input =
      '2026-12-26 10:35:22 ERROR upstream timeout 10.0.1.42/24 HTTP/1.1 502\r\n' +
      'nginx.service active (running) WARN retry OK /etc/nginx/nginx.conf\r\n'

    const output = hl.transform(input)
    expect(output).toContain('\x1b[31;1mERROR\x1b[39;22m')
    expect(output).toContain('\x1b[36m10.0.1.42/24\x1b[39m')
    expect(output).toContain('\x1b[31;1mHTTP/1.1 502\x1b[39;22m')
    expect(output).toContain('\x1b[32;1mactive (running)\x1b[39;22m')
    expect(output).toContain('\x1b[33;1mWARN\x1b[39;22m')
    expect(output).toContain('\x1b[34m/etc/nginx/nginx.conf\x1b[39m')
    expect(output).not.toContain('\x1b[0m')
    expect(stripAnsi(output)).toBe(input)
  })

  it('colorizes Network / Cisco tokens only when Pro is active and lets custom rules take priority', () => {
    expect(compileHighlightRules('network', [], false)).toEqual([])

    const hl = new TerminalSyntaxHighlighter()
    hl.setRules(compileHighlightRules('network', [customRule], true))

    const input = 'GigabitEthernet0/1 is up/up VLAN 120 trace-a1b2c3 administratively down\n'
    const output = hl.transform(input)
    expect(output).toContain('\x1b[36;1mGigabitEthernet0/1\x1b[39;22m')
    expect(output).toContain('\x1b[32;1mup/up\x1b[39;22m')
    expect(output).toContain('\x1b[35mVLAN 120\x1b[39m')
    expect(output).toContain('\x1b[38;2;255;107;107;1;4mtrace-a1b2c3\x1b[39;22;24m')
    expect(output).toContain('\x1b[31;1madministratively down\x1b[39;22m')
    expect(stripAnsi(output)).toBe(input)
  })

  it('suspends highlighting inside alternate-screen TUI apps even within the same chunk or split escapes', () => {
    const hl = new TerminalSyntaxHighlighter()
    hl.setRules(compileHighlightRules('sysadmin', [], false))

    const sameChunk = 'ERROR before\n\x1b[?1049hERROR inside vim\n\x1b[?1049lERROR after\n'
    const out1 = hl.transform(sameChunk)
    expect(out1).toContain('\x1b[31;1mERROR\x1b[39;22m before')
    expect(out1).toContain('\x1b[?1049hERROR inside vim\n\x1b[?1049l')
    expect(out1).toContain('\x1b[?1049l\x1b[31;1mERROR\x1b[39;22m after')

    const splitA = hl.transform('\x1b[?47')
    const splitB = hl.transform('hERROR in less\n\x1b[?47l')
    expect(splitA + splitB).toBe('\x1b[?47hERROR in less\n\x1b[?47l')
    expect(hl.isAlternateScreen()).toBe(false)
  })

  it('preserves existing ANSI foreground colors without injecting nested escapes', () => {
    const hl = new TerminalSyntaxHighlighter()
    hl.setRules(compileHighlightRules('sysadmin', [], false))

    const colored = '\x1b[35mERROR already colored\x1b[0m ERROR plain\n'
    const out = hl.transform(colored)
    expect(out).toContain('\x1b[35mERROR already colored\x1b[0m')
    expect(out).toContain('\x1b[31;1mERROR\x1b[39;22m plain')
  })

  it('skips lines longer than 2048 chars and stays fast on 50,000 log lines', () => {
    const hl = new TerminalSyntaxHighlighter()
    hl.setRules(compileHighlightRules('sysadmin', [], false))

    const longLine = `${'x'.repeat(2050)} ERROR\n`
    expect(hl.transform(longLine)).toBe(longLine)

    const partA = 'a'.repeat(1800)
    const partB = `${'b'.repeat(300)} ERROR\n`
    expect(hl.transform(partA) + hl.transform(partB)).toBe(partA + partB)

    const chunk50k = '2026-12-26 10:35:22 WARN worker slow on 10.0.1.5 OK\n'.repeat(50_000)
    const start = performance.now()
    const transformed = hl.transform(chunk50k)
    const elapsed = performance.now() - start
    expect(stripAnsi(transformed)).toBe(chunk50k)
    expect(elapsed).toBeLessThan(1500)
  })

  it('produces safe preview segments matching the rule engine', () => {
    const rules = compileHighlightRules('sysadmin', [], false)
    const segs = highlightLineSegments('ERROR at 10.0.0.1', rules)
    expect(segs.map((s) => s.text).join('')).toBe('ERROR at 10.0.0.1')
    expect(segs[0].rule?.ansiColor).toBe('red')
    expect(segs[2].rule?.ansiColor).toBe('cyan')
  })

  it('enforces rule priority order when a higher-priority rule overlaps an earlier-starting lower-priority match', () => {
    const custom502: TerminalHighlightRule = {
      id: 'custom-502',
      name: 'Highlight 502',
      pattern: '502',
      caseInsensitive: false,
      color: '#ff00ff',
      enabled: true
    }
    const hl = new TerminalSyntaxHighlighter()
    hl.setRules(compileHighlightRules('sysadmin', [custom502], true))
    const out = hl.transform('HTTP/1.1 502 Bad Gateway\n')
    expect(out).toContain('\x1b[38;2;255;0;255m502\x1b[39m')
    expect(out).not.toContain('\x1b[31;1mHTTP/1.1 502\x1b[39;22m')

    const ruleA: TerminalHighlightRule = {
      id: 'rule-a',
      name: 'Rule A',
      pattern: 'foo bar',
      caseInsensitive: false,
      color: '#112233',
      enabled: true
    }
    const ruleB: TerminalHighlightRule = {
      id: 'rule-b',
      name: 'Rule B',
      pattern: 'bar',
      caseInsensitive: false,
      color: '#445566',
      enabled: true
    }
    const bFirst = highlightLineSegments('foo bar', compileHighlightRules('custom', [ruleB, ruleA], true))
    expect(bFirst.find((s) => s.text === 'bar')?.rule?.id).toBe('rule-b')

    const aFirst = highlightLineSegments('foo bar', compileHighlightRules('custom', [ruleA, ruleB], true))
    expect(aFirst.find((s) => s.text === 'foo bar')?.rule?.id).toBe('rule-a')
  })

  it('buffers unfinished ground text across chunks so split tokens still highlight cleanly', () => {
    const hl = new TerminalSyntaxHighlighter()
    hl.setRules(compileHighlightRules('sysadmin', [], false))

    expect(hl.transform('ERR')).toBe('')
    expect(hl.hasPending()).toBe(true)
    expect(hl.transform('OR\n')).toBe('\x1b[31;1mERROR\x1b[39;22m\n')
    expect(hl.hasPending()).toBe(false)

    expect(hl.transform('ER')).toBe('')
    expect(hl.transform('RO')).toBe('')
    expect(hl.transform('R\n')).toBe('\x1b[31;1mERROR\x1b[39;22m\n')

    expect(hl.transform('from 10.0.')).toBe('')
    expect(hl.transform('1.42/24\r\n')).toBe('from \x1b[36m10.0.1.42/24\x1b[39m\r\n')

    expect(hl.transform('user@host:~$ ')).toBe('')
    expect(hl.flush()).toBe('user@host:~$ ')

    const longA = 'x'.repeat(1800)
    const longB = 'y'.repeat(300) + ' ERROR\n'
    expect(hl.transform(longA)).toBe('')
    expect(hl.transform(longB)).toBe(longA + longB)

    expect(hl.transform('ERR')).toBe('')
    expect(hl.transform('OR\x1b[?1049hERROR in vim\x1b[?1049l')).toBe(
      '\x1b[31;1mERROR\x1b[39;22m\x1b[?1049hERROR in vim\x1b[?1049l'
    )
  })
})
