export type ShortcutKeyEvent = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>

export function isMacPlatform(platform?: string): boolean {
  const value = platform ?? (typeof navigator !== 'undefined' ? navigator.platform || navigator.userAgent : '')
  return /mac|darwin/i.test(value)
}

export function isFullscreenToggleEvent(event: ShortcutKeyEvent, isMac = isMacPlatform()): boolean {
  if (event.key === 'F11' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
    return true
  }
  return isMac && event.ctrlKey && event.metaKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f'
}
