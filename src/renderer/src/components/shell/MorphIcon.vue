<script setup lang="ts">
withDefaults(
  defineProps<{
    active: boolean
    mode?: 'swap' | 'svg'
    glyph?: 'play-pause' | 'eye' | 'chevron' | 'plus-x'
    fromIcon?: string
    toIcon?: string
    iconClass?: string
    toIconClass?: string
  }>(),
  {
    mode: 'swap',
    glyph: 'play-pause',
    fromIcon: 'i-lucide-copy',
    toIcon: 'i-lucide-check',
    iconClass: 'size-3.5',
    toIconClass: ''
  }
)
</script>

<template>
  <span
    class="relative inline-flex shrink-0 items-center justify-center"
    :class="iconClass"
    :data-morphed="active ? 'true' : 'false'"
    data-morph-icon
    aria-hidden="true"
  >
    <svg
      v-if="mode === 'svg' && glyph === 'play-pause'"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="size-full"
    >
      <polygon
        points="6 4 20 12 6 20 6 4"
        class="origin-center transition-[opacity,scale,rotate] duration-[var(--ferry-motion-standard)] ease-[var(--ferry-motion-ease-emphasized)] motion-reduce:transition-opacity"
        :class="active ? 'scale-100 opacity-100' : 'scale-50 -rotate-12 opacity-0'"
      />
      <g
        class="origin-center transition-[opacity,scale,rotate] duration-[var(--ferry-motion-standard)] ease-[var(--ferry-motion-ease-emphasized)] motion-reduce:transition-opacity"
        :class="active ? 'scale-50 rotate-12 opacity-0' : 'scale-100 opacity-100'"
      >
        <rect x="6" y="4" width="4" height="16" rx="1" />
        <rect x="14" y="4" width="4" height="16" rx="1" />
      </g>
    </svg>
    <svg
      v-else-if="mode === 'svg' && glyph === 'eye'"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="size-full"
    >
      <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
      <circle cx="12" cy="12" r="3" />
      <line
        x1="2"
        y1="2"
        x2="22"
        y2="22"
        class="transition-[stroke-dashoffset,opacity] duration-[var(--ferry-motion-standard)] ease-[var(--ferry-motion-ease-emphasized)] motion-reduce:transition-opacity"
        stroke-dasharray="30"
        :stroke-dashoffset="active ? 0 : 30"
        :opacity="active ? 1 : 0"
      />
    </svg>
    <svg
      v-else-if="mode === 'svg' && glyph === 'chevron'"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="size-full transition-transform duration-[var(--ferry-motion-standard)] ease-[var(--ferry-motion-ease-emphasized)] motion-reduce:transition-none"
      :class="active ? 'rotate-180' : 'rotate-0'"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
    <svg
      v-else-if="mode === 'svg' && glyph === 'plus-x'"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="size-full transition-transform duration-[var(--ferry-motion-standard)] ease-[var(--ferry-motion-ease-emphasized)] motion-reduce:transition-none"
      :class="active ? 'rotate-45' : 'rotate-0'"
    >
      <path d="M5 12h14" />
      <path d="M12 5v14" />
    </svg>
    <template v-else>
      <UIcon
        :name="fromIcon"
        class="absolute inset-0 size-full transition-[opacity,scale,rotate] duration-[var(--ferry-motion-standard)] ease-[var(--ferry-motion-ease-emphasized)] motion-reduce:transition-opacity"
        :class="active ? 'scale-50 -rotate-12 opacity-0' : 'scale-100 rotate-0 opacity-100'"
        aria-hidden="true"
      />
      <UIcon
        :name="toIcon"
        class="absolute inset-0 size-full transition-[opacity,scale,rotate] duration-[var(--ferry-motion-standard)] ease-[var(--ferry-motion-ease-emphasized)] motion-reduce:transition-opacity"
        :class="[toIconClass, active ? 'scale-100 rotate-0 opacity-100' : 'scale-50 rotate-12 opacity-0']"
        aria-hidden="true"
      />
    </template>
  </span>
</template>
