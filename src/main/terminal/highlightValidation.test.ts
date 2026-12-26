import { describe, expect, it } from 'vitest'
import { validateHighlightConfigInput, validateHighlightPatternSafe, validateHighlightRuleInput } from './highlightValidation'

describe('highlightValidation (sidecar)', () => {
  it('accepts safe patterns and rejects ReDoS patterns', () => {
    expect(validateHighlightPatternSafe('\\bERROR\\b', true)).toEqual({ valid: true })
    expect(validateHighlightPatternSafe('(a+)+', false).valid).toBe(false)
    expect(validateHighlightPatternSafe('([a-zA-Z]+)*', false).valid).toBe(false)
  })

  it('validates rule and config payloads strictly', () => {
    const rule = validateHighlightRuleInput(
      {
        id: 'r1',
        name: 'Deploy marker',
        pattern: 'DEPLOY_\\d+',
        caseInsensitive: false,
        color: '#23D18B',
        bold: true,
        enabled: true
      },
      'terminalHighlight:setConfig'
    )
    expect(rule).toEqual({
      id: 'r1',
      name: 'Deploy marker',
      pattern: 'DEPLOY_\\d+',
      caseInsensitive: false,
      color: '#23d18b',
      bold: true,
      enabled: true
    })

    expect(() =>
      validateHighlightRuleInput(
        {
          id: 'r2',
          name: 'Bad color',
          pattern: 'OK',
          caseInsensitive: false,
          color: 'red',
          enabled: true
        },
        'terminalHighlight:setConfig'
      )
    ).toThrow(/hex color/)

    const config = validateHighlightConfigInput(
      {
        defaultProfile: 'sysadmin',
        customRules: [rule]
      },
      'terminalHighlight:setConfig'
    )
    expect(config.defaultProfile).toBe('sysadmin')
    expect(config.customRules).toHaveLength(1)
  })
})
