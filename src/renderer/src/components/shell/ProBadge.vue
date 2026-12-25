<script setup lang="ts">
import { useLicenseStore } from '../../stores/license.store'

const license = useLicenseStore()
</script>

<template>
  <UIcon
    v-if="license.loaded && !license.isPro && !license.storeBuild"
    name="i-lucide-crown"
    class="size-3 shrink-0 text-warning"
    role="img"
    aria-label="Ferry Pro feature"
    title="Ferry Pro feature"
  />
</template>
