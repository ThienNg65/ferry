import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { shouldSkipLaunch } from './macos-smoke-options.mjs'

const app = '/tmp/Ferry.app'
const profilePath = join(app, 'Contents', 'embedded.provisionprofile')

describe('shouldSkipLaunch', () => {
  it('skips launch when --skip-launch is explicitly provided', () => {
    const fileExists = vi.fn(() => false)

    expect(shouldSkipLaunch(['--skip-launch'], app, fileExists)).toBe(true)
    expect(fileExists).not.toHaveBeenCalled()
  })

  it('automatically skips launch when a Mac App Store provisioning profile is embedded', () => {
    const fileExists = vi.fn((path) => path === profilePath)

    expect(shouldSkipLaunch([], app, fileExists)).toBe(true)
    expect(fileExists).toHaveBeenCalledWith(profilePath)
  })

  it('keeps the launch self-test enabled for an unsigned build without a provisioning profile', () => {
    const fileExists = vi.fn(() => false)

    expect(shouldSkipLaunch([], app, fileExists)).toBe(false)
    expect(fileExists).toHaveBeenCalledWith(profilePath)
  })
})
