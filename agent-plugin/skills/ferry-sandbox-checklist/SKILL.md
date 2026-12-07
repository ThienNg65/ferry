---
name: ferry-sandbox-checklist
description: Run Ferry's Paddle sandbox end-to-end test (website pricing → Paddle checkout → license Worker webhook → key email → activation in Ferry → refund/chargeback revocation). Use when setting up or running the sandbox license Worker (ferry-license-api-sandbox, wrangler --env sandbox), building Ferry against the sandbox, or working through the sandbox purchase checklist.
---

# Ferry Paddle sandbox checklist

The design is `docs/superpowers/specs/2026-12-05-paddle-sandbox-pricing-design.md` in the `ferry` repo (the flows behind each check are in `2026-12-04-monetization-phase1-flows.md`). If `docs/monetization/paddle-sandbox-runbook.md` exists, it is the source of exact commands; follow it and use this skill for the order, the stops and the log.

Production must stay untouched: no change to the top-level `workers/license-api/wrangler.toml` config, no sandbox records in production KV, no sandbox key trusted by release builds.

If the Paddle sandbox MCP server (`paddle-sandbox`, from Paddle's official Claude Code plugin) is connected, use it to read products, prices, transactions and adjustments. Confirm before any action it flags as destructive.

## Keep a log

Create `scratch/sandbox-run-<date>.md` (git-ignored scratch) with one line per step: step, expected, actual, PASS/FAIL. Write transaction ids and license ids there; never secrets.

## Phase 1: Paddle sandbox (OWNER)

Stop and hand over. The owner creates: Pro Personal $29 one-time, quantity 1–1 (with PPP price overrides in USD), Pro Commercial $59 one-time per unit, quantity 1–50, both with tax category `standard`; a client-side token; an API key with only customer read permission; and a notification destination (**Events → Notifications**) `https://<sandbox-worker>/paddle/webhook` for `transaction.completed`, `adjustment.created` and `adjustment.updated` only. The owner also sets: automatic currency conversion on, balance currency USD, sales tax inclusive, PayPal on. Ask for the two price ids (they are not secret) to put in config.

## Phase 2: Sandbox Worker

1. You may edit `workers/license-api/wrangler.toml` to add `[env.sandbox]`: `name = "ferry-license-api-sandbox"`, its own `[[env.sandbox.kv_namespaces]]` `LICENSE_KV` binding, `[env.sandbox.vars]` with `PADDLE_API_BASE = "https://sandbox-api.paddle.com"`, the sandbox price ids, `EMAIL_FROM` and `RESEND_ORIGIN_ALLOW` = the website preview branch alias. Declare `[env.sandbox.triggers] crons = ["*/15 * * * *"]` explicitly unless you have confirmed triggers inherit in the installed wrangler.
2. OWNER: create the sandbox KV namespace (`wrangler kv namespace create LICENSE_KV --env sandbox`) and give you its id.
3. OWNER: generate a sandbox keypair with `node workers/license-api/scripts/generate-keypair.mjs` and put every secret with `wrangler secret put <NAME> --env sandbox`: `LICENSE_PRIVATE_KEY`, `KEY_ENCRYPTION_SECRET`, `KEY_DERIVATION_SECRET`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_API_KEY`, `RESEND_API_KEY`, `ADMIN_API_SECRET`. Do not run these yourself and do not ask to see the values.
4. `npx wrangler deploy --env sandbox` from `workers/license-api/`, then `GET <sandbox-url>/health` → `{"ok":true}`.
5. Run the Worker's tests before and after the config change: they must not change.

## Phase 3: Website preview (OWNER for env vars)

OWNER sets Vercel Preview env vars scoped to the pricing branch: `NUXT_PUBLIC_PADDLE_ENV=sandbox`, `NUXT_PUBLIC_PADDLE_CLIENT_TOKEN`, `NUXT_PUBLIC_PADDLE_PRICE_PERSONAL`, `NUXT_PUBLIC_PADDLE_PRICE_COMMERCIAL`, `NUXT_PUBLIC_LICENSE_API_URL`. After the push, note the stable branch alias (`ferry-website-git-<branch>-<team>.vercel.app`), set it as the sandbox `RESEND_ORIGIN_ALLOW`, and redeploy the Worker. OWNER then sets Paddle's Default payment link (Checkout → Checkout settings) to `https://<alias>/`; without it every checkout fails with "Something went wrong."

## Phase 4: Ferry sandbox build

In one PowerShell window (the throwaway `APPDATA` keeps the release app's `license.json` and trial safe):

```powershell
$env:APPDATA = 'C:\ferry-sandbox\AppData'
$env:FERRY_LICENSE_API_URL = 'https://ferry-license-api-sandbox.<account>.workers.dev'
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
| 3 | Device limit, no VM: after activating on this PC, call `POST <sandbox-url>/license/activate` with `{"licenseKey":"<key>","machineHash":"<made-up 64 hex>"}` twice with two different hashes, then a third time with a new hash | First two return tokens; the third returns `403 {"error":"DEVICE_LIMIT"}`; `reset-devices.mjs --reset` (owner runs it) then shows `activations:0` |
| 4 | Refund the Personal purchase in Paddle | `adjustment.*` webhook; key revoked for new activations |
| 5 | Chargeback, then reversal | Revoked, then restored |
| 6 | Start a trial in the app | Trial active; day-12 reminder scheduled; buying cancels it |
| 7 | "Resend my key" on the preview site | Generic message; email arrives for an address with a purchase |
| 8 | Offline token paste | Token from `mint-offline-token.mjs` (sandbox key, owner runs it) activates |
| 9 | `reset-devices.mjs --api <sandbox-url> --txn <id> --resend-key` (owner runs it) | `200`, `emailed:true` |
| 10 | Replay a webhook from Paddle | `duplicate:true`; no new key or email |
| 11 | Close an unpaid checkout, then open `https://<alias>/?_ptxn=<its txn id>` | Checkout opens without clicking Buy (proves the default payment link) |
| 12 | Run last. Break the destination URL, send a simulated `adjustment.created`, keep it broken through the ~20 s retry, fix it before the ~1 min retry | The attempt 60 s or more after the first is delivered with 200 (`ok` or `duplicate`): PASS; `401 INVALID_SIGNATURE` on it: FAIL and report; no attempt that late: INCONCLUSIVE |

Finish with a summary: passed, failed (with the log line), and anything skipped and why.

## Never

- Never run `wrangler secret put`, enter keys, tokens or card data other than Paddle's published test cards, or read secret values back.
- Never deploy without `--env sandbox`, or touch the production Worker, KV or Vercel Production env.
- Never build or package a release with sandbox values.
