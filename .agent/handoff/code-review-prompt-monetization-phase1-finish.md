# Code Review Prompt: Ferry Phase 1 Finish (Features, Security & Docs)

Paste everything below the line into a new session chat to review the Phase 1 finish implementation on `phase1-finish`.

---

Review the Phase 1 finish implementation in `C:\projects\ferry`, branch `phase1-finish` (commits `ca8a8b3..cc54e7e` on top of `2ddb09c`). This is a **read-only code, security, and documentation review**: report findings first with exact file paths, line numbers, failing scenarios, and suggested fixes before making any edits.

## Scope to Review

Run `git log --oneline 2ddb09c..HEAD` and `git diff 2ddb09c..HEAD --stat` to inspect the full change set:

- `ca8a8b3`: Step 1 sidecar gates (`license.ts`, `TailManager`, `tail.ipc`, `tunnels.ipc`, `PortForwardingManager`, `SessionManager`, `LicenseService`, `companion.ipc`, tests)
- `2f4adec`: Step 2 renderer gates, `TailLimitDialog.vue`, `tunnels.store.ts`, `tailStreams.store.ts`, `companion.store.ts`, `SettingsDialog.vue`
- `bd47918`: Step 3 top-bar tier CTA (`SiteTabBar.vue`) and Free vs Pro comparison in `UpgradeProDialog.vue`
- `5e8aa10`: Step 4 packaged smoke test (`scripts/smoke-neutralino-package.mjs`) and handoff F8 update
- `4b27f04`: Step 5 canonical pricing matrix (`2026-12-04-pricing-feature-matrix.md` and `.json`) and spec sync
- `2b94fa9`: Step 6 proprietary licence switch (`LICENSE`, `TERMS.md`, `PRIVACY.md`, `package.json`, `README.md`, renderer legal UI/scripts) and `ferry-release` contact links
- `37fe893`: Step 7 Companion and marketing docs alignment
- `cc54e7e`: Monitor `ProBadge` (top-right), Monitor soft gates, and `PRO_REQUIRED` error toast suppression

Note: `npm run package` and `npm run smoke:neutralino` could not run on this dev machine (Node `v26.13.1` vs `24.x >= v24.22.3` required by `scripts/pack-neutralino.mjs`), so treat `scripts/smoke-neutralino-package.mjs` as unexecuted and inspect it by reading. Pre-existing unrelated test failures: `src/main/host/dpapiKey.test.ts` and the TLS SAN test in `src/main/companion/AiCompanionService.test.ts`.

## Source of Truth (Read First)

1. `docs/superpowers/plans/2026-12-04-monetization-phase1-finish.md` (Goal 1, §2.1 decisions D1-D4, §4.1-§4.6, §6 audit resolutions, accepted trade-off A8)
2. `docs/superpowers/plans/2026-12-04-monetization-phase1.md` (locked decisions B1-B3, F1-F8, P1-P8, A1-A8)
3. `docs/superpowers/specs/2026-12-03-monetization-phase1-design.md` and `docs/superpowers/specs/2026-12-04-monetization-phase1-flows.md`
4. `CLAUDE.md` and `.claude/PROJECT_MAP.md`

## Review Criteria

Rate every finding **P0** (blocker: security/bypass hole, data-hostage violation, broken legal promise, or release-blocking bug), **P1** (wrong behavior vs plan), **P2** (robustness, UX, or test gap), or **P3** (nit).

### 1. Plan Features & UX Correctness
- **Log Tailing (3 concurrent logs on Free, D3):** Verify `TailManager.activeCount()`, `tail:start`, `tailStreams.store.ts` (`open`, `restart`, `stop`, `stopOtherSessions`, `liveTabs`, in-flight tracking), `TailLimitDialog.vue` (keyboard/focus trap, `UModal`, `onDialogTabKeydown`, stopped tabs keep lines), and `BottomDock.vue` (`log_tail` no longer gated on empty state).
- **Port Forwarding (`port_forwarding`, B2 zero-hostage):** Verify `tunnels:start`, `SessionManager.openFromSite` (non-throwing `isPro()` skip + per-rule error), `TunnelsPanel.vue`, `tunnels.store.ts`, and that Free users can still view, edit, stop, delete, and export saved tunnel rules and connect SSH without blocking.
- **Companion AI (10 chats/day on Free):** Verify `companion.ipc.ts`, `LicenseService` daily quota reserve-then-refund, `companion.store.ts`, `CompanionPanel.vue`, and `SettingsDialog.vue` handling of legacy `ferry-pro`.
- **Top bar, Upgrade dialog, and Monitor Pro UX:** Verify `SiteTabBar.vue` responsive Free/Trial/Pro CTA, `UpgradeProDialog.vue` Trial click and post-activation close, and `cc54e7e` (`ActivityRail.vue`, `BottomDock.vue`, `MobileBottomNav.vue`, `CommandPalette.vue`, `monitor.store.ts`, `tunnels.store.ts`) for consistent `ProBadge` placement and no redundant error toast on `PRO_REQUIRED`.

### 2. Security & License Integrity
- **Bypass resistance:** Check all IPC entry points (`tail:start`, `tunnels:start`, `monitor:start`, `companion:ai:chat`, `companion:ai:test`, `aiSnippetDrafting`, `explainLogLine`, `diagnoseSpike`, `sites:create`/`sites:update` with `autoStart: true`). Can a Free user bypass caps via concurrent calls, reconnects, or alternate IPC channels?
- **Quota & persistence safety:** Check `LicenseService` daily AI counter concurrency, refund edge cases, `license.json` preservation across `privacy:deleteAllData`, and accepted trade-off A8.
- **Release bundle safety:** Confirm `out/sidecar/index.cjs` (after `npm run build`) contains no `FERRY_TEST_LICENSE` or `__FERRY_ALLOW_TEST_OVERRIDE__`, and no alternate path overrides public key / API URL / machine hash in release builds.

### 3. Documentation, Pricing Matrix & Legal Switch
- **Pricing matrix (`2026-12-04-pricing-feature-matrix.md` and `.json`):** Cross-check every feature against `.claude/PROJECT_MAP.md`, `src/main/ipc/registerSidecar.ts`, and `UpgradeProDialog.vue` (tiers, limits, `$29` Personal / `$59/seat` Commercial, PPP, device counts, update terms).
- **Proprietary licence & contacts (D1, D4):** Verify `LICENSE`, `TERMS.md`, `PRIVACY.md`, `package.json`, `README.md`, `LegalConsentDialog.vue`, `SettingsDialog.vue`, `renderLegalMarkdown.ts`, and generator scripts have no unintended MIT references (keeping third-party MIT notices intact), `LEGAL_POLICY_VERSION` remains `'1.3'`, and all contact/issue/security links point to `ferry-release`.
- **Companion & marketing docs:** Verify `docs/companion.md`, `2026-11-21-ferry-companion-tiers-and-gemini-design.md`, `docs/marketing/launch-playbook.md`, and `docs/marketing/channel-conversion-kit.md` match Free + Pro positioning with no stale "Free / freeware / unlimited / Managed AI Proxy" claims.
