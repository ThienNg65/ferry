<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import type { FileEntry, RecursiveChmodScope } from '@shared/contract'
import { formatMode, parseMode, parseOctalInput, toTechnical } from '../../utils/permissions'
// Neither has been used elsewhere in the app yet, so neither is in the
// auto-generated global components.d.ts — deep-import instead of relying on
// <UCheckbox>/<USwitch> (see FileRow.vue's ContextMenu for the same pattern).
import UCheckbox from '@nuxt/ui/components/Checkbox.vue'
import HelpTooltip from '../shell/HelpTooltip.vue'

const SCOPE_OPTIONS: Array<{ label: string; value: RecursiveChmodScope }> = [
  { label: 'All items', value: 'all' },
  { label: 'Files only', value: 'filesOnly' },
  { label: 'Directories only', value: 'dirsOnly' }
]

const props = defineProps<{
  open: boolean
  entry: FileEntry | null
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  submit: [
    entry: FileEntry,
    mode: string,
    extras: { recursive: boolean; recursiveScope: RecursiveChmodScope; owner: string; group: string }
  ]
}>()

const owner = reactive({ read: false, write: false, execute: false })
const group = reactive({ read: false, write: false, execute: false })
const other = reactive({ read: false, write: false, execute: false })
const recursive = ref(false)
const recursiveScope = ref<RecursiveChmodScope>('all')
const ownerName = ref('')
const groupName = ref('')
const octalInput = ref('000')
const octalError = ref('')
let syncingFromOctal = false

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) {
      return
    }
    recursive.value = false
    recursiveScope.value = 'all'
    ownerName.value = ''
    groupName.value = ''
    octalError.value = ''
    if (!props.entry?.permissions) {
      octalInput.value = formatMode({ owner, group, other })
      return
    }
    const parsed = parseMode(props.entry.permissions)
    Object.assign(owner, parsed.owner)
    Object.assign(group, parsed.group)
    Object.assign(other, parsed.other)
    octalInput.value = formatMode({ owner, group, other })
  },
  { immediate: true }
)

const mode = computed(() => formatMode({ owner, group, other }))
const technical = computed(() => toTechnical(mode.value))

watch(mode, (nextMode) => {
  if (syncingFromOctal) {
    return
  }
  octalInput.value = nextMode
  octalError.value = ''
})

function onOctalInput(value: string): void {
  octalInput.value = value
  const parsed = parseOctalInput(value)
  if (!parsed) {
    octalError.value = 'Enter 3 or 4 octal digits (0-7)'
    return
  }
  octalError.value = ''
  syncingFromOctal = true
  try {
    Object.assign(owner, parsed.triplets.owner)
    Object.assign(group, parsed.triplets.group)
    Object.assign(other, parsed.triplets.other)
  } finally {
    syncingFromOctal = false
  }
}

function onOctalBlur(): void {
  if (!octalError.value) {
    octalInput.value = mode.value
  }
}

function submit(): void {
  if (octalError.value) {
    return
  }
  if (props.entry) {
    emit('submit', props.entry, mode.value, {
      recursive: recursive.value,
      recursiveScope: recursiveScope.value,
      owner: ownerName.value.trim(),
      group: groupName.value.trim()
    })
  }
  emit('update:open', false)
}
</script>

<template>
  <UModal
    :open="open"
    title="Permissions"
    :ui="{ footer: 'justify-end' }"
    @update:open="emit('update:open', $event)"
  >
    <template #body>
      <div class="flex flex-col gap-4">
        <div class="flex items-center justify-between gap-2">
          <p class="truncate text-sm text-default">{{ entry?.name }}</p>
          <HelpTooltip tooltip-id="chmodMatrix" />
        </div>
        <table class="w-full text-sm">
          <thead>
            <tr class="text-xs text-muted">
              <th class="text-left font-normal"></th>
              <th class="font-normal">Read</th>
              <th class="font-normal">Write</th>
              <th class="font-normal">Execute</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td class="py-1 text-xs text-muted">Owner</td>
              <td class="text-center"><UCheckbox v-model="owner.read" aria-label="Owner read" /></td>
              <td class="text-center"><UCheckbox v-model="owner.write" aria-label="Owner write" /></td>
              <td class="text-center"><UCheckbox v-model="owner.execute" aria-label="Owner execute" /></td>
            </tr>
            <tr>
              <td class="py-1 text-xs text-muted">Group</td>
              <td class="text-center"><UCheckbox v-model="group.read" aria-label="Group read" /></td>
              <td class="text-center"><UCheckbox v-model="group.write" aria-label="Group write" /></td>
              <td class="text-center"><UCheckbox v-model="group.execute" aria-label="Group execute" /></td>
            </tr>
            <tr>
              <td class="py-1 text-xs text-muted">Other</td>
              <td class="text-center"><UCheckbox v-model="other.read" aria-label="Other read" /></td>
              <td class="text-center"><UCheckbox v-model="other.write" aria-label="Other write" /></td>
              <td class="text-center"><UCheckbox v-model="other.execute" aria-label="Other execute" /></td>
            </tr>
          </tbody>
        </table>
        <div class="flex items-start justify-between gap-3 rounded-md bg-muted px-3 py-2">
          <span class="pt-1.5 font-mono text-xs text-muted">{{ technical }}</span>
          <UFormField :error="octalError || undefined" class="w-28" :ui="{ error: 'text-[11px] leading-tight' }">
            <UInput
              :model-value="octalInput"
              aria-label="Octal mode"
              placeholder="755"
              maxlength="4"
              class="font-mono text-right"
              @update:model-value="onOctalInput"
              @blur="onOctalBlur"
            />
          </UFormField>
        </div>
        <div class="flex gap-3">
          <UFormField label="Owner" hint="Optional" class="flex-1">
            <template #label>
              <span class="inline-flex items-center gap-1">
                <span>Owner</span>
                <HelpTooltip tooltip-id="chmodOwnerGroup" />
              </span>
            </template>
            <UInput v-model="ownerName" placeholder="e.g. deploy" class="w-full" />
          </UFormField>
          <UFormField label="Group" hint="Optional" class="flex-1">
            <UInput v-model="groupName" placeholder="e.g. www-data" class="w-full" />
          </UFormField>
        </div>
        <div v-if="entry?.isDir" class="flex flex-col gap-3">
          <div class="flex items-start gap-2">
            <UCheckbox
              v-model="recursive"
              label="Apply recursively"
              description="Sets this exact mode on items inside."
              class="flex-1"
            />
            <HelpTooltip tooltip-id="chmodRecursive" class="mt-0.5" />
          </div>
          <UFormField v-if="recursive" label="Scope">
            <USelect v-model="recursiveScope" :items="SCOPE_OPTIONS" class="w-full" />
          </UFormField>
        </div>
      </div>
    </template>
    <template #footer>
      <UButton color="neutral" variant="outline" @click="emit('update:open', false)">Cancel</UButton>
      <UButton :disabled="Boolean(octalError)" @click="submit">Apply</UButton>
    </template>
  </UModal>
</template>
