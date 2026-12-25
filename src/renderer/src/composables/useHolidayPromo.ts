import { computed, ref } from 'vue'
import { useLicenseStore } from '../stores/license.store'
import { useReviewPromptStore } from '../stores/reviewPrompt.store'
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

const dismissals = ref(0)

export function useHolidayPromo(nowMs?: () => number) {
  const license = useLicenseStore()
  const reviewPrompt = useReviewPromptStore()
  const campaign = computed<HolidayDiscountCampaign | null>(() =>
    getActiveHolidayDiscount(nowMs ? nowMs() : Date.now())
  )
  const dismissed = computed(() => {
    void dismissals.value
    return campaign.value ? readDismissed(campaign.value.id) : false
  })

  const isEligibleTier = computed(
    () => license.loaded && !license.storeBuild && (!license.isPro || license.status.tier === 'trial')
  )
  const isPromoActive = computed(() => Boolean(campaign.value) && isEligibleTier.value)
  const showBanner = computed(
    () => isPromoActive.value && !dismissed.value && reviewPrompt.persisted.sshSuccessCount > 0
  )

  function dismiss(): void {
    if (campaign.value) {
      writeDismissed(campaign.value.id)
      dismissals.value++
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
