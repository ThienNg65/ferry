# Ferry Design System & UI Architecture (`DESIGN.md`)

> **Entry point for AI agents and engineers:** Read this file before modifying any Vue component, CSS token, typography rule, or appearance setting in Ferry. It indexes the Modern Minimalist Glassmorphism design system and lists the architectural guardrails.

---

## 1. Overview & Design North Star

Ferry is a lightweight, high-precision SFTP, SSH, and live remote log-tailing desktop client built on **Neutralinojs (`WebView2`)**, **Vue 3.5**, **Nuxt UI v4.9**, and **Tailwind CSS v4.0**.

Ferry has one design system, **Modern Glass**, with a live user preference (`ui.glassUiEnabled` in [`src/renderer/src/stores/ui.store.ts`](src/renderer/src/stores/ui.store.ts)). **Decision (UI audit 2026-12-01, [docs/ui-ux-audit-2026-12-01.md](docs/ui-ux-audit-2026-12-01.md)): Glass is the default.** Classic is the *same tokens made opaque* (the same state `prefers-reduced-transparency` produces): one neutral family (`slate`), one radius scale, one type scale, one button role map. New installs start in Glass; a stored `ferry:ui:glassUi = 'false'` is respected. Both modes:
1. **Classic UI Mode (`glassUiEnabled: false`, shown in Settings as "Reduce transparency"):**
   - Opaque surfaces, `1px` solid borders, and the same tokens and Noto typography as Glass.
2. **Modern Glass UI Mode (`glassUiEnabled: true`, `html.ferry-glass`, *default*):**
   - **Visual Philosophy:** Minimalist Glassmorphism inspired by [Mikołaj Gałęziowski's Dribbble explorations](https://dribbble.com/galeziowski), combining multi-layered frosted glass (`backdrop-filter: blur() saturate()`), `1px` specular edge highlights, soft ambient shadows, and a static, accent-reactive **Ambient Mesh Canvas** (`.ferry-ambient-canvas`) with high-legibility **Content Wells** (`0.82–0.92` alpha) for dense data views.
   - **Motion & Interaction Philosophy:** Adapted from **[Arc UI (`uiarc.dev`)](https://uiarc.dev/docs/introduction)** for Ferry's Vue 3.5, Nuxt UI v4.9, and Glassmorphism architecture without altering our frosted-glass visual identity. It sets cause-and-effect motion physics, critically damped spring transitions (`bounce: 0` on state), faster exits (`140ms`), shared-anchor continuity (*"one thing travels"* instead of bare cross-fades), concentric surface geometry, container-first responsive slots (`@container` / `ResizeObserver`), and pointer/keyboard modality discipline.
   - **Typography:** **Noto Sans Variable** (UI & Display) paired with **Noto Sans Mono Variable** (Monospace), bundled locally so both Classic and Glass modes render identically offline.

---

## 2. Documentation Map for Agents (When to Read Which Document)

Always load the specific sub-document that matches your task rather than guessing token names or component patterns:

| Document | Scope & Contents | Read This When... |
| :--- | :--- | :--- |
| **[01 — Visual Direction & Philosophy](docs/design-system/01-visual-direction.md)** | Minimalist Glassmorphism philosophy, Mikołaj Gałęziowski case study, Light ("Frosted Quartz") vs. Dark ("Smoked Obsidian") physics, Static Ambient Mesh Canvas, 3-Tier Glass + Content Well hierarchy, and Arc UI complementary surface/restraint synthesis. | Designing new views, choosing surface elevation tiers, balancing shadows/accents, or adjusting Light/Dark visual balance. |
| **[02 — Styling, CSS Tokens & Recipes](docs/design-system/02-styling-and-tokens.md)** | Canonical CSS custom properties (`--ferry-glass-*`, `--ferry-caption-bg`, `--ferry-motion-*`), critically damped `linear()` spring curve, concentric corner radius scale, popup-anchor press & pointer-fine hover guards, Nuxt UI v4 portal overrides, Chromium `backdrop-filter` nesting rules, and `@media (prefers-reduced-transparency: reduce)` fallbacks. | Editing `src/renderer/src/assets/main.css`, writing glass CSS classes, tuning motion/focus tokens, or verifying WCAG 2.2 AA/AAA contrast. |
| **[03 — Modern Typography System](docs/design-system/03-typography-system.md)** | Figma *33 Modern Fonts* evaluation, optical rules over blurred backdrops (`font-weight >= 400`, `400`/`500`/`600` halation restraint, `tabular-nums`, sentence case, `text-wrap`), type scale table, offline `.woff2` bundling, OFL-1.1 license script integration, and `terminalAppearance.ts` integration. | Touching fonts, text sizes, weight hierarchy, numeric columns (`FileRow`, `TransferQueue`, `MonitorPanel`), or terminal font settings. |
| **[04 — Design Patterns & Rollout Spec](docs/design-system/04-design-patterns-and-rollout.md)** | Component-by-component mapping (`App.vue`, `SiteTabBar`, `SessionManagerView`, `FilePane`, `BottomDock`, modals), virtualized list & `xterm.js` guardrails, `@container` responsive slot breakpoints, pointer/touch/keyboard modality rules, Arc UI micro-interaction mapping, `SettingsDialog.vue` feature switch (`In Development`), and the one-time discovery toast. | Implementing or modifying Vue components, resizable pane layouts, `ui.store.ts`, `SettingsDialog.vue`, or `App.vue`. |
| **[05 - App Icon](docs/design-system/05-app-icon.md)** | Ferry vessel and wake, editable vector layers, and platform exports. | Reviewing or updating the Ferry app icon. |
| **[Motion System](docs/motion-system.md)** | Shared motion philosophy (cause-and-effect, `bounce: 0` state discipline, shared-anchor continuity / "one thing travels", faster exits, interruptibility, popup-anchor press guard), transition decision matrix, complete duration/easing/`linear()` spring tokens, programmatic JS/WAAPI presets, Arc UI micro-interaction patterns, WebView2 glass compositor rules, and `prefers-reduced-motion` rules. | Adding or modifying transitions, dock animations, tab switches, destructive confirmation patterns, overlay entrances/exits, or folder navigation effects. |
| **[UI Audit 2026-12-01](docs/ui-ux-audit-2026-12-01.md)** (+ [Log Tail](docs/ui-ux-audit-2026-12-01-log-tail.md)) | Current polish plan: Glass becomes the default and Classic becomes the same tokens made opaque, role-based type scale, button role map, three-step radius scale, phased implementation. | Starting any UI polish work, or checking why a token, radius, type size or button variant changed. |
| **[Design Specification](docs/superpowers/specs/2026-11-18-glassmorphism-ui-research-design.md)** | Approved architectural specification, goals/anti-goals, constraints, and builder rulings for the Glassmorphism UI redesign. | Reviewing project scope, rationale, or resolving design trade-offs. |
| **[Implementation Plan: Arc UI Motion & Responsive Polish](docs/superpowers/plans/2026-11-19-arc-ui-motion-and-responsive-polish.md)** | Step-by-step TDD implementation plan for `motionTokens.ts`, `main.css` spring/exit/modality tokens, tooltip warmup, directional dock transitions, `@container` slot rules, and `ConfirmDialog.vue` double-click guard. | Executing Phase 2 motion, micro-interaction, and container-responsive code changes in `src/renderer/`. |
| **[Implementation Plan: Shared-Anchor Continuity](docs/superpowers/plans/2026-12-07-motion-travel-design-rule.md)** | Phased rollout plan for Golden Rule #14 ("One Thing Travels"): CSS timing/axis fixes, reusable `surface-settle`/`anchor-pop`/`slide-left` classes, `useTravelingIndicator`, tablist indicator sweeps, depth-aware folder navigation, and pointer-only site icon FLIP. | Rolling out traveling indicators, replacing bare `.fade` boundaries, or auditing transition rules across the renderer. |

---

## 3. Golden Rules & Non-Negotiable Guardrails for Agents

1. **Strict `.ferry-glass` Root Scoping (Zero Classic Regression):**
   - When `ui.glassUiEnabled` is `false`, `<html>` has no `.ferry-glass` class and Ferry renders the same tokens and Noto typography with opaque surfaces. Colour, radius and type tokens are shared (declared on `:root` / `@theme`), so only translucency, blur, and the ambient mesh live under `html.ferry-glass`. Never leak glass-only styles outside `html.ferry-glass`.
2. **Never Nest `backdrop-filter` Inside Another `backdrop-filter`:**
   - In Chromium/WebView2, any parent with `backdrop-filter`, `opacity < 1`, or `filter` creates a Backdrop Root that blocks child `backdrop-filter` elements from sampling `.ferry-ambient-canvas`. Keep `<main>` and layout wrappers transparent (`bg-transparent`) without `backdrop-filter`; apply blur only to leaf chrome, cards, and `<body>`-teleported overlays.
3. **Zero Per-Row Blur on Virtualized Lists (`FileRow.vue`, `TransferQueue.vue`):**
   - Never apply `backdrop-filter`, `filter`, or `box-shadow` to individual virtualized rows. Dense lists sit inside a Tier 2B `.ferry-glass-well` container (`0.82` Light / `0.78` Dark alpha) and use lightweight `bg-primary/14` / `hover:bg-muted/50` row states to maintain 60fps scrolling.
4. **Never Unmount `TerminalView.vue` or Break WebGL (`xterm.js`):**
   - Toggling `ui.glassUiEnabled` must only toggle `html.ferry-glass` and reactive classes. Never re-key or unmount `BottomDock.vue` or `TerminalView.vue`. Keep `.xterm` free of `backdrop-filter`.
5. **Static Ambient Mesh Backdrop at Rest:**
   - `.ferry-ambient-canvas` must remain strictly static at rest (updating only on `theme` or `accentColor` changes). Never add infinite `@keyframes` animations behind `backdrop-filter` layers.
6. **Opaque `--ferry-caption-bg` for Windows 11 Native Titlebar Sync:**
   - `resolveCaptionColorRef()` in `ui.store.ts` requires a 100% opaque color (`alpha === 255`) to sync the native Windows 11 DWM titlebar (`INVOKE_CHANNELS.windowSyncTheme`). Always resolve `--ferry-caption-bg` (not translucent `--ferry-glass-chrome-bg`) and re-run `applyTheme()` when `glassUiEnabled`, `theme`, or `accentColor` changes.
7. **Offline-Only Local Variable Fonts (`.woff2`) & OFL-1.1 Licensing:**
   - Bundle `NotoSans-Variable.woff2` and `NotoSansMono-Variable.woff2` locally under `src/renderer/src/assets/fonts/` and register their SIL OFL-1.1 licenses in `scripts/generate-third-party-licenses.mjs`. Never fetch fonts from external CDNs (`fonts.googleapis.com`).
8. **Typographic Legibility on Glass (`font-weight >= 400` & `tabular-nums`):**
   - Never use font weights below `400` on translucent surfaces. Always apply `tabular-nums` (`font-variant-numeric: tabular-nums`) to file sizes, dates, transfer speeds, port numbers, and resource metrics.
9. **No Glass Promo Toast:**
   - Glass is the default, so there is no discovery toast. The Companion first-run notice waits for the first successful connect plus a quiet moment (`App.vue`, `companion.noticeReady`) so it never stacks on legal consent or host-key prompts.
10. **Honor OS Accessibility Preferences:**
    - Always maintain `@media (prefers-reduced-transparency: reduce)` (`>= 0.98` opaque fallback, `backdrop-filter: none`) and `@media (prefers-reduced-motion: reduce)` alongside WCAG 2.2 AA contrast ratios (>= 4.5:1 normal text, >= 7:1 in content wells).
11. **Cause-and-Effect Motion & Zero Overshoot on State (`bounce: 0`):**
    - State transitions (switches, dock height, drawers, progress bars, live counters, tab indicators) must use critically damped curves (`bounce: 0` / `--ferry-motion-ease-spring`) so they never overshoot into a false state. Exits (`--ferry-motion-exit: 140ms`, or `--ferry-motion-instant: 100ms` for fast fades) are always faster than entrances (`120ms–210ms`), and `filter: blur()` must never be animated on elements with `backdrop-filter`.
12. **Interruptibility, Popup-Anchor Press Guard & Keyboard Instantaneity:**
    - Never block user input for an animation. Suppress `:active` `scale()` on triggers with `[aria-haspopup]`, `[data-state="open"]`, or `[aria-expanded="true"]` so floating popovers never measure a shrunken anchor rect. Pointer hover glides smoothly, while repeated keyboard arrow navigation (`ArrowUp`/`ArrowDown` in `FileList`, `CommandPalette`, menus) updates focus/selection immediately without spring lag.
13. **Concentric Corner Radii & Container-First Responsive Slots:**
    - Nested rounded corners obey `innerRadius = max(0px, outerRadius - padding)`. Use container queries (`@container` / `ResizeObserver`) rather than viewport-only media queries for resizable panes (`FilePane`, `BottomDock`), and wrap hover-only effects in `@media (hover: hover) and (pointer: fine)`.
14. **Shared-Anchor Continuity ("One Thing Travels"):**
    - Never use bare opacity cross-fades (`.fade`) on spatial, tab, view, or master-detail boundaries—overlapping two text surfaces creates a blurry "muddy middle." Restrict `.fade` strictly to non-spatial status dots, overlay backdrops, and `prefers-reduced-motion: reduce` fallbacks. For every navigation change, designate **one** anchor element (single traveling tab indicator, segmented pill, rail bar, or pointer-only FLIP icon badge) moving via GPU-composited `transform`/`translate`/`scale`/`clip-path`, keep replacement swaps directionally symmetric on one axis (`enter: +dx`, `leave: -dx`), set `pointer-events: none` on departing overlays, enforce strict `exit < enter` on every transition, never use `transition-all`, and always snap without animation on initial mount and container resize (see `docs/motion-system.md`).
15. **Edge-Anchored Collapse Controls & File Pane Header Order:**
    - A region that collapses toward a screen edge has its hide control in its own header as the outermost button on that edge's side, and its show control appears in the same screen spot once collapsed so the toggle stays under the pointer. Icons are always `i-lucide-panel-{left|right|bottom}-{close|open}`; chevrons are for sort and disclosure only, and `X` is only for dismissing transient things (tabs, overlays, search). Never animate `width`/`height` on these headers.
    - File pane header order (`FilePane.vue`, `FileToolbar.vue`):
      ```
      [hide-local*] [Back Forward Up Refresh] [path / breadcrumb, flex-1] [Upload|Download n] [Search] [Filter] | [New folder] [Bookmarks] [More]
      * local pane only
      ```
      The selection transfer is the single solid primary button, labelled at `@[460px]` and icon plus count below. In the compact header the breadcrumb takes row 1 and navigation plus actions share row 2.

---

## 4. Quick Token & Utility Cheat Sheet

| Utility Class / Token | Elevation Tier | Blur & Saturation | Alpha (Light / Dark) | Primary Usage |
| :--- | :--- | :--- | :--- | :--- |
| `.ferry-ambient-canvas` | Layer 0 Backdrop | None (Single subtle vertical wash) | `1.0` (Opaque Base) | Fixed backdrop behind `#app` in `App.vue` when `ui.glassUiEnabled` is `true`. |
| `--ferry-caption-bg` | Win11 Native Frame | None (DWM `COLORREF`) | `1.0` (`alpha === 255`) | Read by `resolveCaptionColorRef()` in `ui.store.ts` for seamless Win11 titlebar tinting. |
| `.ferry-glass-chrome` | Tier 1 Chrome | `blur(18px) saturate(180%)` | `0.68` / `0.62` | `SiteTabBar.vue`, `FileToolbar.vue`, `PathBreadcrumb.vue`, `BottomDock.vue` header. |
| `.ferry-glass-card` | Tier 2A Showcase Card | Elevated tint (no card blur) | `0.88` / `0.78` | `SessionManagerView.vue` cards (`Sites`, `Quick Connect`, reconnect banner, `SiteDetailsPanel.vue`). |
| `.ferry-glass-well` | Tier 2B Content Well | Container tint only | `0.90` / `0.78` | `FileList.vue`, `LogTailViewer.vue`, `TransferQueue.vue`, `ActivityPanel.vue`, `MonitorPanel.vue`. |
| `.ferry-glass-overlay` | Tier 3 Floating Overlay | `blur(24px) saturate(180%)` | `0.78` / `0.72` | `SettingsDialog.vue`, `CommandPalette.vue`, `HistoryDialog.vue`, popovers, context menus, toasts. |
| `--ferry-skeleton-*` | Loading Skeleton Shimmer | None (Gradient Shimmer) | `0.11–0.22` / `0.18–0.34` | High-contrast `<USkeleton>` shimmer inside Tier 2A/2B/3 glass containers (`FilePreviewDialog`, `FileList`, `EditorDialog`). |
| `ferry:ui:glassUi` | `localStorage` Key | — | Default on (only a stored `'false'` turns Glass off) | Persists `ui.glassUiEnabled` in `ui.store.ts`; the Settings switch is "Reduce transparency". |
| `ferry:ui:glassUiPromoDismissed` | `localStorage` Key | — | Legacy | No longer read by the UI (the promo toast was removed). |
| `ferry:ui:layoutPreset` | `localStorage` Key | — | `'workbench'` | Active layout preset (`'workbench'`, `'classic'`, or `'custom'`). |
| `ferry:ui:showActivityRail` | `localStorage` Key | — | `'true'` | Shows left `ActivityRail` + `BottomStatusBar` + Workbench `BottomDock` header (`false` = Classic 7-tab dock). |
| `ferry:ui:sitesSidebarEnabled` | `localStorage` Key | — | `'true'` | Hosts saved sites in `SitesSidebar` (`false` = full-page `SessionManagerView`). |
| `ferry:ui:sitesSidebarPinned` | `localStorage` Key | — | `'false'` | Keeps `SitesSidebar` open after connecting on Desktop (`>= 1024px`). |
| `ferry:ui:sitesSidebarWidth` | `localStorage` Key | — | `268` | Resizable `SitesSidebar` width clamped to `[220, 420]` px. |
| `ferry:ui:toolPlacement` | `localStorage` Key | — | `'bottom'` (falls back to `dockPosition`) | Tool panel placement (`'bottom'`, `'right'`, or `'full'`). |
| `ferry:ui:layoutPickerSeen` | `localStorage` Key | — | `'false'` | Gates one-time `LayoutPickerDialog` after `!needsLegalConsent`. |

---

## 5. Modern Workbench Shell & Responsive Breakpoints

- **Unified Parameterized Shell (`App.vue`):** `ActivityRail` (`48px`), `SitesSidebar` (`SitesListPanel` + resizer), `<main>` (`ConnectWorkspacePanel` / `SessionManagerView` / persistent `FilePane` + `BottomDock`), `BottomStatusBar` (`28px`), and `MobileBottomNav` (`56px`) share one continuous DOM tree so live preset/toggle switches and breakpoint crossings never unmount `BottomDock` or `TerminalView` (`xterm.js`).
- **Dual-Mode `BottomDock`:** In Workbench mode (`showActivityRail && !isCompact`), `BottomDock` collapses to `0px` (`v-show="!collapsed"`) and opens with a `32px` focused tool header (`Split Bottom` / `Split Right` / `Full View` / `Close`), while background drawers (`Transfers`, `Activity`, `Edits`) live in `BottomStatusBar`. In Classic mode (`!showActivityRail`), the 7-tab dock strip is preserved.
- **3 Responsive Breakpoints (`useViewportBreakpoint.ts`, `minWidth: 380px`):**
  - **Desktop (`>= 1024px`):** `ActivityRail` + collapsible/pinnable `SitesSidebar` + Dual-Pane (or Remote-only with `Show Local` button on Remote header) + `BottomDock` + `BottomStatusBar`.
  - **Tablet (`768px–1023px`):** `SitesSidebar` opens as a dismissible slide-over drawer when connected so `FilePane`s are never crushed.
  - **Compact (`< 768px`):** Unified `MobileBottomNav` (`Sites`, `Files`, `Terminal`, `Logs`, `More` sheet, `>= 44px` hit targets), `[Local | Remote]` single-pane switcher, full-height tool surface, floating `Transfers` pill, and bottom-centered `CompanionTrigger` notice banner.

### Motion & Interaction Tokens (`src/renderer/src/assets/main.css`)

| CSS Token | Value / Curve | Primary Role |
| :--- | :--- | :--- |
| `--ferry-motion-instant` | `100ms` | Immediate `:active` press scale, state snap, fast fade exits. |
| `--ferry-motion-fast` | `120ms` | Non-spatial opacity fades, hover tints, micro-feedback. |
| `--ferry-motion-exit` | `140ms` | Departing overlays, popovers, toasts, dock panels. |
| `--ferry-motion-standard` | `170ms` | Dock panel contents, tab underline indicators, inline form slides. |
| `--ferry-motion-panel` | `210ms` | `BottomDock` expand/collapse, `SiteDetailsPanel` slide-over, ambient mesh shift. |
| `--ferry-motion-considered` | `360ms` | Multi-stage reveals, checkmark draw, morph completion. |
| `--ferry-motion-spring` | `440ms` | Paired exclusively with `--ferry-motion-ease-spring`. |
| `--ferry-motion-ease-emphasized` | `cubic-bezier(0.16, 1, 0.3, 1)` | Panel entrances, active tab indicators, rising overlays. |
| `--ferry-motion-ease-standard` | `cubic-bezier(0.22, 1, 0.36, 1)` | Balanced general UI movement. |
| `--ferry-motion-ease-out` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | Content settling, ambient mesh transitions. |
| `--ferry-motion-ease-exit` | `cubic-bezier(0.7, 0, 0.84, 0)` | Fast exit acceleration for departing layers. |
| `--ferry-motion-ease-spring` | `linear(0, 0.0213, 0.0739, ... 1)` | Critically damped CSS spring (`bounce: 0`), zero state overshoot. |
