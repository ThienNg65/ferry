<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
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
  ariaLabel?: string
}>()

const open = ref(false)
let hoverOpenTimer: ReturnType<typeof setTimeout> | null = null
let hoverCloseTimer: ReturnType<typeof setTimeout> | null = null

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

const buttonAriaLabel = computed(() => {
  if (props.ariaLabel) return props.ariaLabel
  if (resolved.value?.title) return `About ${resolved.value.title}`
  return 'More information'
})

function clearTimers(): void {
  if (hoverOpenTimer !== null) {
    clearTimeout(hoverOpenTimer)
    hoverOpenTimer = null
  }
  if (hoverCloseTimer !== null) {
    clearTimeout(hoverCloseTimer)
    hoverCloseTimer = null
  }
}

function onPointerEnter(e: PointerEvent): void {
  if (e.pointerType === 'touch') return
  if (hoverCloseTimer !== null) {
    clearTimeout(hoverCloseTimer)
    hoverCloseTimer = null
  }
  if (open.value) return
  hoverOpenTimer = setTimeout(() => {
    hoverOpenTimer = null
    open.value = true
  }, 150)
}

function onPointerLeave(e: PointerEvent): void {
  if (e.pointerType === 'touch') return
  if (hoverOpenTimer !== null) {
    clearTimeout(hoverOpenTimer)
    hoverOpenTimer = null
  }
  hoverCloseTimer = setTimeout(() => {
    hoverCloseTimer = null
    open.value = false
  }, 120)
}

function onContentPointerEnter(e: PointerEvent): void {
  if (e.pointerType === 'touch') return
  if (hoverCloseTimer !== null) {
    clearTimeout(hoverCloseTimer)
    hoverCloseTimer = null
  }
}

function onToggle(): void {
  clearTimers()
  open.value = !open.value
}

onBeforeUnmount(clearTimers)
</script>

<template>
  <UPopover
    v-if="resolved"
    v-model:open="open"
    :content="{ side: side ?? 'top', sideOffset: 6, collisionPadding: 8 }"
  >
    <button
      type="button"
      :aria-label="buttonAriaLabel"
      :aria-expanded="open"
      class="ferry-toggletip-trigger relative inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted transition-colors hover:text-highlighted focus-visible:text-primary focus-visible:outline-2 focus-visible:outline-primary max-md:min-h-11 max-md:min-w-11 max-md:-my-3.5 max-md:-mx-2"
      @click.stop.prevent="onToggle"
      @pointerenter="onPointerEnter"
      @pointerleave="onPointerLeave"
    >
      <UIcon name="i-lucide-help-circle" class="size-3.5" aria-hidden="true" />
    </button>

    <template #content>
      <div
        role="tooltip"
        class="flex max-w-[min(280px,calc(100vw-2rem))] flex-col gap-1 px-2.5 py-2 text-left leading-relaxed"
        @pointerenter="onContentPointerEnter"
        @pointerleave="onPointerLeave"
      >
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
  </UPopover>
</template>
