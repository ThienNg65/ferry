<script setup lang="ts">
import { computed } from 'vue'
import { FEATURE_TOOLTIPS, type FeatureTooltipEntry, type FeatureTooltipId } from '../../utils/featureTooltips'

type TooltipSide = 'top' | 'right' | 'bottom' | 'left'

const props = defineProps<{
  tooltipId?: FeatureTooltipId
  tooltip?: FeatureTooltipEntry
  title?: string
  description?: string
  shortcut?: string
  note?: string
  side?: TooltipSide
  delayDuration?: number
  disabled?: boolean
}>()

const resolved = computed<FeatureTooltipEntry | null>(() => {
  if (props.tooltip) return props.tooltip
  if (props.tooltipId) return FEATURE_TOOLTIPS[props.tooltipId]
  if (!props.title && !props.description) return null
  return {
    title: props.title ?? '',
    description: props.description ?? '',
    shortcut: props.shortcut,
    note: props.note
  }
})

const hasContent = computed(() =>
  Boolean(!props.disabled && resolved.value && (resolved.value.title || resolved.value.description))
)

const contentConfig = computed(() => ({
  side: props.side ?? 'top',
  sideOffset: 6
}))
</script>

<template>
  <UTooltip
    :text="resolved?.title || resolved?.description"
    :disabled="!hasContent"
    :delay-duration="delayDuration"
    :content="contentConfig"
    :ui="{
      content:
        'h-auto max-w-[min(280px,calc(100vw-2rem))] flex-col items-start gap-1 px-2.5 py-2 whitespace-normal leading-relaxed'
    }"
  >
    <slot />
    <template v-if="resolved" #content>
      <div class="flex max-w-full flex-col gap-1 text-left">
        <div v-if="resolved.title || resolved.shortcut" class="flex items-center justify-between gap-2">
          <span v-if="resolved.title" class="text-xs font-semibold text-highlighted">
            {{ resolved.title }}
          </span>
          <kbd
            v-if="resolved.shortcut"
            class="shrink-0 rounded bg-muted px-1 py-0.5 font-mono text-3xs font-medium text-muted ring-1 ring-default/50"
          >
            {{ resolved.shortcut }}
          </kbd>
        </div>
        <p v-if="resolved.description" class="text-2xs leading-relaxed text-muted">
          {{ resolved.description }}
        </p>
        <p v-if="resolved.note" class="text-2xs leading-relaxed font-medium text-warning">
          {{ resolved.note }}
        </p>
      </div>
    </template>
  </UTooltip>
</template>
