<script setup lang="ts">
import { computed, ref } from 'vue'
import { useSitesStore } from '../../stores/sites.store'
import { useUiStore } from '../../stores/ui.store'
import SitesListPanel from './SitesListPanel.vue'
import ConnectWorkspacePanel from './ConnectWorkspacePanel.vue'
import ReconnectBanner from './ReconnectBanner.vue'

const sites = useSitesStore()
const ui = useUiStore()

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
        class="grid grid-cols-1 gap-6"
        :class="noSites ? '@[860px]:grid-cols-[1fr_1.2fr]' : '@[860px]:grid-cols-[1.2fr_1fr] @[860px]:items-start'"
      >
        <section aria-labelledby="sites-heading" :class="noSites ? '@[860px]:order-2 h-full' : ''">
          <SitesListPanel
            ref="sitesListRef"
            v-model:selected-site-id="selectedSiteId"
            variant="card"
          />
        </section>

        <div :class="noSites ? '@[860px]:order-1 h-full' : ''">
          <ConnectWorkspacePanel
            ref="connectPanelRef"
            :selected-site="selectedSite"
            :duplicating-id="sitesListRef?.duplicatingId ?? null"
            :show-banner="false"
            :equal-height="noSites"
            @close-details="closeSiteDetails"
            @edit-site="(site) => sitesListRef?.openEditDialog(site)"
            @duplicate-site="(site) => sitesListRef?.onDuplicate(site)"
            @delete-site="(site) => sitesListRef?.confirmDelete(site)"
            @connect-site="(site, opts) => sitesListRef?.onConnectSite(site, opts)"
            @disconnect-site="(site) => sitesListRef?.disconnectSite(site)"
          />
        </div>
      </div>
    </div>
  </div>
</template>
