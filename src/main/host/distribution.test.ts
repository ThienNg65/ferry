import { afterEach, describe, expect, it, vi } from 'vitest'
import { isMacAppStoreBuild, isStoreManaged } from './distribution'

describe('isStoreManaged', () => {
  const prev = process.env['FERRY_DISTRIBUTION']
  afterEach(() => {
    if (prev === undefined) delete process.env['FERRY_DISTRIBUTION']
    else process.env['FERRY_DISTRIBUTION'] = prev
  })

  it('is false for a plain dev/direct install', () => {
    delete process.env['FERRY_DISTRIBUTION']
    delete process.env['FERRY_STORE_BUILD']
    expect(isStoreManaged()).toBe(false)
  })

  it('is true when FERRY_DISTRIBUTION=mas', () => {
    process.env['FERRY_DISTRIBUTION'] = 'mas'
    expect(isStoreManaged()).toBe(true)
  })
})

describe('isMacAppStoreBuild', () => {
  const prev = { dist: process.env['FERRY_DISTRIBUTION'], store: process.env['FERRY_STORE_BUILD'] }
  afterEach(() => {
    for (const [key, value] of [['FERRY_DISTRIBUTION', prev.dist], ['FERRY_STORE_BUILD', prev.store]] as const) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  it('is true when FERRY_DISTRIBUTION=mas', () => {
    process.env['FERRY_DISTRIBUTION'] = 'mas'
    expect(isMacAppStoreBuild()).toBe(true)
  })

  it('is false for other store builds such as MSIX', () => {
    delete process.env['FERRY_DISTRIBUTION']
    process.env['FERRY_STORE_BUILD'] = '1'
    expect(isStoreManaged()).toBe(true)
    expect(isMacAppStoreBuild()).toBe(false)
  })

  it('ignores FERRY_DISTRIBUTION=mas in a bundled non-store build', () => {
    vi.stubGlobal('__FERRY_MAS_BUILD__', false)
    try {
      process.env['FERRY_DISTRIBUTION'] = 'mas'
      expect(isMacAppStoreBuild()).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('is true for a sidecar bundled as the store build', () => {
    vi.stubGlobal('__FERRY_MAS_BUILD__', true)
    try {
      delete process.env['FERRY_DISTRIBUTION']
      expect(isMacAppStoreBuild()).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
