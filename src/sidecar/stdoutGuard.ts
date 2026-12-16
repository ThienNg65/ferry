console.log = console.error
console.info = console.error
console.debug = console.error

export const rawStdoutWrite = process.stdout.write.bind(process.stdout)

let stdoutGuarded = false

/** Redirects `process.stdout.write` to `process.stderr.write` in stdio mode so stray writes cannot corrupt NDJSON RPC frames. */
export function installStdioStdoutGuard(): void {
  if (stdoutGuarded) {
    return
  }
  stdoutGuarded = true
  process.stdout.write = process.stderr.write.bind(process.stderr) as typeof process.stdout.write
}
