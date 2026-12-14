# Ferry Agent Plugin: Design

**Date:** 2026-12-05
**Repo:** `ferry` (source of truth), used from `ferry` and `ferry-website`
**Builds on:** [2026-12-05-paddle-sandbox-pricing-design.md](2026-12-05-paddle-sandbox-pricing-design.md), [2026-12-04-monetization-phase1-flows.md](2026-12-04-monetization-phase1-flows.md)

## 1. Intent

Package Ferry's Paddle and licensing knowledge as agent skills that Claude Code, Codex and Antigravity can all use, in both the `ferry` and `ferry-website` repos. Three jobs:

1. Run the Paddle sandbox end-to-end checklist.
2. Build the website `#pricing` section.
3. Day-to-day license support: resend a key, reset devices, mint an offline token.

## 2. Goals, non-goals, anti-goals

**Goals**
- One copy of each skill, in `ferry/agent-plugin/skills/<name>/SKILL.md`.
- Claude Code installs it as a plugin from a local marketplace in this repo.
- Codex and Antigravity get the same skills, copied into their user-level skills folders by `agent-plugin/install.mjs`.

**Non-goals**
- Generic Paddle knowledge (checkout, webhooks, sandbox cards). Paddle's official plugin `paddle@claude-community` and its skills cover that; our skills point at it.
- MCP server config. The Paddle sandbox/live MCP servers come with Paddle's plugin; our skills use them when connected.
- Slash commands, agents, hooks.

**Anti-goals**
- An agent reads, types, stores or echoes `ADMIN_API_SECRET`, `LICENSE_PRIVATE_KEY`, Paddle API keys or any other secret. Every step that needs one is handed to the human.
- A support skill runs against the production Worker by default. The API URL is always stated explicitly, and production writes need the human's yes.
- The installer edits an agent's config files or overwrites skills that are not ours.

## 3. Constraints

- Agent Skills format: a folder per skill with `SKILL.md` (YAML frontmatter `name`, `description`, then Markdown). All three agents read this format; only the folders differ.
- The pricing section lives in `ferry-website`, so repo-level skill folders in `ferry` alone would not reach it. That is why the skills are installed per user.
- Support scripts already exist: `workers/license-api/scripts/reset-devices.mjs` (`--reset`, `--max-devices`, `--resend-key`, admin endpoint `/admin/reset-devices`) and `mint-offline-token.mjs` (private key from env or stdin only). Public `/license/resend` always returns a generic reply.
- Windows is the main dev OS; the installer is plain Node (no symlinks, no shell scripts).
- `CLAUDE.md` rule: no code comments in new code.

## 4. Approaches

| Approach | Trade-off | Decision |
|---|---|---|
| **A. One source in `ferry`, installed per user** | Works in both repos and all three agents; re-run the installer after editing a skill. | **Picked by the owner.** |
| B. Copies in each repo's `.claude/`, `.agents/`, `.agent/` | No install step, but six copies drift. | Rejected. |
| C. Separate `ferry-agent-kit` repo | Clean ownership, but another repo to keep in step with the Worker. | Rejected. |

## 5. Design

### 5.1 Layout

```
.claude-plugin/marketplace.json          marketplace "ferry", one plugin, source ./agent-plugin
agent-plugin/
  .claude-plugin/plugin.json             name "ferry", version, description
  skills/
    ferry-sandbox-checklist/SKILL.md
    ferry-pricing-section/SKILL.md
    ferry-license-support/SKILL.md
  install.mjs                            copies skills/ to Codex and Antigravity user folders
  install.test.mjs                       self-check for install.mjs
  README.md                              install steps for each agent
```

### 5.2 Install

- **Claude Code:** `claude plugin marketplace add C:\toys\ferry-dev\ferry` then `claude plugin install ferry@ferry` (or the `/plugin` equivalents).
- **Codex and Antigravity:** `node agent-plugin/install.mjs`. It copies each `skills/<name>/` folder into the agent's user-level skills folder (exact folders recorded in §5.4 once confirmed). It only writes folders whose name starts with `ferry-`, replaces an earlier copy of the same folder, and prints what it wrote. `--dry-run` prints without writing. `--target codex|antigravity` limits it to one agent.

### 5.3 Skills

Each skill is short, cites real file paths, and ends with a "never" list for secrets.

- **ferry-sandbox-checklist.** Follows the sandbox design §5.5 runbook in order: Paddle sandbox setup (owner), sandbox Worker (`[env.sandbox]`, `wrangler secret put ... --env sandbox` run by the owner, `wrangler deploy --env sandbox`, `GET /health`), Vercel preview env vars (owner), the Ferry sandbox build with `FERRY_LICENSE_API_URL`, `FERRY_LICENSE_PUBLIC_KEY` and a throwaway `APPDATA`, then each checklist item with its expected result. The agent keeps a pass/fail log and stops at every owner-only step.
- **ferry-pricing-section.** For work in `ferry-website`: the flag rule (hidden, and Paddle.js not loaded, unless every `NUXT_PUBLIC_PADDLE_*` and `NUXT_PUBLIC_LICENSE_API_URL` value is set), `PricingSection` with `id="pricing"` after `CompareTable`, cards from `pricing-feature-matrix.json`, price preview with static fallback, seat stepper 1 to 50, sandbox banner, resend form with the generic reply and 429 text, the site's design system, and the required unit tests. Points to the sandbox design §5.3 as the full spec.
- **ferry-license-support.** Decision table from customer request to action: lost key (website resend form or `/license/resend`; or admin `--resend-key`), dead PC or too many devices (`--reset`), seat change or partial refund (`--max-devices N`), corporate proxy (`mint-offline-token.mjs` with the machine hash from Settings > License). Commands are given with `--api` set explicitly; the human runs any command that needs a secret in their own terminal, or sets the env var themselves before asking the agent to run it. Production writes require the human's yes.

### 5.4 Agent folders

Checked against the official docs on 2026-12-05 (`~` = `%USERPROFILE%` on Windows; neither vendor documents a Windows-specific path):

| Agent | Folder `install.mjs` writes | Source |
|---|---|---|
| Codex | `~/.agents/skills/<name>/` | learn.chatgpt.com/docs/build-skills (`name` and `description` required) |
| Antigravity | `~/.gemini/config/skills/<name>/` (shared by App, IDE, CLI) | antigravity.google/docs/skills.md (`description` required, `name` optional) |
| Claude Code | none: plugin cache, via marketplace | code.claude.com/docs/en/plugin-marketplaces |

Both Codex and Antigravity also read a repo's `.agents/skills/`, but only up to the Git repo root, so a shared folder above `ferry` and `ferry-website` would not be found. That confirms the per-user install.

Claude Code: `plugin.json` needs only `name` (we add `version`, `description`, `author` so `claude plugin validate` is clean). `marketplace.json` needs `name`, `owner.name`, `plugins[]` with `name` and `source: "./agent-plugin"`. Skills load as `/ferry:<skill>`. Every `SKILL.md` carries both `name` and `description` so it suits all three.

Known risk: community reports of Codex desktop and Antigravity sometimes not discovering global skills. Verification checks each agent lists the skills; if one doesn't, the fallback is a repo-level `.agents/skills/` copy for that repo.

## 6. Left to the builder

- Exact skill wording within the facts above.
- Whether `install.mjs` detects an agent as absent (folder missing) and skips it, or creates the folder.
