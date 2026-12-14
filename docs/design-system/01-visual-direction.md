# 01: Visual Direction & Philosophy (Ambient Inset Workbench)

- Parent entrypoint: [DESIGN.md](../../DESIGN.md)
- Related docs: [02: Styling and tokens](./02-styling-and-tokens.md) | [03: Typography system](./03-typography-system.md) | [04: Design patterns and rollout](./04-design-patterns-and-rollout.md) | [Motion system](../motion-system.md)

---

## 1. Why Ambient Inset Workbench

Developer utilities and SFTP/SSH clients usually fall into two flawed extremes:
1. **Rigid edge-to-edge grids:** Flat dark or gray boxes sliced by dense `1px` dividers (classic IDE / WinSCP chrome). Stacking 6 to 7 horizontal toolbars makes every region blend together and raises visual fatigue.
2. **Heavy Dribbble Glassmorphism ("AI slop"):** Low-opacity frosted cards (`backdrop-filter: blur(24px)`) floating over saturated neon radial orbs. That pattern looks loud in static previews, hurts legibility over 8 hours of file management and terminal use, and creates heavy WebView2 GPU compositing overhead.

Ferry v2 establishes its own signature design language, **Ambient Inset Workbench**, by fusing two complementary strengths:
- **Inset Modular Shell (Spatial Clarity):** A recessed outer tray holds distinct, rounded workspace panels separated by standard `8px` gutters, making every functional zone (Sites, Local, Remote, Terminal/Tools, Companion) immediately scannable at a glance.
- **GPU-Safe Prism Glass (Ferry Brand Signature):** Ferry pairs its static, accent-reactive prism wash in the outer tray (`in oklab`, attenuated via `--ferry-ambient-strength` for warm accents, zero hardcoded violet/neon) with tiered Layer 1 panel translucency (`0.76`/`0.82` Light, `0.74`/`0.80` Dark), flat `1px` hairline borders, subtle drop shadows, and a subtle `4.5%` rising ambient tint with **zero `backdrop-filter` blur** on main workspace surfaces.

---

## 2. Visual Benchmarks & Design DNA

Our direction synthesizes two visual benchmarks (covering both Dark and Light polarity) grounded in production desktop tools (**Linear**, **Arc Browser**, **Raycast**, **Zed**, and **Transmit 5**):

| Design pillar | Dark benchmark (Amana Braimah Terminal UI + Linear / Zed) | Light benchmark (Ronas IT SaaS Workspace + Raycast) | How Ferry adapts it |
| :--- | :--- | :--- | :--- |
| **1. Recessed Tray + Inset Panels** | Near-black outer shell (`#09090B`) framing 3 rounded charcoal panels (`#121316`, `10-12px` radius) with explicit `8px` gutters and whisper `1px` borders. | Soft neutral-gray canvas (`#EEEEEE`) framing crisp white panels (`#FFFFFF`, `12-16px` radius) separated by clean gutters and tonal contrast. | Outer tray (`8px` padding and gutters on Desktop, `6px` Tablet, `0px` Compact) frames `12px`-rounded panels (`Sites`, `Local`, `Remote`, `Tool`, `Companion`). Gutters double as drag-resize handles. |
| **2. Outer-Tray Navigation Chrome** | Top tab bar and bottom breadcrumb/status bar sit directly on the darker outer shell outside the 3 workspace panels. | Slim far-left icon rail sits directly on the outer shell, cleanly separate from the rounded sidebar panel beside it. | `SiteTabBar`, `ActivityRail`, and `BottomStatusBar` sit on Layer 0 (the outer tray) so navigation recedes naturally behind Layer 1 content panels. |
| **3. Tactile Pill Affordances** | Active workspace tab, search input (`Cmd+F`), segmented bottom switcher (`Files / Changes / Git`), and status pills use elevated rounded surfaces. | Active view (`Board`), active sidebar item (`Publications`), search bar, filters, and primary CTA (`+ Add Task`) use clear tactile capsules. | Active session tabs, global Search (`Ctrl+K`), segmented controls, and Bottom Tray status triggers (`Transfers`, `Activity`, `Edits`) use elevated pill/control surfaces instead of flat text links. |
| **4. Calm Neutral Majority + Selective Spotlight** | 95% layered charcoals; color appears only on folder identity, active running state, and completed edit indicators. | 95% monochromatic neutrals (`#1C1C1F`, `#EEEEEE`, `#F9F9F9`, `#FFFFFF`); mesh gradient appears only on the AI Assistant card and active dragged item. | Workspace panels stay calm and neutral with Ferry's subtle accent-derived ambient wash. Vivid accents are reserved for the primary CTA, active selection, environment dots (`Prod`/`Stage`), and the Companion panel. |
| **5. Prism Glass Without Blur Lag** | Pure matte charcoal avoids visual noise, though stark dark UIs can feel interchangeable. | Clean light canvas avoids muddiness, though flat gray can feel sterile. | Ferry's static, `oklab`-calibrated `.ferry-ambient-canvas` glows gently through the outer tray and `8px` gutters, illuminating `0.74-0.82`-alpha panels with a subtle rising ambient tint and zero `backdrop-filter` cost. |

---

## 3. Material Physics: Obsidian Ambient (Dark) & Porcelain Ambient (Light)

Light and dark themes use distinct optical physics so neither looks washed out or muddy:

| Material property | Light Mode: **Porcelain Ambient** | Dark Mode: **Obsidian Ambient** | Optical rationale |
| :--- | :--- | :--- | :--- |
| **Outer Tray Base (`--ferry-tray-base`)** | `#ECEEF2` | `#090A0D` | Cool studio gray in Light makes white panels pop without harsh borders; deep obsidian in Dark frames charcoal panels cleanly without pure-black halation on content. |
| **Windows 11 Titlebar (`--ferry-caption-bg`)** | `color-mix(in srgb, var(--ui-color-primary-500) 8%, #ECEEF2)` | `color-mix(in srgb, var(--ui-color-primary-500) 9%, #090A0D)` | 100% opaque (`alpha === 255`) so Windows DWM titlebar merges seamlessly into the Top Tray. |
| **Static Ambient Wash (`.ferry-ambient-canvas`)** | 3 soft `oklab` radial washes (`12-22% * --ferry-ambient-strength`) using primary + `--ferry-accent-analog` | 3 soft `oklab` radial washes (`11-22% * --ferry-ambient-strength`) using primary + `--ferry-accent-analog` | Analogous Prism atmosphere derived from the chosen accent while keeping idle GPU cost at 0%. |
| **Inset Panel Surface (1A / 1B)** | `0.76` (`.ferry-panel-soft`) / `0.82` (`.ferry-panel`) white | `0.74` (`.ferry-panel-soft`) / `0.80` (`.ferry-panel`) `#121419` | Tiered translucency locks text contrast at >= 7:1 (WCAG AAA) while letting the prism wash breathe through spacious tiles, with zero `backdrop-filter`. |
| **Inset Panel Perimeter & Rising Tint** | `rgba(15, 23, 42, 0.11)` + rising `4.5%` `--ferry-panel-sheen` | `rgba(255, 255, 255, 0.12)` + rising `4.5%` `--ferry-panel-sheen` | Clean flat `1px` hairline edge paired with subtle bottom-up ambient warmth (no 2.5D bevels or top-left glare). |
| **Inset Panel Elevation (`--ferry-panel-shadow`)** | `0 2px 6px -1px rgba(15, 23, 42, 0.06), 0 1px 2px rgba(15, 23, 42, 0.04)` | `0 4px 12px -2px rgba(0, 0, 0, 0.36), 0 1px 2px rgba(0, 0, 0, 0.28)` | Subtle lift in Light mode separates panels cleanly from the tray; grounded shadow in Dark mode. |
| **Recessed Inner Well (`--ferry-surface-recessed`)** | `rgba(236, 238, 242, 0.65)` | `rgba(10, 11, 15, 0.58)` | Creates clear inward depth for search fields, segmented control tracks, table header rows, and sparkline charts. |
| **Elevated Control (`--ferry-surface-elevated`)** | `rgba(255, 255, 255, 0.88)` | `rgba(34, 37, 45, 0.82)` | Lifts active session tabs, selected sidebar rows, and active pill buttons cleanly above their track. |
| **Floating Overlays (2-Tier)** | Dialogs `0.90` (over `blur(8px)` scrim) / Menus `0.95` + `blur(24px) saturate(180%)` | Dialogs `0.89` (over `blur(8px)` scrim) / Menus `0.94` + `blur(24px) saturate(180%)` | High-opacity frosted menus eliminate text bleed-through while modals keep deep frosted separation. |

---

## 4. The 3-Layer Surface Hierarchy

Every element in Ferry belongs to one of three clean architectural layers:

```mermaid
flowchart LR
    subgraph L0["Layer 0: Recessed Ambient Tray"]
        A0[".ferry-ambient-canvas<br/>(Static Low-Chroma Accent Wash)"]
        A1["SiteTabBar (Top Tray)"]
        A2["ActivityRail (Left Tray Edge)"]
        A3["BottomStatusBar (Bottom Tray)"]
        A4["8px Panel Gutters / Resize Zones"]
    end

    subgraph L1["Layer 1: Inset Modular Panels (Zero Blur)"]
        B1["SitesSidebar Tile"]
        B2["ConnectWorkspacePanel Tile"]
        B3["FilePane Tiles (Local & Remote)"]
        B4["BottomDock Tool Tiles (Terminal, Logs, Monitor, Tunnels, Transfers)"]
        B5["CompanionPanel Tile (Selective Spotlight)"]
    end

    subgraph L2["Layer 2: Floating Overlays (Frosted Blur 24px)"]
        C1["SettingsDialog, HistoryDialog, ShortcutsDialog, EditorDialog"]
        C2["CommandPalette, Popovers, Context Menus, Toasts"]
    end

    L0 --> L1
    L1 --> L2
```

### Layer responsibilities
1. **Layer 0 (Recessed Ambient Tray):** Owns the static ambient backdrop, outer window framing, top session tabs, far-left rail, bottom status strip, and the `8px` gutters separating workspace tiles. Never hosts dense data tables.
2. **Layer 1 (Inset Modular Panels):** Owns all primary user work. Each tile is a rounded `12px` container (`.ferry-panel` / `.ferry-panel-soft`, `--ferry-panel-border`, `--ferry-panel-sheen`, `--ferry-panel-shadow`) with zero `backdrop-filter`. Inside a tile, use `--ferry-surface-recessed` for inputs/tracks/sub-blocks and `--ferry-surface-elevated` for active selections; never nest a second full floating card inside a Layer 1 tile.
3. **Layer 2 (Floating Overlays):** Owns transient, `<body>`-teleported surfaces (`[role="dialog"]`, popovers, menus, `CommandPalette`, toasts). Uses `blur(24px) saturate(180%)` and deep ambient shadow; drops `backdrop-filter` automatically when a menu opens over an already-open dialog or when "Reduce transparency" is active.

---

## 5. Chrome Restraint & Signature Identity

To prevent chrome bloat and keep Ferry unmistakably distinct:
- **Three vertical zones, never seven:** Place session navigation on the Top Tray, merge each panel's controls into a single header row inside its Layer 1 tile, and place background drawers (`Transfers`, `Activity`, `Edits`) and quick layout controls as compact pills on the Bottom Tray.
- **Unified Home and Workspace:** Disconnected tabs render inside the same Ambient Tray (`SitesSidebar` tile on the left + `ConnectWorkspacePanel` tile in the center) so connecting feels like a smooth spatial transition rather than switching between two different apps.
- **Selective Spotlight for Companion:** Companion keeps its recognizable subtle orb/accent identity inside its own panel and trigger, while keeping file panes, terminal, and monitor completely free of decorative AI gradients or amber warning badges.
- **Compatibility with Legacy Classic:** Users who opt into the legacy Classic layout in Settings still benefit from Ferry's unified typography, contrast rules, and semantic colors, while all new design craft centers on **Ambient Inset Workbench**.
