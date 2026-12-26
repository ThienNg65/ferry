import { runInNewContext } from 'vm'
import {
  ANSI_PALETTE_COLORS,
  HIGHLIGHT_HEX_COLOR_RE,
  HIGHLIGHT_PROFILES,
  MAX_CUSTOM_HIGHLIGHT_RULES,
  MAX_HIGHLIGHT_RULE_NAME_LENGTH,
  validateHighlightPatternStatic,
  type AnsiPaletteColor,
  type HighlightProfileId,
  type HighlightValidationResult,
  type TerminalHighlightConfig,
  type TerminalHighlightRule
} from '../../shared/terminalHighlight'
import {
  failValidation,
  optionalBoolean,
  optionalString,
  requireArray,
  requireBoolean,
  requireEnum,
  requireNonEmptyString,
  requireObject,
  requireString
} from '../ipc/validation'

const REDOS_PROBES: readonly string[] = [
  `${'a'.repeat(32)}!`,
  `${'0'.repeat(32)}!`,
  `${' '.repeat(32)}!`,
  `${'a1-_/:.'.repeat(6)}!`,
  `${'error '.repeat(12)}!`,
  `2026-12-26T10:35:22Z host systemd[1]: ${'active (running) '.repeat(120)}`
]

export function buildRedosProbes(pattern: string, caseInsensitive: boolean): string[] {
  const chars: string[] = []
  const seenChars = new Set<string>()
  const tokens: string[] = []
  const seenTokens = new Set<string>()
  let currentToken = ''
  let escaped = false
  let inClass = false

  const addChar = (ch: string): void => {
    const normalized = caseInsensitive ? ch.toLowerCase() : ch
    if (seenChars.has(normalized) || chars.length >= 16) return
    seenChars.add(normalized)
    chars.push(ch)
  }

  const flushToken = (): void => {
    if (currentToken.length >= 2 && !seenTokens.has(currentToken) && tokens.length < 6) {
      seenTokens.add(currentToken)
      tokens.push(currentToken)
    }
    currentToken = ''
  }

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]
    if (escaped) {
      escaped = false
      if (!'dDwWsSbB123456789kxpPuU'.includes(ch)) {
        addChar(ch)
        currentToken += ch
      } else {
        flushToken()
      }
      continue
    }
    if (ch === '\\') {
      escaped = true
      continue
    }
    if (inClass) {
      if (ch === ']') {
        inClass = false
      } else if (ch !== '^' && ch !== '-') {
        addChar(ch)
      }
      continue
    }
    if (ch === '[') {
      flushToken()
      inClass = true
      continue
    }
    if ('^$.*+?(){}|'.includes(ch)) {
      flushToken()
      continue
    }
    addChar(ch)
    currentToken += ch
  }
  flushToken()

  const probes: string[] = []
  for (const ch of chars) {
    probes.push(`${ch.repeat(32)}!`)
    probes.push(`${ch.repeat(32)}\x00`)
    probes.push(`!${ch.repeat(32)}!`)
  }
  for (const tok of tokens) {
    probes.push(`${tok.repeat(16)}!`)
  }
  probes.push(...REDOS_PROBES)
  return probes
}

export function runRedosProbe(pattern: string, caseInsensitive: boolean): HighlightValidationResult {
  try {
    const probes = buildRedosProbes(pattern, caseInsensitive)
    runInNewContext(
      `const re = new RegExp(pattern, flags); for (const s of probes) { re.lastIndex = 0; re.exec(s); }`,
      { pattern, flags: caseInsensitive ? 'gi' : 'g', probes },
      { timeout: 25 }
    )
    return { valid: true }
  } catch {
    return {
      valid: false,
      error: 'Pattern is too complex or risks catastrophic backtracking (ReDoS).'
    }
  }
}

export function validateHighlightPatternSafe(pattern: string, caseInsensitive: boolean): HighlightValidationResult {
  const staticCheck = validateHighlightPatternStatic(pattern, caseInsensitive)
  if (!staticCheck.valid) {
    return staticCheck
  }
  return runRedosProbe(pattern, caseInsensitive)
}

export function validateHighlightRuleInput(raw: unknown, channel: string): TerminalHighlightRule {
  const obj = requireObject(raw, channel)
  const id = requireNonEmptyString(obj.id, 'customRules[].id', channel).trim().slice(0, 64)
  const name = requireNonEmptyString(obj.name, 'customRules[].name', channel)
    .trim()
    .slice(0, MAX_HIGHLIGHT_RULE_NAME_LENGTH)
  const pattern = requireString(obj.pattern, 'customRules[].pattern', channel)
  const caseInsensitive = requireBoolean(obj.caseInsensitive, 'customRules[].caseInsensitive', channel)
  const patternCheck = validateHighlightPatternSafe(pattern, caseInsensitive)
  if (!patternCheck.valid) {
    failValidation(channel, patternCheck.error ?? 'Invalid highlight pattern')
  }
  const color = requireNonEmptyString(obj.color, 'customRules[].color', channel).trim().toLowerCase()
  if (!HIGHLIGHT_HEX_COLOR_RE.test(color)) {
    failValidation(channel, `${channel} requires "customRules[].color" to be a #rrggbb hex color`)
  }
  const rawAnsi = optionalString(obj.ansiColor, 'customRules[].ansiColor', channel)
  const ansiColor = rawAnsi
    ? requireEnum(rawAnsi, ANSI_PALETTE_COLORS, 'customRules[].ansiColor', channel)
    : undefined
  const rawBg = optionalString(obj.background, 'customRules[].background', channel)?.trim().toLowerCase()
  if (rawBg && !HIGHLIGHT_HEX_COLOR_RE.test(rawBg)) {
    failValidation(channel, `${channel} requires "customRules[].background" to be a #rrggbb hex color`)
  }
  const bold = optionalBoolean(obj.bold, 'customRules[].bold', channel)
  const underline = optionalBoolean(obj.underline, 'customRules[].underline', channel)
  const enabled = requireBoolean(obj.enabled, 'customRules[].enabled', channel)

  return {
    id,
    name,
    pattern,
    caseInsensitive,
    color,
    ...(ansiColor ? { ansiColor: ansiColor as AnsiPaletteColor } : {}),
    ...(rawBg ? { background: rawBg } : {}),
    ...(bold ? { bold: true } : {}),
    ...(underline ? { underline: true } : {}),
    enabled
  }
}

export function validateHighlightConfigInput(raw: unknown, channel: string): TerminalHighlightConfig {
  const obj = requireObject(raw, channel)
  const defaultProfile = requireEnum(
    obj.defaultProfile,
    HIGHLIGHT_PROFILES,
    'defaultProfile',
    channel
  ) as HighlightProfileId
  const rawRules = requireArray(obj.customRules, 'customRules', channel)
  if (rawRules.length > MAX_CUSTOM_HIGHLIGHT_RULES) {
    failValidation(channel, `${channel} supports at most ${MAX_CUSTOM_HIGHLIGHT_RULES} custom rules`)
  }
  const customRules: TerminalHighlightRule[] = []
  const seenIds = new Set<string>()
  for (const rawRule of rawRules) {
    const rule = validateHighlightRuleInput(rawRule, channel)
    if (seenIds.has(rule.id)) {
      failValidation(channel, `${channel} received duplicate rule id "${rule.id}"`)
    }
    seenIds.add(rule.id)
    customRules.push(rule)
  }
  return { defaultProfile, customRules }
}
