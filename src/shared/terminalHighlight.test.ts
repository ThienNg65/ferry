import { describe, expect, it } from 'vitest'
import {
  BUILTIN_NETWORK_RULES,
  BUILTIN_SYSADMIN_RULES,
  MAX_CUSTOM_HIGHLIGHT_RULES,
  defaultTerminalHighlightConfig,
  parseHighlightRulesJson,
  sanitizeTerminalHighlightConfig,
  validateHighlightPatternStatic
} from './terminalHighlight'

describe('terminalHighlight shared model', () => {
  it('validates all built-in Sysadmin and Network rules cleanly', () => {
    for (const rule of [...BUILTIN_SYSADMIN_RULES, ...BUILTIN_NETWORK_RULES]) {
      const res = validateHighlightPatternStatic(rule.pattern, rule.caseInsensitive)
      expect(res, `rule ${rule.id} should be valid`).toEqual({ valid: true })
    }
  })

  it('does not false-positive IPv6 on HH:MM:SS timestamps or POSIX perms on ----------', () => {
    const ipv6 = new RegExp(BUILTIN_SYSADMIN_RULES.find((r) => r.id === 'builtin-sysadmin-ipv6')!.pattern, 'g')
    expect('2026-12-26 10:35:22 INFO started'.match(ipv6)).toBeNull()
    expect('fe80::1/64 and 2001:db8::1'.match(ipv6)).toEqual(['fe80::1/64', '2001:db8::1'])

    const perms = new RegExp(BUILTIN_SYSADMIN_RULES.find((r) => r.id === 'builtin-sysadmin-perms')!.pattern, 'g')
    expect('---------- 1 root root 0 Dec 26 file'.match(perms)).toBeNull()
    expect('-rwxr-xr-x 1 root root 0 Dec 26 run.sh'.match(perms)).toEqual(['-rwxr-xr-x'])
  })

  it('rejects empty, backreference, nested quantifier, overlapping alternation, and empty-matching patterns', () => {
    expect(validateHighlightPatternStatic('', false).valid).toBe(false)
    expect(validateHighlightPatternStatic('   ', false).valid).toBe(false)
    expect(validateHighlightPatternStatic('a'.repeat(257), false).valid).toBe(false)
    expect(validateHighlightPatternStatic('(foo)\\1', false).valid).toBe(false)
    expect(validateHighlightPatternStatic('(a+)+', false).valid).toBe(false)
    expect(validateHighlightPatternStatic('([a-z]+)*', false).valid).toBe(false)
    expect(validateHighlightPatternStatic('(.*a){10}', false).valid).toBe(false)
    expect(validateHighlightPatternStatic('(a|aa)+', false).valid).toBe(false)
    expect(validateHighlightPatternStatic('(\\w|\\d)+', false).valid).toBe(false)
    expect(validateHighlightPatternStatic('z(?:z|z?)+$', false).valid).toBe(false)
    expect(validateHighlightPatternStatic('(?:z|z?)+$', false).valid).toBe(false)
    expect(validateHighlightPatternStatic('(?:foo|foobar)+$', true).valid).toBe(false)
    expect(validateHighlightPatternStatic('(z?)+', false).valid).toBe(false)
    expect(validateHighlightPatternStatic('(|a)+', false).valid).toBe(false)
    expect(validateHighlightPatternStatic('a*', false).valid).toBe(false)
    expect(validateHighlightPatternStatic('[unclosed', false).valid).toBe(false)
  })

  it('sanitizes malformed configs and caps rule count', () => {
    expect(sanitizeTerminalHighlightConfig(null)).toEqual(defaultTerminalHighlightConfig())
    const many = Array.from({ length: MAX_CUSTOM_HIGHLIGHT_RULES + 10 }, (_, i) => ({
      id: `r-${i}`,
      name: `Rule ${i}`,
      pattern: `TOKEN_${i}`,
      caseInsensitive: false,
      color: '#ff0000',
      enabled: true
    }))
    const sanitized = sanitizeTerminalHighlightConfig({ defaultProfile: 'network', customRules: many })
    expect(sanitized.defaultProfile).toBe('network')
    expect(sanitized.customRules).toHaveLength(MAX_CUSTOM_HIGHLIGHT_RULES)
  })

  it('parses both bundle objects and raw rule arrays in parseHighlightRulesJson', () => {
    const bundle = JSON.stringify({
      schemaVersion: 1,
      exportedAt: '2026-12-26T00:00:00Z',
      rules: [{ name: 'Trace', pattern: 'trace-[0-9]+', caseInsensitive: true, color: '#29b8db', enabled: true }]
    })
    const fromBundle = parseHighlightRulesJson(bundle)
    expect(fromBundle).toHaveLength(1)
    expect(fromBundle[0].name).toBe('Trace')

    const fromArray = parseHighlightRulesJson(
      JSON.stringify([{ name: 'Err', pattern: 'MY_ERR', color: '#f14c4c' }])
    )
    expect(fromArray).toHaveLength(1)
    expect(fromArray[0].id).toBe('imported-1')

    expect(() => parseHighlightRulesJson('not json')).toThrow()
    expect(() => parseHighlightRulesJson(JSON.stringify({ schemaVersion: 2, rules: [] }))).toThrow()
    expect(() =>
      parseHighlightRulesJson(JSON.stringify([{ name: 'Bad', pattern: '(a+)+', color: '#f14c4c' }]))
    ).toThrow()
  })
})
