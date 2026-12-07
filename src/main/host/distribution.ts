import { existsSync } from 'node:fs'
import path from 'node:path'

/** True when the app is distributed through a store that owns updates (MSIX or Mac App Store). */
export function isStoreManaged(): boolean {
  return (
    process.env['FERRY_STORE_BUILD'] === '1' ||
    process.env['FERRY_DISTRIBUTION'] === 'mas' ||
    isWindowsStoreInstall() ||
    isMacAppStoreInstall()
  )
}

declare const __FERRY_MAS_BUILD__: boolean | undefined

/**
 * True for the Mac App Store build: a sidecar bundled with `FERRY_MAS_BUILD=1` (by pack-macos) or an
 * installed copy carrying Apple's receipt. Unlike `isStoreManaged`, MSIX installs do not count.
 * `FERRY_DISTRIBUTION=mas` counts only in unbundled runs (tests), so a launch variable cannot unlock Pro.
 */
export function isMacAppStoreBuild(): boolean {
  if (typeof __FERRY_MAS_BUILD__ === 'boolean') return __FERRY_MAS_BUILD__ || isMacAppStoreInstall()
  return process.env['FERRY_DISTRIBUTION'] === 'mas' || isMacAppStoreInstall()
}

function isWindowsStoreInstall(): boolean {
  return process.platform === 'win32' && /[\\/]WindowsApps[\\/]/i.test(process.execPath)
}

/** Mac App Store builds carry `Contents/_MASReceipt/receipt` inside the .app bundle. */
function isMacAppStoreInstall(): boolean {
  if (process.platform !== 'darwin') return false
  const marker = `${path.sep}Contents${path.sep}`
  const idx = process.execPath.indexOf(marker)
  if (idx === -1) return false
  const contents = process.execPath.slice(0, idx + marker.length)
  return existsSync(path.join(contents, '_MASReceipt', 'receipt'))
}

/** Human-readable store name for status messages. */
export function storeName(): string {
  return process.platform === 'darwin' ? 'the Mac App Store' : 'the Microsoft Store'
}
