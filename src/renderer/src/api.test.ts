import { reactive } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { INVOKE_CHANNELS } from '@shared/contract'
import { invoke, invokeQuiet } from './api'
import { useIpcActivityStore } from './stores/ipcActivity.store'
import { useUpgradeDialog } from './composables/useUpgradeDialog'
import { useTailLimitDialog } from './composables/useTailLimitDialog'

describe('api invoke toCloneable', () => {
  it('preserves Uint8Array payloads while stripping Vue reactive proxies', async () => {
    setActivePinia(createPinia())
    const invokeSpy = vi.fn(async (_channel: string, ..._args: unknown[]) => ({ ok: true, data: [] }))
    Object.assign(globalThis, {
      window: {
        api: {
          invoke: invokeSpy,
          on: vi.fn(),
          off: vi.fn(),
          send: vi.fn()
        }
      }
    })

    const payload = reactive({
      entries: [{ relativePath: 'a.bin', isDir: false, data: new Uint8Array([1, 2, 255]) }]
    })
    await invoke(INVOKE_CHANNELS.fsLocalStageDrop, payload)

    expect(invokeSpy).toHaveBeenCalledOnce()
    const forwarded = invokeSpy.mock.calls[0]?.[1] as unknown as { entries: Array<{ data: unknown }> }
    expect(forwarded.entries[0].data).toBeInstanceOf(Uint8Array)
    expect(Array.from(forwarded.entries[0].data as Uint8Array)).toEqual([1, 2, 255])
  })

  it('routes PRO_REQUIRED errors by proFeature (log_tail -> TailLimitDialog, companion_ai -> none, others -> UpgradeProDialog)', async () => {
    setActivePinia(createPinia())
    const upgrade = useUpgradeDialog()
    const tailLimit = useTailLimitDialog()
    upgrade.close()
    tailLimit.close()

    const mockInvoke = vi.fn()
    Object.assign(globalThis, {
      window: { api: { invoke: mockInvoke, on: vi.fn(), off: vi.fn(), send: vi.fn() } }
    })

    mockInvoke.mockResolvedValueOnce({ ok: false, code: 'PRO_REQUIRED', message: 'limit', proFeature: 'log_tail' })
    await expect(invoke(INVOKE_CHANNELS.tailStart, {})).rejects.toMatchObject({ code: 'PRO_REQUIRED', proFeature: 'log_tail' })
    expect(tailLimit.isOpen.value).toBe(true)
    expect(upgrade.isOpen.value).toBe(false)

    tailLimit.close()
    mockInvoke.mockResolvedValueOnce({ ok: false, code: 'PRO_REQUIRED', message: 'quota', proFeature: 'companion_ai' })
    await expect(invoke(INVOKE_CHANNELS.companionAiChat, {})).rejects.toMatchObject({ code: 'PRO_REQUIRED', proFeature: 'companion_ai' })
    expect(tailLimit.isOpen.value).toBe(false)
    expect(upgrade.isOpen.value).toBe(false)

    mockInvoke.mockResolvedValueOnce({ ok: false, code: 'PRO_REQUIRED', message: 'sync', proFeature: 'folder_sync' })
    await expect(invoke(INVOKE_CHANNELS.syncPreview, {})).rejects.toMatchObject({ code: 'PRO_REQUIRED', proFeature: 'folder_sync' })
    expect(upgrade.isOpen.value).toBe(true)
    expect(upgrade.feature.value).toBe('folder_sync')
  })
})

describe('api invokeQuiet', () => {
  it('leaves the busy counter alone while invoke raises it', async () => {
    setActivePinia(createPinia())
    const activity = useIpcActivityStore()
    const seen: number[] = []
    const mockInvoke = vi.fn(async () => {
      seen.push(activity.count)
      return { ok: true, data: [] }
    })
    Object.assign(globalThis, {
      window: { api: { invoke: mockInvoke, on: vi.fn(), off: vi.fn(), send: vi.fn() } }
    })

    await invokeQuiet(INVOKE_CHANNELS.fsRemoteList, 's', '/', false)
    await invoke(INVOKE_CHANNELS.fsRemoteList, 's', '/', false)

    expect(seen).toEqual([0, 1])
    expect(activity.count).toBe(0)
  })
})
