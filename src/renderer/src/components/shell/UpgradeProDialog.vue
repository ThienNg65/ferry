<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { PRO_FEATURE_META } from '@shared/license'
import { useUpgradeDialog } from '../../composables/useUpgradeDialog'
import { useLicenseStore } from '../../stores/license.store'
import { useNotify } from '../../composables/useNotify'
import { openExternal } from '../../bridge/neutralinoApi'
import { onDialogTabKeydown } from '../../composables/useDialogFocusTrap'
import { HOLIDAY_DISCOUNT, isHolidayDiscountActive } from '../../utils/season'

const PRICING_URL = 'https://www.ferryssh.com/pricing'

const COMPARISON_ROWS: Array<{ feature: string; free: string; pro: string }> = [
  { feature: 'Saved Sites', free: 'Up to 4', pro: 'Unlimited' },
  { feature: 'Session Tabs', free: 'Up to 2', pro: 'Unlimited' },
  { feature: 'Live Server Logs', free: '1 active log', pro: 'Unlimited + filters' },
  { feature: 'Companion AI', free: '5 / day', pro: '75 / day' },
  { feature: 'Folder Sync', free: 'Not included', pro: 'Included' },
  { feature: 'Resource Monitor', free: '30s summary', pro: 'Live 1s + processes' },
  { feature: 'Tunnels, Jump Hosts & Proxies', free: 'Saved only', pro: 'Unlimited' },
  { feature: 'Customization', free: 'Glass UI, 3 accents, 2 layouts', pro: 'All themes, custom layout & CSS/macros' }
]

const dialog = useUpgradeDialog()
const license = useLicenseStore()
const notify = useNotify()
const holidayActive = isHolidayDiscountActive()

const email = ref('')
const key = ref('')
const busy = ref<'trial' | 'key' | null>(null)

const meta = computed(() => (dialog.feature.value ? PRO_FEATURE_META[dialog.feature.value] : null))

watch(dialog.isOpen, (open) => {
  if (open) {
    email.value = ''
    key.value = ''
  }
})

watch(
  () => license.status.isPro,
  (isPro) => {
    if (isPro) dialog.close()
  }
)

async function run(kind: 'trial' | 'key', fn: () => Promise<void>): Promise<void> {
  if (busy.value) return
  busy.value = kind
  try {
    await fn()
  } catch (e) {
    notify.error('License', e instanceof Error ? e.message : String(e))
  } finally {
    busy.value = null
  }
}

async function activateKey(): Promise<void> {
  await license.activate(key.value)
  dialog.close()
}
</script>

<template>
  <UModal
    :open="dialog.isOpen.value"
    title="Upgrade to Ferry Pro"
    :description="meta ? meta.description : 'Compare Free and Ferry Pro, start a 7-day trial, or activate your license key.'"
    :ui="{ overlay: 'z-[55]', content: 'z-[55] max-w-xl' }"
    @update:open="(v: boolean) => { if (!v) dialog.close() }"
  >
    <template #body>
      <div class="flex flex-col gap-4" @keydown.tab="onDialogTabKeydown">
        <p v-if="meta" class="text-sm font-medium text-highlighted">{{ meta.title }} is part of Ferry Pro.</p>
        <p class="text-xs text-muted">
          Everything you have saved stays yours: you can still view, connect, edit, delete and export it.
        </p>
        <p class="rounded-md border border-primary/25 bg-primary/8 px-3 py-2 text-xs font-medium text-highlighted">
        </p>
        <p v-if="holidayActive" class="flex items-center gap-1.5 text-xs font-medium text-highlighted">
          <UIcon name="i-lucide-gift" class="size-3.5 shrink-0 text-primary" />
          Holiday discount: {{ HOLIDAY_DISCOUNT.percent }}% off Lifetime ({{ HOLIDAY_DISCOUNT.lifetimePrice }}, was {{ HOLIDAY_DISCOUNT.lifetimeOriginalPrice }}) until {{ HOLIDAY_DISCOUNT.endsLabel }}.
        </p>

        <div class="overflow-hidden rounded-lg border border-default">
          <table class="w-full text-left text-xs" data-pro-comparison-table>
            <thead class="bg-muted/60 text-2xs font-semibold uppercase tracking-wide text-muted">
              <tr>
                <th scope="col" class="px-3 py-2">Feature</th>
                <th scope="col" class="px-3 py-2">Free</th>
                <th scope="col" class="px-3 py-2 text-amber-800 dark:text-amber-300">Pro</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-default/60">
              <tr v-for="row in COMPARISON_ROWS" :key="row.feature">
                <td class="px-3 py-1.5 font-medium text-highlighted">{{ row.feature }}</td>
                <td class="px-3 py-1.5 text-muted">{{ row.free }}</td>
                <td class="px-3 py-1.5 font-medium text-default">{{ row.pro }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <form v-if="!license.status.trialUsed" class="flex flex-col gap-2" @submit.prevent="run('trial', () => license.startTrial(email))">
          <label class="text-xs font-medium text-highlighted" for="upgrade-trial-email">Try Pro free for 7 days</label>
          <div class="flex gap-2">
            <UInput id="upgrade-trial-email" v-model="email" type="email" placeholder="you@example.com" class="flex-1" />
            <UButton type="submit" :disabled="!email.includes('@')" :loading="busy === 'trial'">Start trial</UButton>
          </div>
          <p class="text-xs text-muted">
            By starting the trial you agree to one reminder email around day 5. Reply unsubscribe to stop it. No card needed.
          </p>
        </form>

        <form class="flex flex-col gap-2" @submit.prevent="run('key', activateKey)">
          <label class="text-xs font-medium text-highlighted" for="upgrade-license-key">Already have a license key?</label>
          <div class="flex gap-2">
            <UInput id="upgrade-license-key" v-model="key" placeholder="FERRY-XXXX-XXXX-XXXX-XXXX" class="flex-1 font-mono" />
            <UButton type="submit" color="neutral" variant="outline" :disabled="key.trim().length < 10" :loading="busy === 'key'">
              Activate
            </UButton>
          </div>
        </form>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full flex-wrap items-center justify-between gap-2" @keydown.tab="onDialogTabKeydown">
        <UButton color="neutral" variant="link" icon="i-lucide-external-link" @click="openExternal(PRICING_URL)">
          See full feature comparison
        </UButton>
        <div class="flex items-center gap-2">
          <UButton color="neutral" variant="ghost" @click="dialog.close()">Not now</UButton>
          <UButton icon="i-lucide-crown" @click="openExternal(PRICING_URL)">Unlock Pro ($39 once or $4.99/mo)</UButton>
        </div>
      </div>
    </template>
  </UModal>
</template>
