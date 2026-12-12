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
- **GPU-Safe Subtle Ambient (Ferry Brand Signature):** Ferry keeps its beloved static, accent-reactive ambient atmosphere in the outer tray and lets panels pick up a whisper of that hue via clean high-opacity alpha (`0.88` to `0.90`) with **zero `backdrop-filter` blur** on main workspace surfaces.

---

## 2. Visual Benchmarks & Design DNA

Our direction synthesizes two visual benchmarks (covering both Dark and Light polarity) grounded in production desktop tools (**Linear**, **Arc Browser**, **Raycast**, **Zed**, and **Transmit 5**):

| Design pillar | Dark benchmark (Amana Braimah Terminal UI + Linear / Zed) | Light benchmark (Ronas IT SaaS Workspace + Raycast) | How Ferry adapts it |
| :--- | :--- | :--- | :--- |
| **1. Recessed Tray + Inset Panels** | Near-black outer shell (`#09090B`) framing 3 rounded charcoal panels (`#121316`, `10-12px` radius) with explicit `8px` gutters and whisper `1px` borders. | Soft neutral-gray canvas (`#EEEEEE`) framing crisp white panels (`#FFFFFF`, `12-16px` radius) separated by clean gutters and tonal contrast. | Outer tray (`8px` padding and gutters on Desktop, `6px` Tablet, `0px` Compact) frames `12px`-rounded panels (`Sites`, `Local`, `Remote`, `Tool`, `Companion`). Gutters double as drag-resize handles. |
| **2. Outer-Tray Navigation Chrome** | Top tab bar and bottom breadcrumb/status bar sit directly on the darker outer shell outside the 3 workspace panels. | Slim far-left icon rail sits directly on the outer shell, cleanly separate from the rounded sidebar panel beside it. | `SiteTabBar`, `ActivityRail`, and `BottomStatusBar` sit on Layer 0 (the outer tray) so navigation recedes naturally behind Layer 1 content panels. |
| **3. Tactile Pill Affordances** | Active workspace tab, search input (`Cmd+F`), segmented bottom switcher (`Files / Changes / Git`), and status pills use elevated rounded surfaces. | Active view (`Board`), active sidebar item (`Publications`), search bar, filters, and primary CTA (`+ Add Task`) use clear tactile capsules. | Active session tabs, global Search (`Ctrl+K`), segmented controls, and Bottom Tray status triggers (`Transfers`, `Activity`, `Edits`) use elevated pill/control surfaces instead of flat text links. |
| **4. Calm Neutral Majority + Selective Spotlight** | 95% layered charcoals; color appears only on folder identity, active running state, and completed edit indicators. | 95% monochromatic neutrals (`#1C1C1F`, `#EEEEEE`, `#F9F9F9`, `#FFFFFF`); mesh gradient appears only on the AI Assistant card and active dragged item. | Workspace panels stay calm and neutral with Ferry's subtle accent-derived ambient wash. Vivid accents are reserved for the primary CTA, active selection, environment dots (`Prod`/`Stage`), and the Companion panel. |
| **5. Subtle Ambient Without Blur Lag** | Pure matte charcoal avoids visual noise, though stark dark UIs can feel interchangeable. | Clean light canvas avoids muddiness, though flat gray can feel sterile. | Ferry's static, low-chroma `.ferry-ambient-canvas` glows gently through the outer tray and `8px` gutters, tinting `0.88-0.90`-alpha panels softly with zero `backdrop-filter` cost. |

---

## 3. Material Physics: Obsidian Ambient (Dark) & Porcelain Ambient (Light)

Light and dark themes use distinct optical physics so neither looks washed out or muddy:

| Material property | Light Mode: **Porcelain Ambient** | Dark Mode: **Obsidian Ambient** | Optical rationale |
| :--- | :--- | :--- | :--- |
| **Outer Tray Base (`--ferry-tray-base`)** | `#ECEEF2` | `#090A0D` | Cool studio gray in Light makes white panels pop without harsh borders; deep obsidian in Dark frames charcoal panels cleanly without pure-black halation on content. |
| **Windows 11 Titlebar (`--ferry-caption-bg`)** | `color-mix(in srgb, var(--ui-color-primary-500) 5%, #ECEEF2)` | `color-mix(in srgb, var(--ui-color-primary-500) 6%, #090A0D)` | 100% opaque (`alpha === 255`) so Windows DWM titlebar merges seamlessly into the Top Tray. |
| **Static Ambient Wash (`.ferry-ambient-canvas`)** | 2-3 soft radial washes (`12-16%` opacity) derived strictly from `--ui-color-primary-*` | 2-3 soft radial washes (`14-18%` opacity) derived strictly from `--ui-color-primary-*` | Preserves Ferry's signature accent-reactive atmosphere while eliminating fixed violet/neon blobs and keeping idle GPU cost at 0%. |
| **Inset Panel Surface (`--ferry-panel-bg`)** | `rgba(255, 255, 255, 0.90)` | `rgba(18, 20, 25, 0.88)` | High enough opacity to lock text contrast at >= 7:1 (WCAG AAA) while letting a subtle hint of the static ambient gradient warm the surface, with zero `backdrop-filter`. |
| **Inset Panel Perimeter (`--ferry-panel-border`)** | `rgba(15, 23, 42, 0.07)` | `rgba(255, 255, 255, 0.07)` | Crisp `1px` edge definition without visual cage lines. |
| **Inset Panel Elevation (`--ferry-panel-shadow`)** | `0 1px 3px rgba(15, 23, 42, 0.05), 0 1px 1px rgba(15, 23, 42, 0.03)` | `0 1px 2px rgba(0, 0, 0, 0.32)` | Subtle lift in Light mode separates white panels cleanly from the tray; restrained anchor shadow in Dark mode keeps surfaces grounded. |
| **Recessed Inner Well (`--ferry-surface-recessed`)** | `rgba(236, 238, 242, 0.72)` | `rgba(10, 11, 15, 0.65)` | Creates clear inward depth for search fields, segmented control tracks, table header rows, and sparkline charts. |
| **Elevated Control (`--ferry-surface-elevated`)** | `#FFFFFF` (with hairline border + xs shadow) | `rgba(34, 37, 45, 0.92)` | Lifts active session tabs, selected sidebar rows, and active pill buttons cleanly above their track. |
| **Floating Overlay (`--ferry-overlay-bg`)** | `rgba(255, 255, 255, 0.92)` + `blur(16px)` | `rgba(20, 22, 28, 0.92)` + `blur(16px)` | Transient dialogs, Command Palette, popovers, and context menus get soft separation above workspace panels without heavy GPU blur cost. |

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

    subgraph L2["Layer 2: Floating Overlays (Light Blur 16px)"]
        C1["SettingsDialog, HistoryDialog, ShortcutsDialog, EditorDialog"]
        C2["CommandPalette, Popovers, Context Menus, Toasts"]
    end

    L0 --> L1
    L1 --> L2
```

### Layer responsibilities
1. **Layer 0 (Recessed Ambient Tray):** Owns the static ambient backdrop, outer window framing, top session tabs, far-left rail, bottom status strip, and the `8px` gutters separating workspace tiles. Never hosts dense data tables.
2. **Layer 1 (Inset Modular Panels):** Owns all primary user work. Each tile is a rounded `12px` container (`--ferry-panel-bg`, `--ferry-panel-border`, `--ferry-panel-shadow`) with zero `backdrop-filter`. Inside a tile, use `--ferry-surface-recessed` for inputs/tracks/sub-blocks and `--ferry-surface-elevated` for active selections; never nest a second full floating card inside a Layer 1 tile.
3. **Layer 2 (Floating Overlays):** Owns transient, `<body>`-teleported surfaces (`[role="dialog"]`, popovers, menus, `CommandPalette`, toasts). Uses controlled `blur(16px)` and deep ambient shadow; drops `backdrop-filter` automatically when a menu opens over an already-open dialog or when "Reduce transparency" is active.

---

## 5. Chrome Restraint & Signature Identity

To prevent chrome bloat and keep Ferry unmistakably distinct:
- **Three vertical zones, never seven:** Place session navigation on the Top Tray, merge each panel's controls into a single header row inside its Layer 1 tile, and place background drawers (`Transfers`, `Activity`, `Edits`) and quick layout controls as compact pills on the Bottom Tray.
- **Unified Home and Workspace:** Disconnected tabs render inside the same Ambient Tray (`SitesSidebar` tile on the left + `ConnectWorkspacePanel` tile in the center) so connecting feels like a smooth spatial transition rather than switching between two different apps.
- **Selective Spotlight for Companion:** Companion keeps its recognizable subtle orb/accent identity inside its own panel and trigger, while keeping file panes, terminal, and monitor completely free of decorative AI gradients or amber warning badges.
- **Compatibility with Legacy Classic:** Users who opt into the legacy Classic layout in Settings still benefit from Ferry's unified typography, contrast rules, and semantic colors, while all new design craft centers on **Ambient Inset Workbench**.
