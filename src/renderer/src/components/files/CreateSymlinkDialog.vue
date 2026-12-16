<script setup lang="ts">
import { ref, watch } from 'vue'
import type { FileEntry } from '@shared/contract'
import { IpcError } from '../../api'
import { useNotificationsStore } from '../../stores/notifications.store'
import { useRemoteFsStore } from '../../stores/remoteFs.store'

const props = defineProps<{
  open: boolean
  entry: FileEntry | null
  currentPath: string
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
}>()

const remoteFs = useRemoteFsStore()
const notify = useNotificationsStore()

const targetPath = ref('')
const linkPath = ref('')
const submitting = ref(false)
const confirmOverwrite = ref(false)
const error = ref<string | null>(null)

function joinPosix(dir: string, name: string): string {
  const base = dir === '/' ? '' : dir.replace(/\/+$/, '')
  return `${base}/${name}`
}

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return
    error.value = null
    confirmOverwrite.value = false
    submitting.value = false
    if (props.entry) {
      targetPath.value = props.entry.path
      linkPath.value = joinPosix(props.currentPath, `${props.entry.name}-link`)
    } else {
      targetPath.value = ''
      linkPath.value = joinPosix(props.currentPath, 'new-link')
    }
  },
  { immediate: true }
)

watch([targetPath, linkPath], () => {
  confirmOverwrite.value = false
  error.value = null
})

async function submit(overwrite = false): Promise<void> {
  const target = targetPath.value.trim()
  const link = linkPath.value.trim()
  if (!target || !link || submitting.value) return
  submitting.value = true
  error.value = null
  try {
    await remoteFs.createSymlink(target, link, overwrite)
    notify.success('Symbolic link created', `${link} → ${target}`, { transient: true })
    emit('update:open', false)
  } catch (e) {
    if (e instanceof IpcError && e.code === 'ALREADY_EXISTS' && !overwrite) {
      confirmOverwrite.value = true
    } else {
      error.value = e instanceof Error ? e.message : String(e)
    }
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <UModal
    :open="open"
    title="Create Symbolic Link"
    :ui="{ footer: 'justify-end' }"
    @update:open="emit('update:open', $event)"
  >
    <template #body>
      <div class="flex flex-col gap-3">
        <UFormField label="Target path">
          <UInput
            v-model="targetPath"
            placeholder="/var/www/releases/v2"
            class="w-full font-mono text-xs"
            :disabled="submitting"
          />
        </UFormField>

        <UFormField label="Link path">
          <UInput
            v-model="linkPath"
            placeholder="/var/www/current"
            class="w-full font-mono text-xs"
            :disabled="submitting"
          />
        </UFormField>

        <UAlert
          v-if="confirmOverwrite"
          color="warning"
          variant="subtle"
          icon="i-lucide-alert-triangle"
          title="Link path already exists"
          description="An existing file or symlink at this path will be replaced if you continue."
        />

        <UAlert
          v-if="error"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          :title="error"
        />
      </div>
    </template>

    <template #footer>
      <UButton color="neutral" variant="ghost" :disabled="submitting" @click="emit('update:open', false)">
        Cancel
      </UButton>
      <UButton
        v-if="confirmOverwrite"
        color="warning"
        :loading="submitting"
        :disabled="!targetPath.trim() || !linkPath.trim()"
        @click="submit(true)"
      >
        Overwrite
      </UButton>
      <UButton
        v-else
        color="primary"
        :loading="submitting"
        :disabled="!targetPath.trim() || !linkPath.trim()"
        @click="submit(false)"
      >
        Create
      </UButton>
    </template>
  </UModal>
</template>