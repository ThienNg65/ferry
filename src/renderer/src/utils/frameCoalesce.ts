export interface FrameCoalescer<T> {
  push(value: T): void
  cancel(): void
}

export function createFrameCoalescer<T>(apply: (value: T) => void): FrameCoalescer<T> {
  let frame = 0
  let latest: T
  return {
    push(value) {
      latest = value
      if (frame) {
        return
      }
      frame = requestAnimationFrame(() => {
        frame = 0
        apply(latest)
      })
    },
    cancel() {
      if (frame) {
        cancelAnimationFrame(frame)
        frame = 0
      }
    }
  }
}
