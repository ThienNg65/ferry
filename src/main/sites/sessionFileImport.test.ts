import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { parseMobaXtermSessions, parseTermiusCsv, scanSessionFile } from './sessionFileImport'

function moba(name: string, type: number | string, fields: Record<number, string> = {}): string {
  const settings = Array.from({ length: 24 }, () => '')
  settings[0] = String(type)
  for (const [index, value] of Object.entries(fields)) settings[Number(index)] = value
  return `${name}=#109#${settings.join('%')}#MobaFont%10%0%0#0# #-1`
}

function ssh(name: string, host: string, extra: Record<number, string> = {}): string {
  return moba(name, 0, { 1: host, 2: '22', 3: 'deploy', ...extra })
}

function bookmarks(...lines: string[]): string {
  return ['[Bookmarks]', 'SubRep=', 'ImgNum=42', ...lines].join('\r\n')
}

const parseMoba = (...lines: string[]) => parseMobaXtermSessions(bookmarks(...lines), 'me')

const TERMIUS_HEADER = 'Groups,Label,Tags,Hostname/IP,Protocol,Port,Username,Password,SSH_KEY'
const parseTermius = (...lines: string[]) => parseTermiusCsv([TERMIUS_HEADER, ...lines].join('\n'), 'me')

describe('parseMobaXtermSessions', () => {
  it('reads a session line as exported', () => {
    const line =
      'web=#109#0%web.example.test%2222%deploy%%-1%-1%%%%%0%0%0%%%-1%0%0%0%%1080%%0%0%1#MobaFont%10%0%0%-1%15%236,236,236#0# #-1'
    expect(parseMoba(line)).toEqual({
      candidates: [{ source: 'mobaxterm', name: 'web', host: 'web.example.test', port: 2222, username: 'deploy' }],
      skipped: {}
    })
  })

  it('turns the folder path into the group and keeps the short name', () => {
    const text = [
      '[Bookmarks]',
      'SubRep=',
      ssh('root', 'root.example.test'),
      '[Bookmarks_1]',
      'SubRep=Clients\\Acme__DIEZE__1',
      'ImgNum=41',
      ssh('db', 'db.example.test'),
      '[Bookmarks_2]',
      ssh('loose', 'loose.example.test')
    ].join('\n')
    const { candidates } = parseMobaXtermSessions(text, 'me')
    expect(candidates.map((c) => [c.name, c.group])).toEqual([
      ['root', undefined],
      ['db', 'Clients/Acme#1'],
      ['loose', undefined]
    ])
  })

  it('reads the key path from field 14 for SSH and field 9 for SFTP', () => {
    const { candidates } = parseMoba(
      ssh('a', 'a.example.test', { 14: '_CurrentDrive_:\\keys\\a.pem' }),
      moba('b', 7, { 1: 'b.example.test', 3: 'ftp', 6: '/srv/www', 9: 'D:\\keys\\b.pem', 14: 'PROXY-SENTINEL' })
    )
    expect(candidates[0].privateKeyPath).toBe('C:\\keys\\a.pem')
    expect(candidates[0].remoteInitialPath).toBeUndefined()
    expect(candidates[1]).toMatchObject({ port: 22, privateKeyPath: 'D:\\keys\\b.pem', remoteInitialPath: '/srv/www' })
    expect(candidates[1].jumpHosts).toBeUndefined()
    expect(JSON.stringify(candidates)).not.toContain('PROXY-SENTINEL')
  })

  it('drops key paths it cannot resolve', () => {
    const { candidates } = parseMoba(
      ssh('a', 'a.example.test', { 14: '<none>' }),
      ssh('b', 'b.example.test', { 14: '_ProfileDir_\\.ssh\\id_rsa' }),
      ssh('c', 'c.example.test', { 14: 'C:\\k\u0001.pem' })
    )
    expect(candidates.map((c) => c.privateKeyPath)).toEqual([undefined, undefined, undefined])
  })

  it('maps one gateway to a jump host', () => {
    const { candidates } = parseMoba(
      ssh('a', 'a.example.test', { 8: 'gw.example.test', 9: '2200', 10: 'jump', 15: '_CurrentDrive_:\\keys\\gw.pem' })
    )
    expect(candidates[0].jumpHosts).toEqual([
      { host: 'gw.example.test', port: 2200, username: 'jump', authMethod: 'privateKey', privateKeyPath: 'C:\\keys\\gw.pem' }
    ])
  })

  it('maps several gateways in order and fills in missing ports and users', () => {
    const { candidates } = parseMoba(
      ssh('a', 'a.example.test', { 8: 'one.example.test__PIPE__two.example.test', 9: '22__PIPE__', 10: '__PIPE__<default>' })
    )
    expect(candidates[0].jumpHosts).toEqual([
      { host: 'one.example.test', port: 22, username: 'me', authMethod: 'password' },
      { host: 'two.example.test', port: 22, username: 'me', authMethod: 'password' }
    ])
  })

  it('adds no jump host when only the gateway port is set', () => {
    expect(parseMoba(ssh('a', 'a.example.test', { 9: '22' })).candidates[0].jumpHosts).toBeUndefined()
  })

  it('counts a row with an invalid gateway as malformed', () => {
    const result = parseMoba(ssh('a', 'a.example.test', { 8: 'bad host' }))
    expect(result).toEqual({ candidates: [], skipped: { malformed: 1 } })
  })

  it('unescapes names and usernames after splitting', () => {
    const { candidates } = parseMoba(
      ssh('a__PTVIRG__b__DBLQUO__c__PIPE__d', 'a.example.test', { 3: 'u__PERCENT__1__DIEZE__' })
    )
    expect(candidates[0]).toMatchObject({ name: 'a;b"c|d', username: 'u%1#' })
  })

  it('uses the default user for empty, <default> and saved credential names', () => {
    const { candidates } = parseMoba(
      ssh('a', 'a.example.test', { 3: '' }),
      ssh('b', 'b.example.test', { 3: '<default>' }),
      ssh('c', 'c.example.test', { 3: '[saved credential]' }),
      ssh('d', 'd.example.test', { 3: '[prod-creds]' })
    )
    expect(candidates.map((c) => c.username)).toEqual(['me', 'me', 'me', 'me'])
  })

  it('counts other session types by protocol, whatever their host looks like', () => {
    const result = parseMoba(
      moba('r1', 4, { 1: 'bad host' }),
      moba('r2', 4),
      moba('v', 5),
      moba('t', 1),
      moba('x', 99)
    )
    expect(result).toEqual({ candidates: [], skipped: { RDP: 2, VNC: 1, Telnet: 1, other: 1 } })
  })

  it('counts unusable rows as malformed', () => {
    const result = parseMoba(
      ssh('a', 'a.example.test', { 2: 'abc' }),
      ssh('b', 'b.example.test', { 2: '70000' }),
      ssh('c', 'bad host'),
      ssh('d', '*'),
      ssh('e', 'e.example.test', { 3: 'u\u0001' }),
      moba('f', 'x'),
      'g=#109'
    )
    expect(result).toEqual({ candidates: [], skipped: { malformed: 7 } })
  })

  it('falls back to the host when the session has no name', () => {
    expect(parseMoba(ssh('', 'a.example.test')).candidates[0].name).toBe('a.example.test')
  })

  it('keeps the first of an SSH and SFTP entry for one server', () => {
    const result = parseMoba(
      ssh('shell', 'a.example.test'),
      moba('files', 7, { 1: 'A.EXAMPLE.TEST', 2: '22', 3: 'Deploy' })
    )
    expect(result.candidates.map((c) => c.name)).toEqual(['shell'])
    expect(result.skipped).toEqual({ duplicate: 1 })
  })

  it('keeps servers that share an address behind different gateways', () => {
    const result = parseMoba(
      ssh('a', '10.0.0.5', { 8: 'gw1.example.test' }),
      ssh('b', '10.0.0.5', { 8: 'gw2.example.test' }),
      ssh('c', '10.0.0.5'),
      ssh('d', '10.0.0.5', { 8: 'GW1.example.test' })
    )
    expect(result.candidates.map((c) => c.name)).toEqual(['a', 'b', 'c'])
    expect(result.skipped).toEqual({ duplicate: 1 })
  })

  it('drops an SFTP entry for a server behind a gateway, even when it comes first', () => {
    const result = parseMoba(
      moba('files', 7, { 1: 'a.example.test', 2: '22', 3: 'deploy' }),
      ssh('shell', 'a.example.test', { 8: 'gw.example.test' })
    )
    expect(result.candidates.map((c) => c.name)).toEqual(['shell'])
    expect(result.skipped).toEqual({ duplicate: 1 })
  })

  it('keeps a # in a session name', () => {
    const { candidates } = parseMoba(ssh('a#b', 'a.example.test'), ssh('rack#1#2 = c', 'c.example.test'))
    expect(candidates.map((c) => c.name)).toEqual(['a#b', 'rack#1#2 = c'])
  })

  it('counts lines it cannot read as malformed', () => {
    expect(parseMoba('broken', 'also=broken', 'x#y', '').skipped).toEqual({ malformed: 3 })
  })

  it('reads only the Bookmarks sections of MobaXterm.ini', () => {
    const text = [
      '[Passwords]',
      ssh('secret', 'secret.example.test'),
      '[Bookmarks]',
      'SubRep=',
      ssh('a', 'a.example.test'),
      '[Credentials]',
      ssh('other', 'other.example.test')
    ].join('\n')
    expect(parseMobaXtermSessions(text, 'me').candidates.map((c) => c.name)).toEqual(['a'])
  })

  it('rejects a file without a Bookmarks section and does not quote it', () => {
    const parse = () => parseMobaXtermSessions('[Passwords]\nuser@host=SECRET-SENTINEL', 'me')
    expect(parse).toThrow(expect.objectContaining({ code: 'VALIDATION' }))
    expect(parse).not.toThrow(/SENTINEL/)
  })

  it('stays fast on a very long line', () => {
    const started = Date.now()
    parseMoba('='.repeat(200_000), `${'='.repeat(200_000)}#`, `=#${'1'.repeat(200_000)}`, '=a'.repeat(100_000), '=#1'.repeat(70_000))
    expect(Date.now() - started).toBeLessThan(1000)
  })
})

describe('parseTermiusCsv', () => {
  it('maps the template columns', () => {
    expect(parseTermius('Clients/Acme, web ,prod,web.example.test,ssh,2222,deploy,,')).toEqual({
      candidates: [
        { source: 'termius', name: 'web', host: 'web.example.test', port: 2222, username: 'deploy', group: 'Clients/Acme' }
      ],
      skipped: {}
    })
  })

  it('matches headers by name whatever their order and case', () => {
    const text = 'username,HOSTNAME/IP,label,port\r\ndeploy,web.example.test,web,22\r\n'
    expect(parseTermiusCsv(text, 'me').candidates).toEqual([
      { source: 'termius', name: 'web', host: 'web.example.test', port: 22, username: 'deploy' }
    ])
  })

  it('reads quoted commas, quotes and newlines', () => {
    const { candidates } = parseTermius(
      '"A, B","say ""hi""","line one\nline two",a.example.test,,,,,',
      ',b,,b.example.test,,,,,'
    )
    expect(candidates.map((c) => [c.group, c.name, c.username, c.port])).toEqual([
      ['A, B', 'say "hi"', 'me', 22],
      [undefined, 'b', 'me', 22]
    ])
  })

  it('imports SSH and SFTP and labels the rest without echoing the cell', () => {
    const result = parseTermius(
      ',a,,a.example.test,SSH,,,,',
      ',b,,b.example.test,sftp,,,,',
      ',c,,c.example.test,telnet,,,,',
      ',d,,d.example.test,SECRET-SENTINEL,,,,',
      ',e,,e.example.test,constructor,,,,',
      ',f,,f.example.test,__proto__,,,,'
    )
    expect(result.candidates.map((c) => c.name)).toEqual(['a', 'b'])
    expect(result.skipped).toEqual({ Telnet: 1, other: 3 })
  })

  it('counts bad ports, hosts, usernames and extra cells as malformed, and repeats as duplicate', () => {
    const result = parseTermius(
      ',a,,a.example.test,ssh,99999,,,',
      ',b,,bad host,ssh,,,,',
      ',c,,c.example.test,ssh,,"u\nx",,',
      ',d,,d.example.test,ssh,22,deploy,pa,ss,key',
      ',e,,e.example.test,ssh,22,deploy,,',
      ',f,,E.example.test,ssh,,Deploy,,',
      '',
      ',,,,,,,,'
    )
    expect(result.candidates.map((c) => c.name)).toEqual(['e'])
    expect(result.skipped).toEqual({ malformed: 4, duplicate: 1 })
  })

  it('falls back to the host when the label is empty', () => {
    expect(parseTermius(',,,a.example.test,,,,,').candidates[0].name).toBe('a.example.test')
  })

  it('never returns the Password or SSH_KEY values', () => {
    const result = parseTermius(
      ',a,,a.example.test,ssh,22,deploy,PASSWORD-SENTINEL,KEY-SENTINEL',
      ',b,,b.example.test,ssh,22,deploy,PASSWORD-SENTINEL,x,KEY-SENTINEL'
    )
    expect(JSON.stringify(result)).not.toContain('SENTINEL')
  })

  it('rejects a file without a host column and does not quote it', () => {
    const parse = () => parseTermiusCsv('Label,SECRET-SENTINEL\na,b', 'me')
    expect(parse).toThrow(/Hostname\/IP/)
    expect(parse).not.toThrow(/SENTINEL/)
  })

  it('rejects an unclosed quote, naming its line and nothing else', () => {
    const parse = () => parseTermius(',a,,a.example.test,,,,,', ',b,,b.example.test,,,,"SECRET-SENTINEL', ',c,,c,,,,,')
    expect(parse).toThrow(/line 3/)
    expect(parse).not.toThrow(/SENTINEL/)
  })
})

describe('scanSessionFile', () => {
  let dir: string

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ferry-session-import-'))
  })

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  async function write(name: string, content: string | Buffer): Promise<string> {
    const filePath = join(dir, name)
    await writeFile(filePath, content)
    return filePath
  }

  it('reads a windows-1252 export', async () => {
    const bytes = Buffer.from(bookmarks(ssh('caf\u00e9 X', 'a.example.test')), 'latin1')
    bytes[bytes.indexOf(' X') + 1] = 0x80
    const result = await scanSessionFile('mobaxterm', await write('ansi.mxtsessions', bytes))
    expect(result.candidates[0].name).toBe('caf\u00e9 \u20ac')
  })

  it('reads a UTF-8 file with a byte order mark', async () => {
    const filePath = await write('bom.csv', `\ufeffHostname/IP,Label\na.example.test,caf\u00e9`)
    const result = await scanSessionFile('termius', filePath)
    expect(result.candidates[0]).toMatchObject({ host: 'a.example.test', name: 'caf\u00e9' })
  })

  it('rejects a file over 5 MB', async () => {
    const filePath = await write('big.csv', Buffer.alloc(5 * 1024 * 1024 + 1, 'a'))
    await expect(scanSessionFile('termius', filePath)).rejects.toMatchObject({ code: 'VALIDATION' })
  })
})
