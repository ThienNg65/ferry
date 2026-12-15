import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_WEBGL_POOL_SIZE, TerminalWebglPool, type DisposableWebglAddon } from './terminalWebglPool'

function makeAddon() {
  let lossCb: (() => void) | null = null
  const dispose = vi.fn()
  const addon: DisposableWebglAddon = {
    dispose,
    onContextLoss(cb) {
      lossCb = cb
    }
  }
  return {
    addon,
    dispose,
    triggerLoss: () => lossCb?.()
  }
}

describe('TerminalWebglPool', () => {
  it('defaults to K = 4 and evicts LRU entries when capacity is exceeded', () => {
    expect(DEFAULT_WEBGL_POOL_SIZE).toBe(4)
    const pool = new TerminalWebglPool()
    const addons = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, ...makeAddon() }))

    for (const item of addons.slice(0, 4)) {
      expect(pool.activate(item.id, () => item.addon)).toBe(true)
    }
    expect(pool.size()).toBe(4)
    expect(pool.activeIds()).toEqual(['a', 'b', 'c', 'd'])

    pool.activate('a', () => addons[0].addon)
    expect(pool.activeIds()).toEqual(['b', 'c', 'd', 'a'])

    pool.activate('e', () => addons[4].addon)
    expect(addons[1].dispose).toHaveBeenCalledTimes(1)
    expect(pool.has('b')).toBe(false)
    expect(pool.activeIds()).toEqual(['c', 'd', 'a', 'e'])
  })

  it('removes and disposes entry when WebGL context is lost', () => {
    const pool = new TerminalWebglPool(4)
    const a = makeAddon()
    pool.activate('s1', () => a.addon)
    expect(pool.has('s1')).toBe(true)

    a.triggerLoss()
    expect(pool.has('s1')).toBe(false)
    expect(a.dispose).toHaveBeenCalledTimes(1)
  })

  it('releases individual sessions and disposes all on teardown', () => {
    const pool = new TerminalWebglPool(4)
    const a = makeAddon()
    const b = makeAddon()
    pool.activate('s1', () => a.addon)
    pool.activate('s2', () => b.addon)

    pool.release('s1')
    expect(a.dispose).toHaveBeenCalledTimes(1)
    expect(pool.has('s1')).toBe(false)

    pool.disposeAll()
    expect(b.dispose).toHaveBeenCalledTimes(1)
    expect(pool.size()).toBe(0)
  })
})
