import { defineStore } from 'pinia'

interface StagingDrop {
  id: number
  bytes: number
}

interface IpcActivityState {
  count: number
  stagingDrops: StagingDrop[]
}

let nextStagingDropId = 1

/** Tracks how many IPC `invoke()` calls are currently in flight — see `api.ts`'s `invoke()`. */
export const useIpcActivityStore = defineStore('ipcActivity', {
  state: (): IpcActivityState => ({ count: 0, stagingDrops: [] }),

  getters: {
    isBusy: (state): boolean => state.count > 0,
    stagingDropBytes: (state): number | null =>
      state.stagingDrops.length > 0 ? state.stagingDrops.reduce((sum, d) => sum + d.bytes, 0) : null
  },

  actions: {
    increment(): void {
      this.count += 1
    },
    decrement(): void {
      this.count = Math.max(0, this.count - 1)
    },
    beginStagingDrop(totalBytes: number): number {
      const id = nextStagingDropId++
      this.stagingDrops.push({ id, bytes: totalBytes })
      return id
    },
    endStagingDrop(id: number): void {
      this.stagingDrops = this.stagingDrops.filter((d) => d.id !== id)
    },
    reset(): void {
      this.count = 0
    }
  }
})
