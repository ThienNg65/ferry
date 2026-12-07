# Prompt: implement the Paddle sandbox pricing plan

Paste everything below the line into a new session opened in `C:\toys\ferry-dev\ferry`, with `C:\toys\ferry-dev\ferry-website` added as a working directory.

---

Implement `docs/superpowers/plans/2026-12-05-paddle-sandbox-pricing.md` task by task, using `superpowers:executing-plans` (native execution: you implement every task, then one fresh reviewer checks the whole result). The spec is `docs/superpowers/specs/2026-12-05-paddle-sandbox-pricing-design.md`. Read both in full, plus `CLAUDE.md`, before editing. Where the plan, spec and code disagree, trust the code, then the spec, and tell me.

## Skills to load

The Ferry plugin (`ferry@ferry`) is installed in Claude Code:

- Tasks 1–4 (website): load `ferry:ferry-pricing-section` first.
- Tasks 5–6 (Worker config, runbook): load `ferry:ferry-sandbox-checklist`; check support commands against `ferry:ferry-license-support`.
- Task 3, Step 1: check the Paddle.js names (`Paddle.Environment.set`, `Paddle.Initialize`, `Paddle.Checkout.open`, `Paddle.PricePreview`, `checkout.completed`) against Paddle's docs. Use Paddle's plugin or docs MCP if it is connected; otherwise their public docs.

## Where things go

- Tasks 1–4: `ferry-website`, new branch `pricing-sandbox` cut from **`main`** (not `feat/redesign-tasteskill`). Leave the untracked `.taste-skill/` alone.
- Tasks 5–6: `ferry`, branch `phase1-finish`.
- One commit per task, Conventional Commits, **no AI attribution** of any kind. Don't push either repo without asking me.

## Rules that bite

- Production must not change: with no `NUXT_PUBLIC_PADDLE_*` vars, the generated home page has no `id="pricing"` and no `cdn.paddle.com` (Task 4, Step 2 proves it).
- No Worker code changes: `workers/license-api/src/**` stays untouched. Only append `[env.sandbox]` to `wrangler.toml`.
- No new dependencies. On this machine always pass `--registry=https://registry.npmjs.org` to `npm install` and to `npx` downloads (`wrangler@4`).
- Run `node` and `npx` from PowerShell. The Bash tool's `node` prints nothing here.
- The ferry repo forbids code comments in new code (`CLAUDE.md`).
- Card copy is fixed by the spec's §5.3 Copy table: put it word for word in `app/data/pricing-cards.ts`. Layout follows the ChatGPT upgrade-card pattern in Ferry's own colours, no copied brand assets.
- Never enter, print or ask for tokens, secrets, keys or card data. Owner-only values appear as `<placeholders>`. Task 4's browser check uses dummy values only.
- If a task changes a fact a skill states, update that `agent-plugin/skills/*/SKILL.md` in the same commit and run `npx vitest run agent-plugin/install.test.mjs`. Then tell me, so I can re-run `node agent-plugin/install.mjs --target antigravity`.

## Verify before you report done

Website (`ferry-website`):
```powershell
npx vitest run
npx nuxi typecheck
npm run generate   # flag off: 0 matches for id="pricing" and cdn.paddle.com in .output/public
```

Ferry (`ferry`):
```powershell
npx vitest run workers/license-api
npm run typecheck:worker
npx --registry=https://registry.npmjs.org wrangler@4 deploy --env sandbox --dry-run --outdir $env:TEMP\wrangler-dry
```

## Report back

Per task: what changed, which tests were added, and anything in the plan you couldn't do or found wrong (including Paddle.js renames). Then list the owner steps I still have to run, in runbook order: Paddle sandbox setup, Cloudflare KV and secrets, Vercel Preview env vars, and the sandbox Ferry build.
