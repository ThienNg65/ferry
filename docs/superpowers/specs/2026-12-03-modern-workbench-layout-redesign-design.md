# Modern Workbench Layout Redesign — Design Specification

> **Date:** 2026-12-03
> **Status:** Ready for Approval (Builder Check Completed & Resolved)
> **Scope:** Renderer application shell, workspace navigation, Sites/Quick Connect organization, Layout Presets (`Modern Workbench` / `Classic` / `Custom`), Layout Picker Dialog, desktop `minWidth` update (`380px`), and 3-breakpoint responsive mobile-ready shell.

---

## 1. Intent & Why

Ferry's current WinSCP-inspired layout (`SiteTabBar` + full-page `SessionManagerView` + dual-pane `FilePane` + 7-tab `BottomDock`) works reliably, but has three structural friction points that alienate a large segment of modern SFTP/SSH users:

1. **No persistent home for Sites:** Jumping to or inspecting another saved server while connected requires opening a blank tab (`SessionManagerView`) or knowing `Ctrl+K`.
2. **Overcrowded 7-tab `BottomDock`:** First-class DevOps workflows (`Terminal`, `Log Tail`, `Monitor`, `Tunnels`) share the same narrow drawer strip as background utilities (`Transfers`, `Activity`, `Edits`).
3. **Desktop-only structural coupling:** Navigation, Sites, and tool panels are tightly coupled to desktop-only containers (`BottomDock`, centered 2-card `SessionManagerView`), making future Android and iOS ports expensive.

This redesign replaces Ferry's **default layout** with a **Modern Workbench** shell while keeping the **Classic** layout intact as a first-class selectable option, adding a lightweight **Custom** mode (4 quick toggles), introducing a one-time **Layout Picker Dialog** so every user chooses how they want to work, and building a real **3-breakpoint responsive shell** (`>= 1024px`, `768–1023px`, `< 768px`) to make future mobile (Android/iOS) ports lightweight.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- Ship **Modern Workbench** as the new default layout with zero regression to existing SFTP, SSH Terminal, Log Tail, Monitor, Tunnels, Companion, or Glass/Opaque visual systems.
- Let every user switch seamlessly at runtime (without disconnecting or losing terminal/tail state) between **Modern Workbench**, **Classic**, and **Custom**.
- Show a one-time **Layout Picker Dialog** to all users (after `LegalConsentDialog`) featuring visual wireframe previews, live background preview, and inline Custom quick toggles.
- Establish a single source of truth for Sites (one reusable `SitesListPanel` powering both Workbench's Left Sites Sidebar and Classic's Sites card).
- Implement 3 real structural breakpoints including a `< 768px` mobile-ready compact layout (Bottom Navigation Bar, single-surface full-view, `>= 44px` touch targets, `[Local | Remote]` toggle).

### Non-Goals
- Rewriting backend IPC, SSH/SFTP services, `FileList` virtualization, `TerminalView` internals, or `LogTailViewer` internals.
- Freeform IDE drag-and-drop tiling/docking (e.g., GoldenLayout arbitrary N-pane splits).
- Shipping native Android/iOS build pipelines, touch gesture libraries, or mobile OS packaging in this phase (this phase prepares the responsive UI shell and surface architecture).
- Replacing Ferry's existing Modern Glass / Opaque design system (`DESIGN.md`), color tokens, typography, or motion physics.

### Anti-Goals (Operate-Mode Anti-Slop Guardrails)
- **No card-in-card nesting:** Maximum 2 visual container layers. Architectural Edge-to-Edge layout with crisp `1px` hairlines and surface tier contrast (`.ferry-glass-chrome` vs `.ferry-glass-well`), not floating decorative bento boxes.
- **No unmounting live sessions on layout switch:** Switching presets or toggles MUST NEVER unmount `TerminalView` (`xterm.js`), `LogTailViewer`, or `FilePane`.
- **No duplicated primary actions across chrome:** Avoid repeating `History`, `Settings`, and `Companion` in both Top Bar and Left Rail simultaneously.
- **No surprise layout reflows:** Opening Terminal/Logs on Desktop splits predictably without auto-hiding the user's Local pane behind their back.
- **No stacked modals:** `LayoutPickerDialog` waits until `!needsLegalConsent` and expands Custom toggles inline rather than spawning a second modal.

---

## 3. Hard Technical Constraints

All implementation must obey `DESIGN.md` Golden Rules #1–#13 and `CLAUDE.md` architectural invariants:

1. **`xterm.js` mount persistence (`DESIGN.md` Rule #4, `App.vue`):** `TerminalView` must stay mounted inside one persistent DOM subtree once `hasConnectedOnce` & `terminalEverShown` are true. Layout switches may only change reactive classes, CSS flex direction, visibility (`v-show`), and header chrome — never conditionally destroy/recreate `BottomDock` or `TerminalView`.
2. **Zero nested `backdrop-filter` (`DESIGN.md` Rule #2):** Layout wrappers (`WorkbenchShell`, `<main>`, flex split containers) stay `bg-transparent` with no `backdrop-filter`. Apply `.ferry-glass-chrome` / `.ferry-glass-well` only to leaf chrome bars and content wells.
3. **Glass / Opaque parity (`DESIGN.md` Rule #1):** Both `html.ferry-glass` (default) and opaque mode (`Reduce transparency`) share the exact same layout geometry, spacing, and 1px hairline structure.
4. **Sidecar UI preference persistence:** All new `ferry:ui:*` keys must use `readStored()` / `writeStored()` in `src/renderer/src/utils/uiPref.ts` and be hydrated inside `ui.store.ts#hydrateFromPrefs()` so they survive Neutralino ephemeral ports.
5. **Windows 11 DWM titlebar sync (`DESIGN.md` Rule #6):** `SiteTabBar` remains the topmost strip touching the native titlebar so `--ferry-caption-bg` continues matching seamlessly.
6. **Startup & dialog sequencing (`App.vue`):** `LegalConsentDialog` always takes precedence. `LayoutPickerDialog` only opens once `settingsStore.loaded && !needsLegalConsent && !ui.layoutPickerSeen`. The Companion first-run notice remains gated on first successful connect + idle so it never collides with `LayoutPickerDialog`.

---

## 4. Approaches Considered & Chosen

| Approach | Summary | Trade-offs | Decision |
| :--- | :--- | :--- | :--- |
| **1. Unified Parameterized Shell + Extracted Reusable Surfaces** | Extend `ui.store.ts` with layout preset + 4 quick toggles. Keep one continuous DOM tree in `App.vue` that conditionally shows `ActivityRail`, `SitesSidebar`, `BottomStatusBar`, `MobileBottomNav`, and switches `BottomDock` header mode (`workbench` vs `classic`). Extract `SitesListPanel.vue` and `ConnectWorkspacePanel.vue` from `SessionManagerView.vue` so Workbench and Classic share 100% of Sites/QuickConnect logic. | Requires careful decomposition of `SessionManagerView.vue` (1041 lines) and `BottomDock.vue` (696 lines), preserving all existing tests. Zero duplicated Sites logic, 100% safe for `xterm.js`, clean Custom mode & mobile breakpoints. | **Chosen** |
| **2. Separate `ClassicShell.vue` & `WorkbenchShell.vue` + `<Teleport>`** | Keep existing Classic components untouched and mount a separate Workbench shell, teleporting `FilePane` / `BottomDock` between shells on switch. | Duplicates shell state, resize listeners, and global shortcuts. `<Teleport>` with `xterm.js` WebGL canvas & `ResizeObserver` risks fit/focus glitches on live switching. Poor fit for mixing Classic/Workbench via Custom toggles. | Rejected |
| **3. Two `v-if` Independent Shells (No Teleport)** | Render either Classic tree or Workbench tree with `v-if`. | Violates `DESIGN.md` Rule #4: switching layouts unmounts `TerminalView`, crashing or destroying live `xterm.js` sessions. | Rejected (disqualified) |

---

## 5. Layout State Model, Presets & Persistence

### 5.1 State Schema in `src/renderer/src/stores/ui.store.ts`

```ts
export type LayoutPreset = 'workbench' | 'classic' | 'custom'
export type ToolPlacement = 'bottom' | 'right' | 'full'
export type CompactSurface = 'sites' | 'files' | 'terminal' | 'tail' | 'monitor' | 'tunnels' | 'transfers' | 'activity' | 'edits'
```

New persisted state fields (all synced via `ferry:ui:*` + `hydrateFromPrefs`):

| Field | Type | Storage Key | Default (Fresh Install) | Meaning |
| :--- | :--- | :--- | :--- | :--- |
| `layoutPreset` | `LayoutPreset` | `ferry:ui:layoutPreset` | `'workbench'` | Active preset (`'workbench'`, `'classic'`, or `'custom'`). |
| `showActivityRail` | `boolean` | `ferry:ui:showActivityRail` | `true` | Quick Toggle #1. `true` = Left Activity Rail + slim Top Bar + slim Bottom Status Bar. `false` = Classic Top Bar + Classic 7-tab BottomDock. |
| `sitesSidebarEnabled` | `boolean` | `ferry:ui:sitesSidebarEnabled` | `true` | Quick Toggle #2a. `true` = Sites live in Left Sites Sidebar (auto-open disconnected, auto-collapse connected). `false` = Classic full-page `SessionManagerView` when disconnected. |
| `sitesSidebarPinned` | `boolean` | `ferry:ui:sitesSidebarPinned` | `false` | Quick Toggle #2b. When `sitesSidebarEnabled` is `true`, keeps Sites Sidebar open even after connecting on Desktop (`>= 1024px`). |
| `sitesSidebarWidth` | `number` | `ferry:ui:sitesSidebarWidth` | `268` | Resizable width in px, clamped to `[220, 420]`. |
| `showLocalPane` | `boolean` | `ferry:ui:showLocalPane` *(existing)* | `true` | Quick Toggle #3. `true` = Dual-Pane (`Local` + `Remote`). `false` = Remote-only (1 pane). |
| `toolPlacement` | `ToolPlacement` | `ferry:ui:toolPlacement` | `'bottom'` | Quick Toggle #4. `'bottom'` (Bottom Split), `'right'` (Right Split), `'full'` (Full-View when a tool is opened). Persisted alongside existing `dockPosition` (`'bottom' \| 'right'`), which remains the split-orientation fallback and keeps existing consumers (`CompanionIssueForm`, `CompanionTrigger`, `useDockState`) compatible. |
| `layoutPickerSeen` | `boolean` | `ferry:ui:layoutPickerSeen` | `false` | Gates the one-time `LayoutPickerDialog`. Persisted as `'true'` once confirmed or dismissed. |

Non-persisted per-launch state in `ui.store.ts`:
- `sitesSidebarOpen: boolean` — live open state of the Left Sites Sidebar when connected (auto-resets to `sitesSidebarPinned` on connect unless user toggled it open).
- `compactSurface: CompactSurface` — active full-screen surface when viewport `< 768px` (defaults to `'sites'` when disconnected, `'files'` when connected).
- `compactFileSide: 'local' | 'remote'` — active file pane in `< 768px` mode (defaults to `'remote'`).

### 5.2 Preset Mapping, Quick Toggle Ownership & Reachability Invariants

Applying a named preset in `LayoutPickerDialog` or `SettingsDialog` sets its canonical layout defaults atomically:

| Toggle | `workbench` (New Default) | `classic` (Legacy) | `custom` |
| :--- | :--- | :--- | :--- |
| `showActivityRail` | `true` | `false` | User-controlled |
| `sitesSidebarEnabled` | `true` | `false` | User-controlled |
| `sitesSidebarPinned` | `false` | `false` | User-controlled |
| `showLocalPane` | `true` | `true` | User-controlled |
| `toolPlacement` | `'bottom'` | `'bottom'` | User-controlled (`'bottom' \| 'right' \| 'full'`) |

**Preset vs. Everyday Workspace Controls *(Design Call)*:**
- Editing any of the 4 Quick Toggles inside `LayoutPickerDialog`, `BottomStatusBar`'s Quick Layout Switcher, or `SettingsDialog` transitions `layoutPreset` to `'custom'`.
- Everyday in-workspace toggles (`ui.toggleLocalPane()` from `FilePane` / Command Palette, or `ui.toggleDockPosition()` from `BottomDock` header) update `showLocalPane` / `dockPosition` + `toolPlacement` directly **without** unexpectedly rewriting `layoutPreset` to `'custom'`.
- Clicking **Modern Workbench** or **Classic** in `LayoutPickerDialog` or `SettingsDialog` applies that preset's canonical defaults above (so clicking a preset is always predictable and deterministic).

**Safety Invariants (Zero Unreachable Tools in Any Custom Combination — *Design Call*):**
- When `showActivityRail === true`: Primary tool surfaces (`Terminal`, `Log Tail`, `Monitor`, `Tunnels`) are accessed via `ActivityRail`, background utilities (`Transfers`, `Activity`, `Edits`) live on `BottomStatusBar`, and `BottomDock` renders in **Workbench mode** (minimal active-tool header, no duplicate 7-tab bar).
- When `showActivityRail === false`: `SiteTabBar` restores `Companion`, `History`, and `Settings` buttons to its right cluster, `BottomStatusBar` hides, and `BottomDock` renders in **Classic mode** (all 7 tabs visible).
- **Custom edge case `showActivityRail === false && sitesSidebarEnabled === true`:** `SiteTabBar` renders a conditional `Sites` sidebar toggle button (`i-lucide-panel-left`) at its leading edge so an auto-collapsed `SitesSidebar` is always 1-click reachable (in addition to `Ctrl+B`).
- **Custom edge case `showActivityRail === true && sitesSidebarEnabled === false` (Page mode):** Clicking `Sites` on `ActivityRail` opens or switches to a disconnected `SessionManagerView` picker tab (`sessions.openNewTab()` if none exists).

### 5.3 Upgrading Existing Users
- Existing users upgrading from prior versions have no `ferry:ui:layoutPickerSeen` key.
- On boot (before the user confirms a choice in `LayoutPickerDialog`), Ferry initializes in `workbench` (`showActivityRail: true`, `sitesSidebarEnabled: true`, `sitesSidebarPinned: false`) while preserving existing `ferry:ui:theme`, `ferry:ui:glassUi`, `ferry:ui:accentColor`, `ferry:ui:density`, `ferry:ui:showLocalPane`, `ferry:ui:dockPosition` (mapped into initial `toolPlacement`), and `ferry:ui:terminal*` preferences.
- Once `settingsStore.loaded && !needsLegalConsent && !ui.layoutPickerSeen`, `LayoutPickerDialog` opens so upgrading users (and brand-new users) immediately see the new layout and can keep **Modern Workbench**, revert to **Classic**, or choose **Custom**.
- If the user cancels/dismisses on first launch without switching preset, their existing `showLocalPane` and `dockPosition` values remain untouched.

---

## 6. Shell Architecture & Component Responsibilities

### 6.1 Architectural Edge-to-Edge Framing
- Crisp `1px` hairlines (`var(--ui-border-muted)` in Opaque / `var(--ferry-glass-chrome-border)` in Glass) divide the shell regions.
- Surface tier hierarchy (identical geometry in Glass & Opaque):
  - **Chrome regions** (`SiteTabBar`, `ActivityRail`, `BottomStatusBar`, `MobileBottomNav`, `BottomDock` header): `.ferry-glass-chrome` in Glass, `bg-muted` in Opaque.
  - **Content wells** (`SitesSidebar`, `FileList`, `ConnectWorkspacePanel`, `BottomDock` tool bodies): `.ferry-glass-well` in Glass, `bg-default` in Opaque.
- Maximum 2 container layers — no nested floating cards inside the connected workspace.

### 6.2 Top Bar — `SiteTabBar.vue`
- **Always full-width at the top of the window** (preserves Win11 DWM caption color sync and browser-like multi-tab muscle memory).
- **When `showActivityRail === true` (Workbench):**
  - Left: Ferry logo (when opaque/fullscreen, matching current behavior) + Session Tabs (`sessions.tabs`) + `+` New Tab button.
  - Right: Busy pulse indicator, Update Ready pill, `Search (Ctrl+K)` button, `Save as site` (when quick-connect), `Exit full screen` (`F11`).
  - `CompanionTrigger`, `History`, and `Settings` are **not** duplicated here — they live at the bottom of `ActivityRail`.
- **When `showActivityRail === false` (Classic):**
  - Renders identically to today (`CompanionTrigger`, `History`, and `Settings` remain on the right side of `SiteTabBar`).
- **At `< 768px` (Compact/Mobile-ready):**
  - Renders a compact session switcher trigger (active tab label + status dot + dropdown of open tabs) + `+` New Tab + `Search` icon button (`>= 44px` hit targets).

### 6.3 Left Activity Rail — `ActivityRail.vue` *(New)*
Rendered on Desktop & Tablet (`>= 768px`) when `ui.showActivityRail === true`. Fixed width `48px`, `border-r`, `role="navigation"` / `aria-label="Workspace navigation"`.

- **Top Group (Primary Surfaces — maps 1:1 to Mobile Bottom Nav):**
  1. `Sites` (`i-lucide-server`): Toggles `SitesSidebar` when connected (or focuses Sites when disconnected). Active indicator bar on left edge when open.
  2. `Files` (`i-lucide-folder-open`): Focuses File Panes (and restores from a maximized full-view tool if `isMaximized` is active).
  3. `Terminal` (`i-lucide-terminal`, tooltip `Terminal (Ctrl+\`)`): Opens/focuses Terminal in tool split (or collapses if already active in split mode). Disabled/dimmed when disconnected.
  4. `Log Tail` (`i-lucide-scroll-text`): Opens/toggles Log Tail. Shows count badge when `tailStreams.tabs.length > 0`. Disabled when disconnected.
  5. `Monitor` (`i-lucide-activity`): Opens/toggles Monitor. Disabled when disconnected.
  6. `Tunnels` (`i-lucide-network`): Opens/toggles Tunnels. Shows badge when `tunnels.activeCount > 0`. Disabled when disconnected.
- **Bottom Group (App Utilities):**
  7. `Companion` (`CompanionTrigger` with `placement="rail"`): Opens/toggles `CompanionPanel`, preserving its notification dot and idle-notice logic.
  8. `History` (`i-lucide-history`): Opens `HistoryDialog`.
  9. `Settings` (`i-lucide-settings`): Opens `SettingsDialog`.
- Active state uses a restrained `2px` primary accent indicator bar on the left edge + highlighted icon tint (`text-primary`), keeping inactive icons muted (`text-muted hover:text-default`).

### 6.4 Sites Architecture — Extracting `SitesListPanel.vue` & `ConnectWorkspacePanel.vue`
To eliminate duplicate Sites logic while supporting both Workbench and Classic faithfully:

- **`SitesListPanel.vue` *(Extracted from `SessionManagerView.vue`)*:**
  - Owns saved sites search, grouping, `SiteRow` list, keyboard arrow navigation, bulk select/delete, context menu (Connect / New Tab / Disconnect / Copy / Duplicate / Edit / Delete), Import/Export dropdown, and `+ Add site` / `SiteFormDialog` / `ImportSessionsDialog` / `ExportSshConfigDialog`.
  - Accepts a `variant: 'sidebar' | 'card'` prop:
    - `'sidebar'`: Edge-to-edge full-height column with sticky search/header bar, compact header actions (`+`, Import/Export menu, Select toggle, and Pin/Collapse controls when connected).
    - `'card'`: Preserves the exact `<UCard>` look inside Classic `SessionManagerView`.
- **`ConnectWorkspacePanel.vue` *(Extracted from `SessionManagerView.vue`)*:**
  - Owns the Reconnect / Tab Site banner, `SiteDetailsPanel` (when a saved site is selected), and the `Quick Connect` form + Recent quick-connects dropdown + version footer.
  - Used in **both** the disconnected Main Canvas of Workbench (beside the open `SitesSidebar`) and the right column of Classic `SessionManagerView`.
- **`SitesSidebar.vue` *(New)*:**
  - Wraps `SitesListPanel` (`variant="sidebar"`) with a right-edge drag resizer (`220px–420px`, keyboard resizable, double-click resets to `268px`).
  - **Row click semantics by connection state:**
    - **Disconnected (`!isConnected && !isConnecting`):** Single-click selects the site and shows `SiteDetailsPanel` in `ConnectWorkspacePanel`; double-click / `Enter` connects (preserving existing safe pre-connect inspection).
    - **Connected (`isConnected`):** **Single-click immediately connects / switches to that site's tab** (fast switcher workflow). Right-click context menu and the row's `...` action button provide `Open in new tab`, `Edit`, `Duplicate`, `Copy user@host`, `Disconnect`, and `Delete`.
    - **Quick Connect when connected *(Design Call)*:** `SitesSidebar` header includes a subtle `Quick Connect` icon button (`i-lucide-zap`, opens a new picker tab via `sessions.openNewTab()`) alongside `+ Add site` and Pin/Close controls.
  - **Behavior by connection state, tab switching & viewport:**
    - **Disconnected on Desktop (`>= 1024px`):** Open automatically as the left pane alongside `ConnectWorkspacePanel` in Main Canvas.
    - **Connected on Desktop (`>= 1024px`):** Auto-collapses upon connection unless `ui.sitesSidebarPinned === true`. Switching between a disconnected tab and a connected tab dynamically follows the active tab's state (open on disconnected tabs; `sitesSidebarPinned || sitesSidebarOpen` on connected tabs). Clicking `Sites` on `ActivityRail` (or `Ctrl+B`) toggles it open/closed. Includes a Pin toggle button (`i-lucide-pin`) in its header.
    - **Tablet (`768–1023px`):** When connected, opens as a slide-over drawer over the workspace (with subtle backdrop click / `Esc` to close) so File Panes are never crushed.
    - **Compact (`< 768px`):** Renders full-width as the `'sites'` surface inside the main viewport; tapping a site when disconnected opens `SiteDetailsPanel` / `Quick Connect` with a clear Back header; tapping when connected connects/switches directly.
- **Classic Mode (`sitesSidebarEnabled === false`):**
  - Renders `SessionManagerView.vue` (composed from `SitesListPanel variant="card"` + `ConnectWorkspacePanel`) identically to today's centered 2-column layout.

### 6.5 Connected Workspace & `BottomDock.vue` Dual-Mode Header
The connected subtree stays mounted in a single DOM tree (preserving `v-if="hasConnectedOnce"` + `v-show="isConnected"`):

- **File Panes (`Local` + `Remote`):**
  - Default on Desktop (`>= 1024px`): **Dual-Pane** (`showLocalPane: true`, resizable `%` split).
  - **When `showLocalPane === false` *(Design Call — smooth transition, high a11y, minimal eye travel)*:**
    - In **Workbench (`showActivityRail === true`)**: Local pane hides cleanly to `0px` (avoiding a redundant `36px` vertical rail stacked next to the `48px` `ActivityRail`) with a smooth critically damped transition (`--ferry-motion-panel`), and a crisp, keyboard-accessible **`Show Local`** toggle button (`i-lucide-panel-left-open`, `aria-label="Show Local pane"`, tooltip) appears at the leading edge of the Remote pane header — right where the user's eye already sits when toggling Local off.
    - In **Classic (`showActivityRail === false`)**: Preserves the existing `36px` vertical `"LOCAL"` expand rail so Classic users experience zero regression.
  - Existing per-pane header (`PathBreadcrumb` + `FileToolbar`) and per-pane item/selection summary remain intact.
- **Tool Split (`BottomDock.vue`):**
  - Remains the single persistent owner of `TransferQueue`, `ActivityPanel`, `LogTailViewer`, `TerminalView`, `MonitorPanel`, `OpenEditsPanel`, and `TunnelsPanel`.
  - **Placement & `isMaximized` lifecycle *(Design Call)*:**
    - `'bottom'`: Docked below File Panes (`dockPosition = 'bottom'`). Resizable height.
    - `'right'`: Docked to the right of File Panes (`dockPosition = 'right'`). Resizable width.
    - `'full'`: Opening any tool sets `collapsed = false` and `isMaximized = true` over the connected workspace while keeping `FilePane` mounted underneath. Pressing `Esc` (outside Terminal/inputs), clicking `Files` on `ActivityRail`, or clicking `Collapse` in Classic mode **collapses** the tool panel back to Files while keeping persisted `toolPlacement === 'full'` so the next tool opens full-view again.
    - When `toolPlacement` is `'bottom'` or `'right'`, clicking **`Full View`** in the `BottomDock` header acts as an ephemeral maximize toggle (`toggleMaximize()`) without overwriting persisted `toolPlacement`; clicking `Split Bottom` or `Split Right` persists `dockPosition` and `toolPlacement` (`'bottom'` / `'right'`).
  - **Transfer auto-open behavior *(Design Call)*:**
    - In **Classic mode (`!showActivityRail && toolPlacement !== 'full'`)**: Keep existing auto-open of `BottomDock` on `Transfers` when a transfer starts while collapsed.
    - In **Workbench mode (`showActivityRail === true`)**, when **`toolPlacement === 'full'`**, or at **`< 768px`**: Do **not** force-open the `Transfers` panel over the user's active view when a transfer starts; instead, animate/highlight the live **`Transfers` speed & count pill** in `BottomStatusBar` (or floating pill above `MobileBottomNav`) so 1 click opens `TransferQueue` without interrupting file browsing.
  - In **Classic mode with `toolPlacement === 'full'`** there is no `BottomStatusBar`, so show the live `Transfers` speed & count indicator in the maximized dock's header strip instead; it is clickable and never force-opens the panel.
  - **Header Chrome by mode:**
    - **Classic mode (`!ui.showActivityRail`):** Exact existing 7-tab dock strip (bottom bar or vertical right rail when collapsed).
    - **Workbench mode (`ui.showActivityRail`):**
      - When `collapsed === true`: `BottomDock` collapses to `0px` (hidden visually, `v-show` keeps `TerminalView` alive) because triggers already live on `ActivityRail` and `BottomStatusBar` — reclaiming `36px` of vertical height!
      - When `collapsed === false`: Renders a sleek `32px` **focused tool header** showing the active tool icon + title (e.g., `Terminal · user@host`, `Log Tail`, `Transfers`, `Monitor`, `Tunnels`, `Activity`, `Edits`), tool-specific inline actions (Terminal find button, Log Tail controls), and window controls (`Split Bottom` / `Split Right` / `Full View` / `Close`).

### 6.6 Bottom Status & Background Bar — `BottomStatusBar.vue` *(New)*
Rendered on Desktop & Tablet (`>= 768px`) when `ui.showActivityRail === true`. Fixed height `28px`, `.ferry-glass-chrome` / `bg-muted`, `border-t`.

- **Left Cluster (Background Drawers):**
  - `Transfers` button (`i-lucide-arrow-up-down`): Shows active count badge and compact live speed/progress text (`tabular-nums`) whenever transfers are active. Clicking toggles the `transfers` tool panel.
  - `Activity` button (`i-lucide-list-checks`): Shows running count pulse when background ops are active. Clicking toggles `activity`.
  - `Edits` button (`i-lucide-file-pen`): Shows active external edit count badge. Clicking toggles `edits`.
- **Right Cluster (Workspace Status & Quick Layout Switcher):**
  - Active connection indicator (`user@host` monospace truncated when connected, or `Disconnected`).
  - **Quick Layout Switcher** (`i-lucide-layout-panel-left` button opening a compact `Popover`): lets users switch between `Modern Workbench`, `Classic`, or adjust the **4 Quick Toggles** + reopen the full Layout Picker without leaving their workspace.

### 6.7 Companion Panel Integration *(Design Call)*
- `CompanionPanel` (`split` right side when viewport `>= 1280px` vs `overlay` drawer) continues to work identically across Workbench, Classic, and Custom.
- In Workbench mode (`showActivityRail === true`), `CompanionTrigger` is housed exclusively in the bottom cluster of `ActivityRail` (hidden from `SiteTabBar` and `BottomDock` header so there is only 1 trigger on screen), and the legacy `"Show Companion in dock"` toggle in `SettingsDialog.vue` (`Companion & AI`) and `CompanionPanel.vue` is hidden because Companion has a single dedicated rail home.
- At `< 768px`, `CompanionPanel` always opens as a full-height overlay drawer (`effectiveCompanionMode === 'overlay'`), and Companion first-run / transfer-error notice bubbles render as a clean bottom-centered compact banner anchored right above `MobileBottomNav` (never positioned against a hidden `More`-sheet button).

---

## 7. Responsive Breakpoints & Mobile-Ready Architecture

- **Desktop Window Minimum Width:** Lower `minWidth` from `900` to **`380`** in `neutralino.config.json` and `MIN_WINDOW_WIDTH` in `src/renderer/src/utils/windowBounds.ts` (updating its unit tests) so desktop users can snap Ferry into a narrow side window and test the `< 768px` Mobile-Ready shell live inside Neutralino.
- **Viewport Tracking:** A lightweight composable (`useViewportBreakpoint.ts` backed by `window.innerWidth` / `matchMedia`) classifies the window into 3 structural tiers:

| Tier | Width | Navigation Chrome | Sites | Connected Workspace | Targets & Density |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Desktop** | `>= 1024px` | `SiteTabBar` + Left `ActivityRail` (48px) + `BottomStatusBar` (28px) | Collapsible Left `SitesSidebar` (auto-open disconnected, auto-collapse + Pin connected) | Dual-Pane Files + Smart Split Tool Panel (`bottom` / `right` / `full`) | Standard desktop density |
| **Tablet** | `768px – 1023px` | `SiteTabBar` + Left `ActivityRail` (48px) + `BottomStatusBar` (28px) | Slide-over drawer when connected; left column when disconnected | Dual-Pane or Single-Pane + Bottom Split / Full-View | Comfortable density |
| **Compact (Mobile-Ready)** | `< 768px` | Compact `SiteTabBar` (session switcher) + **`MobileBottomNav.vue`** (56px height, 5 tabs: `Sites`, `Files`, `Terminal`, `Logs`, `More`) | Full-screen `'sites'` surface (tapping a site when disconnected opens Details/Quick Connect with Back header; tapping when connected connects/switches) | **Single-Surface Full-View**: `Files` shows 1 pane at a time with a `[Local \| Remote]` segmented switcher; `Terminal`, `Log Tail`, `Monitor`, `Tunnels`, `Transfers`, `Activity`, `Edits` render full-height inside the same persistent container. Compact live Transfers pill appears above Bottom Nav when transfers are running (no forced view switch). | Every nav tab & primary control `>= 44px` tap target with `>= 8px` separation; zero horizontal overflow down to `320px`. |

**`More` Sheet in `MobileBottomNav`:** Holds secondary surfaces & app utilities (`Monitor`, `Tunnels`, `Transfers`, `Activity`, `Edits`, `Companion`, `History`, `Settings`, `Layout`) in a clean bottom sheet / popover so the bottom bar never exceeds 5 tabs.

**Unified Compact Shell *(Design Call)*:** Below `768px`, **all** presets (including `Classic`) switch to the unified `MobileBottomNav` + single-surface compact shell rather than maintaining a separate cramped narrow-Classic chrome path.

---

## 8. Layout Picker Dialog (`LayoutPickerDialog.vue`) & Settings Integration

### 8.1 Trigger & Lifecycle
- Opens **once for all users** (both upgrading users and fresh installs) as soon as `settingsStore.loaded && !needsLegalConsent && !ui.layoutPickerSeen`.
- Never stacks on top of `LegalConsentDialog`, host-key prompts, or 2FA prompts.
- Closing or confirming marks `ui.setLayoutPickerSeen(true)` (`ferry:ui:layoutPickerSeen = 'true'`).
- **Dismissal safety:** Closing via `Esc` or `X` keeps the user's current active preset (defaulting to `workbench`) and marks it seen so it never nags on future launches.

### 8.2 Layout Picker Dialog UX (Operate-Mode Anti-Slop)
- Plain, clear English UI copy matching Ferry's voice:
  - Title: **`Choose your Ferry layout`**
  - Subtitle: **`Ferry introduces a new Modern Workbench layout. Keep it, return to Classic, or customize your workspace. You can switch anytime in Settings or the status bar.`**
- **3 Selectable Cards (radio-group semantics, keyboard arrow navigable):**
  1. **Modern Workbench** *(Recommended / New Default)* — Left activity rail, collapsible Sites sidebar, dual-pane files, and a focused status bar.
  2. **Classic** — The familiar top-bar layout with full-page Sites and the 7-tab bottom dock.
  3. **Custom** — Mix and match layout elements with 4 quick toggles.
- **Visual Wireframe Previews:** Each card displays a crisp, minimal inline SVG schematic (adapting to active Light/Dark + accent color tokens) clearly illustrating the layout geometry — no stock illustrations, no decorative gradients.
- **Live Backdrop Preview:** Selecting a card or flipping any of the 4 Quick Toggles updates `ui` live behind the dialog so the user immediately sees the real workspace structure change (with zero terminal/state loss). Clicking **Cancel** restores the snapshot captured when the dialog opened.
- **Inline Custom Quick Toggles:** Selecting the **Custom** card smoothly reveals the 4 Quick Toggles inline inside the same modal body (no nested second dialog):
  1. **Left Activity Rail** (`On` / `Off`)
  2. **Sites Sidebar** (`Off (Page)` / `Auto-collapse` / `Pinned`)
  3. **File Panes** (`Dual-Pane` / `Remote-only`)
  4. **Tool Panel Placement** (`Bottom Split` / `Right Split` / `Full View`)
- Footer: `Cancel` (restores prior state & closes if reopened from Settings; on first-run simply keeps default & closes) + primary CTA **`Apply layout`** (or **`Use Modern Workbench`** / **`Use Classic`** / **`Use Custom`** dynamically matching selection).

### 8.3 Settings Integration (`SettingsDialog.vue` → `Appearance`)
- Adds a dedicated **Workspace Layout** section at the top of `Appearance` tab:
  - Preset segmented control (`Modern Workbench` | `Classic` | `Custom`).
  - Inline 4 Quick Toggles directly below (editing any toggle switches preset to `Custom` live).
  - Subtle link/button: `Open visual layout picker…` to re-launch `LayoutPickerDialog` anytime.
- Existing `Dock position` control in `SettingsDialog.vue` maps directly to `ui.toolPlacement` (`Bottom` / `Right` / `Full View`) to avoid duplicate settings.

---

## 9. Keyboard Shortcuts & Accessibility

- **New shortcut:** `Ctrl+B` (or `Cmd+B` on macOS) toggles `SitesSidebar` when `sitesSidebarEnabled` is active (ignored inside `.xterm` or text inputs, matching `App.vue` conventions).
- **Preserved shortcuts:** `Ctrl+\`` (toggle Terminal), `Ctrl+K` (Command Palette), `Ctrl+W` (Close Tab), `Ctrl+Tab` / `Ctrl+Shift+Tab` (Switch Session Tabs), `Ctrl+Space` (Toggle Companion), `F11` (Fullscreen), `?` (Shortcuts Dialog — update `ShortcutsDialog.vue` to list `Ctrl+B`).
- **Command Palette (`CommandPalette.vue`):** Add quick commands: `Switch to Modern Workbench layout`, `Switch to Classic layout`, `Toggle Sites sidebar`, `Open Layout Picker`.
- **Accessibility:**
  - `ActivityRail` and `MobileBottomNav` use proper `<nav>` landmarks, `aria-label`, `aria-current="page"` / `aria-pressed`, and roving keyboard navigation.
  - `SitesSidebar` drag resizer has `role="separator"`, `aria-orientation="vertical"`, `tabindex="0"`, and `ArrowLeft`/`ArrowRight` resize support (matching existing pane resizer in `App.vue`).
  - `LayoutPickerDialog` traps focus (`onDialogTabKeydown`), uses `role="radiogroup"` for preset cards, and respects `prefers-reduced-motion` and `prefers-reduced-transparency`.

---

## 10. What Is Left to the Builder

The implementation plan and builder may reasonably settle:
- Exact component file locations under `src/renderer/src/components/shell/` and `src/renderer/src/components/sessions/`.
- Exact Tailwind spacing values (within Ferry's 4px scale) and Lucide icon names where not strictly prescribed above.
- Whether `SitesListPanel` communicates selection state via `v-model:selectedSiteId` or a small composable shared with `ConnectWorkspacePanel`.
- Internal details of unit/component Vitest suites (covering `ui.store.ts` preset/toggle persistence & migration, `LayoutPickerDialog` live preview & cancel rollback, `BottomDock` dual-mode header without unmounting `TerminalView`, and `< 768px` compact surface switching).
- Updating `DESIGN.md` and `.claude/PROJECT_MAP.md` after implementation ships.
