import { computed, ref } from 'vue'
import { useLicenseStore } from '../stores/license.store'
import { getActiveHolidayDiscount, type HolidayDiscountCampaign } from '../utils/seasonalTheme'

export const HOLIDAY_PROMO_DISMISSED_PREFIX = 'ferry:promo:dismissed:'

function readDismissed(campaignId: string): boolean {
  try {
    return localStorage.getItem(`${HOLIDAY_PROMO_DISMISSED_PREFIX}${campaignId}`) === '1'
  } catch {
    return false
  }
}

function writeDismissed(campaignId: string): void {
  try {
    localStorage.setItem(`${HOLIDAY_PROMO_DISMISSED_PREFIX}${campaignId}`, '1')
  } catch {
    return
  }
}

export function useHolidayPromo(nowMs?: () => number) {
  const license = useLicenseStore()
  const campaign = computed<HolidayDiscountCampaign | null>(() =>
    getActiveHolidayDiscount(nowMs ? nowMs() : Date.now())
  )
  const dismissed = ref(campaign.value ? readDismissed(campaign.value.id) : false)

  const isEligibleTier = computed(
    () => !license.storeBuild && (!license.isPro || license.status.tier === 'trial')
  )
  const isPromoActive = computed(() => Boolean(campaign.value) && isEligibleTier.value)
  const showBanner = computed(() => isPromoActive.value && !dismissed.value)

  function dismiss(): void {
    dismissed.value = true
    if (campaign.value) {
      writeDismissed(campaign.value.id)
    }
  }

  return {
    campaign,
    isEligibleTier,
    isPromoActive,
    showBanner,
    dismissed,
    dismiss
  }
}
