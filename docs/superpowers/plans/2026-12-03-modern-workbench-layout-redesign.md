# Modern Workbench Layout Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship Ferry's new **Modern Workbench** default layout alongside switchable **Classic** and **Custom** (4 Quick Toggles) modes, a one-time **Layout Picker Dialog**, and a real 3-breakpoint responsive shell (`>= 1024px`, `768–1023px`, `< 768px`) ready for future Android/iOS ports.

**Architecture:** Use a single unified parameterized DOM shell in `App.vue` driven by `ui.store.ts` layout preferences (`layoutPreset` + 4 quick toggles) so live switching between Workbench, Classic, Custom, and compact viewports never unmounts `BottomDock`, `TerminalView` (`xterm.js`), `LogTailViewer`, or `FilePane`. Decompose `SessionManagerView.vue` into reusable `SitesListPanel.vue` and `ConnectWorkspacePanel.vue` so Workbench's `SitesSidebar` and Classic's centered picker share 100% of site CRUD, search, grouping, and Quick Connect logic with zero duplication.

**Tech Stack:** Vue 3.5 (`<script setup lang="ts">`), Pinia, Nuxt UI v4.9, Tailwind CSS v4, Neutralinojs (`WebView2`), Vitest + `@vue/test-utils`.

**Spec:** [docs/superpowers/specs/2026-12-03-modern-workbench-layout-redesign-design.md](../specs/2026-12-03-modern-workbench-layout-redesign-design.md)

## Global Constraints

- **`xterm.js` mount persistence (`DESIGN.md` Rule #4):** Switching presets, toggling quick options, or crossing responsive breakpoints MUST NEVER unmount or re-key `BottomDock` or `TerminalView`.
- **Zero nested `backdrop-filter` (`DESIGN.md` Rule #2):** Layout wrappers (`<main>`, split flex containers) stay `bg-transparent` without `backdrop-filter`; apply `.ferry-glass-chrome` / `.ferry-glass-well` only to leaf bars and content wells.
- **Architectural Edge-to-Edge & Glass/Opaque parity (`DESIGN.md` Rule #1):** Maximum 2 container layers; crisp `1px` hairlines (`border-muted` / `var(--ferry-glass-chrome-border)`); identical geometry in Glass and Opaque (`Reduce transparency`) modes.
- **Sidecar UI pref persistence:** Every new `ferry:ui:*` key must use `readStored()` / `writeStored()` in `src/renderer/src/utils/uiPref.ts` and be hydrated inside `ui.store.ts#hydrateFromPrefs()`.
- **Dialog sequencing:** `LayoutPickerDialog` opens only when `settingsStore.loaded && !needsLegalConsent && !ui.layoutPickerSeen` (never stacked over `LegalConsentDialog`, host-key, or 2FA modals).
- **Touch & narrow viewport floor:** Every primary interactive control in `< 768px` mode has `>= 44px` hit target (`min-h-11 min-w-11`) and zero horizontal overflow down to `320px`.
- **Commit hygiene (`CLAUDE.md`):** Use Conventional Commits (`feat:`, `refactor:`, `fix:`, `docs:`) with zero AI attribution trailers.

## Review Focus

1. **Live layout switching & breakpoint crossing never unmount `TerminalView`:** Switching `workbench` → `classic` → `custom` → `workbench` and resizing across `1280px` ↔ `600px` while connected must keep the same `TerminalView` instance mounted (tested in Task 6 & Task 9).
2. **Upgrading users keep existing `showLocalPane` / `dockPosition` until explicitly choosing a preset:** Booting with stored `ferry:ui:showLocalPane = 'false'` and `ferry:ui:dockPosition = 'right'` (and no `ferry:ui:layoutPreset`) must initialize `workbench` with `showLocalPane === false` and `toolPlacement === 'right'`, and dismissing `LayoutPickerDialog` via `Esc`/Cancel must preserve both (tested in Task 1 & Task 8).
3. **Zero unreachable controls in orthogonal Custom combinations:** `showActivityRail: false` + `sitesSidebarEnabled: true` renders a clickable Sites toggle in `SiteTabBar`; `showActivityRail: true` + `sitesSidebarEnabled: false` makes clicking `Sites` on `ActivityRail` open/switch to a disconnected picker tab (tested in Task 4 & Task 7).
4. **Live-preview Cancel rollback in `LayoutPickerDialog`:** Clicking presets and toggling Custom switches while the dialog is open updates `ui` live, and clicking `Cancel` restores the exact pre-open snapshot across all layout fields (tested in Task 8).
5. **Non-intrusive Transfers & Companion notices in Workbench / `full` / `< 768px`:** Starting a transfer when `showActivityRail === true`, `toolPlacement === 'full'`, or viewport `< 768px` must NOT auto-open `BottomDock` or switch `compactSurface` away from `'files'`; Companion notices at `< 768px` must render as a bottom-centered banner above `MobileBottomNav` instead of anchoring to a hidden `More`-sheet item (tested in Task 4 & Task 6).

---

## File Structure Map

| File | Role | Action |
| :--- | :--- | :--- |
| `src/renderer/src/stores/ui.store.ts` | Layout preset, 4 quick toggles, sidebar width/pin, compact surface state, snapshot/rollback, sidecar hydration | Modify |
| `src/renderer/src/composables/useViewportBreakpoint.ts` | Reactive 3-tier viewport classifier (`desktop` `>= 1024`, `tablet` `768–1023`, `compact` `< 768`) | Create |
| `src/renderer/src/composables/useLayoutPickerDialog.ts` | Shared open/close state to launch `LayoutPickerDialog` from `App.vue`, `BottomStatusBar`, `SettingsDialog`, `CommandPalette` | Create |
| `neutralino.config.json` + `src/renderer/src/utils/windowBounds.ts` | Lower desktop `minWidth` / `MIN_WINDOW_WIDTH` from `900` to `380` | Modify |
| `src/renderer/src/components/sessions/SitesListPanel.vue` | Reusable saved sites list (search, groups, bulk select, import/export, CRUD) with `variant: 'sidebar' \| 'card'` & `singleClickConnect` | Create |
| `src/renderer/src/components/sessions/ConnectWorkspacePanel.vue` | Reusable Reconnect banner + `SiteDetailsPanel` + Quick Connect form + version footer | Create |
| `src/renderer/src/components/sessions/SitesSidebar.vue` | Resizable left Sites sidebar (`220–420px`), Pin toggle, Quick Connect header action, Tablet slide-over drawer | Create |
| `src/renderer/src/components/sessions/SessionManagerView.vue` | Thin Classic composition of `SitesListPanel (variant="card")` + `ConnectWorkspacePanel` | Modify |
| `src/renderer/src/components/sessions/SiteRow.vue` | Add `singleClickConnect?: boolean` prop for connected-sidebar 1-click switch/connect | Modify |
| `src/renderer/src/components/shell/ActivityRail.vue` | `48px` Left Activity Rail (6 Primary Surfaces + 3 App Utilities, badges, left accent bar) | Create |
| `src/renderer/src/components/companion/CompanionTrigger.vue` | Add `placement: 'rail' \| 'compact-banner'` support (anchored right of rail; bottom-centered banner at `< 768px`) | Modify |
| `src/renderer/src/components/shell/BottomStatusBar.vue` | `28px` status strip (`Transfers` live speed/count, `Activity`, `Edits`, host status, Quick Layout Switcher popover) | Create |
| `src/renderer/src/composables/useDockState.ts` | Sync `openDock()` / `collapseDock()` with `ui.toolPlacement === 'full'` and compact surface state | Modify |
| `src/renderer/src/components/shell/BottomDock.vue` | Dual-mode header (`workbench` focused 32px bar / `0px` collapsed vs `classic` 7-tab bar), non-intrusive transfer auto-open | Modify |
| `src/renderer/src/components/files/FilePane.vue` | Hide Local to `0px` when `!showLocalPane && showActivityRail` + accessible `Show Local` button on Remote header | Modify |
| `src/renderer/src/components/shell/MobileBottomNav.vue` | `56px` `< 768px` Bottom Nav (`Sites`, `Files`, `Terminal`, `Logs`, `More` sheet, `>= 44px` targets, floating Transfers pill) | Create |
| `src/renderer/src/components/shell/SiteTabBar.vue` | Slim Workbench mode, conditional Sites toggle when `!showActivityRail && sitesSidebarEnabled`, `< 768px` compact tab switcher | Modify |
| `src/renderer/src/components/shell/LayoutPickerDialog.vue` | One-time visual layout picker (3 SVG wireframe cards, live backdrop preview, Cancel rollback, inline 4 Custom toggles) | Create |
| `src/renderer/src/App.vue` | Unified parameterized shell, `Ctrl+B` shortcut, `[Local \| Remote]` compact toggle, `LayoutPickerDialog` gating | Modify |
| `src/renderer/src/components/shell/SettingsDialog.vue` | `Workspace Layout` section in Appearance, map `Dock position` to `toolPlacement`, hide `showInDock` in Workbench | Modify |
| `src/renderer/src/components/companion/CompanionPanel.vue` | Hide `showInDock` toggle when `ui.showActivityRail === true` | Modify |
| `src/renderer/src/components/shell/CommandPalette.vue` + `ShortcutsDialog.vue` | Layout commands and `Ctrl+B` cheat-sheet entry | Modify |
| `DESIGN.md` + `.claude/PROJECT_MAP.md` | Document Modern Workbench shell, breakpoints, and layout keys | Modify |

---

### Task 1: Layout State, Presets, Quick Toggles & Viewport Breakpoint

**Files:**
- Modify: `src/renderer/src/stores/ui.store.ts`
- Create: `src/renderer/src/composables/useViewportBreakpoint.ts`
- Create: `src/renderer/src/composables/useLayoutPickerDialog.ts`
- Modify: `src/renderer/src/stores/ui.store.test.ts`
- Create: `src/renderer/src/composables/__tests__/useViewportBreakpoint.test.ts`

**Interfaces:**
- Consumes: `readStored`, `writeStored` from `src/renderer/src/utils/uiPref.ts`.
- Produces:
  - Types & constants in `src/renderer/src/stores/ui.store.ts`:
    - `export type LayoutPreset = 'workbench' | 'classic' | 'custom'`
    - `export type ToolPlacement = 'bottom' | 'right' | 'full'`
    - `export type SitesSidebarMode = 'page' | 'auto' | 'pinned'`
    - `export type CompactSurface = 'sites' | 'files' | 'terminal' | 'tail' | 'monitor' | 'tunnels' | 'transfers' | 'activity' | 'edits'`
    - `export interface LayoutSnapshot { layoutPreset: LayoutPreset; showActivityRail: boolean; sitesSidebarEnabled: boolean; sitesSidebarPinned: boolean; showLocalPane: boolean; toolPlacement: ToolPlacement; dockPosition: DockPosition }`
    - `export const MIN_SITES_SIDEBAR_WIDTH = 220`, `DEFAULT_SITES_SIDEBAR_WIDTH = 268`, `MAX_SITES_SIDEBAR_WIDTH = 420`
    - `export function clampSitesSidebarWidth(px: number): number`
  - Store state in `useUiStore`: `layoutPreset`, `showActivityRail`, `sitesSidebarEnabled`, `sitesSidebarPinned`, `sitesSidebarWidth`, `toolPlacement`, `layoutPickerSeen`, `sitesSidebarOpen`, `compactSurface`, `compactFileSide`.
  - Store getter: `sitesSidebarMode: SitesSidebarMode` (`!sitesSidebarEnabled ? 'page' : sitesSidebarPinned ? 'pinned' : 'auto'`).
  - Store actions:
    - `applyLayoutPreset(preset: 'workbench' | 'classic'): void`
    - `setShowActivityRail(enabled: boolean, markCustom?: boolean): void`
    - `setSitesSidebarMode(mode: SitesSidebarMode, markCustom?: boolean): void`
    - `setShowLocalPane(show: boolean, markCustom?: boolean): void`
    - `setToolPlacement(placement: ToolPlacement, markCustom?: boolean): void`
    - `setSitesSidebarOpen(open: boolean): void`
    - `toggleSitesSidebar(): void`
    - `setSitesSidebarWidth(px: number): void`
    - `setLayoutPickerSeen(seen: boolean): void`
    - `setCompactSurface(surface: CompactSurface): void`
    - `setCompactFileSide(side: 'local' | 'remote'): void`
    - `snapshotLayout(): LayoutSnapshot`
    - `restoreLayoutSnapshot(snap: LayoutSnapshot): void`
  - Composable `useViewportBreakpoint()` returning `{ width: Ref<number>, tier: ComputedRef<'desktop' | 'tablet' | 'compact'>, isDesktop: ComputedRef<boolean>, isTablet: ComputedRef<boolean>, isCompact: ComputedRef<boolean> }` (`desktop >= 1024`, `tablet 768..1023`, `compact < 768`).
  - Composable `useLayoutPickerDialog()` returning `{ isOpen: Ref<boolean>, open: () => void, close: () => void }` (matching `useSettingsDialog.ts`).

- [ ] **Step 1: Write failing unit tests in `ui.store.test.ts` and `useViewportBreakpoint.test.ts`**

Add tests in `src/renderer/src/stores/ui.store.test.ts`:
```ts
it('defaults fresh installs to workbench preset with layoutPickerSeen false', () => {
  const ui = useUiStore()
  expect(ui.layoutPreset).toBe('workbench')
  expect(ui.showActivityRail).toBe(true)
  expect(ui.sitesSidebarEnabled).toBe(true)
  expect(ui.sitesSidebarPinned).toBe(false)
  expect(ui.showLocalPane).toBe(true)
  expect(ui.toolPlacement).toBe('bottom')
  expect(ui.layoutPickerSeen).toBe(false)
})

it('preserves upgrading users existing showLocalPane and dockPosition on boot', () => {
  localStorage.setItem('ferry:ui:showLocalPane', 'false')
  localStorage.setItem('ferry:ui:dockPosition', 'right')
  const ui = useUiStore()
  expect(ui.layoutPreset).toBe('workbench')
  expect(ui.showLocalPane).toBe(false)
  expect(ui.dockPosition).toBe('right')
  expect(ui.toolPlacement).toBe('right')
})

it('applyLayoutPreset switches atomically between workbench and classic, and custom setters flip preset to custom', () => {
  const ui = useUiStore()
  ui.applyLayoutPreset('classic')
  expect(ui.layoutPreset).toBe('classic')
  expect(ui.showActivityRail).toBe(false)
  expect(ui.sitesSidebarEnabled).toBe(false)

  ui.setToolPlacement('full', true)
  expect(ui.layoutPreset).toBe('custom')
  expect(ui.toolPlacement).toBe('full')
  expect(ui.dockPosition).toBe('bottom')
})

it('everyday toggleLocalPane and toggleDockPosition do not overwrite layoutPreset', () => {
  const ui = useUiStore()
  expect(ui.layoutPreset).toBe('workbench')
  ui.toggleLocalPane()
  expect(ui.showLocalPane).toBe(false)
  expect(ui.layoutPreset).toBe('workbench')
  ui.toggleDockPosition()
  expect(ui.dockPosition).toBe('right')
  expect(ui.toolPlacement).toBe('right')
  expect(ui.layoutPreset).toBe('workbench')
})

it('snapshotLayout and restoreLayoutSnapshot round-trip all layout fields cleanly', () => {
  const ui = useUiStore()
  ui.applyLayoutPreset('classic')
  const snap = ui.snapshotLayout()
  ui.applyLayoutPreset('workbench')
  ui.setSitesSidebarMode('pinned', true)
  ui.setToolPlacement('full', true)
  ui.restoreLayoutSnapshot(snap)
  expect(ui.snapshotLayout()).toEqual(snap)
})

it('hydrateFromPrefs restores persisted layout keys and clamps sitesSidebarWidth', () => {
  const ui = useUiStore()
  ui.hydrateFromPrefs({
    'ferry:ui:layoutPreset': 'custom',
    'ferry:ui:showActivityRail': 'false',
    'ferry:ui:sitesSidebarEnabled': 'true',
    'ferry:ui:sitesSidebarPinned': 'true',
    'ferry:ui:sitesSidebarWidth': '999',
    'ferry:ui:toolPlacement': 'full',
    'ferry:ui:layoutPickerSeen': 'true'
  })
  expect(ui.layoutPreset).toBe('custom')
  expect(ui.showActivityRail).toBe(false)
  expect(ui.sitesSidebarMode).toBe('pinned')
  expect(ui.sitesSidebarWidth).toBe(420)
  expect(ui.toolPlacement).toBe('full')
  expect(ui.layoutPickerSeen).toBe(true)
})
```

Create `src/renderer/src/composables/__tests__/useViewportBreakpoint.test.ts` testing `desktop` (`1024`), `tablet` (`768`, `1023`), and `compact` (`767`, `380`) transitions on `window` resize events.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/renderer/src/stores/ui.store.test.ts src/renderer/src/composables/__tests__/useViewportBreakpoint.test.ts`
Expected: FAIL with missing exports / undefined properties.

- [ ] **Step 3: Implement layout state in `ui.store.ts`, `useViewportBreakpoint.ts`, and `useLayoutPickerDialog.ts`**

- Add storage keys `ferry:ui:layoutPreset`, `ferry:ui:showActivityRail`, `ferry:ui:sitesSidebarEnabled`, `ferry:ui:sitesSidebarPinned`, `ferry:ui:sitesSidebarWidth`, `ferry:ui:toolPlacement`, `ferry:ui:layoutPickerSeen` using `readStored` / `writeStored`.
- `loadToolPlacement()` falls back to `loadDockPosition()` (`'bottom' | 'right'`) when `ferry:ui:toolPlacement` is absent so upgrading users keep their right-dock setting.
- `setToolPlacement('bottom' | 'right', ...)` also syncs `this.dockPosition` and persists `ferry:ui:dockPosition`; `setToolPlacement('full', ...)` leaves `this.dockPosition` intact as the split-orientation fallback.
- `toggleDockPosition()` flips `dockPosition` (`'bottom' <-> 'right'`) and syncs `toolPlacement` to the same value without changing `layoutPreset`.
- Update `hydrateFromPrefs()` to restore all 7 new keys.
- Implement `useViewportBreakpoint.ts` (shared module-level reactive width ref with single window `resize` listener) and `useLayoutPickerDialog.ts` (shared `ref(false)` matching `useSettingsDialog.ts`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/renderer/src/stores/ui.store.test.ts src/renderer/src/composables/__tests__/useViewportBreakpoint.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/stores/ui.store.ts src/renderer/src/stores/ui.store.test.ts src/renderer/src/composables/useViewportBreakpoint.ts src/renderer/src/composables/__tests__/useViewportBreakpoint.test.ts src/renderer/src/composables/useLayoutPickerDialog.ts
git commit -m "feat: add layout presets, quick toggles, and responsive breakpoint state"
```

---

### Task 2: Lower Desktop Window Minimum Width to `380px`

**Files:**
- Modify: `neutralino.config.json:49`
- Modify: `src/renderer/src/utils/windowBounds.ts:8`
- Modify: `src/renderer/src/utils/windowBounds.test.ts`

**Interfaces:**
- Produces: `MIN_WINDOW_WIDTH = 380` in `src/renderer/src/utils/windowBounds.ts`, `"minWidth": 380` in `neutralino.config.json`.

- [ ] **Step 1: Update/add failing tests in `src/renderer/src/utils/windowBounds.test.ts`**

Add assertions verifying:
```ts
it('allows narrow desktop widths down to 380px and clamps narrower values to 380px', () => {
  expect(MIN_WINDOW_WIDTH).toBe(380)
  const narrow = clampWindowBounds({ x: 0, y: 0, width: 420, height: 700, isMaximized: false })
  expect(narrow.width).toBe(420)
  const tooNarrow = clampWindowBounds({ x: 0, y: 0, width: 280, height: 700, isMaximized: false })
  expect(tooNarrow.width).toBe(380)
})
```
Update any existing assertion in `windowBounds.test.ts` that hardcodes `900` for `MIN_WINDOW_WIDTH`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/renderer/src/utils/windowBounds.test.ts`
Expected: FAIL (`expected 900 to be 380`).

- [ ] **Step 3: Update `MIN_WINDOW_WIDTH = 380` in `windowBounds.ts` and `"minWidth": 380` in `neutralino.config.json`**

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/renderer/src/utils/windowBounds.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add neutralino.config.json src/renderer/src/utils/windowBounds.ts src/renderer/src/utils/windowBounds.test.ts
git commit -m "feat: lower desktop window minWidth to 380px for compact layout"
```

---

### Task 3: Decompose `SessionManagerView` into `SitesListPanel`, `ConnectWorkspacePanel` & `SitesSidebar`

**Files:**
- Modify: `src/renderer/src/components/sessions/SiteRow.vue:7-97`
- Create: `src/renderer/src/components/sessions/SitesListPanel.vue`
- Create: `src/renderer/src/components/sessions/ConnectWorkspacePanel.vue`
- Create: `src/renderer/src/components/sessions/SitesSidebar.vue`
- Modify: `src/renderer/src/components/sessions/SessionManagerView.vue`
- Create: `src/renderer/src/components/sessions/__tests__/SitesSidebar.test.ts`

**Interfaces:**
- Consumes: `useUiStore` (`sitesSidebarWidth`, `sitesSidebarPinned`, `sitesSidebarOpen`, `setSitesSidebarWidth`, `setSitesSidebarOpen`, `setSitesSidebarMode`), `useSitesStore`, `useSessionsStore`.
- Produces:
  - `SiteRow.vue`: adds optional prop `singleClickConnect?: boolean` (default `false`). When `true` and `!selectMode`, `@click` emits `'connect'` instead of `'select'`, and button `title` / sr-only hint updates to `'Click or press Enter to connect'`.
  - `SitesListPanel.vue`:
    - Props: `variant?: 'sidebar' | 'card'` (default `'card'`), `selectedSiteId?: string | null`, `singleClickConnect?: boolean`, `showQuickConnectAction?: boolean`, `pinned?: boolean`, `showPinControls?: boolean`.
    - Emits: `update:selectedSiteId: [id: string | null]`, `connect: [site: Site, options?: { newTabIfBusy?: boolean; forceNewTab?: boolean }]`, `disconnect: [site: Site]`, `quickConnect: []`, `togglePin: []`, `closeSidebar: []`.
  - `ConnectWorkspacePanel.vue`:
    - Props: `selectedSite: Site | null`, `duplicatingId?: string | null`, `showBackButton?: boolean` (for `< 768px` compact return to Sites list).
    - Emits: `closeDetails: []`, `backToSites: []`, `editSite: [site: Site]`, `duplicateSite: [site: Site]`, `deleteSite: [site: Site]`, `connectSite: [site: Site, options?: { newTabIfBusy?: boolean; forceNewTab?: boolean }]`, `disconnectSite: [site: Site]`.
  - `SitesSidebar.vue`:
    - Props: `selectedSiteId?: string | null`, `isConnected: boolean`, `overlay?: boolean` (true on Tablet `768–1023px` when connected).
    - Emits: `update:selectedSiteId: [id: string | null]`, `close: []`.

- [ ] **Step 1: Write failing tests in `SitesSidebar.test.ts`**

Test:
1. When `isConnected === true`, single-clicking a `SiteRow` inside `SitesSidebar` calls `sessions.connectToSite(site)` directly (`singleClickConnect = true`).
2. When `isConnected === false`, single-clicking a `SiteRow` emits `update:selectedSiteId` without immediately calling `sessions.connectToSite` (double-click connects).
3. Clicking the Quick Connect header button (`aria-label="Quick Connect"`) calls `sessions.openNewTab()`.
4. Clicking the Pin button toggles `ui.sitesSidebarPinned`; keyboard `ArrowRight`/`ArrowLeft` on the vertical resizer updates `ui.sitesSidebarWidth` clamped to `[220, 420]`, and double-click resets to `268`.
5. When `overlay === true` (Tablet slide-over), pressing `Escape` or clicking the backdrop emits `'close'`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/renderer/src/components/sessions/__tests__/SitesSidebar.test.ts`
Expected: FAIL (`SitesSidebar.vue` not found).

- [ ] **Step 3: Implement `SiteRow.vue` update, `SitesListPanel.vue`, `ConnectWorkspacePanel.vue`, `SitesSidebar.vue`, and refactor `SessionManagerView.vue`**

- Move all saved-site list logic (search, `groupedSites`, `selectMode`, bulk export/delete, import/export menu, `SiteFormDialog`, `ImportSessionsDialog`, `ExportSshConfigDialog`, context menus) into `SitesListPanel.vue`.
  - In `variant="sidebar"`: edge-to-edge full-height column (`.ferry-glass-well` / `bg-default`) with sticky compact header (title, `+`, Import/Export, optional Quick Connect `i-lucide-zap`, Pin `i-lucide-pin`, Close `i-lucide-panel-left-close` when connected).
  - In `variant="card"`: wraps inside `<UCard>` preserving Classic `SessionManagerView`'s exact layout and `noSites` empty-state ordering.
- Move Reconnect banner, `SiteDetailsPanel` transition, Quick Connect form + Recent menu, and version footer into `ConnectWorkspacePanel.vue`.
- Build `SitesSidebar.vue` wrapping `SitesListPanel` (`variant="sidebar"`) with a right-edge drag & keyboard resizer (`role="separator"`, `aria-orientation="vertical"`, `aria-label="Resize Sites sidebar"`, `220..420px`) and Tablet `overlay` slide-over drawer wrapper with backdrop + `Esc` close.
- Refactor `SessionManagerView.vue` to compose `SitesListPanel (variant="card")` + `ConnectWorkspacePanel` so Classic mode keeps 100% parity with zero duplicated logic.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/renderer/src/components/sessions/__tests__/SitesSidebar.test.ts src/renderer/src/components/sessions/__tests__/SiteRow.test.ts src/renderer/src/components/sessions/__tests__/SiteDetailsPanel.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/components/sessions/SiteRow.vue src/renderer/src/components/sessions/SitesListPanel.vue src/renderer/src/components/sessions/ConnectWorkspacePanel.vue src/renderer/src/components/sessions/SitesSidebar.vue src/renderer/src/components/sessions/SessionManagerView.vue src/renderer/src/components/sessions/__tests__/SitesSidebar.test.ts
git commit -m "refactor: extract SitesListPanel and ConnectWorkspacePanel and add SitesSidebar"
```

---

### Task 4: `ActivityRail.vue` & `CompanionTrigger.vue` Rail/Compact Placement

**Files:**
- Create: `src/renderer/src/components/shell/ActivityRail.vue`
- Modify: `src/renderer/src/components/companion/CompanionTrigger.vue:7-160`
- Create: `src/renderer/src/components/shell/__tests__/ActivityRail.test.ts`

**Interfaces:**
- Consumes: `useUiStore`, `useSessionsStore`, `useDockState`, `useTailStreamsStore`, `useTunnelsStore`, `useHistoryDialog`, `useSettingsDialog`, `useCompanionStore`.
- Produces:
  - `ActivityRail.vue`: `<nav aria-label="Workspace navigation">` (`w-12 shrink-0 border-r`, `.ferry-glass-chrome` / `bg-muted`).
    - Top group: `Sites`, `Files`, `Terminal`, `Log Tail` (badge `tailStreams.tabs.length`), `Monitor`, `Tunnels` (badge `tunnels.activeCount`).
    - Bottom group: `CompanionTrigger (placement="rail")`, `History`, `Settings`.
    - Active indicator: `2px` primary accent bar on the left edge (`bg-primary`).
  - `CompanionTrigger.vue`: extends `placement` union to `'header' | 'dock-bottom' | 'dock-right-header' | 'dock-right-rail' | 'rail' | 'compact-banner'`.
    - `'rail'`: tooltip side `'right'`; notice bubble positioned to the right of the trigger (`left: rect.right + 8px`, aligned near `bottom`).
    - `'compact-banner'`: hides trigger button (trigger lives in `MobileBottomNav`'s `More` sheet) and renders any active notice as a fixed bottom-centered compact banner (`bottom: 64px`, `left: 50%`, `transform: translateX(-50%)`, `max-w-[calc(100vw-16px)]`) right above `MobileBottomNav` — never anchored at `(0, 0)`.

- [ ] **Step 1: Write failing tests in `ActivityRail.test.ts`**

Test:
1. Renders 6 primary surface buttons (`Sites`, `Files`, `Terminal`, `Log Tail`, `Monitor`, `Tunnels`) and 3 bottom utility controls (`Companion`, `History`, `Settings`).
2. When disconnected, `Terminal`, `Log Tail`, `Monitor`, and `Tunnels` buttons are disabled.
3. When connected and `sitesSidebarEnabled === true`, clicking `Sites` calls `ui.toggleSitesSidebar()`.
4. When connected and `sitesSidebarEnabled === false` (Custom Page mode), clicking `Sites` switches to an existing disconnected tab or calls `sessions.openNewTab()`.
5. Clicking `Terminal` when connected opens the terminal tool panel via `useDockState().openDock('terminal')`; clicking `Files` collapses an open maximized tool panel and focuses the active file pane.
6. `CompanionTrigger` with `placement="compact-banner"` renders a bottom-centered notice (`bottom: 64px`) when `companion.noticeReady && companion.notice` without throwing or anchoring at `(0, 0)`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/renderer/src/components/shell/__tests__/ActivityRail.test.ts`
Expected: FAIL (`ActivityRail.vue` not found).

- [ ] **Step 3: Implement `ActivityRail.vue` and update `CompanionTrigger.vue`**

- Use crisp `48px` vertical flex layout (`justify-between py-2`), tooltips on the right (`side: 'right'`), `aria-pressed` / `aria-current`, and keyboard roving support (`onTablistKeydown` or button focus).
- Update `CompanionTrigger.vue` to handle `'rail'` and `'compact-banner'` cleanly in `updateBubblePosition()` and template.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/renderer/src/components/shell/__tests__/ActivityRail.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/components/shell/ActivityRail.vue src/renderer/src/components/companion/CompanionTrigger.vue src/renderer/src/components/shell/__tests__/ActivityRail.test.ts
git commit -m "feat: add ActivityRail navigation and Companion rail/compact notice support"
```

---

### Task 5: `BottomStatusBar.vue` (Background Drawers & Quick Layout Switcher)

**Files:**
- Create: `src/renderer/src/components/shell/BottomStatusBar.vue`
- Create: `src/renderer/src/components/shell/__tests__/BottomStatusBar.test.ts`

**Interfaces:**
- Consumes: `useUiStore`, `useSessionsStore`, `useTransferQueueStore`, `useOperationsStore`, `useEditSessionsStore`, `useDockState`, `useLayoutPickerDialog`, `formatSpeed` from `src/renderer/src/utils/format.ts`.
- Produces:
  - `BottomStatusBar.vue`: `<footer>` / `role="contentinfo"` `h-7 shrink-0 border-t` (`.ferry-glass-chrome` / `bg-muted`, `text-2xs`).
    - Left cluster: `Transfers` button (active count + live speed `tabular-nums` when transferring), `Activity` button (running pulse + count), `Edits` button (active count). Clicking toggles/opens that panel in `BottomDock` (disabled when disconnected).
    - Right cluster: Active host indicator (`sessions.activeTab.hostLabel` or `'Disconnected'`) + Quick Layout Switcher `Popover` (`Modern Workbench` | `Classic`, 4 Quick Toggles: Left Activity Rail, Sites Sidebar mode, Dual-Pane vs Remote-only, Tool Placement, plus `Open layout picker…` button calling `useLayoutPickerDialog().open()`).

- [ ] **Step 1: Write failing tests in `BottomStatusBar.test.ts`**

Test:
1. Displays `Transfers`, `Activity`, and `Edits` buttons; shows live active count and formatted transfer speed when a transfer item is running.
2. Clicking `Transfers` opens `'transfers'` in `useDockState()`; clicking it again while open collapses the dock.
3. Quick Layout Switcher popover lets the user switch between `Modern Workbench` and `Classic`, flip any of the 4 Quick Toggles (transitioning `layoutPreset` to `'custom'`), and open `LayoutPickerDialog` via `useLayoutPickerDialog().isOpen`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/renderer/src/components/shell/__tests__/BottomStatusBar.test.ts`
Expected: FAIL (`BottomStatusBar.vue` not found).

- [ ] **Step 3: Implement `BottomStatusBar.vue`**

- Keep every numeric readout `tabular-nums` (`DESIGN.md` Rule #8).
- Use Nuxt UI `Popover` (teleported to `<body>` so glass blur never nests, `DESIGN.md` Rule #2).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/renderer/src/components/shell/__tests__/BottomStatusBar.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/components/shell/BottomStatusBar.vue src/renderer/src/components/shell/__tests__/BottomStatusBar.test.ts
git commit -m "feat: add BottomStatusBar with live transfer pill and Quick Layout Switcher"
```

---

### Task 6: `BottomDock.vue` Dual-Mode Header, `toolPlacement: 'full'` & `FilePane.vue` Remote-Only Toggle

**Files:**
- Modify: `src/renderer/src/composables/useDockState.ts`
- Modify: `src/renderer/src/components/shell/BottomDock.vue`
- Modify: `src/renderer/src/components/files/FilePane.vue:200-220,1195-1255`
- Create: `src/renderer/src/components/shell/__tests__/BottomDockWorkbench.test.ts`

**Interfaces:**
- Consumes: `useUiStore` (`showActivityRail`, `toolPlacement`, `dockPosition`, `showLocalPane`, `setToolPlacement`, `toggleLocalPane`), `useViewportBreakpoint` (`isCompact`).
- Produces:
  - `useDockState()`:
    - Adds `collapseDock(): void` (sets `collapsed.value = true` and `isMaximized.value = false`, preserving persisted `ui.toolPlacement`).
    - Updates `openDock(target: DockTab): void`: sets `collapsed = false`, `tab = target`, sets `terminalEverShown = true` for `'terminal'`, sets `isMaximized = (ui.toolPlacement === 'full')`, and when `ui.toolPlacement === 'bottom'` on `'tail'`, applies `tailDockHeight(...)`.
  - `BottomDock.vue`:
    - Workbench mode (`ui.showActivityRail && !isCompact`): collapses cleanly to hidden (`v-show="!collapsed"`, `0px` height) while keeping `TerminalView` & `LogTailViewer` mounted in DOM; when open, renders a focused `32px` header with active tool icon + title (e.g. `Terminal · user@host`), inline tool controls (Terminal search), `Split Bottom` / `Split Right` / `Full View` / `Close` buttons.
    - Classic mode (`!ui.showActivityRail && !isCompact`): exact existing 7-tab strip and vertical right collapsed rail.
    - Compact mode (`isCompact`): full-height flex surface when `ui.compactSurface` is a dock tool (`terminal | tail | monitor | tunnels | transfers | activity | edits`), hidden via `v-show` when `compactSurface` is `'sites'` or `'files'` — keeping `TerminalView` mounted!
    - Transfer auto-open watcher: only calls `openDock('transfers')` when `!ui.showActivityRail && ui.toolPlacement !== 'full' && !isCompact`.
    - `Esc` key handler: when `ui.toolPlacement === 'full'`, calls `collapseDock()` (returns to Files while preserving `toolPlacement === 'full'`); when `'bottom'`/`'right'` and temporarily maximized, restores split (`isMaximized = false`).
  - `FilePane.vue`:
    - Adds `hideCompletely` computed: `props.side === 'local' && !ui.showLocalPane && ui.showActivityRail && !isCompact`. When true, local `FilePane` renders `v-show="false"` (`0px`, no double vertical rail); in Classic (`!ui.showActivityRail`), keeps the `36px` vertical `"LOCAL"` button rail.
    - On Remote `FilePane` header (leading edge before breadcrumb): renders an accessible `Show Local` icon button (`i-lucide-panel-left-open`, `aria-label="Show Local pane"`, tooltip `'Show Local pane'`) whenever `props.side === 'remote' && !ui.showLocalPane && ui.showActivityRail && !isCompact`.

- [ ] **Step 1: Write failing tests in `BottomDockWorkbench.test.ts`**

Test:
1. Toggling `ui.showActivityRail` (`true` ↔ `false`) and `isCompact` (`false` ↔ `true`) while `TerminalView` is shown does **NOT** unmount or remount `TerminalView` (assert stubbed `TerminalView` mount count stays `1`, unmount count stays `0`).
2. In Workbench mode (`showActivityRail: true`), when `collapsed === true`, `BottomDock` shell is hidden (`display: none` via `v-show`, reclaiming `36px`); when `openDock('terminal')` runs, it shows the `32px` focused header (`Terminal`) without rendering the 7-tab strip.
3. When `ui.toolPlacement === 'full'`, `openDock('terminal')` sets `isMaximized = true`, and pressing `Escape` (or calling `collapseDock()`) collapses the dock while keeping `ui.toolPlacement === 'full'`.
4. Transfer auto-open: adding a transfer while collapsed auto-opens `'transfers'` in Classic (`showActivityRail: false`, `toolPlacement: 'bottom'`), but does **NOT** auto-open in Workbench (`showActivityRail: true`), `toolPlacement: 'full'`, or `< 768px` (`isCompact: true`).
5. `FilePane` with `side="remote"`, `showLocalPane: false`, `showActivityRail: true` renders `button[aria-label="Show Local pane"]`, and clicking it sets `ui.showLocalPane = true`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/renderer/src/components/shell/__tests__/BottomDockWorkbench.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement updates in `useDockState.ts`, `BottomDock.vue`, and `FilePane.vue`**

- Keep `TerminalView` and `LogTailViewer` inside the exact same `v-show` container across all modes (`workbench`, `classic`, `compact`).
- In Workbench `BottomDock` header, clicking `Split Bottom` / `Split Right` updates `ui.setToolPlacement('bottom' | 'right')` and clears `isMaximized`; clicking `Full View` when in `'bottom'`/`'right'` toggles ephemeral `isMaximized` (`toggleMaximize()`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/renderer/src/components/shell/__tests__/BottomDockWorkbench.test.ts src/renderer/src/components/transfers/__tests__/TransferQueueBandwidth.test.ts src/renderer/src/components/files/__tests__/FilePaneKeydownFallback.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/composables/useDockState.ts src/renderer/src/components/shell/BottomDock.vue src/renderer/src/components/files/FilePane.vue src/renderer/src/components/shell/__tests__/BottomDockWorkbench.test.ts
git commit -m "feat: add dual-mode BottomDock workbench header and seamless Remote-only toggle"
```

---

### Task 7: `MobileBottomNav.vue` & `SiteTabBar.vue` Multi-Mode Updates

**Files:**
- Create: `src/renderer/src/components/shell/MobileBottomNav.vue`
- Modify: `src/renderer/src/components/shell/SiteTabBar.vue`
- Create: `src/renderer/src/components/shell/__tests__/MobileBottomNav.test.ts`

**Interfaces:**
- Consumes: `useUiStore` (`showActivityRail`, `sitesSidebarEnabled`, `sitesSidebarOpen`, `toggleSitesSidebar`, `compactSurface`, `setCompactSurface`), `useViewportBreakpoint` (`isCompact`), `useSessionsStore`, `useTransferQueueStore`, `useTailStreamsStore`, `useTunnelsStore`, `useDockState`, `useCompanionStore`, `useHistoryDialog`, `useSettingsDialog`, `useLayoutPickerDialog`.
- Produces:
  - `SiteTabBar.vue`:
    - When `!isCompact && ui.showActivityRail`: hides `CompanionTrigger`, `History`, and `Settings` from right cluster (eliminating duplication with `ActivityRail`).
    - When `!isCompact && !ui.showActivityRail && ui.sitesSidebarEnabled`: renders a leading `Sites` sidebar toggle button (`i-lucide-panel-left`, `aria-label="Toggle Sites sidebar"`) so Custom mode without Activity Rail never strands an auto-collapsed sidebar.
    - When `isCompact` (`< 768px`): renders a compact session-switcher dropdown button (showing active tab status dot + label + tab count) + `+` New Tab button + `Search` (`Ctrl+K`) button, all `>= 44px` (`min-h-11 min-w-11`).
  - `MobileBottomNav.vue`:
    - Rendered only at `< 768px` (`isCompact`), `h-14` (`56px`) `.ferry-glass-chrome` / `bg-muted` with `border-t`.
    - 5 primary tabs (`Sites`, `Files`, `Terminal`, `Logs`, `More`), each `min-h-11 min-w-11` (`>= 44px` tap target).
    - `More` opens a clean bottom popover/sheet containing `Monitor`, `Tunnels`, `Transfers`, `Activity`, `Edits`, `Companion`, `History`, `Settings`, and `Layout`.
    - When `transfers.activeCount > 0 && ui.compactSurface !== 'transfers'`, renders a compact live **Transfers pill** right above `MobileBottomNav` (`tabular-nums` active count + speed; tapping switches `compactSurface` to `'transfers'`).

- [ ] **Step 1: Write failing tests in `MobileBottomNav.test.ts`**

Test:
1. `MobileBottomNav` renders 5 navigation tabs (`Sites`, `Files`, `Terminal`, `Logs`, `More`) with `>= 44px` target classes (`min-h-11`).
2. Clicking `Terminal` when connected sets `ui.compactSurface = 'terminal'` and calls `openDock('terminal')`; `Files`, `Terminal`, and `Logs` are disabled when disconnected.
3. When a transfer is running and `compactSurface === 'files'`, the compact Transfers pill renders above the nav bar and clicking it switches `compactSurface` to `'transfers'`.
4. `SiteTabBar` hides `Settings`/`History`/`Companion` when `showActivityRail === true`; shows `button[aria-label="Toggle Sites sidebar"]` when `!showActivityRail && sitesSidebarEnabled`; renders the compact session-switcher button when `isCompact === true`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/renderer/src/components/shell/__tests__/MobileBottomNav.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `MobileBottomNav.vue` and update `SiteTabBar.vue`**

- Keep `< 768px` layout strictly free of horizontal overflow down to `320px` (`min-w-0 truncate` on session switcher label).
- Wire `MobileBottomNav`'s `Companion` item to `companion.togglePanel()`, `History` to `historyDialog.open()`, `Settings` to `settingsDialog.open()`, and `Layout` to `layoutPickerDialog.open()`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/renderer/src/components/shell/__tests__/MobileBottomNav.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/components/shell/MobileBottomNav.vue src/renderer/src/components/shell/SiteTabBar.vue src/renderer/src/components/shell/__tests__/MobileBottomNav.test.ts
git commit -m "feat: add MobileBottomNav and multi-mode SiteTabBar"
```

---

### Task 8: `LayoutPickerDialog.vue` (Wireframe Previews, Live Preview & Inline Customizer)

**Files:**
- Create: `src/renderer/src/components/shell/LayoutPickerDialog.vue`
- Create: `src/renderer/src/components/shell/__tests__/LayoutPickerDialog.test.ts`

**Interfaces:**
- Consumes: `useUiStore` (`layoutPreset`, `showActivityRail`, `sitesSidebarMode`, `showLocalPane`, `toolPlacement`, `applyLayoutPreset`, `setShowActivityRail`, `setSitesSidebarMode`, `setShowLocalPane`, `setToolPlacement`, `setLayoutPickerSeen`, `snapshotLayout`, `restoreLayoutSnapshot`), `onDialogTabKeydown` from `src/renderer/src/composables/useDialogFocusTrap.ts`.
- Produces:
  - `LayoutPickerDialog.vue`:
    - Props: `open: boolean`, `firstRun?: boolean` (true when auto-opened on first run so dismissing keeps current state & marks seen).
    - Emits: `update:open: [value: boolean]`.
    - Exact copy from spec:
      - Title: `Choose your Ferry layout`
      - Subtitle: `Ferry introduces a new Modern Workbench layout. Keep it, return to Classic, or customize your workspace. You can switch anytime in Settings or the status bar.`
      - 3 radio cards (`role="radiogroup"`, arrow-key navigable):
        1. `Modern Workbench` *(Recommended)*
        2. `Classic`
        3. `Custom`
      - Theme-aware inline SVG wireframe schematics inside each card (using CSS vars `var(--ui-bg)`, `var(--ui-bg-muted)`, `var(--ui-border)`, `var(--ui-primary)` — zero stock images, zero decorative gradients).
      - Inline 4 Quick Toggles revealed inside the same dialog when `Custom` is selected:
        1. `Left Activity Rail` (`On` / `Off`)
        2. `Sites Sidebar` (`Off (Page)` / `Auto-collapse` / `Pinned`)
        3. `File Panes` (`Dual-Pane` / `Remote-only`)
        4. `Tool Panel Placement` (`Bottom Split` / `Right Split` / `Full View`)
      - Live backdrop preview: captures `initialSnapshot = ui.snapshotLayout()` when `open` transitions `false → true`; selecting a card or flipping any toggle applies live to `ui`; clicking `Cancel` or `Esc`/`X` calls `ui.restoreLayoutSnapshot(initialSnapshot)`, marks `ui.setLayoutPickerSeen(true)`, and closes; clicking the primary CTA (`Use Modern Workbench` / `Use Classic` / `Apply custom layout`) marks `ui.setLayoutPickerSeen(true)` and keeps the live selection.

- [ ] **Step 1: Write failing tests in `LayoutPickerDialog.test.ts`**

Test:
1. Renders 3 radio cards (`Modern Workbench`, `Classic`, `Custom`) with inline `<svg>` wireframes and does not show the 4 Quick Toggles until `Custom` is chosen.
2. Selecting `Classic` updates `ui.layoutPreset` to `'classic'` live; clicking `Cancel` restores the pre-open snapshot (`workbench`, plus preserved upgrading `showLocalPane: false` and `toolPlacement: 'right'`) and marks `ui.layoutPickerSeen = true`.
3. Selecting `Custom` reveals the 4 Quick Toggles inline, flipping `File Panes` to `Remote-only` and `Tool Panel Placement` to `Full View` updates `ui` live, and clicking the primary CTA persists `layoutPreset === 'custom'` and `layoutPickerSeen === true`.
4. Dismissing via `Esc` restores the snapshot and sets `layoutPickerSeen = true` so it never re-triggers.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/renderer/src/components/shell/__tests__/LayoutPickerDialog.test.ts`
Expected: FAIL (`LayoutPickerDialog.vue` not found).

- [ ] **Step 3: Implement `LayoutPickerDialog.vue`**

- Use `<UModal>` with `onDialogTabKeydown` focus trap, `max-w-2xl`, Glass-aware overlay (`ui.glassUiEnabled ? '' : 'bg-black/45 dark:bg-black/60'`), and `prefers-reduced-motion` compliant slide reveal for the Custom toggles panel.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/renderer/src/components/shell/__tests__/LayoutPickerDialog.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/components/shell/LayoutPickerDialog.vue src/renderer/src/components/shell/__tests__/LayoutPickerDialog.test.ts
git commit -m "feat: add LayoutPickerDialog with SVG wireframes, live preview, and inline customizer"
```

---

### Task 9: Wire Unified Shell in `App.vue`, `SettingsDialog`, `CompanionPanel`, `CommandPalette` & `ShortcutsDialog`

**Files:**
- Modify: `src/renderer/src/App.vue`
- Modify: `src/renderer/src/components/shell/SettingsDialog.vue:110-125,810-925`
- Modify: `src/renderer/src/components/companion/CompanionPanel.vue` (hide `showInDock` switch when `ui.showActivityRail === true`)
- Modify: `src/renderer/src/components/shell/CommandPalette.vue:94-155`
- Modify: `src/renderer/src/components/shell/ShortcutsDialog.vue:5-17`
- Create: `src/renderer/src/components/shell/__tests__/WorkbenchShellIntegration.test.ts`

**Interfaces:**
- Consumes: All components and composables from Tasks 1–8 (`ActivityRail`, `SitesSidebar`, `ConnectWorkspacePanel`, `BottomStatusBar`, `MobileBottomNav`, `LayoutPickerDialog`, `useViewportBreakpoint`, `useLayoutPickerDialog`, `useDockState`).
- Produces:
  - `App.vue` unified shell tree:
    - Top: `<SiteTabBar />`
    - Middle row (`flex min-h-0 flex-1 overflow-hidden`):
      - `<ActivityRail v-if="!isCompact && ui.showActivityRail" />`
      - `<SitesSidebar v-if="!isCompact && showSitesSidebar" :is-connected="isConnected" :overlay="isTablet && isConnected" ... />`
      - `<main class="relative flex min-h-0 min-w-0 flex-1 flex-col">`:
        - Connection progress card (`v-if="isConnecting"`)
        - Disconnected surface (`v-if="!isConnected && !isConnecting"`):
          - Compact `< 768px`: full-screen `SitesListPanel (variant="sidebar")` or `ConnectWorkspacePanel (showBackButton)` when inspecting/quick-connecting.
          - Desktop/Tablet + `ui.sitesSidebarEnabled`: centered/edge-to-edge `ConnectWorkspacePanel` (beside the open `SitesSidebar`).
          - Desktop/Tablet + `!ui.sitesSidebarEnabled`: Classic `<SessionManagerView />`.
        - Connected surface (`v-if="hasConnectedOnce"` + `v-show="isConnected"` — **NEVER unmounted on layout/breakpoint switch!**):
          - Compact `< 768px` `[Local | Remote]` segmented bar rendered above `FilePane`s when `ui.compactSurface === 'files'` (`min-h-11` buttons).
          - `FilePane` container (`v-show="!isCompact || ui.compactSurface === 'files'"`): renders Local + Resizer + Remote (at `< 768px`, shows only `ui.compactFileSide`).
          - `<BottomDock />` (always mounted in same position inside the connected flex container).
          - Compact `< 768px` with `ui.compactSurface === 'sites'`: a connected tab renders `SitesListPanel` (`isCompact && isConnected && ui.compactSurface === 'sites'`) instead of the file panes.
      - `<CompanionPanel v-if="companion.hasOpenedOnce && effectiveCompanionMode === 'split'" mode="split" />`
    - Bottom:
      - `<BottomStatusBar v-if="!isCompact && ui.showActivityRail" />`
      - `<MobileBottomNav v-if="isCompact" />`
      - `<CompanionTrigger v-if="isCompact" placement="compact-banner" :show-notice="true" />`
    - Modals: adds `<LayoutPickerDialog v-model:open="layoutPickerDialog.isOpen.value" :first-run="!ui.layoutPickerSeen" />` gated by watcher on `[() => settingsStore.loaded, needsLegalConsent, () => ui.layoutPickerSeen]`.
    - Global shortcut: `Ctrl+B` / `Cmd+B` (outside `.xterm`, inputs, open dialogs) toggles `ui.toggleSitesSidebar()` when `ui.sitesSidebarEnabled`.
    - Active-tab / connection watcher: resets `ui.sitesSidebarOpen` to `ui.sitesSidebarPinned` on connect, sets `ui.compactSurface` to `'files'` on connect and `'sites'` on disconnect.

- [ ] **Step 1: Write failing integration tests in `WorkbenchShellIntegration.test.ts`**

Test:
1. `LayoutPickerDialog` stays closed while `needsLegalConsent === true`, and auto-opens once `settingsStore.loaded && !needsLegalConsent && !ui.layoutPickerSeen`.
2. Switching presets (`workbench` → `classic` → `custom` → `workbench`) and resizing viewport (`1280` → `600` → `1280`) while connected keeps the mounted `BottomDock` / `TerminalView` subtree intact (zero unmount/remount).
3. Pressing `Ctrl+B` outside inputs/xterm toggles `ui.sitesSidebarOpen`; pressing `Ctrl+B` inside `.xterm` does NOT toggle it.
4. `SettingsDialog` renders `Workspace Layout` preset selector + 4 Quick Toggles + `Open visual layout picker…`, maps `Tool placement` (`Bottom` / `Right` / `Full View`), and hides `"Show Companion in dock"` when `ui.showActivityRail === true`.
5. `CommandPalette` includes `Switch to Modern Workbench layout`, `Switch to Classic layout`, `Toggle Sites sidebar`, and `Open Layout Picker`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/renderer/src/components/shell/__tests__/WorkbenchShellIntegration.test.ts`
Expected: FAIL.

- [ ] **Step 3: Wire `App.vue`, `SettingsDialog.vue`, `CompanionPanel.vue`, `CommandPalette.vue`, and `ShortcutsDialog.vue`**

- Keep `App.vue`'s existing `hasConnectedOnce` + `v-show="isConnected"` invariant untouched; never wrap the connected subtree in a `v-if` branch keyed on `layoutPreset` or `isCompact`.
- Update `SettingsDialog.vue` `Appearance` tab with the `Workspace Layout` section (Preset `URadioGroup`, 4 Quick Toggles, `Open visual layout picker…` button calling `layoutPickerDialog.open()` and closing `SettingsDialog` cleanly) and replace the old 2-option `Dock position` control with `Tool placement` (`Bottom`, `Right`, `Full View`) so there are no duplicate controls.
- Hide `"Show Companion in dock"` in both `SettingsDialog.vue` (`Companion & AI` tab) and `CompanionPanel.vue` popover when `ui.showActivityRail === true`.
- Add the 4 layout actions in `CommandPalette.vue` and `['Ctrl+B', 'Toggle Sites sidebar']` in `ShortcutsDialog.vue`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/renderer/src/components/shell/__tests__/WorkbenchShellIntegration.test.ts src/renderer/src/components/shell/__tests__/CommandPalette.test.ts src/renderer/src/components/shell/__tests__/GlassUi.test.ts src/renderer/src/components/companion/__tests__/CompanionPanel.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/App.vue src/renderer/src/components/shell/SettingsDialog.vue src/renderer/src/components/companion/CompanionPanel.vue src/renderer/src/components/shell/CommandPalette.vue src/renderer/src/components/shell/ShortcutsDialog.vue src/renderer/src/components/shell/__tests__/WorkbenchShellIntegration.test.ts
git commit -m "feat: wire Modern Workbench unified shell, Settings layout controls, and shortcuts"
```

---

### Task 10: Documentation Sync & Full Verification Gate

**Files:**
- Modify: `DESIGN.md`
- Modify: `.claude/PROJECT_MAP.md`

**Interfaces:**
- Consumes: Final implemented component paths, `ferry:ui:*` keys, and breakpoint rules from Tasks 1–9.
- Produces: Up-to-date architectural documentation and green verification across `typecheck`, `test`, and `build`.

- [ ] **Step 1: Update `DESIGN.md` and `.claude/PROJECT_MAP.md`**

- Document the Modern Workbench shell architecture (Edge-to-Edge hairlines, 3 responsive breakpoints `>= 1024px` / `768–1023px` / `< 768px`, `ActivityRail`, `SitesSidebar`, `BottomStatusBar`, `MobileBottomNav`, `LayoutPickerDialog`), new `ferry:ui:*` storage keys, `minWidth: 380`, and the zero-unmount `BottomDock` dual-mode pattern.

- [ ] **Step 2: Run full typecheck**

Run: `npm run typecheck`
Expected: Exit code `0`, zero TypeScript / Vue template errors.

- [ ] **Step 3: Run full test suite**

Run: `npm test`
Expected: All unit & component tests PASS (integration tests may self-skip if Docker SSH container is not running).

- [ ] **Step 4: Run full production build**

Run: `npm run build`
Expected: Both renderer (`out/renderer/`) and sidecar (`out/sidecar/index.cjs`) build cleanly with exit code `0`.

- [ ] **Step 5: Commit documentation updates**

```bash
git add DESIGN.md .claude/PROJECT_MAP.md
git commit -m "docs: document Modern Workbench layout system and responsive breakpoints"
```
