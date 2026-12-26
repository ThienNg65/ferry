import { randomUUID } from 'crypto'
import { open, readFile, rename, stat, unlink } from 'fs/promises'
import * as path from 'path'
import { host } from '../host/host'
import { handle } from './envelope'
import {
  optionalBoolean,
  optionalString,
  requireArray,
  requireEnum,
  requireNonEmptyString,
  requireObject,
  requireString,
  requireStringArray,
  validateSiteInput
} from './validation'
import { INVOKE_CHANNELS, type ExportSshConfigResult, type FileZillaImportResult, type ImportedSessionCandidate, type SessionFileImportResult, type Site, type SiteInput } from '../../shared/contract'
import { SshError } from '../ssh/errors'
import { SiteStore } from '../sites/SiteStore'
import { scanFileZillaFile, scanImportCandidates } from '../sites/SessionImporter'
import { scanSessionFile } from '../sites/sessionFileImport'
import { parseSitesBackup } from '../sites/sitesBackup'
import { formatSitesAsSshConfig } from '../sites/sshConfigExporter'
import { decryptVaultPayload, encryptVaultPayload, type FerryVaultSnippet } from '../sites/vaultCrypto'
import { AppSettingsStore } from '../app/AppSettingsStore'
import { BookmarkStore } from '../bookmarks/BookmarkStore'
import { LicenseService } from '../license/LicenseService'
import { requireJumpProxyForDuplicate, requireJumpProxyForNew, requireJumpProxyForUpdate, requireSiteSlots, withoutProOnlyConfigs } from '../license/gates'

async function writeFileAtomically(filePath: string, content: string): Promise<void> {
  const dir = path.dirname(filePath)
  const base = path.basename(filePath)
  const tmpPath = path.join(dir, `.${base}.${process.pid}.${randomUUID()}.tmp`)
  const handle = await open(tmpPath, 'wx', 0o600)
  let closed = false
  try {
    await handle.writeFile(content, 'utf8')
    await handle.sync()
    closed = true
    await handle.close()
    await rename(tmpPath, filePath)
  } catch (err) {
    if (!closed) {
      await handle.close().catch(() => {})
    }
    await unlink(tmpPath).catch(() => {})
    throw err
  }
}

export function registerSitesHandlers(): void {
  handle<Site[]>(INVOKE_CHANNELS.sitesList, () => {
    return SiteStore.getInstance().list()
  })

  handle<Site>(INVOKE_CHANNELS.sitesCreate, (input) => {
    const validated = validateSiteInput(input, INVOKE_CHANNELS.sitesCreate)
    requireSiteSlots(1)
    requireJumpProxyForNew(validated)
    return SiteStore.getInstance().create(validated)
  })

  handle<Site>(INVOKE_CHANNELS.sitesUpdate, (id, input) => {
    const siteId = requireNonEmptyString(id, 'id', INVOKE_CHANNELS.sitesUpdate)
    const validated = validateSiteInput(input, INVOKE_CHANNELS.sitesUpdate)
    requireJumpProxyForUpdate(siteId, validated)
    return SiteStore.getInstance().update(siteId, validated)
  })

  handle<void>(INVOKE_CHANNELS.sitesDelete, (id) => {
    const siteId = requireNonEmptyString(id, 'id', INVOKE_CHANNELS.sitesDelete)
    SiteStore.getInstance().delete(siteId)
    BookmarkStore.getInstance().deleteForSite(siteId)
    AppSettingsStore.getInstance().removeOpenTabSiteId(siteId)
  })

  handle<Site>(INVOKE_CHANNELS.sitesDuplicate, (id) => {
    const siteId = requireNonEmptyString(id, 'id', INVOKE_CHANNELS.sitesDuplicate)
    requireSiteSlots(1)
    requireJumpProxyForDuplicate(siteId)
    return SiteStore.getInstance().duplicate(siteId)
  })

  handle<ImportedSessionCandidate[]>(INVOKE_CHANNELS.sitesImportScan, (sshConfigPath?: unknown) => {
    return scanImportCandidates(optionalString(sshConfigPath, 'sshConfigPath', INVOKE_CHANNELS.sitesImportScan))
  })

  handle<FileZillaImportResult>(INVOKE_CHANNELS.sitesImportFileZilla, (filePath?: unknown) => {
    const resolved = requireNonEmptyString(filePath, 'filePath', INVOKE_CHANNELS.sitesImportFileZilla)
    return scanFileZillaFile(resolved)
  })

  handle<SessionFileImportResult>(INVOKE_CHANNELS.sitesImportSessionFile, (source?: unknown, filePath?: unknown) => {
    const channel = INVOKE_CHANNELS.sitesImportSessionFile
    return scanSessionFile(
      requireEnum(source, ['mobaxterm', 'termius'] as const, 'source', channel),
      requireNonEmptyString(filePath, 'filePath', channel)
    )
  })

  handle<string>(INVOKE_CHANNELS.sitesExport, () => {
    return SiteStore.getInstance().exportSites()
  })

  handle<ExportSshConfigResult>(INVOKE_CHANNELS.sitesExportSshConfig, (req?: unknown) => {
    const channel = INVOKE_CHANNELS.sitesExportSshConfig
    let siteIds: Set<string> | null = null
    let includeHeader = true

    if (req !== undefined && req !== null) {
      const obj = requireObject(req, channel)
      if (obj.siteIds !== undefined) {
        const rawIds = requireStringArray(obj.siteIds, 'siteIds', channel)
        const ids = new Set<string>()
        for (const entry of rawIds) {
          ids.add(requireNonEmptyString(entry, 'siteIds[]', channel))
        }
        siteIds = ids
      }
      includeHeader = optionalBoolean(obj.includeHeader, 'includeHeader', channel) ?? true
    }

    const allSites = SiteStore.getInstance().list()
    const targetSites = siteIds === null ? allSites : allSites.filter((s) => siteIds.has(s.id))
    return formatSitesAsSshConfig(targetSites, { includeHeader })
  })

  handle<{ imported: number; skipped: number; skippedPro: number } | null>(INVOKE_CHANNELS.sitesImportJson, async (filePathArg?: unknown) => {
    const filePath =
      optionalString(filePathArg, 'filePath', INVOKE_CHANNELS.sitesImportJson) ??
      (await host().pickOpenFile({ filters: [{ name: 'Ferry sites backup', extensions: ['json'] }] }))
    if (!filePath) {
      return null
    }
    const MAX_BACKUP_BYTES = 5 * 1024 * 1024
    const fileStats = await stat(filePath)
    if (fileStats.size > MAX_BACKUP_BYTES) {
      throw new SshError('VALIDATION', 'Sites backup file exceeds the 5 MB limit')
    }
    const incoming = parseSitesBackup(await readFile(filePath, 'utf-8'))
    const store = SiteStore.getInstance()
    const key = (host: string, port: number, username: string): string => `${host.toLowerCase()}:${port}:${username.toLowerCase()}`
    const existing = new Set(store.list().map((s) => key(s.host, s.port, s.username)))
    const eligible = withoutProOnlyConfigs(incoming).map((entry) =>
      LicenseService.getInstance().isPro() ? entry : { ...entry, terminalHighlightProfile: undefined }
    )
    const toCreate: SiteInput[] = []
    for (const input of eligible) {
      const k = key(input.host, input.port, input.username)
      if (existing.has(k)) {
        continue
      }
      existing.add(k)
      toCreate.push(input)
    }
    requireSiteSlots(toCreate.length)
    const created = store.createMany(toCreate)
    return {
      imported: created.length,
      skipped: eligible.length - created.length,
      skippedPro: incoming.length - eligible.length
    }
  })

  handle<{ filePath: string; siteCount: number; snippetCount: number } | null>(
    INVOKE_CHANNELS.sitesExportVault,
    async (req) => {
      const channel = INVOKE_CHANNELS.sitesExportVault
      const obj = requireObject(req, channel)
      const passphrase = requireNonEmptyString(obj.passphrase, 'passphrase', channel)
      const filePath = requireNonEmptyString(obj.filePath, 'filePath', channel)

      const store = SiteStore.getInstance()
      const sites: SiteInput[] = store.list().map((site) => {
        const secrets = store.getDecryptedSecrets(site.id)
        const jumpHosts = store.getDecryptedJumpHosts(site.id)
        const proxy = store.getDecryptedProxy(site.id)
        return {
          name: site.name,
          host: site.host,
          port: site.port,
          username: site.username,
          authMethod: site.authMethod,
          privateKeyPath: site.privateKeyPath,
          agentPath: site.agentPath,
          ...(site.forwardAgent ? { forwardAgent: true } : {}),
          remoteInitialPath: site.remoteInitialPath,
          localInitialPath: site.localInitialPath,
          group: site.group,
          environment: site.environment,
          ...(site.proxyMode === 'custom' && !proxy ? {} : { proxyMode: site.proxyMode }),
          ...(secrets.password ? { password: secrets.password } : {}),
          ...(secrets.passphrase ? { passphrase: secrets.passphrase } : {}),
          ...(jumpHosts.length > 0 ? { jumpHosts } : {}),
          ...(site.tunnels && site.tunnels.length > 0 ? { tunnels: site.tunnels } : {}),
          ...(site.terminalHighlightProfile ? { terminalHighlightProfile: site.terminalHighlightProfile } : {}),
          ...(site.proxyMode === 'custom' && proxy ? { proxy } : {})
        }
      })

      const customSnippets: FerryVaultSnippet[] = []
      if (obj.customSnippets !== undefined) {
        const rawSnippets = requireArray(obj.customSnippets, 'customSnippets', channel)
        for (const rawSnippet of rawSnippets.slice(0, 100)) {
          const s = requireObject(rawSnippet, channel)
          customSnippets.push({
            id: requireNonEmptyString(s.id, 'customSnippets[].id', channel),
            label: requireNonEmptyString(s.label, 'customSnippets[].label', channel),
            command: requireString(s.command, 'customSnippets[].command', channel),
            description: requireString(s.description, 'customSnippets[].description', channel)
          })
        }
      }
      const encrypted = await encryptVaultPayload(
        { exportedAt: new Date().toISOString(), sites, customSnippets },
        passphrase
      )
      await writeFileAtomically(filePath, encrypted)
      return { filePath, siteCount: sites.length, snippetCount: customSnippets.length }
    }
  )

  handle<{ imported: number; skipped: number; skippedPro: number; customSnippets: FerryVaultSnippet[] } | null>(
    INVOKE_CHANNELS.sitesImportVault,
    async (req) => {
      const channel = INVOKE_CHANNELS.sitesImportVault
      const obj = requireObject(req, channel)
      const passphrase = requireNonEmptyString(obj.passphrase, 'passphrase', channel)
      const explicitPath = optionalString(obj.filePath, 'filePath', channel)
      const filePath =
        explicitPath ||
        (await host().pickOpenFile({
          filters: [{ name: 'Ferry Encrypted Vault', extensions: ['ferryvault'] }]
        }))
      if (!filePath) return null

      const MAX_VAULT_BYTES = 10 * 1024 * 1024
      const fileStats = await stat(filePath)
      if (fileStats.size > MAX_VAULT_BYTES) {
        throw new SshError('VALIDATION', 'Vault file exceeds the 10 MB limit')
      }
      const payload = await decryptVaultPayload(await readFile(filePath, 'utf8'), passphrase)
      const store = SiteStore.getInstance()
      const key = (h: string, p: number, u: string): string => `${h.toLowerCase()}:${p}:${u.toLowerCase()}`
      const existing = new Set(store.list().map((s) => key(s.host, s.port, s.username)))
      const eligible = withoutProOnlyConfigs(payload.sites).map((entry) =>
        LicenseService.getInstance().isPro() ? entry : { ...entry, terminalHighlightProfile: undefined }
      )
      const toCreate: SiteInput[] = []
      for (const input of eligible) {
        const k = key(input.host, input.port, input.username)
        if (existing.has(k)) continue
        existing.add(k)
        toCreate.push(input)
      }
      requireSiteSlots(toCreate.length)
      const created = store.createMany(toCreate)
      return {
        imported: created.length,
        skipped: eligible.length - created.length,
        skippedPro: payload.sites.length - eligible.length,
        customSnippets: payload.customSnippets ?? []
      }
    }
  )
}
