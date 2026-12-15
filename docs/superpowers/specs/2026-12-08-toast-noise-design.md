# Quieter notifications: error-only toasts + notification history — design

Date: 2026-12-08 · Status: draft, awaiting approval

## Intent and why

Users complain that toasts are annoying: almost every action shows one, and they pile up. The
worst cases they report are **file transfers** and **copy path**. The goal is fewer interruptions
while users can still find out what happened.

Today (as found in the code):

- One toaster in `App.vue:567`: top-center, 3.5 s, `max: 3`, collapsed stack. It covers the pane
  toolbars.
- 44 success toasts, 91 error toasts (all persistent, `duration: 0`, with a Copy action),
  2 prompt toasts, plus 1 hand-rolled "Update ready" toast in `App.vue:462`.
- `useTransferIntents.ts:136` enqueues **one transfer job per selected entry**, and
  `transferQueue.store.ts:151` / `:168` toast on every `done` / `error`. A 12-file drop gives
  12 toasts, and 12 persistent error toasts if the connection drops.
- The code no longer follows the PROJECT_MAP rule "toast only on outcomes the user didn't just
  get obvious visual feedback for".

Guidance (Modern Web Guidance, `persistent-toast-notifications`): use toasts sparingly and only
for extra information; for frequent, low-importance events, consider not toasting at all; make
the information findable after the toast is gone ("surface previous toasts"); announce
toast/notification content to screen readers.

## Decisions made with the user

1. **Toasts only for errors.** Successes and confirmations no longer pop up.
2. **A notification history** behind a bell holds the rest.
3. **History is per launch, in memory.** It clears when Ferry closes. The existing History
   dialog stays the long-term, persisted record of transfers and operations.
4. **Large-drop staging progress** moves from a toast to the existing global busy indicator.
5. **"Update ready" gets no toast.** The header already has the "Update ready" pill
   (`SiteTabBar.vue:498`) and the Command Palette has "Restart & install update".
6. **Bell placement:** at the right end of the **bottom status bar**, with the panel opening
   upward. **Fallback:** when there is no status bar (Classic preset, where
   `showActivityRail` is false, or compact width < 768 px), the same bell renders in the
   **header bar** (`SiteTabBar`), next to the Update ready pill, with the panel dropping down.
   "Tools: Right" only moves the dock, so the status bar bell does not move.

## Goals

- A drop or selection of N files gives **zero** success toasts and at most **one** error toast.
- Copying never shows a toast.
- Users can find out what happened recently by opening the bell, in every layout.
- Background results the user may have missed (batch transfer done, sync done, errors) mark the
  bell as unread.

## Non-goals

- Persisting notification history across restarts, or merging it with the History dialog.
- A user setting for which notifications appear (the guide's optional "customize" item).
  Revisit if complaints continue.
- Moving or restyling the toaster (it stays top-center, 3 visible max).
- Holding toasts while a modal is open. Most toasts raised while a dialog is open are the
  result of an action inside that dialog.
- Sound effects.

## Anti-goals (would be a failure even if it "works")

- Hiding failures. Every failed transfer or operation must still reach the user as an error
  toast **and** a history entry.
- Making the bell a second noise source: no badge count that climbs with every click, and no
  history entries for trivial actions like copying.
- Removing information users rely on with no replacement. For example, export destinations
  ("Saved to …") must stay readable in the history entry.

## Approaches considered

- **A. Trim and group:** remove redundant toasts, summarize transfers per batch, merge identical
  toasts. On its own it still pops a toast for every remaining success.
- **B. Status-bar feed + history bell:** move non-errors out of toasts into a history.
- **C. A setting (All / Errors only / Off):** cheap, but leaves noisy defaults.
- **Chosen: A + B.** A's grouping and merging (transfer batch summary, same-title merge,
  dropping trivial confirmations) combined with B's history bell, with toasts reserved for
  errors and two decision prompts. Rejected outright: only lowering `max` or the duration,
  which hides the cause instead of removing it.

## Scenario table (agreed)

Columns: **Toast** = pops up; **History** = logged in the bell list; **Dot** = marks the bell
unread.

| # | Scenario | Toast | History | Dot |
|---|---|---|---|---|
| 1 | Copy to clipboard (path, address, PID, snippet, log line, public key, device ID) | none | no | no |
| 2 | Transfers finished | none | **one entry per batch** ("12 files uploaded to /var/www") | yes |
| 3 | Sync finished while its dialog was closed | none | yes | yes |
| 4 | Edited file re-uploaded on save | none | yes | no |
| 5 | Compress / extract / paste done | none | yes | no |
| 6 | Saved / bookmarked / site saved / editor prefs reset | none | yes | no |
| 7 | Connected to a site | none | yes | no |
| 8 | Export / import done | none | yes, with the saved path | no |
| 9 | Settings saved / retention updated / license action done | none | yes | no |
| 10 | Update available (downloading) | none | yes | no |
| 11 | Update ready | none (header pill) | yes | no |
| 12 | File changed on the server — Overwrite / Discard | **keep prompt toast** | yes | yes |
| 13 | Settings failed to load — Retry | **keep prompt toast** | yes | yes |
| 14 | Transfers failed | **one per batch** ("2 of 12 transfers failed" + Show) | yes | yes |
| 15 | Connection lost / failed / reconnect incomplete | keep | yes | yes |
| 16 | File operation failed (rename, delete, chmod, move, paste, create, compress, extract) | keep | yes | yes |
| 17 | Editor load / save failed | keep | yes | yes |
| 18 | Background failure (re-upload, tunnel, update install, edit session closed) | keep | yes | yes |
| 19 | Settings / license / export / import failed | keep | yes | yes |
| 20 | Copy failed | keep | yes | yes |
| 21 | Input or "nothing to do" messages ("Nothing to copy", "Enter a single file name", "Invalid Windows filename", "Not connected", "Native picker unavailable", "Updates unavailable" in dev) | toast that **closes after ~5 s** | no | no |
| 22 | Same toast again while the first is still on screen | **merges** into it (pulses, ×N) | one entry with a count | as its kind |

## Design

### 1. `useNotify` becomes the single router

All call sites keep calling `useNotify()`. It decides where each message goes:

- `success(title, description?, opts?)` → **no toast**. Adds a history entry unless
  `opts.log === false` (copy confirmations, row 1). `opts.unread === true` marks the bell
  unread (rows 2, 3). Default: logged, not unread.
- `error(title, description?, opts?)` → persistent error toast (as today, with Copy) **plus** a
  history entry marked unread. `opts.transient === true` (row 21) gives an error-styled toast
  with a ~5 s duration, no history entry and no unread mark.
- `prompt(...)` → unchanged toast **plus** a history entry marked unread.
- **Merging (row 22):** each success/error toast gets a stable `id` built from kind + title
  (e.g. `notify:error:Rename failed`). **Prompts never merge** (*my call*). Each prompt keeps a
  unique id, because Nuxt UI's merge replaces the old toast's actions with the new one's. With
  two edit conflicts ("File changed on the server"), one file's Overwrite/Discard decision would
  be lost. Nuxt UI's `useToast().add()` already merges an add whose
  `id` is still on screen into that toast and pulses it (`_duplicate`). The history store merges
  the same way: if the newest entry has the same kind + title, bump its count and timestamp and
  replace its description.
- **Screen readers:** successes are now silent visually, so `useNotify` announces each logged
  success politely: `document.ariaNotify(text)` when available (WebView2 / Chromium ≥ 141;
  WKWebView on macOS has it from Safari 27), otherwise text written into one visually hidden
  `aria-live="polite"` region mounted once in `App.vue`. Errors are already announced by the
  toast (`role="status"`).

### 2. `notifications` Pinia store (new)

`src/renderer/src/stores/notifications.store.ts`, in memory only (no `uiPref`, no IPC):

- `entries`: newest first, **capped at 100**. Each entry has id, kind
  (`success | error | prompt`), title, description, count, timestamp, `unread`, and an optional
  action (`{ label, onClick }`, used for "Show" on transfer summaries).
- `unreadCount`, `hasUnreadError` getters. `add`, `markAllRead`, `clear` actions.
- Opening the panel calls `markAllRead`.

### 3. `NotificationBell.vue` (new) + placement

- One component: a bell button plus a `UPopover` panel listing entries (icon by kind, title,
  description, relative time, "×N" when count > 1, action button if present). The header has
  "Clear all". Empty state: "No notifications yet".
- Unread dot: **red** if `hasUnreadError`, otherwise the accent colour. No number.
- Button `aria-label`: "Notifications" / "Notifications, N unread".
- Rendered in `BottomStatusBar.vue` (right end, popover side `top`) and in `SiteTabBar.vue`
  (popover side `bottom`) only when `isCompact || !ui.showActivityRail`. At most one of the two
  is mounted. In the header it goes in the desktop right-hand cluster, next to the Update ready
  pill (Classic). In compact width that cluster isn't rendered, so the bell goes in the compact
  branch (`SiteTabBar.vue` ~255) instead, at the end of the session switcher row (*my call*).
- Panel uses the existing Tier 3 glass overlay styling like other popovers; `UPopover`
  handles Esc, outside click and flipping.

### 4. Transfer batch summaries (rows 2, 14)

In `transferQueue.store.ts`:

- Remove the per-item `notify.success` / `notify.error` calls.
- **Batch definition (*my call*, after the builder check).** Batches are kept **per
  `sessionId`**. A session's batch closes when that session has no `queued`, `active` or
  `paused` items **and** that has stayed true for a short settle delay (~1 s). This handles three
  things: `useTransferIntents` enqueues one file at a time with `await` (so the count can briefly
  hit 0 in the middle of a drop), a paused queue (no premature "complete"), and two site tabs
  transferring at the same time (no mixed summaries). Items forced to `error` by the
  sidecar-disconnect handler (`transferQueue.store.ts` ~104), which emit no transfer event, must
  also feed the batch. When a batch closes, emit:
  - one `success` history entry (unread): "12 files uploaded to /var/www/html" when they share
    a kind and destination, otherwise "12 transfers complete". A single item keeps today's
    wording ("Upload complete", file name).
  - if any failed: one `error` ("2 of 12 transfers failed", first error as description), with a
    **Show** action that calls `useDockState().openDock('transfers')`.
- Cancelled items count as neither. Clear the batch after emitting.
- Keep the existing destination-refresh logic untouched.

### 5. Call site changes

- Row 1: add `{ log: false }` to every copy success (FileRow, PathBreadcrumb, ProcessTable,
  SitesListPanel, TunnelsPanel, LogLineInspector, CommandPalette snippet, GenerateKeyDialog,
  LicensePanel device ID).
- Row 3: SyncDialog background completion gets `{ unread: true }`.
- Rows 10–11: `App.vue` "Update available" becomes a plain `notify.success`; remove the
  hand-rolled "Update ready" `toast.add` and log it via `notify.success`.
- Row 21: add `{ transient: true }` to the listed input/no-op errors.
- `FilePane.vue` calls `useToast()` directly in three places. Route them through `useNotify`:
  - "Copied to clipboard" (Ferry's internal file-copy clipboard for paste) → row 1: no toast,
    not logged (*my call*).
  - "Some items could not be copied" (paste partial failure, a `warning` today) → a normal
    persistent `error` with a history entry (*my call*).
  - "Preparing dropped files…" (a progress toast with a spinner for drops over
    `LARGE_DROP_TOAST_BYTES`) → **remove the toast; show it in the global busy indicator**
    (decided with the user). Staging already goes through `invoke()`, so
    `useGlobalActivity().isBusy` is already true during it, but the label falls back to
    "Working…". Add a reactive "staging drop" source (label plus total bytes) that
    `useGlobalActivity`'s `label` checks before the transfer count, giving
    "Preparing dropped files… (1.2 GB)". Clear it in the same `finally` that removes the toast
    today. Staging failures still raise the existing "External file drop failed" error.
- Everything else needs no edit: the router changes the behaviour.

### 6. Docs

Update PROJECT_MAP's toast convention, gotcha #24 and the "Add/change a toast" row: toasts are
for errors and decision prompts only; successes go to the notification history; transfers
report per batch; copies are never logged.

## Constraints

- Every message goes through `useNotify()`, never `useToast()` directly (existing convention).
  The direct `useToast()` uses in `App.vue` and `FilePane.vue` go away.
- No new dependencies. No code comments (project rule).
- `prefers-reduced-motion`: the bell's unread pulse, if any, must be off under reduced motion.
- Must work in both WebView2 (Windows) and WKWebView (macOS) hosts.

## Left to the builder

- Check whether Reka's `ToastRoot` restarts the auto-dismiss timer on a merged add. This only
  matters for row 21 transient errors. If it doesn't, call `toast.remove(id)` and then `add`.
- Wording and pluralization of batch summaries; relative-time formatting (reuse an existing
  util if one exists).
- Tests: `notifications.store` (merge, cap, unread, markAllRead); `useNotify` routing
  (success → no toast + entry; `log:false`; `transient`; error → toast + unread entry);
  `transferQueue.store` batch summary (all ok / some failed / single item / cancelled);
  `NotificationBell` placement (status bar vs header under Classic/compact). Update existing
  tests that assert per-item transfer toasts or success toasts (e.g. `GlassUi.test.ts`,
  `FileWorkflowSafety.test.ts`, `editSessions.store.test.ts`, `UpdateUi.test.ts`).
