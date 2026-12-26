import { randomUUID } from 'crypto'
import { readFile, stat } from 'fs/promises'
import {
  INVOKE_CHANNELS,
  MAX_CUSTOM_HIGHLIGHT_RULES,
  parseHighlightRulesJson,
  type HighlightValidationResult,
  type TerminalHighlightConfig,
  type TerminalHighlightExportBundle,
  type TerminalHighlightImportResult,
  type TerminalHighlightRule
} from '../../shared/contract'
import { AppSettingsStore } from '../app/AppSettingsStore'
import { host } from '../host/host'
import { requirePro } from '../license/LicenseService'
import { SshError } from '../ssh/errors'
import { validateHighlightConfigInput, validateHighlightPatternSafe } from '../terminal/highlightValidation'
import { handle } from './envelope'
import { failValidation, optionalString, requireBoolean, requireObject, requireString } from './validation'

const MAX_IMPORT_BYTES = 1024 * 1024

function ruleIdentityChanged(prev: TerminalHighlightRule, next: TerminalHighlightRule): boolean {
  return (
    prev.name !== next.name ||
    prev.pattern !== next.pattern ||
    prev.caseInsensitive !== next.caseInsensitive ||
    prev.color !== next.color ||
    (prev.ansiColor ?? '') !== (next.ansiColor ?? '') ||
    (prev.background ?? '') !== (next.background ?? '') ||
    Boolean(prev.bold) !== Boolean(next.bold) ||
    Boolean(prev.underline) !== Boolean(next.underline)
  )
}

function requiresProForConfigUpdate(current: TerminalHighlightConfig, next: TerminalHighlightConfig): boolean {
  if (next.defaultProfile !== current.defaultProfile && (next.defaultProfile === 'network' || next.defaultProfile === 'custom')) {
    return true
  }
  const prevById = new Map(current.customRules.map((r, index) => [r.id, { rule: r, index }]))
  let lastPrevIndex = -1
  for (const nextRule of next.customRules) {
    const found = prevById.get(nextRule.id)
    if (!found) {
      return true
    }
    if (found.index < lastPrevIndex) {
      return true
    }
    lastPrevIndex = found.index
    if (ruleIdentityChanged(found.rule, nextRule)) {
      return true
    }
    if (!found.rule.enabled && nextRule.enabled) {
      return true
    }
  }
  return false
}

export function registerTerminalHighlightHandlers(): void {
  handle<TerminalHighlightConfig>(INVOKE_CHANNELS.terminalHighlightGetConfig, () => {
    return AppSettingsStore.getInstance().getTerminalHighlightConfig()
  })

  handle<TerminalHighlightConfig>(INVOKE_CHANNELS.terminalHighlightSetConfig, (payload) => {
    const next = validateHighlightConfigInput(payload, INVOKE_CHANNELS.terminalHighlightSetConfig)
    const current = AppSettingsStore.getInstance().getTerminalHighlightConfig()
    if (requiresProForConfigUpdate(current, next)) {
      requirePro('terminal_highlighting')
    }
    return AppSettingsStore.getInstance().setTerminalHighlightConfig(next)
  })

  handle<HighlightValidationResult>(INVOKE_CHANNELS.terminalHighlightValidateRule, (payload) => {
    const channel = INVOKE_CHANNELS.terminalHighlightValidateRule
    const obj = requireObject(payload, channel)
    const pattern = requireString(obj.pattern, 'pattern', channel)
    const caseInsensitive = requireBoolean(obj.caseInsensitive, 'caseInsensitive', channel)
    return validateHighlightPatternSafe(pattern, caseInsensitive)
  })

  handle<string>(INVOKE_CHANNELS.terminalHighlightExportJson, () => {
    const config = AppSettingsStore.getInstance().getTerminalHighlightConfig()
    const bundle: TerminalHighlightExportBundle = {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      rules: config.customRules
    }
    return JSON.stringify(bundle, null, 2)
  })

  handle<TerminalHighlightImportResult | null>(INVOKE_CHANNELS.terminalHighlightImportJson, async (req?: unknown) => {
    const channel = INVOKE_CHANNELS.terminalHighlightImportJson
    requirePro('terminal_highlighting')

    const obj = req !== undefined && req !== null ? requireObject(req, channel) : {}
    const mode = obj.mode === 'replace' ? 'replace' : 'merge'
    const inlineJson = optionalString(obj.json, 'json', channel)
    let rawJson = inlineJson

    if (rawJson === undefined) {
      const explicitPath = optionalString(obj.filePath, 'filePath', channel)
      const filePath =
        explicitPath ??
        (await host().pickOpenFile({
          filters: [{ name: 'Ferry Highlight Rules', extensions: ['json'] }]
        }))
      if (!filePath) {
        return null
      }
      const fileStats = await stat(filePath)
      if (fileStats.size > MAX_IMPORT_BYTES) {
        throw new SshError('VALIDATION', 'Highlight rules file exceeds the 1 MB limit')
      }
      rawJson = await readFile(filePath, 'utf8')
    } else if (Buffer.byteLength(rawJson, 'utf8') > MAX_IMPORT_BYTES) {
      throw new SshError('VALIDATION', 'Highlight rules payload exceeds the 1 MB limit')
    }

    let parsedRules: TerminalHighlightRule[]
    try {
      parsedRules = parseHighlightRulesJson(rawJson)
    } catch (err) {
      failValidation(channel, err instanceof Error ? err.message : String(err))
    }

    for (const rule of parsedRules) {
      const safe = validateHighlightPatternSafe(rule.pattern, rule.caseInsensitive)
      if (!safe.valid) {
        failValidation(channel, `Rule "${rule.name}": ${safe.error ?? 'Unsafe pattern'}`)
      }
    }

    const current = AppSettingsStore.getInstance().getTerminalHighlightConfig()
    if (mode === 'replace') {
      const seenIds = new Set<string>()
      const nextRules: TerminalHighlightRule[] = parsedRules.slice(0, MAX_CUSTOM_HIGHLIGHT_RULES).map((r) => {
        let id = r.id
        if (seenIds.has(id)) {
          id = randomUUID()
        }
        seenIds.add(id)
        return { ...r, id }
      })
      const config = AppSettingsStore.getInstance().setTerminalHighlightConfig({
        ...current,
        customRules: nextRules
      })
      return {
        imported: nextRules.length,
        skipped: parsedRules.length - nextRules.length,
        config
      }
    }

    const existingIds = new Set(current.customRules.map((r) => r.id))
    const existingKeys = new Set(
      current.customRules.map((r) => `${r.pattern}\0${r.caseInsensitive ? 'i' : ''}\0${r.name.toLowerCase()}`)
    )
    const nextRules = [...current.customRules]
    let imported = 0
    let skipped = 0

    for (const rule of parsedRules) {
      const key = `${rule.pattern}\0${rule.caseInsensitive ? 'i' : ''}\0${rule.name.toLowerCase()}`
      if (existingKeys.has(key) || nextRules.length >= MAX_CUSTOM_HIGHLIGHT_RULES) {
        skipped += 1
        continue
      }
      const id = existingIds.has(rule.id) ? randomUUID() : rule.id
      existingIds.add(id)
      existingKeys.add(key)
      nextRules.push({ ...rule, id })
      imported += 1
    }

    const config = AppSettingsStore.getInstance().setTerminalHighlightConfig({
      ...current,
      customRules: nextRules
    })
    return { imported, skipped, config }
  })
}
