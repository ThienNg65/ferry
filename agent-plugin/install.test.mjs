import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installSkills } from './install.mjs'

let home
let skillsDir

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ferry-home-'))
  skillsDir = mkdtempSync(join(tmpdir(), 'ferry-skills-'))
  for (const name of ['ferry-a', 'other']) {
    mkdirSync(join(skillsDir, name))
    writeFileSync(join(skillsDir, name, 'SKILL.md'), `---\nname: ${name}\n---\n`)
  }
})

const codex = (...p) => join(home, '.agents', 'skills', ...p)
const antigravity = (...p) => join(home, '.gemini', 'config', 'skills', ...p)

describe('installSkills', () => {
  it('copies ferry skills to both targets', () => {
    const result = installSkills({ skillsDir, home, targets: ['codex', 'antigravity'], dryRun: false })
    expect(result.filter((r) => r.skill === 'ferry-a')).toHaveLength(2)
    expect(existsSync(codex('ferry-a', 'SKILL.md'))).toBe(true)
    expect(existsSync(antigravity('ferry-a', 'SKILL.md'))).toBe(true)
    expect(existsSync(codex('other'))).toBe(false)
  })

  it('replaces an earlier copy', () => {
    mkdirSync(codex('ferry-a'), { recursive: true })
    writeFileSync(codex('ferry-a', 'stale.md'), 'old')
    installSkills({ skillsDir, home, targets: ['codex'], dryRun: false })
    expect(existsSync(codex('ferry-a', 'stale.md'))).toBe(false)
    expect(existsSync(codex('ferry-a', 'SKILL.md'))).toBe(true)
  })

  it('leaves foreign skills alone', () => {
    mkdirSync(codex('mine'), { recursive: true })
    writeFileSync(codex('mine', 'SKILL.md'), 'mine')
    installSkills({ skillsDir, home, targets: ['codex'], dryRun: false })
    expect(existsSync(codex('mine', 'SKILL.md'))).toBe(true)
  })

  it('dry run writes nothing', () => {
    const result = installSkills({ skillsDir, home, targets: ['codex', 'antigravity'], dryRun: true })
    expect(result).toHaveLength(2)
    expect(existsSync(join(home, '.agents'))).toBe(false)
  })

  it('limits to one target', () => {
    installSkills({ skillsDir, home, targets: ['codex'], dryRun: false })
    expect(existsSync(join(home, '.gemini'))).toBe(false)
  })

  it('rejects unknown target', () => {
    expect(() => installSkills({ skillsDir, home, targets: ['cursor'], dryRun: false })).toThrow(/unknown target/)
    expect(existsSync(join(home, '.agents'))).toBe(false)
  })
})
