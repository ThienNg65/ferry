---
name: ferry-license-support
description: Handle Ferry Pro license support requests. Use when a customer lost their Ferry license key, needs the key resent, changed or lost a PC, hit the device limit, changed seat count, got a partial refund, or sits behind a corporate proxy and needs an offline activation token. Covers reset-devices.mjs, mint-offline-token.mjs and the /license/resend endpoint of the Ferry license Worker.
---

# Ferry license support

All tools live in the `ferry` repo under `workers/license-api/`. The Worker is `workers/license-api/src/index.ts`; the flows are in `docs/superpowers/specs/2026-12-04-monetization-phase1-flows.md`.

## First, pin the environment

Ask which Worker to act on and write the URL out in every command, using `--api <url>`:

- Production: `https://api.ferryssh.com` (the script default, so never rely on the default).
- Sandbox: `https://ferry-license-api-sandbox.<account>.workers.dev`.

Any write against production needs the human's explicit yes, given for that exact command.

## Request → action

| Customer says | Action |
|---|---|
| "I lost my key" (has the purchase email address) | Self-service first: the website "Resend my key" form, or `POST <api>/license/resend` with `{"email": "..."}`. It always answers `{ok:true}` and never reveals whether the address bought anything. 429 means the limit was hit (5 per IP, 3 per email, per hour). |
| Lost key, the purchase address works, but the email never arrived | `node workers/license-api/scripts/reset-devices.mjs --api <url> --txn <txn_id> --resend-key`. It always sends to the address stored on the license; no tool changes that address. |
| Lost key and the purchase address doesn't work (typo, closed mailbox) | Don't use `--resend-key`: it sends to the same unusable address. First verify the buyer: they give the Paddle transaction id, and the purchase details they state (date, amount, last 4 card digits) match that transaction in the Paddle dashboard. Then give them Pro with an offline token per device: they copy the machine hash from Ferry > Settings > License, and you run `mint-offline-token.mjs` with `--machine <64-hex> --tier <the license's tier> --license-id <licenseId>` (see the corporate proxy row). Stay within the license's device limit. |
| "My PC died" / "I hit the device limit" | `node workers/license-api/scripts/reset-devices.mjs --api <url> --txn <txn_id> --reset` (clears all activations; the customer re-activates on the devices they use) |
| Seat change or partial refund on Commercial | `... --txn <txn_id> --max-devices <N>`. Default is 3 per seat (`maxDevices = 3 × quantity`), allowed 1 to 3000. |
| Corporate proxy, app can't reach the Worker | Offline token: the customer copies the machine hash from Ferry > Settings > License (the "Paste offline activation token" section has a copy button). Then `node workers/license-api/scripts/mint-offline-token.mjs --machine <64-hex> --tier personal\|commercial [--updates-until YYYY-MM-DD] [--license-id <id>]`. The customer pastes the printed token into that same section. |

`--license <licenseId>` can replace `--txn` when you have the license id instead.

## Secrets: the human runs these

`reset-devices.mjs` needs `ADMIN_API_SECRET`. `mint-offline-token.mjs` needs the Ed25519 `LICENSE_PRIVATE_KEY` (env var or stdin only, never a file in the repo). Use the production key for production customers and the sandbox key for sandbox tests: a token signed with one fails in builds that trust the other.

Give the human the full command and let them run it in their own terminal, where they set the variable themselves. If they have already set it in the shell you share and tell you so, you may run the command, but never print, read back or log the variable.

## Reading the result

`reset-devices.mjs` prints the HTTP status and body, e.g. `200 {"ok":true,"licenseId":"...","activations":0,"maxDevices":3,"emailed":true}`. `401` = wrong or missing secret. `404` = no license for that txn/license id (check the environment). `emailed:false` = delivery failed; the Worker's 15-minute cron retries pending deliveries for 24 h.

## Never

- Never read, type, echo, store or commit `ADMIN_API_SECRET`, `LICENSE_PRIVATE_KEY`, `KEY_ENCRYPTION_SECRET`, `KEY_DERIVATION_SECRET`, Paddle API keys or Resend keys.
- Never run a production write without the human's yes for that command.
- Never tell a customer whether an email address has a purchase.
- Never mint an offline token without a real machine hash from the customer.
