<script setup lang="ts">
import { useId } from 'vue'
import { useNotify } from '../../composables/useNotify'
import CopyIcon from './CopyIcon.vue'

const props = defineProps<{ text: string }>()

const notify = useNotify()
const copyKey = useId()

async function copy(): Promise<void> {
  try {
    await navigator.clipboard.writeText(props.text)
    notify.success('Error copied', undefined, { log: false, copyKey })
  } catch (e) {
    notify.error('Copy failed', e instanceof Error ? e.message : String(e))
  }
}
</script>

<template>
  <div class="flex items-start gap-1 text-meta">
    <p class="max-h-32 min-w-0 flex-1 select-text overflow-auto whitespace-pre-wrap text-error [overflow-wrap:anywhere]">{{ text }}</p>
    <UButton color="neutral" variant="ghost" size="xs" aria-label="Copy error" @click.stop="copy">
      <CopyIcon :copy-key="copyKey" />
    </UButton>
  </div>
</template>
