# Prompt: implement Phase 1 finish (Goal 1)

Paste everything below the line into a new session.

---

Implement **Goal 1** of `docs/superpowers/plans/2026-12-04-monetization-phase1-finish.md` in `C:\toys\ferry-dev\ferry`, branch `phase1-finish`. The plan was audited and revised; every change, with file:line references, is in its §4. Its §2.1 records four product decisions (D1–D4) and its §6 logs every audit finding and how it is resolved. Read `CLAUDE.md`, `.claude/PROJECT_MAP.md` and the whole plan before editing. Where the plan and the code disagree, trust the code and tell me.

**Out of scope:** Goal 2 (the live UI inspection, plan §4.7) runs in a later session. Do not build the `scratch/` harness.

## Rules

- Smallest change that does what the plan says. No new runtime dependencies, no abstractions the plan doesn't ask for.
- Every new gate or branch gets a test that fails without it (the plan lists the cases in §4.2 and §5).
- The sidecar stays authoritative. Renderer checks are soft gates only.
- Zero-hostage (B2): never block SSH connect, never hide or delete saved data. Tunnels autoStart on Free is a **non-throwing** `isPro()` check in `SessionManager.openFromSite`, never `requirePro`.
- UI follows CLAUDE.md layout rules: no width/height animation, `UModal` + `onDialogTabKeydown` for dialogs.
- Conventional Commits, no AI attribution of any kind. Commit on `phase1-finish`; do **not** push unless I ask.

## Order (one commit per step)

1. **Shared contract and sidecar gates** (plan §4.1, §4.2): `license.ts` constants, ids and status fields; `TailManager.activeCount()`; the `tail:start` cap; `tunnels:start` gate; the autoStart skip in `SessionManager.openFromSite` with a per-rule error event; the `LicenseService` daily AI quota with reserve-then-refund and a sanitized count; `companion.ipc.ts` wiring; tests including the new `SessionManager.autoTunnels.test.ts` and the `tailMock.activeCount` fix in `licenseGating.ipc.test.ts`. Add A8 to the Phase 1 plan's trade-offs.
2. **Renderer gates** (§4.3): `TailLimitDialog` per D3 (a list of live logs with per-row Stop, "Open this log", "Stop all on other sites & open", Upgrade, Cancel; stopped tabs keep their lines); the store's new `stop()`/`stopOtherSessions()`/`liveTabs`; pre-checks in `open()` **and** `restart()`, counting in-flight opens; the `api.ts:134` routing for `log_tail` and `companion_ai`; tunnels soft gate and ProBadges; removing the old `log_tail` gates and badges; the legacy `ferry-pro` provider option; the Companion quota short-circuit and counter.
3. **Top bar and Upgrade dialog** (§4.4): Free/Trial/Pro CTA in `SiteTabBar.vue` with the responsive rules; the Trial pill calls `useUpgradeDialog().open()` directly; the comparison table; close after key activation; `PRICING_URL` stays `https://ferryssh.com/#pricing`.
4. **Smoke test** (§4.2): Free `tail:start` streams `service started`; Free `monitor:start` succeeds in 30-second summary mode without process details. Mark handoff item F8 superseded.
5. **Pricing matrix** (§3, §4.5): write `docs/superpowers/specs/2026-12-04-pricing-feature-matrix.md` and `pricing-feature-matrix.json` with the JSON shape in §4.5; sync the design spec, Phase 1 plan and flows spec.
6. **Licence switch and contacts** (§4.6, D1 + D4): one commit for the whole MIT → proprietary change (TERMS §1 licence grant, `LICENSE` notice, `package.json`, README, PRIVACY, `LegalConsentDialog.vue`, Settings About, `renderLegalMarkdown.ts` + test, the two generator scripts) and the `ferry-release` contact links. Keep `LEGAL_POLICY_VERSION = '1.3'`. Keep the third-party MIT notices. **Draft the legal wording, then stop and show me the TERMS/PRIVACY/LICENSE diff for review before committing this step.**
7. **Other docs** (§4.6): `docs/companion.md`, the superseded banner on the 2026-11-21 Companion spec, `docs/marketing/launch-playbook.md` and `channel-conversion-kit.md` (replace "Free / freeware / unlimited" claims with Free + Pro positioning).

## Verify before the last commit

```powershell
npm run typecheck
npm run typecheck:worker
npx vitest run --exclude ".claude/**" --exclude "scratch/**" --exclude "node_modules/**" --exclude "spikes/**" --exclude ".github/scripts/**"
npm run build
npm run package
npm run smoke:neutralino
```

- Both typechecks: 0 errors.
- Tests: only the 2 known failures (`src/main/host/dpapiKey.test.ts`, the TLS SAN test in `src/main/companion/AiCompanionService.test.ts`).
- `out/sidecar/index.cjs` has no `FERRY_TEST_LICENSE` or `__FERRY_ALLOW_TEST_OVERRIDE__`.
- `grep -rn "MIT" PRIVACY.md TERMS.md README.md LICENSE src/renderer/src` finds nothing except third-party notices.

## When done

Report per step: what changed, which tests were added, and anything in the plan you could not do or found wrong. Remind me of the manual GitHub checks on `ferry-release` (public, Issues on, Private vulnerability reporting on), which nobody can do from code.
