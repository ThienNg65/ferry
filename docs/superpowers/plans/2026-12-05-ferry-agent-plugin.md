# Ferry Agent Plugin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship three Ferry skills (sandbox checklist, pricing section, license support) as a Claude Code plugin plus a Node installer that copies them to Codex and Antigravity.

**Architecture:** One source folder `agent-plugin/skills/`. Claude Code loads it through a repo-root local marketplace. `agent-plugin/install.mjs` copies `ferry-*` skill folders into `~/.agents/skills` (Codex) and `~/.gemini/config/skills` (Antigravity).

**Tech Stack:** Markdown skills (Agent Skills `SKILL.md`), Node >=24 ESM (`node:fs`, `node:path`, `node:os`, `node:util` `parseArgs`), Vitest.

**Spec:** [docs/superpowers/specs/2026-12-05-ferry-agent-plugin-design.md](../specs/2026-12-05-ferry-agent-plugin-design.md)

## Global Constraints

- Plugin name `ferry`, marketplace name `ferry`, entry `source: "./agent-plugin"`.
- Skill folder names: `ferry-sandbox-checklist`, `ferry-pricing-section`, `ferry-license-support`. Each `SKILL.md` frontmatter has `name` (= folder name) and `description`.
- Installer writes only folders whose name starts with `ferry-`; never edits agent config files.
- No secrets in any file; skills hand every secret step to the human.
- No code comments in new code (CLAUDE.md).
- Conventional Commits, no AI attribution.

## Review Focus

- Target folder missing (agent not installed): installer creates it and still copies. Test in Task 1.
- Re-running the installer after a skill was edited or a file removed: the old copy is replaced, not merged. Test in Task 1.
- A non-`ferry-*` skill already in the target folder: left untouched. Test in Task 1.
- `--dry-run`: nothing written. Test in Task 1.
- Unknown `--target` value: exits non-zero with usage, writes nothing. Test in Task 1.

---

### Task 1: Installer

**Files:**
- Create: `agent-plugin/install.mjs`
- Test: `agent-plugin/install.test.mjs` (Vitest collects it via `npm test`)

**Interfaces:**
- Produces: `export const TARGETS = { codex: ['.agents', 'skills'], antigravity: ['.gemini', 'config', 'skills'] }`; `export function installSkills({ skillsDir: string, home: string, targets: string[], dryRun: boolean }): { target: string, dest: string, skill: string }[]`. CLI: `node agent-plugin/install.mjs [--target codex|antigravity] [--dry-run]`, home = `os.homedir()`, skillsDir = `<script dir>/skills`, prints one line per copy.

- [ ] **Step 1: Write failing tests** using a temp dir (`fs.mkdtempSync(os.tmpdir())`) as `home` and a temp `skillsDir` holding `ferry-a/SKILL.md` and `other/SKILL.md`:
  - `copies ferry skills to both targets`: result has 2 entries for `ferry-a`; `home/.agents/skills/ferry-a/SKILL.md` and `home/.gemini/config/skills/ferry-a/SKILL.md` exist; `other` is not copied.
  - `replaces an earlier copy`: pre-create `home/.agents/skills/ferry-a/stale.md`; after install it is gone.
  - `leaves foreign skills alone`: pre-create `home/.agents/skills/mine/SKILL.md`; still exists after install.
  - `dry run writes nothing`: `dryRun: true` returns entries but `home/.agents` does not exist.
  - `limits to one target`: `targets: ['codex']` → no `home/.gemini`.
  - `rejects unknown target`: `installSkills({... targets: ['cursor']})` throws `/unknown target/`.
- [ ] **Step 2:** `npx vitest run agent-plugin/install.test.mjs` → FAIL (module missing).
- [ ] **Step 3: Implement** with `fs.rmSync(dest, { recursive: true, force: true })` then `fs.cpSync(src, dest, { recursive: true })`; CLI block runs only when `import.meta.url === pathToFileURL(process.argv[1]).href`; unknown target → print usage, `process.exit(2)`.
- [ ] **Step 4:** `npx vitest run agent-plugin/install.test.mjs` → 6 passed.
- [ ] **Step 5:** `git commit -m "feat: add agent skill installer for Codex and Antigravity"`

### Task 2: Plugin manifests and skills

**Files:**
- Create: `.claude-plugin/marketplace.json`, `agent-plugin/.claude-plugin/plugin.json`, `agent-plugin/skills/{ferry-sandbox-checklist,ferry-pricing-section,ferry-license-support}/SKILL.md`, `agent-plugin/README.md`

**Interfaces:** consumes Task 1's CLI for README install steps.

- [ ] **Step 1:** `marketplace.json`: `{ name: "ferry", owner: { name: "Ferry" }, plugins: [{ name: "ferry", source: "./agent-plugin", description }] }`. `plugin.json`: `name "ferry"`, `version "0.1.0"`, `description`, `author: { name: "Ferry" }`.
- [ ] **Step 2:** Write the three skills with content per spec §5.3. Descriptions say when to trigger (e.g. license support: "resend a Ferry license key, reset devices, change max devices, mint an offline activation token, customer lost key or changed PC"). Each ends with a "Never" list (never read/type/echo `ADMIN_API_SECRET`, `LICENSE_PRIVATE_KEY`, Paddle keys; never hit production without the human's yes). File paths cited must exist (`workers/license-api/scripts/*.mjs`, `workers/license-api/wrangler.toml`, the two spec files, `ferry-website/app/pages/index.vue`, `ferry-website/DESIGN.md`).
- [ ] **Step 3:** README: Claude Code (`claude plugin marketplace add <repo path>`, `claude plugin install ferry@ferry`, update with `claude plugin marketplace update ferry`), Codex/Antigravity (`node agent-plugin/install.mjs`, re-run after edits), plus "install Paddle's plugin for generic Paddle skills and MCP".
- [ ] **Step 4:** `claude plugin validate .` → no errors.
- [ ] **Step 5:** `git commit -m "feat: add Ferry agent plugin with sandbox, pricing and license support skills"`

### Task 3: Verify in each agent

- [ ] **Step 1:** `node agent-plugin/install.mjs --dry-run` → lists 6 copies (3 skills × 2 targets) under `%USERPROFILE%`.
- [ ] **Step 2 (needs user's yes, writes to their home folder and Claude config):** run the installer for real; `claude plugin marketplace add .`; `claude plugin install ferry@ferry`; `claude plugin list` shows `ferry`.
- [ ] **Step 3:** Ask the user to open Codex and Antigravity and confirm the three skills are listed. Record result; if one is missing, note the repo-level `.agents/skills` fallback.
- [ ] **Step 4:** `npm test` → all green.
