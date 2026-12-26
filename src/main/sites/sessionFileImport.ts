import { readFile, stat } from 'fs/promises'
import type { ImportedSessionCandidate, JumpHostConfig, SessionFileImportResult, SessionFileSource } from '../../shared/contract'
import { jumpRoute } from '../../shared/jumpRoute'
import { SshError } from '../ssh/errors'
import { hasControlChar, isValidHostToken } from '../ssh/PortForwardingManager'
import { safeDefaultUsername } from './SessionImporter'

const MAX_SESSION_FILE_BYTES = 5 * 1024 * 1024

const MOBA_TYPE_LABELS = new Map([
  ['1', 'Telnet'],
  ['2', 'Rsh'],
  ['3', 'XDMCP'],
  ['4', 'RDP'],
  ['5', 'VNC'],
  ['6', 'FTP'],
  ['8', 'Serial'],
  ['9', 'File'],
  ['10', 'Shell'],
  ['11', 'Browser'],
  ['12', 'Cygwin'],
  ['13', 'Mosh'],
  ['14', 'S3'],
  ['15', 'WSL']
])

const TERMIUS_PROTOCOL_LABELS = new Map([
  ['telnet', 'Telnet'],
  ['rdp', 'RDP'],
  ['vnc', 'VNC'],
  ['ftp', 'FTP'],
  ['serial', 'Serial'],
  ['mosh', 'Mosh']
])

const MOBA_ESCAPES: Record<string, string> = { PTVIRG: ';', DBLQUO: '"', PIPE: '|', PERCENT: '%', DIEZE: '#' }

function unescapeMoba(value = ''): string {
  return value.replace(/__(PTVIRG|DBLQUO|PIPE|PERCENT|DIEZE)__/g, (_, token: string) => MOBA_ESCAPES[token])
}

function parsePort(raw: string): number | null {
  if (!raw) return 22
  const port = /^\d{1,5}$/.test(raw) ? Number(raw) : 0
  return port >= 1 && port <= 65535 ? port : null
}

function createCollector(source: SessionFileSource) {
  const result: SessionFileImportResult = { candidates: [], skipped: {} }
  const routes = new Map<string, Set<string>>()
  const skip = (label: string): void => {
    result.skipped[label] = (result.skipped[label] ?? 0) + 1
  }
  const add = (candidate: Omit<ImportedSessionCandidate, 'source'>, anyRoute = false): void => {
    const address = `${candidate.host.toLowerCase()}:${candidate.port}:${candidate.username.toLowerCase()}`
    const route = jumpRoute(candidate.jumpHosts)
    const seen = routes.get(address) ?? new Set<string>()
    if (anyRoute ? seen.size > 0 : seen.has(route)) {
      skip('duplicate')
      return
    }
    routes.set(address, seen.add(route))
    result.candidates.push({ source, ...candidate })
  }
  return { result, skip, add }
}

function mobaUsername(raw: string | undefined, defaultUser: string): string {
  const username = unescapeMoba(raw).trim()
  return !username || username === '<default>' || /^\[.*\]$/.test(username) ? defaultUser : username
}

function mobaKeyPath(raw: string | undefined): string | undefined {
  const keyPath = unescapeMoba(raw).trim().replace(/^_CurrentDrive_:/, 'C:')
  if (!keyPath || keyPath === '<none>' || hasControlChar(keyPath) || /^_[A-Za-z]+_/.test(keyPath)) return undefined
  return keyPath
}

function mobaEndpoint(
  rawHost: string | undefined,
  rawPort: string | undefined,
  rawUser: string | undefined,
  defaultUser: string
): { host: string; port: number; username: string } | null {
  const host = unescapeMoba(rawHost).trim()
  const port = parsePort((rawPort ?? '').trim())
  const username = mobaUsername(rawUser, defaultUser)
  if (!isValidHostToken(host, false) || port === null || hasControlChar(username)) return null
  return { host, port, username }
}

function mobaJumpHosts(fields: string[], defaultUser: string): JumpHostConfig[] | null | undefined {
  if (!fields[8]) return undefined
  const [hosts, ports, users, keys] = [8, 9, 10, 15].map((index) => (fields[index] ?? '').split('__PIPE__'))
  const hops: JumpHostConfig[] = []
  for (let i = 0; i < hosts.length; i += 1) {
    const endpoint = mobaEndpoint(hosts[i], ports[i], users[i], defaultUser)
    if (!endpoint) return null
    const privateKeyPath = mobaKeyPath(keys[i])
    hops.push({ ...endpoint, authMethod: privateKeyPath ? 'privateKey' : 'password', privateKeyPath })
  }
  return hops
}

export function parseMobaXtermSessions(text: string, defaultUser: string = safeDefaultUsername()): SessionFileImportResult {
  const { result, skip, add } = createCollector('mobaxterm')
  let inBookmarks = false
  let sawBookmarks = false
  let group: string | undefined
  const sftpEntries: Omit<ImportedSessionCandidate, 'source'>[] = []

  for (const rawLine of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.startsWith('[') && line.endsWith(']')) {
      inBookmarks = /^\[Bookmarks(_\d+)?\]$/.test(line)
      sawBookmarks ||= inBookmarks
      group = undefined
      continue
    }
    if (!inBookmarks) continue
    if (line.startsWith('SubRep=')) {
      const segments = line.slice('SubRep='.length).split('\\').map((segment) => unescapeMoba(segment).trim())
      group = segments.filter(Boolean).join('/') || undefined
      continue
    }
    const equals = line.search(/=[^=#]*#\d+#\d/)
    if (equals < 0) {
      if (line && !line.startsWith('ImgNum=')) skip('malformed')
      continue
    }

    const fields = line.slice(equals + 1).split('#')[2]?.split('%') ?? []
    const type = fields[0] ?? ''
    if (type !== '0' && type !== '7') {
      skip(/^\d+$/.test(type) ? (MOBA_TYPE_LABELS.get(type) ?? 'other') : 'malformed')
      continue
    }
    const isSsh = type === '0'
    const endpoint = mobaEndpoint(fields[1], fields[2], fields[3], defaultUser)
    const jumpHosts = isSsh ? mobaJumpHosts(fields, defaultUser) : undefined
    if (!endpoint || jumpHosts === null) {
      skip('malformed')
      continue
    }
    const remoteDir = isSsh ? '' : unescapeMoba(fields[6]).trim()
    const candidate = {
      name: unescapeMoba(line.slice(0, equals)).trim() || endpoint.host,
      ...endpoint,
      privateKeyPath: mobaKeyPath(fields[isSsh ? 14 : 9]),
      remoteInitialPath: remoteDir && !hasControlChar(remoteDir) ? remoteDir : undefined,
      jumpHosts,
      group
    }
    if (isSsh) add(candidate)
    else sftpEntries.push(candidate)
  }
  for (const candidate of sftpEntries) add(candidate, true)

  if (!sawBookmarks) {
    throw new SshError('VALIDATION', 'No [Bookmarks] section found. Choose a MobaXterm .mxtsessions export or MobaXterm.ini.')
  }
  return result
}

function readCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  let line = 1
  let quoteLine = 0

  const endRow = (): void => {
    row.push(cell)
    if (row.some((value) => value.trim())) rows.push(row)
    row = []
    cell = ''
  }

  for (let i = 0; i < source.length; i += 1) {
    const char = source[i]
    if (char === '\n') line += 1
    if (quoted) {
      if (char !== '"') cell += char
      else if (source[i + 1] === '"') {
        cell += '"'
        i += 1
      } else quoted = false
    } else if (char === '"' && !cell) {
      quoted = true
      quoteLine = line
    } else if (char === ',') {
      row.push(cell)
      cell = ''
    } else if (char === '\n') endRow()
    else cell += char
  }

  if (quoted) {
    throw new SshError('VALIDATION', `Termius CSV: unclosed quote starting on line ${quoteLine}`)
  }
  endRow()
  return rows
}

export function parseTermiusCsv(text: string, defaultUser: string = safeDefaultUsername()): SessionFileImportResult {
  const { result, skip, add } = createCollector('termius')
  const [headerRow = [], ...rows] = readCsv(text)
  const header = headerRow.map((name) => name.trim().toLowerCase())
  if (!header.includes('hostname/ip')) {
    throw new SshError('VALIDATION', 'Termius CSV: missing the Hostname/IP column')
  }

  for (const row of rows) {
    if (row.length > header.length) {
      skip('malformed')
      continue
    }
    const cell = (name: string): string => (row[header.indexOf(name)] ?? '').trim()
    const protocol = cell('protocol').toLowerCase()
    if (protocol && protocol !== 'ssh' && protocol !== 'sftp') {
      skip(TERMIUS_PROTOCOL_LABELS.get(protocol) ?? 'other')
      continue
    }
    const host = cell('hostname/ip')
    const port = parsePort(cell('port'))
    const username = cell('username') || defaultUser
    if (!isValidHostToken(host, false) || port === null || hasControlChar(username)) {
      skip('malformed')
      continue
    }
    add({ name: cell('label') || host, host, port, username, group: cell('groups') || undefined })
  }
  return result
}

function decodeSessionFile(bytes: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

export async function scanSessionFile(source: SessionFileSource, filePath: string): Promise<SessionFileImportResult> {
  if ((await stat(filePath)).size > MAX_SESSION_FILE_BYTES) {
    throw new SshError('VALIDATION', 'Session file exceeds the 5 MB limit')
  }
  const text = decodeSessionFile(await readFile(filePath))
  return source === 'mobaxterm' ? parseMobaXtermSessions(text) : parseTermiusCsv(text)
}
