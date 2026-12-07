# Session Handoff — Ferry Phase 1 Monetization & Pricing Plan (Paddle · Post-Audit Round 2)

**Date:** 2026-12-04
**Branch:** `add-marketing-docs`
**Baseline Commit:** `8139ed0` (`Merge branch 'main' of https://github.com/ThienNg65/ferry into add-marketing-docs`)

---

## 1. Goal We Are Working Toward

- **Project Vision:** Transition Ferry (Neutralinojs + Node 24 sidecar + Vue 3 Windows SSH/SFTP client) into a profitable **proprietary (closed-source) Freemium desktop application** (Windows-first in Phase 1; automatic Mac App Store releases paused).
- **Phase 1 Revenue Target:** **\$300–\$1,000/month** side income first (~13–15 sales/mo for \$300/mo, ~42–50 sales/mo for \$1,000/mo at realistic \$20–\$24 blended net/sale including IN/VN PPP).
- **Locked Architecture (Post-Audit Round 2 — All 26 R2 Items Resolved):**
  - **Merchant of Record:** **Paddle Billing** (Personal \$29 USD with Paddle `unit_price_overrides` ~\$14.50 USD for PPP countries + `Paddle.PricePreview`; Commercial \$59 USD/seat flat globally).
  - **Ownership Rules (JetBrains/Sublime model — R2-25):**
    - **Free (\$0):** Allowed anywhere, including at work (3 sites, 2 tabs, full SFTP + SSH Terminal).
    - **Pro Personal (\$29 / PPP ~\$14.50):** Bought and owned by an individual, usable anywhere including at work; license stays with the person (3 devices).
    - **Pro Commercial (\$59/seat):** Bought and owned by a company; VAT invoice + reassignable seats between staff (`3 * quantity` devices).
  - **Cloudflare Worker + KV + 15-min Cron (`workers/license-api/`):**
    - `POST /paddle/webhook`: verifies `Paddle-Signature` (60 s tolerance, supports multiple `h1` values), idempotent on `txn:<txnId>` + `event:<id>`, stores keys AES-GCM encrypted (`KEY_ENCRYPTION_SECRET`), returns 200 within 5 s, runs `GET /customers/{customer_id}` (`PADDLE_API_KEY`) + Resend delivery + matching trial-reminder cancel (`POST /emails/{id}/cancel`) inside `ctx.waitUntil(...)`, writes `pending:<licenseId>` on failure for 15-min Cron retry (lists `pending:` prefix only, alerts + drops after 24 h).
    - Adjustments (`adjustment.created` & `adjustment.updated`, deduped on `adjustment:<id>:<status>`): revokes approved full refunds & chargebacks (without requiring `approved` on chargeback), restores on `chargeback_reverse`, logs & leaves partial refunds intact (support adjusts `maxDevices` via `/admin/reset-devices`), ignores `credit` and `chargeback_warning*`.
    - `POST /trial/start` (Resend `scheduled_at` Day-12 reminder with consent/unsubscribe), `POST /license/activate` (per-IP rate limit), `POST /license/deactivate` (token-authenticated — B3), `POST /license/resend` (CORS for `https://ferryssh.com` only, per-IP + per-email rate limit), `POST /admin/reset-devices` (bearer-protected; resets activations or updates `maxDevices`).
  - **Sidecar & Renderer:** Zero runtime crypto deps; `typeof __FERRY_ALLOW_TEST_OVERRIDE__ === 'undefined' && Boolean(process.env.VITEST)` guard (compiled to `false` in `out/sidecar/index.cjs`); live trial-expiry timer broadcasting `license:status-change`; non-destructive gates (Quick Connect jump-host/custom-proxy gated in `session.ipc.ts:78`, saved sites/default proxy never blocked at connect time; `file_filters` renderer-only soft gate); Settings → License includes **"Paste offline activation token"** (F3).
  - **CI & macOS:** Pause `.github/workflows/mas.yml` by removing `release: [published]` (keep `workflow_dispatch`); fail `vite.sidecar.config.mts` on empty `FERRY_LICENSE_PUBLIC_KEY` only when `FERRY_RELEASE_BUILD=1` (set in `release.yml`/`msix.yml`, not `ci.yml`); add `npm run typecheck:worker` to `ci.yml`.

---

## 2. Current State of the Code & Environment

- **Git Commit / Branch:** `8139ed0` on branch `add-marketing-docs`
- **Repository Visibility:** `ThienNg65/ferry` is **already private** (safe to commit and push monetization docs).
- **Working Tree:** No product source code modified; the 5 monetization spec/plan/audit/flow/handoff docs are currently untracked and ready to commit whenever you want.
- **Verification Status:** Tests/typecheck/build not run (planning & audit resolution session only).
- **Verified Paddle Eligibility & Pricing (`R2-22`, `R2-23` — Confirmed via Official Paddle Docs):**
  - Individuals/sole traders in Vietnam do not require company registration (verified via Sumsub: ID + proof of address + liveness check; Vietnam is not on Paddle's restricted list).
  - `Paddle.PricePreview()` auto-detects IP (and accepts `address: { countryCode: "VN" | "IN" }`), with `VND` and `INR` supported; ensure **VND** is explicitly enabled in Paddle's currency conversion dashboard settings.
- **Remaining External Setup (Before Implementation):**
  - Publish Pricing (`Paddle.PricePreview`), 14-day Refund Policy, Privacy Policy, and Terms on `ferryssh.com`, complete Paddle KYC & create Personal/Commercial Prices (plus sandbox smoke-check of `unit_price_overrides`), verify `ferryssh.com` on **Resend** (plan paid tier before launch day due to 100/day free cap), and prepare a free **Cloudflare** account.

---

## 3. Files Actively Created / Updated

| File | Purpose & Specific Changes |
| :--- | :--- |
| `docs/superpowers/plans/2026-12-04-monetization-phase1.md` | **Updated (Round 2).** Authoritative 6-task implementation plan resolving all 26 Round 2 items (`R2-1`–`R2-26`). |
| `docs/superpowers/specs/2026-12-03-monetization-phase1-design.md` | **Updated (Round 2).** Synced revenue math, Free/Personal/Commercial ownership rules, `mas.yml` non-goal, clean token schema, and full Worker/Resend checklist. |
| `docs/superpowers/specs/2026-12-04-monetization-phase1-flows.md` | **Updated (Round 2).** Fixed Mermaid 11 `;` parse errors in 2a & 2e; updated 2b, 2d, 2e, 2f, and pricing table for Round 2 fixes. |
| `docs/superpowers/specs/2026-12-04-monetization-phase1-audit-round2.md` | **Audited & Resolved.** Round 2 audit record (all 26 items resolved in plan/spec/flows/handoff). |
| `.agent/handoff/handoff-monetization-phase1.md` | **Updated (Round 2).** This session handoff document & refreshed kickoff prompt. |

---

## 4. Next Session Kickoff Prompt

```markdown
# Ferry — Phase 1 Pricing & Licensing Implementation (Paddle · Post-Audit Round 2)

Read the handoff in `.agent/handoff/handoff-monetization-phase1.md`, the spec in `docs/superpowers/specs/2026-12-03-monetization-phase1-design.md`, the flows in `docs/superpowers/specs/2026-12-04-monetization-phase1-flows.md`, and the post-audit Round 2 plan in `docs/superpowers/plans/2026-12-04-monetization-phase1.md`.
Paddle AI integration guides: https://developer.paddle.com/get-started/ai (Claude Code: /claude-code, Gemini CLI: /gemini-cli).

## Context & Baseline
- Baseline commit: `8139ed0` on branch `add-marketing-docs` (`ThienNg65/ferry` is already private; no product code modified yet).
- Paddle eligibility & `PricePreview` (`R2-22`, `R2-23`) confirmed via official Paddle docs (individuals/sole traders in Vietnam supported via Sumsub KYC; enable VND in Paddle currency conversion settings).
- Paddle Price IDs: [FILL IN: Personal & Commercial sandbox/live Price IDs, or "use env vars + dev keypair"]

## Immediate Objectives
Implement Tasks 1–6 from `docs/superpowers/plans/2026-12-04-monetization-phase1.md` sequentially (Native execution):
1. Task 1: `src/shared/license.ts` + `contract.ts` + `errors.ts` + `envelope.ts` (no `BUILD_DATE` comparison in Phase 1).
2. Task 2: `vite.sidecar.config.mts` (`__FERRY_ALLOW_TEST_OVERRIDE__: 'false'`, `FERRY_RELEASE_BUILD=1` empty-key check), `machineId.ts`, `LicenseService.ts` (`typeof` Vitest guard, live trial-expiry timer, `importOfflineToken`, token-authenticated `deactivate`), `license.ipc.ts`.
3. Task 3: `workers/license-api/` (Paddle 60 s / multi-`h1` webhook, `txn:<txnId>` idempotency, `ctx.waitUntil` customer email lookup via `PADDLE_API_KEY` + Resend delivery + trial-reminder cancel, `pending:<licenseId>` 15-min Cron Trigger, AES-GCM `KEY_ENCRYPTION_SECRET`, full/chargeback/chargeback_reverse/partial refund handling deduped on `adjustment:<id>:<status>`, CORS + rate-limited `/license/resend`, per-IP rate-limited `/license/activate`, `/admin/reset-devices`, CLI scripts, and `npm run typecheck:worker`).
4. Task 4: Authoritative non-destructive sidecar gates (including Quick Connect jump-host/custom-proxy in `session.ipc.ts:78`; never block saved sites/default proxy in `openFromSite`).
5. Task 5: Renderer `license.store.ts`, `UpgradeProDialog.vue`, `SettingsDialog.vue` License tab (with offline token paste), and soft-gate UI touchpoints (`file_filters` renderer-only, `ImportSessionsDialog.vue` slot pre-check).
6. Task 6: `.github/workflows/mas.yml` (remove `release: [published]`), `ci.yml` (`typecheck:worker`), `release.yml`/`msix.yml` (`FERRY_RELEASE_BUILD=1` + license secrets), `PRIVACY.md` (A5 + F5), `TERMS.md` (JetBrains/Sublime ownership rules), and `scripts/smoke-neutralino-package.mjs`.

## Verification Commands Upon Completion
- `npm run typecheck`
- `npm run typecheck:worker`
- `npm test`
- `npx vitest run workers/license-api/src/index.test.ts`
- `npm run build` (plus verify `out/sidecar/index.cjs` strips the Vitest override branch)
- `npm run package; npm run smoke:neutralino`
```
