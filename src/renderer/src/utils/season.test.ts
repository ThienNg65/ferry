import { describe, expect, it } from 'vitest'
import { HOLIDAY_DISCOUNT, isHolidayDiscountActive, isNoelSeason, shouldShowHolidayNotice, type HolidayNoticeInput } from './season'

describe('isNoelSeason', () => {
  it.each([
    [new Date(2026, 11, 19, 12), false],
    [new Date(2026, 11, 20, 12), true],
    [new Date(2026, 11, 25, 12), true],
    [new Date(2027, 0, 2, 12), true],
    [new Date(2027, 0, 3, 12), false],
    [new Date(2027, 11, 24, 12), true]
  ])('%s -> %s', (date, expected) => {
    expect(isNoelSeason(date)).toBe(expected)
  })
})

describe('isHolidayDiscountActive', () => {
  it('is bounded by the website discount window', () => {
    expect(isHolidayDiscountActive(Date.parse('2026-12-19T23:59:59Z'))).toBe(false)
    expect(isHolidayDiscountActive(Date.parse('2026-12-24T00:00:00Z'))).toBe(true)
    const end = Date.parse(HOLIDAY_DISCOUNT.endsAt)
    expect(isHolidayDiscountActive(end)).toBe(true)
    expect(isHolidayDiscountActive(end + 1)).toBe(false)
    expect(isHolidayDiscountActive(Date.parse('2027-12-24T00:00:00Z'))).toBe(false)
  })
})

describe('shouldShowHolidayNotice', () => {
  const base: HolidayNoticeInput = {
    nowMs: Date.parse('2026-12-24T00:00:00Z'),
    dismissed: false,
    storeBuild: false,
    isPro: false,
    tier: 'free',
    licenseLoaded: true,
    legalConsentPending: false,
    reviewPromptVisible: false
  }

  it('shows for an eligible free user', () => {
    expect(shouldShowHolidayNotice(base)).toBe(true)
  })

  it.each([
    ['dismissed', { dismissed: true }],
    ['store build', { storeBuild: true }],
    ['paid pro', { isPro: true, tier: 'personal' }],
    ['license not loaded', { licenseLoaded: false }],
    ['legal consent pending', { legalConsentPending: true }],
    ['review prompt visible', { reviewPromptVisible: true }],
    ['after the discount ends', { nowMs: Date.parse(HOLIDAY_DISCOUNT.endsAt) + 1 }]
  ])('hides when %s', (_name, patch) => {
    expect(shouldShowHolidayNotice({ ...base, ...patch })).toBe(false)
  })

  it('still shows for trial users', () => {
    expect(shouldShowHolidayNotice({ ...base, isPro: true, tier: 'trial' })).toBe(true)
  })
})
