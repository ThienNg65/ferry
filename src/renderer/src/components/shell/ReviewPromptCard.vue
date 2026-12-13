<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { useReviewPromptStore } from '../../stores/reviewPrompt.store'
import { announce } from '../../composables/useNotify'
import { useViewportBreakpoint } from '../../composables/useViewportBreakpoint'
import { usePointerSpotlight } from '../../composables/usePointerSpotlight'
import { useMagneticHover } from '../../composables/useMagneticHover'

const reviewPrompt = useReviewPromptStore()
const { isCompact } = useViewportBreakpoint()
const spotlight = usePointerSpotlight()
const rateMagnetic = useMagneticHover()
const cardRef = ref<HTMLElement | null>(null)
let priorFocus: HTMLElement | null = null

watch(
  () => reviewPrompt.visible,
  (isVisible) => {
    if (isVisible) {
      priorFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      announce(
        'Finding Ferry useful? A quick rating on the Microsoft Store helps other Windows developers discover Ferry, or let us know if something needs fixing. Actions available'
      )
    }
  },
  { immediate: true }
)

function restoreFocusIfContained(): void {
  const active = document.activeElement
  if (cardRef.value && active instanceof HTMLElement && cardRef.value.contains(active)) {
    if (priorFocus && priorFocus.isConnected) {
      priorFocus.focus()
    }
  }
  priorFocus = null
}

function handleSnooze(): void {
  restoreFocusIfContained()
  reviewPrompt.snooze()
}

function handleOptOut(): void {
  restoreFocusIfContained()
  reviewPrompt.optOut()
}

function handleRate(): void {
  restoreFocusIfContained()
  void reviewPrompt.acceptRate()
}

function handleReport(): void {
  restoreFocusIfContained()
  void reviewPrompt.reportIssue()
}

function onCardFocusIn(event: FocusEvent): void {
  if (
    event.relatedTarget instanceof HTMLElement &&
    cardRef.value &&
    !cardRef.value.contains(event.relatedTarget)
  ) {
    priorFocus = event.relatedTarget
  }
}

function onCardKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.stopPropagation()
    handleSnooze()
  }
}

onBeforeUnmount(() => {
  priorFocus = null
})
</script>

<template>
  <div
    role="region"
    aria-label="Notifications"
    class="pointer-events-none fixed z-40"
    :class="isCompact ? 'inset-x-3 bottom-16 flex justify-center' : 'bottom-10 right-3'"
  >
    <Transition name="ferry-review-prompt" appear>
      <div
        v-if="reviewPrompt.visible"
        ref="cardRef"
        tabindex="-1"
        v-bind="spotlight.handlers"
        class="ferry-overlay ferry-spotlight pointer-events-auto w-full max-w-[360px] p-3 text-default outline-none focus-visible:outline-2 focus-visible:outline-primary"
        @focusin="onCardFocusIn"
        @keydown="onCardKeydown"
      >
        <div class="flex items-start gap-2">
          <UIcon name="i-lucide-star" class="mt-0.5 size-4 shrink-0 text-primary" />
          <div class="min-w-0 flex-1">
            <div class="flex items-start justify-between gap-2">
              <h3 class="text-sm font-semibold leading-snug text-highlighted">
                Finding Ferry useful?
              </h3>
              <UButton
                icon="i-lucide-x"
                color="neutral"
                variant="ghost"
                size="xs"
                class="ferry-pressable -mr-1 -mt-1 shrink-0"
                aria-label="Dismiss rating prompt"
                @click="handleSnooze"
              />
            </div>
            <p class="mt-1 text-xs leading-relaxed text-toned">
              A quick rating on the Microsoft Store helps other Windows developers discover Ferry, or let us know if something needs fixing.
            </p>
            <div class="mt-3 flex flex-wrap items-center gap-2">
              <UButton
                color="primary"
                variant="solid"
                size="xs"
                class="ferry-pressable ferry-magnetic"
                v-bind="rateMagnetic.handlers"
                @click="handleRate"
              >
                Rate on Microsoft Store
              </UButton>
              <UButton
                color="neutral"
                variant="outline"
                size="xs"
                class="ferry-pressable"
                @click="handleReport"
              >
                Report an issue
              </UButton>
            </div>
            <div class="mt-2 flex flex-wrap items-center gap-2 border-t border-muted/50 pt-2">
              <UButton
                color="neutral"
                variant="ghost"
                size="xs"
                class="ferry-pressable -ml-2 text-muted"
                @click="handleSnooze"
              >
                Later
              </UButton>
              <UButton
                color="neutral"
                variant="ghost"
                size="xs"
                class="ferry-pressable text-muted"
                @click="handleOptOut"
              >
                Don't ask again
              </UButton>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.ferry-review-prompt-enter-active {
  transition:
    opacity var(--ferry-motion-standard) var(--ferry-motion-ease-emphasized),
    transform var(--ferry-motion-standard) var(--ferry-motion-ease-emphasized);
}

.ferry-review-prompt-leave-active {
  pointer-events: none;
  transition:
    opacity var(--ferry-motion-exit) var(--ferry-motion-ease-exit),
    transform var(--ferry-motion-exit) var(--ferry-motion-ease-exit);
}

.ferry-review-prompt-enter-from,
.ferry-review-prompt-leave-to {
  opacity: 0;
  transform: translate3d(0, 8px, 0) scale(0.985);
}

@media (prefers-reduced-motion: reduce) {
  .ferry-review-prompt-enter-active,
  .ferry-review-prompt-leave-active {
    transition: opacity var(--ferry-motion-instant) linear;
  }

  .ferry-review-prompt-enter-from,
  .ferry-review-prompt-leave-to {
    transform: none;
  }
}
</style>
