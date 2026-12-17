# Paddle Dashboard Steps 01–03 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make following the sandbox runbook also complete Paddle's dashboard steps 01–03, and make the website show the tax-inclusive price.

**Architecture:** One website change (read `formattedUnitTotals.total` through a small tested helper) and one docs change (runbook plus the `ferry-sandbox-checklist` skill, edited together so they never disagree). No Worker code changes.

**Tech Stack:** Nuxt 4 + Vitest (`ferry-website`), Markdown (`ferry`).

**Spec:** [docs/superpowers/specs/2026-12-05-paddle-dashboard-steps-design.md](../specs/2026-12-05-paddle-dashboard-steps-design.md)

## Global Constraints

- Two repos: `C:\toys\ferry-dev\ferry-website` (branch `pricing-sandbox`) and `C:\toys\ferry-dev\ferry` (branch `phase1-finish`). Commit in each; push nothing.
- Conventional Commits, no AI attribution or trailers.
- No code comments in new code.
- Never write secrets, tokens, keys or real price ids into any file; the runbook says where values go, using `<angle brackets>`.
- Sales tax mode: **inclusive** (owner decision).
- Payment methods now: card and PayPal only. Apple Pay and Google Pay are deferred to go-live.
- Test cards (Paddle sandbox): `4242 4242 4242 4242` valid, no 3DS; `4000 0038 0000 0446` valid with 3DS; `4000 0000 0000 0002` declined. Any name, any future expiry, CVV `100`.
- The runbook's numbered checks and the skill's Phase 5 table must have the same numbers and meaning after Task 2.

## Review Focus

- Paddle returns a line item without `formattedUnitTotals.total` (or no line item for a price): the card must show the fallback (`$29` / `$59`), never an empty price. Pinned in Task 1.
- A US buyer on tax-inclusive pricing gets `total` = `"$29.00"`: no struck `$29` next to it. Already pinned by `no struck price when Personal is the fallback`; Task 1 adds a test that `previewPrice` returns `total`, not `subtotal`, so the pair covers it.
- A Paddle webhook retry keeps its original `Paddle-Signature` timestamp and lands outside the Worker's 60 s window: the retry would fail with 401 forever. Not testable without Paddle; Task 2's check 12 proves it live.
- A Paddle email or invoice link opens `https://<branch alias>/?_ptxn=<txn>`: the buyer expects the checkout for that transaction to open. Task 2's check 11 proves it live.
- Someone follows the runbook top to bottom and reaches the default payment link before the branch alias exists. Task 2 puts that setting in runbook step 4, after the alias is known.

---

### Task 1: Website shows the tax-inclusive price

**Files:**
- Modify: `ferry-website/app/utils/paddle.ts` (add `previewPrice`)
- Modify: `ferry-website/app/composables/usePaddle.ts:5` (type) and `:81-86` (use the helper)
- Test: `ferry-website/app/utils/paddle.test.ts`

**Interfaces:**
- Produces: `export interface PreviewLineItem { price?: { id?: string }; formattedUnitTotals?: { total?: string } }` and `export function previewPrice(items: PreviewLineItem[], priceId: string, fallback: string): string` in `app/utils/paddle.ts`. Returns the matching item's `formattedUnitTotals.total` when it is a non-empty string, else `fallback`.

- [ ] **Step 1: Write the failing tests** in `app/utils/paddle.test.ts` (add `previewPrice` to the import from `./paddle`):

```ts
const lines = [
  { price: { id: 'pri_p' }, formattedUnitTotals: { subtotal: '€20.66', total: '€25.00' } },
  { price: { id: 'pri_c' }, formattedUnitTotals: { subtotal: '$59.00' } }
]
it('preview shows the tax-inclusive total, not the subtotal', () => expect(previewPrice(lines, 'pri_p', '$29')).toBe('€25.00'))
it('preview falls back when total is missing', () => expect(previewPrice(lines, 'pri_c', '$59')).toBe('$59'))
it('preview falls back when the price is not in the response', () => expect(previewPrice(lines, 'pri_x', '$29')).toBe('$29'))
```

- [ ] **Step 2: Run them to see them fail**

Run (from `ferry-website`): `npx vitest run app/utils/paddle.test.ts`
Expected: FAIL, `previewPrice` is not exported.

- [ ] **Step 3: Implement `previewPrice` in `app/utils/paddle.ts`** and move `PreviewLineItem` there from `usePaddle.ts` with `total` in place of `subtotal`.

- [ ] **Step 4: Use it in `usePaddle.ts`**: import `previewPrice` and `PreviewLineItem` from `~/utils/paddle`, delete the local `PreviewLineItem` and the `find` lambda, and set `prices.value = { personal: previewPrice(items, config.pricePersonal, FALLBACK_PRICES.personal), commercial: previewPrice(items, config.priceCommercial, FALLBACK_PRICES.commercial) }`.

- [ ] **Step 5: Run the tests and the flag-off build check**

Run: `npx vitest run` → all pass.
Run: `grep -rn "subtotal" app` → no matches.
Run: `npx nuxi generate` with no `.env` in the repo, then `grep -rl "cdn.paddle.com\|id=\"pricing\"" .output/public` → no matches (flag-off output unchanged).

- [ ] **Step 6: Commit** (in `ferry-website`)

```bash
git add app/utils/paddle.ts app/utils/paddle.test.ts app/composables/usePaddle.ts
git commit -m "fix: show the tax-inclusive Paddle preview price"
```

---

### Task 2: Runbook and checklist skill cover Paddle steps 01–03

**Files:**
- Modify: `ferry/docs/monetization/paddle-sandbox-runbook.md`
- Modify: `ferry/agent-plugin/skills/ferry-sandbox-checklist/SKILL.md`

**Interfaces:**
- Consumes: nothing from Task 1 (independent; can run in parallel).
- Produces: checks numbered 1–12 in both files, with checks 11 and 12 as defined below.

- [ ] **Step 1: Add a mapping table to the runbook**, right after the intro paragraph that ends "…Phase 5 table.":

| Paddle dashboard step | Covered by |
|---|---|
| 01 Create your catalog | Step 1 (products, prices, tax category, quantity, currency conversion, PPP overrides) |
| 02 Build your pricing page and checkout | Step 1 (client token, sales tax, balance currency, payment methods), step 4 (default payment link), the website pricing section, checks 1–2 and 11 |
| 03 Handle fulfillment and provisioning | Step 1 (notification destination, API key), the Worker's `/paddle/webhook`, checks 4, 5, 10 and 12 |

Follow it with one line: Paddle's `subscription.*`/`customer.*` events, subscription status mirroring and the customer portal are left out because Ferry sells one-time licenses; Apple Pay and Google Pay wait for go-live.

- [ ] **Step 2: Extend runbook step 1** (keep its numbered list, renumber as needed):
  - Products 1 and 2: tax category **Standard digital goods** (`standard`), not SaaS. Personal price quantity min 1, max 1. Commercial stays 1–50.
  - Client-side token path becomes **My account → Settings → Authentication → Client-side tokens**.
  - Notification destination path becomes **Events → Notifications → New destination**; same URL and three events. Add: subscribe to nothing else (no `subscription.*`, no `customer.*`).
  - API key: on the same Authentication page, with only the **Customers: read** permission (the Worker only calls `GET /customers/{id}`).
  - New items: **My account → Settings → Currencies**: turn on automatic currency conversion for all currencies, and set the balance currency to **USD**. **My account → Settings → Sales tax**: prices **inclusive** of tax. **Checkout → Checkout settings → Payment methods**: turn on **PayPal** (card is always on).
  - Update the "Expected" line to also list: tax mode inclusive, conversion on, balance USD, PayPal on.

- [ ] **Step 3: Add the default payment link to runbook step 4**, after the branch alias is copied: **Checkout → Checkout settings → Default payment link** = `https://<alias>/`. Add one line: without it, every checkout fails with "Something went wrong."; checkout still opens on `localhost` in sandbox.

- [ ] **Step 4: Update runbook step 6**
  - Replace the "search 'test card'" sentence with the test cards from Global Constraints.
  - Check 10 expected becomes: Delivered with 200 and `{"ok":true,"duplicate":true}` (a replay keeps the same event id); no new key and no new email.
  - In check 5, change the simulator path to **Events → Simulations**.
  - Add rows:

| # | Do | Expected |
|---|---|---|
| 11 | Default payment link: on the alias, open **Buy Pro**, enter the Resend owner's address, then close the overlay without paying. In Paddle → **Transactions**, copy that unpaid transaction's `txn_` id. Open `https://<alias>/?_ptxn=<that id>`. | The checkout overlay opens for Pro Personal without clicking Buy. If nothing opens, log FAIL: the site must handle `_ptxn` before go-live. |
| 12 | Webhook retry: in **Events → Notifications**, edit the destination URL to `https://<sandbox-worker>/paddle/webhook-retry-test`. Send `adjustment.created` from **Events → Simulations** to it. When the log shows the first attempt failed (404), change the URL back within 40 seconds; Paddle sandbox retries at about 20 s and 1 min. If the simulator does not retry, repeat with a real Personal purchase (test card) instead and refund it afterwards. | A later attempt is delivered with 200 (`{"ok":true}`). A `401 INVALID_SIGNATURE` on the retry means retries keep the original timestamp: log FAIL and raise it, since the Worker's 60 s window would then reject live retries. |

- [ ] **Step 5: Sync the skill** (`SKILL.md`):
  - Phase 1 list adds: tax category `standard`, Personal quantity 1–1, currency conversion on, balance USD, sales tax inclusive, PayPal on, API key with only customer read. Destination path **Events → Notifications**. Phase 3 adds the default payment link `https://<alias>/` after the alias is known.
  - Phase 5: check 1 names `4242 4242 4242 4242` with CVV `100`; check 10 expected becomes "`duplicate:true`; no new key or email"; add rows 11 and 12 with the same meaning as the runbook, in the skill's shorter style.

- [ ] **Step 6: Verify the two files agree**

Run (from `ferry`): `grep -n "^| 1[0-2] " docs/monetization/paddle-sandbox-runbook.md agent-plugin/skills/ferry-sandbox-checklist/SKILL.md` → rows 10, 11, 12 in both files.
Run: `grep -n "4242 4242 4242 4242\|inclusive\|Default payment link\|Customers: read\|customer read" docs/monetization/paddle-sandbox-runbook.md agent-plugin/skills/ferry-sandbox-checklist/SKILL.md` → each term in both files (the API key wording may differ).
Run: `grep -n "Developer tools" docs/monetization/paddle-sandbox-runbook.md agent-plugin/skills/ferry-sandbox-checklist/SKILL.md` → no matches.

- [ ] **Step 7: Commit** (in `ferry`)

```bash
git add docs/monetization/paddle-sandbox-runbook.md agent-plugin/skills/ferry-sandbox-checklist/SKILL.md
git commit -m "docs: cover Paddle dashboard steps 01-03 in the sandbox runbook"
```
