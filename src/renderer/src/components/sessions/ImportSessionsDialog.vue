<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { INVOKE_CHANNELS, type ImportedSessionCandidate, type SessionFileSource, type SiteInput } from '@shared/contract'
import { invoke } from '../../api'
import { FREE_MAX_SAVED_SITES } from '@shared/license'
import { jumpRoute } from '@shared/jumpRoute'
import { useSitesStore } from '../../stores/sites.store'
import { useLicenseStore } from '../../stores/license.store'
import { useUpdateStore } from '../../stores/update.store'
// Not yet in the auto-generated global components.d.ts — deep-import instead
// of relying on <UCheckbox> (see ChmodDialog.vue/FileRow.vue for the same pattern).
import UCheckbox from '@nuxt/ui/components/Checkbox.vue'
import HelpTooltip from '../shell/HelpTooltip.vue'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ 'update:open': [value: boolean] }>()

const sites = useSitesStore()
const license = useLicenseStore()
// Store sandboxes hide the real ~/.ssh, so the config must be picked explicitly.
const sandboxed = computed(() => {
  const m = useUpdateStore().managedBy
  return m === 'the Mac App Store' || m === 'the Microsoft Store'
})
const sshConfigPath = ref<string | undefined>(undefined)
const importNotice = ref<string | null>(null)
const loading = ref(false)
const scanned = ref<ImportedSessionCandidate[]>([])
const selected = reactive(new Set<number>())
const importing = ref(false)
const error = ref<string | null>(null)

const GROUP_LABELS = {
  winscp: 'Imported from WinSCP',
  putty: 'Imported from PuTTY',
  sshconfig: 'Imported from ~/.ssh/config',
  filezilla: 'Imported from FileZilla',
  mobaxterm: 'Imported from MobaXterm',
  termius: 'Imported from Termius'
} as const

/** host:port:username identifies "the same connection" for dedup — matches how a human would recognize a duplicate. */
function key(host: string, port: number, username: string): string {
  return `${host.toLowerCase()}:${port}:${username.toLowerCase()}`
}

function isSaved(candidate: ImportedSessionCandidate): boolean {
  const address = key(candidate.host, candidate.port, candidate.username)
  const route = jumpRoute(candidate.jumpHosts)
  return sites.sites.some(
    (s) => key(s.host, s.port, s.username) === address && (!route || !s.jumpHosts?.length || jumpRoute(s.jumpHosts) === route)
  )
}

const rows = computed(() =>
  scanned.value.map((candidate, index) => ({
    candidate,
    index,
    alreadySaved: isSaved(candidate)
  }))
)

const selectableRows = computed(() => rows.value.filter((r) => !r.alreadySaved))
const selectableCount = computed(() => selectableRows.value.length)
const allSelected = computed(() => selectableCount.value > 0 && selectableRows.value.every((r) => selected.has(r.index)))

function toggleSelectAll(): void {
  if (allSelected.value) {
    selected.clear()
  } else {
    for (const r of selectableRows.value) {
      selected.add(r.index)
    }
  }
}

async function scan(): Promise<void> {
  error.value = null
  importNotice.value = null
  selected.clear()
  loading.value = true
  try {
    scanned.value = await sites.scanImportCandidates(sshConfigPath.value)
    rows.value.forEach((r) => {
      if (!r.alreadySaved) {
        selected.add(r.index)
      }
    })
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading.value = false
  }
}

async function chooseSshConfig(): Promise<void> {
  const picked = await invoke<string | null>(INVOKE_CHANNELS.dialogPickFile)
  if (picked) {
    sshConfigPath.value = picked
    await scan()
  }
}

async function importFromFile(
  source: ImportedSessionCandidate['source'],
  load: (filePath: string) => Promise<{ candidates: ImportedSessionCandidate[]; notice: string }>
): Promise<void> {
  const picked = await invoke<string | null>(INVOKE_CHANNELS.dialogPickFile)
  if (!picked) return
  error.value = null
  importNotice.value = null
  loading.value = true
  try {
    const { candidates, notice } = await load(picked)
    scanned.value = [...scanned.value.filter((c) => c.source !== source), ...candidates]
    selected.clear()
    rows.value.forEach((r) => {
      if (!r.alreadySaved) {
        selected.add(r.index)
      }
    })
    importNotice.value = notice
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading.value = false
  }
}

function chooseFileZillaXml(): Promise<void> {
  return importFromFile('filezilla', async (filePath) => {
    const { candidates, skippedNonSftp } = await sites.importFileZilla(filePath)
    const notice = skippedNonSftp > 0
      ? `FileZilla: ${candidates.length} SFTP site(s) ready; skipped ${skippedNonSftp} non-SFTP entry(ies).`
      : `FileZilla: ${candidates.length} SFTP site(s) found.`
    return { candidates, notice }
  })
}

function chooseSessionFile(source: SessionFileSource): Promise<void> {
  return importFromFile(source, async (filePath) => {
    const { candidates, skipped } = await sites.importSessionFile(source, filePath)
    const name = source === 'mobaxterm' ? 'MobaXterm' : 'Termius'
    const ready = `${name}: ${candidates.length} SSH/SFTP ${candidates.length === 1 ? 'site' : 'sites'} ready.`
    const counts = Object.entries(skipped).map(([label, count]) => `${count} ${label}`)
    return { candidates, notice: counts.length > 0 ? `${ready} Skipped ${counts.join(', ')}.` : ready }
  })
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      void scan()
    }
  },
  { immediate: true }
)

function toggle(index: number, checked: boolean | 'indeterminate'): void {
  if (checked === true) {
    selected.add(index)
  } else {
    selected.delete(index)
  }
}

function close(): void {
  emit('update:open', false)
}

async function importSelected(): Promise<void> {
  const picked = rows.value.filter((r) => selected.has(r.index))
  const proOnly = license.isPro ? [] : picked.filter((r) => (r.candidate.jumpHosts?.length ?? 0) > 0)
  const targets = picked.filter((r) => !proOnly.includes(r))
  if (proOnly.length > 0 && targets.length === 0) {
    license.guard('jump_host')
    return
  }
  const freeSlots = Math.max(0, FREE_MAX_SAVED_SITES - sites.sites.length)
  if (!license.isPro && targets.length > freeSlots) {
    error.value = `Free includes ${FREE_MAX_SAVED_SITES} saved sites (${freeSlots} free). Deselect ${targets.length - freeSlots} or upgrade to import them all.`
    license.guard('sites_limit')
    return
  }
  importing.value = true
  error.value = null
  try {
    for (const { candidate, index } of targets) {
      const input: SiteInput = {
        name: candidate.name,
        host: candidate.host,
        port: candidate.port,
        username: candidate.username,
        authMethod: candidate.privateKeyPath ? 'privateKey' : 'password',
        privateKeyPath: candidate.privateKeyPath,
        remoteInitialPath: candidate.remoteInitialPath,
        jumpHosts: candidate.jumpHosts,
        group: candidate.group ?? GROUP_LABELS[candidate.source]
      }
      await sites.createSiteWithoutRefetch(input)
      // Prune as each import succeeds, so retrying after a later failure
      // doesn't re-create the ones that already went through.
      selected.delete(index)
    }
    if (proOnly.length > 0) {
      error.value = `Imported ${targets.length}. Skipped ${proOnly.length} with jump hosts, which need Ferry Pro.`
    } else {
      close()
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    await sites.fetchSites()
    importing.value = false
  }
}
</script>

<template>
  <UModal
    :open="open"
    :dismissible="!importing"
    :close="!importing"
    title="Import sites"
    description="Scans WinSCP, PuTTY, ~/.ssh/config and FileZilla, or reads a MobaXterm or Termius (CSV) file."
    :ui="{ footer: 'flex-wrap justify-end', content: 'max-w-lg' }"
    @update:open="(v: boolean) => { if (!v && !importing) close() }"
  >
    <template #body>
      <div class="flex flex-col gap-3">
        <UAlert
          color="info"
          variant="soft"
          icon="i-lucide-info"
          title="Passwords aren't imported"
          description="WinSCP, PuTTY, FileZilla, MobaXterm, and Termius passwords aren't imported for security. Set one after import if the site needs it."
        />

        <div v-if="!loading" class="flex flex-wrap items-center justify-center gap-2">
          <UButton
            v-if="sandboxed"
            label="Choose ~/.ssh/config…"
            icon="i-lucide-file-search"
            size="xs"
            color="neutral"
            variant="subtle"
            @click="chooseSshConfig"
          />
          <UButton
            label="FileZilla (sitemanager.xml)…"
            icon="i-lucide-file-code"
            size="xs"
            color="neutral"
            variant="subtle"
            title="Default on Windows: %APPDATA%\FileZilla\sitemanager.xml"
            @click="chooseFileZillaXml"
          />
          <UButton
            label="MobaXterm (.mxtsessions)…"
            icon="i-lucide-file-terminal"
            size="xs"
            color="neutral"
            variant="subtle"
            @click="chooseSessionFile('mobaxterm')"
          />
          <UButton
            label="Termius (CSV)…"
            icon="i-lucide-file-spreadsheet"
            size="xs"
            color="neutral"
            variant="subtle"
            @click="chooseSessionFile('termius')"
          />
        </div>
        <div v-if="importNotice" role="status" aria-live="polite" class="text-center text-xs text-muted">
          {{ importNotice }}
        </div>

        <div v-if="loading" role="status" aria-live="polite" class="py-4 text-center text-xs text-muted">
          Scanning for saved sessions…
        </div>
        <div v-else-if="scanned.length === 0" role="status" aria-live="polite" class="py-4 text-center text-xs text-muted">
          No WinSCP, PuTTY, FileZilla or ~/.ssh/config sessions found on this machine. Choose a file above to import from it.
        </div>
        <template v-if="!loading">
          <div v-if="selectableCount > 0" class="flex items-center justify-between text-xs text-muted">
            <span role="status" aria-live="polite" class="inline-flex items-center gap-1">
              <span>{{ selected.size }} of {{ selectableCount }} ready to import</span>
              <HelpTooltip tooltip-id="importSessionsInfo" />
            </span>
            <UButton
              :label="allSelected ? 'Deselect all' : 'Select all'"
              size="xs"
              color="neutral"
              variant="ghost"
              @click="toggleSelectAll"
            />
          </div>
          <ul class="flex max-h-80 flex-col gap-1 overflow-y-auto">
            <li
              v-for="row in rows"
              :key="row.index"
              class="flex items-center gap-2 rounded-md px-2 py-1.5"
              :class="row.alreadySaved ? 'opacity-50' : 'cursor-pointer hover:bg-muted'"
              @click="!row.alreadySaved && toggle(row.index, !selected.has(row.index))"
            >
              <UCheckbox
                :model-value="selected.has(row.index)"
                :disabled="row.alreadySaved"
                :aria-label="`Select ${row.candidate.name}`"
                @click.stop
                @update:model-value="(v: boolean | 'indeterminate') => toggle(row.index, v)"
              />
              <UBadge color="neutral" variant="subtle" size="sm">{{ row.candidate.source }}</UBadge>
              <div class="min-w-0 flex-1">
                <div class="truncate text-sm font-medium text-highlighted">{{ row.candidate.name }}</div>
                <div class="truncate text-meta text-toned">
                  {{ row.candidate.username }}@{{ row.candidate.host }}:{{ row.candidate.port }}{{ row.candidate.group ? ` · ${row.candidate.group}` : '' }}
                  <span v-if="row.alreadySaved">(already saved)</span>
                </div>
              </div>
            </li>
          </ul>
        </template>
        </template>

        <UAlert v-if="error" role="alert" color="error" variant="soft" :title="error" />
      </div>
    </template>

    <template #footer>
      <UButton color="neutral" variant="outline" :disabled="importing" @click="close">Cancel</UButton>
      <UButton :loading="importing" :disabled="selected.size === 0 || selectableCount === 0" @click="importSelected">
        Import {{ selected.size }} selected
      </UButton>
    </template>
  </UModal>
</template>
