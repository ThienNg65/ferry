# Paddle Sandbox Pricing: End-to-End Test Design

**Date:** 2026-12-05
**Repos:** `ferry` (Worker, app build) and `ferry-website` (pricing section)
**Builds on:** [2026-12-03-monetization-phase1-design.md](2026-12-03-monetization-phase1-design.md), [2026-12-04-monetization-phase1-flows.md](2026-12-04-monetization-phase1-flows.md), [2026-12-04-pricing-feature-matrix.md](2026-12-04-pricing-feature-matrix.md), [pricing-feature-matrix.json](pricing-feature-matrix.json)

**Agent skills:** the Ferry plugin (`agent-plugin/`, design in [2026-12-05-ferry-agent-plugin-design.md](2026-12-05-ferry-agent-plugin-design.md)) carries this design as three skills: `ferry-pricing-section` (§5.3), `ferry-sandbox-checklist` (§5.1, §5.2, §5.4, §5.5) and `ferry-license-support`. This document wins where they differ; fix the skill when it drifts.

## 1. Intent

Run real purchases through Paddle's **sandbox** (test cards, real webhooks, real emails) and watch the whole Phase 1 money path work before any live money moves:

website pricing → Paddle checkout → Worker webhook → key emailed → key activated in Ferry → refund / chargeback revokes it.

The owner wants this done **without breaking anything**: production `ferryssh.com`, the production Worker, and release builds of Ferry must be unaffected.

## 2. Goals, non-goals, anti-goals

**Goals**
- A real `#pricing` section on the ferry-website home page (Free / Pro Personal $29 / Pro Commercial $59 per seat), rendered from the pricing matrix, with Paddle.js checkout. This is the section that will go live later. Only config changes between sandbox and live.
- PPP pricing shown for Personal via Paddle price preview.
- A "Resend my key" form on the website, calling the Worker's existing `/license/resend`.
- A separate sandbox Worker (`ferry-license-api-sandbox`) with its own KV, secrets and Paddle sandbox account.
- A local Ferry build that talks to the sandbox Worker and trusts only a sandbox signing key.
- A written runbook to execute the sandbox end-to-end checklist (flows spec and handoff §4).

**Non-goals**
- Live (production) Paddle setup, KYC, live price IDs, launch. That comes after the sandbox run.
- In-app checkout. Ferry keeps opening the pricing page in the browser (flows spec §1).
- Repositioning the rest of the site from "Free" to Free + Pro (title, meta, `CompareTable` price row). That belongs to launch copy work.
- Publishing refund policy / Privacy 1.3 / Terms 1.3 pages (needed for live domain approval, not for sandbox).
- Worker code changes. The Worker is already fully env-driven.

**Anti-goals (failure even if it works)**
- The pricing section or Paddle.js appears on production `ferryssh.com` before the owner turns it on.
- A sandbox token or sandbox key unlocks a release build of Ferry, or sandbox records land in the production KV.
- Paddle.js degrades the home page's Core Web Vitals in production (it must not load at all there while the flag is off).
- The Worker's existing tests or production config change behaviour.

## 3. Constraints (from the code)

- **Website:** Nuxt 4 + Nuxt UI, SSR prerendered (`nitro.prerender`), hosted on Vercel. No server routes. `runtimeConfig.public` values are fixed into each prerendered build, so Vercel env vars per environment (Production / Preview) give per-environment behaviour. `vercel.json` sets `X-Frame-Options: DENY` on our pages only; there is no CSP, so Paddle.js and its checkout iframe load without header changes.
- **Website base branch (owner decision):** branch from ferry-website `main`, not the unmerged `feat/redesign-tasteskill`. On `main` the styling is Nuxt UI plus `app/assets/css/main.css`, documented in `DESIGN.md`, `docs/design-system.md`, `docs/STYLING_GUIDE.md` and `docs/COMPONENT_GUIDE.md`; `main` has no `public/assets/` design-system CSS. If the redesign merges later, the section is restyled then. The home page is a stack of section components in `app/pages/index.vue` (check the order on `main`).
- **Ferry app:** the Upgrade dialog opens `https://ferryssh.com/#pricing` (`UpgradeProDialog.vue:10`). The section's anchor id must be `pricing`.
- **Worker:** all Paddle/Resend values come from `env.*` (`PADDLE_API_BASE`, `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_PERSONAL_PRICE_ID`, `PADDLE_COMMERCIAL_PRICE_ID`, `RESEND_API_KEY`, `EMAIL_FROM`, `RESEND_ORIGIN_ALLOW`, ...). It handles `transaction.completed` and `adjustment.created`/`adjustment.updated`; quantity is read from the transaction item and clamped to 1–1000; `maxDevices = 3 × quantity`.
- **Worker CORS:** `/license/resend` accepts exactly one origin, `RESEND_ORIGIN_ALLOW`. Per-deployment Vercel preview URLs change every push, so the sandbox origin must be the **stable branch alias** (`ferry-website-git-<branch>-<team>.vercel.app`).
- **Ferry build:** `vite.sidecar.config.mts:33-34` bakes `FERRY_LICENSE_PUBLIC_KEY` and `FERRY_LICENSE_API_URL` from the environment at build time. Release CI uses GitHub secrets. A local build with sandbox values needs no code change.
- **Known mismatch (record, fix at launch):** website `siteUrl` is `https://www.ferryssh.com`; the app links and the production `RESEND_ORIGIN_ALLOW` use the bare `https://ferryssh.com`. Production must settle on one origin before go-live. Not in scope for sandbox.

## 4. Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| **A. Real pricing section behind a flag** | Real design work now; the section, PPP display and checkout are all tested as customers will see them; launch = add live env vars. Merging to `main` is safe because the section is hidden without the flag. | **Picked by the owner.** |
| B. Hidden `/pricing-test` page | Fast and isolated, but throwaway; the real section and PPP display are built and re-tested later. | Rejected. |
| C. Paddle-hosted checkout only | Paddle Billing still needs Paddle.js on our domain to open checkout, so it saves nothing. | Dropped. |
| Sandbox Worker: same Worker switched to sandbox vs **separate deployment** | A separate Worker keeps test keys/customers out of production KV and lets production config stay untouched. | **Separate Worker, picked by the owner.** |

## 5. Design

### 5.1 Sandbox Worker (`ferry` repo, config only)

- Add `[env.sandbox]` to `workers/license-api/wrangler.toml`:
  - `name = "ferry-license-api-sandbox"`
  - its own `[[env.sandbox.kv_namespaces]]` binding `LICENSE_KV` → a new sandbox KV namespace
  - `[env.sandbox.vars]`: `PADDLE_API_BASE = "https://sandbox-api.paddle.com"`, sandbox price IDs, `EMAIL_FROM`, `RESEND_ORIGIN_ALLOW` = the website preview branch alias
  - the 15-minute cron (check whether `triggers` inherits into named envs in the installed wrangler version; declare it explicitly if not)
- Secrets via `wrangler secret put <NAME> --env sandbox`, all freshly generated for sandbox: `LICENSE_PRIVATE_KEY` (sandbox keypair from `scripts/generate-keypair.mjs`), `KEY_ENCRYPTION_SECRET`, `KEY_DERIVATION_SECRET`, `PADDLE_WEBHOOK_SECRET` (from the sandbox notification destination), `PADDLE_API_KEY` (sandbox), `RESEND_API_KEY`, `ADMIN_API_SECRET`.
- Deployed with `wrangler deploy --env sandbox` to its `*.workers.dev` URL. The production top-level config stays as is.
- **Email (my call):** if `ferryssh.com` is not yet verified in Resend, use Resend's test sender (`onboarding@resend.dev`). It only delivers to the Resend account owner's address, so the sandbox test purchases use that address.

### 5.2 Paddle sandbox account (owner setup, in the runbook)

- Products/prices: Pro Personal $29 one-time (with PPP `unit_price_overrides`), Pro Commercial $59 one-time per unit (quantity = seats).
- A client-side token for the website.
- A notification destination → `https://<sandbox-worker>/paddle/webhook` subscribed to `transaction.completed`, `adjustment.created`, `adjustment.updated`. Its secret becomes `PADDLE_WEBHOOK_SECRET`.
- Sandbox does not require domain approval, so the Vercel preview URL can open checkout.

### 5.3 Website pricing section (`ferry-website` repo)

**Flag and config** (`nuxt.config.ts` `runtimeConfig.public`, overridden by Vercel env vars):

| Env var | Preview (sandbox) | Production (now) |
|---|---|---|
| `NUXT_PUBLIC_PADDLE_ENV` | `sandbox` | unset → section hidden |
| `NUXT_PUBLIC_PADDLE_CLIENT_TOKEN` | sandbox token | unset |
| `NUXT_PUBLIC_PADDLE_PRICE_PERSONAL` | sandbox price id | unset |
| `NUXT_PUBLIC_PADDLE_PRICE_COMMERCIAL` | sandbox price id | unset |
| `NUXT_PUBLIC_LICENSE_API_URL` | sandbox Worker URL | unset |

Later, live = `NUXT_PUBLIC_PADDLE_ENV=production` plus the live values. No code change.

**Preview scoping (my call):** the Preview env vars are scoped to the pricing branch only (Vercel allows per-branch Preview values). Other preview branches keep the section hidden, so they never show a checkout whose "Resend my key" would be rejected by the Worker's single allowed origin.

**Behaviour**
- When `PADDLE_ENV` is unset (or any required value is missing), the section and any nav link to it are **not rendered**, and Paddle.js is **not loaded**. Production output stays byte-for-byte equivalent in what it shows.
- When set: a `PricingSection` component with `id="pricing"` sits in `index.vue` after `CompareTable`, before `DownloadPanel` (on `main` the order is CompareTable → DownloadPanel → FaqList).

**Layout (owner direction, 2026-12-05): the upgrade-dialog card pattern ChatGPT uses**, in Ferry's own colours and type, no copied brand assets:
- Section title, then a segmented **Personal | Business** switch (default Personal).
- Two cards side by side, centred (stacked below `md`): **Free** + one Pro card. Personal shows Pro Personal; Business shows Pro Commercial.
- Each card, top to bottom: plan name (small) with an optional badge on the right; a headline; a one-line subline; a full-width CTA button; the large price with its suffix; an icon + text feature list; a small footnote pinned to the bottom of the card.
- The Pro card is highlighted (accent border and a subtle tinted background) and carries a "Recommended" badge.
- Pro Commercial puts its seat control (stepper, 1–50, default 1; the Worker allows up to 1000) in the badge slot at the top right, the way the reference puts its usage selector there.
- Under the cards, a "Compare every feature" link expands the full matrix table (collapsed by default).

**Copy (English, humanized; facts from `pricing-feature-matrix.json`).** The builder uses it as written:

| | Free | Pro Personal | Pro Commercial |
|---|---|---|---|
| Name / badge | Free | Pro · Recommended | Pro for business · seat stepper |
| Headline | Everyday SFTP and SSH | No limits on your servers | Pro for your company |
| Subline | Transfers, a terminal and live logs for a few servers. | For people who spend the workday in SSH. | Seats the company owns and can move between people. |
| CTA | Download for Windows (existing `useLatestRelease` link) | Buy Pro | Buy for your team |
| Price | $0 · free for as long as you use it | $29 · one time, includes 1 year of updates | $59 · per seat, one time, includes 1 year of updates |
| Features | Up to 3 saved sites and 2 open tabs · Dual-pane SFTP with drag and drop · SSH terminal in every tab · Follow up to 3 live logs at once · 10 Companion AI chats a day with your own Gemini key · Fine to use at work | Unlimited sites and tabs · Unlimited live logs · One-way folder sync with preview and diff · Live CPU, memory and disk monitor · SSH tunnels and multi-hop jump hosts · Proxy profiles and custom file filters · Unlimited Companion AI chats · Activate on 3 of your PCs | Everything in Pro Personal · Seats you can reassign when people leave · 3 PCs per seat · A VAT invoice with every purchase |
| Footnote | Sites you saved before reaching the limit keep working. The 14-day Pro trial starts inside the app. | Your price may be lower depending on where you live. Refunds within 14 days. | Paddle handles checkout, tax and invoices. Refunds within 14 days. |

- Prices come from Paddle price preview when it answers (the PPP price for Personal, with `$29` struck through when it differs) and fall back to `$29` / `$59`.
- Buy Pro → `Paddle.Checkout.open({ items: [{ priceId: personal, quantity: 1 }] })`; Buy for your team → the commercial price with the stepper's quantity.
- **Paddle.js:** loaded client-side only, from Paddle's CDN (`https://cdn.paddle.com/paddle/v2/paddle.js`), only when the flag is on. `Paddle.Environment.set('sandbox')` when `PADDLE_ENV=sandbox`, then `Paddle.Initialize({ token, eventCallback })`. When to load it (on mount, idle, or when the section nears the viewport) is the builder's call, keeping CWV in mind.
- **Price preview fallback:** if preview fails or is slow, show the static matrix prices ($29, $59/seat) and keep the Buy buttons working.
- **After checkout:** on `checkout.completed`, show an inline confirmation next to the cards: "Payment received. Your license key is on its way to <email>. Open Ferry → Settings → License to activate." (Paddle's overlay also shows its own success screen.)
- **Sandbox banner:** when `PADDLE_ENV=sandbox`, the section shows a clear "Test mode, use a Paddle test card" banner so nobody mistakes the preview for live.
- **Resend my key:** a small email form under the cards. It POSTs `{ email }` to `${LICENSE_API_URL}/license/resend` and always shows the same generic message ("If that address has a purchase, the key is on its way."), matching the Worker's non-revealing reply. 429 shows "Too many requests, try again in an hour."
- **Styling:** use `main`'s existing styling (Nuxt UI + `main.css`, per `DESIGN.md` and `docs/STYLING_GUIDE.md`); works in light and dark; keyboard-accessible buttons, stepper and form with visible labels.
- **SEO:** while it is only on previews, nothing changes for indexing. Previews are not indexed by Vercel by default.

### 5.4 Sandbox Ferry build (`ferry` repo, no code change)

- Build locally with the sandbox values in the environment:

  ```powershell
  $env:FERRY_LICENSE_API_URL = 'https://ferry-license-api-sandbox.<account>.workers.dev'
  $env:FERRY_LICENSE_PUBLIC_KEY = '<sandbox public key>'
  npm run dev
  ```

- **Separate data folder (my call):** `npm run dev` uses `%APPDATA%\Ferry`, the same folder as the installed release app (`defaultFerryDataDir`, `src/sidecar/wsExtension.ts`). The runbook sets `$env:APPDATA` to a throwaway folder (e.g. `C:\ferry-sandbox\AppData`) in the same shell before `npm run dev`, so the sandbox build never writes the release app's `license.json` or spends its trial. The builder confirms the WebView and sidecar both honour the override. If they don't, a second Windows user account is the fallback (still no code change).
- The sandbox keypair differs from production, so sandbox tokens fail signature checks in release builds and production tokens fail in the sandbox build.
- **Device-limit test (owner decision: no VM):** one PC has one machine hash, so the runbook proves the limit without extra machines: activate on this PC, then use `reset-devices.mjs` and the KV key record to show the device count against `maxDevices` and that a reset frees the slots. The literal "third machine is blocked" case stays covered by the Worker's existing tests. No sandbox installer or updater changes are needed.

### 5.5 Runbook (`ferry` repo)

`docs/monetization/paddle-sandbox-runbook.md`, with exact commands in order:
1. Paddle sandbox: products, prices, PPP overrides, client token, notification destination.
2. Cloudflare: create sandbox KV, fill `[env.sandbox]`, put every secret with `--env sandbox`, deploy, `GET /health`.
3. Vercel: Preview-scoped env vars, push the website branch, note the branch alias, put it in the sandbox `RESEND_ORIGIN_ALLOW`, redeploy the Worker.
4. Ferry sandbox build (§5.4).
5. End-to-end checklist, each with an expected result: buy Personal, key email arrives, activate; buy Commercial with 2 seats (maxDevices 6); device count and reset via `reset-devices.mjs` (§5.4); refund → key revoked for new activations; chargeback then reversal; trial start → day-12 reminder scheduled, purchase cancels it; resend my key from the website; offline token paste; `reset-devices.mjs --resend-key`; Paddle webhook replay (no duplicate key).

## 6. What is left to the builder

- Exact component structure, copy wording within the facts above, and visual layout inside the site's design system.
- When Paddle.js loads, and how the price preview result is cached for the page view.
- How the matrix JSON is brought into the website repo (copied file vs build-time import) as long as there is one source of strings per repo.
- Whether `triggers` needs to be redeclared under `[env.sandbox]`.
- Tests: unit tests for the flag logic (hidden when any required value is missing), the price fallback, and the resend form's message mapping. No test hits Paddle.

## 7. Owner-only steps

Creating the Paddle sandbox account and its products, Cloudflare KV and secrets, Vercel env vars, and Resend setup. Claude prepares the runbook and code, and does not enter tokens, secrets or keys.
