# Paddle sandbox end-to-end runbook

Runs real Paddle sandbox purchases through the website pricing section, a separate sandbox Worker and a local Ferry build, without touching production. Design: [2026-12-05-paddle-sandbox-pricing-design.md](../superpowers/specs/2026-12-05-paddle-sandbox-pricing-design.md). The `ferry-sandbox-checklist` agent skill follows this file for commands; keep the step order and the 12 checks in step with its Phase 5 table.

Following this runbook also completes the three steps of Paddle's dashboard guide (Integrate with Paddle):

| Paddle dashboard step | Covered by |
|---|---|
| 01 Create your catalog | Step 1 (products, prices, tax category, quantity, currency conversion, PPP overrides) |
| 02 Build your pricing page and checkout | Step 1 (client token, sales tax, balance currency, payment methods), step 4 (default payment link), the website pricing section, checks 1, 2 and 11 |
| 03 Handle fulfillment and provisioning | Step 1 (notification destination, API key), the Worker's `/paddle/webhook`, checks 4, 5, 10 and 12 |

Left out on purpose: Paddle's `subscription.*` and `customer.*` events, subscription status mirroring and the customer portal, because Ferry sells one-time licenses. Apple Pay and Google Pay wait for go-live.

Values in `<angle brackets>` are yours to fill in. Secrets never go into this repo, a chat or a log. Run every command in PowerShell 7 unless it says otherwise. Paths are relative to the `ferry` repo root.

Keep a run log in `scratch/sandbox-run-<date>.md` (git-ignored): step, expected, actual, PASS/FAIL, plus transaction ids and license ids. No secrets.

## 1. Paddle sandbox

In the Paddle **sandbox** dashboard (`sandbox-vendors.paddle.com`):

1. **Catalog → Products → New product** `Ferry Pro Personal`, tax category **Standard digital goods** (`standard`, not SaaS), one-time price **$29 USD**, quantity min 1, max 1. Add country price overrides (`unit_price_overrides`) **in USD** for the PPP countries you want to test; the website strikes through `$29` only next to a lower USD price, so a converted local-currency price never looks like a discount. Copy the price id (`pri_…`).
2. **New product** `Ferry Pro Commercial`, tax category **Standard digital goods**, one-time price **$59 USD** per unit, quantity allowed 1–50 (the website stepper sends 1–50; the Worker accepts up to 1000). Copy the price id.
3. **My account → Settings → Authentication → Client-side tokens → New**. Copy the token (starts with `test_`).
4. **Events → Notifications → New destination**: URL `https://<sandbox-worker>/paddle/webhook` (fill in after step 3 below), events `transaction.completed`, `adjustment.created`, `adjustment.updated`, nothing else (no `subscription.*`, no `customer.*`). Copy its secret key for `PADDLE_WEBHOOK_SECRET`.
5. **My account → Settings → Authentication → API keys → New** for `PADDLE_API_KEY`, with only the **Customers: read** permission (the Worker only calls `GET /customers/{id}` to read the buyer's email).
6. **My account → Settings → Currencies**: turn on automatic currency conversion for all currencies (countries without an override then see a local price), and set the balance currency to **USD**.
7. **My account → Settings → Sales tax**: prices are **inclusive** of tax. The website shows Paddle's tax-inclusive total, so the price on the card is what the buyer pays.
8. **Checkout → Checkout settings → Payment methods**: turn on **PayPal**. Card is always on.

The default payment link is set in step 4, once the website's branch alias exists.

Expected: two `pri_` ids, one `test_` client token, a destination secret and an API key, all from the sandbox account; sales tax inclusive, currency conversion on, balance currency USD, PayPal on.

## 2. Keys

```powershell
node workers/license-api/scripts/generate-keypair.mjs
```

Run it in your own terminal, not in an agent session, and clear the scrollback afterwards (`Clear-Host`): it prints the private key and both secrets.

Expected: four PEM/base64 blocks: `LICENSE_PRIVATE_KEY`, `LICENSE_PUBLIC_KEY`, `KEY_ENCRYPTION_SECRET`, `KEY_DERIVATION_SECRET`. Nothing is written to disk. Store all four in your password manager under a **sandbox** entry, separate from production. Save the public key (not secret) to `C:\ferry-sandbox\sandbox-public.pem` for step 5. Also generate an `ADMIN_API_SECRET` (any long random string) and store it with them.

## 3. Cloudflare sandbox Worker

From `workers/license-api/`:

```powershell
npx --registry=https://registry.npmjs.org wrangler@4 kv namespace create LICENSE_KV --env sandbox
```

Expected: a namespace id. Put it in `wrangler.toml` under `[[env.sandbox.kv_namespaces]]` (replace `REPLACE_WITH_SANDBOX_KV_NAMESPACE_ID`), and the two sandbox price ids in `[env.sandbox.vars]`. Decline any offer from wrangler to edit the top-level config.

Put each secret. The private key is a multi-line PEM, and wrangler's prompt reads only one line, so pipe it in: copy the sandbox `LICENSE_PRIVATE_KEY` PEM from the password manager, then run

```powershell
Get-Clipboard -Raw | npx --registry=https://registry.npmjs.org wrangler@4 secret put LICENSE_PRIVATE_KEY --env sandbox
Set-Clipboard -Value ' '
```

For the other secrets (single-line values), wrangler prompts; paste each from the password manager:

```powershell
npx --registry=https://registry.npmjs.org wrangler@4 secret put KEY_ENCRYPTION_SECRET --env sandbox
npx --registry=https://registry.npmjs.org wrangler@4 secret put KEY_DERIVATION_SECRET --env sandbox
npx --registry=https://registry.npmjs.org wrangler@4 secret put PADDLE_WEBHOOK_SECRET --env sandbox
npx --registry=https://registry.npmjs.org wrangler@4 secret put PADDLE_API_KEY --env sandbox
npx --registry=https://registry.npmjs.org wrangler@4 secret put RESEND_API_KEY --env sandbox
npx --registry=https://registry.npmjs.org wrangler@4 secret put ADMIN_API_SECRET --env sandbox
```

Deploy and check:

```powershell
npx --registry=https://registry.npmjs.org wrangler@4 deploy --env sandbox
curl.exe -s https://<sandbox-worker>/health
curl.exe -s -w " %{http_code}" -X POST https://<sandbox-worker>/trial/start -H "content-type: application/json" --data-raw "{`"email`":`"smoke-test@example.com`",`"machineHash`":`"$('f' * 64)`"}"
```

Expected: the deploy prints `ferry-license-api-sandbox` and its `*.workers.dev` URL (`<sandbox-worker>` from here on); `/health` returns `{"ok":true}`. `/health` never touches the signing key, so the second call checks it: it returns `{"token":"…","expiresAt":"…"} 200`. A `500` means `LICENSE_PRIVATE_KEY` was stored wrongly (often only its first line): put it again with the pipe above. The smoke address and the `f…f` hash use up nothing that the checks below need. Go back to Paddle step 1.4 and set the destination URL.

- `EMAIL_FROM` is Resend's test sender `onboarding@resend.dev`. It only delivers to the Resend account owner's address, so **buy with that address** in every check below.
- Every `wrangler` command here carries `--env sandbox`. With `[env.sandbox]` in the file, a production deploy should say so explicitly: `wrangler deploy --env=""` (a bare `wrangler deploy` still targets production but now warns).

## 4. Vercel preview

In the `ferry-website` Vercel project, **Settings → Environment Variables**, add each as **Preview** and scope it to the branch `pricing-sandbox` only (never Production):

| Name | Value |
|---|---|
| `NUXT_PUBLIC_PADDLE_ENV` | `sandbox` |
| `NUXT_PUBLIC_PADDLE_CLIENT_TOKEN` | `<test_ client token>` |
| `NUXT_PUBLIC_PADDLE_PRICE_PERSONAL` | `<sandbox personal pri_ id>` |
| `NUXT_PUBLIC_PADDLE_PRICE_COMMERCIAL` | `<sandbox commercial pri_ id>` |
| `NUXT_PUBLIC_LICENSE_API_URL` | `https://<sandbox-worker>` |

Then push the branch from `ferry-website`:

```powershell
git push -u origin pricing-sandbox
```

Expected: a Preview deployment whose home page shows the test-mode banner and the pricing section at `/#pricing`. Copy the **stable branch alias** (`ferry-website-git-pricing-sandbox-<team>.vercel.app`, not the per-commit URL) into `RESEND_ORIGIN_ALLOW` under `[env.sandbox.vars]` as `https://<alias>`, then go back to the `ferry` repo's `workers/license-api/` folder and redeploy the Worker:

```powershell
npx --registry=https://registry.npmjs.org wrangler@4 deploy --env sandbox
```

In Paddle, **Checkout → Checkout settings → Default payment link**: `https://<alias>/`. Without it, every checkout fails with "Something went wrong." (Checkout still opens on `localhost` in sandbox.) Check 11 proves the link works.

Previews are behind Vercel Deployment Protection by default. Turn it off for this preview only if someone without a Vercel login must test.

## 5. Sandbox Ferry build

One PowerShell window, from the `ferry` repo root:

```powershell
New-Item -ItemType Directory -Force C:\ferry-sandbox\AppData | Out-Null
$env:APPDATA = 'C:\ferry-sandbox\AppData'
$env:FERRY_LICENSE_API_URL = 'https://<sandbox-worker>'
$env:FERRY_LICENSE_PUBLIC_KEY = Get-Content -Raw C:\ferry-sandbox\sandbox-public.pem
npm run dev
```

Expected: Ferry starts on the Free plan. After the first license action, `C:\ferry-sandbox\AppData\Ferry\license.json` exists and the normal `%USERPROFILE%\AppData\Roaming\Ferry\license.json` is unchanged (compare its timestamp before and after). If the sidecar writes to the normal folder instead, stop: the fallback is a second Windows user account.

The sandbox public key differs from production, so sandbox tokens fail in release builds and production tokens fail here. Never package or release with these variables set.

## 6. Checklist

Pay only with Paddle's sandbox test cards: `4242 4242 4242 4242` (valid, no 3DS), `4000 0038 0000 0446` (valid, with 3DS), `4000 0000 0000 0002` (declined). Any name, any future expiry, CVV `100`. Log each result.

For the admin script, set the secret in your own shell without echoing it (repeat in each new window):

```powershell
$env:ADMIN_API_SECRET = Read-Host 'ADMIN_API_SECRET' -MaskInput
```

| # | Do | Expected |
|---|---|---|
| 1 | On the preview, **Personal → Buy Pro**, pay with a test card using the Resend owner's address. | Inline "Payment received…" message; Paddle notification log shows `transaction.completed` delivered with 200; key email `FERRY-XXXX-XXXX-XXXX-XXXX (personal, up to 3 devices)`; Ferry → Settings → License → activate shows Pro Personal. Log the `txn_` id as `<txn-personal>`. |
| 2 | **Business → Buy for your team** with 2 seats. | Key email reads `(commercial, up to 6 devices)`. Log `<txn-commercial>`. |
| 3 | Device limit with the Personal key (already active on this PC): run the activate call below with hash `a…a`, then `b…b`, then `c…c`. Then reset. | `a` and `b` return `{"token":…}`; `c` returns `403 {"error":"DEVICE_LIMIT"}`; reset prints `200 {"ok":true,…,"activations":0,"maxDevices":3}`. |
| 4 | In Paddle, refund `<txn-personal>` in full and approve it. Then run the activate call with hash `d…d`. | `adjustment.created`/`adjustment.updated` delivered with 200; activate returns `403 {"error":"REVOKED"}`. The sandbox app that is already activated stays Pro (accepted: tokens are offline-verified). |
| 5 | Chargeback then reversal on `<txn-commercial>`: **Events → Simulations**, send `adjustment.created` to the sandbox destination with the payload edited to `transaction_id` = `<txn-commercial>`, a fresh `id`, `action` = `chargeback`; activate with the commercial key → then send another with a new `id` and `action` = `chargeback_reverse`; activate again. | First activate `403 {"error":"REVOKED"}`, second returns a token. If the simulator does not let you edit the payload, log SKIPPED (the Worker's unit tests cover both actions). |
| 6 | Trial, in a **second** throwaway folder: same window, `$env:APPDATA = 'C:\ferry-sandbox\AppData-trial'`, `npm run dev`, start the 14-day trial with the Resend owner's address. Then buy Pro Personal again on the preview with that address. | Trial active in the app; Resend dashboard → Emails lists "Your Ferry Pro trial ends in 2 days" scheduled for day 12; after the purchase that email shows as canceled. |
| 7 | On the preview opened at the **branch alias** URL from step 4 (not a per-commit URL from Vercel's bot comment: the Worker accepts only that one origin, anything else shows "Something went wrong"), **Resend my key** with the Resend owner's address. | "If that address has a purchase, the key is on its way."; an email with every active key for that address arrives. A 4th try with the same address within the hour shows "Too many requests. Try again in an hour." |
| 8 | Offline token, in a **fresh** folder so the app starts on Free: close Ferry, `$env:APPDATA = 'C:\ferry-sandbox\AppData-offline'`, `npm run dev`. Copy the machine hash from Ferry → Settings → License, mint (below) and paste the token into "Paste offline activation token". | Before the paste the app shows Free; after it, Pro Personal. |
| 9 | `reset-devices.mjs --resend-key` on `<txn-commercial>` (below). | `200 {"ok":true,…,"maxDevices":6,"emailed":true}` and the key email arrives again. |
| 10 | In Paddle's notification log, replay the `transaction.completed` event of `<txn-commercial>`. | Delivered with 200 and `{"ok":true,"duplicate":true}` (a replay keeps the same event id); no new key and no new email. |
| 11 | Default payment link: on the alias, open **Buy Pro**, enter the Resend owner's address, then close the overlay without paying. In Paddle → **Transactions**, copy that unpaid transaction's `txn_` id. Open `https://<alias>/?_ptxn=<that id>`. | The checkout overlay opens for Pro Personal without clicking Buy. If nothing opens, log FAIL: the site must handle `_ptxn` before go-live. |
| 12 | Webhook retry (run it last, with nothing else in flight: it breaks the only sandbox destination for about a minute): in **Events → Notifications**, edit the destination URL to `https://<sandbox-worker>/paddle/webhook-retry-test`. Send `adjustment.created` from **Events → Simulations** to it. Leave the URL broken through the first retry (about 20 s), then change it back before the next one (about 1 min). Only an attempt at least 60 s after the first one tests anything: log each attempt's time and, if the log shows request headers, the `ts=` in `Paddle-Signature`. If the simulator does not retry, repeat with a real Personal purchase (test card) instead and refund it afterwards. | The attempt 60 s or more after the first is delivered with 200 (`{"ok":true}`, or `{"ok":true,"duplicate":true}` if that simulated adjustment was sent before): PASS. A `401 INVALID_SIGNATURE` on it means retries keep the original timestamp: log FAIL and raise it, since the Worker's 60 s window would then reject live retries. If no attempt lands 60 s or more after the first, log INCONCLUSIVE, not PASS. |

Activate call (checks 3–5; `<key>` is the full `FERRY-…` key from the email):

```powershell
curl.exe -s -w " %{http_code}" -X POST https://<sandbox-worker>/license/activate -H "content-type: application/json" --data-raw "{`"licenseKey`":`"<key>`",`"machineHash`":`"$('a' * 64)`"}"
```

Reset (check 3) and resend (check 9):

```powershell
node workers/license-api/scripts/reset-devices.mjs --api https://<sandbox-worker> --txn <txn-personal> --reset
node workers/license-api/scripts/reset-devices.mjs --api https://<sandbox-worker> --txn <txn-commercial> --resend-key
```

Always pass `--api`: without it the script uses `FERRY_LICENSE_API_URL` if set, otherwise the production Worker. `401` means the secret is wrong, `404` means no license for that transaction in this KV.

Offline token (check 8): copy the **sandbox** `LICENSE_PRIVATE_KEY` PEM from the password manager, then pipe it in on stdin (never a file in the repo) and clear the clipboard. Windows clipboard history (Win+V) keeps a copy; delete that entry or turn history off for the run.

```powershell
Get-Clipboard -Raw | node workers/license-api/scripts/mint-offline-token.mjs --machine <64-hex machine hash> --tier personal
Set-Clipboard -Value ' '
```

## 7. Cleanup

- Remove the `C:\ferry-sandbox` folders when done; the release app's data in `%APPDATA%\Ferry` was never touched.
- The sandbox KV can be wiped or deleted at any time. Nothing in it matters to production.
- Never copy a sandbox value (keys, tokens, price ids, KV id) into production secrets, `[vars]` or Vercel Production env vars.
