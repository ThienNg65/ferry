/** Shared human-readable formatters (bytes, durations) used by the Transfers, Activity and Monitor dock tabs. */

export function formatBytes(n: number): string {
  if (n < 1024) {
    return `${n} B`
  }
  if (n < 1024 * 1024) {
    return `${(n / 1024).toFixed(1)} KB`
  }
  if (n < 1024 * 1024 * 1024) {
    return `${(n / 1024 / 1024).toFixed(1)} MB`
  }
  return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`
}

const dateTimeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function formatDateTime(value: string | number | null): string {
  if (value === null || value === '') {
    return ''
  }
  return dateTimeFormat.format(new Date(value))
}

export function formatSpeed(bytesPerSec: number): string {
  return `${formatBytes(bytesPerSec)}/s`
}

/** Fixed-width local date for file lists ("2026-12-01 09:31"), so the Modified column never goes ragged; '' for null. Full locale date lives in the cell tooltip. */
export function formatShortDate(iso: string | null): string {
  if (!iso) {
    return ''
  }
  const d = new Date(iso)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** Compact elapsed-time string, e.g. "8s", "2m 05s", "1h 12m". */
export function formatElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  if (totalSec < 60) {
    return `${totalSec}s`
  }
  const min = Math.floor(totalSec / 60)
  const sec = totalSec % 60
  if (min < 60) {
    return `${min}m ${String(sec).padStart(2, '0')}s`
  }
  const hours = Math.floor(min / 60)
  return `${hours}h ${min % 60}m`
}

/** Coarse uptime string, e.g. "14d 3h", "5h 12m", "43m". */
export function formatUptime(totalSec: number): string {
  const days = Math.floor(totalSec / 86_400)
  const hours = Math.floor((totalSec % 86_400) / 3600)
  const minutes = Math.floor((totalSec % 3600) / 60)
  if (days > 0) {
    return `${days}d ${hours}h`
  }
  if (hours > 0) {
    return `${hours}h ${minutes}m`
  }
  return `${minutes}m`
}

const compactCount = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })

/** Compact count (1.2K, 1.5M) for tight UI; callers put the exact value in a title. */
export function formatCount(n: number): string {
  return compactCount.format(n)
}

export function formatTimeLeft(ms: number): string {
  if (!ms || ms <= 0) {
    return ''
  }
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds}s left`
  const minutes = Math.round(seconds / 60)
  return minutes < 60 ? `${minutes} min left` : `${Math.floor(minutes / 60)}h ${minutes % 60}m left`
}
