# Tail Log Performance, 2-Log Free Limit & Raw Format Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Increase the Free tier concurrent live log tail limit from 1 to 2, add a toggleable Raw Format mode (disabling color/level/timestamp formatting), and eliminate tail log UI lag during active streaming.

**Architecture:** Raise `FREE_MAX_ACTIVE_TAILS` from `1` to `2` in shared license constants and update IPC/store/dialog tests. Fix the root causes of renderer lag by eliminating per-flush cloning of 5,000 `ParsedTailLine` objects in `reconcileTailLines` (preserving `v-memo` hits), skipping `measureElement` DOM reads when line wrapping is off, memoizing `hasJsonLine`, removing streaming count-triggered `getBoundingClientRect` in `useTravelingIndicator`, and coalescing `scrollToBottom`/`updateThumb` to `requestAnimationFrame`. Add a persisted `rawFormat` toggle (`ferry:tail:rawFormat`) in `LogTailViewer.vue` (exposed in both the row-2 toolbar and overflow menu) that skips `parseLogLevel`, level badges/tints, JSON chips, timestamp splitting, and date dividers.

**Tech Stack:** TypeScript, Vue 3.5, Pinia, TanStack Virtual (`@tanstack/vue-virtual`), Nuxt UI v4, Tailwind CSS v4, Vitest.

**Spec:** User request in session (no separate spec document).

## Global Constraints

- Follow all 15 Golden Rules in `DESIGN.md` (zero `backdrop-filter` on Layer 1 panels or virtualized rows, no layout property animations on virtualized lists, `4px/8px` spacing, 3-step radius scale).
- Do not add code comments when implementing code (no inline, block, JSDoc, or explanatory comments). Leave existing comments untouched unless removing the code they describe.
- Use Conventional Commits (`feat:`, `fix:`, `perf:`, `test:`) with zero AI attribution (`Co-Authored-By`, `Generated with`, or AI trailers are forbidden).
- Verify with `npm run typecheck`, `npm test`, and `npm run build` after implementation.

## Review Focus

- **Rolling-buffer eviction + `v-memo` stability:** When the 5,000-line buffer evicts old lines, retained `ParsedTailLine` items must keep their exact object identity (`===`) so `v-memo` does not miss and re-render all visible rows on every flush; line numbers, selection, and pins must still reflect `sequence - droppedCount`.
- **Toggling `rawFormat` mid-stream:** Switching from `rawFormat = true` back to `false` must re-parse existing buffered lines' `LogLevel` instead of leaving them stuck as `'default'`, and switching `false -> true` must clear active `levelFilter` (or bypass it) so lines don't stay hidden.
- **Line-wrap + date-divider height measurement:** Skipping `measureElement` in non-wrapped mode must still measure rows that have a `dateDividers[index]` banner (which adds `h-5`), otherwise virtualizer offsets drift.
- **Free tier 2-log cap consistency:** Both sidecar (`tail.ipc.ts`) and renderer (`tailStreams.store.ts`, `TailLimitDialog.vue`) must enforce `FREE_MAX_ACTIVE_TAILS = 2`, allowing 2 concurrent live tails on Free and gating the 3rd.
- **Hidden inactive tail tabs:** Inactive tabs kept mounted via `v-show` must not schedule `rAF` scroll/thumb work or `measureElement` while hidden, and must catch up cleanly when reactivated.

---

### Task 1: Increase Free Tier Concurrent Tail Limit from 1 to 2

**Files:**
- Modify: `src/shared/license.ts:3`
- Test: `src/main/ipc/tail.ipc.test.ts:100-110`
- Test: `src/main/ipc/licenseGating.ipc.test.ts:126-131,306-324`
- Test: `src/renderer/src/stores/tailStreams.store.test.ts:360-407`
- Test: `src/renderer/src/components/shell/__tests__/TailLimitDialog.test.ts:62-198`

**Interfaces:**
- Consumes: `FREE_MAX_ACTIVE_TAILS` from `src/shared/license.ts`
- Produces: `export const FREE_MAX_ACTIVE_TAILS = 2`

- [ ] **Step 1: Update `tail.ipc.test.ts`, `licenseGating.ipc.test.ts`, `tailStreams.store.test.ts`, and `TailLimitDialog.test.ts` to expect 2 concurrent tails on Free**

In `src/main/ipc/tail.ipc.test.ts`:
- Update `'gates tail:start on Free once 1 active tail is running and unlocks on Pro'` to mock `tailManagerMock.activeCount.mockReturnValue(2)` and assert `message` contains `'2 of 2'`.

In `src/main/ipc/licenseGating.ipc.test.ts`:
- Line 126-130: mock `tailMock.activeCount.mockReturnValue(2)` and assert `'2 of 2'`.
- Line 306-324: rename describe/test to reflect 2-log cap (`for (let i = 0; i < 2; i++)`), gate the 3rd (`'/var/log/2'`), stop one, and allow `'/var/log/2'`.

In `src/renderer/src/stores/tailStreams.store.test.ts`:
- Update the Free-cap test (around lines 360-407) so 2 live logs are allowed on Free, the 3rd triggers `TailLimitDialog`, and the mocked `IpcError` message reads `'2 of 2 free live logs are running'`.

In `src/renderer/src/components/shell/__tests__/TailLimitDialog.test.ts`:
- Update the 3 tests (`stops a single row`, `awaits all tail:stop calls`, `opens UpgradeProDialog`) to open 2 logs on Free before the 3rd triggers `TailLimitDialog`, and update `'3 of 3 free live logs'` in the `sidecarMessage` test if desired (or keep any string since it tests `sidecarMessage` pass-through).

- [ ] **Step 2: Run the affected tests to verify they fail against `FREE_MAX_ACTIVE_TAILS = 1`**

Run: `npx vitest run src/main/ipc/tail.ipc.test.ts src/main/ipc/licenseGating.ipc.test.ts src/renderer/src/stores/tailStreams.store.test.ts src/renderer/src/components/shell/__tests__/TailLimitDialog.test.ts`
Expected: FAIL (limit is still 1).

- [ ] **Step 3: Update `FREE_MAX_ACTIVE_TAILS` in `src/shared/license.ts`**

Change `export const FREE_MAX_ACTIVE_TAILS = 1` to `export const FREE_MAX_ACTIVE_TAILS = 2`.

- [ ] **Step 4: Run the affected tests to verify they pass**

Run: `npx vitest run src/main/ipc/tail.ipc.test.ts src/main/ipc/licenseGating.ipc.test.ts src/renderer/src/stores/tailStreams.store.test.ts src/renderer/src/components/shell/__tests__/TailLimitDialog.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/license.ts src/main/ipc/tail.ipc.test.ts src/main/ipc/licenseGating.ipc.test.ts src/renderer/src/stores/tailStreams.store.test.ts src/renderer/src/components/shell/__tests__/TailLimitDialog.test.ts
git commit -m "feat(tail): increase free concurrent live log limit to 2"
```

---

### Task 2: Eliminate Per-Flush Object Cloning in `reconcileTailLines` & Support `rawFormat`

**Files:**
- Modify: `src/renderer/src/utils/tailLineCache.ts:1-61`
- Test: `src/renderer/src/utils/tailLineCache.test.ts:1-38`

**Interfaces:**
- Produces:
  - `ParsedTailLine` (`sequence: number`, `text: string`, `level: LogLevel`, optional/removed `originalIndex` — see Step 3)
  - `TailLineCache` (`lines: readonly string[]`, `dropped: number`, `rawFormat: boolean`, `items: ParsedTailLine[]`)
  - `reconcileTailLines(lines: readonly string[], dropped: number, previous: TailLineCache | null, rawFormat?: boolean): TailLineCache`

- [ ] **Step 1: Write failing tests in `src/renderer/src/utils/tailLineCache.test.ts`**

Add tests asserting:
1. On eviction (`dropped` increases from `0` to `1`), retained items keep strict object identity (`expect(second.items[0]).toBe(first.items[1])` and `expect(second.items[1]).toBe(first.items[2])`) with unchanged `sequence` (`1`, `2`).
2. When `rawFormat = true`, `reconcileTailLines` skips level parsing (`level === 'default'` for `'ERROR failed'`).
3. When `rawFormat` changes from `true` to `false`, `reconcileTailLines` rebuilds and classifies `'ERROR failed'` as `'error'`.

- [ ] **Step 2: Run `tailLineCache.test.ts` to verify failure**

Run: `npx vitest run src/renderer/src/utils/tailLineCache.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement zero-clone eviction and `rawFormat` in `src/renderer/src/utils/tailLineCache.ts`**

- Remove `originalIndex` from `ParsedTailLine` (callers compute `item.sequence - droppedCount` in $O(1)$).
- Add `rawFormat: boolean` to `TailLineCache`.
- In `reconcileTailLines(lines, dropped, previous, rawFormat = false)`:
  - Only reuse `previous` when `previous && previous.rawFormat === rawFormat && dropped >= previous.dropped`.
  - When `evicted > 0`, use `previous.items.slice(evicted)` directly without `.map(...)`.
  - When `rawFormat` is `true`, set `level: 'default'` instead of calling `parseLogLevel(text)`.

- [ ] **Step 4: Run `tailLineCache.test.ts` to verify it passes**

Run: `npx vitest run src/renderer/src/utils/tailLineCache.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/utils/tailLineCache.ts src/renderer/src/utils/tailLineCache.test.ts
git commit -m "perf(tail): preserve ParsedTailLine identity across evictions and support rawFormat"
```

---

### Task 3: Reduce Allocation & Reactivity Churn in `tailStreams.store.ts`

**Files:**
- Modify: `src/renderer/src/stores/tailStreams.store.ts:27,36-44,124-156,267-299`
- Test: `src/renderer/src/stores/tailStreams.store.test.ts`

**Interfaces:**
- Consumes: existing `useTailStreamsStore` API (unchanged public interface)

- [ ] **Step 1: Write a test in `src/renderer/src/stores/tailStreams.store.test.ts` verifying rolling-buffer cap with overflow**

Test that pushing a batch that pushes total lines past `MAX_TAIL_LINES` (e.g., 5000 existing + 100 new) drops exactly 100, retains the last 4900 + 100 new in order, and updates `droppedCountMap` and `receivedCountMap` accurately.

- [ ] **Step 2: Run `tailStreams.store.test.ts` to verify baseline**

Run: `npx vitest run src/renderer/src/stores/tailStreams.store.test.ts`
Expected: PASS (or if testing new edge case, verify behavior).

- [ ] **Step 3: Optimize `flushNow` and map reactivity in `src/renderer/src/stores/tailStreams.store.ts`**

- Convert `unreadMap`, `pinnedLinesMap`, `startedAtMap`, `droppedCountMap`, `receivedCountMap` from deep `ref` to `shallowRef` (matching `linesMap`) so Vue does not deep-proxy arrays/records inside them.
- In `flushNow(tailId)`:
  - When `current.length + addedCount > MAX_TAIL_LINES`, avoid `current.concat(buffer).slice(dropped)` double-allocation:
    - If `addedCount >= MAX_TAIL_LINES`, `next = buffer.slice(addedCount - MAX_TAIL_LINES)`.
    - Otherwise, `const dropFromCurrent = current.length + addedCount - MAX_TAIL_LINES`; `next = current.slice(dropFromCurrent).concat(buffer)`.
  - Update `cleanupTailState` to replace the shallowRef objects cleanly without `delete` mutations on reactive proxies where applicable.

- [ ] **Step 4: Run `tailStreams.store.test.ts` to verify all tests pass**

Run: `npx vitest run src/renderer/src/stores/tailStreams.store.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/stores/tailStreams.store.ts src/renderer/src/stores/tailStreams.store.test.ts
git commit -m "perf(tail): use shallowRef maps and avoid double-copy on rolling buffer eviction"
```

---

### Task 4: Fix `LogTailViewer.vue` Rendering Lag & Add Raw Format Mode

**Files:**
- Modify: `src/renderer/src/components/logs/LogTailViewer.vue`
- Modify: `src/renderer/src/composables/useTailControls.ts` (if exposing `rawFormat` on `TailControls`, or keep in `menuItems` + row-2 toggle — check Step 3)
- Create: `src/renderer/src/components/logs/__tests__/LogTailViewer.test.ts`

**Interfaces:**
- Consumes: `reconcileTailLines` (with `rawFormat` and `sequence`-based items) from `src/renderer/src/utils/tailLineCache.ts`
- Consumes: `useTailStreamsStore` from `src/renderer/src/stores/tailStreams.store.ts`
- Produces:
  - Persisted `rawFormat` preference under `localStorage` key `'ferry:tail:rawFormat'` (default `false`)
  - Toggle button in row-2 filter bar (`aria-label="Raw log format"`, `aria-pressed="rawFormat"`) and matching item in `menuItems`

- [ ] **Step 1: Write failing component tests in `src/renderer/src/components/logs/__tests__/LogTailViewer.test.ts`**

Test:
1. Renders formatted log lines by default (shows level badge `ERR` / `getLogLevelStyles` error classes for `ERROR boom`).
2. Toggling Raw log format (`aria-label="Raw log format"`) hides level badges, JSON chips, timestamp splitting, and date dividers, renders raw text directly, persists `'true'` to `localStorage['ferry:tail:rawFormat']`, and resets `levelFilter` to `'all'`.
3. Toggling Raw log format back off restores formatted rendering and reclassifies existing lines (`ERR` badge reappears).
4. Line numbers (`sequence - droppedCount + 1`) remain accurate after rolling-buffer eviction (`droppedCountMap[tailId] > 0`).

- [ ] **Step 2: Run `LogTailViewer.test.ts` to verify it fails**

Run: `npx vitest run src/renderer/src/components/logs/__tests__/LogTailViewer.test.ts`
Expected: FAIL.

- [ ] **Step 3: Update `LogTailViewer.vue` for performance and Raw Format Mode**

1. **Module-level `rawFormat` preference:**
   - Add `RAW_FORMAT_KEY = 'ferry:tail:rawFormat'`, `loadRawFormat()`, `const rawFormat = moduleRef<boolean>(loadRawFormat())`, and `toggleRawFormat()` (persisting to `localStorage`, resetting `levelFilter.value = 'all'` when enabling `rawFormat`, and triggering `rowVirtualizer.value.measure()` on `nextTick`).
   - Add `rawFormat` toggle to `menuItems` (`label: rawFormat.value ? 'Format log output' : 'Raw log format'`, `icon: rawFormat.value ? 'i-lucide-check' : 'i-lucide-file-text'`, `onSelect: toggleRawFormat`).
   - Add a compact toggle button in Row 2 right-side controls (next to the level filter group) with `aria-label="Raw log format"`, `:aria-pressed="rawFormat"`, and hide/skip the level filter pill group when `rawFormat` is `true`.

2. **Use `droppedCount` + `sequence` instead of `item.originalIndex`:**
   - `const droppedCount = computed(() => tailStreams.droppedCountMap[props.tailId] || 0)`
   - Helper `lineOriginalIndex(item: ParsedTailLine): number { return item.sequence - droppedCount.value }`.
   - Update `pinnedOnly`, `selectedFilteredIndex`, `selectLine`, `stepSelectedLine`, `explainLogEntry`, `LogLineInspector`, `v-memo`, and template line number (`lineOriginalIndex(item) + 1`) to use `item.sequence - droppedCount.value`.
   - Update `v-memo` dependencies: replace `filteredLines[virtualRow.index]` with `filteredLines[virtualRow.index].sequence` and `filteredLines[virtualRow.index].text` (or the stable `ParsedTailLine` object itself now that `reconcileTailLines` preserves identity!), plus `rawFormat` and `droppedCount` (only for the line number / selection check).

3. **Eliminate DOM layout thrashing & redundant per-row work:**
   - **Conditional `measureRow`:** Only call `rowVirtualizer.value.measureElement(el)` when `wrapLines.value` is `true` OR the row has a `dateDividers[index]` banner; otherwise TanStack Virtual uses `estimateSize` (`rowEstimateSize.value`) with zero DOM reads.
   - **Skip `dateDividers` and `levelCounts` in `rawFormat`:** Return `[]` for `dateDividers` when `rawFormat.value` is `true`, and return zeroed counts for `levelCounts` when `rawFormat.value` is `true`.
   - **Memoize `hasJsonLine`:** Cache `hasJsonLine` results by `sequence` (bounded `Map<number, { text: string; isJson: boolean }>`) and skip calling it when `rawFormat.value` is `true`.
   - **Skip `tokenizeLogLine` when `rawFormat` is `true` and no search/keywords are active:** Render `{{ filteredLines[virtualRow.index].text }}` directly inside a single `<span>` with `text-default` and `border-l-2 border-transparent` (and no level badge, no JSON chip, no timestamp split). When search or keywords are active in `rawFormat`, highlight matches/keywords on the raw text without splitting timestamps.
   - **Fix `levelFilterIndicator`:** Change `watchSource` from `[levelFilter, () => filterOptions.value.map((opt) => opt.count).join(',')]` to `[levelFilter, rawFormat]` so incoming log lines never trigger `getBoundingClientRect()` 20x/sec.
   - **Coalesce `scrollToBottom` & `updateThumb` via `requestAnimationFrame`:** Schedule at most one `rAF` per frame for `scrollToBottom` / `updateThumb` instead of separate `nextTick` callbacks on every 50ms flush; cancel pending `rAF` in `onUnmounted` and when `!isActive.value`.

- [ ] **Step 4: Run `LogTailViewer.test.ts` to verify it passes**

Run: `npx vitest run src/renderer/src/components/logs/__tests__/LogTailViewer.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/components/logs/LogTailViewer.vue src/renderer/src/components/logs/__tests__/LogTailViewer.test.ts
git commit -m "feat(tail): add raw log format mode and eliminate streaming render lag"
```

---

### Task 5: Full Verification (Typecheck, Test Suite, Production Build)

**Files:**
- None (verification only)

- [ ] **Step 1: Run `npm run typecheck`**

Run: `npm run typecheck`
Expected: Exit code 0, zero TypeScript/Vue errors.

- [ ] **Step 2: Run `npm test`**

Run: `npm test`
Expected: All unit tests pass.

- [ ] **Step 3: Run `npm run build`**

Run: `npm run build`
Expected: Both `out/renderer/` and `out/sidecar/index.cjs` build cleanly.
