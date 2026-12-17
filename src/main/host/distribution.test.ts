import { afterEach, describe, expect, it } from 'vitest'
import {
  isMacAppStoreBuild,
  isPackageManaged,
  isStoreManaged,
  packageManagerChannel,
  storeName
} from './distribution'

describe('isStoreManaged', () => {
  const prev = { dist: process.env['FERRY_DISTRIBUTION'], store: process.env['FERRY_STORE_BUILD'] }
  afterEach(() => {
    for (const [key, value] of [
      ['FERRY_DISTRIBUTION', prev.dist],
      ['FERRY_STORE_BUILD', prev.store]
    ] as const) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  it('is false for a plain dev/direct install', () => {
    delete process.env['FERRY_DISTRIBUTION']
    delete process.env['FERRY_STORE_BUILD']
    expect(isStoreManaged({ platform: 'linux', execPath: '/usr/local/bin/node', env: {}, pathExists: () => false })).toBe(
      false
    )
  })

  it('is true when FERRY_DISTRIBUTION=mas', () => {
    process.env['FERRY_DISTRIBUTION'] = 'mas'
    expect(isStoreManaged()).toBe(true)
  })

  it('is true for WindowsApps MSIX installs', () => {
    expect(
      isStoreManaged({
        platform: 'win32',
        execPath: 'C:\\Program Files\\WindowsApps\\Ferry\\node.exe',
        env: {},
        pathExists: () => false
      })
    ).toBe(true)
  })

  it('is true for macOS bundles carrying _MASReceipt/receipt', () => {
    expect(
      isStoreManaged({
        platform: 'darwin',
        execPath: '/Applications/Ferry.app/Contents/Resources/node',
        env: {},
        pathExists: (p) => p === '/Applications/Ferry.app/Contents/_MASReceipt/receipt'
      })
    ).toBe(true)
  })
})

describe('isMacAppStoreBuild', () => {
  const prev = { dist: process.env['FERRY_DISTRIBUTION'], store: process.env['FERRY_STORE_BUILD'] }
  afterEach(() => {
    for (const [key, value] of [
      ['FERRY_DISTRIBUTION', prev.dist],
      ['FERRY_STORE_BUILD', prev.store]
    ] as const) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  it('is false when FERRY_STORE_BUILD=1 (MSIX) without MAS signal', () => {
    delete process.env['FERRY_DISTRIBUTION']
    process.env['FERRY_STORE_BUILD'] = '1'
    expect(isStoreManaged()).toBe(true)
    expect(isMacAppStoreBuild()).toBe(false)
  })
})

describe('isPackageManaged and storeName', () => {
  it('detects Apple Silicon and Intel Homebrew installs without triggering MAS or store flags', () => {
    for (const caskPath of ['/opt/homebrew/Caskroom/ferry', '/usr/local/Caskroom/ferry']) {
      const ctx = {
        platform: 'darwin' as const,
        execPath: '/Applications/Ferry.app/Contents/Resources/node',
        env: {},
        pathExists: (p: string) => p === caskPath
      }
      expect(packageManagerChannel(ctx)).toBe('homebrew')
      expect(isPackageManaged(ctx)).toBe(true)
      expect(storeName(ctx)).toBe('Homebrew')
      expect(isMacAppStoreBuild(ctx)).toBe(false)
      expect(isStoreManaged(ctx)).toBe(false)
    }
  })

  it('detects Flatpak via /.flatpak-info or FLATPAK_ID without triggering MAS or store flags', () => {
    const byInfo = {
      platform: 'linux' as const,
      execPath: '/app/lib/ferry/node',
      env: {},
      pathExists: (p: string) => p === '/.flatpak-info'
    }
    expect(packageManagerChannel(byInfo)).toBe('flathub')
    expect(isPackageManaged(byInfo)).toBe(true)
    expect(storeName(byInfo)).toBe('Flathub')
    expect(isMacAppStoreBuild(byInfo)).toBe(false)
    expect(isStoreManaged(byInfo)).toBe(false)

    const byEnv = {
      platform: 'linux' as const,
      execPath: '/app/lib/ferry/node',
      env: { FLATPAK_ID: 'com.ferryssh.Ferry' },
      pathExists: () => false
    }
    expect(packageManagerChannel(byEnv)).toBe('flathub')
    expect(isPackageManaged(byEnv)).toBe(true)
    expect(storeName(byEnv)).toBe('Flathub')
  })

  it('detects Snap via SNAP env without triggering MAS or store flags', () => {
    const ctx = {
      platform: 'linux' as const,
      execPath: '/snap/ferry/current/node',
      env: { SNAP: '/snap/ferry/1' },
      pathExists: () => false
    }
    expect(packageManagerChannel(ctx)).toBe('snap')
    expect(isPackageManaged(ctx)).toBe(true)
    expect(storeName(ctx)).toBe('Snap')
    expect(isMacAppStoreBuild(ctx)).toBe(false)
    expect(isStoreManaged(ctx)).toBe(false)
  })

  it('detects .deb/.rpm installs via /usr/lib/ferry/.packaged without triggering MAS or store flags', () => {
    const ctx = {
      platform: 'linux' as const,
      execPath: '/usr/lib/ferry/bin/node',
      env: {},
      pathExists: (p: string) => p === '/usr/lib/ferry/.packaged'
    }
    expect(packageManagerChannel(ctx)).toBe('linux-package')
    expect(isPackageManaged(ctx)).toBe(true)
    expect(storeName(ctx)).toBe('your system package manager')
    expect(isMacAppStoreBuild(ctx)).toBe(false)
    expect(isStoreManaged(ctx)).toBe(false)
  })

  it('does not treat a portable Linux tarball as package-managed when /usr/lib/ferry/.packaged exists on the host', () => {
    const portable = {
      platform: 'linux' as const,
      execPath: '/home/user/ferry/lib/ferry/bin/node',
      env: {},
      pathExists: (p: string) => p === '/usr/lib/ferry/.packaged'
    }
    expect(isPackageManaged(portable)).toBe(false)
    expect(packageManagerChannel(portable)).toBeNull()
  })

  it('returns false for direct macOS, Linux, and Windows installs', () => {
    const directMac = {
      platform: 'darwin' as const,
      execPath: '/Applications/Ferry.app/Contents/Resources/node',
      env: {},
      pathExists: () => false
    }
    expect(isPackageManaged(directMac)).toBe(false)
    expect(isMacAppStoreBuild(directMac)).toBe(false)
    expect(storeName(directMac)).toBe('the Mac App Store')

    const directLinux = {
      platform: 'linux' as const,
      execPath: '/home/user/ferry/node',
      env: {},
      pathExists: () => false
    }
    expect(isPackageManaged(directLinux)).toBe(false)
    expect(storeName(directLinux)).toBe('the Microsoft Store')
  })

  it('prefers Mac App Store over Homebrew when a MAS receipt is present', () => {
    const masWithBrewOnHost = {
      platform: 'darwin' as const,
      execPath: '/Applications/Ferry.app/Contents/Resources/node',
      env: {},
      pathExists: (p: string) =>
        p === '/Applications/Ferry.app/Contents/_MASReceipt/receipt' || p === '/opt/homebrew/Caskroom/ferry'
    }
    expect(isMacAppStoreBuild(masWithBrewOnHost)).toBe(true)
    expect(isPackageManaged(masWithBrewOnHost)).toBe(false)
    expect(storeName(masWithBrewOnHost)).toBe('the Mac App Store')
  })

  it('does not treat a standalone macOS binary outside /Applications/Ferry.app as Homebrew even if Caskroom exists', () => {
    const standalone = {
      platform: 'darwin' as const,
      execPath: '/tmp/Ferry.app/Contents/Resources/node',
      env: {},
      pathExists: (p: string) => p === '/opt/homebrew/Caskroom/ferry'
    }
    expect(isPackageManaged(standalone)).toBe(false)
    expect(packageManagerChannel(standalone)).toBeNull()
  })
})
