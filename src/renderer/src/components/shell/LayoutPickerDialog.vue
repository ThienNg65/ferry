<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  useUiStore,
  type LayoutPreset,
  type LayoutSnapshot,
  type SitesSidebarMode,
  type ToolPlacement
} from '../../stores/ui.store'
import { onDialogTabKeydown } from '../../composables/useDialogFocusTrap'
import { useLicenseStore } from '../../stores/license.store'
import { useUpgradeDialog } from '../../composables/useUpgradeDialog'
import ProBadge from './ProBadge.vue'
import { usePointerSpotlight } from '../../composables/usePointerSpotlight'
import { useMagneticHover } from '../../composables/useMagneticHover'

const props = withDefaults(
  defineProps<{
    open: boolean
    firstRun?: boolean
  }>(),
  {
    firstRun: false
  }
)

const emit = defineEmits<{
  'update:open': [value: boolean]
}>()

const ui = useUiStore()
const license = useLicenseStore()
const upgradeDialog = useUpgradeDialog()
const spotlight = usePointerSpotlight()
const applyMagnetic = useMagneticHover()
const initialSnapshot = ref<LayoutSnapshot | null>(null)
const selectedChoice = ref<LayoutPreset>(ui.layoutPreset)
let confirmed = false

watch(
  () => props.open,
  (isOpen, wasOpen) => {
    if (isOpen && !wasOpen) {
      confirmed = false
      initialSnapshot.value = ui.snapshotLayout()
      selectedChoice.value = ui.layoutPreset
    }
  },
  { immediate: true }
)

function selectPreset(preset: LayoutPreset): void {
  if (preset === 'custom' && !license.status.isPro) {
    upgradeDialog.open('custom_layout')
    return
  }
  selectedChoice.value = preset
  if (preset === 'workbench' || preset === 'classic') {
    ui.applyLayoutPreset(preset)
  } else {
    ui.setShowActivityRail(ui.showActivityRail, true)
  }
}

function onCancel(): void {
  if (initialSnapshot.value) {
    ui.restoreLayoutSnapshot(initialSnapshot.value)
  }
  ui.setLayoutPickerSeen(true)
  emit('update:open', false)
}

function onConfirm(): void {
  confirmed = true
  ui.setLayoutPickerSeen(true)
  emit('update:open', false)
}

function onModalOpenChange(nextOpen: boolean): void {
  if (!nextOpen && !confirmed) {
    onCancel()
    return
  }
  emit('update:open', nextOpen)
}

const presets: { id: LayoutPreset; title: string; badge?: string; summary: string }[] = [
  {
    id: 'workbench',
    title: 'Modern Workbench',
    badge: 'Default',
    summary: 'Left rail for Terminal, Log Tail, and Monitor. Sites sidebar collapses while connected; transfers stay in the status bar.'
  },
  {
    id: 'classic',
    title: 'Classic',
    summary: 'Top tab bar, full-page Sites picker, and the 7-tab bottom dock for every tool.'
  },
  {
    id: 'custom',
    title: 'Custom',
    summary: 'Configure the rail, Sites sidebar, local pane, and tool split individually.'
  }
]

function onRadioKeydown(event: KeyboardEvent, currentIdx: number): void {
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowDown' && event.key !== 'ArrowLeft' && event.key !== 'ArrowUp') {
    return
  }
  event.preventDefault()
  const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1
  const nextIdx = (currentIdx + delta + presets.length) % presets.length
  selectPreset(presets[nextIdx].id)
  const group = (event.currentTarget as HTMLElement | null)?.closest('[role="radiogroup"]')
  const radios = group?.querySelectorAll<HTMLElement>('[role="radio"]')
  radios?.[nextIdx]?.focus()
}

const ctaLabel = computed(() => {
  if (selectedChoice.value === 'workbench') return 'Use Modern Workbench'
  if (selectedChoice.value === 'classic') return 'Use Classic'
  return 'Apply custom layout'
})

const sitesModes: { label: string; value: SitesSidebarMode }[] = [
  { label: 'Off (Page)', value: 'page' },
  { label: 'Auto-collapse', value: 'auto' },
  { label: 'Pinned', value: 'pinned' }
]

const toolPlacements: { label: string; value: ToolPlacement }[] = [
  { label: 'Bottom Split', value: 'bottom' },
  { label: 'Right Split', value: 'right' },
  { label: 'Full View', value: 'full' }
]

const modalContentClass = 'max-w-2xl'
const modalOverlayClass = computed(() =>
  ui.glassUiEnabled ? 'bg-black/25 dark:bg-black/45' : 'bg-black/45 dark:bg-black/60'
)
</script>

<template>
  <UModal
    :open="open"
    title="Choose layout"
    description="Pick how Ferry arranges sites, file panes, and tools. Switch anytime from Settings or the status bar."
    :content="{ onKeydown: (e: KeyboardEvent) => { if (e.key === 'Tab') onDialogTabKeydown(e) } }"
    :ui="{ content: modalContentClass, overlay: modalOverlayClass }"
    @update:open="onModalOpenChange"
  >
    <template #body>
      <div class="flex flex-col gap-4">
        <div role="radiogroup" aria-label="Workspace layout presets" class="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <button
            v-for="(preset, idx) in presets"
            :key="preset.id"
            type="button"
            role="radio"
            :data-preset="preset.id"
            :aria-checked="selectedChoice === preset.id"
            :tabindex="selectedChoice === preset.id ? 0 : -1"
            v-bind="spotlight.handlers"
            class="ferry-spotlight ferry-pressable flex cursor-pointer flex-col gap-2.5 rounded-lg border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary"
            :class="
              selectedChoice === preset.id
                ? 'border-primary bg-primary/8 ring-1 ring-primary/40'
                : 'border-default/70 bg-default/80 hover:border-default hover:bg-muted/70'
            "
            @click="selectPreset(preset.id)"
            @keydown="onRadioKeydown($event, idx)"
          >
            <svg viewBox="0 0 120 76" class="h-18 w-full rounded border border-default bg-default" aria-hidden="true">
              <rect x="0" y="0" width="120" height="10" fill="var(--ui-bg-muted)" />
              <rect x="4" y="3" width="22" height="4" rx="1" fill="var(--ui-primary)" opacity="0.9" />
              <rect x="29" y="3" width="18" height="4" rx="1" fill="var(--ui-border-accented)" />

              <template v-if="preset.id === 'workbench'">
                <rect x="0" y="10" width="10" height="58" fill="var(--ui-bg-muted)" />
                <rect x="2" y="14" width="6" height="4" rx="1" fill="var(--ui-primary)" />
                <rect x="2" y="21" width="6" height="4" rx="1" fill="var(--ui-border-accented)" />
                <rect x="2" y="28" width="6" height="4" rx="1" fill="var(--ui-border-accented)" />
                <rect x="11" y="11" width="24" height="56" fill="var(--ui-bg-muted)" opacity="0.7" />
                <rect x="14" y="15" width="18" height="3" rx="1" fill="var(--ui-border-accented)" />
                <rect x="14" y="21" width="15" height="3" rx="1" fill="var(--ui-border-accented)" />
                <rect x="37" y="12" width="39" height="54" rx="1" fill="none" stroke="var(--ui-border-accented)" stroke-width="1" />
                <rect x="78" y="12" width="40" height="54" rx="1" fill="none" stroke="var(--ui-border-accented)" stroke-width="1" />
                <rect x="0" y="68" width="120" height="8" fill="var(--ui-bg-muted)" />
              </template>

              <template v-else-if="preset.id === 'classic'">
                <rect x="3" y="12" width="56" height="38" rx="1" fill="none" stroke="var(--ui-border-accented)" stroke-width="1" />
                <rect x="61" y="12" width="56" height="38" rx="1" fill="none" stroke="var(--ui-border-accented)" stroke-width="1" />
                <rect x="0" y="53" width="120" height="23" fill="var(--ui-bg-muted)" />
                <rect x="4" y="56" width="14" height="3" rx="1" fill="var(--ui-primary)" />
                <rect x="21" y="56" width="14" height="3" rx="1" fill="var(--ui-border-accented)" />
                <rect x="38" y="56" width="14" height="3" rx="1" fill="var(--ui-border-accented)" />
                <rect x="55" y="56" width="14" height="3" rx="1" fill="var(--ui-border-accented)" />
              </template>

              <template v-else>
                <rect x="0" y="10" width="10" height="66" fill="var(--ui-bg-muted)" />
                <rect x="12" y="12" width="66" height="62" rx="1" fill="none" stroke="var(--ui-border-accented)" stroke-width="1" />
                <rect x="80" y="12" width="38" height="62" rx="1" fill="var(--ui-bg-muted)" opacity="0.75" />
                <rect x="84" y="16" width="18" height="3" rx="1" fill="var(--ui-primary)" />
              </template>
            </svg>

            <div class="flex flex-col gap-1">
              <div class="flex items-center justify-between gap-1.5">
                <span class="text-sm font-semibold text-highlighted">{{ preset.title }}</span>
                <ProBadge v-if="preset.id === 'custom'" />
                <span
                  v-if="preset.badge"
                  class="rounded bg-primary/15 px-1.5 py-0.5 text-3xs font-medium text-primary"
                >
                  {{ preset.badge }}
                </span>
              </div>
              <p class="text-xs leading-snug text-muted">{{ preset.summary }}</p>
            </div>
          </button>
        </div>

        <Transition name="slide-down">
        <div
          v-if="selectedChoice === 'custom'"
          data-custom-toggles
          class="flex flex-col gap-3 rounded-lg border border-default/60 bg-muted/55 p-3.5 text-xs"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="font-medium text-highlighted">Activity rail</span>
            <div class="flex items-center gap-1 rounded-md bg-muted p-0.5">
              <button
                type="button"
                :aria-pressed="ui.showActivityRail"
                class="min-h-11 cursor-pointer rounded px-2.5 py-1 font-medium transition-colors active:opacity-80 focus-visible:outline-2 focus-visible:outline-primary sm:min-h-0"
                :class="ui.showActivityRail ? 'bg-default text-highlighted shadow-xs' : 'text-muted'"
                @click="ui.setShowActivityRail(true, true)"
              >
                On
              </button>
              <button
                type="button"
                :aria-pressed="!ui.showActivityRail"
                class="min-h-11 cursor-pointer rounded px-2.5 py-1 font-medium transition-colors active:opacity-80 focus-visible:outline-2 focus-visible:outline-primary sm:min-h-0"
                :class="!ui.showActivityRail ? 'bg-default text-highlighted shadow-xs' : 'text-muted'"
                @click="ui.setShowActivityRail(false, true)"
              >
                Off
              </button>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="font-medium text-highlighted">Sites sidebar</span>
            <div class="flex items-center gap-1 rounded-md bg-muted p-0.5">
              <button
                v-for="m in sitesModes"
                :key="m.value"
                type="button"
                :aria-pressed="ui.sitesSidebarMode === m.value"
                class="min-h-11 cursor-pointer rounded px-2.5 py-1 font-medium transition-colors active:opacity-80 focus-visible:outline-2 focus-visible:outline-primary sm:min-h-0"
                :class="ui.sitesSidebarMode === m.value ? 'bg-default text-highlighted shadow-xs' : 'text-muted'"
                @click="ui.setSitesSidebarMode(m.value, true)"
              >
                {{ m.label }}
              </button>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="font-medium text-highlighted">File panes</span>
            <div class="flex items-center gap-1 rounded-md bg-muted p-0.5">
              <button
                type="button"
                data-custom-file-panes="dual"
                :aria-pressed="ui.showLocalPane"
                class="min-h-11 cursor-pointer rounded px-2.5 py-1 font-medium transition-colors active:opacity-80 focus-visible:outline-2 focus-visible:outline-primary sm:min-h-0"
                :class="ui.showLocalPane ? 'bg-default text-highlighted shadow-xs' : 'text-muted'"
                @click="ui.setShowLocalPane(true, true)"
              >
                Dual-pane
              </button>
              <button
                type="button"
                data-custom-file-panes="remote"
                :aria-pressed="!ui.showLocalPane"
                class="min-h-11 cursor-pointer rounded px-2.5 py-1 font-medium transition-colors active:opacity-80 focus-visible:outline-2 focus-visible:outline-primary sm:min-h-0"
                :class="!ui.showLocalPane ? 'bg-default text-highlighted shadow-xs' : 'text-muted'"
                @click="ui.setShowLocalPane(false, true)"
              >
                Remote-only
              </button>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="font-medium text-highlighted">Tool placement</span>
            <div class="flex items-center gap-1 rounded-md bg-muted p-0.5">
              <button
                v-for="p in toolPlacements"
                :key="p.value"
                type="button"
                :data-custom-tool-placement="p.value"
                :aria-pressed="ui.toolPlacement === p.value"
                class="min-h-11 cursor-pointer rounded px-2.5 py-1 font-medium transition-colors active:opacity-80 focus-visible:outline-2 focus-visible:outline-primary sm:min-h-0"
                :class="ui.toolPlacement === p.value ? 'bg-default text-highlighted shadow-xs' : 'text-muted'"
                @click="ui.setToolPlacement(p.value, true)"
              >
                {{ p.label }}
              </button>
            </div>
          </div>
        </div>
        </Transition>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <UButton
          data-cancel-layout
          color="neutral"
          variant="ghost"
          class="ferry-pressable"
          @click="onCancel"
        >
          Cancel
        </UButton>
        <UButton
          data-apply-layout
          color="primary"
          variant="solid"
          class="ferry-pressable ferry-magnetic"
          v-bind="applyMagnetic.handlers"
          @click="onConfirm"
        >
          {{ ctaLabel }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>
