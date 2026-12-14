import { existsSync } from 'node:fs'
import path from 'node:path'

export interface DistributionContext {
  platform?: NodeJS.Platform
  execPath?: string
  env?: NodeJS.ProcessEnv
  pathExists?: (targetPath: string) => boolean
}

export type PackageManagerChannel = 'homebrew' | 'flathub' | 'snap' | 'linux-package'

declare const __FERRY_MAS_BUILD__: boolean | undefined

function resolveContext(ctx?: DistributionContext) {
  return {
    platform: ctx?.platform ?? process.platform,
    execPath: ctx?.execPath ?? process.execPath,
    env: ctx?.env ?? process.env,
    pathExists: ctx?.pathExists ?? existsSync
  }
}

function isWindowsStoreInstall(ctx?: DistributionContext): boolean {
  const { platform, execPath } = resolveContext(ctx)
  return platform === 'win32' && /[\\/]WindowsApps[\\/]/i.test(execPath)
}

function isMacAppStoreInstall(ctx?: DistributionContext): boolean {
  const { platform, execPath, pathExists } = resolveContext(ctx)
  if (platform !== 'darwin') return false
  const normalized = execPath.replace(/\\/g, '/')
  const marker = '/Contents/'
  const idx = normalized.indexOf(marker)
  if (idx === -1) return false
  const contents = normalized.slice(0, idx + marker.length)
  return pathExists(path.posix.join(contents, '_MASReceipt', 'receipt'))
}

function isHomebrewInstall(ctx?: DistributionContext): boolean {
  const { platform, execPath, pathExists } = resolveContext(ctx)
  if (platform !== 'darwin' || isMacAppStoreInstall(ctx)) return false
  const normalized = execPath.replace(/\\/g, '/')
  if (/^\/(?:opt\/homebrew|usr\/local)\/Caskroom\/ferry(?:\/|$)/.test(normalized)) return true
  if (!normalized.startsWith('/Applications/Ferry.app/')) return false
  return pathExists('/opt/homebrew/Caskroom/ferry') || pathExists('/usr/local/Caskroom/ferry')
}

function isFlatpakInstall(ctx?: DistributionContext): boolean {
  const { platform, env, pathExists } = resolveContext(ctx)
  if (platform !== 'linux') return false
  return Boolean(env['FLATPAK_ID']) || pathExists('/.flatpak-info')
}

function isSnapInstall(ctx?: DistributionContext): boolean {
  const { platform, env } = resolveContext(ctx)
  if (platform !== 'linux') return false
  return Boolean(env['SNAP'])
}

function isLinuxDistroPackageInstall(ctx?: DistributionContext): boolean {
  const { platform, execPath, pathExists } = resolveContext(ctx)
  if (platform !== 'linux') return false
  const normalized = execPath.replace(/\\/g, '/')
  if (!normalized.startsWith('/usr/lib/ferry/')) return false
  return pathExists('/usr/lib/ferry/.packaged')
}

export function packageManagerChannel(ctx?: DistributionContext): PackageManagerChannel | null {
  if (isHomebrewInstall(ctx)) return 'homebrew'
  if (isFlatpakInstall(ctx)) return 'flathub'
  if (isSnapInstall(ctx)) return 'snap'
  if (isLinuxDistroPackageInstall(ctx)) return 'linux-package'
  return null
}

export function isPackageManaged(ctx?: DistributionContext): boolean {
  return packageManagerChannel(ctx) !== null
}

export function isStoreManaged(ctx?: DistributionContext): boolean {
  const { env } = resolveContext(ctx)
  return (
    env['FERRY_STORE_BUILD'] === '1' ||
    env['FERRY_DISTRIBUTION'] === 'mas' ||
    isWindowsStoreInstall(ctx) ||
    isMacAppStoreInstall(ctx)
  )
}

export function isMacAppStoreBuild(ctx?: DistributionContext): boolean {
  const { env } = resolveContext(ctx)
  if (typeof __FERRY_MAS_BUILD__ === 'boolean') return __FERRY_MAS_BUILD__ || isMacAppStoreInstall(ctx)
  return env['FERRY_DISTRIBUTION'] === 'mas' || isMacAppStoreInstall(ctx)
}

export function storeName(ctx?: DistributionContext): string {
  const channel = packageManagerChannel(ctx)
  if (channel === 'homebrew') return 'Homebrew'
  if (channel === 'flathub') return 'Flathub'
  if (channel === 'snap') return 'Snap'
  if (channel === 'linux-package') return 'your system package manager'
  const { platform } = resolveContext(ctx)
  return platform === 'darwin' ? 'the Mac App Store' : 'the Microsoft Store'
}
