<script setup lang="ts">
withDefaults(
  defineProps<{
    icon: string
    label: string
    expanded?: boolean
    disabled?: boolean
    active?: boolean
    ariaLabel?: string
  }>(),
  {
    expanded: false,
    disabled: false,
    active: false,
    ariaLabel: undefined
  }
)

const emit = defineEmits<{
  click: [event: MouseEvent]
}>()
</script>

<template>
  <button
    type="button"
    :disabled="disabled"
    :aria-label="ariaLabel ?? label"
    :aria-pressed="active ? 'true' : undefined"
    :data-expanded="expanded ? 'true' : 'false'"
    class="ferry-expand-btn ferry-pressable inline-flex h-6 cursor-pointer items-center rounded-md px-2 text-2xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40"
    :class="active ? 'bg-primary/14 text-primary' : 'text-toned hover:bg-elevated hover:text-highlighted'"
    @click="emit('click', $event)"
  >
    <UIcon :name="icon" class="size-3.5 shrink-0" aria-hidden="true" />
    <span class="ferry-expand-btn-label">
      <span class="ps-1.5">{{ label }}</span>
    </span>
  </button>
</template>
