// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FERRY_MOTION_TOKENS } from '../motionTokens'

type DurationTokenName = keyof typeof FERRY_MOTION_TOKENS.duration
type TransitionProp = 'opacity' | 'transform'

const MAIN_CSS_PATH = resolve(process.cwd(), 'src/renderer/src/assets/main.css')
const MAIN_CSS = readFileSync(MAIN_CSS_PATH, 'utf8')

const NAMED_TRANSITIONS = [
  'fade',
  'slide-right',
  'slide-left',
  'surface-settle',
  'anchor-pop',
  'slide-down',
  'slide-up',
  'dock-fade',
  'dock-panel',
  'site-tab'
] as const

function parseDurationTokens(source: string): Record<string, number> {
  const result: Record<string, number> = {}
  const pattern = /--ferry-motion-(instant|fast|exit|standard|panel|considered|spring):\s*(\d+)ms;/g
  for (const match of source.matchAll(pattern)) {
    const key = match[1]
    const value = match[2]
    if (key && value) {
      result[key] = Number(value)
    }
  }
  return result
}

function extractRuleBlock(source: string, selector: string): string | null {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = source.match(new RegExp(`(?:^|\\r?\\n)${escaped}\\s*\\{([^}]*)\\}`))
  return match?.[1] ?? null
}

function parseTransitionDurations(
  block: string,
  tokens: Record<string, number>
): Partial<Record<TransitionProp, number>> {
  const durations: Partial<Record<TransitionProp, number>> = {}
  const pattern = /(opacity|transform)\s+var\(--ferry-motion-([a-z]+)\)/g
  for (const match of block.matchAll(pattern)) {
    const prop = match[1] as TransitionProp | undefined
    const tokenName = match[2] as DurationTokenName | undefined
    if (prop && tokenName) {
      expect(tokens[tokenName], `Unknown token --ferry-motion-${tokenName}`).toBeTypeOf('number')
      durations[prop] = tokens[tokenName]
    }
  }
  return durations
}

describe('motionRules (Golden Rule #14)', () => {
  it('keeps main.css duration tokens aligned with FERRY_MOTION_TOKENS', () => {
    expect(parseDurationTokens(MAIN_CSS)).toEqual(FERRY_MOTION_TOKENS.duration)
  })

  it('enforces exit <= enter duration across every named CSS transition', () => {
    const tokens = parseDurationTokens(MAIN_CSS)

    for (const name of NAMED_TRANSITIONS) {
      const enterBlock = extractRuleBlock(MAIN_CSS, `.${name}-enter-active`)
      const leaveBlock = extractRuleBlock(MAIN_CSS, `.${name}-leave-active`)
      expect(enterBlock, `Missing .${name}-enter-active`).not.toBeNull()
      expect(leaveBlock, `Missing .${name}-leave-active`).not.toBeNull()

      const enterDurations = parseTransitionDurations(enterBlock!, tokens)
      const leaveDurations = parseTransitionDurations(leaveBlock!, tokens)
      const sharedProps = (Object.keys(enterDurations) as TransitionProp[]).filter(
        (prop) => leaveDurations[prop] !== undefined
      )

      expect(sharedProps.length, `Missing shared properties on .${name}`).toBeGreaterThan(0)
      for (const prop of sharedProps) {
        expect(
          leaveDurations[prop]!,
          `.${name} ${prop} exit should be <= enter`
        ).toBeLessThanOrEqual(enterDurations[prop]!)
      }
    }
  })

  it('keeps dock-panel enter and leave transforms symmetric on the horizontal axis', () => {
    const enterFrom = extractRuleBlock(MAIN_CSS, '.dock-panel-enter-from')
    const leaveTo = extractRuleBlock(MAIN_CSS, '.dock-panel-leave-to')

    expect(enterFrom).toContain('translate3d(var(--ferry-dock-slide-x, 0px), 0, 0)')
    expect(leaveTo).toContain('translate3d(calc(var(--ferry-dock-slide-x, 0px) * -1), 0, 0)')
  })

  it('defines surface-settle, anchor-pop, slide-left, and reduced-motion collapse rules', () => {
    expect(extractRuleBlock(MAIN_CSS, '.surface-settle-enter-active')).not.toBeNull()
    expect(extractRuleBlock(MAIN_CSS, '.anchor-pop-enter-active')).not.toBeNull()
    expect(extractRuleBlock(MAIN_CSS, '.slide-left-enter-active')).not.toBeNull()
    expect(MAIN_CSS).toContain('@media (prefers-reduced-motion: reduce)')
    expect(MAIN_CSS).toContain('animation-duration: 0.01ms !important;')
    expect(MAIN_CSS).toContain('transition-duration: 0.01ms !important;')
  })
})
