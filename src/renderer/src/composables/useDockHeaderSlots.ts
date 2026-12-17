import type { ComputedRef, InjectionKey, Ref } from 'vue'

export interface DockHeaderSlots {
  active: ComputedRef<boolean>
  statusEl: Ref<HTMLElement | null>
  actionsEl: Ref<HTMLElement | null>
}

export const DOCK_HEADER_SLOTS_KEY: InjectionKey<DockHeaderSlots> = Symbol('dock-header-slots')
