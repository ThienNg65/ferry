import { execFile } from 'child_process'
import { readFile } from 'fs/promises'
import * as os from 'os'
import * as path from 'path'
import { promisify } from 'util'
import { resolveWindowsRegPath } from '../host/windowsSystemBinary'
import { isStoreManaged } from '../host/distribution'
import { runConcurrent } from '../util/concurrency'
import type { FileZillaImportResult, ImportedSessionCandidate, JumpHostConfig } from '../../shared/contract'
import { decodeSessionName, listRegSubkeyPaths, parseDword, parseRegValues } from './regQuery'

export function safeDefaultUsername(): string {
  try {
    return os.userInfo().username
  } catch {
    return process.env.USER || process.env.USERNAME || ''
  }
}

function matchWildcard(pattern: string, text: string): boolean {
  let pi = 0
  let ti = 0
  let starIdx = -1
  let matchIdx = 0
  while (ti < text.length) {
    if (pi < pattern.length && (pattern[pi] === '?' || pattern[pi] === text[ti])) {
      pi += 1
      ti += 1
    } else if (pi < pattern.length && pattern[pi] === '*') {
      starIdx = pi
      matchIdx = ti
      pi += 1
    } else if (starIdx !== -1) {
      pi = starIdx + 1
      matchIdx += 1
      ti = matchIdx
    } else {
      return false
    }
  }
  while (pi < pattern.length && pattern[pi] === '*') {
    pi += 1
  }
  return pi === pattern.length
}

const execFileAsync = promisify(execFile)

const PUTTY_ROOT = 'HKCU\\Software\\SimonTatham\\PuTTY\\Sessions'
const WINSCP_ROOT = 'HKCU\\Software\\Martin Prikryl\\WinSCP 2\\Sessions'

/** Runs `reg query "<key>"` (no shell involved — `execFile` passes `key` as a single argv element). Returns null if the key doesn't exist or `reg` itself is unavailable, treated as "nothing found" rather than an error. */
async function regQuery(key: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(resolveWindowsRegPath(), ['query', key], {
      windowsHide: true,
      timeout: 5_000,
      maxBuffer: 2 * 1024 * 1024
    })
    return stdout
  } catch {
    return null
  }
}

/**
 * Scans PuTTY's saved sessions (`HKCU\Software\SimonTatham\PuTTY\Sessions`).
 * PuTTY never stores passwords, so there's nothing to skip there — only
 * host/port/username/key-path are ever present.
 */
export async function scanPuttySessions(
  /** Overridable only for unit tests (see SessionImporter.test.ts) — real callers never pass this, so the win32 gate below still applies to them. */
  queryFn?: (key: string) => Promise<string | null>,
  defaultUser: string = safeDefaultUsername()
): Promise<ImportedSessionCandidate[]> {
  if (!queryFn && process.platform !== 'win32') {
    return []
  }
  const query = queryFn ?? regQuery
  const listing = await query(PUTTY_ROOT)
  if (!listing) {
    return []
  }
  const candidates: ImportedSessionCandidate[] = []
  const subkeys = listRegSubkeyPaths(listing, PUTTY_ROOT)
  await runConcurrent(subkeys, 4, async (subkey) => {
    const rawName = subkey.slice(subkey.lastIndexOf('\\') + 1)
    const name = decodeSessionName(rawName)
    if (name === 'Default Settings') {
      return
    }
    const detail = await query(subkey)
    if (!detail) {
      return
    }
    const values = parseRegValues(detail)
    const host = values.get('HostName')
    if (!host) {
      return
    }
    const rawUser = values.get('UserName')?.trim()
    candidates.push({
      source: 'putty',
      name,
      host,
      port: parseDword(values.get('PortNumber'), 22),
      username: rawUser || defaultUser,
      privateKeyPath: values.get('PublicKeyFile') || undefined
    })
  })
  return candidates
}

/** Defensive bound on WinSCP folder-group nesting depth — this walks external registry data, not a structure Ferry controls. */
const MAX_WINSCP_DEPTH = 20

/**
 * Recursively visits one WinSCP session-or-folder-group node. `reg query
 * "<key>"` (no `/s`) returns both that key's own values AND its direct child
 * subkey paths in one call, so a folder-group node (no `HostName` of its
 * own) is detected by simply finding no host — and its children, which may
 * be further nested groups or real sessions, are always visited regardless,
 * since a folder-group and a real session could in principle coexist at the
 * same level.
 */
async function walkWinScpNode(
  subkey: string,
  ancestorNames: string[],
  candidates: ImportedSessionCandidate[],
  depth: number,
  queryFn: (key: string) => Promise<string | null>,
  defaultUser: string
): Promise<void> {
  if (depth > MAX_WINSCP_DEPTH) {
    return
  }
  const detail = await queryFn(subkey)
  if (!detail) {
    return
  }
  const rawName = subkey.slice(subkey.lastIndexOf('\\') + 1)
  const decoded = decodeSessionName(rawName)
  // Some WinSCP installs name a nested child key with its full path from the
  // Sessions root (not just the segment relative to its immediate parent) —
  // take only the last segment so it isn't doubled onto `ancestorNames`.
  const leafSegment = decoded.slice(decoded.lastIndexOf('/') + 1)
  const names = [...ancestorNames, leafSegment]
  const values = parseRegValues(detail)
  const host = values.get('HostName')
  if (host) {
    const rawUser = values.get('UserName')?.trim()
    candidates.push({
      source: 'winscp',
      name: names.join('/'),
      host,
      port: parseDword(values.get('PortNumber'), 22),
      username: rawUser || defaultUser,
      privateKeyPath: values.get('PublicKeyFile') || undefined,
      remoteInitialPath: values.get('RemoteDirectory') || undefined
    })
  }
  await runConcurrent(listRegSubkeyPaths(detail, subkey), 4, (child) =>
    walkWinScpNode(child, names, candidates, depth + 1, queryFn, defaultUser)
  )
}

/**
 * Scans WinSCP's saved sessions
 * (`HKCU\Software\Martin Prikryl\WinSCP 2\Sessions`), recursing into nested
 * folder groups (a session name containing further subkeys) so sessions
 * organized into folders aren't silently dropped — a nested session's
 * `name` is its full folder path, `/`-joined (e.g. `Work/Prod/db1`).
 * Deliberately does NOT import the stored password: WinSCP's own scheme
 * only reversibly obfuscates it (not real encryption), but re-implementing
 * that scheme without a way to validate it against a real WinSCP install
 * risks silently importing a wrong plaintext password with no visible error
 * — worse than just asking the user to retype it.
 */
export async function scanWinScpSessions(
  /** Overridable only for unit tests (see SessionImporter.test.ts) — real callers never pass this, so the win32 gate below still applies to them. */
  queryFn?: (key: string) => Promise<string | null>,
  defaultUser: string = safeDefaultUsername()
): Promise<ImportedSessionCandidate[]> {
  if (!queryFn && process.platform !== 'win32') {
    return []
  }
  const query = queryFn ?? regQuery
  const listing = await query(WINSCP_ROOT)
  if (!listing) {
    return []
  }
  const candidates: ImportedSessionCandidate[] = []
  await runConcurrent(listRegSubkeyPaths(listing, WINSCP_ROOT), 4, (subkey) =>
    walkWinScpNode(subkey, [], candidates, 0, query, defaultUser)
  )
  return candidates
}

interface SshConfigHost {
  alias: string
  hostName?: string
  user?: string
  port?: number
  identityFile?: string
  proxyJump?: string
}

function expandHome(p: string, home: string): string {
  return p === '~' || p.startsWith('~/') || p.startsWith('~\\') ? path.join(home, p.slice(1)) : p
}

export function parseSshConfig(
  text: string,
  home: string = os.homedir(),
  defaultUser: string = safeDefaultUsername()
): ImportedSessionCandidate[] {
  // Host patterns select candidates; only concrete aliases are imported.
  // Resolve each option in OpenSSH's first-matching-value-wins order.
  const sections: Array<{ patterns: string[]; options: Partial<SshConfigHost> }> = []
  const aliases: string[] = []
  let current: (typeof sections)[number] | undefined = { patterns: ['*'], options: {} }
  sections.push(current)
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const match = /^(\S+?)(?:\s*=\s*|\s+)(.+)$/.exec(line)
    if (!match) continue
    const key = match[1].toLowerCase()
    const args = [...match[2].matchAll(/(?:^|\s+)(?:"([^"]*)"|([^\s"#][^\s"]*)|(#.*$))/g)]
      .filter((token) => token[3] === undefined)
      .map((token) => token[1] ?? token[2])
    if (args.length === 0) continue
    const [value] = args
    if (key === 'host') {
      const patterns = args
      current = { patterns, options: {} }
      sections.push(current)
      for (const pattern of patterns) {
        if (!pattern.startsWith('!') && !/[*?]/.test(pattern) && !aliases.includes(pattern)) aliases.push(pattern)
      }
    } else if (key === 'match') {
      // Match conditions are intentionally unsupported.
      current = undefined
    } else if (current) {
      const options = current.options
      if (key === 'hostname' && options.hostName === undefined) options.hostName = value
      else if (key === 'user' && options.user === undefined) options.user = value
      else if (key === 'port' && options.port === undefined) {
        const port = Number(value)
        options.port = Number.isInteger(port) && port >= 1 && port <= 65535 ? port : 22
      } else if (key === 'identityfile' && options.identityFile === undefined) options.identityFile = expandHome(value.replace(/%%/g, '%'), home)
      else if (key === 'proxyjump' && options.proxyJump === undefined) options.proxyJump = value
    }
  }

  const matches = (patterns: string[], alias: string): boolean => {
    let positive = false
    for (const raw of patterns) {
      const negated = raw.startsWith('!')
      const pattern = negated ? raw.slice(1) : raw
      if (matchWildcard(pattern, alias)) {
        if (negated) return false
        positive = true
      }
    }
    return positive
  }

  const hosts: SshConfigHost[] = aliases.map((alias) => {
    const host: SshConfigHost = { alias }
    for (const section of sections) {
      if (!matches(section.patterns, alias)) continue
      for (const key of ['hostName', 'user', 'port', 'identityFile', 'proxyJump'] as const) {
        if (host[key] === undefined && section.options[key] !== undefined) {
          Object.assign(host, { [key]: section.options[key] })
        }
      }
    }
    return host
  })

  const byAlias = new Map(hosts.map((h) => [h.alias, h]))
  const parseValidPort = (raw: string | undefined): number => {
    const n = raw ? Number.parseInt(raw, 10) : 22
    return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : 22
  }

  const toHop = (spec: string): JumpHostConfig => {
    const known = byAlias.get(spec)
    if (known) {
      return {
        host: known.hostName ?? known.alias,
        port: known.port ?? 22,
        username: known.user ?? defaultUser,
        authMethod: known.identityFile ? 'privateKey' : 'password',
        privateKeyPath: known.identityFile
      }
    }
    const at = spec.indexOf('@')
    const username = at >= 0 ? spec.slice(0, at) : defaultUser
    const hostPort = spec.slice(at + 1)
    let host = hostPort
    let portStr: string | undefined
    if (hostPort.startsWith('[')) {
      const closeIdx = hostPort.indexOf(']')
      if (closeIdx !== -1) {
        host = hostPort.slice(1, closeIdx)
        if (hostPort[closeIdx + 1] === ':') {
          portStr = hostPort.slice(closeIdx + 2)
        }
      }
    } else {
      const firstColon = hostPort.indexOf(':')
      const lastColon = hostPort.lastIndexOf(':')
      if (firstColon !== -1 && firstColon === lastColon) {
        host = hostPort.slice(0, firstColon)
        portStr = hostPort.slice(firstColon + 1)
      }
    }
    return { host, port: parseValidPort(portStr), username, authMethod: 'password' }
  }

  return hosts.map((h) => ({
    source: 'sshconfig' as const,
    name: h.alias,
    host: h.hostName ?? h.alias,
    port: h.port ?? 22,
    username: h.user ?? defaultUser,
    privateKeyPath: h.identityFile,
    jumpHosts:
      h.proxyJump && h.proxyJump.toLowerCase() !== 'none'
        ? h.proxyJump.split(',').map((spec) => toHop(spec.trim()))
        : undefined
  }))
}

/** `filePath` is a user-picked config: in the Mac App Store sandbox `os.homedir()` is the app container, not the real home. */
export async function scanSshConfig(filePath?: string): Promise<ImportedSessionCandidate[]> {
  // Store builds never scan `~/.ssh` on their own: the user must pick the file (sandbox + guideline 5.1.1).
  if (!filePath && isStoreManaged()) return []
  return parseSshConfig(await readFile(filePath ?? path.join(os.homedir(), '.ssh', 'config'), 'utf-8'))
}

const MAX_FILEZILLA_DEPTH = 32

function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (full, entity: string) => {
    switch (entity) {
      case 'amp':
        return '&'
      case 'lt':
        return '<'
      case 'gt':
        return '>'
      case 'quot':
        return '"'
      case 'apos':
        return "'"
      default: {
        const code = entity.startsWith('#x')
          ? Number.parseInt(entity.slice(2), 16)
          : Number.parseInt(entity.slice(1), 10)
        return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full
      }
    }
  })
}

export function decodeFileZillaRemoteDir(raw: string): string | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  if (trimmed.startsWith('/')) return trimmed

  let pos = 0
  const readInt = (): number | null => {
    while (pos < trimmed.length && trimmed[pos] === ' ') pos += 1
    const start = pos
    while (pos < trimmed.length && trimmed[pos] >= '0' && trimmed[pos] <= '9') pos += 1
    if (pos === start) return null
    return Number.parseInt(trimmed.slice(start, pos), 10)
  }

  const serverType = readInt()
  const prefixLen = readInt()
  if (serverType !== 1 || prefixLen === null || prefixLen < 0) return undefined
  if (prefixLen > 0) {
    if (pos < trimmed.length && trimmed[pos] === ' ') pos += 1
    if (pos + prefixLen > trimmed.length) return undefined
    pos += prefixLen
  }

  const segments: string[] = []
  while (pos < trimmed.length) {
    while (pos < trimmed.length && trimmed[pos] === ' ') pos += 1
    if (pos >= trimmed.length) break
    const segLen = readInt()
    if (segLen === null || segLen < 0) return undefined
    if (trimmed[pos] !== ' ') return undefined
    pos += 1
    if (pos + segLen > trimmed.length) return undefined
    segments.push(trimmed.slice(pos, pos + segLen))
    pos += segLen
  }
  return segments.length === 0 ? '/' : `/${segments.join('/')}`
}

export function parseFileZillaXml(
  xmlText: string,
  defaultUser: string = safeDefaultUsername()
): FileZillaImportResult {
  const text = xmlText.replace(/^\uFEFF/, '')
  const trimmed = text.trim()
  if (!trimmed) {
    throw new Error('Invalid FileZilla sitemanager.xml: file is empty')
  }

  const tagStack: string[] = []
  const folderStack: string[] = []
  let serversDepth: number | null = null
  let sawServers = false
  let inServer = false
  let serverFields: Record<string, string> = {}
  let activeField: string | null = null
  let activeFieldBuf = ''
  let capturingFolderName = false
  let folderNameBuf = ''

  const candidates: ImportedSessionCandidate[] = []
  let skippedNonSftp = 0

  let i = 0
  while (i < text.length) {
    const lt = text.indexOf('<', i)
    if (lt === -1) {
      const trailing = text.slice(i)
      if (tagStack.length > 0 && trailing.trim()) {
        throw new Error('Invalid FileZilla sitemanager.xml: unexpected trailing text')
      }
      break
    }

    if (lt > i) {
      const chunk = text.slice(i, lt)
      if (activeField !== null) {
        activeFieldBuf += chunk
      } else if (capturingFolderName) {
        folderNameBuf += chunk
      }
    }

    if (text.startsWith('<!--', lt)) {
      const endComment = text.indexOf('-->', lt + 4)
      if (endComment === -1) {
        throw new Error('Invalid FileZilla sitemanager.xml: unclosed XML comment')
      }
      i = endComment + 3
      continue
    }

    if (text.startsWith('<?', lt)) {
      const endPi = text.indexOf('?>', lt + 2)
      if (endPi === -1) {
        throw new Error('Invalid FileZilla sitemanager.xml: unclosed processing instruction')
      }
      i = endPi + 2
      continue
    }

    const gt = text.indexOf('>', lt + 1)
    if (gt === -1) {
      throw new Error('Invalid FileZilla sitemanager.xml: unclosed tag')
    }

    const rawTag = text.slice(lt + 1, gt).trim()
    if (!rawTag) {
      throw new Error('Invalid FileZilla sitemanager.xml: empty tag')
    }

    const isClosing = rawTag.startsWith('/')
    const isSelfClosing = !isClosing && rawTag.endsWith('/')
    const tagBody = (isClosing ? rawTag.slice(1) : isSelfClosing ? rawTag.slice(0, -1) : rawTag).trim()
    const tagName = tagBody.split(/\s+/)[0]
    if (!tagName || !/^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(tagName)) {
      throw new Error('Invalid FileZilla sitemanager.xml: malformed tag name')
    }

    const flushFolderName = (): void => {
      if (capturingFolderName && folderStack.length > 0) {
        folderStack[folderStack.length - 1] = decodeXmlEntities(folderNameBuf).trim()
        capturingFolderName = false
        folderNameBuf = ''
      }
    }

    if (isClosing) {
      const expected = tagStack.pop()
      if (expected !== tagName) {
        throw new Error(`Invalid FileZilla sitemanager.xml: mismatched </${tagName}>`)
      }
      if (serversDepth !== null) {
        if (inServer && activeField === tagName) {
          if (tagName !== 'Pass') {
            serverFields[tagName] = decodeXmlEntities(activeFieldBuf).trim()
          }
          activeField = null
          activeFieldBuf = ''
        } else if (inServer && tagName === 'Server') {
          inServer = false
          const protocol = serverFields.Protocol?.trim()
          if (protocol === '1') {
            const host = serverFields.Host?.trim()
            if (host) {
              const parsedPort = serverFields.Port ? Number.parseInt(serverFields.Port, 10) : 22
              const port = Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 22
              const leafName = serverFields.Name?.trim() || host
              const prefix = folderStack.filter((seg) => seg.length > 0)
              const name = [...prefix, leafName].join('/')
              const username = serverFields.User?.trim() || defaultUser
              const privateKeyPath = serverFields.Keyfile?.trim() || undefined
              const remoteInitialPath = decodeFileZillaRemoteDir(serverFields.RemoteDir ?? '')
              candidates.push({
                source: 'filezilla',
                name,
                host,
                port,
                username,
                privateKeyPath,
                remoteInitialPath
              })
            }
          } else {
            skippedNonSftp += 1
          }
          serverFields = {}
        } else if (tagName === 'Folder' && folderStack.length > 0) {
          flushFolderName()
          folderStack.pop()
        } else if (tagName === 'Servers' && tagStack.length === serversDepth) {
          serversDepth = null
        }
      }
    } else if (!isSelfClosing) {
      if (tagStack.length >= MAX_FILEZILLA_DEPTH + 10) {
        throw new Error('Invalid FileZilla sitemanager.xml: nesting depth exceeded')
      }
      if (serversDepth !== null) {
        if (tagName === 'Folder' && !inServer) {
          flushFolderName()
          if (folderStack.length < MAX_FILEZILLA_DEPTH) {
            folderStack.push('')
            capturingFolderName = true
            folderNameBuf = ''
          }
        } else if (tagName === 'Server' && !inServer) {
          flushFolderName()
          inServer = true
          serverFields = {}
          activeField = null
          activeFieldBuf = ''
        } else if (inServer && activeField === null) {
          activeField = tagName
          activeFieldBuf = ''
        }
      } else if (tagName === 'Servers') {
        sawServers = true
        serversDepth = tagStack.length
      }
      tagStack.push(tagName)
    } else if (serversDepth !== null && tagName === 'Folder' && !inServer) {
      flushFolderName()
    }

    i = gt + 1
  }

  if (tagStack.length > 0) {
    throw new Error(`Invalid FileZilla sitemanager.xml: unclosed <${tagStack[tagStack.length - 1]}>`)
  }
  if (!sawServers) {
    throw new Error('Invalid FileZilla sitemanager.xml: missing <Servers> element')
  }

  return { candidates, skippedNonSftp }
}

export function defaultFileZillaPath(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir()
): string {
  if (platform === 'win32') {
    const appData = env.APPDATA || path.join(home, 'AppData', 'Roaming')
    return path.join(appData, 'FileZilla', 'sitemanager.xml')
  }
  return path.join(home, '.config', 'filezilla', 'sitemanager.xml')
}

export async function scanFileZillaFile(filePath: string): Promise<FileZillaImportResult> {
  const xml = await readFile(filePath, 'utf-8')
  return parseFileZillaXml(xml)
}

export async function scanFileZillaSessions(filePath?: string): Promise<ImportedSessionCandidate[]> {
  if (!filePath && isStoreManaged()) return []
  const result = await scanFileZillaFile(filePath ?? defaultFileZillaPath())
  return result.candidates
}

/** Scans every supported source. One source failing (e.g. a locked-down registry) doesn't hide results from the other. */
export async function scanImportCandidates(
  sshConfigPath?: string,
  fileZillaPath?: string
): Promise<ImportedSessionCandidate[]> {
  const [putty, winscp, sshConfig, fileZilla] = await Promise.all([
    scanPuttySessions().catch(() => []),
    scanWinScpSessions().catch(() => []),
    scanSshConfig(sshConfigPath).catch(() => []),
    scanFileZillaSessions(fileZillaPath).catch(() => [])
  ])
  return [...winscp, ...putty, ...sshConfig, ...fileZilla]
}
