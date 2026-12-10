---
name: ferry-sandbox-checklist
description: Run Ferry's Paddle sandbox end-to-end test (website pricing → Paddle checkout → license API webhook → key email → activation in Ferry → refund/chargeback revocation). Use when setting up or running the sandbox website preview and Neon sandbox branch, building Ferry against the sandbox, or working through the sandbox purchase checklist.
---

# Ferry Paddle sandbox checklist

The design is `docs/superpowers/specs/2026-12-05-paddle-sandbox-pricing-design.md` in the `ferry` repo (the flows behind each check are in `2026-12-04-monetization-phase1-flows.md`). If `docs/monetization/paddle-sandbox-runbook.md` exists, it is the source of exact commands; follow it and use this skill for the order, the stops and the log.

Production must stay untouched: no sandbox records in the production database, no sandbox values in Vercel Production env vars, no sandbox key trusted by release builds.

If the Paddle sandbox MCP server (`paddle-sandbox`, from Paddle's official Claude Code plugin) is connected, use it to read products, prices, transactions and adjustments. Confirm before any action it flags as destructive.

## Keep a log

Create `scratch/sandbox-run-<date>.md` (git-ignored scratch) with one line per step: step, expected, actual, PASS/FAIL. Write transaction ids and license ids there; never secrets.

## Phase 1: Paddle sandbox (OWNER)

Stop and hand over. The owner creates: Pro Personal $29 one-time, quantity 1–1 (with PPP price overrides in USD), Pro Commercial $59 one-time per unit, quantity 1–50, both with tax category `standard`; a client-side token; an API key with only customer read permission; and a notification destination (**Events → Notifications**) `https://<alias>/api/paddle/webhook` for `transaction.completed`, `adjustment.created` and `adjustment.updated` only. The owner also sets: automatic currency conversion on, balance currency USD, sales tax inclusive, PayPal on. Ask for the two price ids (they are not secret) to put in config.

## Phase 2: Sandbox database and keys

1. OWNER: use the Neon **sandbox** branch, copy its pooled connection string for `DATABASE_URL`, and run `server/db/migrations/001_paddle_billing.sql` and `002_licensing.sql` there (see `ferry-website/docs/environment-variables-guide.md`).
2. OWNER: generate a sandbox keypair with `node scripts/license/generate-keypair.mjs` and set the secrets as Vercel Preview variables scoped to the pricing branch: `DATABASE_URL`, `LICENSE_PRIVATE_KEY`, `KEY_ENCRYPTION_SECRET`, `KEY_DERIVATION_SECRET`, `PADDLE_NOTIFICATION_WEBHOOK_SECRET`, `PADDLE_API_KEY`, `RESEND_API_KEY`, `SESSION_SECRET`, `ADMIN_API_SECRET`. Do not set them yourself and do not ask to see the values.

## Phase 3: Website preview (OWNER for env vars)

OWNER sets Vercel Preview env vars scoped to the pricing branch: `NUXT_PUBLIC_PADDLE_ENV=sandbox`, `NUXT_PUBLIC_PADDLE_CLIENT_TOKEN`, `NUXT_PUBLIC_PADDLE_PRICE_MONTHLY`, `NUXT_PUBLIC_PADDLE_PRICE_ANNUAL`, `NUXT_PUBLIC_PADDLE_PRICE_ONE_TIME`. After the push, note the stable branch alias (`ferry-website-git-<branch>-<team>.vercel.app`); the API is at `https://<alias>/api`. Smoke it with `POST /api/trial/start`. OWNER then sets Paddle's Default payment link (Checkout → Checkout settings) to `https://<alias>/`; without it every checkout fails with "Something went wrong."

## Phase 4: Ferry sandbox build

In one PowerShell window (the throwaway `APPDATA` keeps the release app's `license.json` and trial safe):

```powershell
$env:APPDATA = 'C:\ferry-sandbox\AppData'
$env:FERRY_LICENSE_API_URL = 'https://<alias>/api'
$env:FERRY_LICENSE_PUBLIC_KEY = '<sandbox public key PEM>'
npm run dev
```

Confirm the sidecar wrote under `C:\ferry-sandbox\AppData\Ferry`, not `%USERPROFILE%\AppData\Roaming\Ferry`. If not, stop and report: the fallback is a second Windows user account.

## Phase 5: Checklist

Each item: do it, compare with the expected result, log it.

| # | Check | Expected |
|---|---|---|
| 1 | Buy Pro Personal with test card `4242 4242 4242 4242`, any future expiry, CVV `100` | Webhook 200; key email arrives; activating in the sandbox build shows Pro Personal |
| 2 | Buy Pro Commercial, 2 seats | Key with `maxDevices` 6 |
| 3 | Device limit, no VM: after activating on this PC, call `POST https://<alias>/api/license/activate` with `{"licenseKey":"<key>","machineHash":"<made-up 64 hex>"}` twice with two different hashes, then a third time with a new hash | First two return tokens; the third returns `403 {"error":"DEVICE_LIMIT"}`; `reset-devices.mjs --reset` (owner runs it) then shows `activations:0` |
| 4 | Refund the Personal purchase in Paddle | `adjustment.*` webhook; key revoked for new activations |
| 5 | Chargeback, then reversal | Revoked, then restored |
| 6 | Start a trial in the app | Trial active; day-5 reminder scheduled; buying cancels it |
| 7 | "Resend my key" on the preview site | Generic message; email arrives for an address with a purchase |
| 8 | Offline token paste | Token from `mint-offline-token.mjs --billing one-time` (sandbox key, owner runs it) activates |
| 9 | `reset-devices.mjs --api https://<alias>/api --txn <id> --resend-key` (owner runs it) | `200`, `emailed:true` |
| 10 | Replay a webhook from Paddle | `duplicate:true`; no new key or email |
| 11 | Close an unpaid checkout, then open `https://<alias>/?_ptxn=<its txn id>` | Checkout opens without clicking Buy (proves the default payment link) |
| 12 | Run last. Break the destination URL, send a simulated `adjustment.created`, keep it broken through the ~20 s retry, fix it before the ~1 min retry | The attempt 60 s or more after the first is delivered with 200 (`ok` or `duplicate`): PASS; `401 INVALID_SIGNATURE` on it: FAIL and report; no attempt that late: INCONCLUSIVE |

Finish with a summary: passed, failed (with the log line), and anything skipped and why.

## Never

- Never enter keys, tokens or card data other than Paddle's published test cards, or read secret values back.
- Never touch the production database, Neon production branch or Vercel Production env.
- Never build or package a release with sandbox values.
