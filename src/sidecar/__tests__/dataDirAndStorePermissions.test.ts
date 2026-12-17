import { describe, it, expect } from 'vitest'
import { mkdtempSync, statSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { defaultFerryDataDir } from '../wsExtension'
import { enforcePosixPrivatePermissions } from '../../main/host/storeHelpers'

describe('Linux data dir and POSIX store permissions', () => {
  it('prefers FERRY_DATA_DIR and aligns Linux default to XDG_DATA_HOME/ferry', () => {
    expect(defaultFerryDataDir('linux', { FERRY_DATA_DIR: '/custom/ferry' })).toBe('/custom/ferry')
    expect(defaultFerryDataDir('linux', { XDG_DATA_HOME: '/xdg/data', HOME: '/home/u' })).toBe(
      join('/xdg/data', 'ferry')
    )
    expect(defaultFerryDataDir('linux', { HOME: '/home/u' })).toBe(join('/home/u', '.local', 'share', 'ferry'))
    expect(defaultFerryDataDir('darwin', { HOME: '/Users/u' })).toBe(
      join('/Users/u', 'Library', 'Application Support', 'Ferry')
    )
  })

  it('sets 0o600 permissions on POSIX config files', () => {
    if (process.platform === 'win32') return
    const dir = mkdtempSync(join(tmpdir(), 'ferry-perm-'))
    try {
      const file = join(dir, 'config.json')
      writeFileSync(file, '{}', { mode: 0o644 })
      enforcePosixPrivatePermissions(file)
      expect(statSync(file).mode & 0o777).toBe(0o600)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
