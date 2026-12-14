# Ferry Unified Terminal & Log Workspace: Planning Decision Document

**Date:** 2026-12-14  
**Baseline Spec:** [2026-12-14-unified-terminal-log-workspace-spec.md](../specs/2026-12-14-unified-terminal-log-workspace-spec.md)  
**Scope:** Pre-implementation decisions, spec consistency audit, Milestone 0 benchmark gates, and Milestones 0-3 plan (no code or UI changes made).

---

## 1. Decision Register

### Decision 1: Files + Terminal/Log Coexistence in Milestone 2

- **Final Status:** `Recommended (Pending Approval)`
- **Recommendation:** Ship a **Constrained 2-Slot Stage (`Files` + active `Terminal` or `Log Stream` for the same Host, bottom or right split)** in Milestone 2. Defer `Terminal + Log` and `Terminal + Terminal` splits to Milestone 3+.

#### Viable Options & Trade-offs

| Option | Behavior | Trade-offs |
| :--- | :--- | :--- |
| **A. Strict single-pane + fast switching** | One Workspace Item visible at a time; `Ctrl+Shift+E` / `Ctrl+Tab` flips between `Files`, `Terminal`, and `Log Stream`. | Smallest M2 surface and avoids narrow-column squeezing when Local + Remote are open, **but regresses existing SFTP users** who keep Remote Files visible alongside a Terminal or Log Tail (directly conflicting with Spec Section 1 Challenge #3). |
| **B. Constrained 2-Slot Stage (Recommended)** | Full-stage single pane by default for Terminal/Log work; toggling split (`Ctrl+\`` or header button) shows `Files` in Slot 1 (top/left) alongside the Host's active `Terminal` or `Log Stream` in Slot 2 (bottom/right), reusing existing `dockHeight`/`dockWidth`/`dockPosition` resizers. | Zero regression for SFTP + Terminal/Log workflows; **zero `xterm.js` reparenting** (`TerminalView` stays in one fixed `v-show` container that switches between `flex-1` and split dimensions); **zero extra WebGL contexts**; no general tiling tree. Adds minimal layout state (`splitWithFiles`, `bottom` / `right`) and focus switching. |
| **C. General 2-Pane Split (any two items)** | Any two Workspace Items side-by-side (including `Terminal + Terminal` or cross-host items). | Enables Java `Terminal + Log` side-by-side in M2, but introduces per-pane focus routing, dual-slot `xterm.js` mounting/reparenting (`term.open()` cannot run twice), and 2 concurrent WebGL contexts (coupling M2 to Decision #3). |

#### Assumptions Challenged
- **Option A assumption:** Fast switching (`Ctrl+Shift+E`) replaces simultaneous visibility. No usage telemetry exists to show SFTP users rarely use bottom/right split today; existing [App.vue](../../../src/renderer/src/App.vue#L700-L799) and [BottomDock.vue](../../../src/renderer/src/components/shell/BottomDock.vue) were built around simultaneous Files + Terminal/Log visibility.
- **Option C hidden cost:** Because `xterm.js` forbids calling `term.open()` twice on the same instance ([App.vue](../../../src/renderer/src/App.vue#L619-L625)), arbitrary pane swaps require DOM reparenting or dual hosts. Option B avoids this completely because `Files` and `TerminalView` occupy dedicated non-swapping flex slots.
- **Narrow-pane edge case in Option B:** With `showLocalPane` ON and a `right` split, two file panes plus a right terminal easily drop below `COMPACT_HEADER_PX` (`520px`, [ui.store.ts](../../../src/renderer/src/stores/ui.store.ts#L69)). Default split orientation to `bottom` when Local + Remote are both open, or auto-collapse Local pane below threshold.

#### Consequences
- **UX:** Existing WinSCP/SFTP users preserve simultaneous Files + Terminal/Log workflows; Terminal-first users still get distraction-free full stage by default.
- **Architecture:** Reuses existing PointerEvent + rAF resizers and persisted `dockHeight`/`dockWidth`/`dockPosition` preferences; introduces no tiling engine.
- **Scope & Migration:** Small M2b delta; makes clean Classic retirement (Decision #4) viable without breaking WinSCP muscle memory.

#### Evidence Classification
- **Confirmed Facts:** `App.vue` and `BottomDock.vue` already implement `bottom`/`right`/`full` splits with a permanently mounted `v-show` `TerminalView`; `ui.store.ts` already persists `dockHeight`/`dockWidth`/`dockPosition`.
- **Hypotheses:** Existing SFTP users rely on simultaneous Files + Terminal/Log visibility and would treat single-pane-only as a regression.
- **Requires Benchmark:** None.

---

### Decision 2: Log Storage Engine

- **Final Status:** `Deferred to Milestone 0 Benchmark Gate (No Architecture Selected)`
- **Recommendation:** Do **not** lock an architecture before Milestone 0 measures loopback WebSocket slicing under multi-stream burst contention in real Neutralino/WebView2. Treat **Candidate 1 (Sidecar-backed chunked ring + ~500-1,000 line renderer overscan cache)** as the leading hypothesis to validate first, and **Lean DOM virtualizer** as the default log renderer unless it fails the `>= 55 fps` gate.

#### Viable Options & Trade-offs

| Option | Ownership | Trade-offs |
| :--- | :--- | :--- |
| **Candidate 1: Sidecar-backed windowed store** | Node.js sidecar owns ingestion, ANSI-stripped search index, multiline stack-trace grouping, filtering, and viewport slice retrieval. Renderer caches ~500-1,000 overscanned viewport lines. | Hidden streams send **zero raw log lines** over the loopback WebSocket (only coalesced counts/status), isolating active Terminal typing and keeping WebView2 heap small. Separate Node.js V8 heap reduces renderer OOM risk and gives a clean path to optional M3 disk spill. **Risk:** Rapid scrollbar fling depends on loopback WebSocket RTT over the single shared socket in [wsExtension.ts](../../../src/sidecar/wsExtension.ts). |
| **Candidate 2A: Renderer main-thread chunked buffer + Worker search** | Main thread stores non-reactive chunks; Web Worker runs search/filter/grouping. | Synchronous 0ms local scroll reads. **Risk:** Worker needs a shadow copy of line text (2x RAM without `SharedArrayBuffer`), 20 streams x 50k-100k lines inflate WebView2 heap/GC pauses, and all 5 noisy background streams (10k lines/sec) must cross the single WebSocket into WebView2. |
| **Candidate 2B: Worker-owned chunked buffer + windowed viewport** | Web Worker owns ingestion & storage; main thread requests slices via `postMessage`. | Avoids 2x RAM duplication and keeps main thread lean. **Risk:** Loses synchronous scroll advantage (async `postMessage` windowing mirrors Candidate 1's windowing) while still paying full WebSocket ingestion traffic and WebView2 process RAM for hidden streams. |

#### Assumptions Challenged
- **Head-of-line WebSocket contention (Candidate 1):** All RPCs and stream events share one loopback WebSocket (`wsExtension.ts`) using JSON NDJSON framing. Scroll-slice requests must be benchmarked *concurrently* with 10k lines/sec background bursts to prove zero visible blank-frame flashes.
- **Hidden copy cost (Candidate 2):** Without cross-origin-isolated `SharedArrayBuffer` (not configured in Neutralino), Candidate 2 either duplicates line buffers across main thread and Worker (2A) or becomes async windowed scrolling anyway (2B).
- **Existing 64 KiB sidecar cap:** [RemoteShell.ts](../../../src/main/ssh/RemoteShell.ts#L518) pipes `execLines` through [BoundedLineBuffer.ts](../../../src/main/ssh/BoundedLineBuffer.ts#L5), which already truncates every incoming line at `64 KiB` before `TailManager` sees it (see Section 2.6).
- **Canvas vs Lean DOM:** `<canvas>` gives up native selection, accessibility/screen readers, DPI/subpixel text crispness, and copy fidelity. Only consider `<canvas>` if Lean DOM fails the M0 frame-pacing gate.

#### Consequences
- **UX:** Candidate 1 relies on overscan prefetch to feel indistinguishable from synchronous scroll; Candidate 2 risks GC hitches or WebSocket saturation during noisy multi-stream bursts.
- **Architecture:** Candidate 1 adds typed slice/query RPC channels in [contract.ts](../../../src/shared/contract.ts); Candidate 2 keeps `tail:line` streaming and adds a bundled Web Worker. Both eliminate the reactive `linesMap` spread bottleneck in [tailStreams.store.ts](../../../src/renderer/src/stores/tailStreams.store.ts#L36).
- **Scope & Migration:** Contained cleanly within M1 with zero shell/site migration impact.

#### Evidence Classification
- **Confirmed Facts:** Current `tailStreams.store.ts` caps at `MAX_TAIL_LINES = 5000`, copies `linesMap` every 50ms, and [LogTailViewer.vue](../../../src/renderer/src/components/logs/LogTailViewer.vue) runs synchronous main-thread regex/JSON parsing; sidecar uses a single loopback WebSocket; `BoundedLineBuffer` enforces a 64 KiB line cap.
- **Hypotheses:** Candidate 1 will isolate 10k lines/sec bursts far better than Candidate 2, and a 500-1,000 line overscan cache will mask loopback WebSocket slice RTT.
- **Requires Benchmark (M0):** Loopback WS slice RTT under burst load; 100k/500k line search/filter throughput in Node vs WebView2 Worker; 20-stream memory & GC; Lean DOM vs Canvas fps.

---

### Decision 3: WebGL Strategy at 50 to 100 Terminals

- **Final Status:** `Deferred to Milestone 0 Benchmark Gate (No Architecture Selected)`
- **Recommendation:** Do **not** lock Single Active Lease (`K = 1`) vs Warm LRU Pool (`K = 3..4`) until Milestone 0 measures real WebView2 attach/detach latency, visual flicker, and 200% DPI VRAM. Independently, **fix the confirmed O(N) `applyAppearance()` zoom bug in M1**.

#### Viable Options & Trade-offs

| Option | Policy | Trade-offs |
| :--- | :--- | :--- |
| **A. Single Active Lease (`K = 1`)** | Only the visible active Terminal holds a `WebglAddon`. Deactivating disposes it; hidden terminals remain on xterm's DOM renderer under `display: none`. | Minimum GPU VRAM (1 glyph atlas); simplest lifecycle; completely immune to Chromium's ~16-context ceiling. **Risk:** Every `Ctrl+Tab` bounce pays `webgl.dispose()` + `new WebglAddon()` + atlas upload, risking `> 16ms` warm switch latency or 1-frame flash. |
| **B. Warm LRU Pool (`K = 3` or `4`)** | Up to `K` most recently used Terminals retain active `WebglAddon`; activating a `(K+1)`th terminal disposes the LRU context first. | Near-0ms zero-flash `Ctrl+Tab` switching across the active working set (e.g., Java runner + curl + db shells) while staying well below Chromium's ~16-context ceiling at 100 tabs. **Risk:** Holds `K` glyph atlases in GPU memory (4x texture bytes at 200% Windows DPI); slightly more lifecycle logic. |

#### Assumptions Challenged
- **Confirmed O(N) zoom freeze already in codebase:** [terminalStreams.store.ts](../../../src/renderer/src/stores/terminalStreams.store.ts#L664-L674) synchronously iterates over **all** open `Terminal` instances in `applyAppearance()`, updating `fontSize` and calling `term.clearTextureAtlas()` on every instance. With 50-100 terminals open, `Ctrl+Wheel` zoom will stall the UI regardless of WebGL pooling. Fix in M1 with a monotonic `appearanceVersion` counter: apply immediately to the active terminal only, and lazily sync hidden terminals upon activation.
- **Orthogonal RAM problem:** WebGL pooling prevents GPU context loss, NOT JS heap growth. Pro allows `50,000` scrollback lines ([ui.store.ts](../../../src/renderer/src/stores/ui.store.ts#L47)); 100 filled `xterm.js` instances could consume gigabytes of JS heap. M0 must measure WebView2 Private Working Set + JS heap at 50 and 100 filled terminals to gate M3 background scrollback compaction.

#### Consequences
- **UX:** Governs whether rapid `Ctrl+Tab` switching stays `< 16ms` and flicker-free while guaranteeing `0` `webglcontextlost` events at 50-100 terminals.
- **Architecture:** Isolated inside a `TerminalWebglLeaseManager` in the renderer (`TerminalView` / `terminalStreams.store.ts`); zero sidecar/IPC changes.
- **Scope & Migration:** Ships in M1 with zero migration risk.

#### Evidence Classification
- **Confirmed Facts:** [TerminalView.vue](../../../src/renderer/src/components/terminal/TerminalView.vue#L103-L122) attaches `WebglAddon` per session and never detaches on switch; `applyAppearance()` clears atlases synchronously for all instances; `SCROLLBACK_OPTIONS` allows up to `50,000` lines.
- **Hypotheses:** Warm LRU (`K = 3..4`) will outperform `K = 1` on `Ctrl+Tab` flicker/latency at low VRAM cost; 100 terminals at 50k filled scrollback will require compaction in M3.
- **Requires Benchmark (M0):** WebView2 `dispose` + `loadAddon` latency and visual flash at 100% and 200% DPI; VRAM delta (`K = 1` vs `3` vs `4`); 50 and 100 terminal JS heap/working set at 10k vs 50k scrollback.

---

### Decision 4: Legacy Classic Layout Policy

- **Final Status:** `Recommended (Pending Approval)`
- **Recommendation:** **Leave Classic untouched in Milestone 1, then retire Legacy Classic cleanly in Milestone 2** by migrating Classic users onto a **Files-first + Bottom Split + auto-collapsed Sidebar** profile inside the Unified Shell. Do **not** retain a frozen parallel Classic shell in M2.

#### Viable Options & Trade-offs

| Option | Behavior | Trade-offs |
| :--- | :--- | :--- |
| **A. Clean retirement in M2 with profile migration (Recommended)** | Classic continues working untouched in M1. In M2, retire `ActivityRail`, `SiteTabBar`, `SessionManagerView`, `LayoutPickerDialog`, and the 7-tab `BottomDock`. Auto-migrate `layoutPreset === 'classic'` users to Unified Shell with `defaultConnectView: 'files'`, `showLocalPane: true`, `splitWithFiles: true` (`bottom`), and `sidebarAutoCollapse: true`. | Single shell, single store model, single verification matrix ([DESIGN.md](../../../DESIGN.md) Golden Rule #1). Preserves what Classic users actually value (Files-first dual-pane + bottom Terminal/Log, no `ActivityRail`) while giving them multi-terminal/multi-log Hosts. **Risk:** Brief visual adjustment for Classic users. |
| **B. Retain frozen Classic fallback in M2** | Keep a Settings toggle for Legacy Classic during the M2 transition release. | **Severe maintenance trap:** Classic is NOT an isolated skin. Codebase inspection shows `ui.showActivityRail`, `ui.sitesSidebarEnabled`, and `layoutPreset === 'classic'` branches woven across 10+ components (`App.vue`, `BottomDock.vue`, `FilePane.vue`, `FileList.vue`, `SitesSidebar.vue`, `SiteTabBar.vue`, `CompanionPanel.vue`, `SettingsDialog.vue`, `BottomStatusBar.vue`, `SessionManagerView.vue`) and bound to 1:1 `SessionTab`. Maintaining it across the M2 domain rewrite creates parallel shell adapters, breaks multi-terminal/multi-log parity when toggled, and doubles QA across Light/Dark/Glass/Breakpoints. |

#### Assumptions Challenged
- **"Frozen" means free:** Because M2 replaces 1:1 `SessionTab` and `useDockState().openDock()` across Companion, Transfers, Monitor, Tunnels, and FilePane, a "frozen" Classic shell still requires compatibility shims and ongoing regression testing.
- **Hidden Pro license coupling:** [license.ts](../../../src/shared/license.ts#L105-L108) currently ties the `custom_layout` Pro feature explicitly to *"Modern Workbench and Classic layouts"*. Retiring Classic requires an explicit `custom_layout` disposition (see Section 2.5).

#### Consequences
- **UX:** Classic users keep Files-first dual-pane + bottom Terminal/Log without an `ActivityRail`, backed by a one-time non-blocking What's New migration note.
- **Architecture:** Removes 10+ conditional shell branches and legacy layout components cleanly in M2b.
- **Scope & Migration:** Reduces M2 scope/QA risk; requires deterministic one-time migration of `ferry:ui:layoutPreset`, `showActivityRail`, `sitesSidebarEnabled`, `sitesSidebarPinned`, and `toolPlacement`.

#### Evidence Classification
- **Confirmed Facts:** Classic conditionals span 10+ components and couple tightly to 1:1 `SessionTab` + 7-tab `BottomDock`; `custom_layout` in `license.ts` explicitly references Classic.
- **Hypotheses:** Classic users primarily want Files-first + bottom split + no Activity Rail rather than the literal 7-tab dock chrome.
- **Requires Benchmark:** None.

---

## 2. Specification Corrections

### 2.1 Keyboard Shortcut Inconsistency (`Ctrl+F` vs `Ctrl+Shift+F` & Existing Bindings)
- **Contradiction:** Sections 3.4 ([L106](../specs/2026-12-14-unified-terminal-log-workspace-spec.md#L106)), 3.5 ([L112](../specs/2026-12-14-unified-terminal-log-workspace-spec.md#L112)), and 4.4 ([L156](../specs/2026-12-14-unified-terminal-log-workspace-spec.md#L156)) say `Ctrl+F` opens Find in **both** Terminal and Log Stream, whereas Section 4.8 ([L186](../specs/2026-12-14-unified-terminal-log-workspace-spec.md#L186)) restricts Terminal Find to **`Ctrl+Shift+F`** (and `Ctrl+F` to Log/Files). Meanwhile Section 4.8 ([L178](../specs/2026-12-14-unified-terminal-log-workspace-spec.md#L178)) omits `Ctrl+F` from the terminal-protected keys list even though `Ctrl+F` is bash/zsh forward-char and vim page-down (and the codebase ALREADY enforces `Ctrl+Shift+F` in [terminalStreams.store.ts](../../../src/renderer/src/stores/terminalStreams.store.ts#L620) and [ShortcutsDialog.vue](../../../src/renderer/src/components/shell/ShortcutsDialog.vue#L41-L43)).
- **Missing Existing Bindings:** Section 4.8 does not reconcile `Ctrl+Shift+C`/`V` ([terminalKeys.ts](../../../src/renderer/src/utils/terminalKeys.ts#L32-L46)), `Alt+Space`/`Ctrl+Shift+Space` (`TerminalCommandBar`, [terminalStreams.store.ts](../../../src/renderer/src/stores/terminalStreams.store.ts#L607-L616)), `Ctrl+\`` ([App.vue](../../../src/renderer/src/App.vue#L389)), or `Ctrl+Space` (Companion, [App.vue](../../../src/renderer/src/App.vue#L374)).
- **Proposed Resolution:**
  1. Standardize across Sections 3.4, 3.5, 4.4, 4.8, and AC #5: inside `.xterm`, **`Ctrl+Shift+F`** opens Terminal Find and **`Ctrl+F`** passes through to the shell/TUI (add `Ctrl+F` to the protected-keys list). In **Log Stream** and **Files**, both **`Ctrl+F`** and **`Ctrl+Shift+F`** open Find/Filter.
  2. Clarify `Esc` focus rules: when Terminal Find input is focused, `Esc` closes Find and returns focus to `.xterm`; when `.xterm` is focused, `Esc` goes to the shell.
  3. Preserve `Ctrl+Shift+C`/`V`, `Alt+Space`/`Ctrl+Shift+Space`, and `Ctrl+Space` (outside `.xterm`); bind `Ctrl+\`` to toggle the Files + Terminal/Log split (Decision #1 Option B) or focus the Host's active Terminal.
  4. Require `xterm`'s `attachCustomKeyEventHandler` to explicitly yield (`return false`) for all app-level shell-safe chords (`Ctrl+Shift+K`, `Ctrl+Tab`, `Ctrl+Shift+Tab`, `Ctrl+Shift+T`, `Ctrl+Shift+E`, `Ctrl+Shift+F`, `Ctrl+Shift+B`, `Ctrl+Shift+W`, `Ctrl+=`/`-`/`0`, `Ctrl+\``) and `preventDefault()` WebView2's native browser zoom on `Ctrl+=`/`-`/`0`/`Ctrl+Wheel`.

### 2.2 Host Connection vs Workspace Item Lifecycle
- **Ambiguities:**
  1. Unclear whether duplicate Host tabs for the same saved site (`duplicateTab` / `forceNewTab` in [sessions.store.ts](../../../src/renderer/src/stores/sessions.store.ts#L840-L858)) still exist.
  2. Unclear what happens when closing the **last** Workspace Item under a connected Host.
  3. Section 3.1 defaults new connections to `Terminal`, while Section 7 ([L295](../specs/2026-12-14-unified-terminal-log-workspace-spec.md#L295)) migrates tabs to `Files` and ([L303](../specs/2026-12-14-unified-terminal-log-workspace-spec.md#L303)) stops eagerly opening PTYs for `Files`, without addressing the reverse (avoiding eager SFTP directory listing when connecting directly to `Terminal`).
  4. Renderer [terminalStreams.store.ts](../../../src/renderer/src/stores/terminalStreams.store.ts#L52) is keyed 1:1 by `sessionId`, whereas sidecar [TerminalManager.ts](../../../src/main/terminal/TerminalManager.ts#L107) and [TailManager.ts](../../../src/main/tail/TailManager.ts#L79) already support N items per `sessionId`.
- **Proposed Resolution:**
  1. **1:1 Saved Site -> Host Group** (deduped by `siteId`; retire duplicate tabs for the same saved site since multiple terminals/logs live inside the Host). Quick Connect creates an ad-hoc `hostId` (promote-to-site binds it to `siteId`).
  2. **Closing the last Workspace Item keeps the Host connected** (preventing accidental termination of 2FA sessions, transfers, or tunnels), displaying a minimal empty Host stage with 1-click `New Terminal`, `Browse Files`, `Open Log Stream`, and `Disconnect`.
  3. **Symmetric lazy init:** Connecting to `Terminal` skips eager `remoteFs.loadForSession()` (saving SFTP channel/listing cost); connecting to `Files` skips eager `terminal:open` (saving 1 PTY slot). Default connect view is a global setting (`Files` for migrated existing users, `Terminal` for new installs) with optional per-site override.
  4. **Explicit M2a keying contract:** Re-key `terminalStreams.store.ts` by `terminalItemId` (`terminalItemId -> { hostId, sessionId, terminalId }`), matching `tailStreams.store.ts`'s `tailId` pattern.

### 2.3 Files and Terminal Coexistence Alignment
- **Inconsistency:** Section 1 Challenge #3 requires preserving Files + Terminal/Log coexistence, Sections 2.2 and 3.7 describe single-pane switching only, Section 6 M2 defers it to Open Decision #1, and Section 6 M3 ([L279](../specs/2026-12-14-unified-terminal-log-workspace-spec.md#L279)) assumes a split already exists (*"2-pane split refinement"*).
- **Proposed Resolution:** Align Sections 2.2, 3.7, 6 (M2b & M3), and 9.6 to Decision #1 Option B (constrained `Files + active Terminal/Log` split in M2b; optional `Terminal + Log` split refinement in M3).

### 2.4 Connection Recovery and Dormant Workspace Restoration
- **Gaps & Codebase Conflicts:**
  1. **Scrollback wipe today:** [sessions.store.ts](../../../src/renderer/src/stores/sessions.store.ts#L53-L71) calls `teardownSession(priorSid, nextSessionId)` on reconnect, which calls `terminalStreams.disposeForSession(priorSid)` and **wipes terminal scrollback**, violating AC #6.
  2. **Duplicate log replay today:** [tailStreams.store.ts](../../../src/renderer/src/stores/tailStreams.store.ts#L396) restarts tails without passing `historyLines: 0`, replaying 200 duplicate lines after reconnect.
  3. **Quick Connect dormancy:** Unsaved Quick Connect credentials are volatile in memory ([sessions.store.ts](../../../src/renderer/src/stores/sessions.store.ts#L51)) and cannot auto-restore across restarts.
  4. **Dormant activation & Free tail cap:** Unspecified whether clicking one dormant item starts all sibling items, and what happens if a reconnecting Host has more open Log Streams than `FREE_MAX_ACTIVE_TAILS = 1`.
- **Proposed Resolution:**
  1. Add `terminalStreams.rebindSession(oldSessionId, newSessionId)` so terminal instances and scrollback survive disconnect and Host reconnect. Only dispose when the user explicitly closes the Terminal item or Host Group. On Host reconnect, auto-restart only the active/triggering Terminal (appending `[Reconnected: shell restarted]`), leaving sibling Terminals on that Host with a 1-click `Restart shell` banner (preventing a `MaxSessions` spike).
  2. Restart rebound Log Streams with `historyLines: 0` after inserting `--- Reconnected ---`, preventing duplicate line replay.
  3. Persist only **saved-site-backed** Hosts as Dormant across app restarts; keep Quick Connect hosts session-only (reachable via Recent Quick Connects on Home).
  4. Clicking a dormant Workspace Item connects the Host and activates only that clicked item (siblings stay dormant until clicked). On live Host reconnect, auto-restart open Log Streams up to the active license cap and mark excess streams `Paused (Free limit)` inline without modal loops.

### 2.5 Free and Pro Limits Under the New Host Model
- **Gaps Found in [license.ts](../../../src/shared/license.ts):**
  1. **`FREE_MAX_ACTIVE_TABS = 2` vs M3 connection pooling:** [SessionManager.ts](../../../src/main/ssh/SessionManager.ts#L410-L423) counts active `sessionId`s. If M3's secondary pooled `ssh2.Client` registers as a second session, a Free user on 1 Host would hit `tabs_limit`.
  2. **`FREE_MAX_SCROLLBACK = 5000` vs 50k-100k Log buffer:** Spec Section 7 does not state whether Free Log Streams receive the 50k-100k line buffer (required for AC #2) or are capped at 5,000 lines.
  3. **`custom_layout` Pro gate omitted:** [license.ts](../../../src/shared/license.ts#L23) gates layout toggles behind `custom_layout` (tested in [ProCustomizationGates.test.ts](../../../src/renderer/src/components/shell/__tests__/ProCustomizationGates.test.ts)), which becomes obsolete when `ActivityRail` and Classic are retired.
  4. **Stale error copy:** [companion.store.ts](../../../src/renderer/src/stores/companion.store.ts#L1808) hardcodes `(3 concurrent logs)` while `FREE_MAX_ACTIVE_TAILS = 1`.
- **Proposed Resolution:**
  1. Bind the Free connection limit strictly to **logical connected Hosts (`FREE_MAX_ACTIVE_HOSTS = 2`)**, never pooled secondary `ssh2.Client` sockets. Update `PRO_FEATURE_META.tabs_limit` copy to *"Unlimited simultaneous hosts"*.
  2. Explicitly confirm **50k-100k Log Stream retention is Free** (bounded by `FREE_MAX_ACTIVE_TAILS = 1`), while `FREE_MAX_SCROLLBACK = 5000` applies strictly to `xterm.js` Terminal scrollback.
  3. **Retire the `custom_layout` Pro gate in M2** so Unified Shell ergonomics (collapsible Sidebar, Local pane toggle, Files + Terminal split) are free for all users.
  4. Update `companion.store.ts` to derive its limit message from `FREE_MAX_ACTIVE_TAILS`.

### 2.6 Additional Technical & Spec Alignments
- **2 MB Single Log Line vs `BoundedLineBuffer` (`64 KiB` Cap):** Spec Sections 8.2 ([L327](../specs/2026-12-14-unified-terminal-log-workspace-spec.md#L327)) and 10 #1 ([L346](../specs/2026-12-14-unified-terminal-log-workspace-spec.md#L346)) describe clicking a visually truncated 2 MB line to *"inspect/copy full line"*, but [BoundedLineBuffer.ts](../../../src/main/ssh/BoundedLineBuffer.ts#L5) discards everything past `64 KiB` on the sidecar.
  - *Resolution:* Keep a hard sidecar per-line cap (`64 KiB` current, or optionally evaluate `256 KiB` in M0, never unbounded 2 MB in RAM), visually truncate rows at `8-16 KiB`, and show an explicit `[Captured up to 64 KiB cap]` badge in the Inspector/Copy flow. Update Benchmark 8.2 to verify safe capping and `< 16ms` render/search on a 2 MB incoming line.
- **Zoom Range & Base-Font Semantics:** Section 4.2 specifies `9px` to `28px`, while [terminalAppearance.ts](../../../src/renderer/src/utils/terminalAppearance.ts#L209-L210) clamps `10px` to `24px`. Also, Section 2.2 mentions a *"zoom indicator (shown only when not 100%)"* while Section 4.2 mentions a transient `14px` pill.
  - *Resolution:* Widen `clampFontSize` to `9px-28px` in M1. Define zoom as an offset from the user's Settings base `terminalFontSize` so `Ctrl+0` resets to their configured base size (not hardcoded `14px`), show the transient pixel pill (e.g., `16px`) during zoom, and show the bottom-strip indicator only when `effectiveFontSize !== baseFontSize`.
- **Wrap Mode Scope:** Clarify that migrated `ferry:tail:wrapLines` sets the default for new Log Streams while per-item `Wrap` toggles override and persist per Log Stream.
- **`node-pty` Contradiction:** Section 6 M3 ([L279](../specs/2026-12-14-unified-terminal-log-workspace-spec.md#L279)) lists *"local shell (`node-pty`) evaluation"* while Explicitly Deferred ([L282](../specs/2026-12-14-unified-terminal-log-workspace-spec.md#L282)) defers it beyond V1. Remove `node-pty` from M3.
- **AC-to-Milestone & Design Exploration Mapping:** Tag each Acceptance Criterion and Benchmark Target with its milestone (`M0`/`M1`/`M2`/`M3`), split AC #1 into M2 (actionable `MaxSessions` error) vs M3 (seamless pooling), and split Section 9's Design Explorations into **M1 gates (#3, #4)** and **M2 gates (#1, #2, #5, #6)**.

---

## 3. Benchmark Plan (Milestone 0 Gate)

Execute all benchmarks inside the **real Neutralino WebView2 + Node.js sidecar runtime on Windows** (not jsdom/Vitest mocks), at both **100% and 200% Windows display scaling**, recording hardware/OS/WebView2/Node versions in a signed-off Benchmark Results Addendum.

### 3.1 Suite A: Log Storage Engine & Log Renderer (Decision #2)

- **Test Corpora:**
  1. Realistic Java/Spring logs (**100k and 500k lines**, ~180 bytes/line avg): ISO timestamps, `INFO`/`WARN`/`ERROR`, 10% multiline stack traces (`\tat ...`, `Caused by:`, `... N more`, 15-40 lines deep), 15% ANSI SGR (16/256/RGB), 10% JSON lines (1-8 KB).
  2. Oversized line corpus: 2 MB single-line minified JSON entries mixed with standard lines.
  3. Multi-stream burst corpus: 5 hidden streams at 2,000 lines/sec each (**10,000 lines/sec total**) + 1 active stream at 500 lines/sec + 1 active Terminal receiving keystrokes every 100ms.
- **Candidates:** Storage: **Candidate 1** (Sidecar chunked ring + loopback WS slice RPC + 500-1,000 line overscan cache) vs **Candidate 2A** (Main-thread chunks + Worker search) vs **Candidate 2B** (Worker-owned chunks + `postMessage` slices). Renderer: **Lean DOM virtualizer** vs **HTML5 `<canvas>`**.

| Scenario | Metrics | Decision Gate |
| :--- | :--- | :--- |
| **A1. Scroll fling (100k lines + 500 lines/sec live ingest)** | FPS (P50/P5), max frame time, visible blank-frame count, slice RTT (P50/P95/P99) | `>= 55 fps`, `0` frames `> 50ms`, `0` blank flashes; Candidate 1 slice RTT P95 `< 8ms` |
| **A2. Search & grep + multiline grouping (100k & 500k lines)** | Query-to-first-result P95, stale-query cancel overhead at 10 keys/sec, main-thread input lag | 100k P95 `< 100ms`, 500k P95 `< 300ms`, input lag `< 16ms` |
| **A3. Background burst isolation (5 x 2k lines/sec + active Terminal)** | Added Terminal key-to-echo P95 latency, WebSocket queue depth, renderer CPU % | Added echo latency `< 16ms`, zero dropped keystrokes |
| **A4. Memory & cleanup (20 streams x 50k lines, 10 min, close all)** | Node RSS/heap, WebView2 Private Working Set + JS heap, post-close retained heap % | Bounded steady-state RAM; `< 5%` heap retained post-close |
| **A5. Single 2 MB minified JSON line** | Ingestion stall, render frame time, regex search time | All `< 16ms`, zero OOM or regex freeze |

- **Selection Rules:**
  - Choose **Candidate 1** if A1 passes (`>= 55 fps`, `0` blank flashes, slice RTT P95 `< 8ms`), A2 passes, and A3/A4 match or beat Candidate 2 on WebView2 heap and burst isolation.
  - Choose **Candidate 2** ONLY if Candidate 1 fails A1 smoothness/latency AND Candidate 2 passes A2, A3 (`< 16ms` echo overhead under 10k lines/sec), and A4 without GC stalls `> 50ms`.
  - Choose **Lean DOM virtualizer** if it passes A1 in both unwrapped and wrapped modes; consider `<canvas>` ONLY if Lean DOM fails A1.

### 3.2 Suite B: WebGL Strategy & 50-100 Terminal Memory (Decision #3)

- **Candidates:** **Single Active Lease (`K = 1`)** vs **Warm LRU Pool (`K = 3` and `K = 4`)** at 100% and 200% DPI.

| Scenario | Metrics | Decision Gate |
| :--- | :--- | :--- |
| **B1. Rapid switching (50 open Terminals, 3 full sweeps + 50 alternating `Ctrl+Tab` bounces)** | Switch-to-paint latency (P50/P95/P99), `webglcontextlost` count, 60fps capture flicker check | `0` `webglcontextlost`; warm `Ctrl+Tab` P95 `< 16ms`; cold P95 `< 32ms`; zero visible flash |
| **B2. GPU VRAM & zoom cost (`K = 1` vs `3` vs `4` at 100% & 200% DPI)** | WebView2 GPU process memory delta, zoom tick frame time | GPU delta `< 100 MB` at 200% DPI; zoom tick `< 16ms` |
| **B3. 50 & 100 filled `xterm.js` instances (10k vs 50k scrollback)** | WebView2 JS heap & Private Working Set, GC pause times, post-close retention % | Sets steady-state RAM ceiling; `< 5%` retention post-close |
| **B4. Background terminal flood (5 hidden terminals streaming while typing in active terminal)** | Active terminal key-to-echo latency, flow-control stability | Added echo latency `< 16ms` |

- **Selection Rules:**
  - Choose **Single Active Lease (`K = 1`)** if B1 warm switch P95 `< 16ms` with zero visible flash at 200% DPI.
  - Choose **Warm LRU Pool (`K = 3` or `4`)** if `K = 1` exceeds `16ms` P95 or flashes on `Ctrl+Tab`, provided GPU VRAM delta `< 100 MB` at 200% DPI and `0` `webglcontextlost` events occur.
  - **M3 Compaction Trigger:** If B3 exceeds `1.5 GB` WebView2 working set (or `> 50ms` GC stalls) at 100 filled terminals (50k scrollback), mark **M3 Background Scrollback Compaction** as **Required**; otherwise keep it deferred.

### 3.3 Verification C: SSH `MaxSessions` Error Classification
- Run against local Docker OpenSSH configured with `MaxSessions 4` (plus Dropbear if available), opening 1 SFTP + 1 exec + 3 PTY/tail channels to force refusal on channel #5.
- Record exact `ssh2` error codes/messages on `client.shell()` and `client.exec()` and unit-test a deterministic `isChannelLimitError(err)` helper for M2 UX and M3 pooling.

---

## 4. Refined Milestone Plan (Milestones 0-3)

### Milestone 0: Benchmarks & Validation (Gate)
- **Scope:** Run Suites A, B, and Verification C using a throwaway dev harness; test `64 KiB` vs `256 KiB` `BoundedLineBuffer` ceiling on 2 MB lines; publish Benchmark Results Addendum.
- **Dependencies:** Docker SSH fixture + Neutralino Windows dev build.
- **Exit Criteria:** Decisions #2 and #3 locked with measured WebView2 data; `isChannelLimitError` verified; zero production UI/store modifications.

### Milestone 1: Flagship Terminal & Log Engine (Inside Existing Shell)
- **Prerequisites:** M0 sign-off + Design Explorations #3 (Log Reading) and #4 (Search/Filter/Inspector) approved across Obsidian Dark, Porcelain Light, and Reduce Transparency ON/OFF.
- **Scope:**
  - Implement M0-selected WebGL Lease/LRU manager in `TerminalView.vue` / `terminalStreams.store.ts`.
  - Widen `clampFontSize` to `9px-28px`, implement base-font zoom offset (`Ctrl+Wheel`/`Ctrl+=`/`-`/`0`) with WebView2 zoom suppression and 120ms debounced PTY resize, and fix the O(N) `applyAppearance()` loop via `appearanceVersion` lazy stamping.
  - Enforce terminal-safe Find (`Ctrl+Shift+F` in Terminal, `Ctrl+F`/`Ctrl+Shift+F` in Log Viewer, `Esc` focus return).
  - Replace [LogTailViewer.vue](../../../src/renderer/src/components/logs/LogTailViewer.vue) and reactive `linesMap` in [tailStreams.store.ts](../../../src/renderer/src/stores/tailStreams.store.ts) with the M0-validated Log Engine + Viewer: monochrome default on `TerminalTheme`, zero-dependency ANSI SGR parser + non-SGR stripping, optional token-only level tinting, anchor-stable `Following`/`Paused` across eviction & rotation, off-main-thread Find + `grep` + Java/Python/Go multiline stack-trace grouping + `Show in full log`, on-demand JSON/Line Inspector (preserving Companion `Explain log line`), logical `[startSeq..endSeq]` selection + `Ctrl+C` plain / `Copy raw`, and pref migration (`ferry:tail:wrapLines` kept, `ferry:tail:fontSize` retired, legacy dashboard chrome deleted).
- **Unchanged in M1:** Existing `SiteTabBar`, `ActivityRail`, `BottomDock`, Classic layout, and 1:1 `SessionTab` stay untouched.
- **Exit Criteria:** AC #2, #3, #4, and M1 portions of AC #5 pass; M0/M1 performance gates pass; `npm run typecheck`, `npm test`, `npm run build`, and `ferry-ui-verification` pass.

### Milestone 2: Unified Workspace Shell & Multi-Item Hosts (Core V1 Flagship)
Split into two sequential slices so domain correctness is locked before replacing the shell:

- **Slice M2a (Domain Model, Multi-Item Hosts & Recovery):**
  - *Prerequisites:* M1 complete.
  - Decouple `Host` (1:1 saved-site dedup) from `WorkspaceItem` (`Files` 0..1, `Terminal` 0..N, `Log Stream` 0..N) with symmetric lazy init (no eager PTY on Files connect; no eager SFTP load on Terminal connect) and keep-Host-connected behavior when closing the last item.
  - Re-key `terminalStreams.store.ts` by `terminalItemId`; support multiple Terminals per Host (`openShellAt` CWD handoff from Files, inline rename).
  - Implement Host-level recovery: `terminalStreams.rebindSession()` preserving scrollback, `tailStreams` reconnect with `historyLines: 0` + `--- Reconnected ---` (respecting `FREE_MAX_ACTIVE_TAILS`), explicit-only Files refresh.
  - Implement Dormant persistence/restore for saved-site Hosts (migrating `openTabSiteIds` one-time; Quick Connect remains session-only).
  - Introduce `WorkspaceRouter` replacing `useDockState().openDock(...)` across Companion, TransferQueue, Monitor, Tunnels, and FilePane; fix stale Companion log-limit copy; key Free limit to `FREE_MAX_ACTIVE_HOSTS = 2`; retire `custom_layout` Pro gate; surface actionable `MaxSessions` channel-limit errors.
- **Slice M2b (Unified Shell UI, Coexistence Split & Migration):**
  - *Prerequisites:* M2a tests green + Design Explorations #1, #2, #5, #6 approved across Dark/Light + Reduce Transparency.
  - Ship 3-role Unified Shell ([DESIGN.md](../../../DESIGN.md)): collapsible Host-grouped `WorkspaceSidebar`, `UnifiedTopContextBar`, `QuietBottomUtilityStrip` (transient drawers for Transfers/Activity/Edits/Monitor/Tunnels/Companion), `HomeLaunchpad`, and Compact (`< 768px`) slide-over drawer (`>= 44px` targets).
  - Ship Constrained 2-Slot Stage (`Files` + active `Terminal` or `Log Stream`, bottom/right, `Ctrl+\`` toggle).
  - Ship Quick Switcher (`Ctrl+Shift+K`), MRU Switcher (`Ctrl+Tab`/`Ctrl+Shift+Tab`), terminal-safe shortcut router, updated `ShortcutsDialog.vue`, and close-Host warning when transfers/tunnels/terminals are active.
  - Migrate Classic/Workbench/Custom prefs (Classic -> Files-first + bottom split + auto-collapsed Sidebar) and delete retired components (`ActivityRail`, `SiteTabBar`, `SessionManagerView`, `LayoutPickerDialog`, legacy 7-tab `BottomDock` chrome).
- **Exit Criteria:** AC #1 (via actionable channel-limit UX) through AC #6 pass; 50-item switch latency (`< 16ms` warm / `< 32ms` P95) and 100-item `< 5%` heap cleanup pass; `typecheck`, `test`, `build`, `smoke:sidecar`, and full `ferry-ui-verification` pass.

### Milestone 3: High-Scale Hardening & Power Workflows (V1.1+)
- **Prerequisites:** M2 complete + M0 trigger outcomes.
- **Scope:**
  - Silent SSH connection pooling across `MaxSessions` (soft threshold = 8 + `isChannelLimitError` fallback) for non-interactive auth hosts, keeping pooled `ssh2.Client`s inside one logical Host (counting as 1 Host for `FREE_MAX_ACTIVE_HOSTS` and torn down together on Host close); explicit prompt on 2FA/OTP hosts.
  - *Conditional (M0-gated):* Background terminal scrollback compaction (only if M0 B3 triggers RAM pressure).
  - *Conditional (M0-gated):* Optional disk-spilled log retention (only if needed AND verified safe under Windows Defender Real-Time Protection with encrypted/crash-safe cleanup).
  - OSC 7 remote shell CWD sync into `Files` and `+ Terminal` inheritance.
  - Optional `Terminal + Log Stream` 2-slot split refinement (still single-WebGL, zero `xterm.js` reparenting).
- **Deferred Beyond V1:** Local shell (`node-pty`, removed from M3), arbitrary 3+ pane tiling, `Terminal + Terminal` side-by-side split, multi-host broadcast input, full-file log time-travel outside `tail -F`, Sidebar drag-reordering, and legacy dashboard log decorations.

---

## 5. Remaining Risks

1. **Single Loopback WebSocket Contention:** All sidecar RPCs and high-rate streams share one WebSocket ([wsExtension.ts](../../../src/sidecar/wsExtension.ts)). Heavy background bursts could delay active terminal echo or Candidate 1 scroll slices unless validated in M0 A3 and mitigated via hidden-stream throttling/prioritization.
2. **200% Windows DPI GPU VRAM Scaling:** WebGL glyph atlases scale quadratically with DPI (4x bytes at 200%). M0 B2 must confirm acceptable VRAM before approving Warm LRU (`K = 3..4`).
3. **2FA/OTP UX on Overflow & Multi-Item Reconnect:** Silent pooling is impossible on OTP hosts; reconnecting or overflowing a 2FA host must reuse `SessionManager`'s prompt queue and never trigger silent retry loops.
4. **Pro Value Messaging When Retiring `custom_layout`:** Existing Pro users saw `custom_layout` listed in Pro feature metadata; retiring that gate needs confirmation that the remaining Pro suite (unlimited Hosts, unlimited live Log Streams, Pro themes/50k terminal scrollback, Monitor, Tunnels, Sync, Jump Hosts, Companion AI) remains well-balanced.
5. **Giant Single-Line JSON Truncation Expectations:** Users expecting full 2 MB minified JSON in the Line Inspector will hit the sidecar's `BoundedLineBuffer` ceiling unless the chosen cap (`64 KiB` vs `256 KiB`) is surfaced transparently in the Inspector UI.

---

## 6. Decisions Requiring Approval

1. **Decision #1 (Files + Terminal Coexistence):** Approve **Option B (Constrained 2-Slot Stage: `Files` + active `Terminal` or `Log Stream`, bottom/right)** in M2, deferring `Terminal + Log` split to M3?
2. **Decisions #2 & #3 (Benchmark Gates):** Approve the **Milestone 0 Benchmark Plan and quantitative selection gates** (keeping Log Storage Engine and WebGL strategy strictly evidence-gated, with Lean DOM as default log renderer)?
3. **Decision #4 (Legacy Classic Layout):** Approve **keeping Classic untouched in M1 and retiring it cleanly in M2** by auto-migrating Classic users to a Files-first + bottom-split Unified Shell profile?
4. **Pro Licensing Updates:** Approve (a) keying Free limits to **2 logical connected Hosts** (excluding M3 pooled sockets), (b) keeping **50k-100k Log Stream retention Free** (with `FREE_MAX_SCROLLBACK = 5000` remaining Terminal-only), and (c) **retiring the `custom_layout` Pro gate** in M2?
5. **Default Connect Target & Empty Host Lifecycle:** Approve **migrated existing users defaulting to `Files`** and **new installs defaulting to `Terminal`** (configurable globally + per site), and **keeping a Host connected** when its last Workspace Item is closed?
6. **Sidecar Line Cap & Spec Corrections:** Approve keeping a bounded sidecar line cap (**`64 KiB`** current, or confirm if you want **`256 KiB`** benchmarked in M0) plus the Section 2 spec corrections (`Ctrl+Shift+F` in Terminal / `Ctrl+F` in Log & Files, `9px-28px` base-relative zoom, `historyLines: 0` reconnect rebind, M2a/M2b split, and removing `node-pty` from M3)?
