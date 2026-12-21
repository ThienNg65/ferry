<script setup lang="ts">
import { useHolidayPromo } from '../../composables/useHolidayPromo'
import { useUpgradeDialog } from '../../composables/useUpgradeDialog'
import { useUiStore } from '../../stores/ui.store'

withDefaults(
  defineProps<{
    suppressed?: boolean
  }>(),
  {
    suppressed: false
  }
)

const { campaign, showBanner, dismiss } = useHolidayPromo()
const upgradeDialog = useUpgradeDialog()
const ui = useUiStore()
</script>

<template>
  <div
    v-if="!suppressed && showBanner && campaign"
    data-holiday-promo-banner
    role="region"
    aria-label="Holiday discount"
    class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-xs"
    :class="
      ui.glassUiEnabled
        ? 'ferry-glass-chrome border-[var(--ferry-glass-chrome-border)]'
        : 'border-default bg-muted/70'
    "
  >
    <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
      <span class="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-700 px-2 py-0.5 text-2xs font-semibold text-white dark:bg-emerald-500/20 dark:text-emerald-300">
        <UIcon name="i-lucide-sparkles" class="size-3" aria-hidden="true" />
        {{ campaign.label }}
      </span>
      <span class="text-highlighted">
        Ferry Lifetime is <strong class="font-semibold">{{ campaign.discountedPrice }}</strong> one-time (regular <span class="line-through text-muted">{{ campaign.regularPrice }}</span>), all future updates included. Ends {{ campaign.endsAtLabel }}.
      </span>
    </div>
    <div class="flex shrink-0 items-center gap-1.5">
      <button
        type="button"
        data-holiday-promo-cta
        class="inline-flex min-h-6 cursor-pointer items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-0.5 text-2xs font-semibold text-white transition-colors hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-primary dark:bg-emerald-500 dark:text-slate-950 dark:hover:bg-emerald-400"
        @click="upgradeDialog.open()"
      >
        Claim {{ campaign.percent }}% off
      </button>
      <button
        type="button"
        data-holiday-promo-dismiss
        aria-label="Dismiss holiday discount banner"
        class="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted transition-colors hover:bg-elevated hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
        @click="dismiss()"
      >
        <UIcon name="i-lucide-x" class="size-3.5" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>
