# File Visibility Filters — Design Document

**Date:** 2026-11-17  
**Status:** Ready for approval  
**Area:** SFTP File Explorer (Remote Pane)

---

## 1. Intent & Why

Users browsing remote SFTP directories frequently encounter noisy folders full of rotated or dated log files, backups, or generated artifacts—for example:

```text
cob-address-verification-adapter-service.log             ← keep visible
cob-address-verification-adapter-service.log.2026-06-17  ← hide
cob-address-verification-adapter-service.log.2026-06-18  ← hide
cob-address-verification-adapter-service.log.2026-07-13  ← hide
```

Users need a **non-destructive view filter** using simple filename globs (`*`, `?`)—plus a paste-a-filename pattern helper for users unfamiliar with glob syntax—so they can keep active files visible without deleting, moving, or renaming anything on the remote server.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Provide a compact **Filter files** popover control in the remote file explorer toolbar with two optional multi-line glob lists:
  1. **Show only matching (include)** — e.g. `*.log`
  2. **Hide matching (exclude)** — e.g. `*.log.????-??-??`
- Support standard filename globs (`*` = zero or more characters, `?` = single character), one pattern per line (ignoring blank lines and trimming outer whitespace).
- Match against **basenames** (`entry.name`), **case-sensitively** by default (matching typical Linux SFTP servers), with clear explanation and examples in the UI.
- Apply predictable precedence:
  - Directories (`entry.isDir === true`) **always remain visible and navigable** regardless of include/exclude patterns.
  - Within each list, patterns are **OR'ed** (`A || B`).
  - When both include and exclude patterns are present, **exclude wins** (`matchesInclude && !matchesExclude`).
- Provide a **Pattern helper** box inside the popover where users can paste an example filename (or path, automatically reduced to its basename) and get suggested glob patterns with one-click **+ Include** / **+ Exclude** buttons.
- Show a subtle active-filter indicator, visible/total file counts in the pane footer, one-click **Clear filters** (in popover, footer, and empty state), and a clear empty state when all files are filtered out.
- Preserve filters while navigating within the same connection, isolate them from other connections, and persist them in `localStorage` per connection (`siteId` or Quick Connect `hostLabel`) across tab switches, reconnects, and app restarts.
- Keep visibility filtering independent of existing `Ctrl+F` quick filename search, sorting, virtualization, keyboard navigation, and `ui.showHidden`.
- Document common patterns (rotated logs, temporary files, backups) in user-facing documentation.

### Non-Goals (Out of Scope)
- Regex syntax or full-path matching.
- Deleting, moving, or modifying remote files.
- Recursive filtering across remote directory trees.
- Filtering by file content, size, or modified date.
- Adding visibility filters to the local pane (remote SFTP explorer only for this iteration).

### Anti-Goals
- Issuing extra SFTP/SSH requests per file or directory to filter.
- Confusing or breaking the existing `Ctrl+F` quick filename search or `Esc` behavior.
- Leaking filters from one server connection into another tab/site.

---

## 3. Constraints

- **No new npm dependencies:** Build the glob compiler and pattern generator in pure TypeScript (`src/renderer/src/utils/`).
- **Zero IPC / contract changes:** Filtering and persistence stay in the renderer, consistent with `ui.store.ts` and `recentQuickConnect`.
- **Performance:** Compiling patterns once per rule change and filtering with precompiled RegExps must handle thousands of `FileEntry` rows in sub-millisecond time without interfering with `@tanstack/vue-virtual`.
- **Existing UI conventions:** Use Nuxt UI (`Popover`, `UButton`, `UInput`, `UTextarea`, `UTooltip`) and Ferry's existing toolbar/footer tokens and focus rings.

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Decision |
|---|---|---|---|
| **A — Renderer glob engine + `localStorage` per-connection persistence** | Pure TS glob compiler + filename-to-pattern helper; filter state held per connection in renderer and persisted in `localStorage` keyed by `siteId \|\| hostLabel`. | Zero IPC/contract churn, instant client-side evaluation, uniform handling for both saved sites and Quick Connect. Stored in WebView `localStorage` rather than `%APPDATA%/Ferry/sites.json`. | **Selected** |
| **B — Main-process (`SiteStore` / `AppSettingsStore`) persistence via IPC** | Add visibility filter fields to `Site` / `AppSettings` in `src/shared/contract.ts` and persist via IPC. | Persists in `sites.json`, but adds IPC boilerplate and requires separate persistence logic for Quick Connect tabs that have no saved `Site`. | Rejected |

---

## 5. Architecture & Detailed Design

### 5.1 Pure Glob & Pattern-Helper Module (`src/renderer/src/utils/fileVisibilityFilter.ts`)

1. **Data model**
   - `FileVisibilityFilter`: `{ include: string[]; exclude: string[] }` (or raw multi-line text / parsed arrays normalized cleanly).
   - `parsePatternLines(raw: string): string[]`: splits on `\r?\n`, trims whitespace, drops empty lines, deduplicates while preserving order.
   - `hasActiveVisibilityFilter(filter: FileVisibilityFilter): boolean`: true when `include.length > 0 || exclude.length > 0`.

2. **Glob compiler & matcher**
   - `compileGlob(pattern: string): RegExp`: escapes all regex metacharacters except `*` and `?`, converts `*` → `.*` and `?` → `.`, anchors with `^...$`, and compiles with **no `i` flag** (case-sensitive).
   - `createVisibilityMatcher(filter: FileVisibilityFilter): (entry: FileEntry) => boolean`:
     - Precompiles `includeRegexes` and `excludeRegexes` once.
     - Returns `true` immediately if `entry.isDir` is `true` (directories always visible).
     - Otherwise tests against `entry.name` (basename):
       - If `includeRegexes.length > 0` and none match → `false`.
       - If any `excludeRegexes` matches → `false`.
       - Otherwise → `true`.
   - `applyVisibilityFilter(entries: FileEntry[], filter: FileVisibilityFilter): { visible: FileEntry[]; totalFiles: number; visibleFiles: number; hiddenFiles: number }`:
     - Single pass computing both the filtered list and file-only counts (ignoring directories in the file count, or reporting exact file counts cleanly—see §5.4).

3. **Paste-filename Pattern Helper (`suggestPatternsFromFilename(input: string)`)**
   - Normalizes input to its basename (strips any leading `/.../` or `C:\...\`, trims whitespace). Returns `[]` if empty.
   - Generates up to 2–3 distinct, ordered, deduplicated suggestions with short labels, prioritizing practical rotated-log/artifact patterns:
     - **ISO / hyphenated dates** (`YYYY-MM-DD`, e.g. `2026-06-17` → `????-??-??`): replaces date segment(s) with `????-??-??` both with wildcard prefix (`*.log.????-??-??` when a common stem+ext precedes it) and with the specific filename stem (`cob-address-verification-adapter-service.log.????-??-??`).
     - **Compact 8-digit dates** (`YYYYMMDD` or `YYYYMMDDHHMMSS` → `????????` / `*`): generates `???????...` or wildcard rotation pattern.
     - **Numeric / timestamp rotations** (e.g. `.log.1`, `.log.12`, `.bak.3`): generates `*.log.*` and `<name-prefix>.*`.
     - **Extension fallback** (e.g. `app.log`, `archive.tar.gz`, `build.tmp`): generates `*.log` (or `*.tar.gz` / `*.tmp`), plus exact basename if no extension or when useful.
   - Clicking **+ Include** or **+ Exclude** on a suggestion appends that pattern line to the corresponding list (avoiding duplicates) and immediately updates the active filter.

### 5.2 Per-Connection State & Persistence

- **Connection key resolution** (`getConnectionFilterKey(tab)`):
  - Saved site tab: `site:<siteId>`
  - Quick Connect tab: `host:v2:<username>@<host>:<port>`, with each part URI-encoded (e.g. `host:v2:deploy@prod.example.com:22`)
  - Fallback if neither is set (should not happen while connected): `session:<sessionId>` (not persisted across restarts).
- **Storage (`localStorage`)**:
  - Key prefix: `ferry:remoteVisibilityFilter:<connectionKey>` (or a single JSON map under `ferry:remoteVisibilityFilters` capped/cleaned cleanly, or per-key `localStorage` entries). Using a dedicated helper module (e.g. `loadConnectionFilter(key)` / `saveConnectionFilter(key, filter)` / `clearConnectionFilter(key)`) keeps it testable with stubbed `localStorage`, matching `ui.store.test.ts`.
  - When `filter.include.length === 0 && filter.exclude.length === 0`, remove the stored entry rather than storing empty clutter.
- **Session / Tab isolation & Quick Connect promotion:**
  - Live state is keyed per connection key (or loaded into `remoteFs.store.ts` / a lightweight Pinia state keyed by connection key).
  - Navigating folders within the same connection does **not** clear visibility filters (`filterText` still clears on directory change as before).
  - Switching tabs loads/reads the target tab's connection key—so Connection A's filters never apply to Connection B, and returning to Connection A restores its filters immediately.
  - Reconnecting or restarting Ferry with the same saved site or Quick Connect `hostLabel` automatically restores the saved visibility filters.
  - **Quick Connect promotion (builder call):** When `sessions.store.ts#promoteTabToSite` promotes an active Quick Connect tab to a saved site, copy any active/saved `host:<hostLabel>` filter to `site:<siteId>` if `site:<siteId>` does not already have one, avoiding read-time fallback leakage across unrelated saved sites that share a host.

### 5.3 Composition with Search, Sorting, Hidden Files & Selection

In [FilePane.vue](../../../src/renderer/src/components/files/FilePane.vue):
1. Pipeline order on `store.entries` (which `remoteFs.store.ts` already keeps sorted by `sortColumn`/`sortDirection`):
   - Step 1: `ui.showHidden` (`!e.name.startsWith('.')` when false)
   - Step 2 (remote pane only): File visibility filter (`createVisibilityMatcher(...)` — directories always pass)
   - Step 3: Quick filename search (`debouncedFilter` substring match, case-insensitive)
2. Note on `filterText` vs visibility filter:
   - Rename `FileToolbar.vue`'s `Ctrl+F` search input placeholder/tooltip/aria-label from `"Filter…"` / `"Filter (Ctrl+F)"` / `"Filter files"` to `"Search…"` / `"Search files (Ctrl+F)"` so the toolbar has two unmistakable controls:
     - **Search (`Ctrl+F`)**: quick, transient per-folder substring search (still cleared by `Esc` and folder navigation).
     - **Filter files** (remote pane): persistent glob visibility filter popover.
3. Selection & bulk-action safety when items are hidden:
   - `store.selected` stays intact across filter edits so clearing a filter restores visibility without unexpectedly losing previously selected items.
   - `Delete` (both `FilePane.vue#registerPaneActions.remove` and `usePaneKeyboard.ts`), Transfer (`onTransferSelected` / `F5`), toolbar `selectedCount`, `selectionSummary`, and `Shift+Click` range selection (`selectRange`) all operate strictly on currently visible `filteredEntries`—never deleting or downloading files hidden by a filter or search.
   - `Ctrl+A` selects `filteredEntries` (already works via `ctx.store.selectAll(ctx.filteredEntries.value)`).
   - Clearing visibility filters does **not** trigger a remote SFTP reload and preserves `store.currentPath`.
   - If a row being renamed is hidden by a filter edit, `watch(filteredEntries, ...)` already clears `renamingPath`.

### 5.4 UI, Counts, Active Indicator & Empty States

- **Toolbar button & popover (`FileToolbar.vue` + `FileVisibilityPopover.vue`):**
  - Icon button (`i-lucide-filter` or `i-lucide-list-filter`) shown when `side === 'remote'` (and connected/browsing).
  - Accessible `aria-label="Filter files"`, `aria-haspopup="dialog"`, `title` / `UTooltip` summarizing active rules when active.
  - **Active indicator:** Subtle primary tint/badge dot or active rule count pill on the toolbar button when visibility filters are active, plus a small one-click **Clear filters** action inside the popover header and in the pane footer.
  - **Popover contents:**
    - Brief syntax explanation: case-sensitive basename globs, `*` (any chars) and `?` (single char), one pattern per line, directories always visible, excludes take precedence over includes.
    - **Pattern helper** input ("Paste a filename to generate pattern…") showing 1–2 generated pattern chips/rows with `+ Include` and `+ Exclude` buttons.
    - **Show only matching (include)** textarea with placeholder e.g. `*.log`.
    - **Hide matching (exclude)** textarea with placeholder e.g. `*.log.????-??-??`.
    - Footer/header **Clear filters** button (disabled or hidden when no filters are active).
- **Pane footer (`FilePane.vue`):**
  - When visibility filter is active (without or with quick search), show visible/total file count clearly—e.g. `3 of 42 files` (plus folder count when folders exist, e.g. `2 folders, 3 of 42 files`), plus a subtle active filter chip/indicator and a one-click **Clear filters** button right in the footer bar.
  - Note: Keep file counts accurate against the hidden-files-aware baseline (`showHidden`) or total remote files so the user immediately sees how many files the visibility filter hid. Specifically: total non-dir files after `showHidden` vs visible non-dir files after visibility filter (and search if active).
- **Empty state (`FileList.vue`):**
  - Distinguish between:
    - Visibility filter active (and/or search active) hiding all entries (or all files when 0 folders exist): clear message explaining no entries match the active visibility filter (e.g. `"No files match the active visibility filters"`), showing active include/exclude summary and a **Clear filters** button (and **Edit filters** / **Clear search** as appropriate).

### 5.5 Documentation

- Add a concise section in [README.md](../../../README.md) (or a dedicated user guide linked from `README.md`, e.g. `docs/file-visibility-filters.md` linked from `README.md`) covering:
  - How include/exclude glob patterns work (`*`, `?`, case-sensitivity, OR semantics, excludes win, directories stay visible).
  - Common real-world pattern recipes for **rotated logs** (`*.log.????-??-??`, `*.log.*`, `*.gz`), **temporary files** (`*.tmp`, `*.swp`, `~*`, `*.part`), and **backups** (`*.bak`, `*.orig`, `*~`).
  - How to use the paste-a-filename Pattern Helper.

---

## 6. What's Left to the Builder

- Exact component prop/event naming and Tailwind spacing/class details consistent with `FileToolbar.vue` and `ShortcutsDialog.vue`.
- Whether visibility filter state lives directly inside `remoteFs.store.ts` (keyed by connection key alongside `bySession`) or in a small dedicated Pinia store `fileFilters.store.ts` consumed by `FilePane.vue` and `sessions.store.ts`.
- Checking `modern-web-guidance` for accessible popover/form patterns before writing `FileVisibilityPopover.vue`.
- Ensuring `usePaneKeyboard.ts` `Esc` handling does not accidentally wipe persistent visibility filters (only transient `filterText` search or selection, as today).
- Automated Vitest unit/component tests covering:
  - Glob matching (`*`, `?`, special regex characters like `.`, `+`, `(`, `)`, case-sensitivity)
  - Include/exclude OR semantics and exclude-wins precedence
  - Directory visibility (always shown regardless of patterns)
  - Pattern helper suggestions for rotated logs, numbered rotations, extensions, and pasted paths
  - Empty / no-match states & counts
  - Per-connection state isolation & `localStorage` persistence across connection switches/reloads
