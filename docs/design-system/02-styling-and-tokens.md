# 02: Styling, CSS Tokens, and Theme Recipes

- Parent entrypoint: [DESIGN.md](../../DESIGN.md)
- Related docs: [01: Visual direction](./01-visual-direction.md) | [03: Typography system](./03-typography-system.md) | [04: Design patterns and rollout](./04-design-patterns-and-rollout.md) | [Motion system](../motion-system.md)

---

## 1. Unified Token Architecture (Zero Dual Visual Systems)

Ferry v2 uses **one shared semantic token set** in [`src/renderer/src/assets/main.css`](../../src/renderer/src/assets/main.css) across Light (`Porcelain Ambient`), Dark (`Obsidian Ambient`), and `Reduce transparency` (opaque fallback):

- **Default state (Prism Inset Workbench, `html.ferry-glass`):** `.ferry-ambient-canvas` renders a static `oklab` radial prism wash over `--ferry-tray-base` (attenuated by `--ferry-ambient-strength: 0.68` on warm accents). Layer 1A spacious panels use `--ferry-panel-glass-bg` (`0.76` Light / `0.74` Dark), Layer 1B data panels use `--ferry-panel-bg` (`0.82` Light / `0.80` Dark), both with flat `1px` borders, `--ferry-panel-sheen`, `--ferry-panel-shadow`, and **zero `backdrop-filter`**. Layer 2 floating overlays use `--ferry-overlay-bg` (`0.90` Light / `0.89` Dark) for dialogs and `--ferry-glass-menu-bg` (`0.95` Light / `0.94` Dark) for menus with `blur(24px) saturate(180%)`.
- **Reduce transparency (`!ui.glassUiEnabled` or `@media (prefers-reduced-transparency: reduce)`):** Sets Layer 1 and Layer 2 surfaces to `1.0` opaque, clears `--ferry-ambient-wash: none`, `--ferry-panel-sheen: none`, and sets `--ferry-overlay-blur: none`. Layout geometry, gutters, radii, borders, shadows, and typography remain 100% identical.
- **Migration note:** During the transition from legacy `.ferry-glass` utility classes in `main.css`, map legacy selectors cleanly onto these tokens and avoid adding new `ui.glassUiEnabled` template branches.

---

## 2. Canonical CSS Token Reference

### 2.1 Surface, Ambient & Framing Tokens

| CSS Custom Property | Light (`Porcelain Ambient`) | Dark (`Obsidian Ambient`) | Purpose & Consumers |
| :--- | :--- | :--- | :--- |
| `--ferry-tray-base` | `#ECEEF2` | `#090A0D` | Solid floor behind `.ferry-ambient-canvas`, Top Tray, Activity Rail, Bottom Tray, gutters. |
| `--ferry-caption-bg` | `color-mix(in srgb, var(--ui-color-primary-500) 8%, #ECEEF2)` | `color-mix(in srgb, var(--ui-color-primary-500) 9%, #090A0D)` | 100% opaque (`alpha === 255`) color read by `resolveCaptionColorRef()` for Win11 DWM titlebar sync. |
| `--ferry-ambient-wash` | 3 `oklab` radial washes (`12-22% * --ferry-ambient-strength`) | 3 `oklab` radial washes (`11-22% * --ferry-ambient-strength`) | Static Analogous Prism backdrop (`--ui-color-primary-*` + `--ferry-accent-analog`), 0% idle GPU. |
| `--ferry-panel-glass-bg` | `rgba(255, 255, 255, 0.76)` | `rgba(18, 20, 25, 0.74)` | Layer 1A spacious panels (`.ferry-panel-soft`: `SitesSidebar`, `ConnectWorkspacePanel`, `CompanionPanel` split). **No `backdrop-filter`.** |
| `--ferry-panel-bg` | `rgba(255, 255, 255, 0.82)` | `rgba(18, 20, 25, 0.80)` | Layer 1B data panels (`.ferry-panel`: `FilePane`, `BottomDock`). **No `backdrop-filter`.** |
| `--ferry-panel-border` | `rgba(15, 23, 42, 0.11)` | `rgba(255, 255, 255, 0.12)` | `1px` perimeter hairline for all Layer 1 panels. |
| `--ferry-panel-sheen` | `linear-gradient(to top, color-mix(in oklab, var(--ferry-accent-analog) 4.5%, transparent) 0%, transparent 60%)` | `linear-gradient(to top, color-mix(in oklab, var(--ferry-accent-analog) 4.5%, transparent) 0%, transparent 60%)` | Subtle bottom-up rising analogous surface tint on Layer 1 panels. |
| `--ferry-panel-shadow` | `0 2px 6px -1px rgba(15, 23, 42, 0.06), 0 1px 2px rgba(15, 23, 42, 0.04)` | `0 4px 12px -2px rgba(0, 0, 0, 0.36), 0 1px 2px rgba(0, 0, 0, 0.28)` | Subtle panel lift over Layer 0 tray. |
| `--ferry-surface-recessed` | `rgba(236, 238, 242, 0.65)` | `rgba(10, 11, 15, 0.58)` | Search fields, segmented control tracks, table headers, recessed chart wells. |
| `--ferry-surface-elevated` | `rgba(255, 255, 255, 0.88)` | `rgba(34, 37, 45, 0.82)` | Active session tabs, active segmented pills, active sidebar rows. |
| `--ferry-overlay-bg` | `rgba(255, 255, 255, 0.90)` | `rgba(20, 23, 31, 0.89)` | Layer 2 floating dialogs (`SettingsDialog`, `CommandPalette`, `HistoryDialog`) over `blur(8px)` scrim. |
| `--ferry-glass-menu-bg` | `rgba(255, 255, 255, 0.95)` | `rgba(20, 23, 31, 0.94)` | High-opacity frosted menus, popovers, listboxes, and toasts. |
| `--ferry-overlay-nested-bg` | `#FFFFFF` | `#16181F` | 100% opaque surface for menus/listboxes opened inside an already-open dialog or companion sheet. |
| `--ferry-overlay-blur` | `blur(24px) saturate(180%)` | `blur(24px) saturate(180%)` | Frosted Layer 2 blur (disabled under `prefers-reduced-transparency` and `data-resizing`). |
| `--ferry-overlay-border` | `rgba(15, 23, 42, 0.12)` | `rgba(255, 255, 255, 0.16)` | Crisp `1px` border on Layer 2 overlays. |
| `--ferry-overlay-shadow` | `0 24px 48px -12px rgba(15, 23, 42, 0.18), 0 4px 12px -2px rgba(15, 23, 42, 0.08)` | `0 24px 56px -12px rgba(0, 0, 0, 0.66), 0 4px 14px -2px rgba(0, 0, 0, 0.38)` | Flat-edged floating elevation shadow for Layer 2 overlays. |
| `--ferry-skeleton-base` | `rgba(15, 23, 42, 0.08)` | `rgba(148, 163, 184, 0.14)` | `<USkeleton>` base shimmer fill. |
| `--ferry-skeleton-highlight` | `rgba(15, 23, 42, 0.16)` | `rgba(226, 232, 240, 0.26)` | `<USkeleton>` sweep highlight. |

### 2.2 Spacing, Gutter & Concentric Radius Tokens (`4px/8px` Standard Scale)

Nested containers obey the concentric corner equation $R_{\text{inner}} = \max(0\text{px}, R_{\text{outer}} - \text{Padding})$:

| Token | Value | Usage |
| :--- | :--- | :--- |
| `--ferry-tray-padding` | `8px` Desktop / `6px` Tablet / `0px` Compact | Outer inset frame around Layer 1 panels. |
| `--ferry-gutter` | `8px` Desktop / `6px` Tablet / `0px` Compact | Gap between sibling Layer 1 panels; also serves as the drag-resize hit zone. |
| `--ferry-panel-pad-dense` | `12px` (`0.75rem`) | Horizontal padding in FilePane headers, Sites header, and dense tool headers. |
| `--ferry-panel-pad-spacious` | `16px` (`1rem`) | Padding inside Quick Connect, Site Details, Settings sections, and Terminal viewport (`12px-16px`). |
| `--ferry-radius-panel` | `12px` (`0.75rem`) | Layer 1 Inset Panels (`Sites`, `Local`, `Remote`, `Tool`, `Companion`) and Layer 2 overlays. |
| `--ferry-radius-control` | `8px` (`0.5rem`) | `--ui-radius`: buttons, inputs, file/site rows, tabs, menu items, segmented tracks (`12px - 4px = 8px`). |
| `--ferry-radius-micro` | `6px` (`0.375rem`) | Inner segmented pills (`8px - 2px = 6px`), compact filter chips, `<kbd>` keycaps. |
| Pill (`rounded-full`) | `9999px` | Status dots, count badges, global Search capsule, Bottom Tray status pills. |

### 2.3 Canonical CSS Recipe (`src/renderer/src/assets/main.css`)

```css
:root {
  color-scheme: light;
  --ferry-tray-padding: 8px;
  --ferry-gutter: 8px;
  --ferry-radius-panel: 0.75rem;   /* 12px */
  --ferry-radius-control: 0.5rem;  /* 8px */
  --ferry-radius-micro: 0.375rem;  /* 6px */
  --ui-radius: var(--ferry-radius-control);

  /* Porcelain Ambient (Light Opaque Base) */
  --ferry-tray-base: #eceef2;
  --ferry-caption-bg: color-mix(in srgb, var(--ui-color-primary-500) 5%, #eceef2);
  --ferry-ambient-strength: 1;
  --ferry-panel-bg: #ffffff;
  --ferry-panel-glass-bg: var(--ferry-panel-bg);
  --ferry-panel-border: rgba(15, 23, 42, 0.07);
  --ferry-panel-sheen: none;
  --ferry-panel-shadow: 0 1px 3px rgba(15, 23, 42, 0.05), 0 1px 1px rgba(15, 23, 42, 0.03);
  --ferry-surface-recessed: rgba(236, 238, 242, 0.72);
  --ferry-surface-elevated: #ffffff;
  --ferry-overlay-bg: #ffffff;
  --ferry-overlay-nested-bg: #ffffff;
  --ferry-overlay-blur: none;
  --ferry-overlay-border: rgba(15, 23, 42, 0.10);
  --ferry-overlay-shadow: 0 20px 44px -12px rgba(15, 23, 42, 0.16), 0 4px 12px -2px rgba(15, 23, 42, 0.06);
}

html.ferry-glass {
  /* Porcelain Ambient (Light Prism Glass) */
  --ferry-caption-bg: color-mix(in srgb, var(--ui-color-primary-500) 8%, #eceef2);
  --ferry-ambient-wash:
    radial-gradient(ellipse 64% 56% at 20% 10%, color-mix(in oklab, var(--ui-color-primary-400) calc(24% * var(--ferry-ambient-strength, 1)), transparent) 0%, transparent 70%),
    radial-gradient(ellipse 58% 52% at 84% 18%, color-mix(in oklab, var(--ui-color-primary-500) calc(15% * var(--ferry-ambient-strength, 1)), transparent) 0%, transparent 72%),
    radial-gradient(ellipse 62% 54% at 52% 94%, color-mix(in oklab, var(--ui-color-primary-300) calc(19% * var(--ferry-ambient-strength, 1)), transparent) 0%, transparent 70%);
  --ferry-panel-bg: rgba(255, 255, 255, 0.82);
  --ferry-panel-glass-bg: rgba(255, 255, 255, 0.76);
  --ferry-panel-border: rgba(15, 23, 42, 0.11);
  --ferry-panel-sheen: linear-gradient(to top, color-mix(in oklab, var(--ferry-accent-analog, var(--ui-color-primary-400)) calc(4.5% * var(--ferry-ambient-strength, 1)), transparent) 0%, transparent 60%);
  --ferry-panel-shadow: 0 2px 6px -1px rgba(15, 23, 42, 0.06), 0 1px 2px rgba(15, 23, 42, 0.04);
  --ferry-surface-recessed: rgba(236, 238, 242, 0.65);
  --ferry-surface-elevated: rgba(255, 255, 255, 0.88);
  --ferry-overlay-bg: rgba(255, 255, 255, 0.90);
  --ferry-glass-menu-bg: rgba(255, 255, 255, 0.95);
  --ferry-overlay-blur: blur(24px) saturate(180%);
  --ferry-overlay-border: rgba(15, 23, 42, 0.12);
  --ferry-overlay-shadow: 0 24px 48px -12px rgba(15, 23, 42, 0.18), 0 4px 12px -2px rgba(15, 23, 42, 0.08);
}

html.dark.ferry-glass {
  /* Obsidian Ambient (Dark Prism Glass) */
  --ferry-tray-base: #090a0d;
  --ferry-caption-bg: color-mix(in srgb, var(--ui-color-primary-500) 9%, #090a0d);
  --ferry-ambient-wash:
    radial-gradient(ellipse 66% 56% at 20% 12%, color-mix(in oklab, var(--ui-color-primary-500) calc(24% * var(--ferry-ambient-strength, 1)), transparent) 0%, transparent 70%),
    radial-gradient(ellipse 60% 52% at 84% 20%, color-mix(in oklab, var(--ui-color-primary-600) calc(18% * var(--ferry-ambient-strength, 1)), transparent) 0%, transparent 72%),
    radial-gradient(ellipse 62% 54% at 52% 92%, color-mix(in oklab, var(--ui-color-primary-400) calc(14% * var(--ferry-ambient-strength, 1)), transparent) 0%, transparent 70%);
  --ferry-panel-bg: rgba(18, 20, 25, 0.80);
  --ferry-panel-glass-bg: rgba(18, 20, 25, 0.74);
  --ferry-panel-border: rgba(255, 255, 255, 0.12);
  --ferry-panel-sheen: linear-gradient(to top, color-mix(in oklab, var(--ferry-accent-analog, var(--ui-color-primary-500)) calc(4.5% * var(--ferry-ambient-strength, 1)), transparent) 0%, transparent 60%);
  --ferry-panel-shadow: 0 4px 12px -2px rgba(0, 0, 0, 0.36), 0 1px 2px rgba(0, 0, 0, 0.28);
  --ferry-surface-recessed: rgba(10, 11, 15, 0.58);
  --ferry-surface-elevated: rgba(34, 37, 45, 0.82);
  --ferry-overlay-bg: rgba(20, 23, 31, 0.89);
  --ferry-glass-menu-bg: rgba(20, 23, 31, 0.94);
  --ferry-overlay-blur: blur(24px) saturate(180%);
  --ferry-overlay-border: rgba(255, 255, 255, 0.16);
  --ferry-overlay-shadow: 0 24px 56px -12px rgba(0, 0, 0, 0.66), 0 4px 14px -2px rgba(0, 0, 0, 0.38);
}

/* Layer 0: Static Ambient Canvas (0% idle GPU) */
.ferry-ambient-canvas {
  position: fixed;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  background-color: var(--ferry-tray-base);
  background-image: var(--ferry-ambient-wash);
  transition:
    background-color var(--ferry-motion-panel) var(--ferry-motion-ease-out),
    background-image var(--ferry-motion-panel) var(--ferry-motion-ease-out);
}

/* Layer 1: Inset Modular Panel (Zero backdrop-filter) */
.ferry-panel {
  background-color: var(--ferry-panel-bg);
  background-image: var(--ferry-panel-sheen);
  border: 1px solid var(--ferry-panel-border);
  border-radius: var(--ferry-radius-panel);
  box-shadow: var(--ferry-panel-shadow);
  overflow: hidden;
}

.ferry-panel-soft {
  background-color: var(--ferry-panel-glass-bg);
}

.ferry-panel[data-slot='root'] {
  border-radius: var(--ferry-radius-panel);
  box-shadow: var(--ferry-panel-shadow);
}

.ferry-panel-soft[data-slot='root'] {
  background-color: var(--ferry-panel-glass-bg);
}

/* Layer 2: Floating Overlay (Frosted blur, teleported to body) */
.ferry-overlay {
  background-color: var(--ferry-overlay-bg);
  -webkit-backdrop-filter: var(--ferry-overlay-blur);
  backdrop-filter: var(--ferry-overlay-blur);
  border: 1px solid var(--ferry-overlay-border);
  border-radius: var(--ferry-radius-panel);
  box-shadow: var(--ferry-overlay-shadow);
}
```

---

## 3. GPU & Compositor Safety Rules (`WebView2` / Chromium)

1. **Zero `backdrop-filter` on Layer 0 and Layer 1:** Because `.ferry-ambient-canvas` is already a soft radial prism gradient, `rgba(..., 0.74-0.82)` alpha compositing with `--ferry-panel-sheen` and `--ferry-panel-shadow` on `.ferry-panel` / `.ferry-panel-soft` achieves flat-edged Prism Glass depth with zero blur passes. Never add `backdrop-filter` to `<main>`, `SiteTabBar`, `ActivityRail`, `SitesSidebar`, `FilePane`, `FileList`, `FileRow`, `BottomDock`, `TerminalView`, or `MonitorPanel`.
2. **Never nest `backdrop-filter` on Layer 2:** Teleported `[role="dialog"]`, `[role="menu"]`, `[role="listbox"]`, and popovers (excluding `[role="tooltip"]`) receive `--ferry-overlay-blur`. Whenever a menu or listbox opens while a `[role="dialog"]` or `[data-companion-panel]` is already open, drop `backdrop-filter: none` and paint opaque `--ferry-overlay-nested-bg` so Blink never bleeds background text through.
3. **Drop blur during active pointer resize:** Pane, sidebar, and dock splitters set `document.documentElement.dataset.resizing = 'true'` on `pointerdown` and remove it on cleanup. Any active overlay/blur drops to opaque while `data-resizing` is present.
4. **Static Ambient at rest:** Never attach infinite `@keyframes` to `.ferry-ambient-canvas`. It transitions only when `theme` or `accentColor` changes.

---

## 4. Shared UI Conventions (Buttons, States, Icons, Tables, Focus, Loading)

### 4.1 Button Role Map

| Role | Nuxt UI Props | Rule |
| :--- | :--- | :--- |
| **Primary** | solid, `color="primary"` | Strictly one per panel or dialog surface (Connect, Add site, Transfer selected, Save). |
| **Secondary** | `variant="outline" color="neutral"` | Cancel, Import, or secondary action next to a primary CTA. |
| **Toolbar / Tertiary** | `variant="ghost" color="neutral"` | Icon buttons, header actions, inline row actions. |
| **Destructive** | `color="error"` | Delete, disconnect, irreversible actions (paired with double-click guard in `ConfirmDialog`). |
| **Toggled On** | `variant="soft"` | Only for an active toggle state (bandwidth capped, visibility filter active, pinned control). |
| **AI Action (Companion)** | `variant="ghost" color="neutral"` + `text-primary` sparkles icon | Never `color="warning"`; amber is reserved strictly for warning states. |

`variant="subtle"` is retired for buttons.

### 4.2 State-to-Color Map & Contrast Rules

| State | Semantic Color | Contrast Rule |
| :--- | :--- | :--- |
| Running / Active | `primary` | Dynamic shade picker in `ui.store.ts` selects the first primary shade reaching >= 4.5:1 against panel background (`600`/`700`/`800` Light, `400`/`300`/`200` Dark). |
| Done / Connected | `success` | Standard green dot/badge. |
| Failed / Error | `error` | Solid `bg-error` fills use `text-neutral-950` (never `text-inverted`) for legibility. |
| Attention / Warning | `warning` | Solid `bg-warning` fills ALWAYS use `text-neutral-950` (never `text-inverted`). On tinted `bg-warning/10-20` in Light mode, use `text-default` for text and keep amber on the icon/dot/tint. |
| Cancelled / Skipped | `neutral` | Never amber (`TransferItem` and `HistoryDialog` agree on this). |

### 4.3 Icon Size Scale & Table Headers

- **Icons:** `size-3.5` (`14px`) inline with text; `size-4` (`16px`) toolbar and header buttons; `size-4.5` (`18px`) Activity Rail; `size-8` (`32px`) empty states.
- **Table headers (`FileList`, `ProcessTable`, `HistoryDialog`):** `border-b border-default text-meta font-medium text-muted` with recessed background `--ferry-surface-recessed` (or `bg-muted/40`). Active sort column uses `text-highlighted` + `text-primary` chevron. Right-align numeric columns and their headers.
- **Selected rows (`FileRow`, `SiteRow`):** Clear fill (`bg-primary/18` to `bg-primary/22` in active pane) paired with an inset `2px` leading accent bar so selection never relies on a faint tint alone.

### 4.4 Global Focus Ring, Modality & Delayed Loading

- **Keyboard focus ring:** Declared in `@layer base` using `:where(button, [role="button"], [role="tab"], a[href], summary, [tabindex]:not([tabindex="-1"])):focus-visible` with `outline: 2px solid var(--ui-primary); outline-offset: 2px;` so zero-specificity base rules never beat utility classes. Inside `overflow-hidden` strips, use `outline-offset: -2px`. Thin resize handles use `focus-visible:bg-primary/60`. Pointer clicks (`:focus:not(:focus-visible)`) draw no lingering ring.
- **Hover & press guards:** Wrap hover-only tints/icons in `@media (hover: hover) and (pointer: fine)`. Suppress `.ferry-pressable:active` scale on `:disabled`, `[aria-disabled="true"]`, `[aria-haspopup]`, `[data-state="open"]`, and `[aria-expanded="true"]`.
- **Delayed loading feedback (CSS, not JS):** Apply `.ferry-delayed-reveal` (`animation: ferry-reveal 1ms 150ms both`) to loading bars, skeletons, and busy dots so fast (< 150ms) operations never flash. Use `invokeQuiet` for background SWR/prefetch RPCs.

---

## 5. Accessibility Fallbacks & Contrast Verification

### Reduce Transparency (`html.ferry-opaque` & `@media (prefers-reduced-transparency: reduce)`)

```css
@media (prefers-reduced-transparency: reduce) {
  :root {
    --ferry-panel-bg: #ffffff;
    --ferry-surface-recessed: #eceef2;
    --ferry-overlay-bg: #ffffff;
    --ferry-overlay-blur: none;
  }

  .dark {
    --ferry-panel-bg: #121419;
    --ferry-surface-recessed: #0c0e12;
    --ferry-overlay-bg: #16181f;
    --ferry-overlay-blur: none;
  }
}
```

### Contrast Targets
- Primary text (`--ui-text-highlighted`, `--ui-text`) inside Layer 1 panels: **>= 7.0:1 (WCAG AAA)**.
- Muted/secondary text (`--ui-text-muted`, `--ui-text-toned`) inside Layer 1 panels: **>= 7.0:1** target (hard floor **>= 4.5:1 WCAG AA** on chrome/overlays).
- Interactive icons and control borders: **>= 3.0:1** non-text contrast.
- Whenever surface or text tokens change, verify worst-case contrast over the primary ambient wash using `node .agent/handoff/ui-polish-contrast.mjs` across Light, Dark, and Reduce-Transparency modes.

---

## 6. Motion Tokens Reference

Canonical motion duration and easing tokens (`--ferry-motion-instant: 100ms`, `--ferry-motion-fast: 120ms`, `--ferry-motion-exit: 140ms`, `--ferry-motion-standard: 170ms`, `--ferry-motion-panel: 210ms`, `--ferry-motion-considered: 360ms`, `--ferry-motion-spring: 440ms`, `--ferry-motion-ease-spring` critically damped `linear()` curve) are defined in [Motion System](../motion-system.md) and summarized in [DESIGN.md Section 4.4](../../DESIGN.md).
