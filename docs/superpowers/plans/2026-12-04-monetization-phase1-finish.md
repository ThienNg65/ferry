# Ferry Phase 1 Monetization — Finish, Pricing Matrix & Live UI Inspection Plan

**Date:** 2026-12-04
**Branch:** `phase1-finish` (branched cleanly from `add-marketing-docs` at `22c2acc`; no code changes yet)
**Status:** Revised after plan audit (2026-12-04). D1–D4 decided (§2.1). Ready for implementation approval.
**Builds On:**
- [2026-12-03-monetization-phase1-design.md](../specs/2026-12-03-monetization-phase1-design.md)
- [2026-12-04-monetization-phase1.md](2026-12-04-monetization-phase1.md)
- [2026-12-04-monetization-phase1-flows.md](../specs/2026-12-04-monetization-phase1-flows.md)
- [handoff-monetization-next-phase.md](../../../.agent/handoff/handoff-monetization-next-phase.md)

---

## 1. Goal Description

Complete the code side of Phase 1 monetization in `ferry` (Goal 1) and run a proposals-only live UI inspection (Goal 2):

1. **Refine 3 feature gates** to match the finalized Free vs. Pro product decisions:
   - **SSH Port Forwarding (Tunnels)** → **Pro** (`port_forwarding`). Zero-hostage: saved tunnel rules remain viewable, editable, stoppable, and deletable on Free, and SSH connect is never blocked; starting tunnels requires Pro. On Free, `autoStart` rules are skipped **in the sidecar** (`SessionManager.openFromSite`) and each skipped rule shows a visible "requires Pro" error in the Tunnels panel.
   - **Ferry Companion AI (BYO Gemini key)** → **Free up to 10 AI chats/day** (persisted in sidecar `license.json`, resets daily by local calendar date); **Pro unlocks unlimited AI chats**. Offline Companion features (Report Bug, What's New/Changelog, Guided Tour, local Snippets & Command History, Pre-Flight Guardrails) stay **unlimited Free**. Hide the unused **"Ferry Pro Managed AI Proxy"** (`ferry-pro`) option from Settings UI for Phase 1.
   - **Live Log Tailing (`tail -F`)** → **Free up to 3 concurrent active logs** across all open sites (`FREE_MAX_ACTIVE_TAILS = 3`); **Pro unlocks unlimited**. Attempting a 4th log (open or restart) shows a dialog listing the 3 live logs: the user stops any of them to free a slot (or all on other sites in one click), or **Unlocks Pro for unlimited**.
2. **Add a top-bar `Upgrade` CTA + Free-vs-Pro comparison modal + `SiteTabBar` tier badge:**
   - Visually attractive **`ProBadge` + `Upgrade`** button next to the `Search (Ctrl+K)` bar in `SiteTabBar.vue` when on Free (plus subtle `Trial · Xd left` pill on Trial, quiet `Pro` badge on Pro).
   - Clicking **Upgrade** opens `UpgradeProDialog.vue` with a direct **Free vs. Pro standout feature comparison table**, **"Join the Pros now"** + **"See full feature comparison"** CTAs opening `https://ferryssh.com/#pricing` (bare domain, matching `UpgradeProDialog.vue:10` and the Worker's CORS origin), alongside inline 14-day Trial start and License Key activation.
3. **Publish the canonical categorized Pricing Feature Matrix (Markdown + JSON) for `ferry-website`:**
   - Covers the **3 active Phase 1 tiers** (`Free`, `Pro Personal — $29`, `Pro Commercial — $59/seat`) across all Ferry feature categories + a short **Planned for Phase 2** footnote.
4. **Resolve all stale doc conflicts:**
   - Move Ferry from MIT to a proprietary licence (D1): replace `LICENSE`, put the end-user licence grant into `TERMS.md`, and remove every MIT/open-source claim from the app, legal docs and packaging. Clean up legacy "Ferry Pro Managed AI Proxy" text in `PRIVACY.md`, `TERMS.md` (and fix `PRIVACY.md` Section 6 before Section 5 ordering), `docs/companion.md`, `docs/marketing/launch-playbook.md`, and `docs/marketing/channel-conversion-kit.md`.
5. **Goal 2 — Live App Inspection (Proposals Only):**
   - Inspect the running renderer via a temporary `scratch/` Vite harness (never committed) with mocked `window.api` states in the built-in browser and produce a **proposals-only** change-request list. Implement nothing from Goal 2 without explicit approval.

---

## 2. Locked Product Decisions (from `/grill-me`)

| Decision | Choice |
|---|---|
| SSH Port Forwarding (Tunnels) | Move to **Pro** (`port_forwarding`). Saved rules stay viewable/editable/stoppable/deletable on Free (creating and editing rules stays Free, like B2); `autoStart` skipped in the sidecar on Free with a visible per-rule "requires Pro" error, never a blocked connect. |
| Ferry Companion AI | **10 AI chats/day on Free** (BYO Gemini key, persisted in sidecar `license.json`, resets daily); **unlimited on Pro**. Offline Companion (Report Bug, What's New, Tour, Snippets, Guardrails) stays unlimited Free. Hide legacy `ferry-pro` Managed AI Proxy in Settings UI for Phase 1. |
| Live Log Tailing (`tail -F`) | **3 concurrent active logs on Free** across all open sites; **unlimited on Pro**. 4th log (open or restart) opens a dialog where the user stops any live log (or all on other sites) to continue (D3), or chooses **Unlock Pro for unlimited**. |
| Top-bar Upgrade CTA | Visually attractive `ProBadge` + `Upgrade` button next to `Search (Ctrl+K)` in `SiteTabBar.vue` opening a Free-vs-Pro standout comparison table + "Join the Pros now" / "See more" → `https://ferryssh.com/#pricing`. |
| Pricing Matrix Tiers & Format | 3 active Phase 1 tiers (`Free`, `Pro Personal — $29`, `Pro Commercial — $59/seat`) + short "Planned for Phase 2" footnote, delivered as both Markdown spec and structured JSON for `ferry-website`. |
| Doc Cleanup & Polish | Fix `PRIVACY.md`, `TERMS.md`, `docs/companion.md`, `docs/marketing/launch-playbook.md`, `docs/marketing/channel-conversion-kit.md`, and add `SiteTabBar.vue` tier badge. |
| Goal 2 Inspection Method | Built-in browser via temporary `scratch/` Vite harness covering Free, 3-log cap, 10-chat AI cap, Trial, Pro, Light/Dark/Glass themes. **Proposals only.** |
| Legal policy version | Keep `LEGAL_POLICY_VERSION = '1.3'`: `ferry-v1.9.1` shipped `1.2` and no release tag contains 1.3 yet. |
| Trial expiry with running tails/tunnels | Accepted: gates fire on start only. When a trial expires, >3 running tails and active tunnels keep running until stopped (same as Resource Monitor today). |

### 2.1 Product Decisions (from plan audit)

| ID | Question | Decision |
|---|---|---|
| **D1** | Licence: proprietary EULA now, or stay MIT? | **Proprietary (decided 2026-12-04).** The source repo is already private, Ferry ships commercially via the Microsoft Store, and ports to macOS/Android/iOS are planned. Losing SignPath free OSS signing is accepted (it was never set up). Earlier MIT releases stay MIT for those versions; that cannot be revoked. The licence grant lives in `TERMS.md` (one document, already covered by the in-app consent flow); `LICENSE` becomes a short proprietary notice pointing to it. The maintainer reviews the final TERMS/PRIVACY text before release. |
| **D2** | Snippets: local free forever, *synced* Snippets & Workflows paid in Phase 2? | **Yes (decided).** Footnote says "synced". |
| **D3** | 4th-log dialog: what happens when the user is at the 3-log limit? | **The user chooses which logs to stop (decided).** The dialog lists every live log with its site and a per-row Stop button. Stopping any one frees a slot and enables "Open this log". "Stop all on other sites & open" is a one-click shortcut; "Unlock Pro for unlimited" is the upsell. Stopped logs keep their tab and lines and can be restarted. See §4.3. |
| **D4** | Public contact channel. `PRIVACY.md:6`, `TERMS.md:6,43` and `SECURITY.md:13` link to `github.com/ThienNg65/ferry` issues/advisories, which are unreachable now the repo is private. `PRIVACY.md` "Deletion" tells users to send privacy requests "through the contact above". | **Decided: public `ThienNg65/ferry-release` repo.** General and privacy requests → its Issues; vulnerabilities → its private Security Advisories. See §4.6. |

---

## 3. Complete Categorized Pricing Feature Matrix (`ferry-website` Reference)

This matrix will be written to `docs/superpowers/specs/2026-12-04-pricing-feature-matrix.md` and mirrored in `docs/superpowers/specs/pricing-feature-matrix.json`.

| Category | Feature | Free ($0) | Pro Personal ($29 one-time · PPP ~$14.50) | Pro Commercial ($59/seat one-time) |
|---|---|---|---|---|
| **Connections & Workspace** | Saved sites | Up to 3 (existing >3 never locked) | Unlimited | Unlimited |
| | Simultaneous session tabs | Up to 2 | Unlimited | Unlimited |
| | Quick Connect & browser-style tabs | Included | Included | Included |
| | Multi-hop SSH jump hosts (Bastions) | Saved configs keep working | Create & edit unlimited chains | Create & edit unlimited chains |
| | SOCKS5 & HTTP CONNECT proxy profiles | Saved configs keep working | Custom & default proxy profiles | Custom & default proxy profiles |
| | SSH Port Forwarding (Local & Remote Tunnels) | Saved rules viewable & editable; starting tunnels needs Pro (14-day trial) | Unlimited tunnels | Unlimited tunnels |
| | WinSCP, PuTTY & `~/.ssh/config` 1-click import | Imports that fit in your 3 free site slots | Unlimited | Unlimited |
| | Site groups, search, duplicate & vault export/import | Included | Included | Included |
| | Ed25519 SSH key generator, SSH Agent & 2FA/KBI | Included | Included | Included |
| **File Management & Transfers** | Dual-pane SFTP browser & OS drag-and-drop | Included | Included | Included |
| | Recursive transfer queue, retry & bandwidth cap | Included | Included | Included |
| | Built-in CodeMirror editor & external editor sync | Included | Included | Included |
| | File preview, rename, chmod permissions & symlinks | Included | Included | Included |
| | Archive Compress (.zip) & remote Extract Here | Included | Included | Included |
| | Directory bookmarks & searchable transfer history | Included | Included | Included |
| | One-way Folder Sync (preview, diff & mirror) | — (14-day trial) | Included | Included |
| | File visibility filters (custom hide patterns) | Saved filters keep working | Create & edit filters | Create & edit filters |
| **Terminal, Logs & Monitoring** | GPU-accelerated interactive SSH Terminal (`xterm.js`) | Included | Included | Included |
| | Live Remote Log Tailing (`tail -F`, level filter & search) | Up to 3 concurrent logs | Unlimited concurrent logs | Unlimited concurrent logs |
| | Live Remote Resource Monitor (CPU, RAM, disk, top processes) | — (14-day trial) | Included | Included |
| **Ferry Companion & Productivity** | What's New, Guided Tour & privacy-redacted Bug Report | Included | Included | Included |
| | Local shell Snippets, Command History & Pre-Flight Guardrails | Included | Included | Included |
| | Companion AI Chat, Quick Command, Explain Log & Diagnose Spike (BYO Gemini key; each counts as one chat, failed requests are not counted) | 10 AI chats / day | Unlimited AI chats | Unlimited AI chats |
| | Command Palette (`Ctrl+K`), Workbench/Classic/Glass UI & Accent Themes | Included | Included | Included |
| **Security, Privacy & Licensing** | Local-first Windows DPAPI credential encryption & zero telemetry | Included | Included | Included |
| | Trust-on-first-use (TOFU) host-key verification | Included | Included | Included |
| | Commercial / work usage | Allowed anywhere, including at work | Individual-owned, usable at work | Company-owned, reassignable seats |
| | Device activations | Unlimited | 3 devices | 3 devices per seat |
| | Offline execution & corporate proxy offline token | Offline forever | 100% offline after activation | 100% offline after activation |
| | Updates & billing | All updates | 1 year of updates included | 1 year of updates + VAT invoice |

*Planned for Phase 2 (footnote only, not an active tier): synced Command Snippets & Saved Workflows for Year-2 renewal (local Snippets stay Free; see D2), optional E2EE Cloud Sync & Team Shared Vaults ($5–$8/mo add-on), and macOS/Linux paid builds.*

---

## 4. Proposed Changes

### 4.1 Shared License Contract & Feature Metadata

#### [MODIFY] `src/shared/license.ts`
- Add `FREE_MAX_ACTIVE_TAILS = 3` and `FREE_MAX_AI_CHATS_PER_DAY = 10`.
- Extend `ProFeatureId` with `'port_forwarding'` and `'companion_ai'`.
- Add optional `aiChatsUsedToday?: number`, `aiChatsDailyLimit?: number` and `aiChatsDay?: string` (local `YYYY-MM-DD`) to `LicenseStatus`. `contract.ts:20` only re-exports it, so this is the one place to change.
- Update `PRO_FEATURE_META` entries for `log_tail`, `port_forwarding`, and `companion_ai`.

---

### 4.2 Sidecar Gates, Daily AI Quota & Tests

#### [MODIFY] `src/main/tail/TailManager.ts`
- Add `activeCount(): number` returning `this.tails.size`. `finishEntry()` sets `ended = true` and deletes the entry synchronously (`:158`, `:163-164`), and `stop()` runs it before awaiting `killRemoteTail` (`:335-340`), so the map only ever holds live or reconnecting streams. Reconnecting streams stay counted, so reconnects cannot bypass the cap.

#### [MODIFY] `src/main/ipc/tail.ipc.ts`
- Gate `tail:start` only when `!LicenseService.getInstance().isPro() && TailManager.getInstance().activeCount() >= FREE_MAX_ACTIVE_TAILS`. The handler stays synchronous (no `await` before `TailManager.start`), which keeps concurrent `tail:start` calls race-free.
- Put the live sidecar count in the error message (`"3 of 3 free live logs are running"`) so a renderer/sidecar count mismatch is visible to the user.

#### [MODIFY] `src/main/ipc/tunnels.ipc.ts`
- Add `requirePro('port_forwarding')` in `tunnels:start` after input validation. Keep `tunnels:list` and `tunnels:stop` ungated.

#### [MODIFY] `src/main/ssh/SessionManager.ts` (autoStart bypass)
- `openFromSite` (`:394-397`) calls `PortForwardingManager.startAutoTunnels` directly and never goes through `tunnels:start`. Wrap it in a **non-throwing** `LicenseService.getInstance().isPro()` check. Do **not** call `requirePro` here: that would fail `session:open` and block SSH connect (B2).
- On Free, emit one `tunnelsStatus` event per `autoStart` rule with `status: 'error'` and message `"Port forwarding requires Ferry Pro."` through the existing `PortForwardingManager` `onChange` broadcast (add a small `emitSkipped(sessionId, rule)` method there if `emit` is private). `TunnelsPanel` already renders `errorsByKey`.

#### [MODIFY] `src/main/license/LicenseService.ts`
- Persist `aiChatDay?: string` (local `YYYY-MM-DD`) and `aiChatCount?: number` in `license.json`.
- `getAiChatsUsedToday()`: returns 0 when `aiChatDay !== today`; otherwise the stored count sanitized like `lastSeenMs()` (`:141-144`): a finite integer `>= 0`, anything else is treated as 0.
- Reserve-then-refund instead of consume-before-call:
  - `reserveFreeAiChat(): boolean` returns `false` (no reservation) when `isPro()`. Otherwise it throws `PRO_REQUIRED` (`proFeature: 'companion_ai'`) when `used >= FREE_MAX_AI_CHATS_PER_DAY`, or synchronously increments, persists and broadcasts, then returns `true`.
  - `reserveFreeAiChat()` also records the reservation day. `refundFreeAiChat(reservedDay)` decrements the count only when `reservedDay` is still the stored `aiChatDay` (never below 0), then persists and broadcasts. A refund for a chat reserved before midnight is ignored, so it never returns a chat that another request used on the new day.
- Populate `aiChatsUsedToday`, `aiChatsDailyLimit` and `aiChatsDay` in `getStatus()`.

#### [MODIFY] `src/main/ipc/companion.ipc.ts`
- In `companion:ai:chat`, after validation, skip the quota entirely when the saved provider is `'none'` (`chat()` returns "AI provider is disabled" without a network call). Otherwise call `reserveFreeAiChat()` **synchronously before the first `await`** so concurrent requests cannot exceed 10. If a chat was reserved, call `refundFreeAiChat()` when `chat()` throws or returns `ok: false`. `chat()` reports most failures as returned values, not throws: disabled provider `:945`, bad endpoint `:956-958`, missing key `:1054-1056`, timeout/cancel `:1198-1205`. Users are never charged for failed or cancelled requests.
- Keep `companion:get-releases`, config/test/cancel, and all offline features ungated. `companion:ai:test` stays unmetered: it always sends the fixed prompt "Reply with a JSON summary saying OK." (`AiCompanionService.ts:1218-1258`), so it cannot be used for free chats.

#### [MODIFY] `docs/superpowers/plans/2026-12-04-monetization-phase1.md` (accepted trade-offs)
- Add **A8**: the Free daily AI-chat counter is local and unsigned (like A2); editing `license.json` or turning the clock back resets it. `privacy:deleteAllData` keeps `license.json` (`settings.ipc.ts:179-187`), so it does not reset the counter.

#### [MODIFY] `src/main/ipc/licenseGating.ipc.test.ts`, `src/main/license/LicenseService.test.ts`, new `src/main/ssh/SessionManager.autoTunnels.test.ts` (same mocking style as `SessionManager.proxyResolution.test.ts`)
- Add `activeCount` to the mocked TailManager (`tailMock`, `licenseGating.ipc.test.ts:124-133`) and replace the "tail always gated" assertion (`:125`).
- Add unit/IPC tests covering:
  - `tunnels:start` gated on Free (`port_forwarding`), unlocked on Pro; `tunnels:list`/`tunnels:stop` ungated.
  - `openFromSite` on Free with an `autoStart` rule: connect succeeds, `startAutoTunnels` not called, one `error` status event emitted per rule. On Pro, `startAutoTunnels` is called.
  - `tail:start` allowing 3 concurrent active streams on Free, gating the 4th (`log_tail`), freeing a slot on `tail:stop`, and allowing >3 on Pro.
  - `companion:ai:chat` allowing 10/day on Free, gating the 11th (`companion_ai`), refunding on `ok: false`/throw, not counting when the provider is `'none'`, resetting on day rollover, treating a corrupt/negative stored count as 0, and unlimited on Pro.

#### [MODIFY] `scripts/smoke-neutralino-package.mjs`
- Update lines 714–731: on unlicensed Free builds, verify `tail:start` succeeds and a `tail:line` containing `service started` arrives (the mock SSH server already answers `FERRYPID:` exec at `:138-146`), then `tail:stop`. Keep the existing Free `monitor:start` success check (`:700-702`): on Free the sidecar clamps monitoring to a 30-second summary without process details, and does not reject it with `PRO_REQUIRED`. Use `tunnels:start` returning `PRO_REQUIRED` / `port_forwarding` as the Free gate check instead. Keep the optional `FERRY_SMOKE_LICENSE_TOKEN` block for the Pro path.
- Mark handoff item F8 ("Release CI no longer smoke-tests live tail") in `.agent/handoff/handoff-monetization-next-phase.md` as superseded.

---

### 4.3 Renderer Gates, 3-Log Clear-Other-Sites Dialog & Settings Cleanup

#### [NEW] `src/renderer/src/composables/useTailLimitDialog.ts` & `src/renderer/src/components/shell/TailLimitDialog.vue`
- Singleton dialog state triggered when a Free user already has 3 live `tail -F` streams (across **all** open sites; the cap is global, not per site) and tries to open or restart a 4th. Example: site A has 3 live logs; the user connects site B and opens a log there.
- Content (D3, the user decides):
  - Title "You're following 3 live logs (Free limit)" and the path of the log they're trying to open.
  - A list of every live log: site label, file name, and a **Stop** button per row. Stopping a row calls `tail:stop`, keeps that tab as ended (lines kept, restartable from the tab), and removes the row.
  - **"Open this log"** (primary): disabled until a slot is free; once enabled, it retries the open/restart and closes the dialog.
  - **"Stop all on other sites & open"**: shortcut shown only when other-site logs exist. It stops them, `await`s `Promise.all(...)` of the stops, then retries.
  - **"Unlock Pro for unlimited logs"**: opens `UpgradeProDialog('log_tail')`.
  - **"Cancel"**.
- Every retry happens only after the `tail:stop` calls resolve. `tail:stop` deletes the sidecar entry synchronously, so the retry sees the freed slot.
- The same dialog covers the case where all 3 logs are on the current site: the per-row Stop works there too, so no separate "close one first" message is needed.
  - Use the existing `UModal` + `onDialogTabKeydown` focus-trap pattern from `UpgradeProDialog.vue`.

#### [MODIFY] `src/renderer/src/stores/tailStreams.store.ts`, `src/renderer/src/api.ts` & `src/renderer/src/App.vue`
- Pre-check on Free in **both** `open()` and `restart()` (`LogTailViewer.vue:545` calls `restart()`): live tabs (status `connecting`/`streaming`) **plus** `openingCount` and in-flight restarts. If `>= FREE_MAX_ACTIVE_TAILS`, open `TailLimitDialog` instead of calling IPC. The `open()` pre-check also covers the Companion action card that opens a tail (`companion.store.ts:1731`).
- Add `stop(tailId)`: calls `tail:stop` and marks the tab ended **without** removing it or its lines (today `close()` removes both). Add `stopOtherSessions(keepSessionId)` built on it. Add a `liveTabs` getter (status `connecting`/`streaming`) for the dialog list.
- `api.ts:134` opens `UpgradeProDialog` for **every** sidecar `PRO_REQUIRED`. Route `proFeature === 'log_tail'` to `TailLimitDialog`, and do not open any dialog for `companion_ai` (the Companion panel handles it, see below). Do this so a sidecar rejection after a passed pre-check (e.g. two fast `open()` calls) shows the right dialog.
- Mount `TailLimitDialog` in `App.vue` alongside `UpgradeProDialog`.

#### [MODIFY] `src/renderer/src/stores/tunnels.store.ts`, `TunnelsPanel.vue`, `BottomDock.vue`, `ActivityRail.vue`, `MobileBottomNav.vue`, `SiteFormDialog.vue`
- Soft-gate `tunnels.store.ts` `start()` with `license.guard('port_forwarding')`. (autoStart is handled in the sidecar, §4.2; the store has no autoStart path.)
- Move `<ProBadge />` in `BottomDock.vue` (`:438`, `:562`) from `tail` to `tunnels` (keep on `monitor`), and add `<ProBadge />` to the Tunnels start action, the `ActivityRail.vue` Tunnels button (`:180-196`) and the `MobileBottomNav.vue` Tunnels item (`:179-185`).
- In `SiteFormDialog.vue` (`:940`): on Free, show `<ProBadge />` and the hint "Auto-start needs Ferry Pro" next to the autoStart switch. Creating and editing rules stays Free.

#### [MODIFY] `FilePane.vue`, `BottomDock.vue`, `FileRow.vue`, `FilePreviewDialog.vue`
- Remove the unconditional `log_tail` gate in `FilePane.vue:612` and the empty-tail gate in `BottomDock.vue:76` so Free users can open the Log Tail tab.
- Remove `slot: 'pro'` from the "Tail this file live" item in `FileRow.vue:116` (drop the `#pro-trailing` template at `:243` if nothing else uses it) and the `<ProBadge />` from the Tail action in `FilePreviewDialog.vue:111`. `FileToolbar.vue:66-67` badges are Sync/Compare and stay.

#### [MODIFY] `SettingsDialog.vue`, `companion.store.ts` & `CompanionPanel.vue`
- In `SettingsDialog.vue`: hide the `'ferry-pro'` option from `aiProviderOptions` **unless the saved provider is already `'ferry-pro'`**; in that case keep it listed as `'Ferry Pro Managed AI (legacy)'` so the select, Save and Test keep working (`AppSettingsStore.ts:17` and `companion.ipc.ts:32` still accept it; leave both unchanged). Update the Gemini label to `'Google Gemini (BYO Key · 10/day Free)'`.
- In `companion.store.ts` `requestAiChat` (`:1074`): on Free, when `effectiveAiChatsUsedToday(license.status) >= aiChatsDailyLimit` (the local-day-adjusted count from `license.store.ts`, so the gate resets at midnight together with the counter), short-circuit without IPC and fall through to the existing local reply path with an "out of free AI chats today" hint. The sidecar gate stays as the backstop.
- In `CompanionPanel.vue`: on Free with Gemini configured, show a subtle `X / 10 free AI chats left today` counter with an Upgrade link when exhausted. The counter comes from the sidecar's `LicenseStatus`; treat `aiChatsUsedToday` as 0 when `aiChatsDay` is not the renderer's local today, so the counter resets at midnight without waiting for a broadcast.

---

### 4.4 Top-Bar `Upgrade` Button, Comparison Modal & `SiteTabBar` Tier Badge

#### [MODIFY] `src/renderer/src/components/shell/SiteTabBar.vue`
- Next to `Search (Ctrl+K)`:
  - **Free:** visually distinct `ProBadge` + `Upgrade` button (amber/warning accent, works in standard and Glass themes) opening `UpgradeProDialog` in comparison mode.
  - **Trial:** subtle `Trial · Xd left` pill opening `UpgradeProDialog`. It must call `useUpgradeDialog().open()` directly: `license.guard()` returns `true` for Trial (`license.store.ts:75-78`) and would never open the dialog.
  - **Pro:** quiet `Pro` badge opening Settings → License.
- Responsive: the right-hand cluster is `v-if="!isCompact"` (`:404`). Below 1024px show the icon/badge only (`hidden lg:inline` on the "Upgrade" label, like `Search`'s `hidden sm:inline`). Below 768px add the Upgrade entry to the compact branch (`:231-262`) or the `MobileBottomNav.vue` overflow menu.
- Use `transition-colors` only, with no width/height animation (CLAUDE.md layout rules); check contrast in Light, Dark and Glass.

#### [MODIFY] `src/renderer/src/components/shell/UpgradeProDialog.vue` & `src/renderer/src/composables/useUpgradeDialog.ts`
- Support a **standout Free vs. Pro comparison table** (`max-w-xl` modal) highlighting the highest-impact upgrades (`Saved Sites: 3 → Unlimited`, `Session Tabs: 2 → Unlimited`, `Live Log Tail: 3 logs → Unlimited`, `Companion AI: 10/day → Unlimited`, plus `Folder Sync`, `Resource Monitor`, `SSH Tunnels`, `Jump Hosts & Proxies`, `File Filters`).
- Primary CTA **"Join the Pros now"** + secondary link **"See full feature comparison"** opening the existing `PRICING_URL` (`https://ferryssh.com/#pricing`), alongside inline 14-day Trial start and License Key activation.
- Close the dialog explicitly after a successful `license.activate()` / `importOfflineToken()`. The existing `isPro` watcher (`:30-35`) only fires on a change, so a Trial user who activates a key (true → true) would otherwise keep the dialog open. The watcher does not block Trial users from opening the dialog.

---

### 4.5 Canonical Pricing Matrix Reference (`ferry-website`) & Phase 1 Spec Sync

#### [NEW] `docs/superpowers/specs/2026-12-04-pricing-feature-matrix.md` & `docs/superpowers/specs/pricing-feature-matrix.json`
- Canonical Markdown + structured JSON reference for `ferry-website` to build the pricing page in a separate session.

- JSON shape: `tiers[]` (`id`, `name`, `price`, `pppPrice?`, `billing`, `devices`, `updates`), `categories[]` → `features[]` (`id`, `name`, `values: { free, personal, commercial }`, `footnoteIds?`), and `footnotes[]` (`id`, `text`), so the site renders cards, tables and FAQ without duplicating strings. `ProFeatureId` values are used as feature `id`s where one exists.

#### [MODIFY] `docs/superpowers/specs/2026-12-03-monetization-phase1-design.md`, `docs/superpowers/plans/2026-12-04-monetization-phase1.md` & `docs/superpowers/specs/2026-12-04-monetization-phase1-flows.md`
- Sync the Free vs. Pro summary tables and gate list with the 3 updated gates and link to `2026-12-04-pricing-feature-matrix.md`.
- In the flows spec (`:40`, `:305-309`), "Tail" becomes "4th live log" and tunnels are added to the Pro-tool examples.

---

### 4.6 Doc Conflict Cleanup

#### [MODIFY] `PRIVACY.md` & `TERMS.md`
- Remove the "Ferry Pro Managed AI Proxy" copy (`PRIVACY.md:39`, `TERMS.md:12`). Keep a one-line note that a legacy managed-proxy setting, if already configured, sends redacted prompts to the configured URL.
- Fix `PRIVACY.md` section ordering (`## 5. Ferry Pro Plans, Trials & Licensing` before `## 6. Changes to This Policy`).
- Update Free tier limits (`3 saved sites`, `2 simultaneous tabs`, `3 concurrent live logs`, `10 Companion AI chats/day`).
- Add a `PRIVACY.md` §2 table row: the daily AI-chat counter is stored locally in `license.json` and never transmitted.
- Keep `LEGAL_POLICY_VERSION = '1.3'` (unshipped). `renderLegalMarkdown.test.ts:13-16` pins the H1, `## 1.`, Effective Date and "1.3"; update it if the date changes.
#### [MODIFY] Proprietary licence switch (D1), one commit so nothing contradicts anything else
- `TERMS.md`: replace §1 "Open-Source License, Starter Tier…" with "§1 License Grant & Tiers". It grants a personal, non-exclusive, non-transferable licence to install and use Ferry under the Free, Personal or Commercial tier. It forbids redistributing, reselling, or removing or bypassing licence checks. It keeps the existing "Ferry Pro licensing, plans & ownership" content and the third-party notice line. Fix `:8` (agree to "these Terms", no MIT link) and `:37` ("Consistent with the MIT License" → plain "provided as is" disclaimer). Rename "Starter (Free)" to "Free".
- `LICENSE`: replace the MIT text with a short proprietary notice ("Copyright (c) 2026 ThienNg65. All rights reserved. Use is governed by TERMS.md."). Add one line saying releases up to and including v1.9.1 were published under MIT, which stays true for those versions.
- `package.json:9`: `"license": "SEE LICENSE IN LICENSE"`.
- `README.md:111`: proprietary; link `TERMS.md`.
- `PRIVACY.md:8`: drop "free, open-source (MIT-licensed)"; say "local-first desktop SFTP/SSH client with a free tier".
- `src/renderer/src/components/shell/LegalConsentDialog.vue:123`: drop "free, MIT-licensed".
- `src/renderer/src/components/shell/SettingsDialog.vue:1319` (About): drop "(MIT License)" and the private repo URL; use the website.
- `src/renderer/src/utils/renderLegalMarkdown.ts:7-11`: both `LEGAL_RELATIVE_LINKS` hrefs point into the now-private repo. Point `THIRD_PARTY_LICENSES.txt` at the in-app viewer only (`doc: 'licenses'`), and remove the `LICENSE` entry once TERMS no longer links it. Update `renderLegalMarkdown.test.ts:27-33` to match.
- `scripts/generate-third-party-licenses.mjs:125`: "Generated for Ferry vX (proprietary)". The bundled MIT notices for dependencies (`:222-223`, `THIRD_PARTY_LICENSES.txt`) **stay**: they are the dependencies' licences and are still required.
- `scripts/generate-winget-manifest.mjs:30`: `License: Proprietary`. Leave the published 1.2.2/1.3.2 manifests unchanged (historical).
- `scripts/pack-neutralino.mjs:151,171`: keeps shipping `LICENSE` (now the proprietary notice); no code change, verify the package contents.
- `docs/superpowers/specs/2026-12-03-monetization-phase1-design.md:11,63`: record that the switch happened.
- The maintainer reviews the final TERMS/PRIVACY/LICENSE wording before the release PR (D1).

#### [MODIFY] Public contact links (D4)
- `PRIVACY.md:6`, `TERMS.md:6,43` and `SECURITY.md:13,25` link to issues and security advisories on the private `ThienNg65/ferry` repo, which users can no longer open. Point them at the public repo instead:
  - Issues: `https://github.com/ThienNg65/ferry-release/issues`
  - Private vulnerability reports: `https://github.com/ThienNg65/ferry-release/security/advisories/new`
- `PRIVACY.md` "Deletion": privacy and deletion requests are opened as an issue with **no personal data in the public issue**; the maintainer follows up privately. Say this in one sentence so users don't post their email or key publicly.
- `renderLegalMarkdown.test.ts:20-22` asserts the `ferry/issues` link; update it to `ferry-release/issues`.
- The only other links into the private repo in `src/` are `SettingsDialog.vue:1319` and `renderLegalMarkdown.ts:7,9`, both already handled in the D1 section above.
- **Pre-release check (maintainer, GitHub settings):** `ferry-release` is public, Issues are enabled, and "Private vulnerability reporting" is turned on (Settings → Code security). Without that last setting, the advisory link above returns 404.

#### [MODIFY] `docs/companion.md` & `docs/superpowers/specs/2026-11-21-ferry-companion-tiers-and-gemini-design.md`
- Remove the legacy "Managed Ferry Pro AI Proxy" section and fix "Unlimited BYO Google Gemini API Key" (`:20`); document Free (unlimited offline/snippets/tour/report + 10 BYO Gemini AI chats/day) vs. Pro (unlimited AI chats).
- Add a "Superseded by the Phase 1 monetization design (2026-12-03)" banner to the 2026-11-21 Companion tiers spec; do not rewrite it.

#### [MODIFY] `docs/marketing/launch-playbook.md` & `docs/marketing/channel-conversion-kit.md`
- Update stale v1.3.2 "Free / freeware / Unlimited saved sites & tabs / $0" copy to accurate Free + Pro Freemium positioning.

---

### 4.7 Goal 2: Live App Inspection (Proposals Only)

- Temporary Vite harness in conversation `scratch/` (never committed) mocking `window.api` across Free, 3-log cap, 10-chat AI cap, Trial, and Pro states.
- Built-in browser inspection covering top bar (`Upgrade` CTA / Trial / Pro), `UpgradeProDialog` comparison table, `TailLimitDialog`, `SettingsDialog` (License & Companion AI), `BottomDock`/`TunnelsPanel`/`CompanionPanel`, in Light, Dark, and Glass themes.
- Deliverable: **proposals-only** prioritized change-request list (zero implementation without approval).

---

## 5. Verification Plan

```powershell
npm run typecheck
npm run typecheck:worker
npx vitest run --exclude ".claude/**" --exclude "scratch/**" --exclude "node_modules/**" --exclude "spikes/**" --exclude ".github/scripts/**"
npm run build
npm run smoke:neutralino
```

- Renderer tests updated or added: `tailStreams.store.test.ts` (it calls `open()` 13 times with the license store defaulting to Free, so seed Pro or add the 3-log cap cases explicitly, including `restart()`), a `TailLimitDialog` test (per-row Stop frees a slot and enables "Open this log"; "Stop all on other sites" awaits the stops before retrying and is hidden when every live log is on the current site; stopped tabs keep their lines), `UpgradeProDialog` (Trial pill opens it; closes after key activation), `SettingsDialog` (legacy `ferry-pro` saved provider still selectable), and `companion.store` (exhausted quota short-circuits without IPC).
- Both typechecks pass with 0 errors.
- Full test suite has only the 2 known baseline failures (`src/main/host/dpapiKey.test.ts` and the TLS SAN test in `src/main/companion/AiCompanionService.test.ts`).
- Built `out/sidecar/index.cjs` contains zero matches for `FERRY_TEST_LICENSE` and `__FERRY_ALLOW_TEST_OVERRIDE__`.
- `npm run smoke:neutralino` passes with Free `tail:start` streaming and `monitor:start` in 30-second summary mode.
- Commit Goal 1 on `phase1-finish` using Conventional Commits and zero AI attribution (do not push or comment on PR).

---

## 6. Plan Audit Log (2026-12-04)

| Audit ID | Severity | Resolution in this plan |
|---|---|---|
| F1 autoStart bypasses `tunnels:start` (`SessionManager.ts:394-397`) | P0 | §4.2 sidecar `isPro()` check + per-rule error event; renderer bullet removed. |
| F2 MIT removal contradicts `LICENSE`/`package.json`/README/pack script | P0 | D1 decided: proprietary. §4.6 lists every file, changed in one commit; maintainer reviews wording. New: private-repo contact links → D4. |
| F3 failed AI requests burned quota | P1 | §4.2 reserve-then-refund; `'none'` provider not counted. |
| F4 unvalidated stored count, rollover unspecified | P1 | §4.2 sanitize + day check; A8 trade-off added. |
| F5 `restart()` and global `PRO_REQUIRED` dialog bypass TailLimitDialog | P1 | §4.3 pre-check in `open()`+`restart()` incl. in-flight; `api.ts` routing. |
| F6 11th chat pops a modal per message | P1 | §4.3 store short-circuit; no global dialog for `companion_ai`. |
| F7 saved `ferry-pro` provider breaks the select | P1 | §4.3 keep option as "(legacy)" when saved. |
| F8 `tailMock` lacks `activeCount` | P1 | §4.2 tests. |
| F9 tail stop/start race | P2 | No race; reasoning recorded in §4.2, dialog awaits stops. |
| F10 "Clear" discards log lines | P2 | D3 decided: the user picks which logs to stop (per-row Stop + "stop all on other sites" shortcut); stopped tabs keep their lines. |
| F11 renderer/sidecar count drift | P2 | Sidecar error message carries the live count (§4.2). Orphaned tails after a WebView reload: not addressed; revisit only if a production reload path is confirmed. |
| F12 autoStart switch gives no hint | P2 | §4.3 SiteFormDialog badge + hint. |
| F13 Trial pill vs `guard()`; dialog stays open after key activation | P2 | §4.4. |
| F14 Upgrade CTA missing <768px, crowded 768–1023px | P2 | §4.4 responsive rules. |
| F15 PRIVACY silent on counter | P2 | §4.6. |
| F16 smoke not in verification; handoff F8 stale | P2 | §5 + §4.2. |
| F17 trial expiry with running tails/tunnels | P2 | §2 accepted. |
| F18 matrix import/tunnel wording | P3 | §3. |
| F19 `www.` pricing URL | P3 | Bare domain everywhere. |
| F20 `companion:ai:test` metering | P3 | §4.2 unmetered, reason recorded; matrix counts Quick Command. |
| F21 `LEGAL_POLICY_VERSION` | P3 | Keep 1.3 (§2, §4.6). |
| F22 Goal 2 scope | P3 | Unchanged; run after the Goal 1 commit. |
