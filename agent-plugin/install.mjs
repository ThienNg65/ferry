import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

export const TARGETS = { codex: ['.agents', 'skills'], antigravity: ['.gemini', 'config', 'skills'] }

export function installSkills({ skillsDir, home, targets, dryRun }) {
  const unknown = targets.filter((t) => !(t in TARGETS))
  if (unknown.length) throw new Error(`unknown target: ${unknown.join(', ')}`)
  const skills = readdirSync(skillsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name.startsWith('ferry-'))
    .map((d) => d.name)
  const result = []
  for (const target of targets) {
    const root = join(home, ...TARGETS[target])
    for (const skill of skills) {
      const dest = join(root, skill)
      if (!dryRun) {
        mkdirSync(root, { recursive: true })
        rmSync(dest, { recursive: true, force: true })
        cpSync(join(skillsDir, skill), dest, { recursive: true })
      }
      result.push({ target, dest, skill })
    }
  }
  return result
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const usage = 'Usage: node agent-plugin/install.mjs [--target codex|antigravity] [--dry-run]'
  const { values } = parseArgs({ options: { target: { type: 'string' }, 'dry-run': { type: 'boolean', default: false } } })
  const targets = values.target ? [values.target] : Object.keys(TARGETS)
  try {
    const result = installSkills({
      skillsDir: join(dirname(fileURLToPath(import.meta.url)), 'skills'),
      home: homedir(),
      targets,
      dryRun: values['dry-run']
    })
    for (const r of result) console.log(`${values['dry-run'] ? 'would copy' : 'copied'} ${r.skill} -> ${r.dest}`)
  } catch (e) {
    console.error(e.message)
    console.error(usage)
    process.exit(2)
  }
}
