<script setup lang="ts">
import { computed, ref } from 'vue'
import { useLicenseStore } from '../../stores/license.store'
import CopyIcon from './CopyIcon.vue'
import { useNotify } from '../../composables/useNotify'
import { openExternal } from '../../bridge/neutralinoApi'
import SettingsRow from './SettingsRow.vue'
import { useHolidayPromo } from '../../composables/useHolidayPromo'

const PRICING_URL = 'https://www.ferryssh.com/pricing'

const license = useLicenseStore()
const notify = useNotify()
const holidayPromo = useHolidayPromo()
const buyDescription = computed(() => {
  const c = holidayPromo.campaign.value
  if (holidayPromo.isPromoActive.value && c) {
    return `${c.label}: Lifetime ${c.discountedPrice} one-time (regular ${c.regularPrice}, all future updates included). Cheaper than 1 year of Pro Yearly (${c.yearlyReferencePrice}/yr). Monthly $4.99. Automatic local PPP pricing at checkout. 7-day refund. Ends ${c.endsAtLabel}.`
  }
  return 'Monthly ($4.99), Yearly ($29.99), or Lifetime ($39 one-time, all future updates). 7-day refund.'
})

const email = ref('')
const key = ref('')
const token = ref('')
const busy = ref<'trial' | 'key' | 'token' | 'deactivate' | null>(null)

async function run(kind: NonNullable<typeof busy.value>, fn: () => Promise<void | boolean>, done: string): Promise<void> {
  if (busy.value) return
  busy.value = kind
  try {
    if ((await fn()) !== false) notify.success(done)
  } catch (e) {
    notify.error('License', e instanceof Error ? e.message : String(e))
  } finally {
    busy.value = null
  }
}

const startTrial = (): Promise<void> =>
  run('trial', async () => { await license.startTrial(email.value); email.value = '' }, 'Your 7-day Pro trial has started.')
const activate = (): Promise<void> =>
  run('key', async () => { await license.activate(key.value); key.value = '' }, 'Ferry Pro is activated on this device.')
const importToken = (): Promise<void> =>
  run('token', async () => { await license.importOfflineToken(token.value); token.value = '' }, 'Activation token accepted.')
const deactivate = (): Promise<void> =>
  run('deactivate', async () => {
    if (!(await license.deactivate())) {
      notify.error('License', 'This device switched to Free, but the slot may still be in use. Contact support to free it.')
      return false
    }
    return true
  }, 'This device was deactivated.')

async function copyDeviceId(): Promise<void> {
  try {
    await navigator.clipboard.writeText(license.status.machineHash)
    notify.success('Device ID copied', undefined, { log: false, copyKey: 'device-id' })
  } catch {
    notify.error('Could not copy', 'Select the Device ID and copy it manually.')
  }
}
</script>

<template>
  <div>
    <SettingsRow label="Plan" description="Free includes 4 saved sites, 2 tabs, 1 live log, 5 AI chats/day, SFTP, and the SSH Terminal. Allowed at work.">
      <span class="rounded-md bg-primary/10 px-2 py-1 text-xs font-semibold text-primary" data-testid="license-tier">
        {{ license.tierLabel }}
      </span>
    </SettingsRow>

    <SettingsRow
      v-if="license.status.source === 'license' && license.status.updatesUntil"
      label="Updates"
      description="Pro keeps working on every version you already have."
    >
      <span class="text-sm text-toned">Updates covered through {{ license.status.updatesUntil }}</span>
    </SettingsRow>

    <SettingsRow v-if="license.status.maskedKey" label="License key">
      <span class="font-mono text-xs text-toned">{{ license.status.maskedKey }}</span>
    </SettingsRow>

    <SettingsRow
      v-if="license.status.source === 'license'"
      label="Move to another device"
      description="Frees this device's slot so you can activate the same key elsewhere."
    >
      <UButton color="neutral" variant="outline" :loading="busy === 'deactivate'" @click="deactivate">
        Deactivate this device
      </UButton>
    </SettingsRow>

    <template v-else>
      <SettingsRow
        v-if="!license.status.trialUsed"
        label="Start a 7-day Pro trial"
        description="We email you once, around day 5, before the trial ends. Reply unsubscribe to stop it. No card needed."
        stacked
      >
        <form class="flex gap-2" @submit.prevent="startTrial">
          <UInput v-model="email" type="email" placeholder="you@example.com" aria-label="Email for the trial" class="flex-1" />
          <UButton type="submit" :disabled="!email.includes('@')" :loading="busy === 'trial'">Start trial</UButton>
        </form>
      </SettingsRow>

      <SettingsRow label="License key" description="Paste the key from your purchase email." stacked>
        <form class="flex gap-2" @submit.prevent="activate">
          <UInput v-model="key" placeholder="FERRY-XXXX-XXXX-XXXX-XXXX" aria-label="License key" class="flex-1 font-mono" />
          <UButton type="submit" :disabled="key.trim().length < 10" :loading="busy === 'key'">Activate</UButton>
        </form>
      </SettingsRow>

      <SettingsRow label="Buy Ferry Pro" :description="buyDescription">
        <UButton color="neutral" variant="outline" icon="i-lucide-external-link" @click="openExternal(PRICING_URL)">
          See pricing
        </UButton>
      </SettingsRow>

      <details class="border-b border-muted/70 py-4">
        <summary class="cursor-pointer text-sm font-medium text-highlighted">Paste offline activation token</summary>
        <p class="mt-2 text-xs text-muted">For networks that block the license server. Support sends you a token for your Device ID.</p>
        <form class="mt-2 flex gap-2" @submit.prevent="importToken">
          <UInput v-model="token" placeholder="ferry1.…" aria-label="Offline activation token" class="flex-1 font-mono" />
          <UButton type="submit" :disabled="!token.startsWith('ferry1.')" :loading="busy === 'token'">Apply</UButton>
        </form>
      </details>
    </template>

    <SettingsRow label="Device ID" description="Share this with support if you need an offline token or a device reset.">
      <div class="flex items-center gap-2">
        <code class="max-w-48 truncate font-mono text-xs text-toned" :title="license.status.machineHash">{{ license.status.machineHash }}</code>
        <UTooltip text="Copy Device ID">
          <UButton size="xs" color="neutral" variant="ghost" aria-label="Copy Device ID" @click="copyDeviceId">
            <template #leading>
              <CopyIcon copy-key="device-id" icon-class="size-4" />
            </template>
          </UButton>
        </UTooltip>
      </div>
    </SettingsRow>
  </div>
</template>
