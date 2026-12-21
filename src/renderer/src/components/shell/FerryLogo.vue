<script setup lang="ts">
import { computed } from 'vue'
import { useUiStore } from '../../stores/ui.store'
import SantaHatBadge from './SantaHatBadge.vue'

const props = withDefaults(
  defineProps<{
    size?: number
    variant?: 'auto' | 'glass' | 'classic'
    decorative?: boolean
  }>(),
  {
    size: 24,
    variant: 'auto',
    decorative: false
  }
)

const ui = useUiStore()
const variant = computed(() =>
  props.variant === 'auto' ? (ui.glassUiEnabled ? 'glass' : 'classic') : props.variant
)
const hatSize = computed(() => Math.max(12, Math.round(props.size * 0.58)))
</script>

<template>
  <span class="relative inline-flex shrink-0 items-center justify-center">
    <img
      :src="`./ferry-${variant}.svg`"
      :width="size"
      :height="size"
      :alt="decorative ? '' : 'Ferry'"
      class="shrink-0 select-none"
      :data-ferry-logo="variant"
    />
    <SantaHatBadge
      v-if="ui.activeSeasonId === 'christmas'"
      :size="hatSize"
      class="absolute -top-1.5 -right-1.5 rotate-12"
    />
  </span>
</template>
