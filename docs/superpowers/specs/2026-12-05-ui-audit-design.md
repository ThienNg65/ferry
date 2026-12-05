# UI/UX audit: tables, streams, dashboard, colors

## Context
The user ran a general audit against a checklist in four areas (tables, streams, dashboards, colors) and asked for every real gap in Ferry to be closed. There is no single pain point behind it. Exploration showed Ferry already meets much of the checklist. This document covers only the gaps.

- **Approach picked: A.** Settle shared conventions once, then sweep each area.
- **Glow stays.** The companion orb (`CompanionAvatar.vue`) and the optional glass theme (`main.css` 468-682) are deliberate brand touches and are left untouched, at the user's request.

Approved 2026-12-05.

## Goals / non-goals
- **Goals:** consistent tables, consistent icon sizing, a Monitor panel with one primary number and a baseline, one state-to-color map, readable text on amber.
- **Non-goals:**
  - Companion orb and glass theme.
  - Accent presets.
  - The companion's simulated typewriter reveal. It concerns timing, not fake data.
  - New chart libraries.
- **Anti-goals:**
  - Animating layout on virtualized lists or the Monitor (CLAUDE.md rule).
  - Changing row heights in a way that breaks the `@tanstack/vue-virtual` size estimates without updating them.
  - Any visual regression in the glass theme.

## Approaches considered
- **A, rules then sweep (picked).** Consistency holds because later code reuses the rules.
- **B, four area PRs.** Rejected: sublines and icon sizes overlap between areas.
- **C, violations only.** Rejected: it skips the Monitor and stream work the audit asked for.

## Part 1: shared rules (one place each)
1. **Subline style.** Secondary text under a primary cell goes from `text-2xs text-muted` to `text-meta text-toned` (11px to 12px). Both tokens use a 1rem line height (`main.css:24-27`), so row heights and virtualizer estimates do not change. `main.css` does not override `text-toned`, and the project already set muted to neutral-600 in light mode, which is Nuxt's toned value. So add `--ui-text-toned` overrides: neutral-700 in light, neutral-300 in dark, and in glass mode one step brighter than its muted mix (`main.css:570`). This affects only 3 existing `text-toned` uses; check them. Apply to `TransferItem.vue:133`, `ActivityItem.vue`, `HistoryDialog.vue` meta, `SiteRow.vue:97` and `ImportSessionsDialog.vue`. Use Tailwind classes directly; add no wrapper component.
2. **Icon size scale.** Inline with text: `size-3.5`. Toolbar and header buttons: `size-4`. Empty states: `size-8`. Normalize the outliers, including `MonitorPanel.vue:247` (clock `size-3`), `LogTailViewer.vue:858` (`size-3`) and `:1178` (`size-4` banner). Leave the inline SVGs (orb, layout wireframes) alone.
3. **Table header style.** Every header row gets `border-b border-default text-meta font-medium text-muted` and a tinted background that keeps any existing glass branch: FileList uses `bg-muted/20` normally and `bg-muted/60` in glass mode, and ProcessTable gets the same pair. The active sort column uses `text-highlighted` plus a chevron in `text-primary`.
   - `FileList.vue` header (269-332): add `text-primary` to the chevron.
   - `ProcessTable.vue:125`: add the header background.
4. **State-to-color map.** Running = primary, done = success, failed = error, cancelled or skipped = neutral, attention = warning.
   - `TransferItem.vue:40-50`: cancelled changes from warning to neutral, matching `HistoryDialog.vue:67-71`.
5. **Dark text on yellow/amber.** Any solid `bg-warning` uses `text-neutral-950` (or `text-black`), never `text-inverted`.
   - `LogTailViewer.vue:996` and `:1010` (current search match).
   - Tinted `bg-warning/10-20` surfaces keep their text, but `text-warning` on a tint in light mode must reach 4.5:1. If it doesn't, switch that text to `text-default` and put the color in the icon.
6. **Accent text contrast.** `text-primary` already maps to primary-600 in light mode and primary-400 in dark (`main.css:77,86`). Settings accepts any custom hex (`SettingsDialog.vue:365-412`) as well as the presets, so checking only the presets is not enough. In the runtime ramp (`ui.store.ts:329-338`), choose the `--ui-primary` shade per mode as the first that reaches 4.5:1 against the page background: 600, 700 or 800 in light; 400, 300 or 200 in dark. This also recolors `bg-primary` buttons, the Local/Remote toggle and the resize divider. That is intended, because white text on primary buttons needs the same contrast. Add a unit test for the shade picker.

## Part 2: per-area sweep
**Tables**
- `CompareDialog.vue:244-262`: right-align the size columns and their headers.
- `TransferItem.vue`: the file name gets `min-w-0 truncate`, and the "in dir" text gives way first.
- `SyncDialog.vue` delete rows: replace `break-all` with `truncate` plus a `title` tooltip.
- `HistoryDialog.vue`: no change beyond the subline style.
- Row spacing: comfortable density stays `py-1.5`. Check the Process table (`text-2xs`, 30px fixed) and raise it to `text-meta` with a 30px row if that fits; otherwise leave it.

**Streams (log tail, terminal, transfers)**
- Icon sizing per rule 2.
- Counts: footer and level-filter counts in `LogTailViewer.vue` (814-842, 1154-1157) use compact notation (1.2K), with the exact value in a `title`. Add `formatCount = (n) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n)` next to `formatBytes` in `utils/format.ts`, plus a small test.
- Clarity: give icon-only controls in `LogTailControls.vue` and `TerminalView.vue:405` (the floating pill) a tooltip or label wherever they lack one.

**Dashboard (`MonitorPanel.vue`, the only one)**
- Break the three equal cards (369-560). CPU becomes the primary block: a larger `text-2xl` number plus the sparkline. Memory and Storage drop into a compact secondary row of labeled bars below or beside it, with no card chrome.
- Comparison for CPU: a delta against the average of the history ring. The window is `HISTORY_LENGTH` (90 samples, `monitor.store.ts:10`) × `intervalMs` (default 2s, selectable from 1s to 30s). Compute the label from those values, e.g. "+12 pts vs 3m avg"; never hardcode it.
- Sparkline gradient: replace the `linearGradient` area fill (410-416) with a flat fill at about 0.12 opacity. "Remove gradients" applies here; only the orb and the glass theme are exempt. The skeleton shimmer (`main.css:737-745`) is a loading affordance and stays. Load gets a 1m vs 15m trend arrow, using data already in the header.
- Threshold baselines: thin tick marks at 75% and 90% on the memory and storage bars, and a dashed 75% line in the sparkline. These are the thresholds already in `usageTone` (`monitorHelpers.ts:32-36`).
- Direct labels: draw the memory bar segment labels (Used, Cache) on or next to their segments when wide enough, otherwise in the tooltip. Remove the dot legend (505-527); swap stays as a short text item.
- Fewer colors: keep the single hue (tone color plus primary tints); it is already compliant.
- Numbers: `formatBytes` already rounds to one decimal. CPU drops `toFixed(1)` and becomes an integer to match memory and storage.

**Colors:** rules 4-6 above.

## Left to the builder
- The exact Monitor layout at narrow widths, below the 720px container query.
- Whether the sparkline baseline is dashed or a faint fill.
- Tooltip wording.

## Verification
- `npm run typecheck`, `npm test` (including the new `formatCount` test), `npm run build`.
- `npm run dev`. Check light, dark and glass themes on these screens: file panes (sort chevron, header background), transfer queue (long names truncate, cancelled is grey), Compare dialog (sizes right-aligned), log tail (current search match readable in light mode, compact counts), Monitor (primary CPU number, delta, thresholds, labeled memory bar).
- Check contrast for each accent preset with the DevTools contrast checker on a `text-primary` link in light and dark.
- Confirm the virtualized lists still scroll without jumps after the subline and row changes, especially TransferQueue (`estimateSize` 68) and ProcessTable (30px fixed).
