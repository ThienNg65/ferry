import { generateKeyPairSync, sign } from 'crypto'
import { mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { handlers } from './envelope'
import { host, setHost } from '../host/host'
import { testHost } from '../host/testHost.setup'
import { INVOKE_CHANNELS, type IpcResult } from '../../shared/contract'
import type { LicenseTokenPayload } from '../../shared/license'

vi.mock('../license/machineId', () => ({ getMachineHash: () => 'b'.repeat(64) }))
const { privateKey, publicKey } = generateKeyPairSync('ed25519')
process.env.FERRY_TEST_LICENSE_PUBLIC_KEY = publicKey.export({ type: 'spki', format: 'pem' }).toString()
setHost({ ...testHost, dataDir: mkdtempSync(join(tmpdir(), 'ferry-hl-ipc-')) })

const { LicenseService } = await import('../license/LicenseService')
const { AppSettingsStore } = await import('../app/AppSettingsStore')
const { registerTerminalHighlightHandlers } = await import('./terminalHighlight.ipc')

const registered = handlers as unknown as Map<string, (...args: unknown[]) => Promise<unknown>>
const invoke = async (channel: string, ...args: unknown[]): Promise<any> => registered.get(channel)!({}, ...args)

function proToken(): string {
  const payload: LicenseTokenPayload = {
    v: 1,
    type: 'pro',
    tier: 'personal',
    machineHash: 'b'.repeat(64),
    issuedAt: new Date().toISOString(),
    updatesUntil: '2027-12-03'
  }
  const b64 = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `ferry1.${b64}.${sign(null, Buffer.from(b64, 'ascii'), privateKey).toString('base64url')}`
}

const goPro = () => LicenseService.getInstance().importOfflineToken(proToken())
const goFree = async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  await LicenseService.getInstance().deactivate()
  vi.unstubAllGlobals()
}

const sampleRule = (id = 'r1', pattern = 'TRACE_\\d+') => ({
  id,
  name: `Rule ${id}`,
  pattern,
  caseInsensitive: false,
  color: '#29b8db',
  enabled: true
})

describe('terminalHighlight.ipc', () => {
  beforeAll(() => {
    registerTerminalHighlightHandlers()
  })

  beforeEach(() => {
    LicenseService.resetForTests()
    AppSettingsStore.getInstance().reset()
    writeFileSync(join(host().dataDir, 'license.json'), '{"schemaVersion":1,"trialUsed":false,"lastSeenAtMs":0}')
  })

  it('allows Free users to read config, toggle sysadmin/off, and validate rules', async () => {
    const initial = await invoke(INVOKE_CHANNELS.terminalHighlightGetConfig)
    expect(initial).toEqual({ ok: true, data: { defaultProfile: 'off', customRules: [] } })

    const sysadmin = await invoke(INVOKE_CHANNELS.terminalHighlightSetConfig, {
      defaultProfile: 'sysadmin',
      customRules: []
    })
    expect(sysadmin).toEqual({ ok: true, data: { defaultProfile: 'sysadmin', customRules: [] } })

    const check = await invoke(INVOKE_CHANNELS.terminalHighlightValidateRule, {
      pattern: 'WARN|ERROR',
      caseInsensitive: true
    })
    expect(check).toEqual({ ok: true, data: { valid: true } })
  })

  it('gates network/custom profiles, custom rule creation, and JSON import on Free', async () => {
    const netRes = (await invoke(INVOKE_CHANNELS.terminalHighlightSetConfig, {
      defaultProfile: 'network',
      customRules: []
    })) as IpcResult<unknown>
    expect(netRes).toMatchObject({ ok: false, code: 'PRO_REQUIRED', proFeature: 'terminal_highlighting' })

    const customRes = (await invoke(INVOKE_CHANNELS.terminalHighlightSetConfig, {
      defaultProfile: 'sysadmin',
      customRules: [sampleRule()]
    })) as IpcResult<unknown>
    expect(customRes).toMatchObject({ ok: false, code: 'PRO_REQUIRED', proFeature: 'terminal_highlighting' })

    const importRes = (await invoke(INVOKE_CHANNELS.terminalHighlightImportJson, {
      json: JSON.stringify([sampleRule()])
    })) as IpcResult<unknown>
    expect(importRes).toMatchObject({ ok: false, code: 'PRO_REQUIRED', proFeature: 'terminal_highlighting' })
  })

  it('supports Pro rule CRUD, export, import, and non-destructive B2 downgrade behavior', async () => {
    goPro()
    const created = await invoke(INVOKE_CHANNELS.terminalHighlightSetConfig, {
      defaultProfile: 'network',
      customRules: [sampleRule('r1', 'REQ_\\d+'), sampleRule('r2', 'RESP_\\d+')]
    })
    expect(created.ok).toBe(true)

    const exported = await invoke(INVOKE_CHANNELS.terminalHighlightExportJson)
    expect(exported.ok).toBe(true)
    const parsedExport = JSON.parse(exported.data)
    expect(parsedExport.schemaVersion).toBe(1)
    expect(parsedExport.rules).toHaveLength(2)

    const imported = await invoke(INVOKE_CHANNELS.terminalHighlightImportJson, {
      mode: 'merge',
      json: JSON.stringify([sampleRule('r1', 'REQ_\\d+'), sampleRule('r3', 'JOB_\\d+')])
    })
    expect(imported.ok).toBe(true)
    expect(imported.data.imported).toBe(1)
    expect(imported.data.skipped).toBe(1)
    expect(imported.data.config.customRules).toHaveLength(3)

    await goFree()

    const disabledOne = await invoke(INVOKE_CHANNELS.terminalHighlightSetConfig, {
      defaultProfile: 'sysadmin',
      customRules: [
        { ...sampleRule('r1', 'REQ_\\d+'), enabled: false },
        sampleRule('r2', 'RESP_\\d+')
      ]
    })
    expect(disabledOne.ok).toBe(true)

    const reEnableBlocked = await invoke(INVOKE_CHANNELS.terminalHighlightSetConfig, {
      defaultProfile: 'sysadmin',
      customRules: [sampleRule('r1', 'REQ_\\d+'), sampleRule('r2', 'RESP_\\d+')]
    })
    expect(reEnableBlocked).toMatchObject({ ok: false, code: 'PRO_REQUIRED', proFeature: 'terminal_highlighting' })

    const exportStillOpen = await invoke(INVOKE_CHANNELS.terminalHighlightExportJson)
    expect(exportStillOpen.ok).toBe(true)
  })
})
