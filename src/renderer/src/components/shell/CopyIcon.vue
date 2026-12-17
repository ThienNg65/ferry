<script setup lang="ts">
import { computed } from 'vue'
import { copiedKey } from '../../composables/useCopyConfirmation'

const props = withDefaults(defineProps<{ copyKey: string; iconClass?: string; icon?: string }>(), {
  iconClass: 'size-3.5',
  icon: 'i-lucide-copy'
})

const isCopied = computed(() => copiedKey.value === props.copyKey)
</script>

<template>
  <span class="relative inline-flex shrink-0" :class="iconClass" :data-copied="isCopied ? '' : undefined" data-copy-icon>
    <UIcon
      :name="icon"
      class="absolute inset-0 size-full transition-[opacity,transform] duration-150 motion-reduce:transition-opacity"
      :class="isCopied ? 'scale-50 opacity-0' : 'scale-100 opacity-100'"
      aria-hidden="true"
    />
    <UIcon
      name="i-lucide-check"
      class="absolute inset-0 size-full text-success transition-[opacity,transform] duration-150 motion-reduce:transition-opacity"
      :class="isCopied ? 'scale-100 opacity-100' : 'scale-50 opacity-0'"
      aria-hidden="true"
    />
  </span>
</template>
