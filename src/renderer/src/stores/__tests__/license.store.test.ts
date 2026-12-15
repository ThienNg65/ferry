import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { INVOKE_CHANNELS, type LicenseStatus } from '@shared/contract'
import { useUpgradeDialog } from '../../composables/useUpgradeDialog'

const invokeMock = vi.fn()
const handlers = new Map<string, (p: unknown) => void>()
vi.mock('../../api', () => ({
  invoke: (...a: unknown[]) => invokeMock(...a),
  onEvent: (c: string, cb: (p: unknown) => void) => {
    handlers.set(c, cb)
    return () => handlers.delete(c)
  }
}))

const { useLicenseStore } = await import('../license.store')

const pro: LicenseStatus = {
  tier: 'personal', isPro: true, source: 'license', trialActive: false, trialDaysLeft: null,
  trialExpiresAt: null, trialUsed: false, updatesUntil: '2027-12-03', maskedKey: 'FERRY-****', machineHash: 'a', storeBuild: false
}

describe('license store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    invokeMock.mockReset()
    handlers.clear()
    useUpgradeDialog().close()
  })

  it('defaults to Free and loads status', async () => {
    const s = useLicenseStore()
    expect(s.isPro).toBe(false)
    invokeMock.mockResolvedValueOnce(pro)
    await s.load()
    expect(invokeMock).toHaveBeenCalledWith(INVOKE_CHANNELS.licenseGetStatus)
    expect(s.isPro).toBe(true)
    expect(s.tierLabel).toBe('Pro Personal')
  })

  it('stays Free when load fails', async () => {
    invokeMock.mockRejectedValueOnce(new Error('x'))
    const s = useLicenseStore()
    await s.load()
    expect(s.isPro).toBe(false)
    expect(s.loaded).toBe(true)
  })

  it('applies live status-change events (trial ending)', () => {
    const s = useLicenseStore()
    s.subscribe()
    s.subscribe()
    handlers.get('license:status-change')!(pro)
    expect(s.isPro).toBe(true)
    handlers.get('license:status-change')!({ ...pro, tier: 'free', isPro: false })
    expect(s.tierLabel).toBe('Free')
  })

  it('forwards trial, activation, token import and deactivate to their channels', async () => {
    const s = useLicenseStore()
    invokeMock.mockResolvedValue(pro)
    await s.startTrial('a@b.co')
    await s.activate('FERRY-AAAA-BBBB-CCCC-DDDD')
    await s.importOfflineToken('ferry1.x.y')
    await s.deactivate()
    expect(invokeMock.mock.calls).toEqual([
      [INVOKE_CHANNELS.licenseStartTrial, { email: 'a@b.co' }],
      [INVOKE_CHANNELS.licenseActivate, { licenseKey: 'FERRY-AAAA-BBBB-CCCC-DDDD' }],
      [INVOKE_CHANNELS.licenseImportToken, { token: 'ferry1.x.y' }],
      [INVOKE_CHANNELS.licenseDeactivate]
    ])
  })

  it('guard opens the upgrade dialog on Free and passes on Pro', async () => {
    const s = useLicenseStore()
    expect(s.guard('log_tail')).toBe(false)
    await vi.waitFor(() => expect(useUpgradeDialog().isOpen.value).toBe(true))
    expect(useUpgradeDialog().feature.value).toBe('log_tail')
    useUpgradeDialog().close()
    s.status = pro
    expect(s.guard('log_tail')).toBe(true)
    expect(useUpgradeDialog().isOpen.value).toBe(false)
  })

  it('in the Mac App Store build guard() passes and never opens the upgrade dialog', async () => {
    invokeMock.mockResolvedValueOnce({ ...pro, storeBuild: true, tier: 'commercial' })
    const s = useLicenseStore()
    await s.load()
    expect(s.storeBuild).toBe(true)
    expect(s.guard('folder_sync')).toBe(true)
    await Promise.resolve()
    expect(useUpgradeDialog().isOpen.value).toBe(false)
  })
})
