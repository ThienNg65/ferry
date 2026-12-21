export type SeasonId = 'christmas'

export interface SeasonDefinition {
  id: SeasonId
  name: string
  rootClass: string
  startsAt: string
  endsAt: string
}

export interface HolidayDiscountCampaign {
  id: string
  seasonId: SeasonId
  percent: number
  label: string
  regularPrice: string
  discountedPrice: string
  yearlyReferencePrice: string
  endsAt: string
  endsAtLabel: string
  pricingUrl: string
}

export const CHRISTMAS_SEASON: SeasonDefinition = {
  id: 'christmas',
  name: 'Winter Frost & Pine',
  rootClass: 'ferry-season-christmas',
  startsAt: '2026-12-19T00:00:00Z',
  endsAt: '2027-01-02T23:59:59Z'
}

export const SEASONS: readonly SeasonDefinition[] = [CHRISTMAS_SEASON]

export const HOLIDAY_DISCOUNT_CAMPAIGN: HolidayDiscountCampaign = {
  id: 'holiday-2026',
  seasonId: 'christmas',
  percent: 25,
  label: 'Holiday Discount: 25% off',
  regularPrice: '$39',
  discountedPrice: '$29.25',
  yearlyReferencePrice: '$29.99',
  endsAt: '2027-01-02T23:59:59Z',
  endsAtLabel: 'January 2, 2027 (23:59 UTC)',
  pricingUrl: 'https://www.ferryssh.com/pricing'
}

function isWithinWindow(nowMs: number, startsAt: string, endsAt: string): boolean {
  if (!Number.isFinite(nowMs)) return false
  const startMs = Date.parse(startsAt)
  const endMs = Date.parse(endsAt)
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return false
  return nowMs >= startMs && nowMs <= endMs
}

export function getActiveSeason(nowMs: number = Date.now()): SeasonDefinition | null {
  for (const season of SEASONS) {
    if (isWithinWindow(nowMs, season.startsAt, season.endsAt)) {
      return season
    }
  }
  return null
}

export function getActiveHolidayDiscount(nowMs: number = Date.now()): HolidayDiscountCampaign | null {
  const season = getActiveSeason(nowMs)
  if (!season || season.id !== HOLIDAY_DISCOUNT_CAMPAIGN.seasonId) return null
  if (!isWithinWindow(nowMs, season.startsAt, HOLIDAY_DISCOUNT_CAMPAIGN.endsAt)) return null
  return HOLIDAY_DISCOUNT_CAMPAIGN
}
