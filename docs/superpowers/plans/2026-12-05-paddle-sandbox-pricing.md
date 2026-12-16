# Paddle Sandbox Pricing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run real Paddle sandbox purchases end to end (website pricing → Paddle checkout → sandbox Worker → key email → activation in a sandbox Ferry build) without changing production.

**Architecture:** ferry-website gets a flag-gated `#pricing` section that loads Paddle.js only when `NUXT_PUBLIC_PADDLE_ENV` is set (Vercel Preview, pricing branch only). The `ferry` repo gets a `[env.sandbox]` Worker config (no Worker code change) and an owner runbook. The sandbox Ferry app is a local build with sandbox env vars and a throwaway `APPDATA`.

**Tech Stack:** Nuxt 4 + Nuxt UI 4 + Vitest (ferry-website, prerendered on Vercel); Cloudflare Workers + KV + wrangler (ferry `workers/license-api`); Paddle Billing + Paddle.js v2.

**Spec:** [docs/superpowers/specs/2026-12-05-paddle-sandbox-pricing-design.md](../specs/2026-12-05-paddle-sandbox-pricing-design.md)

**Agent skills (Ferry plugin `ferry@ferry`, source `agent-plugin/`, installed in Claude Code):**
- Tasks 1–4 (website): load `ferry:ferry-pricing-section` first. It carries the flag rule, the behaviour and the "never" list; this plan and the spec win if they disagree.
- Tasks 5–6 (Worker config, runbook): load `ferry:ferry-sandbox-checklist`. It owns the run order, owner stops and the run log; the runbook from Task 6 becomes its source of exact commands.
- Support commands in the runbook (`reset-devices.mjs`, `mint-offline-token.mjs`, `/license/resend`) must match `ferry:ferry-license-support`.
- Paddle's own plugin skills or docs MCP, when connected, are the reference for Paddle.js names (Task 3, Step 1).
- If a task changes a fact a skill states (paths, copy, commands), update that `SKILL.md` in the same commit, then run `npx vitest run agent-plugin/install.test.mjs` and, for Antigravity, `node agent-plugin/install.mjs --target antigravity` to refresh its copy.

## Global Constraints

- Two repos: `C:\toys\ferry-dev\ferry-website` on a new branch **`pricing-sandbox` cut from `main`** (not `feat/redesign-tasteskill`); `C:\toys\ferry-dev\ferry` on the current branch `phase1-finish`.
- Production unchanged: with `NUXT_PUBLIC_PADDLE_ENV` unset, the built home page contains no `id="pricing"`, no pricing nav link, and no `cdn.paddle.com`.
- No Worker code changes (`workers/license-api/src/**` untouched); the production top-level `wrangler.toml` values stay as they are.
- No new runtime dependencies in either repo. Paddle.js comes from `https://cdn.paddle.com/paddle/v2/paddle.js` at runtime.
- `npm install` on this machine always passes `--registry=https://registry.npmjs.org` (same for `npx` downloads).
- ferry repo rules: no code comments in new code; Conventional Commits; no AI attribution in commit messages.
- Section anchor id is exactly `pricing` (the app opens `https://ferryssh.com/#pricing`).
- Prices: Personal `$29` one-time, Commercial `$59` per seat one-time; seat stepper `1`–`50`, default `1`.
- Resend form copy (fixed): success/any 2xx → `If that address has a purchase, the key is on its way.`; 429 → `Too many requests. Try again in an hour.`; anything else → `Something went wrong. Try again later.`
- Card layout and copy are fixed by the spec's §5.3 "Layout" and "Copy" table (ChatGPT-style upgrade cards, Personal | Business switch, Ferry's own colours). Copy lives in one file, `app/data/pricing-cards.ts`, word for word from that table.
- Sandbox banner copy (fixed): `Test mode: payments use Paddle's sandbox. Use a Paddle test card.`
- Paddle.js API names in this plan (`Paddle.Environment.set`, `Paddle.Initialize({ token, eventCallback })`, `Paddle.Checkout.open({ items })`, `Paddle.PricePreview({ items })`, event `checkout.completed`) are from memory: **check them against Paddle's docs (the Paddle docs MCP if installed) before Task 3**, and adjust names only, not behaviour.
- Claude never enters tokens, secrets or keys; owner-only values appear in the runbook as `<placeholders>`.

## Review Focus

1. **Production build with no Paddle env vars** must render nothing pricing-related and load no Paddle script. Pinned by the build check in Task 4.
2. **Partial config** (e.g. token set, a price id missing, or `PADDLE_ENV=staging`) must hide the section, not render broken Buy buttons. Pinned by `readPaddleConfig` tests in Task 1.
3. **Paddle.js blocked or failing** (ad blocker, CDN down, PricePreview error): static prices show and Buy shows `Checkout couldn't load. Turn off content blockers for this page or try again.` instead of doing nothing. Pinned by `buyButtonState` tests in Task 2.
4. **Seat input garbage** (empty, `0`, `-3`, `2.7`, `999`, `abc`) clamps to an integer in `1..50`. Pinned by `clampSeats` tests in Task 2.
5. **Resend form errors** (429, 403 wrong origin, 500, network failure) never claim success falsely and never reveal whether a purchase exists. Pinned by `resendMessage` tests in Task 2.

---

### Task 1: Paddle config flag (ferry-website)

**Files:**
- Modify: `nuxt.config.ts` (`runtimeConfig.public`)
- Create: `app/utils/paddle.ts`
- Test: `app/utils/paddle.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type PaddleEnv = 'sandbox' | 'production'
  export interface PaddleConfig { env: PaddleEnv; clientToken: string; pricePersonal: string; priceCommercial: string; licenseApiUrl: string }
  export function readPaddleConfig(pub: Record<string, unknown>): PaddleConfig | null
  ```

- [ ] **Step 1: Branch**

Run in `ferry-website`: `git switch main && git pull && git switch -c pricing-sandbox`. Expected: on `pricing-sandbox`, clean tree (the untracked `.taste-skill/` may remain; do not commit it).

- [ ] **Step 2: Write the failing tests** in `app/utils/paddle.test.ts`

```ts
const full = { paddleEnv: 'sandbox', paddleClientToken: 'test_abc', paddlePricePersonal: 'pri_p', paddlePriceCommercial: 'pri_c', licenseApiUrl: 'https://x.workers.dev/' }
it('returns null when env is unset', () => expect(readPaddleConfig({ ...full, paddleEnv: '' })).toBeNull())
it('returns null for an unknown env', () => expect(readPaddleConfig({ ...full, paddleEnv: 'staging' })).toBeNull())
it.each(['paddleClientToken', 'paddlePricePersonal', 'paddlePriceCommercial', 'licenseApiUrl'])('returns null when %s is missing', k =>
  expect(readPaddleConfig({ ...full, [k]: '' })).toBeNull())
it('returns the config and strips the trailing slash from the API url', () =>
  expect(readPaddleConfig(full)).toEqual({ env: 'sandbox', clientToken: 'test_abc', pricePersonal: 'pri_p', priceCommercial: 'pri_c', licenseApiUrl: 'https://x.workers.dev' }))
it('accepts production', () => expect(readPaddleConfig({ ...full, paddleEnv: 'production' })?.env).toBe('production'))
```

- [ ] **Step 3: Run** `npx vitest run app/utils/paddle.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 4: Implement `readPaddleConfig` in `app/utils/paddle.ts`** and add to `nuxt.config.ts` `runtimeConfig.public`: `paddleEnv: ''`, `paddleClientToken: ''`, `paddlePricePersonal: ''`, `paddlePriceCommercial: ''`, `licenseApiUrl: ''` (Nuxt maps `NUXT_PUBLIC_PADDLE_ENV` etc. onto these). Non-string values count as missing.

- [ ] **Step 5: Run** `npx vitest run app/utils/paddle.test.ts`. Expected: PASS.

- [ ] **Step 6: Commit** `git add nuxt.config.ts app/utils/paddle.ts app/utils/paddle.test.ts && git commit -m "feat: add Paddle config flag for the pricing section"`

---

### Task 2: Pricing helpers and data (ferry-website)

**Files:**
- Create: `app/data/pricing-feature-matrix.json` (copy of `ferry/docs/superpowers/specs/pricing-feature-matrix.json`, unchanged; feeds the "Compare every feature" table)
- Create: `app/data/pricing-cards.ts` (card copy from the spec's Copy table)
- Modify: `app/utils/paddle.ts`
- Test: `app/utils/paddle.test.ts`

**Interfaces:**
- Produces (`app/data/pricing-cards.ts`):
  ```ts
  export type Audience = 'personal' | 'business'
  export type CardId = 'free' | 'personal' | 'commercial'
  export interface PricingCard { id: CardId; name: string; badge?: string; headline: string; subline: string; cta: string; price: string; priceSuffix: string; features: { icon: string; text: string }[]; footnote: string; highlighted: boolean }
  export const PRICING_CARDS: Record<CardId, PricingCard>
  export function cardsFor(audience: Audience): PricingCard[]
  ```
  `icon` is a Nuxt UI `i-lucide-*` name chosen per feature by the implementer.
- Produces (all in `app/utils/paddle.ts`):
  ```ts
  export const MAX_SEATS = 50
  export const FALLBACK_PRICES = { personal: '$29', commercial: '$59' } as const
  export type PaddleStatus = 'loading' | 'ready' | 'failed'
  export function clampSeats(input: unknown): number
  export function buyButtonState(status: PaddleStatus): { disabled: boolean; error: string | null }
  export function resendMessage(result: { status: number } | 'network-error'): string
  ```

- [ ] **Step 1: Copy the matrix JSON** to `app/data/pricing-feature-matrix.json`.

- [ ] **Step 2: Write the failing tests**

```ts
it.each([[1, 1], [50, 50], [0, 1], [-3, 1], [2.7, 2], [999, 50], ['7', 7], ['abc', 1], ['', 1], [undefined, 1]])('clampSeats(%j) = %i', (i, o) => expect(clampSeats(i)).toBe(o))
it('buy is disabled while loading', () => expect(buyButtonState('loading')).toEqual({ disabled: true, error: null }))
it('buy is enabled when ready', () => expect(buyButtonState('ready')).toEqual({ disabled: false, error: null }))
it('buy explains a failed load', () => expect(buyButtonState('failed')).toEqual({ disabled: true, error: "Checkout couldn't load. Turn off content blockers for this page or try again." }))
it.each([200, 202, 204])('resend %i is the generic success', s => expect(resendMessage({ status: s })).toBe('If that address has a purchase, the key is on its way.'))
it('resend 429', () => expect(resendMessage({ status: 429 })).toBe('Too many requests. Try again in an hour.'))
it.each([400, 403, 500])('resend %i is a generic failure', s => expect(resendMessage({ status: s })).toBe('Something went wrong. Try again later.'))
it('resend network error', () => expect(resendMessage('network-error')).toBe('Something went wrong. Try again later.'))
it('matrix has the three tiers', () => expect(matrix.tiers.map(t => t.id)).toEqual(['free', 'personal', 'commercial']))
it('personal shows Free and Pro Personal', () => expect(cardsFor('personal').map(c => c.id)).toEqual(['free', 'personal']))
it('business shows Free and Pro Commercial', () => expect(cardsFor('business').map(c => c.id)).toEqual(['free', 'commercial']))
it('only Pro cards are highlighted', () => expect(Object.values(PRICING_CARDS).filter(c => c.highlighted).map(c => c.id)).toEqual(['personal', 'commercial']))
it('copy matches the spec', () => {
  expect(PRICING_CARDS.personal.headline).toBe('No limits on your servers')
  expect(PRICING_CARDS.commercial.cta).toBe('Buy for your team')
  expect(PRICING_CARDS.free.price).toBe('$0')
})
it('card copy has no em or en dashes', () => expect(JSON.stringify(PRICING_CARDS)).not.toMatch(/[–—]/))
```

(`matrix` is `import matrix from '../data/pricing-feature-matrix.json'`.)

- [ ] **Step 3: Run** `npx vitest run app/utils/paddle.test.ts`. Expected: new tests FAIL.

- [ ] **Step 4: Implement** `pricing-cards.ts` with the spec's copy word for word, then the three functions and constants. `clampSeats`: `Math.trunc(Number(input))`, non-finite → 1, then clamp to `1..MAX_SEATS`.

- [ ] **Step 5: Run** `npx vitest run`. Expected: all website tests PASS.

- [ ] **Step 6: Commit** `git add app/data app/utils && git commit -m "feat: add pricing helpers and feature matrix data"`

---

### Task 3: Paddle.js loader composable (ferry-website)

**Files:**
- Create: `app/composables/usePaddle.ts`

**Interfaces:**
- Consumes: `PaddleConfig`, `PaddleStatus` (Tasks 1–2).
- Produces:
  ```ts
  export function usePaddle(config: PaddleConfig): {
    status: Ref<PaddleStatus>
    prices: Ref<{ personal: string; commercial: string }>   // formatted unit prices; start as FALLBACK_PRICES
    completedEmail: Ref<string | null>                       // set on checkout.completed (null if Paddle gives no email)
    openCheckout(priceId: string, quantity: number): void
  }
  ```

- [ ] **Step 1: Verify the Paddle.js API names** listed under Global Constraints against Paddle's current docs. Record any rename in this task before coding.

- [ ] **Step 2: Implement `usePaddle`.** Client only (`onMounted`): inject the CDN script once; on load call `Paddle.Environment.set('sandbox')` when `config.env === 'sandbox'`, then `Paddle.Initialize({ token: config.clientToken, eventCallback })`; set `status` to `ready`. Script `onerror` or a thrown init → `failed`. After ready, call `Paddle.PricePreview` with both price ids (quantity 1) and replace `prices` with the formatted unit totals; on any error keep `FALLBACK_PRICES`. `eventCallback` sets `completedEmail` on `checkout.completed`. `openCheckout` passes `clampSeats(quantity)`. Load timing (mount vs idle vs near-viewport) is the implementer's call; it must never run during prerender.

- [ ] **Step 3: Run** `npx nuxi typecheck` (or `npx vue-tsc --noEmit` if that is what the repo uses). Expected: no errors.

- [ ] **Step 4: Commit** `git add app/composables/usePaddle.ts && git commit -m "feat: add Paddle.js loader composable"`

---

### Task 4: Pricing section, nav link and production-safety check (ferry-website)

**Files:**
- Create: `app/components/PricingSection.vue`
- Modify: `app/pages/index.vue` (insert `<PricingSection v-if="paddle" :config="paddle" />` after `<CompareTable />`, before `<DownloadPanel>`; on `main` the order is CompareTable → DownloadPanel → FaqList, so this keeps the Free card's download CTA next to the download panel; this adjusts the spec's "before FaqList")
- Modify: `app/components/SiteHeader.vue` (add a `Pricing` link to `/#pricing` only when the config is non-null)

**Interfaces:**
- Consumes: `readPaddleConfig`, `usePaddle`, `clampSeats`, `buyButtonState`, `resendMessage`, `MAX_SEATS`, matrix JSON, `useLatestRelease().href` for the Free CTA.

- [ ] **Step 1: Build the section** (`id="pricing"`) following the spec's §5.3 Layout, styled with `main`'s Nuxt UI + `main.css` conventions (`DESIGN.md`, `docs/STYLING_GUIDE.md`, `docs/COMPONENT_GUIDE.md`) in Ferry's own colours, light and dark:
  - sandbox banner (fixed copy) above the cards when `config.env === 'sandbox'`;
  - section title, then a segmented Personal | Business switch (`role="tablist"`, arrow-key navigation, default `personal`); the cards come from `cardsFor(audience)`;
  - two cards side by side and centred, stacked below `md`; each card renders name + badge row, headline, subline, full-width CTA, large price + suffix, icon feature list, footnote pinned to the card bottom (cards stretch to equal height); `highlighted` cards get the accent border and tint;
  - Free CTA = the `useLatestRelease().href` link; Pro CTA `Buy Pro` → `openCheckout(pricePersonal, 1)`; Commercial CTA `Buy for your team` → `openCheckout(priceCommercial, clampSeats(seats))`;
  - Commercial seat control in the badge slot: labelled stepper (`-` / number / `+`, `min=1`, `max=50`), value through `clampSeats`;
  - Pro prices show `prices.personal` / `prices.commercial`; when the preview price differs from the fallback, show the fallback struck through next to it;
  - Buy buttons use `buyButtonState(status)` for `disabled` and show its `error` text under the button;
  - after `completedEmail` is set (or completed with no email): `Payment received. Your license key is on its way to <email>. Open Ferry → Settings → License to activate.` (drop "to <email>" when null);
  - "Compare every feature" link under the cards toggles the full matrix table (`aria-expanded`), collapsed by default;
  - Resend form under the comparison link: labelled email input, POST `{ email }` JSON to `${config.licenseApiUrl}/license/resend`, show `resendMessage(...)`.

- [ ] **Step 2: Production-safety check (flag off).** Run `npm run generate` with no `NUXT_PUBLIC_PADDLE_*` vars, then:
  `grep -c 'id="pricing"' .output/public/index.html` → `0`; `grep -c 'cdn.paddle.com' -r .output/public` → no matches.

- [ ] **Step 3: Flag-on check.** In PowerShell set `$env:NUXT_PUBLIC_PADDLE_ENV='sandbox'`, `$env:NUXT_PUBLIC_PADDLE_CLIENT_TOKEN='test_dummy'`, `$env:NUXT_PUBLIC_PADDLE_PRICE_PERSONAL='pri_dummy_p'`, `$env:NUXT_PUBLIC_PADDLE_PRICE_COMMERCIAL='pri_dummy_c'`, `$env:NUXT_PUBLIC_LICENSE_API_URL='https://example.invalid'`, run `npm run generate`, then `grep -c 'id="pricing"' .output/public/index.html` → `1`. Clear the vars afterwards.

- [ ] **Step 4: Browser check (flag on, dummy values).** `npm run dev` with the Step 3 vars; open `http://localhost:3000/#pricing` in the built-in browser. Expected: banner, the Personal | Business switch swapping the second card, `$29`/`$59` fallback prices, equal-height cards with footnotes aligned, Buy buttons show the "couldn't load" state or Paddle's invalid-token error (dummy token), seat input clamps, layout fine at 375 px and desktop in light and dark. Paste no real tokens.

- [ ] **Step 5: Run** `npx vitest run` and the repo's typecheck. Expected: PASS, no errors.

- [ ] **Step 6: Commit** `git add app/components/PricingSection.vue app/pages/index.vue app/components/SiteHeader.vue && git commit -m "feat: add flag-gated pricing section with Paddle checkout"`. Do not push without the owner's go-ahead.

---

### Task 5: Sandbox Worker environment (ferry)

**Files:**
- Modify: `workers/license-api/wrangler.toml` (append only)

- [ ] **Step 1: Append `[env.sandbox]`**

```toml
[env.sandbox]
name = "ferry-license-api-sandbox"

[env.sandbox.triggers]
crons = ["*/15 * * * *"]

[[env.sandbox.kv_namespaces]]
binding = "LICENSE_KV"
id = "REPLACE_WITH_SANDBOX_KV_NAMESPACE_ID"

[env.sandbox.vars]
PADDLE_PERSONAL_PRICE_ID = "pri_REPLACE_SANDBOX_PERSONAL"
PADDLE_COMMERCIAL_PRICE_ID = "pri_REPLACE_SANDBOX_COMMERCIAL"
PADDLE_API_BASE = "https://sandbox-api.paddle.com"
EMAIL_FROM = "Ferry Sandbox <onboarding@resend.dev>"
RESEND_ORIGIN_ALLOW = "https://REPLACE_WITH_VERCEL_BRANCH_ALIAS"
```

(Use `# ` TOML comments only if they mirror the existing file's style; the ferry no-comment rule is for code.)

- [ ] **Step 2: Validate config** with `npx --registry=https://registry.npmjs.org wrangler@4 deploy --env sandbox --dry-run --outdir %TEMP%\wrangler-dry`. Expected: bundles `ferry-license-api-sandbox` and lists the `LICENSE_KV` binding and the sandbox vars; it does not deploy. Then `npx --registry=https://registry.npmjs.org wrangler@4 deploy --dry-run --outdir %TEMP%\wrangler-dry-prod` shows the production name and vars unchanged.

- [ ] **Step 3: Run** `npx vitest run workers/license-api` and `npm run typecheck:worker`. Expected: Worker tests pass, 0 type errors (proves nothing in `src/` moved).

- [ ] **Step 4: Commit** `git add workers/license-api/wrangler.toml && git commit -m "chore: add sandbox environment to the license Worker config"`

---

### Task 6: Owner runbook (ferry)

**Files:**
- Create: `docs/monetization/paddle-sandbox-runbook.md`

- [ ] **Step 1: Write the runbook** with exact commands, in this order, each with an expected result:
  1. **Paddle sandbox:** create Pro Personal ($29 one-time, PPP `unit_price_overrides`) and Pro Commercial ($59 one-time, quantity = seats); a client-side token; a notification destination to `https://<sandbox-worker>/paddle/webhook` with `transaction.completed`, `adjustment.created`, `adjustment.updated`.
  2. **Keys:** `node workers/license-api/scripts/generate-keypair.mjs`; store the output in the password manager (sandbox entry, separate from production).
  3. **Cloudflare:** `npx wrangler kv namespace create LICENSE_KV --env sandbox` → id into `[env.sandbox]`; `npx wrangler secret put <NAME> --env sandbox` for `LICENSE_PRIVATE_KEY`, `KEY_ENCRYPTION_SECRET`, `KEY_DERIVATION_SECRET`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_API_KEY`, `RESEND_API_KEY`, `ADMIN_API_SECRET`; `npx wrangler deploy --env sandbox`; `curl https://<sandbox-worker>/health` → `{"ok":true}`. Note Resend's `onboarding@resend.dev` only delivers to the Resend account owner's address; buy with that address.
  4. **Vercel:** Preview env vars scoped to branch `pricing-sandbox` (`NUXT_PUBLIC_PADDLE_ENV=sandbox`, token, both price ids, `NUXT_PUBLIC_LICENSE_API_URL`); push the branch; copy the stable branch alias into `RESEND_ORIGIN_ALLOW` and redeploy the Worker; turn off Deployment Protection for that preview only if someone else must test.
  5. **Sandbox Ferry build** (PowerShell, one shell): `$env:APPDATA='C:\ferry-sandbox\AppData'`, `$env:FERRY_LICENSE_API_URL='https://<sandbox-worker>'`, `$env:FERRY_LICENSE_PUBLIC_KEY='<sandbox public key PEM>'`, `npm run dev`. Check `C:\ferry-sandbox\AppData\Ferry\license.json` is created and `%APPDATA%\Ferry` of the normal user is untouched. Fallback if not honoured: a second Windows user.
  6. **Checklist** (each: action → expected): buy Personal with a Paddle test card → email with `FERRY-…` key → activate in the sandbox build → Pro; buy Commercial with 2 seats → `reset-devices.mjs --api https://<sandbox-worker> --txn <txn> --resend-key` prints `maxDevices: 6` (it also re-sends the key email; the script has no read-only mode); **device limit without a VM:** after activating on this PC, `curl -X POST https://<sandbox-worker>/license/activate -H "content-type: application/json" -d '{"licenseKey":"<key>","machineHash":"<64 hex>"}'` with two different made-up 64-hex hashes → tokens; a third made-up hash → `403 {"error":"DEVICE_LIMIT"}`; `ADMIN_API_SECRET=… node workers/license-api/scripts/reset-devices.mjs --api https://<sandbox-worker> --txn <txn> --reset` → `activations: 0`; refund in Paddle → new activation returns `REVOKED`, the already-activated sandbox app stays Pro (accepted A1); chargeback then reversal → revoked then restored; trial start in the sandbox app → day-12 reminder scheduled, a purchase with the same email cancels it; "Resend my key" on the preview → email arrives, generic message shown; offline token paste; `reset-devices.mjs --resend-key`; Paddle "resend webhook" on a completed transaction → no second key.
  7. **Cleanup:** sandbox KV can be wiped; never copy sandbox values into production secrets.

  Take every endpoint, field and flag from `workers/license-api/src/index.ts` and `scripts/*.mjs`; fix this list where the code disagrees. Keep the runbook's step order and its 10 checks aligned with the Phase 5 table in `agent-plugin/skills/ferry-sandbox-checklist/SKILL.md`; the skill points at the runbook for commands, so the runbook must not contradict it.

- [ ] **Step 2: Cross-check** each command in the runbook against the code it names (activate body fields `licenseKey`/`machineHash`; reset script flags `--api --txn --license --reset --max-devices --resend-key`; resend body `{ email }`). Expected: no mismatch.

- [ ] **Step 3: Commit** `git add docs/monetization/paddle-sandbox-runbook.md && git commit -m "docs: add Paddle sandbox end-to-end runbook"`
