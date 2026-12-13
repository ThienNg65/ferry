<script setup lang="ts">
import { computed } from 'vue'
import { copiedKey } from '../../composables/useCopyConfirmation'
import MorphIcon from './MorphIcon.vue'

const props = withDefaults(defineProps<{ copyKey: string; iconClass?: string; icon?: string }>(), {
  iconClass: 'size-3.5',
  icon: 'i-lucide-copy'
})

const isCopied = computed(() => copiedKey.value === props.copyKey)
</script>

<template>
  <span class="relative inline-flex shrink-0" :class="iconClass" :data-copied="isCopied ? '' : undefined" data-copy-icon>
    <MorphIcon
      :active="isCopied"
      mode="swap"
      :from-icon="icon"
      to-icon="i-lucide-check"
      :icon-class="iconClass"
      to-icon-class="text-success"
    />
  </span>
</template>
