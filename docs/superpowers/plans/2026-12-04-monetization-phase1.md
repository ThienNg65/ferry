# Ferry Phase 1 Pricing & Licensing — Implementation Plan (Paddle · Post-Audit Round 2)

> **Spec:** [2026-12-03-monetization-phase1-design.md](../specs/2026-12-03-monetization-phase1-design.md)
> **Audits:** [Round 1](../specs/2026-12-04-monetization-phase1-audit.md) · [Round 2](../specs/2026-12-04-monetization-phase1-audit-round2.md)
> **Flows:** [2026-12-04-monetization-phase1-flows.md](../specs/2026-12-04-monetization-phase1-flows.md)
> **Paddle Integration Reference:** [Paddle AI Guides](https://developer.paddle.com/get-started/ai) ([Claude Code](https://developer.paddle.com/get-started/ai/claude-code) · [Gemini CLI](https://developer.paddle.com/get-started/ai/gemini-cli/))
> **Goal:** Add Phase 1 Freemium licensing to Ferry — anonymous Free tier (3 saved sites, 2 concurrent tabs, full SFTP + SSH Terminal, allowed at work), opt-in 14-day server-signed Pro Trial, and **Paddle Billing**-backed Ed25519 offline Pro licenses with KV key registry, Resend key delivery, and 1-year update coverage data persisted for future renewal.

---

## Verified Paddle Eligibility & Pricing Confirmations (R2-22, R2-23)

> [!NOTE]
> Confirmed via official Paddle Help Center & Developer Docs (2026-12-04):
> 1. **R2-22 — Vietnam individual / sole trader seller (Confirmed):** Paddle's [Account Verification Overview](https://www.paddle.com/help/start/account-verification/what-is-account-verification) and [Business Identification Guide](https://www.paddle.com/help/start/account-verification/what-is-business-verification) state that business verification is *not required for individuals or sole traders*; individuals verify directly via Sumsub (government ID, proof of address, liveness check — [Identity Verification Guide](https://www.paddle.com/help/start/account-verification/what-is-identity-verification)). Vietnam is not on Paddle's [unsupported countries list](https://www.paddle.com/help/start/intro-to-paddle/which-countries-are-supported-by-paddle).
> 2. **R2-23 — `Paddle.PricePreview()` & VND/INR (Confirmed):** [Paddle.PricePreview()](https://developer.paddle.com/paddle-js/methods/paddle-pricepreview) auto-detects visitor location via IP (or accepts `address: { countryCode: "VN" | "IN" }` for testing). Both `VND` and `INR` are [supported currencies](https://developer.paddle.com/concepts/sell/supported-currencies); **dashboard note:** verify **VND** is explicitly enabled in Paddle's currency conversion settings ([VND changelog](https://updates.paddle.com/en/new-currency-update-vietnamese-dong-now-supported)), and do a quick sandbox check of `unit_price_overrides` output when wiring `ferryssh.com`.

---

## Goal Description

Turn Ferry into a proprietary Freemium Windows desktop application with zero runtime crypto/SDK bloat:
- **Zero external crypto/SDK dependencies in Ferry desktop:** Uses Node 24's built-in `crypto` (Ed25519) in the sidecar, existing `resolveWindowsRegPath()` for a one-way salted `MachineGuid` hash, and existing `openSafeConf()` + `readJsonWithLimit()` patterns.
- **Tiny \$0/mo backend (`workers/license-api/`):** One Cloudflare Worker + KV + 15-min Cron Trigger handles:
  - `POST /paddle/webhook` (`transaction.completed`, `adjustment.created`, `adjustment.updated`) — verifies `Paddle-Signature` (`ts:rawBody` HMAC-SHA256, 60 s tolerance, supports multiple `h1` values during secret rotation), responds 200 within Paddle's 5 s limit, performs customer email lookup (`GET /customers/{customer_id}` via `PADDLE_API_KEY`) and Resend delivery inside `ctx.waitUntil(...)`, stores keys AES-GCM encrypted (`KEY_ENCRYPTION_SECRET`) and idempotent on `txn:<txnId>`, writes `pending:<licenseId>` on email failure for Cron retry, and handles refunds/chargebacks/chargeback reversals.
  - `scheduled()` (15-min Cron Trigger) — lists **only** `pending:` KV prefix (stays within free-tier 1,000 list ops/day), retries failed key emails, deletes marker on success, stops and alerts after 24 h.
  - `POST /trial/start` — anti-reset 14-day Ed25519 trial token + Resend `scheduled_at` Day-12 reminder (stores Resend email ID in `trial:e:*` so it is cancelled via `POST /emails/{id}/cancel` if the user buys before Day 12).
  - `POST /license/activate` (per-IP rate-limited), `POST /license/deactivate` (token-authenticated — **B3**), `POST /license/resend` (CORS for `https://ferryssh.com` only, per-IP + per-email rate-limited).
  - `POST /admin/reset-devices` (bearer-secret protected; clears activations and/or updates `maxDevices` for dead-PC tickets and partial refunds — **P6, R2-4**).
- **Authoritative sidecar gates + friendly renderer soft-gates:** Every sidecar-backed Pro gate is enforced in Node (`PRO_REQUIRED`); `file_filters` is a renderer-only soft gate (**R2-10**). Includes inline **"Paste offline activation token"** field in Settings → License for corporate proxies (**F3**).

---

## Audit Decisions Locked In (Round 1 + Round 2)

- **Ownership & Tiers (R2-25 — JetBrains/Sublime model):**
  - **Free (\$0):** Usable anywhere, including at work (3 sites, 2 tabs, full SFTP + SSH Terminal).
  - **Pro Personal (\$29 USD / PPP ~\$14.50 USD via Paddle `unit_price_overrides`):** Bought and owned by an individual, usable anywhere including at work; license stays with the person (3 devices).
  - **Pro Commercial (\$59 USD/seat, flat globally):** Bought and owned by a company; VAT invoice + reassignable seats between staff (`3 * quantity` devices).
- **B1 + F8 + R2-11:** Pro stays active on every build once activated (Microsoft Store safe). `updatesUntil` and `licenseId` are persisted in token + KV now; direct-install updater `releaseDate` check (`latest.yml`), `__FERRY_BUILD_DATE__`, and 50% Year-2 renewal flow are deferred together until **~Month 10 (before Dec 2027)**.
- **B2 + R2-1:** Gate creating/modifying jump-host & proxy configs on `sites:create`, `sites:update`, `settings:setDefaultProxy` (non-null change), AND the quick-connect branch of `session:open` (`src/main/ipc/session.ipc.ts:78`). Never gate `openFromSite` for already-saved sites/default proxy.
- **R2-7 + R2-8 (macOS & CI):** Pause automatic Mac App Store releases by removing `release: [published]` from `.github/workflows/mas.yml` (keep `workflow_dispatch`). Move F2 empty-public-key check into `vite.sidecar.config.mts`, gated on `process.env.FERRY_RELEASE_BUILD === '1'` (set only in `release.yml` and `msix.yml`; `ci.yml` PR builds stay unblocked and add `npm run typecheck:worker`).
- **R2-9 (F1 `typeof` guard):** Guard Vitest override with `typeof __FERRY_ALLOW_TEST_OVERRIDE__ === 'undefined' && Boolean(process.env.VITEST)` (undefined under Vitest, compiled to `false` in `out/sidecar/index.cjs`). Verify stripped override by checking built `out/sidecar/index.cjs` (not inside Vitest).
- **A1–A8 (Accepted trade-offs):** Offline tokens survive refund (A1); `lastSeenAtMs` unsigned (A2); non-Windows fallback hash (A3); backup-restore deactivate loop (A4); salted `MachineGuid` hash disclosed as stable per-device ID in `PRIVACY.md` (A5); VPN/country-switching at checkout for PPP (A6 / R2-24); the trial email is not verified, so someone can claim another person's address (that person gets 409 but can still buy) or trigger at most one reminder per address (A7, revisit if the Worker logs show spikes of `TRIAL_ALREADY_USED`); the Free daily AI-chat counter is local and unsigned (like A2), so editing `license.json` or turning the clock back resets it, while `privacy:deleteAllData` keeps `license.json` and does not reset the counter (A8).

---

## Global Constraints

- **Node runtime:** Node.js `>=24.15.0` (built-in `node:crypto` Ed25519; zero new runtime npm packages in root `package.json`).
- **Free tier limits:** Max **3** saved sites (`FREE_MAX_SAVED_SITES = 3`), max **2** simultaneous connected/connecting session tabs (`FREE_MAX_ACTIVE_TABS = 2`), max **3** concurrent active live logs (`FREE_MAX_ACTIVE_TAILS = 3`), max **10** Companion AI chats/day (`FREE_MAX_AI_CHATS_PER_DAY = 10`). See [2026-12-04-pricing-feature-matrix.md](../specs/2026-12-04-pricing-feature-matrix.md).
- **Sidecar-enforced Pro gates (9):** `sites_limit`, `tabs_limit`, `folder_sync`, `resource_monitor` (Free gets 30s CPU/RAM/Storage summary without process details; Pro unlocks 1s-10s live polling & processes), `log_tail` (>3 concurrent), `jump_host` (create/modify/quick-connect), `proxy_profile` (create/modify/set-default/quick-connect), `port_forwarding` (`tunnels:start` + `autoStart` skip in `openFromSite`), `companion_ai` (>10/day).
- **Renderer-only soft gate (1 — R2-10):** `file_filters` (already-saved filters keep working and remain clearable on Free).
- **Zero-hostage data guarantee:** Expired trials and existing users with >3 sites keep full view, connect (up to 2 tabs, including saved jump-hosts/default proxy), non-Pro edit, delete, and export access.
- **Resend quota note (R2-17):** Free tier is 100 emails/day (3,000/month) shared by key delivery, resends, and trial reminders. Upgrade to Resend Pro before launch day (Show HN / Reddit) and log/alert on 429 quota errors.
- **IPC channel invariant:** `src/sidecar/channelCoverage.test.ts` asserts every non-host channel in `INVOKE_CHANNELS` has a registered sidecar handler.

---

## Review Focus (6 Failure Modes Pinned by Tests)

1. **System clock rollback & live in-app trial expiry (R2-14):** Rolling Windows clock backward respects monotonic `lastSeenAtMs`; a trial expiring while the app is open fires a timer in `LicenseService` and broadcasts `license:status-change` so the UI badge updates immediately without reload. *(Pinned in Task 1 & Task 2)*
2. **Existing >3 sites + saved jump-host/default proxy vs. Quick Connect bypass (B2, R2-1):** Pre-existing 5 sites (including saved jump-host & default proxy) connect/list/edit/delete/export freely; quick-connect with `jumpHosts` or `proxyMode: 'custom'` returns `PRO_REQUIRED`. *(Pinned in Task 4)*
3. **Shipped-binary `VITEST=1` bypass prevention (F1, R2-9):** Built `out/sidecar/index.cjs` compiles `__FERRY_ALLOW_TEST_OVERRIDE__` to `false` and strips the override branch (verified on the built bundle + packaged smoke test). *(Pinned in Task 2)*
4. **Paddle webhook security, 5 s budget, idempotency, customer lookup & refunds (R2-2, R2-3, R2-4, R2-16):** Rejects invalid/stale (>60 s) `Paddle-Signature`, supports multiple `h1` signatures, reuses existing key on `txn:<txnId>` retry, fetches customer email via `PADDLE_API_KEY` inside `ctx.waitUntil(...)`, writes `pending:<licenseId>` on Resend failure for 15-min Cron retry (giving up + alerting after 24 h), dedupes adjustments on `adjustment:<id>:<status>`, revokes full refunds & chargebacks (without requiring `approved` on chargeback), restores on `chargeback_reverse`, logs & leaves partial refunds intact. *(Pinned in Task 3)*
5. **Encrypted key resend & trial reminder cancel (R2-5, R2-15, R2-17):** `/license/resend` decrypts `encryptedKey` (`KEY_ENCRYPTION_SECRET`), is CORS-restricted to `https://ferryssh.com` for browsers; non-browser abuse is bounded by per-IP and per-email rate limits and an identical response for every address; purchasing with an email that has a scheduled trial reminder cancels the Resend email via `POST /emails/{id}/cancel`. *(Pinned in Task 3)*
6. **Tampered/copied/corrupt `license.json` & offline Worker errors:** Tampered byte or wrong `machineHash` falls back cleanly to `free`; corrupt JSON quarantined by `openSafeConf`; network error/timeout/5xx returns `LICENSE_ERROR` without wiping an existing valid token. *(Pinned in Task 2)*

---

## Proposed Changes

### Task 1: Shared License Types, Canonical Token Codec & IPC Contract

#### [NEW] `src/shared/license.ts`
- Constants: `FREE_MAX_SAVED_SITES = 3`, `FREE_MAX_ACTIVE_TABS = 2`, `LICENSE_TOKEN_PREFIX = 'ferry1'`.
- Types:
  - `ProFeatureId = 'sites_limit' | 'tabs_limit' | 'folder_sync' | 'resource_monitor' | 'log_tail' | 'jump_host' | 'proxy_profile' | 'file_filters'`
  - `LicenseTier = 'free' | 'trial' | 'personal' | 'commercial'`
  - `LicenseTokenPayload`:
    ```ts
    export interface LicenseTokenPayload {
      v: 1
      type: 'trial' | 'pro'
      tier: 'trial' | 'personal' | 'commercial'
      machineHash: string
      issuedAt: string
      expiresAt?: string      // ISO timestamp, required when type === 'trial'
      updatesUntil?: string   // YYYY-MM-DD, stored for Month-10 renewal & updater check (not enforced in Phase 1)
      licenseId?: string      // sha256(licenseKey) key ID in KV
      activationId?: string
    }
    ```
  - `LicenseStatus`:
    ```ts
    export interface LicenseStatus {
      tier: LicenseTier
      isPro: boolean
      source: 'none' | 'trial' | 'license'
      trialActive: boolean
      trialDaysLeft: number | null
      trialExpiresAt: string | null
      trialUsed: boolean
      updatesUntil: string | null
      maskedKey: string | null
      machineHash: string
    }
    ```
- Pure helpers: `parseSignedToken(token)`, `evaluateLicensePayload(payload, ctx)` (no `BUILD_DATE` comparison in Phase 1), `PRO_FEATURE_META`.

#### [NEW] `src/shared/license.test.ts`
- Unit tests for `parseSignedToken` and `evaluateLicensePayload`.

#### [MODIFY] `src/shared/contract.ts`, `src/main/ssh/errors.ts`, `src/main/ipc/envelope.ts`
- Re-export license types from `./license`; add `'PRO_REQUIRED' | 'LICENSE_ERROR'` to `IpcErrorCode` and optional `proFeature?: ProFeatureId` to `IpcErr`, `err()`, `SshError`, `envelope.ts`.
- Add `INVOKE_CHANNELS`: `licenseGetStatus`, `licenseStartTrial`, `licenseActivate`, `licenseImportToken`, `licenseDeactivate`.
- Add `EVENT_CHANNELS`: `licenseStatusChanged: 'license:status-change'`.
- Bump `LEGAL_POLICY_VERSION` from `'1.2'` to `'1.3'`.

---

### Task 2: Sidecar Machine Hash, Ed25519 Verification, Build Guards & LicenseService

#### [MODIFY] `vite.sidecar.config.mts`
- Fail build fast if `process.env.FERRY_RELEASE_BUILD === '1' && !process.env.FERRY_LICENSE_PUBLIC_KEY` *(F2, R2-7, R2-8 — covers every release build path without breaking PR `ci.yml` builds)*.
- Define:
  - `__FERRY_ALLOW_TEST_OVERRIDE__: 'false'` *(F1, R2-9)*
  - `__FERRY_LICENSE_PUBLIC_KEY__: JSON.stringify(process.env.FERRY_LICENSE_PUBLIC_KEY || '')`
  - `__FERRY_LICENSE_API_URL__: JSON.stringify(process.env.FERRY_LICENSE_API_URL || 'https://api.ferryssh.com')`
  - *(No `__FERRY_BUILD_DATE__` in Phase 1 — R2-11.)*

#### [NEW] `src/main/license/machineId.ts`
- `getMachineHash(): string` — reads Windows `HKLM\SOFTWARE\Microsoft\Cryptography\MachineGuid` via `execFileSync(resolveWindowsRegPath(), ...)` (cached per process), falling back to `${os.hostname()}:${os.userInfo().username}`. Returns lowercase hex `SHA-256('ferry:machine:v1:' + rawId)`.

#### [NEW] `src/main/license/LicenseService.ts`
- `LicenseService.getInstance()` singleton backed by `openSafeConf` (`configName: 'license'`, `schemaVersion: 1`).
- Lazy Vitest default *(F6, R2-9)*:
  ```ts
  declare const __FERRY_ALLOW_TEST_OVERRIDE__: boolean | undefined
  const ALLOW_TEST_OVERRIDE = typeof __FERRY_ALLOW_TEST_OVERRIDE__ === 'undefined' && Boolean(process.env.VITEST)
  ```
- **Live trial-expiry timer (R2-14):** Whenever an active trial token is loaded or saved, schedules a timer for `expiresAt` (clamped to `2_147_483_647` ms max, re-armed if longer, cleared on dispose/pro activation) that re-evaluates status and broadcasts `EVENT_CHANNELS.licenseStatusChanged` when the trial ends.
- Shared `verifyAndPersistToken(token, meta)` used by `startTrial`, `activate`, and `importOfflineToken` (F3).
- `deactivate()` sends `{ token }` to `POST ${apiUrl}/license/deactivate` (B3), then clears `signedToken`/`maskedKey`/`activationId` while retaining `trialUsed` and `lastSeenAtMs`.

#### [NEW] `src/main/license/LicenseService.test.ts`
- Tests Free, signed trial, clock rollback, live trial-expiry broadcast timer (fake timers), Pro personal/commercial, `importOfflineToken`, tampered signature, wrong `machineHash`, corrupt `license.json`, and mocked `fetch` errors.

#### [NEW] `src/main/ipc/license.ipc.ts` & [MODIFY] `src/main/ipc/registerSidecar.ts`
- Registers all 5 `license:*` invoke channels so `src/sidecar/channelCoverage.test.ts` stays green.

---

### Task 3: Cloudflare Worker License & Paddle Webhook API (`workers/license-api/`)

Zero external runtime dependencies (Web Crypto Ed25519 + HMAC-SHA256 + AES-GCM + `fetch` to Paddle & Resend).

#### [NEW] `workers/license-api/` (`wrangler.toml`, `package.json`, `tsconfig.json`, `src/index.ts`, `src/index.test.ts`)
- **Cron Trigger in `wrangler.toml`:** `crons = ["*/15 * * * *"]` *(R2-3)*.
- **Env vars:** `PADDLE_PERSONAL_PRICE_ID`, `PADDLE_COMMERCIAL_PRICE_ID`, `PADDLE_API_BASE` (default `https://api.paddle.com`), `EMAIL_FROM` (`Ferry <license@ferryssh.com>`), `RESEND_ORIGIN_ALLOW` (`https://ferryssh.com`).
- **Secrets (`wrangler secret put`):** `LICENSE_PRIVATE_KEY` (Ed25519 PKCS8 PEM), `KEY_ENCRYPTION_SECRET` (32-byte base64 AES-GCM key — **R2-5**), `PADDLE_WEBHOOK_SECRET`, `PADDLE_API_KEY` (**R2-2**), `RESEND_API_KEY` *(required)*, `ADMIN_API_SECRET`.
- **KV (`LICENSE_KV`) key layout:**
  - `event:<eventId>` → `"1"`
  - `txn:<txnId>` → `<licenseId>` *(idempotent key creation anchor — R2-3)*
  - `key:<licenseId>` (where `licenseId = sha256(key)`) → `{ licenseId, encryptedKey, maskedKey, tier, maxDevices, txnId, customerId, email, purchasedAt, updatesUntil, status: 'active' | 'revoked', activations: [...] }`
  - `pending:<licenseId>` → `{ licenseId, customerId, createdAtMs, attempts, lastError }` *(15-min Cron lists ONLY `pending:` prefix; deleted on send; dropped + alerted after 24 h — R2-3)*
  - `email:<sha256(normalizedEmail)>` → `[<licenseId>, ...]`
  - `adjustment:<adjustmentId>:<status>` → `"1"` *(dedupes adjustment replay — R2-4)*
  - `trial:m:<machineHash>` → `{ createdAt, expiresAt }`
  - `trial:e:<sha256(normalizedEmail)>` → `{ createdAt, expiresAt, reminderEmailId }` *(stores Resend scheduled ID for cancellation — R2-15)*
- **Routes:**
  - `GET /health` → `{ ok: true }`
  - `POST /paddle/webhook`:
    - Verifies `Paddle-Signature` (`ts=<unix>;h1=<hex>` with **60 s** tolerance, checking **every `h1=`** part for secret rotation — **R2-16**).
    - **`transaction.completed`**: dedupes on `event:<eventId>`; checks `txn:<txnId>` first and **reuses** existing key if present (**R2-3**), else maps `items[].price.id` → `'personal' | 'commercial'` (unknown price: log + 200), generates `FERRY-XXXX-XXXX-XXXX-XXXX`, encrypts with `KEY_ENCRYPTION_SECRET`, writes `key:*`, `txn:*`, `event:*`, and returns **`200` immediately** (well under 5 s). Inside `ctx.waitUntil(...)`: fetches `GET /customers/{customer_id}` using `PADDLE_API_KEY` (**R2-2**), updates `key:*` email + `email:*` index, cancels any matching scheduled trial reminder via `POST /emails/{id}/cancel` (**R2-15**), and sends the key via Resend; on any failure writes `pending:<licenseId>` for Cron retry (**R2-3**).
    - **`adjustment.created` & `adjustment.updated`** (**R2-4**): dedupes on `adjustment:<adjustment_id>:<status>`; looks up `txn:<transaction_id>`:
      - `action === 'refund' && status === 'approved'` with all items `type === 'full'`, OR `action === 'chargeback'` (regardless of status): set `status = 'revoked'`.
      - `action === 'chargeback_reverse'`: set `status = 'active'`.
      - `action === 'refund'` with `partial` item: log + leave key active (support adjusts `maxDevices` manually via `/admin/reset-devices`).
      - Ignore `credit`, `credit_reverse`, `chargeback_warning`, `chargeback_warning_reverse`.
  - `scheduled()` (15-min Cron): lists `prefix: 'pending:'`; for each marker, if `now - createdAtMs > 24h`, logs structured alert and deletes marker; otherwise completes customer lookup (if email missing) + Resend send and deletes marker on success.
  - `POST /trial/start`: validates email & 64-hex `machineHash`, enforces 1 claim per machine/email (409), schedules Day-12 reminder via Resend `scheduled_at` (with unsubscribe link) and stores `reminderEmailId` in `trial:e:*`, returns signed 14-day `ferry1.*` token.
  - `POST /license/activate`: per-IP rate-limited (**R2-18**), validates `FERRY-` key in KV (`status === 'active'`), reuses existing `activationId` for same `machineHash`, enforces `activations.length < maxDevices`, signs `ferry1.*` token (`licenseId`, `activationId`, `updatesUntil`).
  - `POST /license/deactivate` (**B3**): accepts `{ token }`, verifies Ed25519 signature, extracts `licenseId` + `activationId`, removes slot from KV.
  - `POST /license/resend` (**R2-5, R2-17**): CORS `Access-Control-Allow-Origin: https://ferryssh.com` on this route only (plus `OPTIONS` preflight); per-IP **and** per-target-email rate limit; decrypts `encryptedKey` for active keys under `email:<sha256(email)>` and emails via Resend; always returns generic `200 { ok: true }`.
  - `POST /admin/reset-devices` (**P6, R2-4**): bearer-protected (`ADMIN_API_SECRET`), accepts `{ licenseId | txnId, resetActivations?: boolean, maxDevices?: number }`.
- **Admin scripts (`workers/license-api/scripts/`):**
  - `generate-keypair.mjs` — prints Ed25519 PKCS8/SPKI PEMs + random 32-byte `KEY_ENCRYPTION_SECRET`.
  - `reset-devices.mjs` — 1-command CLI calling `POST /admin/reset-devices`.
  - `mint-offline-token.mjs` — 1-command CLI signing a `ferry1.*` token for a customer's `machineHash`; reads `LICENSE_PRIVATE_KEY` from env/stdin only, **never** from a file in the repo (**R2-19**).
- **Tests (`workers/license-api/src/index.test.ts`):** full coverage of signature verification (valid, bad, >60 s stale, multiple `h1`), `txn:<txnId>` retry reuse, `GET /customers/{id}` lookup & failure, `pending:<licenseId>` Cron retry & 24 h alert, all adjustment actions (`full` refund, `partial` refund, `chargeback`, `chargeback_reverse`, `credit`, duplicate replay), encrypted `/license/resend` + CORS + rate limits, trial reminder cancel on purchase, activate/deactivate-by-token, `/admin/reset-devices`.
- **Root `package.json`:** add `"typecheck:worker": "tsc -p workers/license-api/tsconfig.json --noEmit"`.

---

### Task 4: Authoritative Sidecar Feature Gates (Non-Destructive)

- `[MODIFY] src/main/ipc/sites.ipc.ts`:
  - `sites:create` & `sites:duplicate`: gate `sites_limit` (>=3), `jump_host`, `proxy_profile`.
  - `sites:update` (**B2**): always allow basic edits even if total sites >3; only gate when adding/modifying jump-hosts or switching to/editing `proxyMode === 'custom'`.
  - `sites:importJson` & `sites:importVault`: gate `sites_limit` if `existing + toCreate > 3`; all exports stay unrestricted.
- `[MODIFY] src/main/ipc/session.ipc.ts` (**R2-1**):
  - In the `request.quickConnect` branch (`session.ipc.ts:78`), call `requirePro('jump_host')` when `qc.jumpHosts?.length` and `requirePro('proxy_profile')` when `qc.proxyMode === 'custom'`. Leave `siteId` (`openFromSite`) ungated for jump-host/proxy.
- `[MODIFY] src/main/ssh/SessionManager.ts`:
  - Enforce `tabs_limit` (`activeSessionCount(sessionId) >= 2`) in `openFromSite` and `openQuickConnect`. Do **not** gate saved jump-hosts or default proxy at connect time (**B2**).
- `[MODIFY] src/main/ipc/sync.ipc.ts`, `monitor.ipc.ts`, `tail.ipc.ts`, `settings.ipc.ts`:
  - Gate `sync:preview|compare|run` (`folder_sync`), `monitor:start` (`resource_monitor`), `tail:start` (`log_tail`), and `settings:setDefaultProxy` when setting a non-null proxy that differs from current. Keep `privacy:deleteAllData` preserving `license.json`.
- `[NEW] src/main/ipc/licenseGating.ipc.test.ts`:
  - Verifies all 7 sidecar-enforced gates (including quick-connect jump-host/proxy — **R2-1**), verifies existing >3 sites and saved jump-host/default-proxy sites still connect/list/edit/delete/export, and verifies `'pro'` unlocks everything.

---

### Task 5: Renderer License Store, Upgrade Modal & Soft-Gate UI

- `[MODIFY] src/renderer/src/api.ts`: add `license:getStatus` to `QUIET_CHANNELS`; carry `proFeature` on `IpcError`.
- `[NEW] src/renderer/src/stores/license.store.ts` + `license.store.test.ts`: Pinia store for `status`, `load()`, `subscribe()`, `startTrial(email)`, `activate(key)`, `importOfflineToken(token)`, `deactivate()`.
- `[NEW] src/renderer/src/composables/useUpgradeDialog.ts` + `[NEW] UpgradeProDialog.vue`: contextual feature copy, Buy Ferry Pro (`ferryssh.com/#pricing`), Start 14-day Trial form with explicit Day-12 reminder consent copy (**F5**), and inline License Key activation.
- `[MODIFY] useSettingsDialog.ts` & `SettingsDialog.vue`: `License & Plan` tab with tier badge, `Updates covered through YYYY-MM-DD`, trial start, license key activate/deactivate, copyable `Device ID`, and collapsible **"Paste offline activation token"** field (**F3**).
- `[MODIFY]` Soft-gate UI touchpoints: `App.vue`, `SiteTabBar.vue`, `BottomDock.vue`, `FilePane.vue`/`FileToolbar.vue`, `FileVisibilityPopover.vue` (**R2-10**: renderer-only soft gate; already-saved filters keep working and remain clearable), `SessionManagerView.vue`, `SiteFormDialog.vue`, `ImportSessionsDialog.vue` (**F4**: pre-check remaining free site slots before batch import).

---

### Task 6: CI Workflows, Legal/Privacy Docs & Packaged Smoke Test Alignment

- `[MODIFY] .github/workflows/mas.yml` (**R2-7**): remove `release: [published]` trigger, keep `workflow_dispatch` only.
- `[MODIFY] .github/workflows/ci.yml` (**R2-8, F7**): add `npm run typecheck:worker` step in `checks` job (no `FERRY_RELEASE_BUILD`, so PR packaging/smoke runs cleanly with dev key).
- `[MODIFY] .github/workflows/release.yml` & `.github/workflows/msix.yml` (**R2-8**): set `FERRY_RELEASE_BUILD=1` and pass `FERRY_LICENSE_PUBLIC_KEY` and `FERRY_LICENSE_API_URL` secrets into build/package steps.
- `[MODIFY] PRIVACY.md` & `TERMS.md`: document Free (allowed at work), Personal (individual-owned, usable at work), Commercial (company-owned, reassignable seats + VAT invoice), Free zero-telemetry guarantee, opt-in trial email + Day-12 reminder consent/unsubscribe (**F5**), salted `MachineGuid` hash disclosed as stable per-device ID (**A5**), Paddle checkout/invoicing, and Resend key delivery.
- `[MODIFY] scripts/smoke-neutralino-package.mjs`: assert `license:getStatus` returns `tier: 'free'` and `tail:start` (line 708) returns `{ ok: false, code: 'PRO_REQUIRED', proFeature: 'log_tail' }` on unlicensed builds (plus optional Pro-token smoke check via `FERRY_SMOKE_LICENSE_TOKEN`).

---

## Verification Plan

### Automated Tests
1. `npm run typecheck`
2. `npm run typecheck:worker`
3. `npm test`
4. `npx vitest run workers/license-api/src/index.test.ts`
5. `npm run build` + verify `out/sidecar/index.cjs` does not contain the Vitest override branch (**R2-9**)
6. `npm run package; npm run smoke:neutralino`

### Manual Verification
1. **Fresh Free install:** `0 / 3 free sites`, SFTP + Terminal work, Pro triggers open contextual `UpgradeProDialog`, Quick Connect jump-host/custom-proxy gated, WinSCP/PuTTY import pre-checks 3-site cap.
2. **Existing >3 sites + saved jump-host/default proxy + saved file filters:** All keep connecting/working/editing/deleting/exporting without lockout.
3. **Trial flow & live expiry:** Start trial → Pro unlocks + Day-12 reminder scheduled in Resend; expiring trial updates badge live without reload; deleting `license.json` returns 409 "Trial already claimed".
4. **Paddle Sandbox end-to-end:** Complete Paddle sandbox checkout (Personal, PPP country override via `PricePreview`, Commercial `quantity=2`) → webhook returns 200 within 5 s, fetches customer email, delivers key via Resend (and cancels matching trial reminder) → activate in app → works offline → deactivate via signed token → full refund revokes key, `chargeback_reverse` restores key, `/license/resend` re-emails decrypted key.
5. **Offline token paste (F3) & Dead-PC reset (P6):** Mint offline token via `mint-offline-token.mjs` (env secret only) and paste in Settings → License; run `reset-devices.mjs` and verify slots reset.
