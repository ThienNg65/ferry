# Review prompt: Ferry Phase 1 licensing implementation

Paste everything below the line into a new Code Review session (e.g. `/code-review high`, or the `deep-code-review` skill).

---

Review the Phase 1 pricing and licensing implementation in `C:\toys\ferry-dev\ferry`, branch `add-marketing-docs`.

## What to review

- **Committed:** `f2348a6..7b2bca9` (`feat: add Phase 1 freemium licensing with Paddle license API`).
- **Uncommitted working tree:** a small follow-up that adds a crown `ProBadge.vue` to Pro features. Run `git status` and `git diff` to see it.
- **Not run:** `npm run package` and `npm run smoke:neutralino`. The dev machine has Node 22 and packaging needs Node 24.22.3. Do not treat the smoke script as verified; read it.

## Source of truth (read these first)

1. `docs/superpowers/plans/2026-12-04-monetization-phase1.md` (Tasks 1-6, review-focus list, audit decisions B1-B3, F1-F8, P1-P8, A1-A6, R2-1 to R2-26)
2. `docs/superpowers/specs/2026-12-03-monetization-phase1-design.md`
3. `docs/superpowers/specs/2026-12-04-monetization-phase1-flows.md`
4. `.agent/handoff/handoff-monetization-phase1.md`
5. `CLAUDE.md` and `.claude/PROJECT_MAP.md` (project conventions)

Review the code against these documents, not against your own idea of a licensing system. Where the code and a document disagree, report it and say which one looks wrong.

## Known deviations (verify they are acceptable, do not re-report as surprises)

- Import (`sites:import-json`, `sites:import-vault`) and `sites:duplicate` also gate jump-host and custom-proxy configs. The plan only listed `sites_limit` for imports.
- In the sync, tail and monitor IPC handlers, input validation runs before the Pro gate, so malformed input returns `VALIDATION` rather than `PRO_REQUIRED`.
- `api.ts` opens the upgrade dialog automatically on any `PRO_REQUIRED` response, so some call sites show both a toast and the dialog.
- The renderer pre-checks are advisory only; the sidecar is the authority.
- No tier badge was added to `SiteTabBar.vue` (the plan listed it).
- The shared token codec exists twice on purpose: `src/shared/license.ts` for the app, and a small copy in `workers/license-api/src/index.ts` (the Worker has zero dependencies).
- The Paddle price IDs in `workers/license-api/wrangler.toml` are placeholders.
- `LICENSE` is intentionally unchanged.
- Pre-existing failures unrelated to this work: `src/main/host/dpapiKey.test.ts` and `src/main/companion/AiCompanionService.test.ts` (TLS SAN test). They fail on the baseline commit too.

## Review criteria

Rate each finding **P0** (must fix before any release: security hole, money or data loss, license bypass, lockout), **P1** (wrong behavior against the plan), **P2** (robustness or maintainability), **P3** (nit). For each finding give file and line, the failing scenario, and a suggested fix. Do not report style preferences that the repo does not already enforce.

### A. Security and license integrity (highest weight)

1. **Token verification:** Ed25519 signature is checked over the exact `payloadB64` ASCII bytes. Malformed, truncated, wrong-prefix, wrong-signer and tampered tokens all fall back to Free. Nothing is saved to `license.json` before verification, machine-hash check and validity check pass (`verifyAndPersistToken`).
2. **Test override cannot ship:** the `ALLOW_TEST_OVERRIDE` guard in `src/main/license/LicenseService.ts` compiles to `false` in `out/sidecar/index.cjs` (run `npm run build` and grep the bundle for `FERRY_TEST_LICENSE`, `__FERRY_ALLOW_TEST_OVERRIDE__`). Check that no other path (env var, setting, file) lets a user switch the public key, the API URL, or the machine hash in a release build.
3. **Release guard:** `vite.sidecar.config.mts` fails the build only when `FERRY_RELEASE_BUILD=1` and `FERRY_LICENSE_PUBLIC_KEY` is empty; `ci.yml` PR builds are unaffected; `release.yml` and `msix.yml` set both.
4. **Gate coverage and authority:** every Pro feature in the plan has a sidecar gate (`sites_limit`, `tabs_limit`, `folder_sync`, `resource_monitor`, `log_tail`, `jump_host`, `proxy_profile`). Hunt for bypasses: another IPC channel that reaches the same capability (for example `sync:diff-files`, `tunnels:*`, `terminal:*`, quick connect, `sites:update` with changed hops, import paths, `settings:setDefaultProxy`), race conditions in the tab counter (`SessionManager.activeSessionCount`, `pendingConnects`), and renderer-only checks that the sidecar does not repeat. `file_filters` is the only intentionally renderer-only gate.
5. **Worker webhook:** `Paddle-Signature` is verified over the raw body with constant-time comparison, a 60 s tolerance, and every `h1` value. Nothing is written to KV before verification. Replay is handled (`event:<id>`, `txn:<txnId>`, `adjustment:<id>:<status>`). A key is never created twice for one transaction, including after a crash between KV writes.
6. **Worker secrets and key handling:** license keys are stored only AES-GCM encrypted, never logged, never returned in an HTTP body (only emailed). `/license/resend` cannot be used to enumerate emails (identical response, rate limits count unknown addresses too) and is limited to the `https://ferryssh.com` origin. `/admin/reset-devices` is bearer-protected with constant-time comparison and fails closed when the secret is unset. `mint-offline-token.mjs` never reads the private key from a repo file.
7. **Abuse limits:** rate limits exist on trial start, activate, deactivate and resend; request bodies are size-capped; input is validated (machine hash 64 hex, key format, email).
8. **Privacy:** nothing about SSH hosts, usernames, credentials or files reaches the license service, Paddle or Resend. The salted device hash and the trial email are the only personal data sent, and `PRIVACY.md` v1.3 states exactly what the code sends. The Free tier makes no license network calls.

### B. Correctness against the plan

1. **Trial and clock:** monotonic `lastSeenAtMs` floor prevents clock rollback; the live trial-expiry timer fires and broadcasts `license:status-change`; timer clamping for delays over 2^31-1 ms re-arms correctly; the timer is cleared on Pro activation and deactivation.
2. **Activation flows:** same-machine reinstall reuses the activation slot; `maxDevices = 3 x quantity`; revoked keys are rejected; network error, timeout or 5xx returns `LICENSE_ERROR` without wiping a valid saved token; deactivation proves ownership with the signed token and still clears local state when the Worker is unreachable.
3. **Refunds:** full approved refund and any chargeback revoke; `chargeback_reverse` restores; a partial refund only logs; credit and warning events are ignored; already-activated offline tokens keep working (accepted risk A1).
4. **Email delivery:** the 200 response returns before customer lookup and email; failures write `pending:<licenseId>`; the 15-minute cron lists only the `pending:` prefix, retries, and alerts and drops after 24 h; a purchase cancels a scheduled trial reminder.
5. **Non-destructive behavior (zero-hostage guarantee):** with more than 3 sites, saved jump-host sites and a default proxy, a Free user can still list, connect (up to 2 tabs), edit basic fields, delete and export. Only creating or changing jump-host/proxy configs, adding sites over the cap, and opening Pro tools are blocked. Check `src/main/license/gates.ts` edge cases (hop removal, re-saving unchanged hops, empty password strings, reordered hops).
6. **Offline token paste (F3)** and the Device ID copy work for a user behind a corporate proxy.
7. **Legal copy:** `PRIVACY.md` and `TERMS.md` match the implemented behavior and the ownership rules in the spec (Free allowed at work, Personal individual-owned, Commercial company-owned with reassignable seats). `LEGAL_POLICY_VERSION` is `1.3` everywhere it is pinned (including `renderLegalMarkdown.test.ts`).

### C. Code quality and maintainability

1. IPC conventions followed: contract in `src/shared/contract.ts`, handlers registered through `registerSidecar.ts`, errors via `SshError` with `proFeature`, `src/sidecar/channelCoverage.test.ts` still meaningful.
2. Zero new runtime npm dependencies in the root `package.json`.
3. No dead code, duplicated logic, or speculative options that the plan did not ask for. Comments only explain non-obvious reasons.
4. Renderer: Pinia store pattern matches the other stores; no UI work blocks on IPC; icons use the existing `i-lucide-*` set via `UIcon` (no inline SVG); the new dialogs are keyboard-accessible, labelled, and focus-trapped like the existing dialogs.
5. Windows line endings: files are LF in git while working copies are CRLF (autocrlf); confirm the diff has no accidental whole-file rewrites.

### D. Test quality

1. Do the tests actually fail if the behavior breaks? Pick three gates and three Worker rules and mentally (or actually) remove the implementation line; flag tests that would still pass.
2. Missing coverage that matters: list the top gaps, especially around the tab limit, import gating, `sites:update` hop comparison, and Worker crash-retry paths.
3. Tests do not leak state across files (`fileParallelism: false` is load-bearing; the gating test uses a real temp data dir and the real `SiteStore`).

## Commands to run

```powershell
git diff f2348a6..7b2bca9 --stat
git status --short
npm run typecheck
npm run typecheck:worker
npx vitest run --exclude ".claude/**" --exclude "scratch/**" --exclude "node_modules/**" --exclude "spikes/**" --exclude ".github/scripts/**"
npx vitest run workers/license-api/src/index.test.ts --dir workers
npm run build
```

Expected: typechecks pass; the full run shows only the two pre-existing failures; the built `out/sidecar/index.cjs` contains no `FERRY_TEST_LICENSE` string.

## Output format

1. Verdict: **safe to build on / safe after P0-P1 fixes / not safe**, with two sentences of reasoning.
2. Findings table ordered by severity: ID, severity, area (A/B/C/D), file:line, problem, failing scenario, suggested fix.
3. A short list of items you could not verify and why.
4. Do not change any files. This is a read-only review.
