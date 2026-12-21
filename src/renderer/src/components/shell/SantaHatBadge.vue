<script setup lang="ts">
withDefaults(
  defineProps<{
    size?: number
  }>(),
  {
    size: 14
  }
)
</script>

<template>
  <svg
    data-santa-hat
    aria-hidden="true"
    :width="size"
    :height="Math.round((size * 20) / 24)"
    viewBox="0 0 24 20"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    class="pointer-events-none select-none"
  >
    <path
      d="M4.5 13.5C5.2 7.2 9.4 3.4 14.8 3.6C17.8 3.7 20 5.4 20.8 7.8C18.5 7.2 16.5 8 15.6 9.8C16.2 11.1 16.5 12.3 16.6 13.5H4.5Z"
      fill="#dc2626"
      stroke="#991b1b"
      stroke-width="0.9"
      stroke-linejoin="round"
    />
    <path
      d="M7.5 10.8C8.3 7.5 10.8 5.4 14.1 5.2"
      stroke="#f87171"
      stroke-width="1.2"
      stroke-linecap="round"
      opacity="0.7"
    />
    <rect
      x="2.8"
      y="12.6"
      width="15.2"
      height="4.2"
      rx="2.1"
      fill="#f8fafc"
      stroke="#cbd5e1"
      stroke-width="0.9"
    />
    <circle
      cx="20.6"
      cy="9.2"
      r="2.4"
      fill="#f8fafc"
      stroke="#cbd5e1"
      stroke-width="0.9"
    />
  </svg>
</template>
