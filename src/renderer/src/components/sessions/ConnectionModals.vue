<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import UCheckbox from '@nuxt/ui/components/Checkbox.vue'
import { useSessionsStore } from '../../stores/sessions.store'
import PasswordInput from '../shell/PasswordInput.vue'

const sessions = useSessionsStore()

const copiedFingerprint = ref(false)
async function copyFingerprint(): Promise<void> {
  const fp = sessions.pendingHostKeyPrompt?.fingerprint
  if (!fp) return
  try {
    await navigator.clipboard.writeText(fp)
    copiedFingerprint.value = true
    setTimeout(() => { copiedFingerprint.value = false }, 1500)
  } catch {
    // Clipboard unavailable in headless environments.
  }
}

const mismatchConfirmed = ref(false)
const copiedMismatchSide = ref<'expected' | 'presented' | null>(null)
const mismatchCancelRef = ref<HTMLElement | null>(null)
let copiedMismatchTimer: ReturnType<typeof setTimeout> | null = null

const mismatchHostKey = computed(() => sessions.pendingHostKeyMismatch?.hostKey)
const hasMismatchComparison = computed(() =>
  Boolean(mismatchHostKey.value?.expectedFingerprint && mismatchHostKey.value?.presentedFingerprint)
)

function setMismatchCancelRef(el: unknown): void {
  if (el instanceof HTMLElement) {
    mismatchCancelRef.value = el
  } else if (el && typeof el === 'object' && '$el' in el && (el as { $el?: unknown }).$el instanceof HTMLElement) {
    mismatchCancelRef.value = (el as { $el: HTMLElement }).$el
  } else {
    mismatchCancelRef.value = null
  }
}

function onMismatchOpenAutoFocus(event: Event): void {
  event.preventDefault()
  void nextTick(() => {
    mismatchCancelRef.value?.focus()
  })
}

watch(
  () => sessions.pendingHostKeyMismatch,
  () => {
    mismatchConfirmed.value = false
    copiedMismatchSide.value = null
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  if (copiedMismatchTimer) {
    clearTimeout(copiedMismatchTimer)
    copiedMismatchTimer = null
  }
})

async function copyMismatchFingerprint(side: 'expected' | 'presented', value: string | undefined): Promise<void> {
  if (!value) return
  try {
    await navigator.clipboard.writeText(value)
    copiedMismatchSide.value = side
    if (copiedMismatchTimer) clearTimeout(copiedMismatchTimer)
    copiedMismatchTimer = setTimeout(() => {
      copiedMismatchSide.value = null
    }, 1500)
  } catch {
    // Clipboard unavailable in headless environments.
  }
}

function formatRecordedDate(iso: string | undefined): string | null {
  if (!iso) return null
  const parsed = new Date(iso)
  return Number.isNaN(parsed.getTime()) ? null : parsed.toLocaleDateString()
}

const hostKeySubmitting = ref(false)
const keyboardSubmitting = ref(false)
const keyboardAnswers = ref<string[]>([])
/** Template refs for each prompt's input, keyed by prompt index — lets Enter on a non-last
 * prompt (e.g. password before an OTP prompt) move focus forward instead of submitting early. */
const keyboardPromptInputs = ref<({ inputRef?: HTMLInputElement } | null)[]>([])

watch(
  () => sessions.pendingKeyboardPrompt,
  (prompt) => {
    keyboardPromptInputs.value = []
    keyboardAnswers.value = prompt ? prompt.prompts.map(() => '') : []
  },
  { immediate: true }
)

function onKeyboardPromptEnter(index: number): void {
  const promptCount = sessions.pendingKeyboardPrompt?.prompts.length ?? 0
  if (index >= promptCount - 1) {
    void submitKeyboardAnswers()
    return
  }
  keyboardPromptInputs.value[index + 1]?.inputRef?.focus()
}

async function onHostKeyRespond(accept: boolean): Promise<void> {
  const requestId = sessions.pendingHostKeyPrompt?.requestId
  if (!requestId || hostKeySubmitting.value) return
  hostKeySubmitting.value = true
  try {
    await sessions.respondHostKey(requestId, accept)
  } finally {
    hostKeySubmitting.value = false
  }
}

async function submitKeyboardAnswers(): Promise<void> {
  const requestId = sessions.pendingKeyboardPrompt?.requestId
  if (!requestId || keyboardSubmitting.value) return
  keyboardSubmitting.value = true
  try {
    await sessions.respondKeyboardInteractive(requestId, [...keyboardAnswers.value])
  } finally {
    keyboardSubmitting.value = false
  }
}

async function onKeyboardCancel(): Promise<void> {
  const requestId = sessions.pendingKeyboardPrompt?.requestId
  if (!requestId || keyboardSubmitting.value) return
  keyboardSubmitting.value = true
  try {
    await sessions.cancelKeyboardInteractive(requestId)
  } finally {
    keyboardSubmitting.value = false
  }
}
</script>

<template>
  <UModal
    :open="Boolean(sessions.pendingHostKeyMismatch)"
    title="Host key changed"
    :content="{ onOpenAutoFocus: onMismatchOpenAutoFocus }"
    :ui="{ footer: 'flex-wrap justify-end' }"
    @update:open="(v: boolean) => { if (!v) sessions.dismissHostKeyMismatch(sessions.activeTabId) }"
  >
    <template #body>
      <div class="flex flex-col gap-3">
        <div v-if="sessions.pendingHostKeyMismatch?.label || sessions.pendingHostKeyMismatch?.hostLabel" class="text-xs text-muted">
          Target: <span class="font-medium text-highlighted">{{ sessions.pendingHostKeyMismatch?.label }}</span>
          <span v-if="sessions.pendingHostKeyMismatch?.hostLabel"> ({{ sessions.pendingHostKeyMismatch?.hostLabel }})</span>
        </div>
        <UAlert
          role="alert"
          color="warning"
          variant="soft"
          icon="i-lucide-shield-alert"
          title="This could mean a man-in-the-middle attack"
        />
        <div v-if="mismatchHostKey" class="flex flex-wrap items-center gap-2 text-xs text-muted">
          <UBadge
            v-if="mismatchHostKey.role === 'jump'"
            color="warning"
            variant="subtle"
            size="xs"
          >
            Jump host{{ typeof mismatchHostKey.hopIndex === 'number' ? ` #${mismatchHostKey.hopIndex + 1}` : '' }}
          </UBadge>
          <UBadge
            v-else-if="mismatchHostKey.role === 'target'"
            color="neutral"
            variant="outline"
            size="xs"
          >
            Target host
          </UBadge>
          <span class="font-mono font-medium text-highlighted">
            {{ mismatchHostKey.host }}:{{ mismatchHostKey.port }}
          </span>
        </div>
        <div v-if="hasMismatchComparison" class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div class="flex flex-col gap-1.5 rounded-md border border-default bg-muted/60 p-2.5">
            <div class="flex items-center justify-between gap-1.5">
              <span class="text-xs font-medium text-highlighted">Previous (Trusted)</span>
              <UBadge
                v-if="mismatchHostKey?.expectedAlgorithm"
                color="neutral"
                variant="outline"
                size="xs"
                class="font-mono"
              >
                {{ mismatchHostKey.expectedAlgorithm }}
              </UBadge>
            </div>
            <div class="flex items-start gap-1.5">
              <code class="min-w-0 flex-1 break-all font-mono text-2xs text-default">{{ mismatchHostKey?.expectedFingerprint }}</code>
              <UButton
                size="xs"
                color="neutral"
                variant="ghost"
                :icon="copiedMismatchSide === 'expected' ? 'i-lucide-check' : 'i-lucide-copy'"
                :aria-label="copiedMismatchSide === 'expected' ? 'Copied previous fingerprint' : 'Copy previous fingerprint'"
                @click="copyMismatchFingerprint('expected', mismatchHostKey?.expectedFingerprint)"
              />
            </div>
            <span v-if="formatRecordedDate(mismatchHostKey?.expectedRecordedAt)" class="text-3xs text-muted">
              Trusted {{ formatRecordedDate(mismatchHostKey?.expectedRecordedAt) }}
            </span>
          </div>

          <div class="flex flex-col gap-1.5 rounded-md border border-warning/50 bg-warning/5 p-2.5">
            <div class="flex items-center justify-between gap-1.5">
              <span class="text-xs font-medium text-highlighted">Incoming (New)</span>
              <UBadge
                v-if="mismatchHostKey?.presentedAlgorithm"
                color="warning"
                variant="subtle"
                size="xs"
                class="font-mono"
              >
                {{ mismatchHostKey.presentedAlgorithm }}
              </UBadge>
            </div>
            <div class="flex items-start gap-1.5">
              <code class="min-w-0 flex-1 break-all font-mono text-2xs text-highlighted">{{ mismatchHostKey?.presentedFingerprint }}</code>
              <UButton
                size="xs"
                color="neutral"
                variant="ghost"
                :icon="copiedMismatchSide === 'presented' ? 'i-lucide-check' : 'i-lucide-copy'"
                :aria-label="copiedMismatchSide === 'presented' ? 'Copied incoming fingerprint' : 'Copy incoming fingerprint'"
                @click="copyMismatchFingerprint('presented', mismatchHostKey?.presentedFingerprint)"
              />
            </div>
            <span class="text-3xs text-muted">
              Verify with <code class="font-mono">ssh-keygen -lf</code> before trusting
            </span>
          </div>
        </div>
        <p v-else class="break-words [overflow-wrap:anywhere] text-sm text-default">{{ sessions.pendingHostKeyMismatch?.message }}</p>
        <p class="text-xs text-muted">
          Only continue if you're certain the change is legitimate, for example if the server was reinstalled or its key was
          deliberately rotated.
        </p>
        <UCheckbox
          v-model="mismatchConfirmed"
          label="I verified the new fingerprint and want to replace the stored host key"
        />
      </div>
    </template>
    <template #footer>
      <UButton
        :ref="setMismatchCancelRef"
        color="neutral"
        variant="outline"
        autofocus
        @click="sessions.dismissHostKeyMismatch(sessions.activeTabId)"
      >
        Cancel
      </UButton>
      <UButton
        color="warning"
        :disabled="!mismatchConfirmed || sessions.connecting"
        :loading="sessions.connecting"
        @click="sessions.acceptHostKeyAndRetry(sessions.activeTabId)"
      >
        Replace key &amp; connect
      </UButton>
    </template>
  </UModal>

  <UModal
    :open="Boolean(sessions.pendingHostKeyPrompt)"
    title="Trust this server?"
    :ui="{ footer: 'flex-wrap justify-end' }"
    @update:open="(v: boolean) => { if (!v) void onHostKeyRespond(false) }"
  >
    <template #body>
      <div class="flex flex-col gap-3">
        <div class="flex flex-wrap items-center gap-2 text-xs text-muted">
          <UBadge
            v-if="sessions.pendingHostKeyPrompt?.role === 'jump'"
            color="warning"
            variant="subtle"
            size="xs"
          >
            Jump host{{ typeof sessions.pendingHostKeyPrompt.hopIndex === 'number' ? ` #${sessions.pendingHostKeyPrompt.hopIndex + 1}` : '' }}
          </UBadge>
          <UBadge
            v-else-if="sessions.pendingHostKeyPrompt?.role === 'target'"
            color="primary"
            variant="subtle"
            size="xs"
          >
            Target host
          </UBadge>
          <UBadge
            v-if="sessions.pendingHostKeyPrompt?.algorithm"
            color="neutral"
            variant="outline"
            size="xs"
            class="font-mono"
          >
            {{ sessions.pendingHostKeyPrompt.algorithm }}
          </UBadge>
          <span v-if="sessions.pendingHostKeyPromptTab?.label">
            Tab: <span class="font-medium text-highlighted">{{ sessions.pendingHostKeyPromptTab.label }}</span>
          </span>
        </div>
        <p class="text-sm text-default">
          First connection to
          <span class="font-medium">{{ sessions.pendingHostKeyPrompt?.host }}:{{ sessions.pendingHostKeyPrompt?.port }}</span>.
          Check that this fingerprint matches the one your server administrator gave you.
        </p>
        <div class="flex items-start gap-2 rounded-md bg-muted p-2">
          <code class="min-w-0 flex-1 break-all font-mono text-xs text-highlighted">{{ sessions.pendingHostKeyPrompt?.fingerprint }}</code>
          <UButton
            size="xs"
            color="neutral"
            variant="ghost"
            :icon="copiedFingerprint ? 'i-lucide-check' : 'i-lucide-copy'"
            :aria-label="copiedFingerprint ? 'Copied fingerprint' : 'Copy fingerprint'"
            @click="copyFingerprint"
          />
        </div>
      </div>
    </template>
    <template #footer>
      <UButton color="neutral" variant="outline" autofocus :disabled="hostKeySubmitting" @click="onHostKeyRespond(false)">Cancel</UButton>
      <UButton color="primary" :loading="hostKeySubmitting" :disabled="hostKeySubmitting" @click="onHostKeyRespond(true)">Trust &amp; connect</UButton>
    </template>
  </UModal>

  <UModal
    :open="Boolean(sessions.pendingKeyboardPrompt)"
    title="Authentication required"
    :ui="{ footer: 'flex-wrap justify-end' }"
    @update:open="(v: boolean) => { if (!v) void onKeyboardCancel() }"
  >
    <template #body>
      <div class="flex flex-col gap-3">
        <div v-if="sessions.pendingKeyboardPromptTab?.label || sessions.pendingKeyboardPromptTab?.hostLabel" class="text-xs text-muted">
          Server:
          <span class="font-medium text-highlighted">
            {{ sessions.pendingKeyboardPromptTab?.label ?? sessions.pendingKeyboardPromptTab?.hostLabel }}
          </span>
          <span v-if="sessions.pendingKeyboardPromptTab?.label && sessions.pendingKeyboardPromptTab?.hostLabel">
            ({{ sessions.pendingKeyboardPromptTab.hostLabel }})
          </span>
        </div>
        <p v-if="sessions.pendingKeyboardPrompt?.instructions" class="text-sm text-default">
          {{ sessions.pendingKeyboardPrompt.instructions }}
        </p>
        <UFormField
          v-for="(prompt, i) in sessions.pendingKeyboardPrompt?.prompts ?? []"
          :key="i"
          :label="prompt.prompt"
        >
          <UInput
            v-if="prompt.echo"
            :ref="(el: any) => { keyboardPromptInputs[i] = el }"
            v-model="keyboardAnswers[i]"
            type="text"
            class="w-full"
            :autofocus="i === 0"
            @keyup.enter="onKeyboardPromptEnter(i)"
          />
          <PasswordInput
            v-else
            :ref="(el: any) => { keyboardPromptInputs[i] = el }"
            v-model="keyboardAnswers[i]"
            :label="prompt.prompt"
            class="w-full"
            :autofocus="i === 0"
            @keyup.enter="onKeyboardPromptEnter(i)"
          />
        </UFormField>
      </div>
    </template>
    <template #footer>
      <UButton color="neutral" variant="outline" :disabled="keyboardSubmitting" @click="onKeyboardCancel">Cancel</UButton>
      <UButton :loading="keyboardSubmitting" :disabled="keyboardSubmitting" @click="submitKeyboardAnswers">Submit</UButton>
    </template>
  </UModal>
</template>
