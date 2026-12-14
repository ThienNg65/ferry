# Paddle Dashboard Steps 01–03: Runbook Gaps Design

**Date:** 2026-12-05
**Repos:** `ferry` (runbook, agent skill) and `ferry-website` (one price field)
**Builds on:** [2026-12-05-paddle-sandbox-pricing-design.md](2026-12-05-paddle-sandbox-pricing-design.md), [paddle-sandbox-runbook.md](../../monetization/paddle-sandbox-runbook.md)
**Size:** small change (short design)

## Intent

Paddle's dashboard "Integrate with Paddle" guide has three steps: 01 Create your catalog, 02 Build your pricing page and checkout, 03 Handle fulfillment and provisioning. The owner wants the sandbox setup to follow that guide. Most of it is already in the runbook, the Worker and the website. This change fills the gaps so that following the runbook also completes Paddle's three steps.

The guide is written for subscription SaaS. Ferry sells one-time licenses, so the subscription parts are left out on purpose (see Non-goals).

## Goals

- Runbook step 1 (Paddle sandbox) gains the missing dashboard settings:
  - Product **tax category** `standard` (downloadable software, not SaaS).
  - Personal price quantity **1–1**; Commercial stays 1–50.
  - **Automatic currency conversion** on (My account → Settings → Currencies). PPP overrides stay per country.
  - **Sales tax: inclusive** (My account → Settings → Sales tax). Owner decision.
  - **Balance currency** USD (My account → Settings → Currencies).
  - **Default payment link** = `https://<branch alias>/` (Checkout → Checkout settings). Without it every checkout fails with "Something went wrong."
  - **Payment methods**: card (always on) and PayPal.
  - **API key** with only the permission to read customers (the Worker only calls `GET /customers/{id}`).
  - Client-side token path corrected to My account → Settings → Authentication.
- Runbook step 6 (checklist):
  - Names Paddle's sandbox test cards: `4242 4242 4242 4242` (no 3DS), `4000 0038 0000 0446` (3DS), `4000 0000 0000 0002` (declined), any name, a future expiry, CVV `100`.
  - Check 10 expects `{"ok":true,"duplicate":true}` (a replay keeps the same `event_id`).
  - New check: open `https://<branch alias>/?_ptxn=<txn id>` and confirm checkout opens. This proves the default payment link works.
  - New check: a webhook retry still passes the Worker's 60 s timestamp window. Point the destination at a wrong path for one purchase, fix it, and let Paddle's sandbox retry (it retries at about 20 s and 1 min) or replay it. Expected: delivered with 200.
- A table at the top of the runbook maps Paddle's 01/02/03 to the runbook steps that cover them, and lists what is left out and why.
- ferry-website `usePaddle.ts` reads `formattedUnitTotals.total` instead of `.subtotal`. With tax-inclusive pricing, `total` is the set price ($29 or the PPP override); `subtotal` is that price minus estimated tax.
- The `ferry-sandbox-checklist` skill is updated to match the runbook (setup list, test cards, the new checks).

## Non-goals

- `subscription.*` and `customer.*` webhooks, and subscription state mirroring: Ferry has no subscriptions, and the Worker reads the customer email when it needs it.
- Customer portal: Paddle receipts already carry the invoice; portal links need a new API permission and Worker code.
- Apple Pay and Google Pay: left for go-live (Apple Pay domain verification is not checked yet).
- Go-live steps (live catalog with new IDs, domain approval, live token, payment link and destination). The parent spec keeps live setup out of scope.
- Worker code changes, unless the retry check fails.
- IP allowlisting of Paddle's webhook addresses: the signature check already authenticates.

## Anti-goals

- The website shows a price lower than the buyer pays (the `subtotal` bug this fixes).
- Any change that makes the pricing section or Paddle.js appear with the flag off.
- The runbook and the skill disagree after this change.

## Constraints

- Secrets, tokens and keys are entered by the owner only; the runbook says where, never the values.
- The runbook's step order and its numbered checks stay in step with the skill's Phase 5 table.
- Commits use Conventional Commits with no AI attribution.

## Approaches

| Approach | Trade-off | Decision |
|---|---|---|
| **A. Fill gaps in the existing runbook** + one-line website fix + skill sync | One source of truth the skill already follows; the runbook order differs from Paddle's, so a mapping table bridges it. | **Picked by the owner.** |
| B. Separate checklist doc in Paddle's 01/02/03 order | Easy to tick against Paddle's screens, but a second copy of the same steps that drifts. | Rejected. |
| C. A plus a go-live section | Useful later, but live setup is a non-goal and unverifiable before account verification. | Rejected for now. |

## Calls made by Claude (owner can override)

- PayPal now, wallets at go-live.
- Default payment link points at the branch alias home page, which loads Paddle.js when the flag is on.
- Customer portal skipped.
- The webhook-retry check is a runbook check, with no code change unless it fails.

## Left to the builder

- Exact runbook wording and where each new line sits within steps 1 and 6.
- How the website test covers the `total` field (update the existing helper test or add a composable-level assertion).
- Whether the payment-link check and the retry check get new numbers (11, 12) or fold into existing checks; the skill must match either way.
