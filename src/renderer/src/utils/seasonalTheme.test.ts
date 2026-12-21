import { describe, expect, it } from 'vitest'
import {
  CHRISTMAS_SEASON,
  HOLIDAY_DISCOUNT_CAMPAIGN,
  getActiveHolidayDiscount,
  getActiveSeason
} from './seasonalTheme'

describe('seasonalTheme registry', () => {
  it('activates Christmas season and holiday discount strictly within inclusive start/end bounds', () => {
    const startMs = Date.parse(CHRISTMAS_SEASON.startsAt)
    const endMs = Date.parse(CHRISTMAS_SEASON.endsAt)
    expect(getActiveSeason(startMs - 1)).toBeNull()
    expect(getActiveSeason(startMs)?.id).toBe('christmas')
    expect(getActiveSeason(endMs)?.id).toBe('christmas')
    expect(getActiveSeason(endMs + 1)).toBeNull()

    expect(getActiveHolidayDiscount(startMs - 1)).toBeNull()
    expect(getActiveHolidayDiscount(endMs)?.discountedPrice).toBe('$29.25')
    expect(getActiveHolidayDiscount(endMs + 1)).toBeNull()
  })

  it('returns null on invalid or non-finite timestamps', () => {
    expect(getActiveSeason(Number.NaN)).toBeNull()
    expect(getActiveSeason(Number.POSITIVE_INFINITY)).toBeNull()
    expect(getActiveHolidayDiscount(Number.NaN)).toBeNull()
  })

  it('aligns holiday metadata with ferry-website and contains zero AI punctuation', () => {
    expect(HOLIDAY_DISCOUNT_CAMPAIGN.percent).toBe(25)
    expect(HOLIDAY_DISCOUNT_CAMPAIGN.endsAt).toBe('2027-01-02T23:59:59Z')
    expect(HOLIDAY_DISCOUNT_CAMPAIGN.label).toBe('Holiday Discount: 25% off')
    expect(HOLIDAY_DISCOUNT_CAMPAIGN.regularPrice).toBe('$39')
    expect(HOLIDAY_DISCOUNT_CAMPAIGN.discountedPrice).toBe('$29.25')
    expect(HOLIDAY_DISCOUNT_CAMPAIGN.pricingUrl).toBe('https://www.ferryssh.com/pricing')
    expect(JSON.stringify(CHRISTMAS_SEASON)).not.toMatch(/[–—·•]/)
    expect(JSON.stringify(HOLIDAY_DISCOUNT_CAMPAIGN)).not.toMatch(/[–—·•]/)
  })
})
