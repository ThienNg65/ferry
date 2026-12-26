export type HighlightProfileId = 'off' | 'sysadmin' | 'network' | 'custom'
export type SiteHighlightProfile = 'inherit' | HighlightProfileId
export type AnsiPaletteColor = 'red' | 'green' | 'yellow' | 'blue' | 'magenta' | 'cyan' | 'gray'

export interface TerminalHighlightRule {
  id: string
  name: string
  pattern: string
  caseInsensitive: boolean
  color: string
  ansiColor?: AnsiPaletteColor
  background?: string
  bold?: boolean
  underline?: boolean
  enabled: boolean
}

export interface TerminalHighlightConfig {
  defaultProfile: HighlightProfileId
  customRules: TerminalHighlightRule[]
}

export interface TerminalHighlightExportBundle {
  schemaVersion: 1
  exportedAt: string
  rules: TerminalHighlightRule[]
}

export interface HighlightValidationResult {
  valid: boolean
  error?: string
}

export const HIGHLIGHT_PROFILES: readonly HighlightProfileId[] = ['off', 'sysadmin', 'network', 'custom']
export const SITE_HIGHLIGHT_PROFILES: readonly SiteHighlightProfile[] = ['inherit', 'off', 'sysadmin', 'network', 'custom']
export const ANSI_PALETTE_COLORS: readonly AnsiPaletteColor[] = ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'gray']
export const MAX_CUSTOM_HIGHLIGHT_RULES = 64
export const MAX_HIGHLIGHT_PATTERN_LENGTH = 256
export const MAX_HIGHLIGHT_RULE_NAME_LENGTH = 80
export const MAX_HIGHLIGHT_LINE_LENGTH = 2048
export const HIGHLIGHT_HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/

export const HIGHLIGHT_PROFILE_OPTIONS: ReadonlyArray<{
  id: HighlightProfileId
  label: string
  shortLabel: string
  description: string
  proOnly: boolean
}> = [
  {
    id: 'off',
    label: 'Off',
    shortLabel: 'Off',
    description: 'No syntax highlighting applied to terminal output',
    proOnly: false
  },
  {
    id: 'sysadmin',
    label: 'Sysadmin / Linux',
    shortLabel: 'Sysadmin',
    description: 'Errors, warnings, systemd states, HTTP codes, IPs, paths',
    proOnly: false
  },
  {
    id: 'network',
    label: 'Network / Cisco',
    shortLabel: 'Network',
    description: 'Interfaces, link up/down, BGP/OSPF states, VLANs, MACs',
    proOnly: true
  },
  {
    id: 'custom',
    label: 'Custom rules only',
    shortLabel: 'Custom',
    description: 'Apply only your custom regex highlighting rules',
    proOnly: true
  }
]

const IPV4_PATTERN =
  '\\b(?:(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)\\.){3}(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)(?:\\/(?:3[0-2]|[12]?\\d))?\\b'

const IPV6_PATTERN =
  '(?:\\b(?:[0-9a-fA-F]{1,4}:){3,7}[0-9a-fA-F]{1,4}|\\b(?:[0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F:]{0,20}|::(?:[0-9a-fA-F]{1,4}(?::[0-9a-fA-F]{1,4}){0,5}|1))(?:\\/(?:12[0-8]|1[01]\\d|\\d{1,2}))?\\b'

export const BUILTIN_SYSADMIN_RULES: readonly TerminalHighlightRule[] = [
  {
    id: 'builtin-sysadmin-error',
    name: 'Errors and critical',
    pattern: '\\b(?:FATAL|CRIT(?:ICAL)?|EMERG(?:ENCY)?|ALERT|PANIC|ERROR|ERR|FAIL(?:ED|URE)?|DENIED|REFUSED|SEGFAULT|OOM|EXCEPTION|TRACEBACK)\\b',
    caseInsensitive: true,
    color: '#f14c4c',
    ansiColor: 'red',
    bold: true,
    enabled: true
  },
  {
    id: 'builtin-sysadmin-warn',
    name: 'Warnings',
    pattern: '\\b(?:WARN(?:ING)?|DEPRECATED|TIMEOUT|TIMED\\s+OUT|RETRY(?:ING)?|DEGRADED)\\b',
    caseInsensitive: true,
    color: '#e5c07b',
    ansiColor: 'yellow',
    bold: true,
    enabled: true
  },
  {
    id: 'builtin-sysadmin-ok',
    name: 'Active and OK',
    pattern: '\\bactive\\s*\\((?:running|exited|listening)\\)|\\b(?:OK|PASSED|SUCCESS(?:FUL)?|READY|HEALTHY|CONNECTED|ENABLED|LISTENING)\\b',
    caseInsensitive: true,
    color: '#23d18b',
    ansiColor: 'green',
    bold: true,
    enabled: true
  },
  {
    id: 'builtin-sysadmin-inactive',
    name: 'Inactive and stopped',
    pattern: '\\binactive\\s*\\((?:dead|stopped)\\)|\\b(?:DISABLED|STOPPED|OFFLINE|UNKNOWN)\\b',
    caseInsensitive: true,
    color: '#8b949e',
    ansiColor: 'gray',
    enabled: true
  },
  {
    id: 'builtin-sysadmin-http-5xx',
    name: 'HTTP 5xx',
    pattern: '(?:HTTP\\/[12](?:\\.\\d)?["\']?\\s+|\\b(?:status|code)[=:]\\s*)5\\d{2}\\b|\\b50[0234]\\s+(?:Internal\\s+Server\\s+Error|Bad\\s+Gateway|Service\\s+Unavailable|Gateway\\s+Timeout)\\b',
    caseInsensitive: true,
    color: '#f14c4c',
    ansiColor: 'red',
    bold: true,
    enabled: true
  },
  {
    id: 'builtin-sysadmin-http-4xx',
    name: 'HTTP 4xx',
    pattern: '(?:HTTP\\/[12](?:\\.\\d)?["\']?\\s+|\\b(?:status|code)[=:]\\s*)4\\d{2}\\b|\\b(?:400\\s+Bad\\s+Request|401\\s+Unauthorized|403\\s+Forbidden|404\\s+Not\\s+Found|429\\s+Too\\s+Many\\s+Requests)\\b',
    caseInsensitive: true,
    color: '#e5c07b',
    ansiColor: 'yellow',
    bold: true,
    enabled: true
  },
  {
    id: 'builtin-sysadmin-http-2xx',
    name: 'HTTP 2xx',
    pattern: '(?:HTTP\\/[12](?:\\.\\d)?["\']?\\s+|\\b(?:status|code)[=:]\\s*)2\\d{2}\\b',
    caseInsensitive: true,
    color: '#23d18b',
    ansiColor: 'green',
    enabled: true
  },
  {
    id: 'builtin-sysadmin-ipv4',
    name: 'IPv4 and CIDR',
    pattern: IPV4_PATTERN,
    caseInsensitive: false,
    color: '#29b8db',
    ansiColor: 'cyan',
    enabled: true
  },
  {
    id: 'builtin-sysadmin-ipv6',
    name: 'IPv6 address',
    pattern: IPV6_PATTERN,
    caseInsensitive: false,
    color: '#29b8db',
    ansiColor: 'cyan',
    enabled: true
  },
  {
    id: 'builtin-sysadmin-perms',
    name: 'POSIX permissions',
    pattern: '(?!----------)[dlcbps-][r-][w-][xsStT-][r-][w-][xsStT-][r-][w-][xsStT-]',
    caseInsensitive: false,
    color: '#d670d6',
    ansiColor: 'magenta',
    enabled: true
  },
  {
    id: 'builtin-sysadmin-paths',
    name: 'System paths',
    pattern: '\\/(?:etc|var|usr|opt|home|root|srv|tmp|proc|sys|dev|boot|bin|sbin|lib|run|mnt|media)\\/[^\\s\'"`,;)\\}\\]]+',
    caseInsensitive: false,
    color: '#3b8eea',
    ansiColor: 'blue',
    enabled: true
  }
]

export const BUILTIN_NETWORK_RULES: readonly TerminalHighlightRule[] = [
  {
    id: 'builtin-network-down',
    name: 'Down and shutdown',
    pattern: '\\b(?:administratively\\s+down|err-disabled|shutdown|notconnect|down|disabled|blocked|drop(?:ped)?|denied|deny|unreachable|flapping)\\b',
    caseInsensitive: true,
    color: '#f14c4c',
    ansiColor: 'red',
    bold: true,
    enabled: true
  },
  {
    id: 'builtin-network-up',
    name: 'Up and established',
    pattern: '\\b(?:established|up\\/up|connected|forwarding|permit(?:ted)?|allowed|full\\/dr|full\\/bdr|full\\/-|up)\\b',
    caseInsensitive: true,
    color: '#23d18b',
    ansiColor: 'green',
    bold: true,
    enabled: true
  },
  {
    id: 'builtin-network-routing',
    name: 'BGP, OSPF, and STP states',
    pattern: '\\b(?:idle|active|connect|opensent|openconfirm|init|2way|exstart|exchange|loading|listening|learning|standby|mismatch|half-duplex)\\b',
    caseInsensitive: true,
    color: '#e5c07b',
    ansiColor: 'yellow',
    bold: true,
    enabled: true
  },
  {
    id: 'builtin-network-iface-cisco',
    name: 'Cisco and switch interfaces',
    pattern: '\\b(?:(?:Ten|Forty|Hundred|Two)?GigabitEthernet|FastEthernet|Ethernet|Management|Loopback|Port-channel|Tunnel|BDI|Serial|Bundle-Ether|MgmtEth|Gi|Fa|Te|Fo|Hu|Eth|Et|Lo|Po|Tu|Se|Mgmt|Vl)\\d+(?:\\/\\d{1,3}){0,3}(?:\\.\\d+)?\\b',
    caseInsensitive: true,
    color: '#29b8db',
    ansiColor: 'cyan',
    bold: true,
    enabled: true
  },
  {
    id: 'builtin-network-iface-linux',
    name: 'Linux network interfaces',
    pattern: '\\b(?:eth|ens|enp\\d+s|eno|wlan|wlp\\d+s|bond|br|wg|tun|tap|veth|docker)\\d+(?:\\.\\d+)?\\b',
    caseInsensitive: true,
    color: '#29b8db',
    ansiColor: 'cyan',
    bold: true,
    enabled: true
  },
  {
    id: 'builtin-network-vlan-asn',
    name: 'VLANs and ASNs',
    pattern: '\\b(?:VLAN[\\s-]?\\d{1,4}|AS\\d{1,10})\\b',
    caseInsensitive: true,
    color: '#d670d6',
    ansiColor: 'magenta',
    enabled: true
  },
  {
    id: 'builtin-network-ipv4',
    name: 'IPv4 and CIDR',
    pattern: IPV4_PATTERN,
    caseInsensitive: false,
    color: '#3b8eea',
    ansiColor: 'blue',
    enabled: true
  },
  {
    id: 'builtin-network-ipv6',
    name: 'IPv6 address',
    pattern: IPV6_PATTERN,
    caseInsensitive: false,
    color: '#3b8eea',
    ansiColor: 'blue',
    enabled: true
  },
  {
    id: 'builtin-network-mac',
    name: 'MAC addresses',
    pattern: '\\b(?:[0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}\\b|\\b(?:[0-9a-fA-F]{4}\\.){2}[0-9a-fA-F]{4}\\b',
    caseInsensitive: false,
    color: '#d670d6',
    ansiColor: 'magenta',
    enabled: true
  }
]

export function defaultTerminalHighlightConfig(): TerminalHighlightConfig {
  return {
    defaultProfile: 'off',
    customRules: []
  }
}

interface GroupFrame {
  hasUnboundedQuantifier: boolean
  maxRepeat: number
  hasTopLevelAlt: boolean
  branches: string[]
  branchStart: number
  startIndex: number
}

interface ParsedQuantifier {
  unbounded: boolean
  maxRepeat: number
  endIndex: number
}

function parseQuantifierAt(pattern: string, idx: number): ParsedQuantifier | null {
  if (idx >= pattern.length) return null
  const ch = pattern[idx]
  if (ch === '*' || ch === '+') {
    const lazy = pattern[idx + 1] === '?' ? 1 : 0
    return { unbounded: true, maxRepeat: Infinity, endIndex: idx + lazy }
  }
  if (ch === '?') {
    const lazy = pattern[idx + 1] === '?' ? 1 : 0
    return { unbounded: false, maxRepeat: 1, endIndex: idx + lazy }
  }
  if (ch === '{') {
    const slice = pattern.slice(idx)
    const m = /^\{(\d+)(?:,(\d*))?\}/.exec(slice)
    if (!m) return null
    const min = Number(m[1])
    const maxRaw = m[2]
    const hasComma = m[0].includes(',')
    const unbounded = hasComma && maxRaw === ''
    const maxRepeat = unbounded ? Infinity : hasComma ? Number(maxRaw) : min
    const afterIdx = idx + m[0].length - 1
    const lazy = pattern[afterIdx + 1] === '?' ? 1 : 0
    return { unbounded, maxRepeat, endIndex: afterIdx + lazy }
  }
  return null
}

function groupBodyStart(pattern: string, openParenIdx: number): number {
  const after = openParenIdx + 1
  if (pattern[after] !== '?') return after
  const next = pattern[after + 1]
  if (next === ':' || next === '=' || next === '!') return after + 2
  if (next === '<') {
    const afterLt = pattern[after + 2]
    if (afterLt === '=' || afterLt === '!') return after + 3
    const closeAngle = pattern.indexOf('>', after + 2)
    if (closeAngle !== -1) return closeAngle + 1
  }
  return after
}

function matchesEmptyString(subpattern: string, caseInsensitive: boolean): boolean {
  try {
    const re = new RegExp(`^(?:${subpattern})$`, caseInsensitive ? 'i' : '')
    return re.test('')
  } catch {
    return false
  }
}

function hasQuantifierOutsideClass(subpattern: string): boolean {
  let escaped = false
  let inClass = false
  for (let i = 0; i < subpattern.length; i++) {
    const ch = subpattern[i]
    if (escaped) {
      escaped = false
      continue
    }
    if (ch === '\\') {
      escaped = true
      continue
    }
    if (inClass) {
      if (ch === ']') inClass = false
      continue
    }
    if (ch === '[') {
      inClass = true
      continue
    }
    if (ch === '*' || ch === '+' || ch === '?') return true
    if (ch === '{' && /^\{\d+(?:,\d*)?\}/.test(subpattern.slice(i))) return true
  }
  return false
}

function extractPlainLiteral(branch: string): string | null {
  if (!branch) return null
  let out = ''
  for (let i = 0; i < branch.length; i++) {
    const ch = branch[i]
    if (ch === '\\') {
      if (i + 1 >= branch.length) return null
      const esc = branch[i + 1]
      if ('dDwWsSbB123456789kxpPuU'.includes(esc)) return null
      out += esc
      i += 1
      continue
    }
    if ('^$.*+?()[]{}|'.includes(ch)) return null
    out += ch
  }
  return out.length > 0 ? out : null
}

function branchOverlaps(branches: string[], caseInsensitive: boolean): boolean {
  if (branches.length < 2) return false
  const normalized = branches.map((b) => b.trim()).filter(Boolean)
  if (normalized.length < 2) return true
  const folded = caseInsensitive ? normalized.map((b) => b.toLowerCase()) : normalized
  if (new Set(folded).size < folded.length) return true
  for (let i = 0; i < normalized.length; i++) {
    for (let j = i + 1; j < normalized.length; j++) {
      const a = normalized[i]
      const b = normalized[j]
      const litA = extractPlainLiteral(a.replace(/[?*+]+$/, ''))
      const litB = extractPlainLiteral(b.replace(/[?*+]+$/, ''))
      if (litA !== null && litB !== null) {
        const cmpA = caseInsensitive ? litA.toLowerCase() : litA
        const cmpB = caseInsensitive ? litB.toLowerCase() : litB
        if (cmpA.startsWith(cmpB) || cmpB.startsWith(cmpA)) return true
      }
      if ((a === '\\w' && b === '\\d') || (a === '\\d' && b === '\\w')) return true
      if (a.includes('.') || b.includes('.') || a.includes('[') || b.includes('[')) return true
    }
  }
  return false
}

export function validateHighlightPatternStatic(pattern: string, caseInsensitive: boolean): HighlightValidationResult {
  if (typeof pattern !== 'string' || pattern.trim().length === 0) {
    return { valid: false, error: 'Pattern is required.' }
  }
  if (pattern.length > MAX_HIGHLIGHT_PATTERN_LENGTH) {
    return { valid: false, error: `Pattern must be at most ${MAX_HIGHLIGHT_PATTERN_LENGTH} characters.` }
  }

  let escaped = false
  let inClass = false
  const stack: GroupFrame[] = []

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]
    if (escaped) {
      escaped = false
      if (!inClass && (/[1-9]/.test(ch) || ch === 'k')) {
        if (ch !== 'k' || pattern[i + 1] === '<') {
          return { valid: false, error: 'Backreferences are not allowed in highlight patterns.' }
        }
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
      }
      continue
    }
    if (ch === '[') {
      inClass = true
      continue
    }
    if (ch === '(') {
      const bodyStart = groupBodyStart(pattern, i)
      stack.push({
        hasUnboundedQuantifier: false,
        maxRepeat: 1,
        hasTopLevelAlt: false,
        branches: [],
        branchStart: bodyStart,
        startIndex: bodyStart
      })
      i = bodyStart - 1
      continue
    }
    if (ch === '|' && stack.length > 0) {
      const top = stack[stack.length - 1]
      top.hasTopLevelAlt = true
      top.branches.push(pattern.slice(top.branchStart, i))
      top.branchStart = i + 1
      continue
    }
    if (ch === ')' && stack.length > 0) {
      const frame = stack.pop()!
      if (frame.hasTopLevelAlt) {
        frame.branches.push(pattern.slice(frame.branchStart, i))
      }
      const q = parseQuantifierAt(pattern, i + 1)
      if (q) {
        const groupBody = pattern.slice(frame.startIndex, i)
        if ((q.unbounded || q.maxRepeat > 1) && matchesEmptyString(groupBody, caseInsensitive)) {
          return { valid: false, error: 'Repeated group must not match an empty string.' }
        }
        if (frame.hasUnboundedQuantifier && (q.unbounded || q.maxRepeat > 1)) {
          return { valid: false, error: 'Nested quantifiers are not allowed.' }
        }
        if (frame.maxRepeat > 1 && q.unbounded) {
          return { valid: false, error: 'Nested quantifiers are not allowed.' }
        }
        if (frame.maxRepeat > 1 && q.maxRepeat > 1 && frame.maxRepeat * q.maxRepeat > 32) {
          return { valid: false, error: 'Nested repetition count is too large.' }
        }
        if (frame.hasTopLevelAlt && (q.unbounded || q.maxRepeat > 1)) {
          for (const branch of frame.branches) {
            if (!branch || matchesEmptyString(branch, caseInsensitive)) {
              return { valid: false, error: 'Optional or empty alternation branch inside a repeated group is not allowed.' }
            }
            if (q.unbounded && hasQuantifierOutsideClass(branch)) {
              return { valid: false, error: 'Quantified alternation branch inside a repeated group is not allowed.' }
            }
          }
          if (q.unbounded) {
            const literals = frame.branches.map((b) => extractPlainLiteral(b))
            if (literals.some((l) => l === null) || branchOverlaps(frame.branches, caseInsensitive)) {
              return { valid: false, error: 'Overlapping alternation inside a repeated group is not allowed.' }
            }
          } else if (branchOverlaps(frame.branches, caseInsensitive)) {
            return { valid: false, error: 'Overlapping alternation inside a repeated group is not allowed.' }
          }
        }
        i = q.endIndex
      }
      if (stack.length > 0) {
        const parent = stack[stack.length - 1]
        if (frame.hasUnboundedQuantifier || q?.unbounded) {
          parent.hasUnboundedQuantifier = true
        }
        const combined = Math.max(frame.maxRepeat, q?.maxRepeat ?? 1)
        if (combined > parent.maxRepeat) {
          parent.maxRepeat = combined
        }
      }
      continue
    }

    const q = parseQuantifierAt(pattern, i)
    if (q && stack.length > 0) {
      const top = stack[stack.length - 1]
      if (q.unbounded) {
        top.hasUnboundedQuantifier = true
        top.maxRepeat = Infinity
      } else if (q.maxRepeat > top.maxRepeat) {
        top.maxRepeat = q.maxRepeat
      }
      i = q.endIndex
    }
  }

  let compiled: RegExp
  try {
    compiled = new RegExp(pattern, caseInsensitive ? 'gi' : 'g')
  } catch (err) {
    return { valid: false, error: err instanceof Error ? err.message : 'Invalid regular expression.' }
  }

  const emptyMatch = compiled.exec('')
  if (emptyMatch && emptyMatch[0].length === 0) {
    return { valid: false, error: 'Pattern must not match an empty string.' }
  }

  return { valid: true }
}

export function sanitizeHighlightRule(raw: unknown): TerminalHighlightRule | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (typeof r.id !== 'string' || !r.id.trim()) return null
  if (typeof r.name !== 'string' || !r.name.trim()) return null
  if (typeof r.pattern !== 'string') return null
  const caseInsensitive = Boolean(r.caseInsensitive)
  const validation = validateHighlightPatternStatic(r.pattern, caseInsensitive)
  if (!validation.valid) return null
  const color = typeof r.color === 'string' && HIGHLIGHT_HEX_COLOR_RE.test(r.color) ? r.color.toLowerCase() : '#f14c4c'
  const ansiColor =
    typeof r.ansiColor === 'string' && ANSI_PALETTE_COLORS.includes(r.ansiColor as AnsiPaletteColor)
      ? (r.ansiColor as AnsiPaletteColor)
      : undefined
  const background =
    typeof r.background === 'string' && HIGHLIGHT_HEX_COLOR_RE.test(r.background)
      ? r.background.toLowerCase()
      : undefined
  return {
    id: r.id.trim().slice(0, 64),
    name: r.name.trim().slice(0, MAX_HIGHLIGHT_RULE_NAME_LENGTH),
    pattern: r.pattern,
    caseInsensitive,
    color,
    ...(ansiColor ? { ansiColor } : {}),
    ...(background ? { background } : {}),
    ...(r.bold === true ? { bold: true } : {}),
    ...(r.underline === true ? { underline: true } : {}),
    enabled: r.enabled !== false
  }
}

export function sanitizeTerminalHighlightConfig(raw: unknown): TerminalHighlightConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return defaultTerminalHighlightConfig()
  }
  const obj = raw as Record<string, unknown>
  const defaultProfile =
    typeof obj.defaultProfile === 'string' && HIGHLIGHT_PROFILES.includes(obj.defaultProfile as HighlightProfileId)
      ? (obj.defaultProfile as HighlightProfileId)
      : 'off'
  const customRules: TerminalHighlightRule[] = []
  const seenIds = new Set<string>()
  if (Array.isArray(obj.customRules)) {
    for (const item of obj.customRules) {
      if (customRules.length >= MAX_CUSTOM_HIGHLIGHT_RULES) break
      const clean = sanitizeHighlightRule(item)
      if (!clean || seenIds.has(clean.id)) continue
      seenIds.add(clean.id)
      customRules.push(clean)
    }
  }
  return { defaultProfile, customRules }
}

export function parseHighlightRulesJson(text: string): TerminalHighlightRule[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('File is not valid JSON.')
  }
  let rawRules: unknown[]
  if (Array.isArray(parsed)) {
    rawRules = parsed
  } else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).rules)) {
    const bundle = parsed as Record<string, unknown>
    if (bundle.schemaVersion !== undefined && bundle.schemaVersion !== 1) {
      throw new Error('Unsupported ruleset schemaVersion.')
    }
    rawRules = bundle.rules as unknown[]
  } else {
    throw new Error('Expected a Ferry highlight rules bundle or JSON array of rules.')
  }
  if (rawRules.length > MAX_CUSTOM_HIGHLIGHT_RULES) {
    throw new Error(`Ruleset exceeds the maximum of ${MAX_CUSTOM_HIGHLIGHT_RULES} rules.`)
  }
  const rules: TerminalHighlightRule[] = []
  for (let i = 0; i < rawRules.length; i++) {
    const item = rawRules[i]
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`Rule ${i + 1} is not an object.`)
    }
    const r = item as Record<string, unknown>
    const withId = typeof r.id === 'string' && r.id.trim() ? r : { ...r, id: `imported-${i + 1}` }
    const pattern = typeof withId.pattern === 'string' ? withId.pattern : ''
    const check = validateHighlightPatternStatic(pattern, Boolean(withId.caseInsensitive))
    if (!check.valid) {
      throw new Error(`Rule ${i + 1}: ${check.error}`)
    }
    const clean = sanitizeHighlightRule(withId)
    if (!clean) {
      throw new Error(`Rule ${i + 1} is missing a valid name or pattern.`)
    }
    rules.push(clean)
  }
  return rules
}
