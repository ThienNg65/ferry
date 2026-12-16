import { describe, expect, it, vi } from 'vitest'

/**
 * Only `pickSecret` is exercised here — it's the pure decision function behind
 * the fix for a real credential-leak: switching a site away from password/
 * privateKey auth must clear the now-irrelevant secret, otherwise a stale
 * password could keep getting replayed into keyboard-interactive prompts
 * regardless of the site's configured auth method (see SessionManager.ts's
 * `openFromSite`). `conf` is mocked and `testHost` provides in-memory
 * encryption; `SiteStore.getInstance()` is never called.
 */
const disks = new Map<string, Record<string, unknown>>()

vi.mock('conf', () => {
  class FakeConf {
    private readonly name: string
    constructor(opts: { configName: string; defaults: Record<string, unknown> }) {
      this.name = opts.configName
      if (!disks.has(this.name)) {
        disks.set(this.name, { ...opts.defaults })
      }
    }
    get(key: string): unknown {
      return JSON.parse(JSON.stringify(disks.get(this.name)![key]))
    }
    set(key: string, value: unknown): void {
      disks.get(this.name)![key] = JSON.parse(JSON.stringify(value))
    }
  }
  return { default: FakeConf }
})

const { keepSecretIfSameEndpoint, migrateLegacySiteRecords, pickSecret, SiteStore } = await import('./SiteStore')


describe('migrateLegacySiteRecords', () => {
  it('preserves malformed entries while migrating valid legacy jump hosts', () => {
    const legacyJumpHost = {
      host: 'jump.example.com',
      port: 22,
      username: 'deploy',
      authMethod: 'password'
    }

    expect(
      migrateLegacySiteRecords([
        null,
        'malformed-record',
        [],
        { id: 'legacy', jumpHost: legacyJumpHost },
        { id: 'current', jumpHosts: [] }
      ])
    ).toEqual([
      null,
      'malformed-record',
      [],
      { id: 'legacy', jumpHosts: [legacyJumpHost] },
      { id: 'current', jumpHosts: [] }
    ])
  })

  it('does not request a migration when the input is invalid or already current', () => {
    expect(migrateLegacySiteRecords('malformed-sites')).toBeNull()
    expect(migrateLegacySiteRecords([{ id: 'current', jumpHosts: [] }])).toBeNull()
  })
})

describe('pickSecret', () => {
  it('clears the secret when the current auth method does not use it, even if one is provided', () => {
    expect(pickSecret(false, 'hunter2', undefined)).toBeUndefined()
  })

  it('clears the secret when the current auth method does not use it, even if one already existed', () => {
    expect(pickSecret(false, undefined, 'ENC:old-secret')).toBeUndefined()
  })

  it('keeps the existing encrypted value when the method uses it but no new value was provided', () => {
    expect(pickSecret(true, undefined, 'ENC:old-secret')).toBe('ENC:old-secret')
  })

  it('encrypts a newly provided value when the method uses it', () => {
    expect(pickSecret(true, 'hunter2', 'ENC:old-secret')).toBe(Buffer.from('ENC:hunter2').toString('base64'))
  })
})

describe('exportSites', () => {
  it('exports formatted JSON with schemaVersion, exportedAt, and sites list', () => {
    const store = SiteStore.getInstance()
    store.create({
      name: 'Prod Server',
      host: 'prod.example.com',
      port: 22,
      username: 'deploy',
      authMethod: 'password',
      password: 'secret-password'
    })

    const exportedJson = store.exportSites()
    const parsed = JSON.parse(exportedJson)

    expect(parsed.schemaVersion).toBe(1)
    expect(typeof parsed.exportedAt).toBe('string')
    expect(Array.isArray(parsed.sites)).toBe(true)
    expect(parsed.sites.length).toBeGreaterThan(0)

    const site = parsed.sites.find((s: any) => s.name === 'Prod Server')
    expect(site).toBeDefined()
    expect(site.host).toBe('prod.example.com')
    // Secrets must NOT be present in export
    expect(site.password).toBeUndefined()
    expect(site.secretPassword).toBeUndefined()
    expect(site.hasPassword).toBe(true)
  })

  it('preserves each jump hop encrypted secret across UI reorders using sourceIndex', () => {
    const store = SiteStore.getInstance()
    const created = store.create({
      name: 'Jump Chain',
      host: 'target.example.com',
      port: 22,
      username: 'app',
      authMethod: 'agent',
      jumpHosts: [
        { host: 'hop0.example.com', port: 22, username: 'u0', authMethod: 'password', password: 'pw0' },
        { host: 'hop1.example.com', port: 22, username: 'u1', authMethod: 'password', password: 'pw1' }
      ]
    })

    // Swap hop 1 and hop 0 without re-entering passwords, passing sourceIndex
    store.update(created.id, {
      name: 'Jump Chain',
      host: 'target.example.com',
      port: 22,
      username: 'app',
      authMethod: 'agent',
      jumpHosts: [
        { host: 'hop1.example.com', port: 22, username: 'u1', authMethod: 'password', sourceIndex: 1 },
        { host: 'hop0.example.com', port: 22, username: 'u0', authMethod: 'password', sourceIndex: 0 }
      ]
    })

    const decrypted = store.getDecryptedJumpHosts(created.id)
    expect(decrypted.map((h) => [h.host, h.password])).toEqual([
      ['hop1.example.com', 'pw1'],
      ['hop0.example.com', 'pw0']
    ])

    // Deleting hop 1 and adding a new hop at index 1 with sourceIndex: -1 must NOT inherit old pw1
    store.update(created.id, {
      name: 'Jump Chain',
      host: 'target.example.com',
      port: 22,
      username: 'app',
      authMethod: 'agent',
      jumpHosts: [
        { host: 'hop1.example.com', port: 22, username: 'u1', authMethod: 'password', sourceIndex: 0 },
        { host: 'brand-new.example.com', port: 22, username: 'unew', authMethod: 'password', sourceIndex: -1 }
      ]
    })

    const afterReplace = store.getDecryptedJumpHosts(created.id)
    expect(afterReplace.map((h) => [h.host, h.password])).toEqual([
      ['hop1.example.com', 'pw1'],
      ['brand-new.example.com', undefined]
    ])
  })

  it('normalizes malformed jump-host containers without blocking saved-site reads', () => {
    const store = new SiteStore()
    const legacyJumpHost = {
      host: 'jump.example.com',
      port: 22,
      username: 'deploy',
      authMethod: 'password'
    }

    disks.get('sites')!.sites = [
      {
        id: 's-malformed-jumps',
        name: 'Malformed jump hosts',
        host: 'target.example.com',
        port: 22,
        username: 'alice',
        authMethod: 'password',
        jumpHosts: 'broken',
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01'
      },
      {
        id: 's-legacy-jump',
        name: 'Legacy jump host',
        host: 'legacy-target.example.com',
        port: 22,
        username: 'bob',
        authMethod: 'password',
        jumpHosts: 'broken',
        jumpHost: legacyJumpHost,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01'
      }
    ]

    const sites = store.list()
    expect(sites).toHaveLength(2)
    expect(sites.find((site) => site.id === 's-malformed-jumps')?.jumpHosts).toBeUndefined()
    expect(sites.find((site) => site.id === 's-legacy-jump')?.jumpHosts?.map((hop) => hop.host)).toEqual([
      'jump.example.com'
    ])

    expect(store.getRaw('s-malformed-jumps')?.jumpHosts).toEqual([])
    expect(store.getRaw('s-malformed-jumps')?.jumpHost).toBeUndefined()
    expect(store.getDecryptedJumpHosts('s-malformed-jumps')).toEqual([])
    expect(store.getRaw('s-legacy-jump')?.jumpHost).toBeUndefined()
  })

  it('recovers cleanly from non-array or malformed site records on disk (P1-4)', () => {
    const store = new SiteStore()
    disks.get('sites')!.sites = 'corrupted-scalar'
    expect(store.list()).toEqual([])

    disks.get('sites')!.sites = [
      null,
      'bad-string',
      { id: '', host: 'no-id', username: 'u' },
      { id: 's-valid', host: 'ok.example.com', port: 'bad-port', username: 'alice', authMethod: 'bogus', createdAt: '2026-01-01', updatedAt: '2026-01-01' }
    ]
    const sites = store.list()
    expect(sites).toHaveLength(1)
    expect(sites[0]).toMatchObject({
      id: 's-valid',
      name: 'ok.example.com',
      host: 'ok.example.com',
      port: 22,
      username: 'alice',
      authMethod: 'password'
    })
  })
})

describe('a saved proxy password is bound to its endpoint', () => {
  const base = { name: 'Proxied', host: 'target.example.com', port: 22, username: 'app', authMethod: 'agent' as const, proxyMode: 'custom' as const }
  const proxyA = { type: 'socks5' as const, host: 'proxy-a.example.com', port: 1080, username: 'bob' }

  function siteWithProxy() {
    const store = SiteStore.getInstance()
    const created = store.create({ ...base, proxy: { ...proxyA, password: 'hunter2' } })
    return { store, id: created.id }
  }

  it('keeps the password when the proxy endpoint is unchanged and no new password is given', () => {
    const { store, id } = siteWithProxy()
    store.update(id, { ...base, proxy: { ...proxyA, username: 'robert' } })
    expect(store.getDecryptedProxy(id)).toMatchObject({ host: 'proxy-a.example.com', username: 'robert', password: 'hunter2' })
  })

  it.each([
    ['host', { host: 'proxy-b.example.com' }],
    ['port', { port: 3128 }],
    ['type', { type: 'http' as const }]
  ])('drops the password when the proxy %s changes without a new password', (_name, change) => {
    const { store, id } = siteWithProxy()
    store.update(id, { ...base, proxy: { ...proxyA, ...change } })
    expect(store.getDecryptedProxy(id)?.password).toBeUndefined()
  })

  it('uses an explicitly provided password for the new endpoint', () => {
    const { store, id } = siteWithProxy()
    store.update(id, { ...base, proxy: { ...proxyA, host: 'proxy-b.example.com', password: 'fresh' } })
    expect(store.getDecryptedProxy(id)?.password).toBe('fresh')
  })

  it('compares the host case-insensitively', () => {
    expect(keepSecretIfSameEndpoint({ type: 'http', host: 'Proxy.Example.com', port: 1 }, { type: 'http', host: 'proxy.example.com ', port: 1 }, 'secret')).toBe('secret')
    expect(keepSecretIfSameEndpoint({ type: 'http', host: 'h', port: 1 }, undefined, 'secret')).toBeUndefined()
  })
})

describe('forwardAgent persistence', () => {
  it('defaults to disabled when omitted and persists when enabled', () => {
    const store = SiteStore.getInstance()
    const defaultSite = store.create({
      name: 'Default Site',
      host: 'default.example.com',
      port: 22,
      username: 'deploy',
      authMethod: 'agent'
    })
    expect(defaultSite.forwardAgent).toBeUndefined()

    const forwardedSite = store.create({
      name: 'Trusted Bastion',
      host: 'trusted.example.com',
      port: 22,
      username: 'deploy',
      authMethod: 'agent',
      forwardAgent: true
    })
    expect(forwardedSite.forwardAgent).toBe(true)

    const updated = store.update(forwardedSite.id, {
      name: 'Trusted Bastion',
      host: 'trusted.example.com',
      port: 22,
      username: 'deploy',
      authMethod: 'agent',
      forwardAgent: false
    })
    expect(updated.forwardAgent).toBeUndefined()
  })
})
