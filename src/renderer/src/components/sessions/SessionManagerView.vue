<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { INVOKE_CHANNELS, type AppVersionResult } from '@shared/contract'
import { invoke } from '../../api'
import { useSitesStore } from '../../stores/sites.store'
import { useUiStore } from '../../stores/ui.store'
import SitesListPanel from './SitesListPanel.vue'
import ConnectWorkspacePanel from './ConnectWorkspacePanel.vue'
import ReconnectBanner from './ReconnectBanner.vue'

const sites = useSitesStore()
const ui = useUiStore()
const version = ref('')

onMounted(() => {
  void invoke<AppVersionResult>(INVOKE_CHANNELS.systemGetAppVersion)
    .then((result) => {
      version.value = result?.version ?? ''
    })
    .catch(() => {})
})

const selectedSiteId = ref<string | null>(null)
const selectedSite = computed(() => sites.sites.find((s) => s.id === selectedSiteId.value) ?? null)
const noSites = computed(() => !sites.loading && sites.sites.length === 0)

const sitesListRef = ref<InstanceType<typeof SitesListPanel> | null>(null)
const connectPanelRef = ref<InstanceType<typeof ConnectWorkspacePanel> | null>(null)

function closeSiteDetails(): void {
  const prevId = selectedSiteId.value
  selectedSiteId.value = null
  if (prevId) {
    sitesListRef.value?.focusSiteRow(prevId)
  } else {
    connectPanelRef.value?.focusHostInput()
  }
}

function onViewEsc(): void {
  if (sitesListRef.value?.hasOpenModal() || !selectedSiteId.value) return
  closeSiteDetails()
}
</script>

<template>
  <div
    class="@container flex h-full items-start justify-center overflow-y-auto px-4 py-6 sm:px-6 sm:py-8"
    :class="ui.glassUiEnabled ? 'bg-transparent' : 'bg-default'"
    @keydown.esc="onViewEsc"
  >
    <div class="my-auto flex w-full max-w-4xl flex-col gap-4">
      <ReconnectBanner
        @connect-site="(site) => sitesListRef?.onConnectSite(site)"
        @edit-quick-connect="() => connectPanelRef?.editQuickConnectFromBanner()"
      />
      <div
        class="grid grid-cols-1 gap-5 @[860px]:grid-cols-[1.15fr_1fr] @[860px]:items-stretch"
      >
        <section aria-labelledby="sites-heading" class="h-full">
          <SitesListPanel
            ref="sitesListRef"
            v-model:selected-site-id="selectedSiteId"
            variant="card"
          />
        </section>

        <div class="h-full">
          <ConnectWorkspacePanel
            ref="connectPanelRef"
            :selected-site="selectedSite"
            :duplicating-id="sitesListRef?.duplicatingId ?? null"
            :show-banner="false"
            :show-version-footer="false"
            :equal-height="true"
            @close-details="closeSiteDetails"
            @edit-site="(site) => sitesListRef?.openEditDialog(site)"
            @duplicate-site="(site) => sitesListRef?.onDuplicate(site)"
            @delete-site="(site) => sitesListRef?.confirmDelete(site)"
            @connect-site="(site, opts) => sitesListRef?.onConnectSite(site, opts)"
            @disconnect-site="(site) => sitesListRef?.disconnectSite(site)"
          />
        </div>
      </div>

      <p v-if="version" class="text-center font-mono text-2xs tabular-nums text-muted">Ferry v{{ version }}</p>
    </div>
  </div>
</template>
