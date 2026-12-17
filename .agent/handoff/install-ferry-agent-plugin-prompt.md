# Prompt: install and verify the Ferry agent plugin (Claude Code + Antigravity)

Paste everything below the line into a new Sonnet session opened in `C:\toys\ferry-dev\ferry`.

---

Install the Ferry agent plugin into **Claude Code** and **Antigravity** on this machine and check that both agents see its three skills. Leave Codex out entirely.

## What already exists (do not rebuild it)

The plugin is built and committed on branch `phase1-finish` (commits 03a4cf8, 323d4c2, 2832861):

- `.claude-plugin/marketplace.json` is a local marketplace named `ferry` with one plugin, `ferry`, whose source is `./agent-plugin`.
- `agent-plugin/.claude-plugin/plugin.json` is the plugin manifest.
- `agent-plugin/skills/` holds `ferry-sandbox-checklist`, `ferry-pricing-section` and `ferry-license-support`, each with a `SKILL.md` whose frontmatter has `name` and `description`.
- `agent-plugin/install.mjs` copies the `ferry-*` skill folders to user-level skill folders. `--target antigravity` writes only to `~/.gemini/config/skills/`, and `--dry-run` prints without writing.
- `agent-plugin/README.md` has the install commands.
- The design is in `docs/superpowers/specs/2026-12-05-ferry-agent-plugin-design.md`, §5.4 in particular.

## Steps

Use PowerShell for every `node` and `claude` command. The Bash tool's `node` wrapper prints nothing in this environment.

1. Run `claude plugin validate .` and `claude plugin validate ./agent-plugin`. Both should pass; a missing-icon warning is expected.
2. Claude Code:
   - `claude plugin marketplace add C:\toys\ferry-dev\ferry`
   - `claude plugin install ferry@ferry`
   - `claude plugin list` should show `ferry` as installed and enabled.
   - Run `claude -p "List the skills you have whose names start with ferry: give only their names"` in PowerShell. Expected: the three skill names, possibly shown as `ferry:<skill>`.
3. Antigravity:
   - `node agent-plugin/install.mjs --target antigravity --dry-run` should print 3 lines, all ending under `C:\Users\<user>\.gemini\config\skills\`.
   - `node agent-plugin/install.mjs --target antigravity` installs them.
   - Confirm that `~\.gemini\config\skills\ferry-*\SKILL.md` exist, and that each starts with `---` followed by the `name:` and `description:` lines.
   - Antigravity is a GUI app. If an Antigravity CLI is on PATH (look for one with `Get-Command *antigravity*, agy -ErrorAction SilentlyContinue`), use it to list skills. Otherwise ask the user to open Antigravity, start a new agent chat, and ask it "which ferry skills do you have?". Wait for their answer.
4. If Antigravity doesn't list the skills, try these in order and stop at the first that works:
   1. Check the line endings. If the frontmatter is CRLF, report it and ask before changing anything.
   2. Copy the same three folders to the legacy global path `~\.gemini\antigravity\skills\` and have the user check again.
   3. As a last resort, a repo-level `.agents/skills/` copy. Do not create or commit one without the user's yes, because it would duplicate the source.

## Rules

- Don't run `install.mjs` without `--target antigravity`: Codex is out of scope.
- Don't hand-edit any agent config file (`~/.claude/settings.json`, `~/.gemini/...` config). Only the commands above may write to them.
- Don't change files in `agent-plugin/` or `.claude-plugin/`. If you find a real defect, report it with the evidence and stop.
- Don't commit or push. Another session is committing to `phase1-finish` at the same time.
- No secrets are involved. If anything asks for a key or token, stop and tell the user.

## Report back

- Claude Code: the `claude plugin list` line and the three skill names it reported.
- Antigravity: the installed folder paths, and whether the agent listed the skills (with the user's own words if they checked in the GUI).
- Anything that failed, the fallback you tried, and what's left.
