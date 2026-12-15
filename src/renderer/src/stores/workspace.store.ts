import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { readStored, writeStored } from '../utils/uiPref'

export type WorkspaceItemKind = 'files' | 'terminal' | 'tail'
export type WorkspaceHostStatus = 'dormant' | 'connecting' | 'connected' | 'disconnected' | 'error'

export interface WorkspaceItem {
  itemId: string
  hostId: string
  kind: WorkspaceItemKind
  title: string
  remotePath?: string
  terminalItemId?: string
  tailId?: string
  dormant: boolean
  lastActiveAt: number
}

export interface WorkspaceHost {
  hostId: string
  siteId: string | null
  sessionId: string | null
  label: string
  hostLabel: string
  status: WorkspaceHostStatus
  items: WorkspaceItem[]
  expanded: boolean
  lastRemotePath?: string
}

export interface SiteLike {
  id: string
  name: string
  host: string
  username: string
  port?: number
}

const WORKSPACE_STORAGE_KEY = 'ferry:workspace:v1'

interface PersistedWorkspaceItem {
  kind: WorkspaceItemKind
  title: string
  remotePath?: string
}

interface PersistedWorkspaceHost {
  siteId: string
  expanded: boolean
  lastRemotePath?: string
  items: PersistedWorkspaceItem[]
}

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function formatHostLabel(site: Pick<SiteLike, 'username' | 'host' | 'port'>): string {
  const base = site.username ? `${site.username}@${site.host}` : site.host
  return site.port && site.port !== 22 ? `${base}:${site.port}` : base
}

export const useWorkspaceStore = defineStore('workspace', () => {
  const hosts = ref<WorkspaceHost[]>([])
  const activeItemId = ref<string | null>(null)
  const activeHostId = ref<string | null>(null)
  const mruItemIds = ref<string[]>([])

  const activeHost = computed(() => {
    if (activeHostId.value) {
      return hosts.value.find((h) => h.hostId === activeHostId.value) ?? null
    }
    if (activeItemId.value) {
      return hosts.value.find((h) => h.items.some((i) => i.itemId === activeItemId.value)) ?? null
    }
    return null
  })

  const activeItem = computed(() => {
    if (!activeItemId.value) return null
    for (const h of hosts.value) {
      const found = h.items.find((i) => i.itemId === activeItemId.value)
      if (found) return found
    }
    return null
  })

  function findHostById(hostId: string): WorkspaceHost | undefined {
    return hosts.value.find((h) => h.hostId === hostId)
  }

  function findHostBySessionId(sessionId: string): WorkspaceHost | undefined {
    return hosts.value.find((h) => h.sessionId === sessionId)
  }

  function findItemById(itemId: string): { host: WorkspaceHost; item: WorkspaceItem } | undefined {
    for (const h of hosts.value) {
      const item = h.items.find((i) => i.itemId === itemId)
      if (item) return { host: h, item }
    }
    return undefined
  }

  function ensureHostForSite(site: SiteLike): WorkspaceHost {
    const existing = hosts.value.find((h) => h.siteId === site.id)
    if (existing) {
      existing.label = site.name || site.host
      existing.hostLabel = formatHostLabel(site)
      return existing
    }
    const created: WorkspaceHost = {
      hostId: makeId('host'),
      siteId: site.id,
      sessionId: null,
      label: site.name || site.host,
      hostLabel: formatHostLabel(site),
      status: 'dormant',
      items: [],
      expanded: true
    }
    hosts.value.push(created)
    return created
  }

  function createQuickConnectHost(label: string, hostLabel: string, sessionId?: string): WorkspaceHost {
    const created: WorkspaceHost = {
      hostId: makeId('qc'),
      siteId: null,
      sessionId: sessionId ?? null,
      label: label || hostLabel,
      hostLabel,
      status: sessionId ? 'connected' : 'connecting',
      items: [],
      expanded: true
    }
    hosts.value.push(created)
    return created
  }

  function promoteQuickConnectHost(hostId: string, siteId: string, label?: string): void {
    const host = findHostById(hostId)
    if (!host) return
    host.siteId = siteId
    if (label) host.label = label
    persistDormant()
  }

  function bindHostSession(hostId: string, sessionId: string | null, status: WorkspaceHostStatus): void {
    const host = findHostById(hostId)
    if (!host) return
    host.sessionId = sessionId
    host.status = status
  }

  function openFilesItem(hostId: string, remotePath?: string): WorkspaceItem {
    const host = findHostById(hostId)
    if (!host) {
      throw new Error(`Unknown host: ${hostId}`)
    }
    if (remotePath !== undefined) {
      host.lastRemotePath = remotePath
    }
    const existing = host.items.find((i) => i.kind === 'files')
    if (existing) {
      if (remotePath !== undefined) existing.remotePath = remotePath
      existing.dormant = false
      existing.lastActiveAt = Date.now()
      return existing
    }
    const item: WorkspaceItem = {
      itemId: makeId('files'),
      hostId,
      kind: 'files',
      title: 'Files',
      remotePath: remotePath ?? host.lastRemotePath,
      dormant: host.status === 'dormant',
      lastActiveAt: Date.now()
    }
    host.items.unshift(item)
    return item
  }

  function addTerminalItem(
    hostId: string,
    opts?: { title?: string; terminalItemId?: string; dormant?: boolean }
  ): WorkspaceItem {
    const host = findHostById(hostId)
    if (!host) {
      throw new Error(`Unknown host: ${hostId}`)
    }
    if (opts?.terminalItemId) {
      const existing = host.items.find(
        (i) => i.kind === 'terminal' && i.terminalItemId === opts.terminalItemId
      )
      if (existing) return existing
    }
    const count = host.items.filter((i) => i.kind === 'terminal').length + 1
    const terminalItemId = opts?.terminalItemId ?? makeId('term')
    const item: WorkspaceItem = {
      itemId: terminalItemId,
      hostId,
      kind: 'terminal',
      title: opts?.title?.trim() || `Terminal ${count}`,
      terminalItemId,
      dormant: opts?.dormant ?? host.status === 'dormant',
      lastActiveAt: Date.now()
    }
    host.items.push(item)
    return item
  }

  function openLogStreamItem(
    hostId: string,
    remotePath: string,
    opts?: { tailId?: string; dormant?: boolean }
  ): WorkspaceItem {
    const host = findHostById(hostId)
    if (!host) {
      throw new Error(`Unknown host: ${hostId}`)
    }
    const existing = host.items.find((i) => i.kind === 'tail' && i.remotePath === remotePath)
    if (existing) {
      if (opts?.tailId) existing.tailId = opts.tailId
      if (opts?.dormant !== undefined) existing.dormant = opts.dormant
      existing.lastActiveAt = Date.now()
      return existing
    }
    const baseName = remotePath.split('/').pop() || remotePath
    const item: WorkspaceItem = {
      itemId: makeId('log'),
      hostId,
      kind: 'tail',
      title: baseName,
      remotePath,
      tailId: opts?.tailId,
      dormant: opts?.dormant ?? host.status === 'dormant',
      lastActiveAt: Date.now()
    }
    host.items.push(item)
    return item
  }

  function renameItem(itemId: string, title: string): void {
    const trimmed = title.trim()
    if (!trimmed) return
    const found = findItemById(itemId)
    if (!found) return
    found.item.title = trimmed
  }

  function activateItem(itemId: string): void {
    const found = findItemById(itemId)
    if (!found) return
    found.item.dormant = false
    found.item.lastActiveAt = Date.now()
    activeItemId.value = itemId
    activeHostId.value = found.host.hostId
    mruItemIds.value = [itemId, ...mruItemIds.value.filter((id) => id !== itemId)]
  }

  function closeItem(itemId: string): void {
    const found = findItemById(itemId)
    if (!found) return
    const { host } = found
    host.items = host.items.filter((i) => i.itemId !== itemId)
    mruItemIds.value = mruItemIds.value.filter((id) => id !== itemId)
    if (activeItemId.value === itemId) {
      const nextItemId =
        mruItemIds.value.find((id) => host.items.some((i) => i.itemId === id)) ??
        host.items[0]?.itemId ??
        mruItemIds.value[0] ??
        null
      activeItemId.value = nextItemId
      if (nextItemId) {
        const nextFound = findItemById(nextItemId)
        activeHostId.value = nextFound?.host.hostId ?? host.hostId
      } else {
        activeHostId.value = host.hostId
      }
    }
  }

  function removeHost(hostId: string): void {
    const host = findHostById(hostId)
    if (!host) return
    const removedIds = new Set(host.items.map((i) => i.itemId))
    hosts.value = hosts.value.filter((h) => h.hostId !== hostId)
    mruItemIds.value = mruItemIds.value.filter((id) => !removedIds.has(id))
    if (activeHostId.value === hostId || (activeItemId.value && removedIds.has(activeItemId.value))) {
      const nextId = mruItemIds.value[0] ?? hosts.value[0]?.items[0]?.itemId ?? null
      activeItemId.value = nextId
      activeHostId.value = nextId ? findItemById(nextId)?.host.hostId ?? null : hosts.value[0]?.hostId ?? null
    }
  }

  function persistDormant(): void {
    const payload: PersistedWorkspaceHost[] = hosts.value
      .filter((h) => h.siteId !== null)
      .map((h) => ({
        siteId: h.siteId!,
        expanded: h.expanded,
        lastRemotePath: h.lastRemotePath,
        items: h.items.map((i) => ({
          kind: i.kind,
          title: i.title,
          remotePath: i.remotePath
        }))
      }))
    writeStored(WORKSPACE_STORAGE_KEY, JSON.stringify(payload))
  }

  function restoreDormant(savedSites: SiteLike[], legacyOpenTabSiteIds: string[] = []): void {
    const siteMap = new Map(savedSites.map((s) => [s.id, s]))
    const raw = readStored(WORKSPACE_STORAGE_KEY)
    if (raw) {
      try {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) {
          hosts.value = []
          mruItemIds.value = []
          activeItemId.value = null
          activeHostId.value = null
          for (const entry of parsed as PersistedWorkspaceHost[]) {
            if (!entry || typeof entry.siteId !== 'string') continue
            const site = siteMap.get(entry.siteId)
            if (!site) continue
            const host = ensureHostForSite(site)
            host.status = 'dormant'
            host.expanded = entry.expanded !== false
            host.lastRemotePath = entry.lastRemotePath
            for (const item of entry.items ?? []) {
              if (item.kind === 'files') {
                openFilesItem(host.hostId, item.remotePath)
              } else if (item.kind === 'terminal') {
                addTerminalItem(host.hostId, { title: item.title, dormant: true })
              } else if (item.kind === 'tail' && item.remotePath) {
                openLogStreamItem(host.hostId, item.remotePath, { dormant: true })
              }
            }
          }
          return
        }
      } catch {
      }
    }

    if (legacyOpenTabSiteIds.length > 0) {
      for (const siteId of legacyOpenTabSiteIds) {
        const site = siteMap.get(siteId)
        if (!site) continue
        const host = ensureHostForSite(site)
        host.status = 'dormant'
        openFilesItem(host.hostId)
      }
      persistDormant()
    }
  }

  return {
    hosts,
    activeItemId,
    activeHostId,
    mruItemIds,
    activeHost,
    activeItem,
    findHostById,
    findHostBySessionId,
    findItemById,
    ensureHostForSite,
    createQuickConnectHost,
    promoteQuickConnectHost,
    bindHostSession,
    openFilesItem,
    addTerminalItem,
    openLogStreamItem,
    renameItem,
    activateItem,
    closeItem,
    removeHost,
    persistDormant,
    restoreDormant
  }
})
