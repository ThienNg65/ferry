// @vitest-environment happy-dom
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FERRY_MOTION_TOKENS } from '../motionTokens'

type DurationTokenName = keyof typeof FERRY_MOTION_TOKENS.duration
type TransitionProp = 'opacity' | 'transform' | 'translate' | 'scale'

const RENDERER_ROOT = resolve(process.cwd(), 'src/renderer/src')
const MAIN_CSS_PATH = join(RENDERER_ROOT, 'assets/main.css')
const MICRO_CSS_PATH = join(RENDERER_ROOT, 'assets/micro-interactions.css')
const stripComments = (source: string): string =>
  source.replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '')
const MAIN_CSS = stripComments(readFileSync(MAIN_CSS_PATH, 'utf8'))
const MICRO_CSS = existsSync(MICRO_CSS_PATH) ? stripComments(readFileSync(MICRO_CSS_PATH, 'utf8')) : ''
const ALL_MOTION_CSS = MICRO_CSS ? `${MAIN_CSS}\n${MICRO_CSS}` : MAIN_CSS

const REQUIRED_TRANSITIONS = [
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

const NON_INTERACTIVE_EXIT_TRANSITIONS = [
  'fade',
  'slide-right',
  'slide-left',
  'surface-settle',
  'anchor-pop',
  'dock-panel',
  'ferry-slide-dir',
  'ferry-undo'
] as const

const LEGACY_TRANSITION_ALL_LIMITS: Record<string, number> = {}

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

function extractAllRuleBlocks(source: string, selector: string): string[] {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`, 'g')
  return Array.from(source.matchAll(pattern), (match) => match[1] ?? '')
}

function discoverTransitionNames(source: string): { enters: string[]; leaves: string[] } {
  const enters = new Set<string>()
  const leaves = new Set<string>()
  for (const match of source.matchAll(/(?:^|\n)\.([a-z0-9-]+)-enter-active\s*\{/g)) {
    if (match[1]) enters.add(match[1])
  }
  for (const match of source.matchAll(/(?:^|\n)\.([a-z0-9-]+)-leave-active\s*\{/g)) {
    if (match[1]) leaves.add(match[1])
  }
  return { enters: [...enters].sort(), leaves: [...leaves].sort() }
}

function splitTopLevelCommas(value: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]
    if (ch === '(') depth++
    else if (ch === ')' && depth > 0) depth--
    else if (ch === ',' && depth === 0) {
      parts.push(value.slice(start, i))
      start = i + 1
    }
  }
  parts.push(value.slice(start))
  return parts
}

function parseTransitionDeclarations(
  blocks: string[],
  tokens: Record<string, number>
): Partial<Record<TransitionProp, number>> {
  const durations: Partial<Record<TransitionProp, number>> = {}
  for (const block of blocks) {
    for (const declMatch of block.matchAll(/transition\s*:\s*([^;]+);/g)) {
      const value = declMatch[1] ?? ''
      for (const rawSegment of splitTopLevelCommas(value)) {
        const segment = rawSegment.trim()
        expect(segment, `Forbidden transition: all (${segment})`).not.toMatch(/^all\b/)
        const propMatch = segment.match(/^(opacity|transform|translate|scale)\s+(.+)$/)
        if (!propMatch) continue
        const prop = propMatch[1] as TransitionProp
        const rest = propMatch[2] ?? ''
        const tokenMatch = rest.match(/^var\(--ferry-motion-([a-z]+)\)/)
        expect(
          tokenMatch,
          `Transition property "${prop}" must reference a --ferry-motion-* token, got "${segment}"`
        ).not.toBeNull()
        const tokenName = tokenMatch![1] as DurationTokenName
        expect(tokens[tokenName], `Unknown token --ferry-motion-${tokenName}`).toBeTypeOf('number')
        durations[prop] = tokens[tokenName]
      }
    }
  }
  return durations
}

function extractMediaBlock(source: string, query: string): string | null {
  const idx = source.indexOf(query)
  if (idx === -1) return null
  const openBrace = source.indexOf('{', idx)
  if (openBrace === -1) return null
  let depth = 0
  for (let i = openBrace; i < source.length; i++) {
    if (source[i] === '{') depth++
    else if (source[i] === '}') {
      depth--
      if (depth === 0) return source.slice(openBrace + 1, i)
    }
  }
  return null
}

function collectVueFiles(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...collectVueFiles(full))
    } else if (entry.name.endsWith('.vue')) {
      files.push(full)
    }
  }
  return files
}

describe('motionRules (Golden Rule #14)', () => {
  it('keeps main.css duration tokens aligned with FERRY_MOTION_TOKENS', () => {
    expect(parseDurationTokens(MAIN_CSS)).toEqual(FERRY_MOTION_TOKENS.duration)
  })

  it('auto-discovers paired transitions, requires enter/leave property parity, and enforces strict exit < enter', () => {
    const tokens = parseDurationTokens(MAIN_CSS)
    const { enters, leaves } = discoverTransitionNames(ALL_MOTION_CSS)

    expect(enters).toEqual(leaves)
    for (const required of REQUIRED_TRANSITIONS) {
      expect(enters).toContain(required)
    }

    for (const name of enters) {
      const enterBlocks = extractAllRuleBlocks(ALL_MOTION_CSS, `.${name}-enter-active`)
      const leaveBlocks = extractAllRuleBlocks(ALL_MOTION_CSS, `.${name}-leave-active`)
      const enterDurations = parseTransitionDeclarations(enterBlocks, tokens)
      const leaveDurations = parseTransitionDeclarations(leaveBlocks, tokens)
      const enterProps = (Object.keys(enterDurations) as TransitionProp[]).sort()
      const leaveProps = (Object.keys(leaveDurations) as TransitionProp[]).sort()

      expect(enterProps.length, `Missing transition properties on .${name}-enter-active`).toBeGreaterThan(0)
      expect(leaveProps, `Mismatched enter/leave transition properties on .${name}`).toEqual(enterProps)

      for (const prop of enterProps) {
        expect(
          leaveDurations[prop]!,
          `.${name} ${prop} exit (${leaveDurations[prop]}ms) must be faster than enter (${enterDurations[prop]}ms)`
        ).toBeLessThan(enterDurations[prop]!)
      }
    }
  })

  it('disables pointer events on departing overlay and panel transitions', () => {
    for (const name of NON_INTERACTIVE_EXIT_TRANSITIONS) {
      const blocks = extractAllRuleBlocks(ALL_MOTION_CSS, `.${name}-leave-active`)
      expect(
        blocks.some((block) => /pointer-events\s*:\s*none\s*;/.test(block)),
        `Missing pointer-events: none on .${name}-leave-active`
      ).toBe(true)
    }
  })

  it('keeps dock-panel enter and leave transforms symmetric on the horizontal axis', () => {
    const enterFrom = extractAllRuleBlocks(MAIN_CSS, '.dock-panel-enter-from').join('\n')
    const leaveTo = extractAllRuleBlocks(MAIN_CSS, '.dock-panel-leave-to').join('\n')

    expect(enterFrom).toContain('translate3d(var(--ferry-dock-slide-x, 0px), 0, 0)')
    expect(leaveTo).toContain('translate3d(calc(var(--ferry-dock-slide-x, 0px) * -1), 0, 0)')
  })

  it('keeps surface-settle enter and leave transforms opposite on the vertical axis', () => {
    const enterFrom = extractAllRuleBlocks(MAIN_CSS, '.surface-settle-enter-from').join('\n')
    const leaveTo = extractAllRuleBlocks(MAIN_CSS, '.surface-settle-leave-to').join('\n')

    expect(enterFrom).toContain('translate3d(0, 6px, 0) scale(0.992)')
    expect(leaveTo).toContain('translate3d(0, -6px, 0) scale(0.992)')
  })

  it('composes anchor-pop via individual translate/scale properties so inline transform stays intact', () => {
    const anchorBlock = extractAllRuleBlocks(
      MAIN_CSS,
      '.anchor-pop-enter-from,\n.anchor-pop-leave-to'
    ).join('\n')

    expect(anchorBlock).toContain('translate: var(--ferry-anchor-x, 0px) var(--ferry-anchor-y, 6px);')
    expect(anchorBlock).toContain('scale: 0.96;')
    expect(anchorBlock).not.toMatch(/\btransform\s*:/)
  })

  it('collapses animation and transition durations inside prefers-reduced-motion', () => {
    const reducedBlock = extractMediaBlock(MAIN_CSS, '@media (prefers-reduced-motion: reduce)')
    expect(reducedBlock).not.toBeNull()
    expect(reducedBlock).toContain('animation-duration: 0.01ms !important;')
    expect(reducedBlock).toContain('transition-duration: 0.01ms !important;')
  })

  it('forbids transition: all in motion CSS and new transition-all usages in Vue SFCs', () => {
    expect(ALL_MOTION_CSS).not.toMatch(/transition\s*:[^;]*\ball\b[^;]*;/)

    for (const file of collectVueFiles(RENDERER_ROOT)) {
      const rel = relative(RENDERER_ROOT, file).replace(/\\/g, '/')
      const matches = readFileSync(file, 'utf8').match(/\btransition-all\b/g) ?? []
      const limit = LEGACY_TRANSITION_ALL_LIMITS[rel] ?? 0
      expect(
        matches.length,
        `${rel} has ${matches.length} transition-all occurrence(s) (allowed legacy baseline: ${limit})`
      ).toBeLessThanOrEqual(limit)
    }
  })
})
