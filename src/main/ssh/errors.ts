import type { IpcErrorCode, ProFeatureId } from '../../shared/contract'

/**
 * Typed error for every failure originating in the SSH core.
 *
 * Carries an {@link IpcErrorCode} so the IPC layer can forward a stable code to
 * the renderer instead of an opaque string, and a `transient` flag the retry
 * wrapper uses to decide whether an operation is worth re-attempting.
 */
export class SshError extends Error {
  /** Stable, machine-readable code mirrored across the IPC boundary. */
  public readonly code: IpcErrorCode
  /** True when the failure is likely temporary (network blip, channel reset). */
  public readonly transient: boolean
  /** Set only for `HOST_KEY_MISMATCH` — the specific hop/target host:port that mismatched. */
  public readonly hostKey?: { host: string; port: number }
  public readonly proFeature?: ProFeatureId

  /**
   * @param code      - stable error code
   * @param message   - human-readable description
   * @param transient - whether a retry might succeed
   * @param hostKey   - for `HOST_KEY_MISMATCH`, the specific host:port that mismatched
   */
  constructor(
    code: IpcErrorCode,
    message: string,
    transient = false,
    hostKey?: { host: string; port: number },
    proFeature?: ProFeatureId
  ) {
    super(message)
    this.name = 'SshError'
    this.code = code
    this.transient = transient
    this.hostKey = hostKey
    this.proFeature = proFeature
  }
}

/** Substrings that mark a low-level error as a transient connection problem. */
const TRANSIENT_MARKERS = [
  'ECONNRESET',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'EPIPE',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'Timed out while waiting',
  'Channel open failure',
  'read ECONNRESET',
  'connection lost'
]

/**
 * Classifies an arbitrary error as transient (worth retrying) or not.
 *
 * @param e - any caught value
 */
export function isTransient(e: unknown): boolean {
  if (e instanceof SshError) {
    return e.transient
  }
  const message = e instanceof Error ? e.message : String(e)
  return TRANSIENT_MARKERS.some((marker) => message.includes(marker))
}

const CHANNEL_LIMIT_REASONS = new Set<unknown>([
  1,
  4,
  'ADMINISTRATIVELY_PROHIBITED',
  'RESOURCE_SHORTAGE'
])

const CHANNEL_LIMIT_MESSAGES = [
  'channel open failure: open failed',
  'channel open failure: administratively prohibited',
  'channel open failure: resource shortage',
  'maxsessions',
  'no more sessions',
  'too many open sessions'
]

export function isChannelLimitError(e: unknown): boolean {
  if (e === null || e === undefined) {
    return false
  }
  const message = (e instanceof Error ? e.message : typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e)).toLowerCase()
  const reason = typeof e === 'object' && 'reason' in e ? (e as { reason: unknown }).reason : undefined

  if (CHANNEL_LIMIT_REASONS.has(reason)) {
    return message.includes('channel open failure') || message.includes('open failed') || reason === 4 || reason === 'RESOURCE_SHORTAGE'
  }
  if (reason === 2 && message.includes('channel open failure') && message.includes('open failed')) {
    return true
  }
  return CHANNEL_LIMIT_MESSAGES.some((marker) => message.includes(marker))
}
