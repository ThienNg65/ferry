# Remediation Plan: Modern Workbench Layout Review Findings

> **Branch:** `feat/modern-workbench-layout` (follow-up fixes for commits `dd39e90..301b2df`)
> **Design Spec:** `docs/superpowers/specs/2026-12-03-modern-workbench-layout-redesign-design.md`
> **Original Plan:** `docs/superpowers/plans/2026-12-03-modern-workbench-layout-redesign.md`

## Goal Description

Resolve all **15 findings** (3 Critical, 7 Important, 5 Minor) identified in the adversarial review of `main..feat/modern-workbench-layout` while preserving every core architectural invariant:
- Single persistent DOM subtree for `BottomDock` and `TerminalView` (`xterm.js` never unmounts).
- Zero nested `backdrop-filter` and full Glass / Opaque parity (`DESIGN.md` Golden Rules).
- Minimal, surgical diffs (`ponytail` discipline) with targeted Vitest regression tests covering every critical/important defect.

---

## Key UX & Structure Rulings

1. **Tablet (`768–1023px`) `SitesSidebar` overlay scoping (Finding #6):** Place the overlay backdrop `absolute inset-0` inside the middle workspace row (below `SiteTabBar`, offset cleanly beside `ActivityRail` when shown) so `SiteTabBar` and `ActivityRail` stay clickable while the drawer is open, and `Escape` closes it from anywhere via a scoped `window` listener.
2. **Compact (`< 768px`) Transfers pill vs. Companion notice (Finding #9):** Render the live Transfers pill in normal flex flow right above `<nav>` inside `MobileBottomNav` (instead of `fixed bottom-16`) so it never collides with fixed notices or covers the bottom rows of `FileList`, and dynamically offset `CompanionTrigger`'s `compact-banner` above it when visible.

---

## Proposed Changes

### 1. Dock, Viewport & Pane Resizer Synchronization (Findings #2, #3, #4, #12, #15a)

#### [MODIFY] `src/renderer/src/composables/useDockState.ts`
- Import `useViewportBreakpoint` from `./useViewportBreakpoint`.
- In `openDock(target)`: when `isCompact.value` is `true`, call `ui.setCompactSurface(target)`.
- In `collapseDock()`: when `isCompact.value` is `true`, if `ui.compactSurface !== 'sites'`, call `ui.setCompactSurface('files')`.

#### [MODIFY] `src/renderer/src/components/shell/MobileBottomNav.vue`
- In `selectSurface(surface, dockTarget)` (lines 41–47): when `dockTarget` is absent (`'files'` or `'sites'`), call `dock.collapseDock()` before `ui.setCompactSurface(surface)` so `dockMaximized` and `dockCollapsed` never linger stale across surfaces.
- Render the live Transfers pill (lines 62–79) in normal flex flow inside the `MobileBottomNav` root directly above `<nav>` (instead of `fixed right-3 bottom-16`).

#### [MODIFY] `src/renderer/src/App.vue`
- **Finding #15a:** Destructure `{ width: viewportWidth, isCompact, isTablet }` from `useViewportBreakpoint()` (line 63) and remove the duplicate `viewportWidth` ref and `onWindowResize` listener (lines 109, 114–117, 124).
- **Finding #2:** Guard `isDockFullHeight` (line 146) with `!isCompact.value`:
  ```ts
  const isDockFullHeight = computed(() => !isCompact.value && !dockCollapsed.value && dockMaximized.value)
  ```
- **Finding #3:** Destructure `collapseDock` from `useDockState()` (line 145) and replace `dockCollapsed.value = true` in the `Ctrl+\`` handler (line 294) with `collapseDock()`.
- **Finding #4:** Add `const panesContainerRef = ref<HTMLElement | null>(null)` bound to the `FilePane` flex container (line 590) and compute drag width relative to `panesContainerRef`:
  ```ts
  function onPaneResizerMouseMove(e: MouseEvent) {
    if (!isResizingPane.value) return
    const rect = panesContainerRef.value?.getBoundingClientRect()
    const containerWidth = rect && rect.width > 0 ? rect.width : viewportWidth.value
    const relativeX = rect ? e.clientX - rect.left : e.clientX
    ui.setLocalPaneWidth(clampLocalPaneWidth((relativeX / containerWidth) * 100, containerWidth))
  }
  ```
  Use `panesContainerRef.value?.clientWidth || viewportWidth.value` in `onPaneResizerKeyDown` as well.
- **Finding #12:** In the `[sessions.activeTabId, isConnected]` watcher (lines 88–101), reset `selectedSiteId.value = null` on tab change or transition into `connected`.

---

### 2. Sessions, Sites Sidebar & Classic Reconnect Banner (Findings #1, #5, #6, #8, #14)

#### [MODIFY] `src/renderer/src/App.vue`
- **Finding #1 & #12:** In the Compact disconnected branch (lines 525–542), keep `<SitesListPanel ref="compactSitesRef" ... />` mounted with `v-show="!(compactShowConnect || selectedSite)"` (removing duplicate `v-model:selected-site-id` + `@update:selected-site-id`), and wire `<ConnectWorkspacePanel>`'s action events (`@edit-site`, `@duplicate-site`, `@delete-site`, `@connect-site`, `@disconnect-site`, `:duplicating-id`) to `compactSitesRef` — matching the Desktop branch (lines 545–554).
- **Finding #6:** Add `relative` to the middle workspace flex row (line 479) so `SitesSidebar`'s Tablet overlay scopes cleanly below `SiteTabBar`.

#### [MODIFY] `src/renderer/src/components/sessions/SitesSidebar.vue`
- **Finding #5 (rAF + drag-end persistence + cleanup):**
  - Track `liveWidth = ref(ui.sitesSidebarWidth)` synced via `watch(() => ui.sitesSidebarWidth, ...)` when `!dragging.value`.
  - In `onResizePointerDown`: guard `event.button === 0`, lock `document.body.style.userSelect = 'none'` and `cursor = 'col-resize'`, throttle `liveWidth` with `requestAnimationFrame`, and persist **once** in `onResizeEnd` after cancelling the pending rAF and recomputing `liveWidth` from the last pointer position, so a frame that never ran cannot drop the final width: `ui.setSitesSidebarWidth(liveWidth.value)` (wired to both `pointerup` and `pointercancel`).
  - Extract `detachResizeListeners()` and call it, cancel any pending rAF, and restore body styles in `onBeforeUnmount`.
  - Bind `:style="{ width: `${liveWidth}px` }"` and `:aria-valuenow="liveWidth"`.
- **Finding #6 (Tablet overlay `Escape` & a11y):**
  - Register a scoped `window` `keydown` listener while `props.overlay` is true (cleaned up in `onBeforeUnmount`) closing the drawer on `Escape` unless another `[role="dialog"]:not([data-state="closed"])` modal (e.g. `SiteFormDialog`) is open.
  - Add `role="dialog" aria-modal="true" tabindex="-1"` to `<aside>` and move initial focus inside it via `nextTick` on overlay mount.
  - Scope the overlay wrapper to `absolute inset-0 z-30 flex` inside `App.vue`'s `relative` workspace row (offset `left-12` when `ui.showActivityRail` is true so `ActivityRail` stays clickable).

#### [MODIFY] `src/renderer/src/components/sessions/SitesListPanel.vue`
- **Finding #14:** Use `useViewportBreakpoint()` (`isCompact`) and apply `isCompact ? 'min-h-11 min-w-11 justify-center' : ''` to the sidebar header action buttons (lines 416–475) so `< 768px` meets the `>= 44px` touch target floor without altering Desktop density.

#### [NEW] `src/renderer/src/components/sessions/ReconnectBanner.vue` + [MODIFY] `ConnectWorkspacePanel.vue` & `SessionManagerView.vue`
- **Finding #8:** Extract the Reconnect / Tab Site banner card from `ConnectWorkspacePanel.vue` (lines 285–362) into a focused `ReconnectBanner.vue` emitting `connectSite` and `editQuickConnect`.
  - In `SessionManagerView.vue`: render `<ReconnectBanner />` full-width above the 2-column grid (`max-w-4xl`) and pass `:show-banner="false"` + `:equal-height="noSites"` to `<ConnectWorkspacePanel />` (so `noSites` restores equal `h-full` cards).
  - In `ConnectWorkspacePanel.vue`: add `showBanner?: boolean` (default `true`) and `equalHeight?: boolean` (default `false`); render `<ReconnectBanner v-if="showBanner" ... />` at the top so Workbench and Compact keep the exact same reconnect banner.

---

### 3. Top Chrome, Status Bar, Activity Rail & Companion (Findings #9, #10, #13)

#### [MODIFY] `src/renderer/src/components/shell/SiteTabBar.vue`
- **Finding #9:** Convert `compactTabMenuItems` (lines 41–47) into a 2-section `DropdownMenuItem[][]`:
  1. Open tabs list (selecting switches active tab).
  2. Active tab actions — `Disconnect` (when `status === 'connected'`), `Save as Site…` (when `canSaveActiveQuickConnect`), and `Close Tab` (`sessions.closeTab(sessions.activeTabId)`).
- **Finding #10:** Replace undefined `bg-muted-foreground/50` (line 215) with `bg-inverted/30`.

#### [MODIFY] `src/renderer/src/components/shell/BottomStatusBar.vue`
- **Finding #10:**
  - Change `hostStatusLabel` (line 35) to `return sessions.activeTab?.hostLabel || sessions.activeTab?.label || 'Connected'`.
  - Replace undefined `bg-muted-foreground/40` (line 150) with `bg-inverted/30`.
- **Finding #13:** Add `focus-visible:outline-2 focus-visible:outline-primary` and `:aria-pressed` to all preset and custom toggle buttons inside the Quick Layout Switcher popover (lines 170–258).

#### [MODIFY] `src/renderer/src/components/shell/ActivityRail.vue`
- **Finding #13:** In `onClickFiles()` (lines 47–52), after collapsing a maximized dock, focus the active file pane:
  ```ts
  const pane = ui.activePane === 'local' && ui.showLocalPane ? 'local' : 'remote'
  document.querySelector<HTMLElement>(`[data-pane="${pane}"]`)?.focus()
  ```

#### [MODIFY] `src/renderer/src/components/companion/CompanionTrigger.vue`
- **Finding #9:** Import `useTransferQueueStore` and, for `placement === 'compact-banner'`, set `bottom` dynamically (`transfers.activeCount > 0 && ui.compactSurface !== 'transfers' ? '112px' : '64px'`), adding `() => transfers.activeCount` and `() => ui.compactSurface` to the position watcher.

---

### 4. Layout Picker Dialog & Settings Polish (Findings #7, #11, #13b, #15b)

#### [MODIFY] `src/renderer/src/components/shell/LayoutPickerDialog.vue`
- **Finding #7:**
  - Add `{ immediate: true }` to `watch(() => props.open, ...)` (lines 31–40).
  - Move `onDialogTabKeydown` from `#body`'s inner `<div>` (line 140) onto `<UModal>`'s `:content="{ onKeydown: (e: KeyboardEvent) => { if (e.key === 'Tab') onDialogTabKeydown(e) } }"` (line 136), matching `SettingsDialog.vue:807`.
- **Finding #13b:** Add `focus-visible:outline-2 focus-visible:outline-primary` and `:aria-pressed` to all Custom toggle buttons (lines 228–300).
- **Finding #15b:** Simplify `modalContentClass` (line 124) to `'max-w-2xl'` (`main.css:666-680` already styles `[role="dialog"]`).

#### [MODIFY] `src/renderer/src/components/shell/SettingsDialog.vue`
- **Finding #11:** Move the `Tool placement` `URadioGroup` into the `Workspace layout` toggles grid (lines 871–901, removing the detached `SettingsRow` at lines 996–1004) and change its handler to `ui.setToolPlacement(v as ToolPlacement, true)` so all 4 Custom toggles consistently flip `layoutPreset` to `'custom'`.

---

### 5. Documentation Sync (Finding #15c)

#### [MODIFY] `.claude/PROJECT_MAP.md`
- Update `App.vue`, `components/shell/`, `components/sessions/`, `stores/ui`, and `composables/` entries to document the Modern Workbench shell components (`ActivityRail`, `SitesSidebar`, `SitesListPanel`, `ConnectWorkspacePanel`, `ReconnectBanner`, `BottomStatusBar`, `MobileBottomNav`, `LayoutPickerDialog`), composables (`useViewportBreakpoint`, `useLayoutPickerDialog`), and `minWidth: 380`.

---

### 6. Regression Test Suite

Add targeted assertions across:
- **`src/renderer/src/components/shell/__tests__/WorkbenchShellIntegration.test.ts`:**
  1. Compact `< 768px` disconnected: tapping a saved site opens `ConnectWorkspacePanel` and clicking **Connect** calls `sessions.connectToSite` (Finding #1).
  2. Compact `< 768px` connected with `toolPlacement === 'full'`: open Terminal → switch to Files → assert `FilePane` wrapper does **not** have `inert` (Finding #2).
  3. Compact `< 768px` connected: `openDock('tail')` switches `ui.compactSurface` to `'tail'`; `Ctrl+\`` toggles `compactSurface` between `'terminal'` and `'files'` (Finding #3).
  4. Local/Remote drag resizer computes width relative to `panesContainerRef.getBoundingClientRect()` when offset by `ActivityRail` + `SitesSidebar` (Finding #4).
  5. `SettingsDialog` changing `Tool placement` flips `ui.layoutPreset` to `'custom'` (Finding #11).
- **`src/renderer/src/components/sessions/__tests__/SitesSidebar.test.ts`:**
  6. Pointer resize does not persist on every `pointermove`, persists once on `pointerup`, and removes `window` listeners on `pointercancel`/unmount (Finding #5).
  7. Tablet overlay closes on `window` `Escape` even when focus is outside `<aside>` (Finding #6).
- **`src/renderer/src/components/shell/__tests__/LayoutPickerDialog.test.ts`:**
  8. Mounting directly with `open: true` captures `initialSnapshot` and restores it on `Cancel` (Finding #7).
- **`src/renderer/src/components/shell/__tests__/MobileBottomNav.test.ts`:**
  9. Switching from `Terminal` to `Files` collapses the dock (`dock.collapsed === true`, `dock.isMaximized === false`) (Finding #2).
  10. Compact `SiteTabBar` dropdown includes `Disconnect` and `Close Tab` actions (Finding #9).
  11. `CompanionTrigger` `compact-banner` offsets above `64px` when active transfers are running (Finding #9).

---

## Verification Commands (Run After Implementation)

```bash
npm run typecheck
npx vitest run src/renderer/src/components/shell/__tests__/WorkbenchShellIntegration.test.ts src/renderer/src/components/sessions/__tests__/SitesSidebar.test.ts src/renderer/src/components/shell/__tests__/LayoutPickerDialog.test.ts src/renderer/src/components/shell/__tests__/MobileBottomNav.test.ts src/renderer/src/components/shell/__tests__/BottomDockWorkbench.test.ts src/renderer/src/components/shell/__tests__/BottomStatusBar.test.ts src/renderer/src/components/shell/__tests__/ActivityRail.test.ts src/renderer/src/stores/ui.store.test.ts
npx vitest run --dir src/renderer
npm run build
```
