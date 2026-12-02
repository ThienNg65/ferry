# Log Tail UI audit and plan (2026-12-01)

Companion to [ui-ux-audit-2026-12-01.md](ui-ux-audit-2026-12-01.md). Same method, the same tags (**[Verified]**, **[Source]**, **[Computed]**, **[Design]**) and the same direction: Glass becomes the default, and the screen follows the "quiet instrument" hierarchy.

**Scope:** the Log Tail dock panel. That is `LogTailViewer.vue` plus `LogSearchBar.vue`, `LogTailControls.vue`, `LogLineInspector.vue`, `LogRail.vue`, and `utils/logParser.ts` / `logRail.ts`.

**Evidence:** the build at `4ccad95`, run in the test env, tailing `/config/logs/app.log` from the Docker container. That log has a live emitter writing about one line a second, mixing INFO, WARN and ERROR. It was viewed in Glass dark at 1440×900, with the dock at its default height and maximized, and with the line inspector open on an error line.

## What the screen is for

An on-call user watches a live log while working. They need to:
- see errors the moment they arrive;
- find a pattern with search;
- stop the stream to read;
- inspect one line;
- get back to live.

Errors and the newest lines must be the loudest things on screen. Everything else should recede.

## Findings

| ID | Priority | Finding | Evidence | Recommendation |
|---|---|---|---|---|
| LT1 | High | **The log text is smaller than the rest of the app.** Messages are 11px mono, and timestamps and line numbers are 10px, on a 20px line. This is the screen's main content, yet it is set below the app's own 13px row size. | [Verified] 104 elements at 10px and 71 at 11px in the panel | Messages at 13px (`text-row`), line numbers and time at 11px (`text-2xs`), line height 22px. Update the virtualizer `estimateSize` to match. |
| LT2 | High | **Warnings are marked four times, and errors don't stand out from them.** Each warning has a `WRN` badge, the raw `[WARN]` token, a full-row amber fill, an amber bar and amber text. With 52 warnings in 260 lines, about a fifth of the screen is coloured bands, so the 16 errors hardly stand out. | [Verified] · `logParser.ts:99-130` | Only errors get a row fill. Warnings keep the bar and badge, with no fill. Dim the raw `[LEVEL]` token wherever a badge is shown (the raw text stays selectable and copyable). |
| LT3 | High | **The default dock shows 4 lines.** "Tail this file live" opens the dock at its minimum height (224px). | [Verified] 1440×900 | When a tail starts from a file action, open the dock at about 45% of the window height, or at the user's last height if that is larger. |
| LT4 | Medium | **The timestamp takes the first 24 characters of every line.** The full ISO value `2026-12-01T03:32:05.000Z` repeats the same date on every line. | [Verified] | Show the time only (`03:32:05.000`). Add a thin date divider where the day changes. Keep the full value in the tooltip and the inspector. |
| LT5 | Medium | **The toolbar is spread over two rows of icons that are hard to read.** Row 1 has the file tab, the Live/Paused pill, the rate and line count, and `⋯`. Row 2 has search, ↑↓, `Aa`, `.*`, a funnel, a highlighter, mono level chips ("Warn+") and a pin filter. The level chips are 20px tall. | [Verified] | One toolbar row: the search field (with `Aa` and `.*` inside it as toggles, and "3 of 12" next to it), then a segmented level control in sans text ("All · Errors 16 · Warnings 52 · Info · Debug"), then the Live state. Move the rate and line count to a footer. |
| LT6 | Medium | **The paused state is easy to miss.** Clicking a line pauses the stream, and the only sign is the small top-right pill turning into "Paused (+3)". | [Verified] | A footer bar that reads "Paused · 3 new lines · Resume (Space)", in the accent colour. Keep the floating "Jump to latest" for when the stream is live but scrolled up. |
| LT7 | Medium | **The inspector shows little.** For a plain-text line it shows the line number, the level, the timestamp and "RAW LINE", in a 290px panel. | [Verified] | Put a header with time, level and source (when the parser finds one), then the message in 13px, then the raw line. End with an action row: Copy, Pin, and Ask Companion in the neutral AI style from M2 of the main audit. Use sentence-case labels. |
| LT8 | Medium | **Hover actions are small and repeated on every line.** Pin, Explain and Copy are 16×16 buttons on each line. | [Verified] | Keep Pin and Copy on hover at a 22–24px target. Move Explain to the inspector's action row. |
| LT9 | Low | **Level colours bypass the theme.** `logParser.ts` and `LogRail.vue` use the raw `rose`, `amber`, `sky` and `neutral` Tailwind colours. | [Source] | Use the semantic `error`, `warning`, `info` and `neutral` tokens, so they follow the theme and the Phase 1 tokens. Update `logParser.test.ts` and `logRail.test.ts`. |

**Keep as they are:** the right-edge rail (a minimap of errors and pins), the floating "Jump to latest", pinned lines, regex and match-case search, keyword highlighting, JSON detection, and the virtualized list.

## Plan (each phase is its own PR, after Phase 1 of the main audit)

1. **LT-A: Type and tokens (LT1, LT9).**
   - Change: font sizes in `LogTailViewer.vue` and `LogLineInspector.vue`; the virtualizer estimate; semantic colours in `logParser.ts` and `LogRail.vue`.
   - Tests: `logParser.test.ts`, `logRail.test.ts`.
2. **LT-B: Level emphasis and time (LT2, LT4).**
   - Change: the warning fill is removed, and the raw level token is dimmed. Time-only display goes through a small formatter with a test, and a date divider row is added in the virtualized list (a row type of its own, not a style).
3. **LT-C: Toolbar and status (LT5, LT6).**
   - Change: `LogSearchBar`, `LogTailControls` and the level filter merge into one row. A footer status bar shows the rate, the line count, and the Paused/Resume state.
   - Keep: every shortcut (Ctrl+F, Enter / Shift+Enter, Alt+C, Alt+R, Space) and the aria-pressed states.
4. **LT-D: Inspector and dock height (LT3, LT7, LT8).**
   - Change: the inspector gets a fields header and an action row. Per-line hover actions are cut to Pin and Copy at a 24px target. When a tail opens from a file action, `useDockState.openDock` opens the dock at about 45% height.

## Verification

- `npm run typecheck`, `npm test`.
- In the test env, tail `/config/logs/app.log` (it writes a new line about every second) and capture before/after in Glass dark and light at 1440×900 and 1100×700.
- Check:
  - errors are visible at a glance among the warnings;
  - with the default dock, at least 12 lines show when a tail opens;
  - clicking a line shows the paused bar, and Space resumes;
  - every search and level shortcut still works;
  - the tail survives switching dock tabs and dock sides.
