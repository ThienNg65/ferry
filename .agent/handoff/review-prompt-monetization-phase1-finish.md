# Plan Audit Prompt: Ferry Phase 1 Finish, Pricing Matrix & Live UI Inspection

Paste everything below the line into a new session chat to audit the plan **before** any code is written.

---

Audit the implementation plan in `C:\toys\ferry-dev\ferry`, branch `phase1-finish` (clean at `22c2acc`, no code changes yet). This is a **read-only plan audit**: do not edit code, do not run tests, and do not start implementing.

## Plan to Audit

- `docs/superpowers/plans/2026-12-04-monetization-phase1-finish.md`

## Source of Truth to Cross-Check Against (Read First)

Read all of these before auditing the plan. If two documents disagree, the Phase 1 documents (dated 2026-12-03 and later) and the code win:

**Project conventions & release**
1. `CLAUDE.md` and `.claude/PROJECT_MAP.md`: conventions, IPC contract rules, UI/layout performance rules, and shipped feature inventory.
2. `docs/ci-cd-release-workflow.md`: how releases are cut and the pre-release smoke step.

**Phase 1 monetization (source of truth)**
3. `docs/superpowers/specs/2026-12-03-monetization-phase1-design.md`: goals, anti-goals (zero-hostage), pricing, launch steps, Phase 2 triggers.
4. `docs/superpowers/plans/2026-12-04-monetization-phase1.md`: locked decisions (B1–B3, F1–F8, P1–P8, R2-1..R2-26), accepted trade-offs (A1–A7), review focus.
5. `docs/superpowers/specs/2026-12-04-monetization-phase1-flows.md`: purchase, trial, activation, refund, deactivation, and renewal flows.
6. `docs/superpowers/specs/2026-12-04-monetization-phase1-audit.md` and `docs/superpowers/specs/2026-12-04-monetization-phase1-audit-round2.md`: rationale behind every locked decision.
7. `PRIVACY.md` and `TERMS.md` (both version 1.3): legal promises the app must keep (note existing MIT / Managed AI Proxy remnants and `PRIVACY.md` section ordering that the plan proposes fixing).

**Phase 1 session history**
8. `.agent/handoff/handoff-monetization-phase1.md`: original implementation handoff.
9. `.agent/handoff/review-prompt-monetization-phase1.md` and `.agent/handoff/review-monetization-phase1.md`: previous code review brief and findings (all fixed in `aa62148` and `3013111`).
10. `.agent/handoff/implement-prompt-monetization-phase1-fixes.md`: fix brief and decisions on F3, F8, F9, F10, F11.
11. `.agent/handoff/handoff-monetization-next-phase.md`: current Phase 1 status, remaining steps, deferred items, and open questions.

**Older monetization & marketing docs (check for conflicts the plan must resolve)**
12. `docs/superpowers/specs/2026-11-21-ferry-companion-tiers-and-gemini-design.md`, `docs/companion.md`, and `.agent/handoff/handoff-feature-78.md`: older ~$7/mo Companion Pro & Managed AI Proxy model that conflicts with Phase 1's $29/$59 one-time model.
13. `docs/marketing/launch-playbook.md` and `docs/marketing/channel-conversion-kit.md`: v1.3.2 launch & store copy written when Ferry was 100% free; verify the plan covers updating stale "Free / freeware / Unlimited" claims.

**Current code touched by the plan**
14. `src/shared/license.ts`
15. `src/main/license/LicenseService.ts` and `src/main/license/gates.ts`
16. `src/main/tail/TailManager.ts` and `src/main/ipc/tail.ipc.ts`
17. `src/main/ipc/tunnels.ipc.ts` and `src/main/ssh/PortForwardingManager.ts`
18. `src/main/ipc/companion.ipc.ts` and `src/main/companion/AiCompanionService.ts`
19. `src/renderer/src/stores/tailStreams.store.ts`, `tunnels.store.ts`, `companion.store.ts`, `sessions.store.ts`, `license.store.ts`
20. `src/renderer/src/components/shell/SiteTabBar.vue`, `UpgradeProDialog.vue`, `SettingsDialog.vue`, `BottomDock.vue`, `ActivityRail.vue`
21. `src/renderer/src/components/tunnels/TunnelsPanel.vue`, `src/renderer/src/components/companion/CompanionPanel.vue`
22. `scripts/smoke-neutralino-package.mjs`

## Audit Criteria

Rate every finding **P0** (blocker: security/bypass hole, data-hostage violation, broken legal promise, or architectural contradiction), **P1** (wrong behavior, missing edge case, or mismatch with actual code), **P2** (UX friction, test gap, or maintainability risk), or **P3** (nit/clarity). Cite exact file paths and line numbers from the codebase.

### A. Gate Integrity & Bypass Resistance
1. **SSH Port Forwarding (`port_forwarding`):**
   - Check every path that can start or auto-start a tunnel (`tunnels:start`, `tunnels.store.ts`, `sessions.store.ts`, `SiteFormDialog.vue`, `sites:create`/`sites:update`). Can a Free user start a tunnel via `autoStart: true` or any alternate IPC channel?
   - Does the plan preserve the **zero-hostage guarantee (B2)** for users who already saved tunnel rules (view, edit basic site fields, stop, delete, export) without blocking SSH connect?
2. **Live Log Tailing (`log_tail`, 3 concurrent logs on Free):**
   - Check `TailManager.activeCount()` against real `TailManager` lifecycle (`start`, `stop`, `finishEntry`, `reconnectTimer`, `stopAllForSession`, `restart`, duplicate `tailId`). Can a Free user bypass the 3-log cap via concurrent `tail:start` calls, `restart()`, or reconnecting tails?
   - Does `TailLimitDialog` handle race conditions cleanly (e.g., stopping other-site tails then immediately calling `tail:start` before remote `kill` finishes — does `TailManager.stop()` mark `entry.ended = true` synchronously before awaiting `killRemoteTail`, or will `activeCount()` still read 3)?
   - Check `BottomDock.vue` soft-gate (`target === 'tail'`): is the old empty-tail Pro gate removed so Free users can open the Log Tail tab?
3. **Companion AI (10 chats/day on Free, `companion_ai`):**
   - Check every AI entry point (`companion:ai:chat`, `explainLogLine`, `diagnoseSpike`, `aiSnippetDrafting`, `companion:ai:test`). Does `companion:ai:test` allow abusing unlimited prompts, or is it bounded?
   - Does `consumeFreeAiChat()` fire *before* or *after* verifying that an AI provider is configured / the request actually succeeds? Should a failed network call or missing API key burn one of the user's 10 daily chats?
   - Check the daily counter storage in `license.json`: is `openSafeConf` safe if `aiChatCount` is edited manually (note whether this is an accepted trade-off like A2, or needs documenting in A1–A7)? Does `privacy:deleteAllData` keep `license.json`?
   - Check hiding `'ferry-pro'` in `SettingsDialog.vue`: what happens if an existing user already has `provider: 'ferry-pro'` saved in `app-settings.json`? Does the UI handle that gracefully without breaking Save/Test?

### B. Zero-Hostage, Legal & Privacy Alignment
1. **Legal & Privacy (`PRIVACY.md` & `TERMS.md`):**
   - Does every claim in `PRIVACY.md` v1.3 match actual behavior (including daily AI chat counter staying strictly local in `license.json` with zero network calls on Free)?
   - Does `renderLegalMarkdown.test.ts` or any other test pin `PRIVACY.md`/`TERMS.md` headings, section numbers, or `LEGAL_POLICY_VERSION`? Should `LEGAL_POLICY_VERSION` stay `1.3` (since 1.3 hasn't shipped yet) or bump?
   - Verify no stale MIT/open-source or "Ferry Pro Managed AI Proxy" contradictions remain in `PRIVACY.md`, `TERMS.md`, or `docs/companion.md`.

### C. Pricing Matrix Completeness & Accuracy (`ferry-website` Reference)
1. **Feature Completeness:** Compare the proposed 5-category matrix against `.claude/PROJECT_MAP.md` and `src/main/ipc/registerSidecar.ts`. Are any shipped Ferry features missing, misrepresented, or placed in the wrong tier?
2. **Tier Consistency:** Do the Free limits (`3 sites`, `2 tabs`, `3 concurrent live logs`, `10 Companion AI chats/day`), Personal (`$29`, PPP `~$14.50`, 3 devices, 1-year updates, usable at work), and Commercial (`$59/seat`, `3 * seats` devices, VAT invoice, reassignable seats) match across the matrix, JSON schema, `UpgradeProDialog.vue`, `PRIVACY.md`, `TERMS.md`, and `2026-12-03-monetization-phase1-design.md`?
3. **JSON Schema Utility:** Is the proposed `pricing-feature-matrix.json` structure clean enough for `ferry-website` (Nuxt) to render tier cards, categorized comparison tables, and FAQ/footnotes without hardcoding duplicate strings?

### D. UI/UX, Accessibility & Performance Conventions
1. **Top-bar `Upgrade` CTA (`SiteTabBar.vue`):**
   - Check responsive/compact breakpoints (`< 768px`, tablet `768–1023px`, desktop `>= 1024px`), Classic vs. Workbench vs. Modern Glass UI, and Light/Dark contrast. Does placing `Upgrade` next to `Search (Ctrl+K)` crowd the tab bar on narrower windows?
   - Does `SiteTabBar.vue` stay free of layout-property animations and follow `CLAUDE.md` UI rules?
2. **`UpgradeProDialog.vue` & `TailLimitDialog.vue`:**
   - Check focus trap (`onDialogTabKeydown`), keyboard accessibility, `UModal` conventions, and whether `UpgradeProDialog` closes cleanly on live `license:status-change` (and does NOT auto-close if opened intentionally from a Trial user clicking `Trial · Xd left` to buy Pro!).
   - **Check that Trial edge case specifically:** In `UpgradeProDialog.vue:30-35`, `watch(() => license.status.isPro, (isPro) => { if (isPro) dialog.close() })` — verify whether a Trial user (`isPro === true`) clicking `Trial · Xd left` can actually open `UpgradeProDialog` to buy Pro, or if the watcher/store blocks them!
3. **`smoke-neutralino-package.mjs`:**
   - Verify that updating the smoke test to expect `tail:start` to succeed on Free and checking `monitor:start` or `tunnels:start` for `PRO_REQUIRED` works with the smoke harness's mock SSH server without flakiness.

### E. Scope & Ponytail Check (Smallest Complete Change)
- Flag any over-engineering, unnecessary abstractions, or unrequested features in the plan.
- Identify any missing files or callers the plan forgot to list (e.g., `CommandPalette.vue`, `MobileBottomNav.vue`, `BottomStatusBar.vue`, `useUpgradeDialog.ts`, existing tests that assert `log_tail` is unconditionally gated).

## Output Format

1. **Verdict:** **Ready to implement / Revise plan first (with blockers) / Needs product decision**, with 2–3 sentences of reasoning.
2. **Findings Table:** Ordered by severity (`P0` → `P3`) with columns: `ID | Sev | Area (A–E) | Plan Section / File:Line | Issue | Failing Scenario | Recommended Plan Revision`.
3. **Missing Touchpoints / Callers:** Any files or tests in the repo that the plan missed.
4. **Open Questions (if any):** Only genuine product decisions that cannot be resolved from the codebase.
5. Do **not** modify any files. Read-only audit only.
