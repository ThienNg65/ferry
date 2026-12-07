# Shared-Anchor Continuity ("One Thing Travels") Motion Plan

> **For agentic workers:** Implement this plan phase-by-phase as small, reviewable PRs. Check off each task (`- [x]`) as it lands. Keep TypeScript and Vue code clean and self-documenting without unnecessary inline or JSDoc comments (retain only tool-required pragmas such as `// @vitest-environment happy-dom`).

**Goal:** Codify and roll out Ferry's **Shared-Anchor Continuity ("One Thing Travels")** design rule (Golden Rule #14) across the Vue 3.5 renderer—eliminating bare cross-fade "muddy middle" transitions on spatial/navigation boundaries, enforcing strict `exit < enter` timings, fixing directional axis mismatches, replacing per-tab indicators with a single GPU-composited traveling indicator, removing stray `transition-all` declarations, and introducing optional pointer-only master-detail icon FLIP for site selection.

**Architecture:** Reuses existing `--ferry-motion-*` CSS tokens and `FERRY_MOTION_TOKENS` (`src/renderer/src/utils/motionTokens.ts`) with zero new runtime dependencies. Shared geometry lives in pure unit-tested helpers (`src/renderer/src/utils/travelingIndicator.ts`, `src/renderer/src/utils/sharedElementFlip.ts`) consumed via `src/renderer/src/composables/useTravelingIndicator.ts`.

**Tech Stack:** Vue 3.5, TypeScript, Nuxt UI v4.9 (Reka UI), Tailwind CSS v4.0, CSS Custom Properties (`linear()` spring, `bounce: 0`), Web Animations API, Vitest (`happy-dom`).

**Specs:**
- [DESIGN.md](../../../DESIGN.md) (Golden Rules #11, #12, #14)
- [docs/motion-system.md](../../motion-system.md)
- [02 — Styling & Tokens](../../design-system/02-styling-and-tokens.md)
- [04 — Design Patterns & Rollout](../../design-system/04-design-patterns-and-rollout.md)

---

## Global Constraints & Exclusions

- Never unmount or re-key `TerminalView.vue`, `LogTailViewer.vue`, `BottomDock.vue`, or `FilePane.vue` (`v-if="hasConnectedOnce"` + `v-show="isConnected"` split stays intact).
- Never animate individual virtualized rows (`FileRow.vue`, `TransferQueue.vue`, `TransferItem.vue`, `LogTailViewer.vue` lines, `ProcessTable.vue`).
- Never animate streaming telemetry (log lines, terminal output, monitor charts/percentages, transfer speeds).
- Never animate `filter: blur()` on or inside any container with `backdrop-filter`.
- Respect `prefers-reduced-motion: reduce` (collapse travel/scale to instant or fast opacity) and `prefers-reduced-transparency: reduce`.
- Keyboard repeat (`ArrowUp` / `ArrowDown` in `CommandPalette.vue`, `EditorQuickOpen.vue`, `FileRow.vue`, `SiteRow.vue`) updates immediately with zero trailing spring lag.
- Exclude non-mutually-exclusive button groups (`FileToolbar.vue`), multi-card option grids (`LayoutPickerDialog.vue`, `TerminalAppearanceSettings.vue`), `CompanionAvatar.vue` orb internals, and Reka UI / Nuxt UI `[data-state="open"|"closed"]` dialogs/popovers.
- Preserve Classic (`glassUiEnabled: false`) and Modern Glass (`html.ferry-glass`) parity in both Light and Dark themes.

---

## PR 1 — `feat/motion-travel-foundation` (#368: Phase 0 + Phase 1 + Phase 2)

### Phase 0: Design Rule & Documentation
- [x] Add implementation plan (`docs/superpowers/plans/2026-12-07-motion-travel-design-rule.md`).
- [x] Add **Golden Rule #14 (Shared-Anchor Continuity — "One Thing Travels")** and Documentation Map entry in `DESIGN.md`.
- [x] Add **Section 1.7** + **Transition Decision Matrix** in `docs/motion-system.md` (permitted `.fade` exceptions, single-traveler budget, directional symmetry, strict `exit < enter`, `pointer-events: none` on leaving overlays, bar vs. pill geometry rules).
- [x] Sync cross-references in `docs/design-system/02-styling-and-tokens.md` and `docs/design-system/04-design-patterns-and-rollout.md`.
- [ ] Replace the legacy "reuse `.fade-*` for every simple show/hide" guidance in `.claude/PROJECT_MAP.md` (line 145).

### Phase 1: CSS Motion Foundation & Regression Guards
- [x] Fix `.fade-leave-active` in `src/renderer/src/assets/main.css` (`140ms` -> `var(--ferry-motion-instant)` `100ms` so exit < `120ms` enter) and add `pointer-events: none`.
- [x] Fix `.dock-fade-leave-active` opacity timing in `src/renderer/src/assets/main.css` (`140ms` -> `var(--ferry-motion-instant)` `100ms` opacity / `var(--ferry-motion-exit)` `140ms` transform).
- [x] Fix `.dock-panel-*` axis symmetry in `src/renderer/src/assets/main.css` (`leave-to` translates along `calc(var(--ferry-dock-slide-x, 0px) * -1)` instead of vertical `-4px`).
- [x] Add reusable `.surface-settle-*` (`+6px` enter / `-6px` leave), `.anchor-pop-*` (individual `translate`/`scale` composing over inline `transform`), and `.slide-left-*` (`translateX(-24px)`, `pointer-events: none` on leave) transition classes in `src/renderer/src/assets/main.css`.
- [x] Add hardened static CSS regression tests in `src/renderer/src/utils/__tests__/motionRules.test.ts` (comment-stripped cascade merging, auto-discovered transition pairs, enter/leave property parity, strict `exit < enter`, token-only durations, `pointer-events: none` on leaving overlays, symmetric `.dock-panel` & `.surface-settle` axes, scoped `prefers-reduced-motion`, and Vue `transition-all` ratchet).
- [x] Replace remaining `transition-all` classes with explicit property lists in:
  - `src/renderer/src/components/shell/BottomDock.vue` (line 662)
  - `src/renderer/src/components/logs/LogTailViewer.vue` (lines 1106, 1164)
  - `src/renderer/src/components/shell/SettingsDialog.vue` (line 1485)

### Phase 2: Shared Traveling-Indicator Primitive (TDD)
- [x] Create pure helper `src/renderer/src/utils/travelingIndicator.ts` (`computeIndicatorGeometry`, `buildIndicatorStyle`, `isSameIndicatorGeometry` supporting `axis: 'x' | 'y'`, `mode: 'bar' | 'pill'`, scroll/border offset compensation, `inset`, and `flex-wrap` `rowChanged` detection).
- [x] Create composable `src/renderer/src/composables/useTravelingIndicator.ts` (tracks container ref + active selector, `ResizeObserver` snap without interrupting active glides on unchanged geometry, initial first-paint snap with `transition: none`, `document.fonts.ready` re-measure, `prefersReducedMotion()` fallback, `snapNext()` / `onKeydown()` for keyboard repeat, in-place `100ms` fade-out when no item is active, position snap on reappear).
- [x] Add unit tests: `src/renderer/src/utils/__tests__/travelingIndicator.test.ts` and `src/renderer/src/composables/__tests__/useTravelingIndicator.test.ts`.

---

## PR 2 — `feat/motion-travel-shell` (Phase 3)

### Phase 3: Shell & Primary Navigation Rollout
- [x] `src/renderer/src/components/shell/SiteTabBar.vue` (lines 290, 315–327): single traveling active-tab underline inside `<TransitionGroup>` track; retain static environment markers on inactive prod/staging tabs.
- [x] `src/renderer/src/components/shell/ActivityRail.vue` (lines 129–196): single traveling vertical bar across the mutually exclusive dock tool group (`Terminal`, `Log Tail`, `Monitor`, `Tunnels`); keep `Sites` and `Files` as independent toggle indicators.
- [x] `src/renderer/src/components/shell/BottomDock.vue` (lines 411, 523, 657): replace per-tab `.ferry-dock-tab::after` `scaleX` in `main.css` (lines 345–360) with a single traveling underline on the Classic horizontal tab strip; add single vertical indicator on the collapsed right rail and single horizontal indicator on the log tail tab strip.
- [x] `src/renderer/src/App.vue` (lines 628, 683–708): add single sliding thumb for compact `< 768px` `Local | Remote` segmented bar; switch picker overlay `<Transition name="fade">` to `<Transition name="surface-settle">` while preserving `v-if="hasConnectedOnce"` + `v-show="isConnected"`.
- [x] `src/renderer/src/components/shell/MobileBottomNav.vue` (lines 99–140): single traveling top indicator across `Sites`, `Files`, `Terminal`, `Logs`.
- [x] `src/renderer/src/components/companion/CompanionTrigger.vue` (line 189): switch notice bubble `<Transition name="fade">` to `<Transition name="anchor-pop">` with `--ferry-anchor-x` / `--ferry-anchor-y` derived from `placement`.
- [x] `src/renderer/src/components/sessions/SitesSidebar.vue` (lines 184–209): wrap tablet `overlay` drawer in `<Transition name="slide-left">` with a fast `.fade` backdrop.

---

## PR 3 — `feat/motion-travel-secondary` (Phase 4)

- [x] `src/renderer/src/components/shell/SettingsDialog.vue` (line 826): single traveling vertical indicator across the 6 settings section tabs (`v-show` panels preserved).
- [x] `src/renderer/src/components/companion/CompanionPanel.vue` (line 678): single equal-width sliding pill across `views` tabs.
- [x] `src/renderer/src/components/files/editor/EditorTabBar.vue` (line 52): single traveling underline inside the horizontal scroll strip.
- [x] `src/renderer/src/components/logs/LogTailViewer.vue` (line 815): single traveling thumb for `Filter by log level` (auto-snaps on `flex-wrap` row change).
- [x] `src/renderer/src/components/sessions/SiteFormDialog.vue` (line 535): single traveling tab indicator (`General` / `Tunnels`).
- [x] `src/renderer/src/components/shell/LegalConsentDialog.vue` (line 94): single traveling tab indicator across legal documents.
- [x] `src/renderer/src/components/files/FileList.vue` (lines 56–83): make WAAPI directory navigation animation depth-aware (deeper path enters from `+6px`, parent path enters from `-6px`).

---

## PR 4 — `feat/motion-travel-site-flip` (Phase 5)

- [x] `src/renderer/src/components/sessions/ConnectWorkspacePanel.vue` (line 289): keep the `.ferry-glass-card` shell stationary when switching between two selected sites instead of unmounting/remounting the outer card via `mode="out-in"`.
- [x] Create `src/renderer/src/utils/sharedElementFlip.ts` + unit test for pointer-only WAAPI FLIP (`getBoundingClientRect` invert -> play, mid-flight cancel on rapid clicks, reduced-motion no-op).
- [x] Wire `SiteRow.vue` icon badge (`data-site-icon-id`) -> `SiteDetailsPanel.vue` header badge on pointer/touch selection only (skip on keyboard arrow navigation).

---

## Verification & Manual QA Matrix

**Automated checks (per PR):**
- `npm run test` (`vitest run`)
- `npm run typecheck` (`vue-tsc --build --noEmit && tsc --build tsconfig.node.json --noEmit`)
- `npm run build` (`build:renderer && build:sidecar`)

**Manual checks (Desktop / Tablet / Compact):**
- Modern Glass (`glassUiEnabled: true`) and Classic (`false`), Light and Dark themes.
- Rapid mid-flight tab clicks across `SiteTabBar`, `BottomDock`, `ActivityRail`, `SettingsDialog`, `EditorTabBar` (no jump to `0`, no stuck indicator).
- Continuous pointer drag on `FilePane` splitter and `BottomDock` height (`!transition-none` stays active).
- Held `ArrowUp` / `ArrowDown` in `FileList`, `CommandPalette`, and `SiteRow` (zero trailing lag).
- OS `prefers-reduced-motion: reduce` and `prefers-reduced-transparency: reduce`.
- Active SSH session switching dock tabs and disconnecting/reconnecting (`TerminalView` `xterm.js` scrollback and fit intact).
