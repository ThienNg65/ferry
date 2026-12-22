# 04: Component Patterns, Shell Architecture & v2 Rollout Spec

- Parent entrypoint: [DESIGN.md](../../DESIGN.md)
- Related docs: [01: Visual direction](./01-visual-direction.md) | [02: Styling and tokens](./02-styling-and-tokens.md) | [03: Typography system](./03-typography-system.md) | [Motion system](../motion-system.md)

---

## 1. Shell Anatomy: Ambient Inset Workbench

Ferry keeps **one continuous parameterized DOM tree** in [`src/renderer/src/App.vue`](../../src/renderer/src/App.vue) so toggling themes, transparency, workspace options, or responsive breakpoints never unmounts `FilePane`, `BottomDock`, or `TerminalView` (`xterm.js`).

```mermaid
flowchart TB
    subgraph Tray["Layer 0: Recessed Ambient Tray (.ferry-ambient-canvas + padding 8px Desktop / 6px Tablet / 0px Compact)"]
        direction TB
        Top["Top Tray: SiteTabBar.vue (38-40px)<br/>Session tab pills + '+' | Search pill (Ctrl+K) + minimal status/actions"]
        subgraph Body["Main Panel Row (gap 8px; gutters act as resize handles)"]
            direction LR
            Rail["ActivityRail.vue (44-48px on Layer 0)<br/>Sites, Files, Terminal, Logs, Monitor, Tunnels | Companion, History, Settings"]
            Sites["SitesSidebar.vue (Layer 1 Tile, 12px radius)<br/>Resizable 220-420px; auto-open disconnected, auto-collapse/pin connected"]
            subgraph Center["Primary Workspace (Layer 1 Tiles, gap 8px)"]
                direction TB
                MainView["Disconnected: ConnectWorkspacePanel Tile<br/>Connected: Local Tile + [8px drag gutter] + Remote Tile (or Remote-only Tile)"]
                ToolView["BottomDock.vue Tool Tile (Bottom / Right / Full View)<br/>Unified 36px header + Terminal / Log Tail / Monitor / Tunnels / Transfers / Activity / Edits"]
            end
            Comp["CompanionPanel.vue (Layer 1 Tile when split >= 1280px, or Layer 2 overlay)<br/>Selective Spotlight styling"]
        end
        Bot["Bottom Tray: BottomStatusBar.vue (28-32px on Layer 0)<br/>Left: Transfers, Activity, Edits pills | Right: Connection pill + Quick Workspace Controls"]
    end
```

### Chrome Budget (From 7 Stacked Bars Down to 3 Vertical Tiers)
1. **Top Tray (Layer 0):** Holds session tabs (elevated pill for active tab, environment dot for Prod/Staging/Dev), `+` new tab, busy/update pill, global `Search (Ctrl+K)` capsule, and contextual `Save as site` / `Exit fullscreen`. Never duplicates `Companion`, `History`, or `Settings` when `ActivityRail` is active.
2. **Inset Panel Row (Layer 1):** Each panel owns **at most one header row**:
   - `FilePane` (Local & Remote) synchronize their header height (`ui.compactHeader` driven by the narrower pane) so column headers stay aligned horizontally. Fold per-pane file/selection summary cleanly into a compact inline footer or header counter instead of heavy extra chrome strips.
   - Open `BottomDock` tools merge the active tool title, host context, tool-specific controls (e.g. Terminal search, Monitor interval/pause, Log Tail controls), and window controls (`Split Bottom`, `Split Right`, `Full View`, edge-anchored `Hide`) into **one unified `36px` panel header**.
3. **Bottom Tray (Layer 0):** Holds compact pill triggers for background utilities (`Transfers` with live speed/count, `Activity`, `Edits`), live connection status, and quick workspace toggles (`Dual-Pane / Remote-only`, `Sites Auto / Pinned`, `Tool Bottom / Right / Full`).

---

## 2. Component Surface & Pattern Map

| Component / File | Layer | Surface & Layout Pattern | Guardrails |
| :--- | :--- | :--- | :--- |
| [`App.vue`](../../src/renderer/src/App.vue) | Layer 0 Root | Renders static `.ferry-ambient-canvas` behind a transparent flex column (`p-2 gap-2` Desktop, `p-1.5 gap-1.5` Tablet, `p-0 gap-0` Compact). | Never put `backdrop-filter` on `<main>` or layout wrappers. Keep connected subtree hoisted with `v-if="hasConnectedOnce"` + `v-show="workspaceAvailable && !showPicker"`. |
| [`SiteTabBar.vue`](../../src/renderer/src/components/shell/SiteTabBar.vue) | Layer 0 Top Tray | Transparent over Tray (no solid chrome bar). Active tab uses `--ferry-surface-elevated` pill (`8px` radius) + single traveling indicator (`useTravelingIndicator`). | Syncs seamlessly with Win11 DWM `--ferry-caption-bg`. At `< 768px`, collapses to compact session dropdown + `+` + Search (`>= 44px` targets). |
| [`ActivityRail.vue`](../../src/renderer/src/components/shell/ActivityRail.vue) | Layer 0 Left Edge | `44px-48px` vertical icon column resting directly on Layer 0 (no harsh full-height border wall). Active tool uses `bg-primary/14 text-primary` pill + single traveling `2px` bar. | Top group maps 1:1 to `MobileBottomNav`. Bottom group holds `CompanionTrigger`, `History`, `Settings`. Keep badges minimal and non-cluttered. |
| [`SitesSidebar.vue`](../../src/renderer/src/components/sessions/SitesSidebar.vue) & [`SitesListPanel.vue`](../../src/renderer/src/components/sessions/SitesListPanel.vue) | Layer 1 Tile | Rounded `12px` `.ferry-panel` (`220px-420px`, default `268px`) separated from workspace by an `8px` drag-resize gutter. Recessed search input (`--ferry-surface-recessed`) + clean grouped list. | Disconnected: single-click selects site (`SiteDetailsPanel`), double-click/`Enter` connects. Connected: single-click connects/switches directly. Tablet (`768-1023px`) opens as slide-over drawer when connected. |
| [`ConnectWorkspacePanel.vue`](../../src/renderer/src/components/sessions/ConnectWorkspacePanel.vue) | Layer 1 Tile | Rounded `12px` `.ferry-panel` with `16px` internal padding, sitting in the exact same Tray alongside `SitesSidebar` so Home and Connected states share one spatial identity. | Equal visual calm for Quick Connect form and `SiteDetailsPanel`; one solid primary `Connect` CTA. |
| [`FilePane.vue`](../../src/renderer/src/components/files/FilePane.vue), [`FileToolbar.vue`](../../src/renderer/src/components/files/FileToolbar.vue), [`PathBreadcrumb.vue`](../../src/renderer/src/components/files/PathBreadcrumb.vue) | Layer 1 Tile(s) | Local and Remote render as two sibling `12px` `.ferry-panel` tiles separated by an `8px` drag-resize gutter (or single full-width Remote tile when `showLocalPane` is off). | **Golden Rule #15:** Header order is `[Hide Local (local only)] [Back, Forward, Up, Refresh] [PathBreadcrumb] [FileToolbar]`. Hide button uses `panel-left-close` on collapsing edge; Remote header shows `panel-left-open` in the same screen spot when Local is hidden. Zero `backdrop-filter` on headers or breadcrumbs. |
| [`FileList.vue`](../../src/renderer/src/components/files/FileList.vue) & [`FileRow.vue`](../../src/renderer/src/components/files/FileRow.vue) | Inside Layer 1 Tile | Table header uses `--ferry-surface-recessed` + `border-b`, `text-primary` active sort chevron. Virtualized rows use `text-row` (`13px`), `tabular-nums`, short friendly permissions, fixed-width dates. | **Zero `backdrop-filter`, `filter`, or `box-shadow` on rows.** Selection uses `bg-primary/18-22` + `2px` inset accent bar. Never alter row height without updating `@tanstack/vue-virtual` `estimateSize`. |
| [`BottomDock.vue`](../../src/renderer/src/components/shell/BottomDock.vue) | Layer 1 Tool Tile | Collapses to `0px` (`v-show="!collapsed"`) in Workbench mode. When open, renders as a distinct `12px` `.ferry-panel` tile separated by an `8px` drag-resize gutter (bottom or right) or full-area tile (`Full View`), with **one unified `36px` header**. | Hide control uses edge-anchored `panel-{bottom|right}-close`. Opening/switching tools never unmounts `TerminalView` or `LogTailViewer`. Transfers never force-steal focus in Workbench; instead highlight the Bottom Tray `Transfers` pill. |
| [`TerminalView.vue`](../../src/renderer/src/components/terminal/TerminalView.vue) | Inside Layer 1 Tool Tile | `xterm.js` WebGL canvas (`allowTransparency: false`) with **`12px-16px` internal padding** inside its rounded panel and opaque background harmonized to `--ferry-panel-bg` (`#121419` Dark / `#F8FAFC` Light). | Never apply `backdrop-filter` to `.xterm`. Focus terminal (`term.focus()`) when active; keep `Ctrl+W` and `Ctrl+B` from hijacking terminal input. |
| [`MonitorPanel.vue`](../../src/renderer/src/components/monitor/MonitorPanel.vue) | Inside Layer 1 Tool Tile | Compact top summary row of 3 equal recessed tiles (`CPU` with sparkline + per-core bars, `Memory` segmented bar + Used/Cache/Avail/Swap legend, `Storage` bar + free space) above virtualized `ProcessTable`. | Per owner ruling (2026-12-05), keep the 3-card equal summary row rather than a single oversized CPU hero. Merge Live/Load/Up + Interval/Pause controls cleanly into the unified panel header (avoid double headers). |
| [`BottomStatusBar.vue`](../../src/renderer/src/components/shell/BottomStatusBar.vue) | Layer 0 Bottom Tray | `28px-32px` transparent strip resting directly on Layer 0. Compact pill triggers (`Transfers`, `Activity`, `Edits`) on left; connection status pill + quick workspace popover on right. | Live transfer speed/counts use `tabular-nums` + fixed min-width to prevent jitter. |
| [`CompanionPanel.vue`](../../src/renderer/src/components/companion/CompanionPanel.vue) | Layer 1 Tile (split) / Layer 2 (overlay) | Split mode (`>= 1280px`) renders as a right-side `12px` `.ferry-panel` tile with subtle Selective Spotlight accent tint; below `1280px` defaults to Layer 2 overlay drawer. | Single `CompanionTrigger` home on `ActivityRail` (desktop) or compact banner (`< 768px`). First-run notice waits for first connect + idle; never stacks on legal or host-key prompts. |
| [`SettingsDialog.vue`](../../src/renderer/src/components/shell/SettingsDialog.vue), [`CommandPalette.vue`](../../src/renderer/src/components/shell/CommandPalette.vue), Modals & Menus | Layer 2 Overlays | `.ferry-overlay` (`12px` radius, `blur(16px)`, deep ambient shadow). Custom color picker stays collapsed behind a `Custom...` swatch; Companion settings live in their own `Companion & AI` nav tab. | Nested menus/listboxes over an open dialog or companion sheet drop blur and use opaque `--ferry-overlay-nested-bg`. `ConfirmDialog` preserves `280ms` destructive pointer double-click guard. |
| [`MobileBottomNav.vue`](../../src/renderer/src/components/shell/MobileBottomNav.vue) | Layer 0 Compact (`< 768px`) | `56px` bottom bar (`Sites`, `Files`, `Terminal`, `Logs`, `More` sheet) with `>= 44px` tap targets and `>= 8px` spacing; `[Local | Remote]` single-pane segmented switcher above `FilePane`. | All layouts (including Classic) unify into this compact shell below `768px`. |

---

## 3. Workspace Customization, First-Run & Legacy Classic Policy

1. **Zero First-Run Layout Friction (v2):** Retire `LayoutPickerDialog` on initial launch. New and upgrading users land directly in **Ambient Inset Workbench**, Ferry's signature default, right after `LegalConsentDialog` (never stacked on consent or host-key prompts).
2. **Everyday Workspace Controls (Always 1 Click Away):**
   - `File Panes`: **Dual-Pane (`Local + Remote`)** or **Remote-only** (available on the pane header, Bottom Tray popover, Settings, and Command Palette).
   - `Sites Sidebar`: **Auto-collapse on connect** or **Pinned** (`Ctrl+B` toggles anytime).
   - `Tool Placement`: **Bottom Split**, **Right Split**, or **Full View**.
   - `Reduce Transparency`: Accessible in `Settings -> Appearance` (or automatic via OS `prefers-reduced-transparency: reduce`).
3. **Legacy Classic Layout (Compatibility Fallback):**
   - Preserved in `Settings -> Appearance` as an optional fallback preset for users who prefer the legacy WinSCP-style layout (no `ActivityRail`, full-page `SessionManagerView`, 7-tab `BottomDock`).
   - Classic inherits Ferry's unified typography, color semantics, contrast tokens, and motion rules, while new visual architecture and spatial polish target **Ambient Inset Workbench** first.

---

## 4. Container Queries, Resize Gutters & Input Modality

### 4.1 Container-First Responsive Slots (`@container`)
Resizable panes vary independently of window width; components adapt via CSS container queries or `ResizeObserver`:
- **`FilePane` header:** Shares a single `compactHeader` flag derived from the narrower visible pane so Local and Remote wrap together (never misaligned). Secondary actions overflow into the `More` menu before wrapping to a second row. `PathBreadcrumb` engages `.ferry-scroll-fade-x` and collapses intermediate segments below `300px`.
- **`BottomDock` tool panel:** Adapts host label visibility (`@[480px]`) and right-dock compact controls cleanly without clipping.
- **Viewport safety:** Never use `width: 100vw` on internal containers; cap overlays to `min(var(--modal-max-w), calc(100vw - 32px))` and `max-height: calc(100dvh - 32px)`.

### 4.2 Resizable Panel Gutters (Pointer + Keyboard)
- All splitters (`SitesSidebar` right gutter, `Local`/`Remote` center gutter, `BottomDock` top/left gutter) use `PointerEvent` (`pointerdown`/`pointermove`/`pointerup`/`pointercancel`), throttle via `requestAnimationFrame`, measure the direct parent container's `getBoundingClientRect()`, set `document.documentElement.dataset.resizing = 'true'` during drag, disable CSS transitions (`!transition-none`), and commit to store/`localStorage` only on drag end.
- Every splitter exposes `role="separator"`, `aria-orientation`, `tabindex="0"`, arrow-key step resizing, double-click reset, and `touch-action: none`.
- Horizontal tab strips (`SiteTabBar`, Classic dock tabs) use `touch-action: pan-x`, `.ferry-scroll-fade-x`, and mouse-wheel horizontal scrolling.

---

## 5. Phased v2 Migration Plan (Reference for Implementation Sessions)

When implementing the v2 visual transition in future sessions, land changes in clean, verifiable PRs:

1. **Phase 1: Token Foundation (`main.css` + `ui.store.ts`):** Introduce Layer 0/1/2 tokens (`--ferry-tray-*`, `--ferry-panel-*`, `--ferry-surface-recessed/elevated`, `--ferry-overlay-*`, `--ferry-gutter`, 3-step radii), calm low-chroma `.ferry-ambient-wash`, zero `backdrop-filter` on Layer 1, opaque Win11 `--ferry-caption-bg`, and `prefers-reduced-transparency` parity. Verify contrast with `node .agent/handoff/ui-polish-contrast.mjs`.
2. **Phase 2: Inset Shell Framing (`App.vue`, `SiteTabBar`, `ActivityRail`, `SitesSidebar`, `BottomStatusBar`):** Move Top Tray, Activity Rail, and Bottom Tray onto Layer 0; wrap `SitesSidebar`, `ConnectWorkspacePanel`, `FilePane`s, `BottomDock`, and `CompanionPanel` as `12px` `.ferry-panel` tiles separated by `8px` interactive resize gutters (Desktop), `6px` (Tablet), and `0px` (Compact). Retire auto-open first-run `LayoutPickerDialog` while keeping Legacy Classic selectable in Settings.
3. **Phase 3: Panel Header Consolidation & Terminal/Monitor Polish (`FilePane`, `BottomDock`, `TerminalView`, `MonitorPanel`):** Merge open tool controls into one `36px` unified header row per open tool panel, add `12px-16px` viewport padding and harmonized surface color to `TerminalView`, refine `MonitorPanel`'s 3-card recessed summary row, and fold redundant pane footers cleanly.
4. **Phase 4: Cleanup & Verification:** Remove obsolete `.ferry-glass` template ternaries once migrated, verify `npm run typecheck`, `npm test`, `npm run build`, and visually inspect Light, Dark, and Reduce-Transparency modes across Desktop (`1440x900`, `1100x700`), Tablet (`900x700`), and Compact (`420x800`) viewports, confirming 60fps virtualized scrolling and zero `xterm.js` remounts.
