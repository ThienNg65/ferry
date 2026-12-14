<script setup lang="ts">
import { usePointerSpotlight } from '../../composables/usePointerSpotlight'

withDefaults(
  defineProps<{
    open: boolean
    spotlight?: boolean
  }>(),
  {
    spotlight: false
  }
)

const pointerSpotlight = usePointerSpotlight()
</script>

<template>
  <div
    class="rounded-lg border border-[var(--ferry-panel-border)] bg-[var(--ferry-surface-recessed)]"
    :class="spotlight ? 'ferry-spotlight' : ''"
    :data-expanded="open ? 'true' : 'false'"
    v-bind="spotlight ? pointerSpotlight.handlers : {}"
  >
    <slot name="header" />
    <div
      :inert="!open"
      :aria-hidden="!open"
      class="grid transition-[grid-template-rows,opacity] duration-[var(--ferry-motion-standard)] ease-[var(--ferry-motion-ease-emphasized)] motion-reduce:transition-none"
      :class="open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'"
    >
      <div class="overflow-hidden">
        <slot />
      </div>
    </div>
  </div>
</template>
