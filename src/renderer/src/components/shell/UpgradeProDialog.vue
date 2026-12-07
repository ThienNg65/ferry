<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { PRO_FEATURE_META } from '@shared/license'
import { useUpgradeDialog } from '../../composables/useUpgradeDialog'
import { useLicenseStore } from '../../stores/license.store'
import { useNotify } from '../../composables/useNotify'
import { openExternal } from '../../bridge/neutralinoApi'
import { onDialogTabKeydown } from '../../composables/useDialogFocusTrap'

const PRICING_URL = 'https://ferryssh.com/#pricing'

const COMPARISON_ROWS: Array<{ feature: string; free: string; pro: string }> = [
  { feature: 'Saved Sites', free: 'Up to 3', pro: 'Unlimited' },
  { feature: 'Session Tabs', free: 'Up to 2', pro: 'Unlimited' },
  { feature: 'Live Log Tail', free: 'Up to 3 logs', pro: 'Unlimited' },
  { feature: 'Companion AI', free: '10 / day', pro: 'Unlimited' },
  { feature: 'Folder Sync', free: 'Not included', pro: 'Included' },
  { feature: 'Resource Monitor', free: '30s summary', pro: 'Live + processes' },
  { feature: 'SSH Tunnels', free: 'View & edit', pro: 'Unlimited' },
  { feature: 'Jump Hosts & Proxies', free: 'Saved only', pro: 'Unlimited' },
  { feature: 'File Filters', free: 'Saved only', pro: 'Unlimited' }
]

const dialog = useUpgradeDialog()
const license = useLicenseStore()
const notify = useNotify()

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

// A license that becomes active (trial, key, or a live status event) closes the dialog.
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
    :description="meta ? meta.description : 'Compare Free and Ferry Pro, start a 14-day trial, or activate your license key.'"
    :ui="{ overlay: 'z-[55]', content: 'z-[55] max-w-xl' }"
    @update:open="(v: boolean) => { if (!v) dialog.close() }"
  >
    <template #body>
      <div class="flex flex-col gap-4" @keydown.tab="onDialogTabKeydown">
        <p v-if="meta" class="text-sm font-medium text-highlighted">{{ meta.title }} is part of Ferry Pro.</p>
        <p class="text-xs text-muted">
          Everything you have saved stays yours: you can still view, connect, edit, delete and export it.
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
          <label class="text-xs font-medium text-highlighted" for="upgrade-trial-email">Try Pro free for 14 days</label>
          <div class="flex gap-2">
            <UInput id="upgrade-trial-email" v-model="email" type="email" placeholder="you@example.com" class="flex-1" />
            <UButton type="submit" :disabled="!email.includes('@')" :loading="busy === 'trial'">Start trial</UButton>
          </div>
          <p class="text-xs text-muted">
            By starting the trial you agree to one reminder email around day 12. Reply unsubscribe to stop it. No card needed.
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
          <UButton icon="i-lucide-crown" @click="openExternal(PRICING_URL)">Join the Pros now</UButton>
        </div>
      </div>
    </template>
  </UModal>
</template>
