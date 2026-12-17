import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { INVOKE_CHANNELS, type IpcResult } from '../../shared/contract'
import { handlers } from './envelope'

const registered = handlers as unknown as Map<string, (...args: unknown[]) => Promise<unknown>>

const appSettingsMock = {
  getCompanionAiConfig: vi.fn(),
  setCompanionAiConfig: vi.fn(),
  setUiPref: vi.fn()
}

const aiServiceMock = {
  testConnection: vi.fn(),
  chat: vi.fn(),
  cancel: vi.fn()
}

const releasesServiceMock = {
  getReleases: vi.fn()
}

vi.mock('../app/AppSettingsStore', () => ({
  AppSettingsStore: { getInstance: () => appSettingsMock }
}))

vi.mock('../companion/AiCompanionService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../companion/AiCompanionService')>()
  return {
    ...actual,
    AiCompanionService: { getInstance: () => aiServiceMock }
  }
})

vi.mock('../companion/ReleaseNotesService', () => ({
  ReleaseNotesService: { getInstance: () => releasesServiceMock }
}))

async function invoke(channel: string, ...args: unknown[]): Promise<IpcResult<unknown>> {
  const cb = registered.get(channel)
  if (!cb) throw new Error(`channel not registered: ${channel}`)
  return (await cb({}, ...args)) as IpcResult<unknown>
}

describe('companion.ipc & settingsSetUiPref', () => {
  beforeEach(async () => {
    registered.clear()
    vi.clearAllMocks()
    const { registerCompanionHandlers } = await import('./companion.ipc')
    const { registerSettingsHandlers } = await import('./settings.ipc')
    registerCompanionHandlers()
    registerSettingsHandlers()
  })

  it('rejects malformed companion payloads with VALIDATION code', async () => {
    expect(await invoke(INVOKE_CHANNELS.companionGetReleases, 'bad')).toMatchObject({ ok: false, code: 'VALIDATION' })
    expect(await invoke(INVOKE_CHANNELS.companionAiSetConfig, { provider: 'ollama' })).toMatchObject({
      ok: false,
      code: 'VALIDATION'
    })
    expect(
      await invoke(INVOKE_CHANNELS.companionAiSetConfig, {
        provider: 'ferry-pro',
        endpoint: 'http://proxy.example.com',
        model: 'gemini-4-hydrogen'
      })
    ).toMatchObject({ ok: false, code: 'VALIDATION' })
    expect(await invoke(INVOKE_CHANNELS.companionAiChat, { prompt: '   ' })).toMatchObject({
      ok: false,
      code: 'VALIDATION'
    })
  })

  it('allows large snippet/history payloads in settings:setUiPref while keeping 4096-char cap for standard keys', async () => {
    const bigSnippets = 'S'.repeat(10_000)
    const okRes = await invoke(INVOKE_CHANNELS.settingsSetUiPref, {
      key: 'ferry:ui:companionSnippets',
      value: bigSnippets
    })
    expect(okRes).toEqual({ ok: true, data: undefined })
    expect(appSettingsMock.setUiPref).toHaveBeenCalledWith('ferry:ui:companionSnippets', bigSnippets)

    const rejectedRes = await invoke(INVOKE_CHANNELS.settingsSetUiPref, {
      key: 'ferry:ui:theme',
      value: 'X'.repeat(5_000)
    })
    expect(rejectedRes).toMatchObject({ ok: false, code: 'VALIDATION' })
  })

  it('forwards v2 workspaceSignal + requestId on chat and wires companion:ai:cancel', async () => {
    aiServiceMock.chat.mockResolvedValue({ ok: true, text: 'ok' })
    aiServiceMock.cancel.mockReturnValue(true)

    const chatRes = await invoke(INVOKE_CHANNELS.companionAiChat, {
      requestId: 'req-1',
      prompt: 'Inspect host',
      workspaceSignal: {
        siteName: 'prod-box',
        siteEnvironment: 'prod',
        remoteOs: 'Ubuntu 22.04',
        remoteShell: '/bin/bash',
        remoteCwd: '/var/log',
        terminalTail: 'last lines',
        sftpSummary: '2 files',
        lastTransferError: 'EACCES',
        logBasename: 'error.log'
      },
      context: { appVersion: '1.5.0', isConnected: true, theme: 'dark' }
    })
    expect(chatRes).toMatchObject({ ok: true })
    expect(aiServiceMock.chat).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: 'req-1',
        workspaceSignal: expect.objectContaining({
          siteName: 'prod-box',
          siteEnvironment: 'prod',
          remoteOs: 'Ubuntu 22.04',
          remoteShell: '/bin/bash',
          remoteCwd: '/var/log',
          terminalTail: 'last lines',
          sftpSummary: '2 files',
          lastTransferError: 'EACCES',
          logBasename: 'error.log'
        })
      }),
      undefined,
      expect.objectContaining({ stream: true, onStreamSummary: expect.any(Function) })
    )

    const cancelRes = await invoke(INVOKE_CHANNELS.companionAiCancel, { requestId: 'req-1' })
    expect(cancelRes).toEqual({ ok: true, data: { cancelled: true } })
    expect(aiServiceMock.cancel).toHaveBeenCalledWith('req-1')

    expect(await invoke(INVOKE_CHANNELS.companionAiCancel, 'bad')).toMatchObject({ ok: false, code: 'VALIDATION' })
  })

  describe('free AI chat quota refund', () => {
    const DAY = '2026-12-10'
    let reserve: ReturnType<typeof vi.spyOn>
    let refund: ReturnType<typeof vi.spyOn>

    beforeEach(async () => {
      const { LicenseService } = await import('../license/LicenseService')
      const license = LicenseService.getInstance()
      reserve = vi.spyOn(license, 'reserveFreeAiChat').mockReturnValue(DAY)
      refund = vi.spyOn(license, 'refundFreeAiChat').mockImplementation(() => undefined)
      appSettingsMock.getCompanionAiConfig.mockReturnValue({ provider: 'ferry-builtin' })
    })

    const chatWith = (impl: (stream: (text: string) => void) => unknown) => {
      aiServiceMock.chat.mockImplementation(async (_req: unknown, _cfg: unknown, opts?: { onStreamSummary?: (t: string) => void }) =>
        impl((text) => opts?.onStreamSummary?.(text))
      )
      return invoke(INVOKE_CHANNELS.companionAiChat, { requestId: 'req-q', prompt: 'hello' })
    }

    it('refunds when the provider fails before anything streamed', async () => {
      await chatWith(() => ({ ok: false, error: 'boom' }))
      expect(refund).toHaveBeenCalledWith(DAY)
    })

    it('refunds when the call throws before anything streamed', async () => {
      await chatWith(() => {
        throw new Error('network down')
      })
      expect(refund).toHaveBeenCalledWith(DAY)
    })

    it('does not refund when the user cancels after text already streamed', async () => {
      await chatWith((stream) => {
        stream('partial answer')
        return { ok: false, error: 'cancelled' }
      })
      expect(refund).not.toHaveBeenCalled()
    })

    it('does not refund when the call throws after text already streamed', async () => {
      await chatWith((stream) => {
        stream('partial answer')
        throw new Error('stream reset')
      })
      expect(refund).not.toHaveBeenCalled()
    })

    it('does not refund a successful chat', async () => {
      await chatWith(() => ({ ok: true, text: 'done' }))
      expect(refund).not.toHaveBeenCalled()
    })

    it('skips quota reservation for BYOK gemini provider', async () => {
      appSettingsMock.getCompanionAiConfig.mockReturnValue({ provider: 'gemini' })
      await chatWith(() => ({ ok: true, text: 'done' }))
      expect(reserve).not.toHaveBeenCalled()
    })
  })

  describe('Mac App Store build', () => {
    const prev = process.env['FERRY_DISTRIBUTION']
    beforeEach(() => {
      process.env['FERRY_DISTRIBUTION'] = 'mas'
    })
    afterEach(() => {
      if (prev === undefined) delete process.env['FERRY_DISTRIBUTION']
      else process.env['FERRY_DISTRIBUTION'] = prev
    })

    it('leaves Ferry Pro out of the available providers', async () => {
      appSettingsMock.getCompanionAiConfig.mockReturnValue({ provider: 'none', endpoint: '', model: '', hasApiKey: false })
      expect(await invoke(INVOKE_CHANNELS.companionAiGetConfig)).toEqual({
        ok: true,
        data: { provider: 'none', endpoint: '', model: '', hasApiKey: false, availableProviders: ['none', 'gemini'] }
      })
    })

    it('rejects saving or testing Ferry Pro', async () => {
      const pro = { provider: 'ferry-pro', endpoint: 'https://proxy.ferry.example', model: 'gemini-4-hydrogen' }
      expect(await invoke(INVOKE_CHANNELS.companionAiSetConfig, pro)).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke(INVOKE_CHANNELS.companionAiTest, pro)).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(appSettingsMock.setCompanionAiConfig).not.toHaveBeenCalled()
      expect(aiServiceMock.testConnection).not.toHaveBeenCalled()
    })
  })

  it('offers every provider outside the Mac App Store build when built-in key is set and omits ferry-builtin without it', async () => {
    appSettingsMock.getCompanionAiConfig.mockReturnValue({ provider: 'none', endpoint: '', model: '', hasApiKey: false })
    const prevKey = process.env.FERRY_TEST_BUILTIN_GEMINI_KEY
    delete process.env.FERRY_TEST_BUILTIN_GEMINI_KEY
    expect(await invoke(INVOKE_CHANNELS.companionAiGetConfig)).toMatchObject({
      ok: true,
      data: { availableProviders: ['none', 'gemini', 'ferry-pro'] }
    })

    process.env.FERRY_TEST_BUILTIN_GEMINI_KEY = 'AIza-test-builtin'
    try {
      expect(await invoke(INVOKE_CHANNELS.companionAiGetConfig)).toMatchObject({
        ok: true,
        data: { availableProviders: ['none', 'ferry-builtin', 'gemini', 'ferry-pro'] }
      })
    } finally {
      if (prevKey === undefined) delete process.env.FERRY_TEST_BUILTIN_GEMINI_KEY
      else process.env.FERRY_TEST_BUILTIN_GEMINI_KEY = prevKey
    }
  })
})
