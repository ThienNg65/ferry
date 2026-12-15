# File Visibility Filters Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add non-destructive, per-connection glob-based File Visibility Filters (with a paste-filename pattern helper) to Ferry's remote SFTP file explorer.

**Architecture:** A pure TypeScript glob matcher and filename-to-pattern suggester (`fileVisibilityFilter.ts`) feeds a `localStorage`-backed per-connection Pinia store (`fileFilters.store.ts`), composed independently in `FilePane.vue` alongside `ui.showHidden`, sorting, and transient `Ctrl+F` search. A compact `FileVisibilityPopover.vue` in `FileToolbar.vue` provides include/exclude editors, syntax guidance, one-click Clear filters, and the paste-filename helper.

**Tech Stack:** TypeScript, Vue 3, Pinia, Nuxt UI (`@nuxt/ui`), Vitest.

**Spec:** [2026-11-17-file-visibility-filters-design.md](../specs/2026-11-17-file-visibility-filters-design.md)

## Global Constraints

- Remote SFTP pane only (`side === 'remote'`); never mutate, delete, move, or issue extra SFTP requests per file.
- Standard filename globs (`*` and `?`) only, matched case-sensitively against basenames (`entry.name`); no regex or full-path matching.
- Directories (`entry.isDir === true`) always remain visible and navigable regardless of include/exclude patterns.
- Within each mode, patterns are OR'ed; when both modes are present, excludes win.
- No new npm dependencies and zero `src/shared/contract.ts` / IPC changes.
- Selection stays intact in `store.selected` across filter edits, while `Delete`, `F5`/Download, `Shift+Click` range, and selection counts operate strictly on visible (`filteredEntries`) entries.
- Always run `npx` / `npm` with `--registry=https://registry.npmjs.org` when fetching packages (e.g. `modern-web-guidance`).

## Review Focus

1. **Regex metacharacters in filenames/patterns:** Patterns like `report[1]+(final).log` or `app.log` must escape `.+^${}()|[]\` so `.` only matches a literal dot and brackets never throw `SyntaxError`.
2. **Full path pasted into Pattern Helper:** Pasting `/var/log/cob/app.log.2026-06-17` or `C:\logs\app.log.2026-06-17` must reduce to basename `app.log.2026-06-17` before suggesting patterns.
3. **Hidden-files (`Ctrl+H`) + visibility filter composition:** When `ui.showHidden` is `false`, dot-files stay excluded from both visible rows and visible/total file counts, and toggling `Ctrl+H` updates cleanly.
4. **Hidden selection safety on `Delete` / `F5`:** Selecting `a.log` and `a.log.2026-06-17`, then hiding `*.log.????-??-??`, must delete/download only `a.log`, and clearing the filter must keep `a.log.2026-06-17` selected if still present.
5. **Corrupt `localStorage` payloads:** Invalid JSON or non-string entries under `ferry:visibilityFilter:*` must degrade gracefully to `{ include: [], exclude: [] }` without throwing.

---

### Task 1: Pure Glob Engine, Pane Entry Composition & Pattern Helper

**Files:**
- Create: `src/renderer/src/utils/fileVisibilityFilter.ts`
- Test: `src/renderer/src/utils/fileVisibilityFilter.test.ts`

**Interfaces:**
- Produces:
  - `export interface FileVisibilityFilter { include: string[]; exclude: string[] }`
  - `export interface PatternSuggestion { pattern: string; label: string }`
  - `export interface PaneEntriesResult { entries: FileEntry[]; totalFiles: number; visibleFiles: number; visibilityActive: boolean; searchActive: boolean }`
  - `export function emptyVisibilityFilter(): FileVisibilityFilter`
  - `export function parsePatternLines(raw: string): string[]`
  - `export function formatPatternLines(patterns: string[]): string`
  - `export function appendUniquePattern(patterns: string[], pattern: string): string[]`
  - `export function hasActiveVisibilityFilter(filter: FileVisibilityFilter): boolean`
  - `export function compileGlob(pattern: string): RegExp`
  - `export function createVisibilityMatcher(filter: FileVisibilityFilter): (entry: FileEntry) => boolean`
  - `export function suggestPatternsFromFilename(input: string): PatternSuggestion[]`
  - `export function composePaneEntries(entries: FileEntry[], options: { showHidden: boolean; visibilityFilter?: FileVisibilityFilter; searchQuery?: string }): PaneEntriesResult`

- [ ] **Step 1: Write failing unit tests in `src/renderer/src/utils/fileVisibilityFilter.test.ts`**

Cover:
1. `compileGlob` & `createVisibilityMatcher`:
   - Rotated logs acceptance test: entries `[dir('logs'), file('app.log'), file('app.log.2026-06-17'), file('app.log.2026-06-18')]` with exclude `['*.log.????-??-??']` keeps `logs` and `app.log` only.
   - Include `['*.log']` keeps `logs` and `app.log` only; combined with exclude `['app.log']` hides `app.log` (exclude wins) while keeping `logs` directory visible.
   - Multiple OR'ed patterns (`include: ['*.log', '*.conf']`, `exclude: ['*.tmp', '*.bak']`).
   - Case sensitivity (`'App.log'` does not match `'app.log'`).
   - Regex metacharacter escaping (`'report[1]+(v2).log'` matches literally; `'a.log'` does not match `'axlog'`).
   - Directory named `'archive.log.2026-06-17'` stays visible even when excluded or not included.
   - Large directory check: 5,000 entries filtered with multiple patterns completes deterministically with expected counts.
2. `suggestPatternsFromFilename`:
   - `'cob-address-verification-adapter-service.log.2026-06-17'` returns suggestions including `'*.log.????-??-??'` and `'cob-address-verification-adapter-service.log.????-??-??'`.
   - `'/var/log/nginx/access.log.1'` and `'C:\\logs\\app.log.2026-06-17'` strip directory path first.
   - `'backup_20260617.tar.gz'` suggests date/archive patterns (`'*.tar.gz'`, etc.).
   - `'service.log'` suggests `'*.log'`; `''` / whitespace returns `[]`.
3. `composePaneEntries`:
   - Respects `showHidden: false` before counting `totalFiles` and `visibleFiles` (directories excluded from file count).
   - Composes `visibilityFilter` and `searchQuery` independently without mutating input array or altering sort order.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/renderer/src/utils/fileVisibilityFilter.test.ts`
Expected: FAIL because `fileVisibilityFilter.ts` does not exist yet.

- [ ] **Step 3: Implement `src/renderer/src/utils/fileVisibilityFilter.ts`**

Implementation notes:
- `compileGlob(pattern)`: escape `[.*+?^${}()|[\]\\]` (minus `*` and `?`), replace `*` -> `[\s\S]*` and `?` -> `[\s\S]` (so names containing newlines still match), return `new RegExp(`^${body}$`)`.
- `suggestPatternsFromFilename(input)`: extract basename by splitting on `/[/\\]/` and taking the last non-empty segment; detect `YYYY-MM-DD` -> `????-??-??`, 8+ digit dates (`YYYYMMDD`) -> `????????` (or `*` for longer timestamp runs), trailing `.N` numeric suffix -> `.*`, and extension (`*.tar.gz` / `*.ext`); emit up to 3 deduplicated `{ pattern, label }` items.
- `composePaneEntries`: filter hidden dot-files when `!showHidden`, compute `totalFiles` across non-dir visible-baseline entries, apply `createVisibilityMatcher` (if active) and case-insensitive substring `searchQuery` (if non-empty) while always counting `visibleFiles` across non-dir output entries (and keeping directories visible to the visibility filter, though `searchQuery` filters all entries as today).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/renderer/src/utils/fileVisibilityFilter.test.ts`
Expected: PASS (all cases green).

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/utils/fileVisibilityFilter.ts src/renderer/src/utils/fileVisibilityFilter.test.ts
git commit -m "feat: add glob visibility filter engine and filename pattern helper"
```

---

### Task 2: Per-Connection Filter Store, Persistence & Quick Connect Migration

**Files:**
- Create: `src/renderer/src/stores/fileFilters.store.ts`
- Modify: `src/renderer/src/stores/sessions.store.ts` (hook `promoteTabToSite` and session teardown)
- Test: `src/renderer/src/stores/__tests__/fileFilters.store.test.ts`
- Test: `src/renderer/src/stores/__tests__/sessions.store.test.ts`

**Interfaces:**
- Consumes: `FileVisibilityFilter`, `emptyVisibilityFilter`, `hasActiveVisibilityFilter`, `appendUniquePattern`, `parsePatternLines` from `../utils/fileVisibilityFilter`.
- Produces:
  - `export function resolveConnectionFilterKey(tab: { siteId: string | null; hostLabel: string | null; sessionId: string | null }): string | null`
  - `export const useFileFiltersStore = defineStore('fileFilters', ...)` with actions:
    - `getFilter(key: string | null): FileVisibilityFilter`
    - `setFilter(key: string | null, filter: FileVisibilityFilter): void`
    - `addPattern(key: string | null, mode: 'include' | 'exclude', pattern: string): void`
    - `clearFilter(key: string | null): void`
    - `migrateConnectionFilter(fromKey: string, toKey: string): void`
    - `clearEphemeralSession(sessionId: string): void`

- [ ] **Step 1: Write failing tests in `src/renderer/src/stores/__tests__/fileFilters.store.test.ts` and `sessions.store.test.ts`**

Cover:
1. `resolveConnectionFilterKey`: prefers `site:<siteId>`, else `host:<hostLabel>`, else `session:<sessionId>`, else `null`.
2. Per-connection isolation: setting a filter on `site:alpha` leaves `site:beta` and `host:user@other` empty.
3. Persistence: `setFilter('site:alpha', { include: ['*.log'], exclude: ['*.log.????-??-??'] })` writes to `localStorage['ferry:visibilityFilter:site:alpha']`; a fresh Pinia store restores it; `clearFilter('site:alpha')` removes the `localStorage` entry.
4. Ephemeral `session:<id>` key stays in memory only (never written to `localStorage`) and is removed by `clearEphemeralSession(id)`.
5. Corrupt `localStorage` JSON (`'{bad json'` or `{ include: [123] }`) degrades cleanly to empty filter without throwing.
6. `sessions.store.test.ts`: calling `promoteTabToSite` migrates an active Quick Connect `host:<hostLabel>` filter to `site:<siteId>` when the saved site has no existing filter, and does not overwrite an existing `site:<siteId>` filter.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/renderer/src/stores/__tests__/fileFilters.store.test.ts src/renderer/src/stores/__tests__/sessions.store.test.ts`
Expected: FAIL (`fileFilters.store.ts` missing).

- [ ] **Step 3: Implement `src/renderer/src/stores/fileFilters.store.ts` and update `sessions.store.ts`**

Details:
- `STORAGE_PREFIX = 'ferry:visibilityFilter:'`; only keys starting with `site:` or `host:` read/write `localStorage` (wrapped in `try/catch`).
- Normalize arrays on load & save (filter non-strings, trim/dedup lines).
- In `sessions.store.ts`:
  - Import `useFileFiltersStore`.
  - In `promoteTabToSite`, if `tab.hostLabel`, call `useFileFiltersStore().migrateConnectionFilter(\`host:${tab.hostLabel}\`, \`site:${site.id}\`)`.
  - In `cancelConnect`, `disconnectTab`, and `closeTab`, call `useFileFiltersStore().clearEphemeralSession(sid)` when `sid` is cleared.
  - Note: mock `../fileFilters.store` if needed in existing `sessions.store.test.ts` or let Pinia handle it cleanly (verify `sessions.store.test.ts` runs clean).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/renderer/src/stores/__tests__/fileFilters.store.test.ts src/renderer/src/stores/__tests__/sessions.store.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/stores/fileFilters.store.ts src/renderer/src/stores/sessions.store.ts src/renderer/src/stores/__tests__/fileFilters.store.test.ts src/renderer/src/stores/__tests__/sessions.store.test.ts
git commit -m "feat: add per-connection file visibility filter store and persistence"
```

---

### Task 3: Selection & Keyboard Bulk-Action Scoping to Visible Entries

**Files:**
- Modify: `src/renderer/src/stores/remoteFs.store.ts:489-494`
- Modify: `src/renderer/src/stores/localFs.store.ts` (`selectRange`)
- Modify: `src/renderer/src/composables/usePaneKeyboard.ts:164-172`
- Modify: `src/renderer/src/composables/usePaneKeyboard.test.ts`

**Interfaces:**
- `selectRange(path: string, visibleEntries?: FileEntry[]): void` on both `remoteFs.store.ts` and `localFs.store.ts`.
- `usePaneKeyboard.ts` `Delete` shortcut filters `ctx.filteredEntries.value` instead of `ctx.store.entries`.

- [ ] **Step 1: Write failing test in `src/renderer/src/composables/usePaneKeyboard.test.ts`**

Add tests:
1. `Delete` shortcut passes only currently visible (`filteredEntries`) selected entries to `confirmDeleteEntries`, skipping entries that are in `store.selected` but hidden by filtering.
2. `Escape` clears transient `filterText` or `store.selected` without touching any external visibility filter callback/state.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/renderer/src/composables/usePaneKeyboard.test.ts`
Expected: FAIL because `usePaneKeyboard.ts` currently filters `ctx.store.entries`.

- [ ] **Step 3: Update `usePaneKeyboard.ts`, `remoteFs.store.ts`, and `localFs.store.ts`**

- In `usePaneKeyboard.ts` line 171: change `ctx.store.entries.filter(...)` to `ctx.filteredEntries.value.filter(...)`.
- In `remoteFs.store.ts` and `localFs.store.ts`: update `selectRange(path: string, visibleEntries?: FileEntry[])` to pass `visibleEntries ?? bucket.entries` (or `this.entries`) to `selectRange(...)`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/renderer/src/composables/usePaneKeyboard.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/composables/usePaneKeyboard.ts src/renderer/src/composables/usePaneKeyboard.test.ts src/renderer/src/stores/remoteFs.store.ts src/renderer/src/stores/localFs.store.ts
git commit -m "fix: scope bulk delete and range selection to visible filtered entries"
```

---

### Task 4: Filter Files Popover UI, Toolbar/Footer Counts & Empty State

**Files:**
- Create: `src/renderer/src/components/files/FileVisibilityPopover.vue`
- Modify: `src/renderer/src/components/files/FileToolbar.vue`
- Modify: `src/renderer/src/components/files/FilePane.vue`
- Modify: `src/renderer/src/components/files/FileList.vue`
- Modify: `src/renderer/src/components/shell/ShortcutsDialog.vue`

**Interfaces:**
- Consumes:
  - `FileVisibilityFilter`, `suggestPatternsFromFilename`, `parsePatternLines`, `formatPatternLines`, `appendUniquePattern`, `hasActiveVisibilityFilter`, `composePaneEntries` (`../utils/fileVisibilityFilter`)
  - `useFileFiltersStore`, `resolveConnectionFilterKey` (`../stores/fileFilters.store`)
- `FileVisibilityPopover.vue`:
  - Props: `{ modelValue: FileVisibilityFilter; disabled?: boolean }`
  - Emits: `{ 'update:modelValue': [filter: FileVisibilityFilter]; clear: [] }`

- [ ] **Step 1: Consult `modern-web-guidance` for accessible popover & form patterns**

Run:
`npx --registry=https://registry.npmjs.org -y modern-web-guidance@latest search "popover form accessibility"`
and `retrieve` matching guide IDs; apply any non-obvious accessibility/focus/popover rules and record the applied IDs + quotes for the final summary.

- [ ] **Step 2: Create `src/renderer/src/components/files/FileVisibilityPopover.vue`**

Build using Nuxt UI `Popover` (`@nuxt/ui/components/Popover.vue`), `UButton`, `UInput`, `UTextarea`, `UTooltip`:
- Trigger button: `i-lucide-filter` (with `aria-label="Filter files"`, `aria-haspopup="dialog"`, subtle primary color/dot badge when `hasActiveVisibilityFilter(modelValue)` is true, tooltip summarizing active include/exclude count or `"Filter files by glob pattern"`).
- Popover body (`w-88 max-w-[90vw] p-3 flex flex-col gap-3`):
  - Header: `"File visibility filters"` + one-click `"Clear filters"` button (`:disabled="!isActive"`).
  - Brief explanation: `"Case-sensitive basename globs (* any chars, ? single char). One pattern per line. Directories stay visible; excludes take precedence."`
  - **Pattern helper** section:
    - `UInput` (`placeholder="Paste a filename (e.g. app.log.2026-06-17)"`, `aria-label="Example filename for pattern helper"`)
    - Renders `suggestPatternsFromFilename(sampleName)` rows, each showing the suggested `<code>` pattern, short label, and two `xs` buttons: `+ Include` and `+ Exclude` (each appends uniquely to `include` or `exclude` and emits `'update:modelValue'`).
  - **Show only matching (include)** `UTextarea` (`:rows="3"`, `placeholder="*.log"`), bound to `include` lines.
  - **Hide matching (exclude)** `UTextarea` (`:rows="3"`, `placeholder="*.log.????-??-??"`), bound to `exclude` lines.

- [ ] **Step 3: Update `FileToolbar.vue`, `FilePane.vue`, `FileList.vue`, and `ShortcutsDialog.vue`**

- `FileToolbar.vue`:
  - Relabel quick search UI: placeholder `"Search…"`, tooltip `"Search (Ctrl+F)"`, button `aria-label="Search files"`, clear button `aria-label="Clear search"`.
  - Add optional `visibilityFilter?: FileVisibilityFilter` prop and `'update:visibilityFilter'` / `'clear-visibility-filter'` emits; render `<FileVisibilityPopover>` when `side === 'remote'`.
- `FilePane.vue`:
  - Compute `connectionFilterKey` via `resolveConnectionFilterKey(sessions.activeTab)` when `side === 'remote'`.
  - Compute `paneEntriesResult = computed(() => composePaneEntries(store.entries, { showHidden: ui.showHidden, visibilityFilter: props.side === 'remote' ? activeVisibilityFilter.value : undefined, searchQuery: debouncedFilter.value }))`.
  - Set `filteredEntries = computed(() => paneEntriesResult.value.entries)`.
  - Scope `visibleSelectedEntries` to `filteredEntries.value.filter((e) => store.selected.has(e.path))` for `selectedCount`, `selectionSummary`, `onTransferSelected`, and `registerPaneActions.remove`, and pass `filteredEntries.value` into `store.selectRange(path, filteredEntries.value)`.
  - Update `paneSummary`: when visibility filtering is active, display visible/total file counts (e.g. `2 folders, 3 of 42 files` or `3 of 42 files`); when only search is active, retain `(filtered from N)` or `(search)`.
  - In the footer bar, render a subtle active-filter indicator (`Filters active`) + one-click `Clear filters` button when `visibilityActive`, independent of `Clear search` (when `filterText` is active) and `Hidden off`.
  - Note: Do NOT reset `fileFiltersStore` in `watch(() => store.currentPath, ...)` or `watch(() => sessions.activeSessionId, ...)`; only `filterText.value = ''` resets there!
- `FileList.vue`:
  - Add optional `visibilityFiltered?: boolean` and `searchFiltered?: boolean` props (keeping `filtered?: boolean` backwards-compatible if needed) and `'clear-visibility-filter'` emit.
  - Empty state when `entries.length === 0 && (visibilityFiltered || searchFiltered || filtered)`:
    - Explain whether visibility filters, search, or both hid the entries, and offer `Clear filters` and/or `Clear search` buttons.
- `ShortcutsDialog.vue`:
  - Update `Ctrl+F` → `Search files` and `Esc` → `Clear search or selection`.

- [ ] **Step 4: Run typecheck and full unit test suite**

Run: `npm run typecheck && npm test`
Expected: Typecheck passes with 0 errors and all Vitest tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/components/files/FileVisibilityPopover.vue src/renderer/src/components/files/FileToolbar.vue src/renderer/src/components/files/FilePane.vue src/renderer/src/components/files/FileList.vue src/renderer/src/components/shell/ShortcutsDialog.vue
git commit -m "feat: add file visibility filter popover, counts, and pattern helper UI"
```

---

### Task 5: User-Facing Documentation

**Files:**
- Create: `docs/file-visibility-filters.md`
- Modify: `README.md`

- [ ] **Step 1: Write `docs/file-visibility-filters.md`**

Document:
- What File Visibility Filters do (non-destructive view filter, independent of `Ctrl+F` search, sorting, and `Ctrl+H` hidden files).
- Glob syntax (`*`, `?`), basename matching, case sensitivity, OR'ed lines, exclude-wins precedence, and directories remaining visible.
- Using the **Pattern helper** (pasting an example filename like `cob-address-verification-adapter-service.log.2026-06-17`).
- Common pattern table for **Rotated logs**, **Temporary files**, and **Backups**.
- Per-connection persistence and clearing filters.

- [ ] **Step 2: Link from `README.md`**

Add a concise bullet under `## Features` in `README.md` linking to [docs/file-visibility-filters.md](docs/file-visibility-filters.md).

- [ ] **Step 3: Run final verification (`npm run typecheck`, `npm test`, `npm run build`)**

Run: `npm run typecheck && npm test && npm run build`
Expected: All pass cleanly with zero build or test errors.

- [ ] **Step 4: Commit**

```bash
git add docs/file-visibility-filters.md README.md
git commit -m "docs: document file visibility filters and common glob patterns"
```
