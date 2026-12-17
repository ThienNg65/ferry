import { describe, expect, it } from 'vitest'
import { isFullscreenToggleEvent } from '../shortcuts'

describe('cross-platform fullscreen shortcut', () => {
  it('supports Ctrl+Cmd+F on macOS and F11 on all platforms', () => {
    expect(
      isFullscreenToggleEvent({ key: 'F11', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }, false)
    ).toBe(true)
    expect(
      isFullscreenToggleEvent({ key: 'f', ctrlKey: true, metaKey: true, altKey: false, shiftKey: false }, true)
    ).toBe(true)
    expect(
      isFullscreenToggleEvent({ key: 'f', ctrlKey: true, metaKey: true, altKey: false, shiftKey: false }, false)
    ).toBe(false)
  })
})
