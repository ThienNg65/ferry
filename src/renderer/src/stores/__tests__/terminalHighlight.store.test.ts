import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { INVOKE_CHANNELS } from '@shared/contract'
import { invoke } from '../../api'
import { useLicenseStore } from '../license.store'
import { useSessionsStore } from '../sessions.store'
import { useSitesStore } from '../sites.store'
import { useTerminalHighlightStore } from '../terminalHighlight.store'

const syncHighlighterMock = vi.fn()
const syncAllHighlightersMock = vi.fn()

vi.mock('../../api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../api')>(),
  invoke: vi.fn(),
  onEvent: vi.fn(() => () => {})
}))

vi.mock('../terminalStreams.store', () => ({
  useTerminalStreamsStore: () => ({
    syncHighlighter: syncHighlighterMock,
    syncAllHighlighters: syncAllHighlightersMock
  })
}))

describe('terminalHighlight.store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('resolves session override > site profile > default profile and clamps Pro profiles on Free', () => {
    const license = useLicenseStore()
    const sessions = useSessionsStore()
    const sites = useSitesStore()
    const store = useTerminalHighlightStore()

    sites.sites = [
      {
        id: 'site-1',
        name: 'Router',
        host: '10.0.0.1',
        port: 22,
        username: 'admin',
        authMethod: 'password',
        hasPassword: true,
        hasPassphrase: false,
        terminalHighlightProfile: 'network',
        createdAt: '',
        updatedAt: ''
      }
    ]
    sessions.tabs[0].sessionId = 'sess-1'
    sessions.tabs[0].siteId = 'site-1'

    license.status.isPro = false
    expect(store.effectiveProfileForSession('sess-1')).toBe('off')

    license.status.isPro = true
    expect(store.effectiveProfileForSession('sess-1')).toBe('network')

    store.sessionOverrides['sess-1'] = 'sysadmin'
    expect(store.effectiveProfileForSession('sess-1')).toBe('sysadmin')
  })

  it('loads config, toggles session profile, and syncs live terminals', async () => {
    vi.mocked(invoke).mockImplementation(async (channel, payload) => {
      if (channel === INVOKE_CHANNELS.terminalHighlightGetConfig) {
        return { defaultProfile: 'sysadmin', customRules: [] }
      }
      if (channel === INVOKE_CHANNELS.terminalHighlightSetConfig) {
        return payload
      }
      return undefined
    })

    const store = useTerminalHighlightStore()
    await store.load()
    expect(store.defaultProfile).toBe('sysadmin')
    expect(syncAllHighlightersMock).toHaveBeenCalled()

    await store.setSessionProfile('sess-1', 'off')
    expect(store.effectiveProfileForSession('sess-1')).toBe('off')
    expect(syncHighlighterMock).toHaveBeenCalledWith('sess-1')

    await store.toggleQuickForSession('sess-1')
    expect(store.effectiveProfileForSession('sess-1')).toBe('sysadmin')
  })
})
