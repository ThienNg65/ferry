# Prompt: fix Phase 1 licensing review findings

Paste everything below the line into a new session.

---

Fix the review findings for the Phase 1 licensing work in `C:\toys\ferry-dev\ferry`, branch `add-marketing-docs`. The full review, with file:line references and failing scenarios, is `.agent/handoff/review-monetization-phase1.md`. Read it and `CLAUDE.md` first. The working tree has uncommitted crown-badge changes (`ProBadge.vue` and 8 renderer files). Keep them.

Make each fix the smallest change that solves it. Each code fix gets a test that fails without the fix. Add no new runtime dependencies.

## Do

1. **F1 (P1), `workers/license-api/src/index.ts`:**
   - In `handleTransactionCompleted`, write `pending:<licenseId>` (a `PendingMarker` with `attempts: 0`) after `key:`/`txn:` and before `event:`, so a lost `waitUntil` is still retried by the cron. `deliverKey` already deletes the marker on success.
   - Add an admin action to `/admin/reset-devices`, `resendKey: true` by `txnId` or `licenseId`, that clears `emailedAt` and calls `deliverKey`. Also accept it in `scripts/reset-devices.mjs`.
   - Tests:
     - after a webhook whose `waitUntil` is never awaited, a `pending:` marker exists and `runPendingRetry` delivers the key;
     - admin resend works and returns 401 without the secret.
2. **F2 (P1), `src/main/license/gates.ts`, `requireJumpProxyForUpdate`:**
   - Compare each incoming hop with `prevHops[hop.sourceIndex]` when `sourceIndex >= 0`.
   - Treat `-1` or undefined as a new hop, which still needs Pro.
   - Tests in `licenseGating.ipc.test.ts`, on Free with a saved 2-hop site:
     - removing the first hop is allowed;
     - reordering unchanged hops is allowed;
     - changing a hop's host is still `PRO_REQUIRED`.
3. **F4 (P2), `vite.sidecar.config.mts`:** when `FERRY_RELEASE_BUILD=1`, call `createPublicKey` from `node:crypto` on `FERRY_LICENSE_PUBLIC_KEY`, wrapping a bare base64 value in PEM the same way `LicenseService.publicKey` does. Fail the build with a clear message if it throws.
4. **F5/F6 (P2), tests only:** add assertions for:
   - a third `session:open` by `siteId` → `tabs_limit`;
   - duplicating a jump-host site on Free with fewer than 3 sites → `jump_host`;
   - `sites:import-json` and `sites:import-vault` with a jump host or a custom proxy → gated;
   - `/license/resend` with a foreign Origin → 403;
   - `/admin/reset-devices` with `ADMIN_API_SECRET` unset → 401.
5. **F7 (P2), `TERMS.md`:** change `Terms Version` to 1.3 and update the effective date to match `PRIVACY.md`.
6. **F12 (P3), `LicenseService.activate`:** map `REVOKED` to "This license key has been revoked (refund or chargeback)", and 429 to "Too many attempts. Try again in a few minutes."
7. **F13 (P3), `SessionManager.connect`:** wrap `await import('ssh2')` so that the `pendingConnects` entry is removed when the import rejects.
8. **F14 (P3), uncommitted `BottomDock.vue` rail button:** add `square` so that icon-only rail buttons keep their shape, and move the crown so it doesn't overlap the `UChip` count.

9. **F3 (P2), `workers/license-api/src/index.ts`, deterministic key per transaction:**
   - Replace the random key in `handleTransactionCompleted` with one derived as HMAC-SHA256(`KEY_DERIVATION_SECRET`, `txnId`).
   - Map the HMAC bytes onto `KEY_ALPHABET` with `byte & 31`, keeping the existing `FERRY-XXXX-XXXX-XXXX-XXXX` format. A duplicate or concurrent delivery of one transaction then always produces the same `licenseId`.
   - Add `KEY_DERIVATION_SECRET` to `Env`, the secrets comment in `wrangler.toml`, and `scripts/generate-keypair.mjs`, which should print a random 32-byte base64 value. Use a new secret; don't reuse `KEY_ENCRYPTION_SECRET`.
   - Keep `generateLicenseKey` only if something else still uses it.
   - Test: two `transaction.completed` events with different event ids and the same `txnId`, run with the `txn:` anchor deleted between them, produce the same `licenseId`, and a full refund then revokes it.
10. **F10 (P3), `workers/license-api/src/index.ts`:** in `readJsonBody` and `handleWebhook`, reject a `content-length` header above the cap before calling `req.text()`. Use 4096 for `readJsonBody` and 1,000,000 for the webhook, and keep the existing post-read length check. Test: an oversized `content-length` on `/trial/start` returns 400 or 413 without reading the body.
11. **Docs only, no code:**
    - **F8:** in `docs/ci-cd-release-workflow.md`, add a release checklist line: before each release, run `npm run smoke:neutralino` locally with `FERRY_SMOKE_LICENSE_TOKEN` minted for that machine by `mint-offline-token.mjs`. Release CI deliberately does not hold the signing key.
    - **F9:** in the plan's Review Focus item 5, replace the "enforces CORS (`https://ferryssh.com`)" wording with "CORS-restricted to `https://ferryssh.com` for browsers; non-browser abuse is bounded by per-IP and per-email rate limits and an identical response for every address".
    - **F11:** add **A7** to the plan's accepted trade-offs, which is the A1–A6 line in `docs/superpowers/plans/2026-12-04-monetization-phase1.md`: the trial email is not verified, so someone can claim another person's address (that person gets 409 but can still buy) or trigger at most one reminder per address. Revisit if the Worker logs show spikes of `TRIAL_ALREADY_USED`.

## Don't

- Don't require an Origin header on `/license/resend` (F9 is docs only), and don't put the signing key or a smoke token in CI (F8 is docs only).
- Don't refactor surrounding code, and don't touch `package.json` versions.

## After merge (owner)

Run `wrangler secret put KEY_DERIVATION_SECRET` before deploying the Worker.

## Verify

```powershell
npm run typecheck
npm run typecheck:worker
npx vitest run --exclude ".claude/**" --exclude "scratch/**" --exclude "node_modules/**" --exclude "spikes/**" --exclude ".github/scripts/**"
npm run build
```

Expected: both typechecks pass, and the only test failures are the two pre-existing ones (`src/main/host/dpapiKey.test.ts`, the TLS SAN test in `AiCompanionService.test.ts`).

## Commit

Use Conventional Commits, for example `fix: make license key delivery crash-safe and allow hop removal on Free`. The message must contain no AI attribution and no `Co-Authored-By` lines. Don't push.
