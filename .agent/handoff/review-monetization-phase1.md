# Review: Ferry Phase 1 licensing

- **Scope:** `f2348a6..7b2bca9` (`feat: add Phase 1 freemium licensing with Paddle license API`) plus the uncommitted crown `ProBadge.vue` changes.
- **Branch:** `add-marketing-docs`
- **Reviewed against:** `docs/superpowers/plans/2026-12-04-monetization-phase1.md`, the design and flows specs, `.agent/handoff/handoff-monetization-phase1.md`, `CLAUDE.md`, `.claude/PROJECT_MAP.md`.
- **Mode:** read-only. No source files were changed.

## 1. Verdict: safe after P0–P1 fixes

The client side holds up. Signature checks, the test override, the tab counter and the sidecar gates are sound, and every attack tried fell back to Free or `PRO_REQUIRED`. Two P1s break promises the plan makes:

- **A paid customer can end up with no key.** If the background delivery job is lost, or gives up after 24 h, no endpoint can get the key to them.
- **A Free user can't remove the first of two jump hosts.** That breaks the zero-hostage guarantee.

No P0 findings.

## 2. Findings

| ID | Sev | Area | File:line | Problem | Failing scenario | Suggested fix |
|---|---|---|---|---|---|---|
| F1 | **P1** | A5/B4 | `workers/license-api/src/index.ts:339-353, 358-391` | The `pending:` marker is written only inside `deliverKey`'s `catch`. The `email:` index is also written only inside `deliverKey`. | The `waitUntil` work is cut off, or `getJson` throws before the `try`. No pending marker exists, and `event:` is already set, so Paddle's retry is deduped. `/license/resend` finds no `email:` index, and `/admin/reset-devices` can't send email. The buyer paid and never gets a key, and there's no recovery tool. After the 24 h give-up the result is the same. | Write `pending:<licenseId>` together with `key:`/`txn:`, before `event:` and before returning 200. `deliverKey` already deletes it on success. Add an admin "resend by txnId" path. |
| F2 | **P1** | B5 | `src/main/license/gates.ts:56-59` | Hops are compared by array index (`prevHops[i]`). `SiteStore` (`SiteStore.ts:115-118`) and the form (`SiteFormDialog.vue:460`) match hops by `sourceIndex`. | A Free user has a saved site with hops [A, B] and removes A. The form sends [B with sourceIndex 1]. B is compared with A, so the gate sees a change and returns `PRO_REQUIRED`. The same happens on reorder. The test only covers removing *all* hops. | Compare with `prevHops[hop.sourceIndex]` when `sourceIndex >= 0`, and treat `-1`/undefined as a new hop. Add a test for removing the first of two hops. |
| F3 | P2 | A5 | `workers/license-api/src/index.ts:302-341` | `txn:` idempotency relies on KV read-then-write, and KV is eventually consistent. | Two concurrent deliveries of the same transaction create two keys, each with full `maxDevices`. A refund revokes only the key `txn:` points to, so the other key stays active. | Derive the key deterministically, for example from HMAC(`KEY_ENCRYPTION_SECRET`, txnId), so retries produce the same `licenseId`. Or use a Durable Object. |
| F4 | P2 | A3 | `vite.sidecar.config.mts:7` | The release guard checks that the key is present, not that it is a valid key. | A secret with a typo or a stray newline still builds. `createPublicKey` then fails at runtime, so every purchased key and trial fails with "not valid for this build". The only trace is the `license.public_key_invalid` log entry. | Call `createPublicKey(...)` in the config when `FERRY_RELEASE_BUILD=1` and fail the build if it throws. |
| F5 | P2 | D | `src/main/ipc/licenseGating.ipc.test.ts:136-148` | The tab-limit test only uses `quickConnect`. | Delete `this.enforceTabLimit(sessionId)` from `openFromSite` (`SessionManager.ts:365`), the main path, and every test still passes. | Add a third `session:open` with a `siteId`. |
| F6 | P2 | D | test files | Other lines whose removal no test catches: the duplicate jump-host gate (`requireJumpProxyForDuplicate`), the jump/proxy gate on both imports, `import-vault` slots, resend with a foreign Origin, admin with `ADMIN_API_SECRET` unset, and crash-between-KV-writes paths. | A refactor drops one of these and CI stays green. | Add one assertion each. |
| F7 | P2 | B7 | `TERMS.md:4` | `TERMS.md` still says Terms Version **1.2**, but its content changed and `LEGAL_POLICY_VERSION` / `PRIVACY.md` are 1.3. | Users re-accept "1.3" while the terms they read are labelled 1.2. | Bump the header to 1.3 and update the effective date. |
| F8 | P2 | Regression | `scripts/smoke-neutralino-package.mjs:714-731` | The live tail check now runs only when `FERRY_SMOKE_LICENSE_TOKEN` is set, and `release.yml` doesn't set it. | A packaged tail regression ships without being caught. Only the gate response is still checked. | Accept this and record it, or mint a CI-machine token in the release job. Weigh that against putting the private key in CI. |
| F9 | P3 | A6 | `workers/license-api/src/index.ts:561-562` | The Origin check only rejects a *different* Origin. Requests with no Origin header (curl) pass. | "Limited to ferryssh.com" holds only for browsers. The rate limits still cap abuse. | Require `origin === RESEND_ORIGIN_ALLOW`, or correct the wording in the docs. |
| F10 | P3 | A7 | `workers/license-api/src/index.ts:125-127, 435-436` | The size cap is applied after `req.text()` has read the whole body. | Large bodies are buffered before being rejected. | Check `content-length` first. |
| F11 | P3 | A7 | `workers/license-api/src/index.ts:457-492` | The trial email is never verified. | Anyone can claim a victim's email (their trial then gets 409) or send one reminder to any address, up to 10 per hour per IP. | Accept and document this, or verify the email first. |
| F12 | P3 | B2 | `src/main/license/LicenseService.ts:332-334` | 403 `REVOKED` and 429 `RATE_LIMITED` both show "That license key is not valid." | A refunded or rate-limited user is told their key is wrong. | Map `json.error` to specific messages. |
| F13 | P3 | B2 | `src/main/ssh/SessionManager.ts:742-745` | If `await import('ssh2')` rejects, the `pendingConnects` entry is never removed. | That entry now holds one of the two Free tab slots until restart. | Use `try/finally` around the import. |
| F14 | P3 | C4 | `src/renderer/src/components/shell/BottomDock.vue:425-438` (uncommitted) | The rail `UButton` now always has a default slot, so `square` becomes false (`Button.vue:110`) for **every** dock rail button. The crown also overlaps the `UChip` count on the tail tab. | Rail buttons change padding for Free and Pro users alike. | Add `square` to the rail button, and move the crown off the chip corner. |

### Checked and clean

- **Signature checks:** Ed25519 is verified over the exact `payloadB64` ASCII bytes. Nothing is persisted before the signature, machine and validity checks pass.
- **Tab counter:** it is race-free. `enforceTabLimit` and `pendingConnects.set` run in one synchronous stretch, and so do `pendingConnects.delete` and `sessions.set` (lines 745→791).
- **Quick-connect proxy:** it can't be bypassed. `resolveEffectiveProxy` uses the custom proxy only when `proxyMode === 'custom'`.
- **No other routes to Pro features:** `tail`, `monitor`, `previewSync`, `runSync` and `compareTrees` are reached only through gated handlers.
- **`sync:diffFiles`:** it is ungated, which is correct. The plan doesn't list single-file diff, and `EditorDialog` uses it outside sync.
- **Webhook:** HMAC over `ts:raw` with a 60 s tolerance, every `h1` checked, constant-time compare.
- **Admin endpoint:** fails closed when the secret is unset.
- **Key scripts:** none of them write or read the private key from a file.
- **Worker config:** the cron is configured, and `[vars]` holds no secrets.
- **Privacy:** sending the hostname is disclosed in `PRIVACY.md:61`.
- **CI:** `npm test` picks up the Worker tests.

## Known deviations

| Deviation | Verdict |
|---|---|
| Import and duplicate also gate jump-host/proxy | **Acceptable.** Without it, import is a bypass. |
| Validation runs before the gate | **Acceptable.** Bad input gets `VALIDATION`, and nothing runs ungated. |
| Auto-opening upgrade dialog, sometimes with a toast too | **Acceptable** UX overlap. |
| Renderer checks are advisory | **Acceptable.** Every sidecar gate is present. |
| No tier badge in `SiteTabBar` | **Acceptable**, cosmetic. |
| Codec duplicated in the Worker | **Acceptable.** The Worker signs and verifies the same `payloadB64`, and its tests verify tokens with the app's codec. |
| Placeholder price IDs | **Acceptable** for now, but the `pri_REPLACE_*` and KV `REPLACE_*` values must be real before deploy. |
| `LICENSE` unchanged | **Acceptable.** |
| Two pre-existing test failures | **Confirmed** as the only failures. |

## Verification run

| Command | Result |
|---|---|
| `npm run typecheck` | Passed |
| `npm run typecheck:worker` | Passed |
| Full vitest run | 1739 passed, 2 failed (`dpapiKey`, `AiCompanionService` TLS SAN), 83 skipped |
| Worker tests | 28/28 passed |
| `npm run build` | Passed. `out/sidecar/index.cjs` has 0 matches for `FERRY_TEST_LICENSE` and `__FERRY_ALLOW_TEST_OVERRIDE__`, and the override constant is gone entirely. |

Everything ran on Node v22.14.0, not the required 24.x.

## 3. What could not be verified

- **Packaging and the smoke test** (`npm run package`, `smoke:neutralino`): not run, because they need Node 24. No release build was made with a real key.
- **Worker on the real Cloudflare runtime:** the tests use Node WebCrypto with mocked KV, Paddle and Resend. The Ed25519 import/export names, KV eventual consistency, the time limit on `waitUntil` work and `scheduled()` are untested on the real runtime.
- **Resend `scheduled_at` up to day 12:** the flows doc says it allows up to 30 days, but Resend's docs were not checked.
- **Corporate-proxy offline paste and Device ID copy, and dialog focus traps:** not exercised in a running app.
- **Paddle payload shapes** (`items[].type`, `price.id`): taken from the code and the tests, not from live sandbox events.
