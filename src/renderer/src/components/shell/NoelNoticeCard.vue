<script setup lang="ts">
import { onMounted } from 'vue'
import { useUiStore } from '../../stores/ui.store'
import { announce } from '../../composables/useNotify'
import { useViewportBreakpoint } from '../../composables/useViewportBreakpoint'
import { openExternal } from '../../bridge/neutralinoApi'
import { HOLIDAY_DISCOUNT } from '../../utils/season'

const ui = useUiStore()
const { isCompact } = useViewportBreakpoint()

onMounted(() => {
  announce(
    `Christmas is almost here. Ferry Lifetime is ${HOLIDAY_DISCOUNT.percent}% off until January 2. Actions available`
  )
})

function dismiss(): void {
  ui.dismissNoelNotice()
}

function viewOffer(): void {
  void openExternal(HOLIDAY_DISCOUNT.pricingUrl)
  ui.dismissNoelNotice()
}

function turnOffTheme(): void {
  ui.setNoelThemeEnabled(false)
  ui.dismissNoelNotice()
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.stopPropagation()
    dismiss()
  }
}
</script>

<template>
  <div
    role="region"
    aria-label="Holiday notice"
    class="pointer-events-none fixed z-40"
    :class="isCompact ? 'inset-x-3 bottom-16 flex justify-center' : 'bottom-10 right-3'"
  >
    <Transition name="ferry-noel-notice" appear>
      <div
        tabindex="-1"
        class="ferry-overlay pointer-events-auto w-full max-w-[360px] p-3 text-default outline-none"
        @keydown="onKeydown"
      >
        <div class="flex items-start gap-2">
          <UIcon name="i-lucide-gift" class="mt-0.5 size-4 shrink-0 text-primary" />
          <div class="min-w-0 flex-1">
            <div class="flex items-start justify-between gap-2">
              <h3 class="text-sm font-semibold leading-snug text-highlighted">Christmas is almost here</h3>
              <UButton
                icon="i-lucide-x"
                color="neutral"
                variant="ghost"
                size="xs"
                class="ferry-pressable -mr-1 -mt-1 shrink-0"
                aria-label="Dismiss holiday notice"
                @click="dismiss"
              />
            </div>
            <p class="mt-1 text-xs leading-relaxed text-toned">
              Get Ferry Lifetime for {{ HOLIDAY_DISCOUNT.lifetimePrice }} (was {{ HOLIDAY_DISCOUNT.lifetimeOriginalPrice }}).
              {{ HOLIDAY_DISCOUNT.percent }}% off until {{ HOLIDAY_DISCOUNT.endsLabel }}, with local pricing at checkout.
            </p>
            <div class="mt-3 flex flex-wrap items-center gap-2">
              <UButton color="primary" variant="solid" size="xs" class="ferry-pressable" @click="viewOffer">
                View {{ HOLIDAY_DISCOUNT.percent }}% off
              </UButton>
              <UButton
                v-if="ui.noelThemeActive"
                color="neutral"
                variant="ghost"
                size="xs"
                class="text-muted"
                @click="turnOffTheme"
              >
                Turn off theme
              </UButton>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.ferry-noel-notice-enter-active {
  transition:
    opacity var(--ferry-motion-standard) var(--ferry-motion-ease-emphasized),
    transform var(--ferry-motion-standard) var(--ferry-motion-ease-emphasized);
}

.ferry-noel-notice-leave-active {
  pointer-events: none;
  transition:
    opacity var(--ferry-motion-exit) var(--ferry-motion-ease-exit),
    transform var(--ferry-motion-exit) var(--ferry-motion-ease-exit);
}

.ferry-noel-notice-enter-from,
.ferry-noel-notice-leave-to {
  opacity: 0;
  transform: translate3d(0, 8px, 0) scale(0.985);
}

@media (prefers-reduced-motion: reduce) {
  .ferry-noel-notice-enter-active,
  .ferry-noel-notice-leave-active {
    transition: opacity var(--ferry-motion-instant) linear;
  }

  .ferry-noel-notice-enter-from,
  .ferry-noel-notice-leave-to {
    transform: none;
  }
}
</style>
