# Ferry Phase 1 Monetization — Design Audit

**Date:** 2026-12-04
**Audited:** [spec](2026-12-03-monetization-phase1-design.md),
[plan](../plans/2026-12-04-monetization-phase1.md),
[handoff](../../../.agent/handoff/handoff-monetization-phase1.md), against code at `8139ed0`.
**Diagrams:** [2026-12-04-monetization-phase1-flows.md](2026-12-04-monetization-phase1-flows.md)
**Status:** For verification by the planning session. No product code changed.

## Decision taken since the plan

- **Merchant of Record: Paddle** (not Polar.sh). See section P for what this changes in the plan.

## Verified correct

- Helpers the plan relies on exist as described: `resolveWindowsRegPath()`
  (`src/main/host/windowsSystemBinary.ts:17`), `openSafeConf()` (`src/main/host/storeHelpers.ts:71`),
  `readJsonWithLimit()` (`src/main/companion/httpJson.ts:5`), `LEGAL_POLICY_VERSION = '1.2'`
  (`src/shared/contract.ts:1125`).
- `SshError` constructor, `err()` and `envelope.ts` have the shapes Task 1 assumes; adding
  `proFeature` is a small additive change.
- Every channel Task 4 gates exists in `INVOKE_CHANNELS` (`sites:*`, `sync:preview|run|compare`,
  `monitor:start`, `tail:start`, `settings:setDefaultProxy`, `privacy:deleteAllData`, `session:open`).
- SSH clients are created only at `SessionManager.ts:756`; tail and transfers reuse sessions, so
  counting `connecting`/`connected` entries is a correct tab count.
- `ferry1.<payloadB64>.<sigB64>` signing over the base64 bytes avoids JSON canonicalization drift.
  Ed25519 is built into Node 24 and Workers WebCrypto, so no new dependencies.
- `vitest.config.ts` already loads `src/main/host/testHost.setup.ts` as a setup file.
- `scripts/smoke-neutralino-package.mjs` calls `tail:start` at line 708 (plan says ~705).

## B. Blocking — design contradicts itself (decide before Task 1)

**B1. Perpetual fallback vs. auto-update.**
- The spec makes the Microsoft Store the primary channel. The Store updates silently and users
  cannot roll back. When a Pro user's year ends, the Store moves them onto a build dated after
  `updatesUntil`, and they silently drop to Free. The "renew or roll back" prompt has nowhere to appear.
- Direct installs have the same gap: `UpdateManifest` (`src/main/update/SidecarUpdater.ts:77`) has no
  date field, and no task in the plan changes the updater.
- Options:
  - (a) Pro stays active on every build; only the in-app updater checks `updatesUntil`. Simple and
    Store-safe; Store users get new versions free after the year ends.
  - (b) Add a release date to `latest.yml`, check it before installing, accept the Store hole.

**B2. Connect-time gates lock existing users out.**
- Task 4 gates `jump_host` and `proxy_profile` inside `openFromSite`/`openQuickConnect`. Saved sites
  with jump hosts stop connecting on Free, which breaks the spec's "never lock saved sites" rule.
- `resolveEffectiveProxy` (`SessionManager.ts:79`) returns the app-wide default proxy for sites in
  `inherit` mode. A Free user who already set a corporate default proxy would fail every connection,
  including plain SFTP, which is promised Free.
- Fix: gate creating or changing jump-host/proxy config (as `sites:update` already plans), not using
  existing config. Or keep existing configs working for current users.
- Related product decision: current users also lose Monitor, Tail and Sync, which were free in the
  MIT build. They are the most likely to fork it. Consider a grace period or grandfathering.

**B3. Deactivate cannot work as planned.** The app stores only `maskedKey` + `activationId`, but the
deactivate call needs the full key. With Paddle this is resolved by design: the app sends its signed
token, the Worker verifies its own signature and removes the activation from KV (flows §2g).

## F. Fix inside the plan

- **F1. Test override is a free Pro unlock.** `setTestEntitlementOverride` is gated on
  `process.env.VITEST` at runtime in the shipped sidecar; `set VITEST=1` before launch unlocks Pro.
  Compile it out with a build-time define in `vite.sidecar.config.mts`.
- **F2. Build-time values fail silently.** Empty `FERRY_LICENSE_PUBLIC_KEY` means paying users get
  Free; `npm run package` should fail when it is empty. `FERRY_BUILD_DATE` falls back to
  `new Date()`, so rebuilding an old tag changes its date; use the tag's commit date in CI.
- **F3. Corporate networks.** Node `fetch` ignores the Windows system proxy; Commercial buyers are
  likely behind one. Add a manual activation path (paste a token generated on the website).
- **F4. Imports are one site at a time.** WinSCP/PuTTY import creates sites through `sites:create`
  one by one, so importing 5 on Free saves 3 then errors. Renderer should check free slots first.
- **F5. Trial email is unverified.** It adds no anti-abuse value (the machine hash does that). Keep it
  for the reminder, but the reminder needs consent wording and an unsubscribe link. Confirm Resend can
  schedule 12 days ahead; otherwise use a Worker Cron Trigger over KV.
- **F6. Setup-file import.** Importing `LicenseService` into `testHost.setup.ts` loads it for every
  renderer (jsdom) test. A lazy "Pro by default under Vitest unless overridden" flag inside
  `LicenseService` avoids that.
- **F7.** `workers/license-api` is not covered by `npm run typecheck`; add its own typecheck step.
- **F8.** Nothing sells or applies the 50% renewal; it needs a product and a token re-issue flow.

## P. Changes required by choosing Paddle

Paddle has no license-key feature, so the Worker becomes the key system. Task 3 grows:

- **P1. New route `POST /paddle/webhook`** for `transaction.completed`:
  - Verify the `Paddle-Signature` header (HMAC-SHA256 over `ts:rawBody` with
    `PADDLE_WEBHOOK_SECRET`), reject stale timestamps.
  - Dedupe by `event_id` in KV (Paddle retries on non-2xx).
  - Map price id to tier (`PADDLE_PERSONAL_PRICE_ID`, `PADDLE_COMMERCIAL_PRICE_ID`); Commercial
    `quantity` sets seats, `maxDevices = 3 x quantity`.
  - Generate `FERRY-` key with crypto randomness; store `key:<sha256(key)>` with tier, maxDevices,
    txnId, email, purchasedAt, `updatesUntil`, status, activations.
- **P2. Key delivery needs email, so Resend becomes required** (it was optional for the trial
  reminder). Handle Resend failure without losing the key, and add `POST /license/resend {email}`
  that re-emails keys to that address only (never returns them in the response).
- **P3. Refunds and chargebacks:** handle the adjustment webhook. Full refund or chargeback sets the
  key to `revoked`; partial Commercial refund lowers `maxDevices`. Tokens already on PCs stay valid
  offline (accepted, see A1).
- **P4. Activation and device limit move to KV** (`/license/activate` no longer calls an MoR API).
  Same `machineHash` reactivating reuses its slot. KV is eventually consistent, so two PCs at the same
  second can both get a slot; accept it, or use D1/Durable Objects if it matters.
- **P5. PPP:** either a `LOCAL50` discount limited to the Personal price, or Paddle per-country price
  overrides on the Personal price (automatic, no code to leak). Pick one.
- **P6. Dead-PC recovery:** Paddle has no portal for our devices. Need a support process or a
  "reset my devices" email link.
- **P7. Env/secrets change:** drop `POLAR_*`; add `PADDLE_WEBHOOK_SECRET`, price ids, `RESEND_API_KEY`
  (required), `LICENSE_PRIVATE_KEY`. Worker tests must cover signature verification, retries
  (idempotency), unknown price ids and refunds.
- **P8. Paddle onboarding** reviews the website: pricing, refund policy, terms and privacy pages must
  be live on `ferryssh.com` before approval. Payouts to Vietnam go through Payoneer or wire.

## A. Accepted trade-offs (document, don't fix)

- **A1.** No revalidation: a refunded or charged-back key stays Pro offline on PCs already activated.
  With a 14-day refund window this is a real but small abuse path.
- **A2.** `lastSeenAtMs` is unsigned in `license.json`; editing it defeats the clock-rollback check.
- **A3.** Where MachineGuid can't be read, the `hostname:username` fallback hash allows trial resets.
- **A4.** Deactivate, restore a backup of `license.json`, repeat: unlimited devices.
- **A5.** A salted MachineGuid hash is still a stable per-device ID; `PRIVACY.md` should say so.

## Open decisions for the planning session

1. B1: which perpetual-fallback rule (a or b).
2. B2: do existing jump-host and default-proxy configs keep working on Free; grandfather current users?
3. P5: PPP by discount code or by Paddle country prices.
4. F3: build manual (offline) activation in Phase 1 or later.
5. F8: renewal product and flow in Phase 1 or later.
6. P6: dead-PC recovery by support email or self-service link.
