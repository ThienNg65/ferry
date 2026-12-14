<script setup lang="ts">
import type { Site } from '@shared/contract'
import UCheckbox from '@nuxt/ui/components/Checkbox.vue'
import type { ContextMenuItem } from '@nuxt/ui/components/ContextMenu.vue'
import { ENVIRONMENT_DOT, ENVIRONMENT_LABEL } from '../../utils/environment'

const props = defineProps<{
  site: Site
  icon?: string
  selected: boolean
  selectMode: boolean
  checked: boolean
  connected: boolean
  connecting: boolean
  /** The active picker tab belongs to this site — keeps the existing subtle highlight. */
  active: boolean
  /** Duplicate in progress — spinner on the actions button. */
  busy: boolean
  menuItems: ContextMenuItem[]
  /** When true (connected sidebar), single-click connects/switches immediately. */
  singleClickConnect?: boolean
}>()

const emit = defineEmits<{
  select: []
  connect: []
  connectNewTab: []
  toggle: [checked: boolean]
  delete: []
}>()

function onRowClick(): void {
  if (props.selectMode) {
    emit('toggle', !props.checked)
    return
  }
  if (props.singleClickConnect) {
    emit('connect')
    return
  }
  emit('select')
}
</script>

<template>
  <li
    class="ferry-site-row group flex items-center gap-2 rounded-[var(--ferry-radius-control)] px-1.5 py-1.5 transition-colors"
    :class="selected ? 'bg-primary/10 hover:bg-primary/15' : active ? 'bg-muted/50 hover:bg-muted' : 'hover:bg-muted'"
    :data-selected="selected ? 'true' : undefined"
    :data-active="active ? 'true' : undefined"
  >
    <UCheckbox
      v-if="selectMode"
      :model-value="checked"
      tabindex="-1"
      aria-hidden="true"
      @update:model-value="(v: boolean | 'indeterminate') => emit('toggle', v === true)"
    />
    <button
      type="button"
      data-site-row
      :data-site-id="site.id"
      class="min-w-0 flex-1 rounded-xs text-left max-md:min-h-11 focus-visible:outline-2 focus-visible:outline-primary"
      :role="selectMode ? 'checkbox' : undefined"
      :aria-checked="selectMode ? checked : undefined"
      :title="selectMode ? undefined : singleClickConnect ? 'Click or press Enter to connect' : 'Double-click or press Enter to connect'"
      :aria-current="!selectMode && selected ? 'true' : undefined"
      :aria-describedby="selectMode ? undefined : `site-hint-${site.id}`"
      @click="onRowClick"
      @dblclick="!selectMode && !singleClickConnect && emit('connect')"
      @mousedown.middle.prevent
      @auxclick.middle.prevent="!selectMode && emit('connectNewTab')"
      @keydown.enter.prevent="!selectMode && emit('connect')"
      @keydown.delete.prevent="!selectMode && emit('delete')"
    >
      <div class="flex min-w-0 items-center gap-1.5">
        <span
          v-if="site.environment"
          class="size-2 shrink-0 rounded-full"
          :class="ENVIRONMENT_DOT[site.environment]"
          :title="ENVIRONMENT_LABEL[site.environment]"
        />
        <span v-if="site.environment" class="sr-only">({{ ENVIRONMENT_LABEL[site.environment] }})</span>
        <span class="truncate text-row font-medium text-highlighted">{{ site.name }}</span>
        <span v-if="site.jumpHosts?.length" class="shrink-0 rounded-full bg-muted px-1.5 py-0.5 font-mono text-3xs text-muted">
          Jump ×{{ site.jumpHosts.length }}
        </span>
        <span
          v-if="connecting"
          class="inline-flex shrink-0 items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-3xs font-medium text-default"
        >
          <UIcon name="i-lucide-loader-circle" class="size-3 animate-spin" />
          Connecting…
        </span>
        <span
          v-else-if="connected"
          class="inline-flex shrink-0 items-center gap-1 rounded-full bg-success/15 px-1.5 py-0.5 text-3xs font-medium text-success"
        >
          <span class="size-1.5 rounded-full bg-success" />
          Connected
        </span>
      </div>
      <div class="truncate font-mono text-2xs tabular-nums text-toned">{{ site.username }}@{{ site.host }}:{{ site.port }}</div>
      <span :id="`site-hint-${site.id}`" class="sr-only">
        {{ singleClickConnect ? 'Click or press Enter to connect, Delete to remove' : 'Press Enter or double-click to connect, Delete to remove' }}
      </span>
    </button>
    <UDropdownMenu v-if="!selectMode" :items="menuItems">
      <UTooltip :text="`Actions for ${site.name}`">
        <UButton
          icon="i-lucide-ellipsis"
          color="neutral"
          variant="ghost"
          size="sm"
          class="ferry-row-actions max-md:min-h-11 max-md:min-w-11 max-md:justify-center"
          :class="busy ? '!opacity-100' : ''"
          :aria-label="`Actions for ${site.name}`"
          :loading="busy"
        />
      </UTooltip>
    </UDropdownMenu>
  </li>
</template>
