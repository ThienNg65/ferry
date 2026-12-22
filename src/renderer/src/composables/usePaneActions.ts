import { shallowReactive, toRaw } from 'vue'

export interface PaneActions {
  selectedCount: () => number
  rename: () => void
  remove: () => void
  transfer: () => void
  edit: () => void
  copy?: () => void
  paste?: () => void
  canPaste?: () => boolean
  newFolder?: () => void
  newFile?: () => void
  goToPath?: () => void
  refresh?: () => void
  bookmark?: () => void
}

const registry = shallowReactive(new Map<'local' | 'remote', PaneActions>())

export function registerPaneActions(side: 'local' | 'remote', actions: PaneActions): () => void {
  registry.set(side, actions)
  return () => {
    if (toRaw(registry).get(side) === actions) {
      registry.delete(side)
    }
  }
}

export function getPaneActions(side: 'local' | 'remote'): PaneActions | undefined {
  return registry.get(side)
}
