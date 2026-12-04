# Session Handoff — Feature #78 (Ferry Companion)

**Date:** 2026-11-25  
**Issue:** [ThienNg65/ferry#78](https://github.com/ThienNg65/ferry/issues/78) — *Ferry Companion: dock assistant, What's New conversations, contextual help & issue reporting*  
**PR / Branch:** `feat/ferry-companion-78` (HEAD: `9074ec2`, ahead of `origin/feat/ferry-companion-78` by 1 commit — `9074ec2` is committed locally, not yet pushed)  
**Design Specs:** [docs/companion.md](file:///c:/toys/ferry-dev/ferry/docs/companion.md), [2026-11-21-ferry-companion-tiers-and-gemini-design.md](file:///c:/toys/ferry-dev/ferry/docs/superpowers/specs/2026-11-21-ferry-companion-tiers-and-gemini-design.md)

---

## 1. Goal We Are Working Toward

Ship **Ferry Companion** (*"A little friend who knows your workspace"*) cleanly on `feat/ferry-companion-78`:
- **Issue #78 Core:** Top-bar & hideable dock trigger (`Ctrl+Space`), lazy-loaded `CompanionPanel.vue` drawer (`Chat`, `Snippets`, `What's New`, `Report`, `Updates`), offline deterministic engine (`companionEngine.ts`), version-aware What's New (`ReleaseNotesService.ts` + bundled `CHANGELOG.md`), 4-step Guided Tour, and privacy-redacted GitHub issue drafting (`CompanionIssueForm.vue` + `companionPrivacy.ts`).
- **Free + Pro Foundation (already on branch):** Local Snippets & Command History, risk-badged Command Cards & UI Action Cards (`open-editor`, `tail-log`, `apply-filter`), Live Log Tail `"Explain This Log"`, Resource Monitor `"Diagnose Spike"`, Pre-Flight Guardrails (`companionGuardrails.ts`), and Google Gemini (BYO Key) + Managed Ferry Pro Proxy (`AiCompanionService.ts`).

---

## 2. Current State of the Code & Environment

- **Git Branch:** `feat/ferry-companion-78` at `9074ec2` (`fix(companion): harden privacy, routing, risk badges, and UI polish (#78)`).
  - Synced with `origin/feat/ferry-companion-78` (`c7edb32`), merged `origin/main` (`9bd762a`), refactored/hardened (`23ee836` — pushed), and remediated all QA findings (`9074ec2` — local commit, not yet pushed).
  - Untracked docs left untouched in working tree: `.agent/handoff/handoff-feature-78.md`, `docs/ssh-connection-architecture.md`, and `docs/superpowers/*`.
- **Typecheck (`npm run typecheck`):** `0` errors (verified after final edits).
- **Build (`npm run build`):** Passed (`out/renderer` in `14.72s`, `CompanionPanel` chunk `37.56 kB` / `10.39 kB` gzip; `out/sidecar/index.cjs` `1,090.56 kB` in `3.32s`).
- **Tests (`npm test`):** `148` passed | `1` skipped (`SessionManager.agent.integration.test.ts` — requires `SSH_AUTH_SOCK`) | `1` failed (`1208` passed, `10` skipped).
  - Only failure was `EditSessionManager.integration.test.ts:183` (`dirty: true` vs `false` on Windows against `127.0.0.1:2299`, which also failed standalone `3 passed | 1 failed` — pre-existing and unrelated to Companion).

---

## 3. Files Actively Edited (Latest Milestone `23ee836`..`9074ec2`)

| File | Purpose & Specific Changes |
| :--- | :--- |
| [contract.ts](file:///c:/toys/ferry-dev/ferry/src/shared/contract.ts) | Added `sanitizeCompanionCommand()`; fixed `DESTRUCTIVE_COMMAND_RE` so `>/dev/null` is not flagged destructive. |
| [companionMarkdown.ts](file:///c:/toys/ferry-dev/ferry/src/shared/companionMarkdown.ts) | Shared `IGNORED_RELEASE_SECTIONS` & `cleanReleaseMarkdownBullet()` for main & renderer. |
| [httpJson.ts](file:///c:/toys/ferry-dev/ferry/src/main/companion/httpJson.ts) | Shared `readJsonWithLimit()` streaming byte-cap reader for `AiCompanionService` & `ReleaseNotesService`. |
| [AiCompanionService.ts](file:///c:/toys/ferry-dev/ferry/src/main/companion/AiCompanionService.ts) | Bounded `history`/`workspaceSignal` on both Gemini & Ferry Pro, `/v1beta` URL fix, non-persisting `testConnection(override?)`, stream cancel on `!res.ok`. |
| [ReleaseNotesService.ts](file:///c:/toys/ferry-dev/ferry/src/main/companion/ReleaseNotesService.ts) | Enforced 1 MB streaming cap via `readJsonWithLimit()`, reused shared markdown cleaner. |
| [companion.ipc.ts](file:///c:/toys/ferry-dev/ferry/src/main/ipc/companion.ipc.ts) & [settings.ipc.ts](file:///c:/toys/ferry-dev/ferry/src/main/ipc/settings.ipc.ts) | Aligned `companion.ipc.ts` with `failValidation` & `validation.ts`, added `companion:ai:test` override support; raised `settings:setUiPref` cap to `131_072` for `companionSnippets` / `companionCmdHistory`. |
| [companionPrivacy.ts](file:///c:/toys/ferry-dev/ferry/src/renderer/src/utils/companionPrivacy.ts) | Redacted JSON-quoted secrets, special-char natural-language passwords, truncated PEMs, quoted POSIX paths; eliminated false positives on `HH:MM:SS` & `utf-8`/`sha-256`. |
| [companionEngine.ts](file:///c:/toys/ferry-dev/ferry/src/renderer/src/utils/companionEngine.ts) | Fixed `Permission denied (publickey).` ordering, `\bkey\b` boundary, transfer-error priority over snippets/bug/filters, and offline Sync/Mirror guidance. |
| [companionSnippets.ts](file:///c:/toys/ferry-dev/ferry/src/renderer/src/utils/companionSnippets.ts) | POSIX single-quote escaping for `logPath` and optional `actionRemotePath` for local `tail-log` / `ls -la` cards. |
| [companion.store.ts](file:///c:/toys/ferry-dev/ferry/src/renderer/src/stores/companion.store.ts) | `escalateCommandRisk` in `runCommandCard()`, unredacted local `tail-log` path, `MAX_CHAT_MESSAGES = 100`, `deliverAiOrLocalReply()` deduplication, sanitized snippets/history, `intro` onboarding & cooldown fixes, `aiBusy` status note. |
| [useTransferIntents.ts](file:///c:/toys/ferry-dev/ferry/src/renderer/src/composables/useTransferIntents.ts) | Always run `evaluateTransferPreFlight()` regardless of `quietMode`. |
| [CompanionPanel.vue](file:///c:/toys/ferry-dev/ferry/src/renderer/src/components/companion/CompanionPanel.vue), [BottomDock.vue](file:///c:/toys/ferry-dev/ferry/src/renderer/src/components/shell/BottomDock.vue), [SettingsDialog.vue](file:///c:/toys/ferry-dev/ferry/src/renderer/src/components/shell/SettingsDialog.vue), [App.vue](file:///c:/toys/ferry-dev/ferry/src/renderer/src/App.vue), [main.css](file:///c:/toys/ferry-dev/ferry/src/renderer/src/assets/main.css), [ui.store.ts](file:///c:/toys/ferry-dev/ferry/src/renderer/src/stores/ui.store.ts) | `Esc`/`Ctrl+Space` focus return to `[data-companion-trigger]`, Popover `Esc` fix, tab spacing, roving dock `tabindex`, non-persisting `testCompanionAi()`, promo toast deferral vs `[data-companion-notice]`, `font-display: swap`, `colorScheme` sync. |
| Tests | Added [companion.ipc.test.ts](file:///c:/toys/ferry-dev/ferry/src/main/ipc/companion.ipc.test.ts) and regression assertions in `ReleaseNotesService.test.ts`, `AiCompanionService.test.ts`, `companionSnippets.test.ts`, `companionEngine.test.ts`, `companionPrivacy.test.ts`, and `companion.store.test.ts`. |

---

## 4. Changes Made (Summary)

- **Security & Privacy:** Fixed `>/dev/null` destructive false positive, `runCommandCard` `mutating` escalation, `settings:setUiPref` 4096-char silent truncation for snippets/history, JSON/special-char/PEM/quoted-path redaction gaps, timestamp/version false positives, and `quietMode` pre-flight bypass.
- **Correctness & Routing:** Fixed `explainLogLine()` `[REDACTED_PATH]` breaking `tail-log`, `Permission denied (publickey)` / `broken pipe` / `EACCES` misrouting, offline Sync Pre-Flight guidance, and `testCompanionAi()` overwriting saved config.
- **UI & Accessibility:** Deferred Companion notice behind `Modern Glass UI` promo toast, restored focus to `[data-companion-trigger]` on `Esc`/`Ctrl+Space`, added roving `tabindex` on `BottomDock`, and fixed `font-display: swap` + `colorScheme` sync.

---

## 5. Everything Tried That Failed (Critical Context)

1. **Running standalone Vite (`vite --config vite.renderer.config.mts`) in browser:** Fails before Vue mounts with `Uncaught SyntaxError: Failed to construct 'WebSocket'` in `@neutralinojs/lib` because `window.NL_PORT` / `NL_TOKEN` are absent outside Neutralino. **Workaround used for live-UI QA:** Scratch `vite.live-qa.config.mts` in conversation `scratch/` injecting `window.api` before `main.ts`.
2. **`openPanel('chat')` inside `aiBusy` guard broke `companionStress.test.ts`:** Calling `this.openPanel('chat')` when `this.aiBusy` was true triggered `loadAiConfig()` (`invoke(companionAiGetConfig)`), overwriting the mocked `rejectInFlight` handle in `companionStress.test.ts` and timing out at 5s. **Fixed** by setting `this.open = true; this.activeView = 'chat'` directly before `pushSystemNote()`.
3. **Live-UI Glass Light contrast (`ba4e4321`):** Toggling Light mode while `ferry-glass` was active showed `class="ferry-glass dark"` mismatch in `SiteTabBar` vs `ui.store`. Added `documentElement.style.colorScheme = theme` in `ui.store.ts`, **not yet re-verified in live UI** after `9074ec2`.

---

## 6. Next Steps (Actionable Roadmap)

1. **Push `9074ec2` to `origin/feat/ferry-companion-78`** (`git push origin feat/ferry-companion-78`).
2. **Live-UI & Neutralino Desktop Re-Verification (`npm run dev`):**
   - Re-verify the `9074ec2` fixes in the live UI (especially Modern Glass UI + Light mode contrast, promo toast deferral vs `[data-companion-notice]`, `Esc`/`Ctrl+Space` focus return, `2>/dev/null` `Read-only` badge, and connected SSH/SFTP dock flows: Terminal `Run in Terminal`, Log Tail `Explain`, Monitor `Diagnose Spike`).
3. **Check PR #165 CI & Merge Readiness:**
   - Confirm GitHub Actions pass on PR #165 and investigate/ignore the pre-existing `EditSessionManager.integration.test.ts:183` Windows flake if needed before merging `#78`.
