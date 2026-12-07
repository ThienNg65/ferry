# Prompt: finish Phase 1 and inspect the app for change requests

Paste everything below the line into a fresh session.

---

Continue the Phase 1 monetization work in `C:\toys\ferry-dev\ferry`. Two goals: get the rest of Phase 1 as far as the code side can take it, and inspect the running app to propose change requests. Goal 2 produces **proposals only**; implement nothing from it without my approval.

## Read first

Read all of these before you act. If two documents disagree, the Phase 1 documents (dated 2026-12-03 and later) and the code win. Note each conflict you find in your final summary.

**Project conventions**
- `CLAUDE.md` and `.claude/PROJECT_MAP.md`: conventions and known gotchas.
- `docs/ci-cd-release-workflow.md`: how a release is cut, and the pre-release smoke step.

**Phase 1 monetization: source of truth**
- `docs/superpowers/specs/2026-12-03-monetization-phase1-design.md`: goals, anti-goals (zero-hostage), pricing, launch steps, Phase 2 triggers.
- `docs/superpowers/plans/2026-12-04-monetization-phase1.md`: locked decisions (B1–B3, F1–F8, P1–P8, R2-*), accepted trade-offs A1–A7, review focus.
- `docs/superpowers/specs/2026-12-04-monetization-phase1-flows.md`: purchase, trial, activation, refund and renewal flows.
- `docs/superpowers/specs/2026-12-04-monetization-phase1-audit.md` and `docs/superpowers/specs/2026-12-04-monetization-phase1-audit-round2.md`: why each decision was made.
- `PRIVACY.md` and `TERMS.md` (both version 1.3): the legal promises the app must keep.

**Phase 1 session history**
- `.agent/handoff/handoff-monetization-phase1.md`: the original implementation handoff.
- `.agent/handoff/review-prompt-monetization-phase1.md` and `.agent/handoff/review-monetization-phase1.md`: the review brief and the review. All findings are fixed in `aa62148` and `3013111`.
- `.agent/handoff/implement-prompt-monetization-phase1-fixes.md`: the fix brief, including the decisions on F3, F8, F9, F10 and F11.
- `.agent/handoff/handoff-monetization-next-phase.md`: where Phase 1 stands now, remaining steps, deferred items and open questions.

**Related monetization docs (older; check them against Phase 1)**
- `docs/superpowers/specs/2026-11-21-ferry-companion-tiers-and-gemini-design.md`, `docs/companion.md` and `.agent/handoff/handoff-feature-78.md`:
  - these describe an earlier Ferry Pro tier for the Companion (about $7/month or $59/year) and a managed Pro AI proxy;
  - that conflicts with Phase 1's one-time $29 Personal and $59 per-seat Commercial pricing, so flag the conflict and don't build on the older model.
- `docs/marketing/launch-playbook.md` and `docs/marketing/channel-conversion-kit.md`:
  - these are the launch and store-copy plans written for v1.3.2, when Ferry was free;
  - note where the copy still says "Free" or "freeware" and needs updating for Free plus Pro.

## State

- Branch `add-marketing-docs` is pushed, and its PR to `main` is open. Check with `git log` whether it has merged.
  - If it has merged, branch from `main`.
  - Otherwise branch from `add-marketing-docs`, for example `phase1-finish`.
- Use one branch for this session. Commit with Conventional Commits and no AI attribution.
- Don't push, and don't comment on the PR, without asking.
- Both typechecks and the build pass. The full test run has only two failures, which also fail on the baseline: `src/main/host/dpapiKey.test.ts` and the TLS SAN test in `src/main/companion/AiCompanionService.test.ts`.

## Goal 1: finish the remaining Phase 1 work

Do the parts that are code or verification. For owner-only steps (accounts, secrets, payments), prepare a runbook rather than acting.

1. **Run packaging and the smoke test on Node 24.**
   - `node-v24.14.1-win-x64` is in `C:\devtools`, but `package.json` requires >=24.15.0 and CI uses 24.22.3. Try 24.14.1 by putting it first on `PATH` for the session only.
   - If the engines check blocks it, **ask me** before downloading anything. Don't change `engines` to make it pass.
   - Run `npm run package`, then `npm run smoke:neutralino` without a license.
   - If I give you a minted token, run the smoke test again with `FERRY_SMOKE_LICENSE_TOKEN`.
   - Report the exact results. Fix real failures with a test.
2. **Write the owner launch runbook** as `docs/monetization/launch-runbook.md`. Give the exact commands and the order to run them in, for:
   - Cloudflare: the KV namespace ID into `wrangler.toml`, and every `wrangler secret put` including `KEY_DERIVATION_SECRET`;
   - the GitHub secrets `FERRY_LICENSE_PUBLIC_KEY` and `FERRY_LICENSE_API_URL`;
   - Paddle: replacing the `pri_REPLACE_*` price IDs, PPP `unit_price_overrides`, and the webhook URL;
   - Resend domain verification and the paid-tier upgrade;
   - the Paddle sandbox end-to-end checklist from the handoff, covering:
     - buy, activate on three devices, then confirm a fourth is blocked (`DEVICES_PER_SEAT = 3`);
     - refund, chargeback, and chargeback reversal;
     - trial reminder, and cancelling it by buying;
     - "resend my key";
     - offline token paste;
     - `reset-devices.mjs --resend-key`.

   Take facts from the code (`workers/license-api/`, `.github/workflows/`), not from memory.
3. **Worker incident alerting.** Today the Worker only calls `log('error', ...)`, for example `key_delivery_gave_up` and `resend.quota_or_rate_limited`. Propose the cheapest alert path with no new dependency, for example a Resend email to an owner address taken from a new env var, sent on those two events. Implement it with tests only after I agree.
4. **Small deferred items:** a tier badge in `SiteTabBar.vue`, which the plan listed but which was not built. Propose it, don't build it.
5. The website (ferryssh.com) does not live in this repo, so you can't publish the pricing, refund, Privacy 1.3 or Terms 1.3 pages. List what must be published, with the source file for each, in the runbook.

## Goal 2: inspect the app and propose change requests

Launch the app and look at it. Use the `run` skill and the `review-ui-ux` skill.

- **Focus on the paths a Free user and a trial user take:**
  - hitting each Pro gate: the 4th site, the 3rd tab, tail, monitor, sync, jump host, proxy and file filters;
  - the upgrade dialog;
  - Settings > License: trial, key, offline token, Device ID copy, deactivate;
  - the crown badges;
  - trial expiry while the app is open;
  - a user with more than 3 existing sites, saved jump hosts and a default proxy (the zero-hostage rule).
- **For each change request record:** ID, priority (P1–P3), area, the evidence you saw (screen or file:line), user impact, the proposed change, and effort (S/M/L).
- **Mark the tag on each one:**
  - Verified: seen in the running app.
  - Source: read in code only.
- **Also look for:** conversion blockers (unclear value, too many clicks to a trial, confusing errors), accessibility (labels, focus, keyboard), and anything that makes a Free user feel punished rather than invited.
- **Write them to** `docs/monetization/change-requests-phase1.md`, ranked, with quick wins marked.
- **Don't propose Phase 2 features.** The spec says to build Phase 2 only after paying customers. Answering the planning questions in the handoff is not this session's job.

## Done means

- The packaging and smoke results are reported, or you've stated exactly what blocked them.
- The runbook and change-request files are written and committed on the session branch.
- You end with a short summary covering:
  - what you verified;
  - what remains for me (owner steps);
  - the top 5 change requests;
  - which of them you recommend building next.
