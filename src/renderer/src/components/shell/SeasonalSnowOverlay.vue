<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useUiStore } from '../../stores/ui.store'

interface SnowFlake {
  id: number
  left: string
  size: number
  duration: string
  delay: string
  drift: string
  opacityLight: number
  opacityDark: number
  kind: 'dot' | 'crystal'
}

const FLAKES: readonly SnowFlake[] = [
  { id: 1, left: '4%', size: 2.5, duration: '14s', delay: '-2s', drift: '14px', opacityLight: 0.28, opacityDark: 0.34, kind: 'dot' },
  { id: 2, left: '9%', size: 8, duration: '18s', delay: '-11s', drift: '-18px', opacityLight: 0.32, opacityDark: 0.38, kind: 'crystal' },
  { id: 3, left: '15%', size: 2, duration: '12s', delay: '-5s', drift: '10px', opacityLight: 0.24, opacityDark: 0.28, kind: 'dot' },
  { id: 4, left: '21%', size: 3, duration: '16s', delay: '-9s', drift: '-12px', opacityLight: 0.3, opacityDark: 0.36, kind: 'dot' },
  { id: 5, left: '27%', size: 7, duration: '19s', delay: '-4s', drift: '16px', opacityLight: 0.34, opacityDark: 0.42, kind: 'crystal' },
  { id: 6, left: '33%', size: 2.5, duration: '13s', delay: '-12s', drift: '-10px', opacityLight: 0.25, opacityDark: 0.3, kind: 'dot' },
  { id: 7, left: '39%', size: 2, duration: '15s', delay: '-7s', drift: '12px', opacityLight: 0.22, opacityDark: 0.26, kind: 'dot' },
  { id: 8, left: '45%', size: 9, duration: '20s', delay: '-15s', drift: '-20px', opacityLight: 0.36, opacityDark: 0.44, kind: 'crystal' },
  { id: 9, left: '51%', size: 2.5, duration: '11s', delay: '-3s', drift: '15px', opacityLight: 0.26, opacityDark: 0.32, kind: 'dot' },
  { id: 10, left: '57%', size: 3, duration: '17s', delay: '-10s', drift: '-14px', opacityLight: 0.3, opacityDark: 0.38, kind: 'dot' },
  { id: 11, left: '63%', size: 2, duration: '14s', delay: '-6s', drift: '11px', opacityLight: 0.24, opacityDark: 0.28, kind: 'dot' },
  { id: 12, left: '68%', size: 8, duration: '18s', delay: '-13s', drift: '-16px', opacityLight: 0.33, opacityDark: 0.4, kind: 'crystal' },
  { id: 13, left: '74%', size: 2.5, duration: '12s', delay: '-1s', drift: '13px', opacityLight: 0.27, opacityDark: 0.33, kind: 'dot' },
  { id: 14, left: '79%', size: 3, duration: '16s', delay: '-8s', drift: '-11px', opacityLight: 0.29, opacityDark: 0.35, kind: 'dot' },
  { id: 15, left: '85%', size: 7, duration: '19s', delay: '-14s', drift: '18px', opacityLight: 0.35, opacityDark: 0.42, kind: 'crystal' },
  { id: 16, left: '90%', size: 2, duration: '13s', delay: '-4s', drift: '-9px', opacityLight: 0.23, opacityDark: 0.27, kind: 'dot' },
  { id: 17, left: '94%', size: 2.5, duration: '15s', delay: '-11s', drift: '10px', opacityLight: 0.28, opacityDark: 0.34, kind: 'dot' },
  { id: 18, left: '97%', size: 3, duration: '17s', delay: '-6s', drift: '-15px', opacityLight: 0.31, opacityDark: 0.37, kind: 'dot' }
]

const ui = useUiStore()
const isHidden = ref(typeof document !== 'undefined' ? document.hidden : false)

const isVisible = computed(
  () => ui.glassUiEnabled && ui.activeSeasonId === 'christmas'
)

function handleVisibilityChange(): void {
  isHidden.value = document.hidden
}

onMounted(() => {
  document.addEventListener('visibilitychange', handleVisibilityChange)
})

onUnmounted(() => {
  document.removeEventListener('visibilitychange', handleVisibilityChange)
})
</script>

<template>
  <div
    v-if="isVisible"
    data-seasonal-snow
    aria-hidden="true"
    class="ferry-snow-layer pointer-events-none fixed inset-0 z-0 overflow-hidden"
    :class="{ 'ferry-snow-paused': isHidden }"
  >
    <span
      v-for="flake in FLAKES"
      :key="flake.id"
      data-snow-flake
      class="ferry-snow-flake"
      :class="flake.kind === 'dot' ? 'rounded-full bg-sky-500 dark:bg-white' : 'text-sky-600 dark:text-sky-100'"
      :style="{
        left: flake.left,
        width: `${flake.size}px`,
        height: `${flake.size}px`,
        animationDuration: flake.duration,
        animationDelay: flake.delay,
        '--drift': flake.drift,
        '--flake-opacity-light': String(flake.opacityLight),
        '--flake-opacity-dark': String(flake.opacityDark)
      }"
    >
      <svg
        v-if="flake.kind === 'crystal'"
        :width="flake.size"
        :height="flake.size"
        viewBox="0 0 12 12"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M6 1V11M1.67 3.5L10.33 8.5M10.33 3.5L1.67 8.5"
          stroke="currentColor"
          stroke-width="1.25"
          stroke-linecap="round"
        />
      </svg>
    </span>
  </div>
</template>
