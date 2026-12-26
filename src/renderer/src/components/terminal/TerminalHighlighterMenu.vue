<script setup lang="ts">
import { computed, ref } from 'vue'
import { HIGHLIGHT_PROFILE_OPTIONS, type HighlightProfileId } from '@shared/contract'
import { useSessionsStore } from '../../stores/sessions.store'
import { useTerminalHighlightStore } from '../../stores/terminalHighlight.store'
import { useTerminalStreamsStore } from '../../stores/terminalStreams.store'
import { useLicenseStore } from '../../stores/license.store'
import { useSettingsDialog } from '../../composables/useSettingsDialog'
import ProBadge from '../shell/ProBadge.vue'

const open = ref(false)
const sessions = useSessionsStore()
const highlightStore = useTerminalHighlightStore()
const terminalStreams = useTerminalStreamsStore()
const license = useLicenseStore()
const settingsDialog = useSettingsDialog()

const activeSessionId = computed(() => sessions.activeSessionId)
const activeProfile = computed(() => highlightStore.effectiveProfileForSession(activeSessionId.value))
const activeOption = computed(
  () => HIGHLIGHT_PROFILE_OPTIONS.find((opt) => opt.id === activeProfile.value) ?? HIGHLIGHT_PROFILE_OPTIONS[0]
)
const isEnabled = computed(() => activeProfile.value !== 'off')
const isAltScreen = computed(() =>
  activeSessionId.value ? terminalStreams.isAlternateScreen(activeSessionId.value) : false
)

const tooltipText = computed(() => {
  if (!isEnabled.value) {
    return 'Syntax highlighting: Off'
  }
  if (isAltScreen.value) {
    return `Syntax highlighting: ${activeOption.value.shortLabel} (paused in full-screen app)`
  }
  return `Syntax highlighting: ${activeOption.value.shortLabel}`
})

async function onToggleEnabled(enabled: boolean): Promise<void> {
  if (enabled) {
    const target: HighlightProfileId =
      license.isPro && highlightStore.lastNonOffProfile ? highlightStore.lastNonOffProfile : 'sysadmin'
    await highlightStore.setSessionProfile(activeSessionId.value, target)
  } else {
    await highlightStore.setSessionProfile(activeSessionId.value, 'off')
  }
}

async function selectProfile(profile: HighlightProfileId): Promise<void> {
  const changed = await highlightStore.setSessionProfile(activeSessionId.value, profile)
  if (changed) {
    open.value = false
  }
}

function openCustomRulesSettings(): void {
  open.value = false
  settingsDialog.open('terminal', 'highlight')
}
</script>

<template>
  <UPopover v-model:open="open" :content="{ align: 'end', sideOffset: 6 }">
    <UTooltip :text="tooltipText">
      <UButton
        data-terminal-highlighter-trigger
        icon="i-lucide-highlighter"
        :color="isEnabled ? 'primary' : 'neutral'"
        :variant="isEnabled ? 'soft' : 'ghost'"
        size="xs"
        aria-label="Terminal syntax highlighting"
        class="min-h-6 gap-1"
      >
        <span v-if="isEnabled" class="hidden text-2xs font-medium @[560px]:inline">
          {{ activeOption.shortLabel }}
        </span>
      </UButton>
    </UTooltip>

    <template #content>
      <div data-terminal-highlighter-menu class="flex w-64 flex-col gap-1.5 p-2 text-xs">
        <div class="flex items-center justify-between gap-2 px-1 py-0.5">
          <span class="font-semibold text-highlighted">Syntax highlighting</span>
          <USwitch
            :model-value="isEnabled"
            size="xs"
            aria-label="Toggle terminal syntax highlighting"
            @update:model-value="(v: boolean) => void onToggleEnabled(v)"
          />
        </div>

        <div
          v-if="isEnabled && isAltScreen"
          data-highlighter-alt-paused
          class="flex items-center gap-1.5 rounded-md border border-warning/30 bg-warning/10 px-2 py-1 text-2xs text-default"
        >
          <UIcon name="i-lucide-pause-circle" class="size-3.5 shrink-0 text-warning" />
          <span>Paused inside full-screen app</span>
        </div>

        <div role="radiogroup" aria-label="Highlighting profile" class="flex flex-col gap-0.5">
          <button
            v-for="opt in HIGHLIGHT_PROFILE_OPTIONS"
            :key="opt.id"
            type="button"
            role="radio"
            :aria-checked="activeProfile === opt.id"
            :data-highlight-profile="opt.id"
            class="flex w-full cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary"
            :class="activeProfile === opt.id ? 'bg-primary/12 text-highlighted' : 'text-default hover:bg-muted/60'"
            @click="void selectProfile(opt.id)"
          >
            <UIcon
              :name="activeProfile === opt.id ? 'i-lucide-check' : 'i-lucide-circle'"
              class="mt-0.5 size-3.5 shrink-0"
              :class="activeProfile === opt.id ? 'text-primary' : 'text-muted opacity-40'"
            />
            <span class="min-w-0 flex-1">
              <span class="flex items-center gap-1.5 font-medium">
                <span>{{ opt.label }}</span>
                <ProBadge v-if="opt.proOnly" />
              </span>
              <span class="block text-2xs text-muted">{{ opt.description }}</span>
            </span>
          </button>
        </div>

        <div class="border-t border-default pt-1.5">
          <UButton
            data-open-highlight-settings
            icon="i-lucide-sliders-horizontal"
            color="neutral"
            variant="ghost"
            size="xs"
            class="w-full justify-start"
            @click="openCustomRulesSettings"
          >
            Manage custom rules
          </UButton>
        </div>
      </div>
    </template>
  </UPopover>
</template>
