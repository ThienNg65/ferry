# Ferry Unified Remote Workspace: Product and UX Specification

**Date:** 2026-12-14  
**Status:** Draft Product & UX Specification for Planning Session  
**Scope:** Pre-implementation product direction, information architecture, workflows, interaction rules, migration strategy, acceptance criteria, and architectural constraints.

---

## 1. Product Vision and Validated Direction

Ferry should become a unified remote development workspace where **Terminal**, **Files (SFTP)**, and **Log Streams** are first-class capabilities inside one cohesive shell, sharing one visual system, one keyboard model, and one mental model.

The experience prioritizes:
- A clean, restrained, terminal-native visual language (professional development tool, not a colorful log dashboard).
- Comfortable long-duration log inspection (monochrome by default, ANSI SGR support, restrained severity tinting).
- Smooth scrolling, navigation, search, filtering, and continuous zooming.
- Efficient handling of large outputs (50k to 100k+ lines) and up to 100 concurrent workspace items.
- Customizable terminal themes without excessive visual decoration.

### Key Product Challenges Resolved During Discovery

1. **Incremental Milestones Over Big-Bang Rewrite:** Combining a full shell rewrite, multi-terminal SSH connection pooling, a new log engine, WebGL lifecycle overhaul, and dormant workspace persistence into one release is too high-risk. Shipping in progressive milestones (Benchmarks -> Terminal & Log Engine -> Unified Shell & Multi-Item Hosts -> Scale Hardening) delivers immediate performance and readability wins while validating architectural bets early.
2. **Eliminate Duplicated Navigation Chrome:** Stacking a Top Tab Strip, an `ActivityRail`, a Workspace Sidebar, a Stage Header, and a Bottom Status Strip creates competing navigation axes. At 1 item it wastes space; at 10 items users hunt across two lists; at 100 items horizontal tabs break down.
3. **Preserve SFTP + Terminal Coexistence:** Retiring `BottomDock` without a clear Files + Terminal/Log coexistence story would regress existing SFTP users who keep Remote Files visible alongside a Terminal or Log Tail.

---

## 2. Simplified Information Architecture

### 2.1 Core Domain Model: Host vs Workspace Item

Decouple **connections** from **tabs/views** (replacing the 1:1 `SessionTab` = 1 `ssh2.Client` = 1 Terminal + 1 File Pane model in [sessions.store.ts](../../../src/renderer/src/stores/sessions.store.ts)):

```text
Application
├── Home (Launchpad: Saved Sites, Quick Connect, Recent Sessions, Recent Logs)
├── Host Group (1..N active or dormant servers, e.g., prod-api-01)
│   ├── Connection Layer (SSH transport(s), auth/2FA, SFTP subsystem, CWD context)
│   ├── Workspace Items (first-class, navigable peers)
│   │   ├── Files (0..1 per host: Local + Remote or Remote-only SFTP browser)
│   │   ├── Terminal (0..N per host: interactive SSH PTY shells)
│   │   └── Log Stream (0..N per host: live tail -F streams)
│   └── Host Utilities (contextual drawers, not peer workspace items)
│       ├── Monitor (CPU, Memory, Storage, Processes)
│       └── Tunnels (Local/Remote SSH port forwards)
└── Global Operational Utilities (anchored on bottom utility strip)
    ├── Transfers (active SFTP upload/download queue)
    ├── Activity (background remote operations)
    ├── Edits (open remote file edits)
    └── Companion (optional AI assistant panel)
```

### 2.2 Simplified 3-Role Shell

Honoring [DESIGN.md](../../../DESIGN.md) (Layer 0 recessed tray, Layer 1 zero-blur inset panels, Layer 2 frosted overlays, max 3 vertical chrome tiers) while keeping exact dimensions and visual styling open for design exploration:

1. **Primary Navigator: Collapsible Workspace Sidebar + Keyboard Switchers (`Ctrl+Shift+K`, `Ctrl+Tab`)**
   - Retires the duplicate `ActivityRail` and the 100-tab horizontal `SiteTabBar`.
   - One vertical home for `Home`, active `Host -> Workspace Items` (`Files`, `Terminals`, `Log Streams`), and a collapsible `Saved Sites` section below.
   - Items with unread errors or recent output show a calm, restrained status dot (no loud counters on every row).
   - Collapses completely (`Ctrl+Shift+B`) for distraction-free full-width focus.
2. **Single Unified Top Context Bar (merges window chrome + active item header)**
   - Eliminates the double-header stack (Top Tab Strip on top of a Panel Header).
   - Carries: sidebar toggle, active `Host / Item` context (clickable switcher when sidebar is collapsed), item-specific primary actions (Terminal: `+ Terminal`, `Files`, `Find`; Log Stream: live/paused status, `Wrap`, `Find`, `Files`; Files: pane actions + `Open Terminal here`), and the Quick Switcher trigger.
   - *Open for Design Exploration:* Whether an optional, strictly bounded Working-Set strip (pinned or active-host items only) helps mouse-first users when the sidebar is collapsed, or if a single Top Context Bar + Sidebar is cleaner.
3. **Quiet Bottom Utility Strip**
   - Strictly operational: `Transfers`, `Activity`, `Edits`, active-host `Monitor` and `Tunnels`, `Companion`, connection health, and zoom indicator (shown only when not 100%).
   - Utility panels open as transient bottom/right drawers without displacing the active workspace hierarchy.

### 2.3 Scaling Behavior Across 1, 10, and 100 Workspace Items

| Scale | Primary Interaction Pattern | Shell Behavior |
| :--- | :--- | :--- |
| **1 item** (1 server, 1 shell) | Focus mode. Sidebar can stay collapsed; user works directly in the Primary Stage with a single Top Context Bar. | Zero empty tab strips or unused chrome. Switching to `Files` or opening a second terminal is 1 click or 1 shortcut. |
| **10 items** (2 to 3 hosts, mix of shells, logs, files) | Sidebar open or toggled. Hosts expand to show grouped `Files`, `Terminals`, and `Log Streams` with full readable names. | `Ctrl+Tab` (MRU) bounces between active pairs (e.g., running JAR terminal and `app.log`); Sidebar gives instant spatial awareness. |
| **100 items** (15+ hosts, dozens of shells and log streams) | Keyboard-first (`Ctrl+Shift+K` fuzzy Quick Switcher + `Ctrl+Tab` MRU) backed by collapsible Host groups and live Sidebar filter. | Inactive hosts stay collapsed showing item counts + calm error/activity indicator. Background streams coalesce; only the active viewport renders. |

---

## 3. Core User Workflows

### 3.1 Connecting to a Remote Server
1. User launches Ferry and lands on **Home** (or sees restored dormant workspace items).
2. From Home, the Sidebar's Saved Sites list, or Quick Switcher (`Ctrl+Shift+K`), user selects a saved site or enters Quick Connect credentials.
3. Host connects once (handling TOFU host keys and 2FA/keyboard-interactive prompts).
4. Opens the user's preferred default item for that host (`Terminal` by default in a terminal-first workspace, or configurable per site / globally between `Terminal` and `Files`). Secondary click or modifier lets the user connect directly into `Files` or `Terminal`.

### 3.2 Opening Multiple Terminals on the Same Host
1. While working on a connected host (in Terminal, Files, or Log Stream), user presses `Ctrl+Shift+T` (or clicks `+ Terminal` on the host row in the Sidebar).
2. Ferry opens a new PTY channel on the existing host connection (no second login/2FA prompt unless channel pooling requires a secondary transport).
3. If triggered from `Files`, the shell opens in the current remote directory (`openShellAt`); if triggered from another `Terminal`, it opens in the host home directory (or inherits CWD once OSC 7 tracking is available).
4. Auto-labels cleanly (e.g., `Terminal 2`) and supports inline rename (`F2` / double-click, e.g., `app-runner`, `db-debug`).

### 3.3 Running and Monitoring a Java Application
1. Developer opens `Terminal 1` on `prod-api-01`, runs `java -Xmx4g -jar service.jar` (or restarts a systemd unit).
2. Opens `Terminal 2` (`Ctrl+Shift+T`) to run `curl localhost:8080/health` or `jstat`.
3. Opens `Monitor` from the Bottom Utility Strip to check CPU/RAM spikes in a quick drawer without leaving the terminal.
4. Switches rapidly between `Terminal 1`, `Terminal 2`, and `service.log` using `Ctrl+Tab` (MRU) or `Ctrl+Shift+K`.

### 3.4 Opening and Inspecting Live Logs
1. Entry points:
   - From **Files:** Right-click `application.log` -> `Tail live` (opens a new `Log Stream` item under that Host and focuses it).
   - From **Terminal / Quick Switcher:** `Open log stream...` -> type or pick a remote path (remembering recent log paths per host).
   - From **Home:** Click a recent log stream to reconnect the host and resume tailing.
2. Clean, terminal-native canvas using the active `TerminalTheme` (same background, foreground, monospace font, and ANSI palette as Terminal).
3. Unified 36px header shows: Host + file path (middle-truncated with full path tooltip), subtle live status (`Live` or `Paused +142`), `Wrap` toggle, `Find` (`Ctrl+F`), `Inspect`, `Clear`, and `Reveal in Files`.
4. Thin bottom micro-bar appears only when relevant (e.g., paused or filtered) showing `Paused (+N new)` and line count.

### 3.5 Investigating Errors and Multiline Stack Traces
1. Stream is scrolling rapidly; user scrolls up with mouse wheel or `PageUp`.
2. **Immediate pause:** Live-follow disengages on the first upward scroll; the exact line under the user's eyes stays pinned in place while new lines accumulate in the background buffer.
3. User presses `Ctrl+F` to open the compact floating search bar in the top-right corner of the log canvas (matching Terminal search).
4. User searches (substring or regex) and optionally toggles:
   - **Highlight mode (default):** Highlights matches using theme-harmonized selection/accent tint and jumps via `Enter` / `Shift+Enter`.
   - **Filter mode (`grep`):** Shows only matching lines **plus their attached multiline continuation lines** (indented lines, `\tat ...`, `Caused by:`, `... N more`) so Java/Python/Go stack traces stay attached to their triggering `ERROR` line.
   - **Level filter (inside the `Ctrl+F` bar, restrained):** `All | Errors | Warn+` chips hidden until Find/Filter is opened.
   - **Show in full log:** Exits filter mode while keeping the selected line centered in the full stream so surrounding context is immediately visible.
5. **On-demand JSON / Line Inspection:** Clicking a line's subtle inspect affordance (or pressing `Enter` / `I` on a selected line) opens a clean slide-over inspector showing pretty-printed JSON, flattened key-value fields, raw timestamp, and copy actions. Zero JSON parsing happens during scroll or render.

### 3.6 Switching Between Servers and Workspace Items
- **1 to 10 items:** Sidebar click, Top Context Bar switcher, or `Ctrl+Tab`.
- **10 to 100 items:**
  - `Ctrl+Shift+K` opens the **Quick Switcher** (works even when focus is inside `.xterm`), fuzzy-filtering across open Terminals, open Log Streams, open Files views, Saved Sites, Recent Logs, and Actions.
  - `Ctrl+Tab` / `Ctrl+Shift+Tab` cycles through an MRU (Most Recently Used) overlay.
  - Sidebar search box filters the Host -> Item tree live.

### 3.7 Moving Between Files (SFTP) and Terminal
- **Files -> Terminal:** `Open Terminal here` opens (or focuses) a Terminal under the same Host already `cd`'d into the active remote folder. `Tail live` on a file creates a `Log Stream` item under the same Host.
- **Terminal -> Files:** `Browse Files` (`Ctrl+Shift+E`) switches to that Host's `Files` workspace item (navigating to the Host's current remote directory, or OSC 7 CWD when available).
- Moving between `Files`, `Terminal`, and `Log Stream` on the same Host never drops SFTP state, unmounts `xterm.js`, or clears log buffers.

---

## 4. Interaction Behavior Specification

### 4.1 Session Switching
- Switching to a `Terminal` focuses `.xterm` input immediately (no extra click needed for typing or `Ctrl+C`).
- Switching to a `Log Stream` focuses the scroll container immediately (`PageUp`/`PageDown`/`Ctrl+F`/`Space` work right away).
- Each workspace item preserves its own scroll position, wrap mode, search query, filter state, and live-follow status independently.
- Visual switch target: `< 16ms` warm (`< 32ms` P95), with zero full-list re-parse or synchronous regex on switch.

### 4.2 Zoom and Typography
- Both `Terminal` and `Log Stream` read from one unified typography and color system ([terminalAppearance.ts](../../../src/renderer/src/utils/terminalAppearance.ts): offline `Noto Sans Mono Variable` default, font size, line height, and color scheme).
- `Ctrl+MouseWheel` (and trackpad pinch), `Ctrl+=` / `Ctrl+-`, and `Ctrl+0` (reset) adjust font size smoothly in `1px` increments (`9px` to `28px`), showing a transient `14px` pill briefly.
- In `Terminal`, `fit.fit()` and remote PTY `setWindow` resize are debounced (~120ms) so wheel zooming does not spam `SIGWINCH` to remote TUIs (`vim`, `htop`).
- In `Log Stream`, row height recalculates while preserving the top-visible line anchor.
- **Visual restraint in Logs:** Default is monochrome foreground on theme background, honoring **ANSI SGR escape sequences** (16-color palette, 256-color, truecolor RGB) mapped to the active `TerminalTheme`. Optional restrained severity mode (on by default, toggleable to Pure Raw) tints **only** the detected level token (`ERROR`, `WARN`, `DEBUG`) when the line lacks ANSI coloring. Never applies row background fills, thick left border stripes, or pill badges.

### 4.3 Live-Follow and Historical Scrolling
- Explicit two-state model: `Following` vs `Paused`.
- Any upward scroll gesture (wheel up, scrollbar drag up, `PageUp`, `ArrowUp`, selecting/inspecting a line, or jumping to a search match) immediately sets `Paused`.
- While `Paused`, incoming lines must never shift the visible lines on screen. Top-of-buffer eviction compensates scroll offset against the monotonic line sequence ID; if the anchored line itself is evicted at extreme retention limits, notify subtly rather than silently jumping.
- Scrolling back to the bottom (`<= 1 row` from bottom), pressing `End`, pressing `Space` (when viewport is focused), or clicking `Resume / Jump to latest (+N)` re-engages `Following`.

### 4.4 Search and Filtering
- Floating `Ctrl+F` overlay in the top-right corner of the active Terminal or Log canvas without shifting layout height.
- Terminal (`xterm.js`): incremental find next/prev (`Enter`/`Shift+Enter`), case-sensitive, regex, match count.
- Log Stream: same controls plus Filter-only (`grep`) toggle, restrained severity filter (`All` / `Error` / `Warn+`), and `Show in full log`. Search/filtering over 100k+ lines runs off the main thread and cancels stale in-flight queries on every keystroke.

### 4.5 Multiline Selection and Copying
- Terminal: native `xterm.js` selection; right-click copies selection or pastes; `Ctrl+C` copies when selection exists and sends `SIGINT` when empty ([terminalKeys.ts](../../../src/renderer/src/utils/terminalKeys.ts)).
- Log Stream:
  - Drag selection works within the visible viewport.
  - Logical range selection: clicking a line number selects the line; `Shift+Click` (or drag-scroll) selects a logical `[startSeq..endSeq]` range tracked by line sequence numbers rather than DOM nodes.
  - `Ctrl+C` copies the full plain text (ANSI stripped) directly from the buffer store, even across 500+ off-screen lines. Context menu offers `Copy raw (with ANSI)`.

### 4.6 Connection Loss and Recovery
- Dropping SSH connectivity marks the Host disconnected in the Sidebar and shows a restrained inline banner inside its active Workspace Item:
  - **Terminals:** Marked `[Connection lost]` with 1-click `Reconnect host & restart shell`.
  - **Log Streams:** Automatically attempt transient reconnect ([TailManager.ts](../../../src/main/tail/TailManager.ts)); if the Host connection died, reconnecting the Host automatically rebinds and restarts all open `Log Stream` items on that Host, inserting a subtle `--- Reconnected ---` marker line.
  - **Files (SFTP):** Never silently mutates or auto-transfers on reconnect; marks the pane disconnected and refreshes directory listings explicitly on user reconnect.

### 4.7 Workspace Persistence
- Persists workspace structure across restarts: open Host groups, their open item types/titles/order (`Files` last remote path, `Terminal` titles, `Log Stream` remote paths), Sidebar state, active theme/font/zoom, and wrap preferences.
- Restored Hosts and Workspace Items launch in a **Dormant** state (metadata only, zero SSH/WebGL/sidecar cost) to avoid startup auth/2FA storms. Clicking a dormant item connects that Host on demand.

### 4.8 Keyboard Navigation (Terminal-Safe Discipline)
`Ctrl+C`, `Ctrl+D`, `Ctrl+K`, `Ctrl+L`, `Ctrl+R`, `Ctrl+W`, `Ctrl+B` (`tmux` prefix), and `Esc` must reach the remote shell/TUI whenever `.xterm` is focused.

| Action | Shortcut (Windows/Linux) | Works Inside Focused Terminal? |
| :--- | :--- | :--- |
| Quick Switcher (hosts, terminals, logs, actions) | `Ctrl+Shift+K` (`Ctrl+K` outside `.xterm`) | Yes (`Ctrl+Shift+K`) |
| MRU Switcher (previous/next active item) | `Ctrl+Tab` / `Ctrl+Shift+Tab` | Yes |
| New Terminal on active Host | `Ctrl+Shift+T` | Yes |
| Switch Files <-> Terminal on active Host | `Ctrl+Shift+E` | Yes |
| Find / Filter in active Terminal or Log | `Ctrl+Shift+F` (`Ctrl+F` in Log/Files) | Yes (`Ctrl+Shift+F`) |
| Toggle Workspace Sidebar | `Ctrl+Shift+B` (keeps `Ctrl+B` free for `tmux`) | Yes |
| Close active Workspace Item | `Ctrl+Shift+W` (never steal `Ctrl+W` in `.xterm`) | Yes |
| Zoom In / Out / Reset | `Ctrl+=` / `Ctrl+-` / `Ctrl+0` / `Ctrl+Wheel` | Yes |
| Jump to bottom / Pause-Resume in Log | `End` / `Space` (when Log focused) | N/A (Log only) |

---

## 5. Architectural Constraints Evaluation

### 5.1 Host Connection Pooling and SSH Channel Limits
- **Verified Constraints:**
  - [SessionManager.ts](../../../src/main/ssh/SessionManager.ts) currently maps 1 `sessionId` to 1 `ssh2.Client` (`RemoteShell`), and [RemoteShell.ts](../../../src/main/ssh/RemoteShell.ts) runs SFTP + `exec` + `openShell` over that single `Client`.
  - OpenSSH defaults to `MaxSessions 10` concurrent channels per TCP connection. Running 1 SFTP + 1 Monitor + 5 Terminals + 4 Log Streams hits 11 channels and fails with `Channel open failure`.
  - Silent secondary connection pooling works for key/agent/saved-password auth, **but cannot work silently for 2FA/OTP (`keyboard-interactive`) hosts**.
- **Hypothesis:**
  - Tracking active channel count per `ssh2.Client` (soft threshold = 8) and overflowing onto a secondary pooled `ssh2.Client` for non-interactive auth covers most servers transparently, while prompting explicitly on 2FA hosts.
- **Decision Requiring Benchmark / Verification:**
  - Verify `ssh2` channel-open error codes across OpenSSH and Dropbear when `MaxSessions` is exceeded so fallback pooling triggers deterministically.

### 5.2 Terminal Renderer Lifecycle and WebGL Resource Management
- **Verified Constraints:**
  - [TerminalView.vue](../../../src/renderer/src/components/terminal/TerminalView.vue) attaches a `WebglAddon` per session and never detaches it on switch. Chromium/WebView2 caps active WebGL contexts around 16 per process, causing `webglcontextlost` and DOM fallback at scale.
  - `xterm.js` does not allow calling `term.open()` twice on the same `Terminal` instance ([App.vue](../../../src/renderer/src/App.vue#L619-L625)).
  - Each live `Terminal` holds up to `terminalScrollback` lines (5k to 50k) in memory ([terminalStreams.store.ts](../../../src/renderer/src/stores/terminalStreams.store.ts)).
- **Hypothesis:**
  - Keeping live `Terminal` containers mounted via `v-show` while leasing `WebglAddon` strictly to the active visible terminal (or a small warm LRU pool) eliminates the 16-context ceiling up to 100 tabs.
- **Decisions Requiring Benchmark (Milestone 0):**
  1. **WebGL attach/detach latency:** Measure frame time of `webgl.dispose()` + `new WebglAddon()` + `term.loadAddon(webgl)` in WebView2; compare single-active lease vs 3 to 4 warm LRU contexts for zero-flicker switching.
  2. **Memory at 100 terminals:** Measure WebView2 heap with 50 and 100 live `xterm.js` instances at 10k vs 50k scrollback to determine if background scrollback compaction is required.

### 5.3 Sidecar-Backed Log Buffering and Searching
- **Verified Constraints:**
  - Current [tailStreams.store.ts](../../../src/renderer/src/stores/tailStreams.store.ts) puts all streams in one Vue `shallowRef` map (causing cross-tab reactive invalidation every 50ms), caps at `MAX_TAIL_LINES = 5000`, mounts every open log tab simultaneously, and runs synchronous main-thread regex + per-row `JSON.parse()` in [LogTailViewer.vue](../../../src/renderer/src/components/logs/LogTailViewer.vue).
  - Neutralino renderer talks to the Node.js sidecar over a local authenticated WebSocket.
- **Candidate Architectures:**
  - **Candidate 1 (Sidecar-backed store + Windowed Renderer Viewport):** Sidecar owns ingestion, ANSI-stripped search index, multiline grouping, filtering, and slice retrieval; renderer holds only ~500 to 1,000 viewport lines.
  - **Candidate 2 (Renderer non-reactive chunked buffer + Web Worker):** Synchronous zero-latency scroll, off-main-thread search/filter, bounded in-memory line cap per tab.
- **Decisions Requiring Benchmark (Milestone 0):**
  1. **Scroll fling latency:** Measure loopback WebSocket slice-fetch latency under 60fps rapid scrolling for Candidate 1.
  2. **Search/filter throughput:** Benchmark 100k and 500k realistic Java log lines (~180 bytes/line) in Node.js vs WebView2 Web Worker (`< 100ms` target for 100k lines).
  3. **Log renderer choice:** Benchmark Lean DOM virtualizer (cached ANSI tokens, zero per-row Vue reactivity/JSON parsing) vs HTML5 `<canvas>` renderer.

### 5.4 Large Log Retention and Disk Management
- **Verified Constraints:**
  - Ferry handles sensitive production logs on Windows (DPAPI secrets boundary).
- **Hypothesis to Validate:**
  - Spilling live logs to `%TEMP%` on Windows can trigger Windows Defender Real-Time Protection CPU/I/O spikes and leaves unencrypted sensitive logs on disk after crashes unless cleaned/encrypted.
- **Design Guardrail:**
  - Prefer a generous, predictable in-memory chunked buffer ceiling (e.g., 50k to 100k lines or ~25 MB per stream, configurable) first, adding optional disk spill (with hard per-stream cap and startup orphan cleanup) only if Milestone 0 benchmarks prove it necessary and Defender-safe.

### 5.5 Multiple Simultaneous Sessions (Up to 100 Items)
- **Verified Constraints:**
  - Today, every connected tab triggers `RemoteHostInfo` probing, optional Monitor polling, and live Pinia state across multiple stores.
- **Architectural Requirements:**
  - Strict inactive-item quiescence (only the active item renders, runs `ResizeObserver`, holds WebGL, or computes derived search/filter view models).
  - Preserve existing `FlowControl` in [TerminalManager.ts](../../../src/main/terminal/TerminalManager.ts) and [TailManager.ts](../../../src/main/tail/TailManager.ts), and coalesce background stream updates aggressively (e.g., 100ms to 250ms for hidden items vs 16ms for active) so noisy background streams never saturate the WebSocket pipe.

---

## 6. Prioritized V1 Scope and Incremental Milestones

### Milestone 0: Performance Benchmarks and Engine Validation (Gate)
- Benchmark WebView2 WebGL attach/detach vs 3 to 4 warm LRU contexts and 50 to 100 `xterm.js` memory footprint.
- Benchmark 100k and 500k Java log lines: Sidecar WebSocket slicing vs Renderer chunked buffer + Web Worker.
- Benchmark Lean DOM virtualizer vs Canvas log renderer.
- Verify `ssh2` channel-limit error behavior under OpenSSH `MaxSessions`.

### Milestone 1: Flagship Terminal and Log Engine (Inside Existing Shell)
- WebGL context leasing/LRU management in `TerminalView`.
- Unified continuous zoom (`Ctrl+Wheel`, `Ctrl+=`/`-`/`0`) across Terminal and Log Viewer with debounced PTY resize.
- **New Terminal-Native Log Viewer** replacing [LogTailViewer.vue](../../../src/renderer/src/components/logs/LogTailViewer.vue) and reactive `linesMap` in [tailStreams.store.ts](../../../src/renderer/src/stores/tailStreams.store.ts):
  - Shared `TerminalTheme` + monospace font settings.
  - Monochrome-first output + ANSI SGR colors + optional restrained level-token tinting (removing row fills, left bars, `ERR`/`WRN` pills, inline `JSON` chips, `LogRail`, keyword pills, and date dividers).
  - Anchor-stable `Following` / `Paused` scrolling.
  - Floating `Ctrl+F` search + Filter-only (`grep`) + restrained level filter + Java multiline stack-trace grouping + `Show in full log`.
  - Off-main-thread search/filter and higher retention buffer.
  - On-demand JSON / Line Inspector (`Enter`/`I`/click).
  - Logical range selection (`Shift+Click` + `Ctrl+C`) across virtualized bounds.

### Milestone 2: Unified Workspace Shell and Multi-Item Hosts (Core V1 Flagship)
- Decouple Host Connection from Workspace Items (`Files`, `Terminal` 0..N, `Log Stream` 0..N per Host).
- Multiple Terminals and Log Streams per Host (with inline rename and clear channel-limit UX).
- Simplified Unified Shell: Collapsible Host-grouped Workspace Sidebar, Unified Top Context Bar, Quiet Bottom Utility Strip, and Home Launchpad.
- Terminal-safe keyboard navigation (`Ctrl+Shift+K`, `Ctrl+Tab`, `Ctrl+Shift+T`, `Ctrl+Shift+E`, `Ctrl+Shift+B`).
- Bidirectional Files <-> Terminal/Log handoff.
- SFTP + Terminal coexistence safeguard (see Section 11, Open Decision #1).
- Host-level disconnect/reconnect recovery and dormant workspace restore.

### Milestone 3: High-Scale Hardening and Power Workflows (V1.1+)
- Silent SSH connection pooling across `MaxSessions` for non-interactive auth hosts (explicit prompt for 2FA hosts).
- Background terminal scrollback compaction/hibernation if M0 shows RAM pressure at 100 terminals.
- Optional disk-spilled log retention (if needed and Defender-verified).
- OSC 7 remote shell CWD sync back into `Files`, 2-pane split refinement, and local shell (`node-pty`) evaluation.

### Explicitly Deferred Beyond V1
- Local shell / local PTY (`node-pty`).
- Arbitrary nested multi-pane tiling (3+ panes).
- Multi-host broadcast input.
- Full-file remote log time-travel outside `tail -F`.
- Legacy dashboard log decorations (`LogRail`, multi-color keyword pills, date dividers, permanent level-count bars, separate pinned-lines mode).

---

## 7. Existing-User Migration Strategy

| Area / Data | Current Implementation | Migration Behavior (Zero Breaking Regressions) |
| :--- | :--- | :--- |
| **Saved Sites & Credentials** | `SiteStore` + DPAPI encrypted secrets | Unchanged. Sites appear in Home and Workspace Sidebar immediately. |
| **Open Tabs Restore** | `openTabSiteIds: string[]` in [AppSettingsStore.ts](../../../src/main/app/AppSettingsStore.ts) | One-time migration maps each saved site ID into a dormant Host entry with `Files` ready. |
| **Terminal Appearance** | `terminalScheme`, `terminalFont`, `terminalFontCustom`, `terminalFontSize`, `terminalLineHeight`, `terminalScrollback`, `terminalPredictiveEcho` in [ui.store.ts](../../../src/renderer/src/stores/ui.store.ts) | 100% preserved and automatically shared with the new Log Viewer. |
| **Log Viewer Prefs** | `ferry:tail:fontSize` (`sm`/`md`/`lg`), `ferry:tail:wrapLines` | `wrapLines` migrated directly; discrete `sm`/`md`/`lg` retired into unified continuous font/zoom size. |
| **File Browser Prefs** | `showLocalPane`, `localPaneWidth`, `columns`, `density`, `permissionsDisplay`, `shortenPath`, `showHidden`, bookmarks, file filters | 100% preserved inside each Host's `Files` workspace item. |
| **Layout & Dock Prefs** | `layoutPreset`, `showActivityRail`, `sitesSidebarEnabled`, `sitesSidebarPinned`, `sitesSidebarWidth`, `toolPlacement`, `dockPosition`, `dockHeight`, `dockWidth` | `sitesSidebarPinned` and `sitesSidebarWidth` migrate to Workspace Sidebar. `dockHeight`/`dockWidth`/`dockPosition` migrate to utility drawers. Legacy Classic policy to be decided (Section 11). |
| **Companion AI Integrations** | [companion.store.ts](../../../src/renderer/src/stores/companion.store.ts) calls `openDock('terminal')`, `openDock('tail')`, `explainLogLine()`, reads `terminalTail`, triggers [TerminalCommandBar.vue](../../../src/renderer/src/components/terminal/TerminalCommandBar.vue) and OSC 133 `Fix last command` | Route Companion calls through the new Workspace Item router. Keep `Explain log line` inside the on-demand Log Line Inspector and `Fix last command` / `TerminalCommandBar` intact. |
| **Monitor, Tunnels, Transfers, Edits** | [monitor.store.ts](../../../src/renderer/src/stores/monitor.store.ts), [transferQueue.store.ts](../../../src/renderer/src/stores/transferQueue.store.ts) call `useDockState().openDock(...)` | Replace `useDockState().openDock(...)` with Workspace Router API: utility drawers open from Bottom Utility Strip; `tail` and `terminal` open as Workspace Items under their Host. |
| **Free vs Pro Licensing** | [license.ts](../../../src/shared/license.ts): `FREE_MAX_ACTIVE_TABS = 2`, `FREE_MAX_ACTIVE_TAILS = 1`, `FREE_MAX_SCROLLBACK = 5000`, `terminal_customization` | Free includes **2 simultaneously connected Hosts** (allowing multiple terminals on a connected host) and **1 concurrent live Log Stream** ([TailLimitDialog.vue](../../../src/renderer/src/components/shell/TailLimitDialog.vue)); monochrome + ANSI log rendering free; Pro themes/extended scrollback/unlimited hosts & streams unchanged. |
| **Auto-opening PTY on Connect** | [sessions.store.ts](../../../src/renderer/src/stores/sessions.store.ts#L677) eagerly calls `ensureTerminal()` on connect | Stop eagerly opening an unused PTY if the user connects directly to `Files` (saves 1 `MaxSessions` slot and memory per host). |

---

## 8. Testable Acceptance Criteria vs Technical Benchmark Targets

### 8.1 Product Acceptance Criteria (User-Observable Pass/Fail)
1. **Multiple Terminals and Log Streams per Host:** Opening 3 Terminals and 3 Log Streams on one connected Host requires zero extra auth prompts and zero duplicate SFTP sessions; each item preserves independent scroll, wrap, and search/filter state; hitting SSH channel limits surfaces an actionable message or seamless pool.
2. **Large Log Histories and Readability:** A 50,000+ line Java/Spring log opens monochrome-by-default on the active `TerminalTheme`, renders ANSI SGR colors cleanly, strips non-SGR control sequences, and shows zero permanent dashboard chrome. Multiline Java stack traces stay attached to their matching `ERROR` line under `grep`/level filter; `Show in full log` centers the selected line in context; JSON Inspector parses only on demand.
3. **Continuous Streaming and Historical Scrolling:** Scrolling up by 1 line while ingesting 500 lines/sec immediately pauses auto-follow with zero pixel shift for 60+ seconds (including across top-of-buffer eviction). `End`, `Space`, or `Resume` returns to live tailing. Log rotation inserts an inline marker without hijacking paused scroll.
4. **Multiline Selection and Copying:** Selecting a 200-line stack trace (`Shift+Click` or drag-scroll) and pressing `Ctrl+C` copies all 200 lines in full with ANSI stripped.
5. **Session Switching and Keyboard Safety:** Switching via `Ctrl+Shift+K`, `Ctrl+Tab`, or Sidebar focuses the target Terminal or Log viewport immediately. `Ctrl+C`, `Ctrl+D`, `Ctrl+K`, `Ctrl+L`, `Ctrl+R`, `Ctrl+W`, `Ctrl+B`, and `Esc` reach `.xterm` when focused. Zooming works identically in Terminal and Log Stream without breaking PTY layout or losing the top-visible log line.
6. **Connection Loss and Recovery:** Network drop preserves buffered log history and terminal scrollback; Host Reconnect rebinds Log Streams with a `Reconnected` marker, offers 1-click shell restart on Terminals, and refreshes Files only explicitly. App relaunch restores Hosts as dormant items with zero startup auth storms.

### 8.2 Technical Benchmark Targets (Quantitative Engineering Gates)

| Metric | Target | Test Harness Scenario |
| :--- | :--- | :--- |
| **WebGL stability** | `0` `webglcontextlost` events | Open 50 Terminals, cycle through all 50 rapidly 3 times. |
| **Session switch latency** | P95 `< 32ms` (warm `< 16ms`) | Switch between active Terminal and active 100k-line Log Stream with 50 background items open. |
| **Log scroll framerate** | `>= 55 fps` (no frames `> 50ms`) | Continuous trackpad/scrollbar fling through 100,000 ANSI lines while ingesting 500 lines/sec. |
| **Log search / filter latency** | P95 `< 100ms` (100k lines), `< 300ms` (500k lines); input lag `< 16ms` | Regex + substring + `grep` filter with multiline stack-trace grouping on realistic Java logs (~180 bytes/line). |
| **Background burst isolation** | Active terminal key-to-echo overhead `< 16ms` | 5 background log streams ingesting 2,000 lines/sec each (10,000 lines/sec total) while typing in active Terminal. |
| **Memory ceiling & cleanup** | Bounded steady-state RAM (set after M0 baseline); `< 5%` heap retention after closing 100 items | Open 50 Terminals (10k scrollback) + 20 Log Streams (50k lines each), run 10 min, then close all. |
| **Single oversized line resilience** | Render + search `< 16ms` | Ingest a 2 MB single-line minified JSON entry into a live stream. |

---

## 9. Design Exploration Requirements

Produce compact interactive visual explorations across **Obsidian Dark**, **Porcelain Light**, and **Reduce transparency** ON/OFF for these 6 surfaces before UI implementation:

1. **Shell Composition and Navigation at 1, 10, and 100 Items:** Compare Sidebar + Unified Top Context Bar vs Sidebar + bounded Working-Set tabs; collapsed-sidebar ergonomics; Host group expand/collapse rhythm; calm status dots.
2. **Home Launchpad:** Saved Sites, Quick Connect, Recent Sessions, and Recent Log Streams without duplicating Sidebar content.
3. **Terminal-Native Log Reading Experience:** Real Java/Spring stack traces, ANSI Node/Docker logs, and dense JSON logs across themes (`Ferry Dark`, `Ferry Light`, `One Dark`, `Tokyo Night`, `Solarized Light`), calibrating monochrome contrast, token-only severity tinting, line numbers, and soft-wrap cues.
4. **Log Search, Filter, and On-Demand Inspection:** Floating `Ctrl+F` overlay, stack-trace continuation cue, `Paused (+N new)` affordance, and JSON Inspector drawer.
5. **Quick Switcher (`Ctrl+Shift+K`) and MRU Overlay (`Ctrl+Tab`):** Scannability and grouping across 50 to 100 mixed items.
6. **Files <-> Terminal/Log Coexistence and Degraded States:** SFTP+Terminal coexistence pattern, Host disconnected banners, 2FA channel-limit prompts, log rotation markers, and compact (`< 768px`) navigation.

---

## 10. Important Edge Cases

1. **Single ultra-long log line (2 MB minified JSON/base64):** Truncate visual display at 8 KB to 16 KB (`[... truncated, click to inspect/copy full line]`) so DOM layout and regex never stall.
2. **Non-SGR ANSI sequences in log files:** Render SGR color/style codes (`\x1b[...m`) and cleanly strip cursor-movement/erase sequences (`\r`, `\x1b[2K`).
3. **Log rotation or truncation while `Paused`:** Insert subtle inline separator (`--- File rotated / truncated ---`) without snapping the user away from pre-rotation history.
4. **Closing a Host with active work:** Warn clearly when closing a Host that has running transfers, active SSH tunnels, or open Terminals.
5. **Compact viewport (`< 768px`):** Workspace Sidebar becomes a slide-over sheet keeping `Home`, `Files`, `Terminal`, and `Logs` reachable with `>= 44px` tap targets.
6. **Light/Dark & Reduce Transparency parity:** Both `Terminal` and `Log Stream` honor `Reduce transparency` and Light/Dark modes seamlessly when using the default `Ferry` theme.

---

## 11. Remaining Technical and Product Uncertainties

1. **Files + Terminal Simultaneous Visibility in M2:** Should M2 include a simple 2-pane split (e.g., `Files` alongside `Terminal` or `Log Stream` for the active Host) to preserve parity with today's bottom/right dock, or is strict single-pane + instant switching acceptable for M2?
2. **Log Storage Engine (Resolved by Milestone 0 Benchmark):** Sidecar-backed windowed ring vs Renderer non-reactive chunked buffer + Web Worker.
3. **WebGL Strategy at 50 to 100 Terminals (Resolved by Milestone 0 Benchmark):** Single active `WebglAddon` lease vs 3 to 4 warm LRU WebGL contexts, plus whether 100 headless `xterm.js` instances require background scrollback compaction.
4. **Legacy Classic Layout Policy:** Retire Classic cleanly into the Unified Shell, or retain a frozen Classic fallback during the transition release?
