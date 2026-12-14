# 06: The 13 Micro-Interaction Primitives

- Parent entrypoint: [DESIGN.md](../../DESIGN.md)
- Related docs: [Motion system](../motion-system.md) | [02: Styling and tokens](./02-styling-and-tokens.md) | [04: Design patterns and rollout](./04-design-patterns-and-rollout.md)

Ferry standardizes 13 restrained, GPU-composited micro-interactions that make the **Ambient Inset Workbench** feel responsive without changing layout, chrome budget, or visual identity.

---

## 1. Canonical Catalog

| # | Primitive | Mechanism / Composable | Tokens / Curve | Approved Surfaces | Explicit Exclusions | Reduced-Motion Fallback |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | **Button press** | `.ferry-pressable`, `.ferry-dock-tab` (individual CSS `scale`) | Press `100ms` ease-out (`0.97`), release `440ms` `--ferry-motion-ease-spring` | Non-popup primary, secondary, toolbar, and dock buttons | Disabled controls and popup anchors (`[aria-haspopup]`, `[data-state="open"]`, `[aria-expanded="true"]`) | Instant state change (`scale: 1`) |
| 2 | **Tab indicator** | `useTravelingIndicator.ts` | `170ms` emphasized / `440ms` spring (`translate3d` / `clip-path`) | `SiteTabBar`, `ActivityRail`, `BottomDock`, `SettingsDialog`, `MobileBottomNav`, compact `[Local \| Remote]` | Initial mount and `ResizeObserver` resizes (snap without animation) | Instant snap to active tab |
| 3 | **Number counter** | `useAnimatedNumber.ts` (rAF cubic ease-out, `tabular-nums`) | `240ms` ease-out, interruptible retargeting | `MonitorPanel` summary KPIs (CPU/Mem/Storage %), `BottomStatusBar` counts, `FilePane` selection totals, `SitesSidebar` counts | Streaming transfer byte rates, millisecond clocks, terminal/log streams | Snap immediately to target value |
| 4 | **Expanding cards** | `ExpandableCard.vue` (Grid `0fr -> 1fr`) + `sharedElementFlip.ts` (`captureCardFlip` / `playCardFlip`) | `170ms` emphasized enter / `140ms` exit (`bounce: 0`) | `TunnelsPanel` details, `TransferItem` error drawer, `SettingsDialog` custom picker, `SiteRow` -> `SiteDetailsPanel`, `ReviewPromptCard` | Virtualized row containers, `TerminalView` | Instant height/visibility toggle |
| 5 | **Magnetic buttons** | `useMagneticHover.ts` + `.ferry-magnetic` (individual CSS `translate`) | `<= 3px` (`--ferry-mag-max`), spring reset on `pointerleave` | Focal CTAs only (`ConnectWorkspacePanel` Connect, `SiteTabBar` `+`, `ActivityRail` Companion trigger, `UpgradeProDialog` CTA) | Dense `FileToolbar` icons, table headers, popup triggers, touch devices | No pointer offset |
| 6 | **Mouse spotlight** | `usePointerSpotlight.ts` + `.ferry-spotlight` (`::after` radial gradient) | `180px` circle, `10%` Dark / `7%` Light primary alpha, `120ms` opacity | Non-virtualized cards (`MonitorPanel` 3 summary tiles, `ConnectWorkspacePanel`, `SiteDetailsPanel`, `LayoutPickerDialog`, `ReviewPromptCard`, `ReconnectBanner`, `UpgradeProDialog`) | Virtualized rows (`FileRow`, `ProcessTable`, `LogTailViewer`), `TerminalView`, touch devices | Hidden (`opacity: 0`) |
| 7 | **Icon morphing** | `MorphIcon.vue` (`mode="svg"` path/stroke + `mode="swap"` scale/rotate) | `160ms` `--ferry-motion-ease-emphasized` | `CopyIcon`, `PasswordInput` eye toggle, `MonitorPanel` / `TransferQueue` play-pause, `FileList` sort chevron, collapse/expand chevrons | Static decorative icons | Instant icon swap (opacity only) |
| 8 | **Expanding buttons** | `ExpandableActionButton.vue` + `.ferry-expand-btn` (Grid `0fr -> 1fr`) | `170ms` `--ferry-motion-ease-emphasized` | `BottomStatusBar` compact pills, `SiteTabBar` contextual pills, compact `FileToolbar` selection CTA | Dense icon-only toolbars where sibling shift causes misclicks | Instant label reveal |
| 9 | **Slide direction** | `.ferry-slide-dir-*` (`--ferry-slide-dir-x`) + `getDirectionalSlideX()` | `170ms` enter / `140ms` exit (`+12px` forward from right, `-12px` back from left) | `FileList` Back/Forward history, `BottomDock` horizontal swaps, `SettingsDialog` sections, compact `[Local \| Remote]`, multi-step dialogs | Sort, refresh, initial mount, `TerminalView` / `LogTailViewer` | Fast opacity fade only |
| 10 | **Animated sorting** | `<TransitionGroup name="ferry-list">` (`.ferry-list-move`) | `440ms` `--ferry-motion-ease-spring` (capped at `<= 60` items) | `SitesListPanel`, `TunnelsPanel`, `JumpHostHopEditor` | Virtualized lists (`FileList`, `ProcessTable`, `TransferQueue`, `LogTailViewer`) - keep instant + chevron morph | Instant reorder |
| 11 | **Drag and drop** | `useSortableDrag.ts` + `.ferry-drag-sibling` (`translate3d` displacement) | `170ms` emphasized on siblings, `0ms` on dragged item, `4px` threshold | `SiteTabBar` tab reorder, `SitesListPanel` reorder, `JumpHostHopEditor` hop order | Cross-pane OS file drag (`useDragAndDrop.ts` handles payload transfer) | Instant reorder on drop/keyboard |
| 12 | **Interruptible animations** | `animateInterruptible()` / `cancelActiveAnimation()` in `motionTokens.ts` | Cancels prior active handle immediately via `WeakMap<HTMLElement, Animation>` | All WAAPI/rAF animations (`FileList`, `sharedElementFlip`, `useAnimatedNumber`, `useTravelingIndicator`, `useSortableDrag`) | Never gate IPC or state mutations on `animationend` / `transitionend` | Instant state commit |
| 13 | **Animated undo** | `useUndoableDelete.ts` + `useNotify().undo()` + `.ferry-undo-*` / `.ferry-undo-highlight` | `140ms` exit collapse, `5000ms` undo toast, `170ms` in-place restore + `400ms` tint pulse | Reversible workspace items (`SitesListPanel` single site, `TunnelsPanel`, `TransferQueue`, closed `SiteTabBar` tab) | Irreversible remote SFTP file deletion (stays on `ConfirmDialog.vue` with `280ms` double-click guard) | Instant remove/restore |

---

## 2. CSS Tokens & Utility Classes (`src/renderer/src/assets/micro-interactions.css`)

| Token / Class | Value / Behavior | Primitive |
| :--- | :--- | :--- |
| `--ferry-press-scale` | `0.97` | #1 Button press (`.ferry-pressable`: `100ms` press-in, `440ms` spring release via individual `scale`). |
| `--ferry-mag-max` | `3px` | #5 Magnetic buttons (`.ferry-magnetic`: pointer-fine individual `translate` via `--ferry-mag-x/y`). |
| `--ferry-spotlight-size` | `180px` | #6 Mouse spotlight (`.ferry-spotlight::after`: pointer-fine radial sheen via `--ferry-spot-x/y`, zero blur). |
| `--ferry-spotlight-alpha` | `7%` Light / `10%` Dark | #6 Mouse spotlight subtle Prism Glass specular tint. |
| `--ferry-undo-window` | `5000ms` | #13 Animated undo toast window before committing delete. |
| `.ferry-expand-btn` | Grid `0fr -> 1fr` label reveal | #8 Expanding buttons (hover/focus/active label reveal without sibling thrash). |
| `.ferry-slide-dir-*` | `translate3d(var(--ferry-slide-dir-x, 12px), 0, 0)` | #9 Directional forward/back slide (`170ms` enter / `140ms` exit, `pointer-events: none` on leave). |
| `.ferry-list-move` | `transform 440ms spring` | #10 Bounded non-virtualized FLIP sorting (`<= 60` items). |
| `.ferry-undo-*` / `.ferry-undo-highlight` | `140ms` exit collapse / `170ms` restore + `400ms` highlight pulse | #13 Animated undo-to-index. |

---

## 3. Non-Negotiable Architectural Guardrails

1. **Interruptibility contract (#12):** Every programmatic animation registers in the shared `WeakMap<HTMLElement, Animation>` via `animateInterruptible()`. Starting a new transition cancels any active animation immediately so rapid toggles reverse cleanly mid-flight.
2. **Pointer-only enhancement guard (#5, #6):** Magnetic lean and mouse spotlight run only when `@media (hover: hover) and (pointer: fine)` matches, never while `document.documentElement.dataset.dragging === 'true'` or `data-resizing === 'true'`, and never mutate layout properties.
3. **Bounded-list FLIP rule (#10, #11):** FLIP row reordering is strictly capped at `FERRY_INTERACTION_LIMITS.maxFlipListItems` (`60`). Virtualized tables (`FileList`, `ProcessTable`, `TransferQueue`, `LogTailViewer`) never animate per-row positions.
4. **Soft-delete undo contract (#13):** `useUndoableDelete` records `originalIndex`, removes the item optimistically, shows a `5000ms` undo toast via `useNotify().undo()`, flushes the real delete on expiry or component unmount, and reinserts at `Math.min(originalIndex, list.length)` with `.ferry-undo-highlight` if undone.
5. **Zero `backdrop-filter` regression:** None of the 13 primitives add `backdrop-filter` to Layer 1 workspace panels, virtualized rows, or `TerminalView.vue`.

---

## 4. Verification Checklist

- Interrupt mid-flight transitions (rapid tab switches, back/forward navigation, card expand/collapse, counter updates) and confirm zero visual snap or blocked clicks.
- Drag a site tab across siblings in `SiteTabBar` and verify live sibling displacement and Escape cancellation.
- Delete a reversible item with animated undo, click **Undo** within `5s`, and confirm it returns to its exact original index with a brief highlight pulse.
- Enable `prefers-reduced-motion: reduce` and verify scale, travel, spotlight, magnetic lean, and counters snap cleanly.
