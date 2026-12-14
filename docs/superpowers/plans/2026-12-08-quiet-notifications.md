# Quiet Notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show toasts only for errors and decision prompts, put everything else in a per-launch notification history behind a bell, and report transfers once per batch.

**Architecture:** `useNotify` becomes the single router: it decides toast and/or history entry for each message. A new in-memory `notifications` Pinia store holds the history. A `NotificationBell` component renders it in the status bar, or in the header when there is no status bar. `transferQueue.store` replaces its per-item toasts with a per-session batch summary.

**Tech Stack:** Vue 3 `<script setup>`, Pinia, @nuxt/ui v4 (`useToast`, `UPopover`), Vitest + @vue/test-utils.

**Spec:** `docs/superpowers/specs/2026-12-08-toast-noise-design.md`. Read it first; its scenario table (rows 1–22) is the source of truth for behaviour.

## Global Constraints

- Work on a new branch from `main` (e.g. `feat/quiet-notifications`). The current branch has unrelated uncommitted changes. Do not carry them over.
- Every message goes through `useNotify()`. No component or store calls `useToast()` directly once this plan is done.
- History is in memory only: no `uiPref`, no localStorage, no IPC.
- History cap: **100** entries, newest first.
- Batch settle delay: **1000 ms**. Transient error toast duration: **5000 ms**.
- Prompts never merge (each keeps a unique toast id and its own history entry).
- No code comments (CLAUDE.md). No new dependencies.
- Conventional Commits, with no AI attribution or trailers.
- Run `npm run typecheck` before the final commit of each task.

## Review Focus

1. **Two site tabs transferring at once** should produce one summary per tab, never a merged summary. Test in Task 4.
2. **A batch where every item was cancelled** should produce no summary at all. Test in Task 4.
3. **Retrying a failed transfer after its batch was summarized** should produce a new one-item summary, without repeating the old batch. Test in Task 4.
4. **New entries arriving while the bell panel is open** count as read: the dot must not light up under the user's eyes. Test in Task 3.
5. **The same error repeated with a different description** shows one toast and one history entry with count 2 and the latest description. Test in Task 2.

---

### Task 1: Notification history store

**Files:**
- Create: `src/renderer/src/stores/notifications.store.ts`
- Test: `src/renderer/src/stores/notifications.store.test.ts`
- Modify: `.gitignore` (add `.superpowers/`)
- Add to the commit: `docs/superpowers/specs/2026-12-08-toast-noise-design.md`, `docs/superpowers/plans/2026-12-08-quiet-notifications.md`

**Interfaces:**
- Produces:
  ```ts
  export type NotificationKind = 'success' | 'error' | 'prompt'
  export interface NotificationAction { label: string; onClick: () => void }
  export interface NotificationEntry {
    id: string; kind: NotificationKind; title: string; description?: string
    count: number; at: number; unread: boolean; action?: NotificationAction
  }
  export interface NotificationInput {
    kind: NotificationKind; title: string; description?: string; unread: boolean; action?: NotificationAction
  }
  export const NOTIFICATION_HISTORY_LIMIT = 100
  export const useNotificationsStore // state { entries: NotificationEntry[] }
  // getters: unreadCount: number, hasUnreadError: boolean
  // actions: add(input: NotificationInput): void, markAllRead(): void, clear(): void
  ```

- [ ] **Step 1: Write the failing tests** in `notifications.store.test.ts` (`setActivePinia(createPinia())` in `beforeEach`, `vi.useFakeTimers()` so `at` is deterministic):
  - `adds newest first` — add A then B → `entries.map(e => e.title)` equals `['B', 'A']`, both `count === 1`.
  - `merges a repeat of the newest non-prompt entry` — add error `Rename failed`/`x`, then error `Rename failed`/`y` → `entries.length === 1`, `count === 2`, `description === 'y'`, `at` updated to the later `Date.now()`.
  - `does not merge prompts` — add two prompts with the same title → `entries.length === 2`.
  - `does not merge when the repeat is not the newest entry` — A, B, A → 3 entries.
  - `caps at 100` — add 101 distinct titles → `entries.length === 100` and the first title added is gone.
  - `unread getters` — one unread success → `unreadCount === 1`, `hasUnreadError === false`; add unread error → `hasUnreadError === true`; `markAllRead()` → `unreadCount === 0`.
  - `merge keeps unread if either is unread` — read entry merged with an unread repeat → `unread === true`.
  - `clear empties entries`.
- [ ] **Step 2: Run** `npx vitest run src/renderer/src/stores/notifications.store.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement the store** per the Interfaces. `id` is `crypto.randomUUID()`. Merge rule: `entries[0]` has the same `kind` and `title`, and `kind !== 'prompt'`.
- [ ] **Step 4: Run the test again.** Expected: PASS.
- [ ] **Step 5: Add `.superpowers/` to `.gitignore`.**
- [ ] **Step 6: Commit**
  ```bash
  git add .gitignore src/renderer/src/stores/notifications.store.ts src/renderer/src/stores/notifications.store.test.ts docs/superpowers/specs/2026-12-08-toast-noise-design.md docs/superpowers/plans/2026-12-08-quiet-notifications.md
  git commit -m "feat(notify): add in-memory notification history store"
  ```

### Task 2: `useNotify` as router

**Files:**
- Modify: `src/renderer/src/composables/useNotify.ts`
- Modify: `src/renderer/src/App.vue` (mount the live region)
- Test: `src/renderer/src/composables/useNotify.test.ts` (new)

**Interfaces:**
- Consumes: `useNotificationsStore().add(input: NotificationInput)`, `NotificationAction` (Task 1).
- Produces:
  ```ts
  export interface SuccessOptions { log?: boolean; unread?: boolean }
  export interface ErrorOptions { transient?: boolean; action?: NotificationAction }
  useNotify(): {
    success(title: string, description?: string, opts?: SuccessOptions): void
    error(title: string, description?: string, opts?: ErrorOptions): void
    prompt(title: string, description: string, actions: Array<{ label: string; onClick: () => void }>): void
  }
  export const NOTIFY_LIVE_REGION_ID = 'ferry-notify-live'
  ```

- [ ] **Step 1: Write the failing tests** (`vi.stubGlobal('useToast', () => toastMock)` as in `GlassUi.test.ts:176`, with a real Pinia):
  - `success shows no toast and logs a read entry` → `toastMock.add` not called; store has `{ kind: 'success', title: 'Saved', unread: false }`.
  - `success with log:false records nothing` → no toast, `entries.length === 0`.
  - `success with unread:true logs an unread entry`.
  - `error shows a persistent toast with a stable id and logs an unread entry` → `toastMock.add` called with `expect.objectContaining({ id: 'notify:error:Rename failed', color: 'error', duration: 0 })`, and the store entry has `unread: true`.
  - `error with action adds it to the toast actions and the entry` → `actions` contains `{ label: 'Show' }` alongside `Copy`, and `entry.action.label === 'Show'`.
  - `transient error auto-dismisses and is not logged` → `duration: 5000`, `entries.length === 0`.
  - `repeated error merges` (Review Focus 5) → two `error('Rename failed', 'a' | 'b')` calls → both `add` calls use the same `id`, store has one entry with `count === 2` and `description === 'b'`.
  - `prompt keeps a unique id per call and logs an unread prompt entry` → two prompt calls with the same title → the two `add` calls have different (or absent) ids, store has 2 entries.
  - `success is announced politely` → with `document.ariaNotify` stubbed as `vi.fn()`, `success('Saved', 'x')` calls it with `'Saved. x'`. Without `ariaNotify`, the text lands in `#ferry-notify-live` (create that element in the test).
- [ ] **Step 2: Run** `npx vitest run src/renderer/src/composables/useNotify.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Error toast `id` = `` `notify:error:${title}` ``; transient errors use the same id scheme with `duration: 5000`. Prompts keep today's toast (no `id`, so Nuxt UI generates a fresh one). Announce logged successes only, via `document.ariaNotify?.(text)` when present, otherwise by setting `textContent` of `#ferry-notify-live`. Keep today's Copy action on error toasts. Check in the running app whether a merged transient toast restarts its 5 s timer. If it doesn't, call `toast.remove(id)` before `add` for transient errors only.
- [ ] **Step 4: Add the live region to `App.vue`** inside `<UApp>`: `<div :id="NOTIFY_LIVE_REGION_ID" class="sr-only" aria-live="polite" />`.
- [ ] **Step 5: Run the test.** Expected: PASS. Then run `npm test`. Fix only tests that asserted a success **toast**. Most stores mock `useNotify` and are unaffected.
- [ ] **Step 6: Commit** — `feat(notify): route successes to history and keep toasts for errors`

### Task 3: Notification bell and placement

**Files:**
- Create: `src/renderer/src/components/shell/NotificationBell.vue`
- Modify: `src/renderer/src/components/shell/BottomStatusBar.vue` (right group, after the layout `UPopover` ending around line 292)
- Modify: `src/renderer/src/components/shell/SiteTabBar.vue` (desktop cluster at line 465, right after the Update ready `UTooltip` at about 486–507; compact branch at line 255, last child)
- Test: `src/renderer/src/components/shell/__tests__/NotificationBell.test.ts` (new); extend `BottomStatusBar.test.ts`

**Interfaces:**
- Consumes: `useNotificationsStore` (Task 1).
- Produces: `<NotificationBell side="top" | "bottom" />`, where `side` is passed to `UPopover :content="{ side, align: 'end' }"`.

- [ ] **Step 1: Write the failing tests** (copy the mount and stub setup from `BottomStatusBar.test.ts`):
  - `shows no dot when nothing is unread`. `aria-label` is `Notifications`.
  - `shows an accent dot for unread successes and a red dot for unread errors`. Assert with `data-unread="info"` / `data-unread="error"` on the dot. `aria-label` becomes `Notifications, 2 unread`.
  - `opening the panel marks all read`.
  - `entries arriving while open stay read` (Review Focus 4): open the panel, add an unread error → `unreadCount === 0` after `nextTick`.
  - `renders title, description, ×N when count > 1, and an action button that calls onClick`.
  - `Clear all empties the list and shows the empty state "No notifications yet"`.
  - In `BottomStatusBar.test.ts`: `renders the notification bell`.
  - Placement (new test in `NotificationBell.test.ts` or `SiteTabBar` test if one exists): with `ui.showActivityRail = false` on desktop width the header renders the bell; with it `true` it doesn't; in compact width the header renders it.
- [ ] **Step 2: Run** `npx vitest run src/renderer/src/components/shell/__tests__/NotificationBell.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `NotificationBell.vue`.** Bell button (`i-lucide-bell`, same size and classes as the status bar's quick-layout button) and a `UPopover` with `v-model:open`. Opening calls `markAllRead()`. A `watch` on `entries.length` while open also calls it. Relative time via `Intl.RelativeTimeFormat` ("now" under 60 s). Icons by kind: success `i-lucide-check-circle`, error `i-lucide-alert-circle`, prompt `i-lucide-triangle-alert`. The panel uses the existing popover styling: no new tokens.
- [ ] **Step 4: Place it.** In `BottomStatusBar.vue`, `<NotificationBell side="top" />` last in the right group. In `SiteTabBar.vue`, `<NotificationBell side="bottom" v-if="!ui.showActivityRail" />` in the desktop cluster after the Update ready tooltip, and `<NotificationBell side="bottom" />` as the last child of the compact branch.
- [ ] **Step 5: Run the tests and `npm run typecheck`.** Expected: PASS.
- [ ] **Step 6: Commit** — `feat(notify): add notification bell to status bar with header fallback`

### Task 4: Transfer batch summaries

**Files:**
- Modify: `src/renderer/src/stores/transferQueue.store.ts` (remove per-item notify at lines 151 and 168; sidecar-disconnect handler at about 104)
- Test: `src/renderer/src/stores/__tests__/transferQueue.store.test.ts`

**Interfaces:**
- Consumes: `useNotify().success(title, description?, { unread: true })`, `useNotify().error(title, description?, { action })` (Task 2); `useDockState().openDock('transfers')` from `composables/useDockState.ts`.
- Produces: `export const TRANSFER_BATCH_SETTLE_MS = 1000`.

- [ ] **Step 1: Change the `useNotify` mock** at the top of the test file so it returns one shared `notifyMock` object (`success`, `error`, `prompt` as `vi.fn()`). Reset it in `beforeEach`. Mock `../../composables/useDockState` with `openDock: vi.fn()`.
- [ ] **Step 2: Write the failing tests** (drive events through `eventHandlers.get(EVENT_CHANNELS.transferEvent)`, as the existing tests do, and advance time with `vi.advanceTimersByTime`):
  - `summarizes a 3-file upload batch once` — three uploads to `/var/www/html/*`, all `done` → no `success` call before `1000` ms; afterwards exactly one call: `('3 files uploaded', 'to /var/www/html', { unread: true })`.
  - `keeps the single-item wording` — one download done → `('Download complete', 'report.csv', { unread: true })`.
  - `does not close the batch while an item is still queued or paused` — 1 done + 1 `paused` → nothing after 1000 ms; when the paused one finishes → one summary with 2.
  - `reports failures once per batch with a Show action` — 3 uploads, 2 `error` → `error` called once with `('2 of 3 transfers failed', <first error>, { action: expect.objectContaining({ label: 'Show' }) })` and `success` not called. Calling `action.onClick()` calls `openDock('transfers')`.
  - `uses the single-failure wording` — 1 of 1 failed → `('Upload failed', <error>, { action })`.
  - `mixed kinds` — 1 upload + 1 download done → `('2 transfers complete', undefined, { unread: true })`.
  - `keeps sessions separate` (Review Focus 1) — sess-1 and sess-2 each finish 2 uploads → 2 `success` calls, each counting 2.
  - `all cancelled produces nothing` (Review Focus 2).
  - `a retry after a summary starts a new batch` (Review Focus 3) — summary emitted; the same `transferId` goes `queued` → `error` → one `('Upload failed', …)` and the first summary isn't repeated.
  - `sidecar disconnect failures feed the batch` — 2 active items, fire `sidecarDisconnected` → after 1000 ms one `error('2 of 2 transfers failed', 'Background service disconnected', …)`.
  - Keep the existing four tests passing.
- [ ] **Step 3: Run** `npx vitest run src/renderer/src/stores/__tests__/transferQueue.store.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 4: Implement.** Keep module-scoped `batches: Map<sessionId, { done: TransferItemState[]; failed: TransferItemState[] }>` and `batchTimers: Map<sessionId, Timeout>`. On every terminal state (`done`, `error`, `cancelled`) and every item failed by the disconnect handler, record the item in its session's batch (not for `cancelled`) and (re)start that session's timer. When the timer fires: if the session still has `queued`/`started`/`progress`/`paused` items, do nothing (the next terminal event restarts the timer); otherwise emit and delete the batch. Wording:
  - n done, 0 failed: `n === 1` → today's title + basename. Same kind → `` `${n} files uploaded` `` / `` `${n} files downloaded` `` (use `items` when any `isDir`), with description `` `to ${dir}` `` when every item shares the destination dir (`parentPosixDir(remotePath)` for uploads, `parentLocalDir(localPath)` for downloads), otherwise none. Mixed kinds → `` `${n} transfers complete` ``.
  - any failed (m of total): `total === 1` → today's `Upload failed` / `Download failed` + `item.error ?? name`; otherwise `` `${m} of ${total} transfers failed` `` + the first failure's `error`. The error carries `action: { label: 'Show', onClick: () => useDockState().openDock('transfers') }`. Emit no success summary in this case.
  Do not touch the destination-refresh logic.
- [ ] **Step 5: Run the test file and `npm run typecheck`.** Expected: PASS.
- [ ] **Step 6: Commit** — `feat(transfers): summarize transfer results once per batch`

### Task 5: Staging progress in the busy indicator

**Files:**
- Modify: `src/renderer/src/stores/ipcActivity.store.ts`
- Modify: `src/renderer/src/composables/useGlobalActivity.ts`
- Modify: `src/renderer/src/components/files/FilePane.vue` (`stageDroppedEntries`, about lines 840–880)
- Test: `src/renderer/src/composables/useGlobalActivity.test.ts` (new)

**Interfaces:**
- Produces: on `useIpcActivityStore`, state `stagingDropBytes: number | null` (default `null`) and actions `beginStagingDrop(totalBytes: number): void` and `endStagingDrop(): void`.

- [ ] **Step 1: Write the failing tests:**
  - `labels staging before everything else` — `beginStagingDrop(1258291200)` → `isBusy === true`, and `label === 'Preparing dropped files… (' + formatBytes(1258291200) + ')'` even with a tab `connecting`.
  - `endStagingDrop clears it` → `isBusy === false` (no other sources).
- [ ] **Step 2: Run** `npx vitest run src/renderer/src/composables/useGlobalActivity.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the state and actions. `isBusy` also checks `stagingDropBytes !== null`, and `label` checks it first. In `FilePane.vue`, replace the `toast.add`/`toast.remove` pair with `beginStagingDrop(totalBytes)` before staging and `endStagingDrop()` in the existing `finally`, for drops over `LARGE_DROP_TOAST_BYTES` (rename it to `LARGE_DROP_BUSY_BYTES`).
- [ ] **Step 4: Run the test and `npm run typecheck`.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(notify): show large drop staging in the busy indicator`

### Task 6: Call sites, remaining direct toasts, docs

**Files (modify):** call sites below, `src/renderer/src/App.vue`, `src/renderer/src/components/files/FilePane.vue`, `.claude/PROJECT_MAP.md`, plus any tests `npm test` shows asserting removed toasts.

- [ ] **Step 1: Copy confirmations → `{ log: false }`** (row 1): `FileRow.vue:98`, `PathBreadcrumb.vue:112`, `ProcessTable.vue:84`, `SitesListPanel.vue:145`, `TunnelsPanel.vue:113`, `LogLineInspector.vue:118`, `CommandPalette.vue:276`, `GenerateKeyDialog.vue:106`, `LicensePanel.vue:48`, and any other `notify.success` that directly follows a `navigator.clipboard.writeText` (check `LogTailViewer.vue:572` and `ExportSshConfigDialog.vue:137`).
- [ ] **Step 2: Input and no-op errors → `{ transient: true }`** (row 21): `LogTailViewer.vue:593, 608`, `FilePane.vue:508, 1137, 1142`, `ConnectWorkspacePanel.vue:118`, `JumpHostHopEditor.vue:80`, `SiteFormDialog.vue:413`, `CommandPalette.vue:203`, `SettingsDialog.vue:678`.
- [ ] **Step 3: Sync background completion → `{ unread: true }`** (row 3): `SyncDialog.vue:169`.
- [ ] **Step 4: Remove the remaining direct toasts.**
  - `App.vue`: replace the `updateDownloaded` `toast.add(...)` with `notify.success('Update ready', `Restart Ferry to install v${evt.version}`)`, and drop `const toast = useToast()` if it's now unused.
  - `FilePane.vue`: delete the `onCopyEntries` "Copied to clipboard" toast (no replacement), turn the paste-failure `warning` toast into `notify.error('Some items could not be copied', …)`, and remove the now-unused `useToast()`.
  - Confirm with `rg "useToast\(" src/renderer/src --glob "!**/*.test.ts"` → only `useNotify.ts`.
- [ ] **Step 5: Update `.claude/PROJECT_MAP.md`.** Rewrite the "Toasts" convention (line ~123), gotcha #24 (~226) and the "Add/change a toast" row (~244): toasts are only for errors and decision prompts; successes go to the per-launch notification history (`notifications.store.ts`, `NotificationBell.vue`); copy confirmations are never logged; transfers report once per batch per session; `useNotify` merges same-title toasts.
- [ ] **Step 6: Run `npm run typecheck` and `npm test`.** Fix tests that assert a removed success toast, or the old "Update ready" toast (`UpdateUi.test.ts`, `GlassUi.test.ts`, `FileWorkflowSafety.test.ts` are the likely ones). Expected: all green.
- [ ] **Step 7: Manual check in the app** (`npm run dev`): drop 10 small files → no toast, one bell entry "10 files uploaded", accent dot. Copy a path → nothing. Rename to an invalid name → error toast that closes after 5 s. Switch to the Classic layout → the bell moves to the header.
- [ ] **Step 8: Commit** — `feat(notify): quiet success toasts across call sites`
