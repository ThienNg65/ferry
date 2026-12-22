# Ferry Design System & UI Architecture (`DESIGN.md`)

> **Authoritative UI entrypoint for engineers and AI agents:** Read this file before designing or modifying any Vue component, layout shell, CSS token, typography rule, motion curve, or appearance setting in Ferry.
>
> **Architecture status (v2 Prism Glass Active):** Ferry's renderer implements the **Ambient Inset Workbench** design system with **Prism Glass** materiality when `Reduce transparency` is off (Layer 0 static prism wash, Layer 1 zero-blur translucent Inset Panels with flat `1px` hairline borders, subtle rising ambient tint, and `8px` resize gutters, Layer 2 `24px` frosted overlays). Toggling `Reduce transparency` (`!ui.glassUiEnabled`) switches seamlessly to crisp matte opaque surfaces.

---

## 1. Overview & Design North Star

Ferry is a lightweight, high-precision SFTP, SSH, and live remote log-tailing desktop client built on **Neutralinojs (`WebView2`)**, **Vue 3.5**, **Nuxt UI v4.9**, and **Tailwind CSS v4.0**.

Ferry has **one signature design language**, **Ambient Inset Workbench**, designed to give Ferry a calm, tactile, unmistakable brand identity while keeping GPU usage low on long daily sessions:

1. **Spatial Philosophy (Inset Modular Shell):** Inspired by modern tactile desktop craft (Linear, Arc, Raycast, Zed, and the Ronas IT light workspace + Amana Braimah dark terminal layout patterns), Ferry separates its window into a recessed **Outer Ambient Tray** (Layer 0) holding distinct, rounded **Inset Workspace Panels** (Layer 1) separated by standard `8px` gutters. Navigation chrome (top tab strip, far-left activity rail, bottom status strip) rests quietly on the outer tray so content panels stand out cleanly without dense edge-to-edge 1px divider walls.
2. **Materiality Philosophy (GPU-Safe Prism Glass):** Ferry preserves its signature **Static Ambient Canvas** (`.ferry-ambient-canvas`), an accent-reactive prism atmospheric wash (`color-mix(in oklab, ...)` with warm-accent attenuation via `--ferry-ambient-strength`, zero hardcoded violet/neon). Instead of heavy full-screen `backdrop-filter: blur()`, Layer 1 workspace panels achieve clean flat-edged glass depth via tiered translucency (`0.76`/`0.82` Light, `0.74`/`0.80` Dark), `1px` hairline perimeter borders, subtle drop shadows (`--ferry-panel-shadow`), and a subtle rising ambient tint (`--ferry-panel-sheen`) with **zero blur compositing cost** on scrolling lists and terminals, while reserving `backdrop-filter: blur(24px) saturate(180%)` strictly for transient Layer 2 floating overlays.
3. **Dual-Theme Parity:**
   - **Dark Mode ("Obsidian Ambient"):** Deep charcoal-obsidian outer tray (`#090A0D`), translucent smoked-obsidian inset panels (`rgba(18, 20, 25, 0.74)` Layer 1A / `0.80` Layer 1B), crisp `1px` hairline border (`rgba(255, 255, 255, 0.12)`), and restrained semantic accents.
   - **Light Mode ("Porcelain Ambient"):** Cool studio-gray outer tray (`#ECEEF2`), luminous frosted-white inset panels (`rgba(255, 255, 255, 0.76)` Layer 1A / `0.82` Layer 1B), crisp outer hairline (`rgba(15, 23, 42, 0.11)`), and high-contrast ink (`#18181B`) for zero glare.
4. **Motion & Interaction Philosophy:** Adapted from **[Arc UI (`uiarc.dev`)](https://uiarc.dev/docs/introduction)** with critically damped springs (`bounce: 0`), strict `exit < enter` timing, shared-anchor continuity ("one thing travels"), concentric surface geometry, container-first responsive slots (`@container` / `ResizeObserver`), and pointer/keyboard modality discipline.
5. **Typography:** **Noto Sans Variable** (UI & Display) paired with **Noto Sans Mono Variable** (Monospace), bundled locally offline under SIL OFL-1.1.
6. **Flexible Workspace Controls & Compatibility Modes:**
   - **First-run default (v2):** Ferry opens straight into **Ambient Inset Workbench** with no blocking `LayoutPickerDialog` wizard. Users toggle practical workspace options anytime (1 click on the Bottom Tray or in Settings): Dual-Pane (`Local + Remote`) vs Remote-only, Sites Sidebar (`Auto` / `Pinned`), and Tool Panel placement (`Bottom` / `Right` / `Full View`).
   - **Reduce Transparency:** Toggling "Reduce transparency" (or OS `prefers-reduced-transparency: reduce`) raises Layer 1 and Layer 2 surfaces to opaque and disables Layer 2 blur while preserving identical tokens, geometry, spacing, and typography.
   - **Legacy Classic Layout (Compatibility Fallback):** Kept in Settings as an optional secondary preset (no left rail, full-page Sites picker, 7-tab bottom dock) for users transitioning from WinSCP-style layouts. Classic shares Ferry's core color, contrast, and typography tokens, but does not govern new UI architecture.

---

## 2. Documentation Map (When to Read Which Document)

Load the targeted sub-document matching your task rather than guessing tokens, radii, or component rules:

| Document | Scope & Contents | Read This When... |
| :--- | :--- | :--- |
| **[01 - Visual Direction & Philosophy](docs/design-system/01-visual-direction.md)** | Ambient Inset Workbench philosophy, Amana Braimah (Dark) + Ronas IT (Light) + Linear/Arc/Zed benchmarks, Obsidian Ambient vs Porcelain Ambient surface physics, GPU-safe subtle translucency, 3-layer hierarchy, and Selective Spotlight accent discipline. | Designing new views, choosing surface layers, adjusting Light/Dark balance, or reviewing visual fidelity. |
| **[02 - Styling, CSS Tokens & Recipes](docs/design-system/02-styling-and-tokens.md)** | Canonical CSS custom properties (`--ferry-tray-*`, `--ferry-panel-*`, `--ferry-surface-*`, `--ferry-gutter`, `--ferry-caption-bg`, `--ferry-motion-*`), 4px/8px spacing scale, 3-step concentric radii, button role map, state-to-color map, icon scale, Nuxt UI v4 portal overrides, WCAG 2.2 AA/AAA contrast, and reduced-transparency fallbacks. | Editing `src/renderer/src/assets/main.css`, defining tokens, styling controls/tables/overlays, or verifying contrast. |
| **[03 - Modern Typography System](docs/design-system/03-typography-system.md)** | Offline `Noto Sans Variable` + `Noto Sans Mono Variable` setup, role-based type scale (`15px` title to `10px` micro-badges), optical weight cap (`400`/`500`/`600`), `tabular-nums`, sentence case, `text-wrap`, Terminal viewport rhythm, and OFL-1.1 license compliance. | Touching fonts, sizes, weight hierarchy, sublines, numeric columns (`FileRow`, `TransferQueue`, `MonitorPanel`), or terminal appearance. |
| **[04 - Design Patterns & Rollout Spec](docs/design-system/04-design-patterns-and-rollout.md)** | Component-by-component mapping (`App.vue`, `SiteTabBar`, `ActivityRail`, `SitesSidebar`, `ConnectWorkspacePanel`, `FilePane`, `BottomDock`, `BottomStatusBar`, `MonitorPanel`, `TerminalView`, `CompanionPanel`, `MobileBottomNav`), virtualized list and `xterm.js` guardrails, `@container` breakpoints, input modality, and phased v2 rollout plan. | Modifying Vue shell/feature components, resizable panel gutters, responsive breakpoints, or executing v2 migration phases. |
| **[05 - App Icon](docs/design-system/05-app-icon.md)** | Ferry vessel and wake geometry, editable vector layers, and platform exports. | Reviewing or updating the Ferry app icon. |
| **[Motion System](docs/motion-system.md)** | Cause-and-effect motion principles, `bounce: 0` discipline, Golden Rule #14 ("One Thing Travels"), transition decision matrix, duration/easing/`linear()` spring tokens, programmatic WAAPI helpers, and `prefers-reduced-motion` rules. | Adding or modifying transitions, traveling indicators, dock/drawer animations, destructive double-click guards, or overlay entrances/exits. |

---

## 3. Golden Rules & Non-Negotiable Guardrails

1. **One Unified Surface System (Zero Dual Visual Systems):**
   - Light (`Porcelain Ambient`), Dark (`Obsidian Ambient`), and `Reduce transparency` share one token family, one spacing grid, one radius scale, one type scale, and one button role map. Never fork a separate visual system for opaque or Classic modes.
2. **GPU-Safe Prism Glass (Zero `backdrop-filter` on Workspace Panes):**
   - `.ferry-ambient-canvas` is strictly static at rest (updating only on `theme` or `accentColor` changes, never infinite `@keyframes`).
   - Layer 1 Inset Panels (`Sites`, `Connect`, `Companion` split on `.ferry-panel-soft` at `0.76`/`0.74` alpha, and `Local`, `Remote`, `Terminal`, `Log Tail`, `Monitor`, `Tunnels` on `.ferry-panel` at `0.82`/`0.80` alpha) achieve flat-edged Prism Glass depth over the static ambient canvas via subtle rising ambient tint (`--ferry-panel-sheen`) and soft drop shadows with **zero `backdrop-filter`**.
   - Reserve `backdrop-filter: blur(24px) saturate(180%)` strictly for transient Layer 2 floating overlays (`CommandPalette`, modals, popovers, context menus). Never nest `backdrop-filter` inside another `backdrop-filter` (nested menus over open dialogs use an opaque surface, and splitters drop blur via `data-resizing` while dragging).
3. **Standard Modern Spacing & Gutter Discipline (`4px/8px` Scale):**
   - Follow the standard `4px/8px` scale (`4, 8, 12, 16, 24, 32px`) with zero arbitrary spacing values.
   - Outer tray padding and inter-panel gutters are `8px` (`p-2` / `gap-2`) on Desktop (`>= 1024px`), `6px` on Tablet (`768px-1023px`), and `0px` full-bleed on Compact (`< 768px`). Inter-panel gutters serve directly as pointer/keyboard drag-resize zones with a centered `2px` pill indicator on hover/drag.
4. **Concentric Corner Radii & 3-Step Radius Scale:**
   - Use strictly three container/control radius steps plus `rounded-full`: `--ferry-radius-panel` (`12px`), `--ferry-radius-control` (`8px`), `--ferry-radius-micro` (`6px`), and `rounded-full` strictly for status dots, count badges, and search/status capsules.
   - Nested rounded corners obey `innerRadius = max(0px, outerRadius - padding)`.
5. **Chrome Budget (Max 3 Vertical Tiers):**
   - Keep the connected workspace to three clean vertical zones: (1) Top Tray on Layer 0, (2) Modular Inset Panel Row on Layer 1, and (3) Bottom Tray on Layer 0.
   - Every File Pane uses one synchronized header row; every open Tool Panel merges dock title and tool controls into a single `36px` panel header. Never stack redundant sub-toolbars or duplicate host/action controls across bars.
6. **Zero Per-Row Blur & 60fps Virtualized Lists (`FileRow`, `TransferQueue`, `LogTailViewer`, `ProcessTable`):**
   - Never apply `backdrop-filter`, `filter`, or `box-shadow` to virtualized rows.
   - Never animate layout properties (`width`, `height`) on panels holding virtualized lists, `ResizeObserver`, or terminals; use composited `transform`/`opacity` or update layout in 1 frame.
7. **Never Unmount `TerminalView.vue` or Break WebGL (`xterm.js`):**
   - Theme switches, transparency toggles, layout changes, and breakpoint crossings must never re-key or unmount `BottomDock.vue` or `TerminalView.vue` (preserve the single `v-show` DOM tree in `App.vue`).
   - Keep `.xterm` free of `backdrop-filter` and give the terminal viewport `12px-16px` internal padding inside its rounded panel so text never hugs panel borders.
8. **Opaque `--ferry-caption-bg` for Windows 11 Native Titlebar Sync:**
   - `resolveCaptionColorRef()` in `ui.store.ts` requires a 100% opaque color (`alpha === 255`) to sync the Windows 11 DWM titlebar (`INVOKE_CHANNELS.windowSyncTheme`). Always resolve `--ferry-caption-bg` (matching `--ferry-tray-base` tinted by 4% to 6% `--ui-color-primary-500`) and re-run `applyTheme()` when theme, transparency, or accent changes.
9. **Offline-Only Local Variable Fonts & Typographic Discipline:**
   - Bundle `NotoSans-Variable.woff2` and `NotoSansMono-Variable.woff2` locally under `src/renderer/src/assets/fonts/` and register their SIL OFL-1.1 licenses in `scripts/generate-third-party-licenses.mjs`. Never fetch external fonts.
   - Enforce `font-weight >= 400` (cap at `600` in dense workspace views to prevent dark-mode halation), `tabular-nums` on all numeric/live data, compact counts via `formatCount` (exact value in `title`), sentence case (uppercase only for `10px` `PROD`/`STAGE`/`SFTP` pills), and subline style `text-meta text-toned` (`12px`).
10. **Color Semantics, Selective Spotlight & WCAG 2.2 AA/AAA:**
    - Keep 90% of the workspace calm neutral + subtle ambient wash. Reserve solid `--ui-primary` fills for one primary CTA per surface, active selections, progress, and focus rings.
    - Keep gradient spotlighting strictly inside Companion and transient focus accents; never place high-chroma multi-hue neon blobs behind data panes.
    - Enforce one state-to-color map (running = `primary`, done = `success`, failed = `error`, cancelled/skipped = `neutral`, attention = `warning`). Use `text-neutral-950` on solid `bg-warning` and `bg-error` fills (never `text-inverted`), and style AI actions as neutral ghost with a `text-primary` sparkles icon (never amber).
    - Meet WCAG 2.2 AA (>= 4.5:1) across all text and AAA (>= 7:1) inside Layer 1 data panels.
11. **Accessibility Preferences, Modality & Delayed Loading:**
    - Honor `@media (prefers-reduced-transparency: reduce)` and `@media (prefers-reduced-motion: reduce)`.
    - Keep the global keyboard focus ring (`outline: 2px solid var(--ui-primary); outline-offset: 2px`) inside `@layer base :where(...)` so utility classes win cleanly; use `outline-offset: -2px` inside `overflow-hidden` bars.
    - Wrap hover-only styles in `@media (hover: hover) and (pointer: fine)`.
    - Delay loading bars, skeletons, and busy dots with CSS `.ferry-delayed-reveal` (`150ms`) instead of JS timers, and use `invokeQuiet` for background SWR/hover prefetch calls.
12. **Cause-and-Effect Motion & Zero Overshoot on State (`bounce: 0`):**
    - State transitions use critically damped springs (`--ferry-motion-ease-spring`, `bounce: 0`). Exits (`140ms`, or `100ms` for fast fades) are strictly faster than entrances (`120ms-210ms`). Never animate `filter: blur()`.
13. **Interruptibility, Popup-Anchor Press Guard & Keyboard Instantaneity:**
    - Never block user input for an animation. Suppress `:active` `scale()` on triggers with `[aria-haspopup]`, `[data-state="open"]`, or `[aria-expanded="true"]`. Repeated keyboard arrow navigation (`ArrowUp`/`ArrowDown`) updates focus/selection immediately with zero spring lag.
14. **Shared-Anchor Continuity ("One Thing Travels"):**
    - Never use bare opacity cross-fades (`.fade`) on spatial, tab, view, or master-detail boundaries. Restrict `.fade` strictly to non-spatial status dots, overlay backdrops, and `prefers-reduced-motion` fallbacks.
    - Designate one anchor element per navigation switch (`useTravelingIndicator` or pointer-only FLIP) via GPU-composited `transform`/`translate`/`scale`/`clip-path`, keep replacement swaps symmetric on one axis (`+dx`/`-dx`), set `pointer-events: none` on departing overlays, never use `transition-all`, and snap without animation on initial mount and resize (see [Motion System](docs/motion-system.md)).
15. **Edge-Anchored Collapse & Synchronized File Pane Header Order:**
    - Hide controls use `panel-{left|right|bottom}-close` as the outermost button on the collapsing edge, and the show control sits in the exact same screen spot.
    - `FilePane.vue` headers follow the strict order `[Hide Local (local only)] [Back, Forward, Up, Refresh] [PathBreadcrumb] [FileToolbar]` (actions only; selection transfer CTA is primary, solid in the active pane and soft in the other, labelled from `@[460px]`). Both Local and Remote headers share a single synchronized compact state so their column headers always align horizontally.

---

## 4. Quick Reference Cheat Sheet

### 4.1 Surface Layer Tokens (`src/renderer/src/assets/main.css`)

| Layer / Token | Light ("Porcelain Ambient") | Dark ("Obsidian Ambient") | Blur | Primary Consumers |
| :--- | :--- | :--- | :--- | :--- |
| Layer 0: `--ferry-tray-base` | `#ECEEF2` | `#090A0D` | None | Outer shell floor behind `.ferry-ambient-canvas`, Top Tray, Activity Rail, Bottom Tray, `8px` gutters. |
| Win11 DWM: `--ferry-caption-bg` | `color-mix(in srgb, var(--ui-color-primary-500) 8%, #ECEEF2)` | `color-mix(in srgb, var(--ui-color-primary-500) 9%, #090A0D)` | None (`alpha === 255`) | `resolveCaptionColorRef()` in `ui.store.ts` for seamless Windows 11 titlebar blending. |
| Layer 1A: `--ferry-panel-glass-bg` | `rgba(255, 255, 255, 0.76)` | `rgba(18, 20, 25, 0.74)` | **None (0 GPU blur)** | Spacious Inset Panels (`.ferry-panel-soft`): `SitesSidebar`, `ConnectWorkspacePanel`, `CompanionPanel` (split). |
| Layer 1B: `--ferry-panel-bg` | `rgba(255, 255, 255, 0.82)` | `rgba(18, 20, 25, 0.80)` | **None (0 GPU blur)** | High-density Inset Panels (`.ferry-panel`): `FilePane` (Local/Remote), `BottomDock` tool panels. |
| Layer 1 Border: `--ferry-panel-border` | `rgba(15, 23, 42, 0.11)` | `rgba(255, 255, 255, 0.12)` | None | `1px` perimeter hairline on all Inset Panels (paired with `--ferry-panel-bevel` + `--ferry-panel-specular` + `--ferry-panel-sheen` rising tint). |
| Inner Recessed: `--ferry-surface-recessed` | `rgba(236, 238, 242, 0.65)` | `rgba(10, 11, 15, 0.58)` | None | Search inputs, segmented control tracks, table header bands, sparkline wells. |
| Inner Elevated: `--ferry-surface-elevated` | `rgba(255, 255, 255, 0.88)` | `rgba(34, 37, 45, 0.82)` | None | Active session tab pills, active segmented pills, active sidebar items. |
| Layer 2 Dialogs: `--ferry-overlay-bg` | `rgba(255, 255, 255, 0.90)` | `rgba(20, 23, 31, 0.89)` | `blur(24px) saturate(180%)` | Teleported modals (`SettingsDialog`, `CommandPalette`, `HistoryDialog`) over `blur(8px)` scrim. |
| Layer 2 Menus: `--ferry-glass-menu-bg` | `rgba(255, 255, 255, 0.95)` | `rgba(20, 23, 31, 0.94)` | `blur(24px) saturate(180%)` | Popovers, context menus, listboxes, toasts (high-opacity frosted glass to prevent text bleed-through). |

### 4.2 Spacing, Radius, Icon & Button Scales

- **Spacing (`4px/8px` grid):** `4px` tight icon-label coupling, `8px` outer tray padding and panel gutters (`6px` Tablet, `0px` Compact), `12px` dense panel padding, `16px` spacious panel and terminal viewport padding.
- **Radius (3 steps + pill):** `--ferry-radius-panel: 12px`, `--ferry-radius-control: 8px`, `--ferry-radius-micro: 6px`, `rounded-full` for dots, badges, and search/status capsules.
- **Icons:** `size-3.5` (`14px`) inline with text, `size-4` (`16px`) toolbar/header buttons, `size-4.5` (`18px`) Activity Rail, `size-8` (`32px`) empty states.
- **Buttons:** Primary = solid `primary` (1 per surface), Secondary = `outline neutral`, Toolbar/tertiary = `ghost neutral`, Destructive = `error`, Toggled-on = `soft`, AI action = `ghost neutral` + `text-primary` sparkles (`subtle` retired for buttons).

### 4.3 Responsive Breakpoints (`useViewportBreakpoint.ts`, `minWidth: 380px`)

- **Desktop (`>= 1024px`):** Outer Tray (`8px` padding/gutters) + Top Tray (`SiteTabBar`) + far-left `ActivityRail` (`44px-48px`) + collapsible/pinnable `SitesSidebar` tile + Dual-Pane (`Local` + `Remote` sibling tiles) or Remote-only tile + optional Tool tile (`Bottom` / `Right` / `Full View`) + Bottom Tray (`BottomStatusBar`, `28px-32px`).
- **Tablet (`768px-1023px`):** `6px` gutters; `SitesSidebar` opens as a dismissible slide-over panel when connected so File Panes are never crushed.
- **Compact (`< 768px`):** `0px` full-bleed panels, compact session switcher, unified `MobileBottomNav` (`56px`, `>= 44px` hit targets: `Sites`, `Files`, `Terminal`, `Logs`, `More` sheet), `[Local | Remote]` single-pane switcher, and full-height tool surfaces.

### 4.4 Motion Tokens (`src/renderer/src/assets/main.css`)

| CSS Token | Value / Curve | Primary Role |
| :--- | :--- | :--- |
| `--ferry-motion-instant` | `100ms` | `:active` press scale, state snap, fast fade exits. |
| `--ferry-motion-fast` | `120ms` | Non-spatial opacity fades, hover tints, micro-feedback. |
| `--ferry-motion-exit` | `140ms` | Departing overlays, popovers, toasts, dock panels. |
| `--ferry-motion-standard` | `170ms` | Panel content swaps, active indicators, inline form slides. |
| `--ferry-motion-panel` | `210ms` | Dock/sidebar expand and collapse, ambient wash transitions. |
| `--ferry-motion-considered` | `360ms` | Multi-stage reveals, checkmark draw. |
| `--ferry-motion-spring` | `440ms` | Paired exclusively with `--ferry-motion-ease-spring`. |
| `--ferry-motion-ease-emphasized` | `cubic-bezier(0.16, 1, 0.3, 1)` | Panel entrances, active indicators, rising overlays. |
| `--ferry-motion-ease-standard` | `cubic-bezier(0.22, 1, 0.36, 1)` | Balanced general UI movement. |
| `--ferry-motion-ease-out` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | Content settling, ambient wash transitions. |
| `--ferry-motion-ease-exit` | `cubic-bezier(0.7, 0, 0.84, 0)` | Fast exit acceleration for departing layers. |
| `--ferry-motion-ease-spring` | `linear(0, 0.0213, 0.0739, ... 1)` | Critically damped CSS spring (`bounce: 0`), zero state overshoot. |
