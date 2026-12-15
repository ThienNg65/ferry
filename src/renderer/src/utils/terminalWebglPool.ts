export const DEFAULT_WEBGL_POOL_SIZE = 4

export interface DisposableWebglAddon {
  dispose: () => void
  onContextLoss?: (cb: () => void) => unknown
}

interface PoolEntry<TAddon extends DisposableWebglAddon> {
  id: string
  addon: TAddon
}

export class TerminalWebglPool<TAddon extends DisposableWebglAddon = DisposableWebglAddon> {
  private readonly maxContexts: number
  private readonly lru: Array<PoolEntry<TAddon>> = []

  constructor(maxContexts = DEFAULT_WEBGL_POOL_SIZE) {
    this.maxContexts = Math.max(1, Math.trunc(maxContexts))
  }

  activate(id: string, attach: () => TAddon | null): boolean {
    const existingIdx = this.lru.findIndex((entry) => entry.id === id)
    if (existingIdx !== -1) {
      const [existing] = this.lru.splice(existingIdx, 1)
      this.lru.push(existing)
      return true
    }

    while (this.lru.length >= this.maxContexts) {
      const victim = this.lru.shift()
      if (victim) {
        try {
          victim.addon.dispose()
        } catch {}
      }
    }

    const addon = attach()
    if (!addon) {
      return false
    }

    const entry: PoolEntry<TAddon> = { id, addon }
    if (typeof addon.onContextLoss === 'function') {
      addon.onContextLoss(() => {
        this.removeEntry(entry)
        try {
          addon.dispose()
        } catch {}
      })
    }
    this.lru.push(entry)
    return true
  }

  release(id: string): void {
    const idx = this.lru.findIndex((entry) => entry.id === id)
    if (idx === -1) return
    const [entry] = this.lru.splice(idx, 1)
    try {
      entry.addon.dispose()
    } catch {}
  }

  disposeAll(): void {
    while (this.lru.length > 0) {
      const entry = this.lru.shift()
      if (entry) {
        try {
          entry.addon.dispose()
        } catch {}
      }
    }
  }

  has(id: string): boolean {
    return this.lru.some((entry) => entry.id === id)
  }

  size(): number {
    return this.lru.length
  }

  activeIds(): string[] {
    return this.lru.map((entry) => entry.id)
  }

  private removeEntry(target: PoolEntry<TAddon>): void {
    const idx = this.lru.indexOf(target)
    if (idx !== -1) {
      this.lru.splice(idx, 1)
    }
  }
}
