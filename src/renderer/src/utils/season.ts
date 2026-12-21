export const NOEL_CAMPAIGN_ID = '2026'

export const HOLIDAY_DISCOUNT = {
  percent: 25,
  lifetimePrice: '$29.25',
  lifetimeOriginalPrice: '$39',
  endsLabel: 'Jan 2',
  startsAt: '2026-12-20T00:00:00Z',
  endsAt: '2027-01-02T23:59:59Z',
  pricingUrl: 'https://www.ferryssh.com/pricing'
} as const

export function isNoelSeason(now: Date = new Date()): boolean {
  const month = now.getMonth()
  const date = now.getDate()
  return (month === 11 && date >= 20) || (month === 0 && date <= 2)
}

export function isHolidayDiscountActive(nowMs: number = Date.now()): boolean {
  return nowMs >= Date.parse(HOLIDAY_DISCOUNT.startsAt) && nowMs <= Date.parse(HOLIDAY_DISCOUNT.endsAt)
}

export interface HolidayNoticeInput {
  nowMs: number
  dismissed: boolean
  storeBuild: boolean
  isPro: boolean
  tier: string
  licenseLoaded: boolean
  legalConsentPending: boolean
  reviewPromptVisible: boolean
}

export function shouldShowHolidayNotice(input: HolidayNoticeInput): boolean {
  return (
    isHolidayDiscountActive(input.nowMs) &&
    !input.dismissed &&
    !input.storeBuild &&
    input.licenseLoaded &&
    (!input.isPro || input.tier === 'trial') &&
    !input.legalConsentPending &&
    !input.reviewPromptVisible
  )
}
