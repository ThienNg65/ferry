<script setup lang="ts">
import { copyConfirmation } from '../../composables/useCopyConfirmation'
</script>

<template>
  <div class="pointer-events-none fixed inset-x-0 bottom-12 z-50 flex justify-center" data-copy-confirmation>
    <div
      class="flex items-center gap-1.5 rounded-md border border-muted bg-elevated px-3 py-1.5 text-xs font-medium text-highlighted shadow-lg transition-opacity duration-150 motion-reduce:transition-none"
      :class="copyConfirmation.visible ? 'opacity-100' : 'opacity-0'"
    >
      <UIcon name="i-lucide-check" class="size-3.5 shrink-0 text-success" aria-hidden="true" />
      <span role="status">{{ copyConfirmation.message }}</span>
    </div>
  </div>
</template>
