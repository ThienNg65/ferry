# Ferry UI audit and polish plan (2026-12-01)

## Context

The request: a full visual-hierarchy and design-quality audit of Ferry, judged as a user would see it, followed by a phased improvement plan. No code changes were made during the audit. Two earlier audits (`docs/ui-ux-audit-2026-11-10.md`, `-11-11.md`) fixed most structural problems. Since then the product has added Modern Glass UI, the multi-tab editor, Companion/AI, Tunnels and Monitor. Most of the current inconsistency comes from those additions. **Decision taken with the user: Glass becomes the default.** Classic stays as a reduced-transparency fallback that shares the same tokens, and the phases below are ordered so each fix lands once.

**How the taste skill was applied.** `design-taste-frontend` is written for marketing sites. Its rules for heroes, photographs, one section per screen, entrance moments and 390/320 widths don't apply to a dense desktop tool, so they were dropped. Its "one system" checklist does apply, and was used: one button pair, one card style, one radius scale, one heading scale, one link look, nesting depth, contrast, focus, and quiet hover/press feedback. Its scripts (`gate.mjs`, `consistency.mjs`) were not run, because they write `.taste-skill/` state into the repo and assume a static page.

**Evidence.** Tags used throughout: **[Verified]** seen in a capture or measured in the DOM · **[Computed]** calculated · **[Source]** read in code · **[Design]** judgement. Mode tags: **C** = Classic, **G** = Glass, **Both**.
- A live capture of the user's own Ferry window: Glass, dark, about 1938×1158, with Settings open.
- The current build (`out/`, built at HEAD 4ccad95), run through `test-env/harness/ferry-test-host.mjs` against the Docker SFTP container at 1440×900. It covered first run, the picker, the trust prompt, the workspace, the Monitor dock, Settings, Companion (split mode) and the command palette, in Classic light, Glass light and Glass dark.
- DOM measurements and a sRGB contrast-compositing script ([`.agent/handoff/ui-polish-contrast.mjs`](../.agent/handoff/ui-polish-contrast.mjs), run with `node`), plus source greps across `src/renderer/src`.

## Status of earlier findings (11-10 / 11-11)

| Earlier finding | Now |
|---|---|
| F1: dock open by default | Fixed. `useDockState.ts` defaults to collapsed. |
| F2: six chrome bands | Fixed: one address row per pane. New issue: it wraps asymmetrically (H4). |
| F3: no active pane | Fixed: `ui.activePane` plus a 3px inset primary edge. |
| F4: row states | Fixed in Classic: a 2px bar, with selection stronger than hover. Glass fill is weaker (H5). |
| F5: uppercase labels | Partly fixed: 14 uppercase micro-headings remain (L1). |
| F6: tabular numbers | Fixed. |
| F7: error block | Fixed: inline strip with Retry. |
| F8: hover-only row actions | Fixed: also shown on the selected row. |
| F9: density | Fixed (Comfortable/Compact). |
| F10: arbitrary sizes | Fixed (3 left), but the problem moved into tiny named tokens (H2). |
| F11: contrast | Fixed (AA). |

The functional bugs B1–B18 from the 11-21 Glass audit are outside this visual audit and were not re-verified. Phase 7 is gated on them.

## Prioritised findings

### High

**H1. Two visual systems double the cost of every fix [Source + Verified, Both]**
- 43 `glassUiEnabled` branches across 14 components.
- Classic uses Nuxt `neutral: 'zinc'` (`vite.renderer.config.mts:20`). Glass hard-codes slate hex values (`main.css:501-505`).
- Radius is 0.5rem in Classic and 0.625/0.75rem in Glass. The fonts differ too: Segoe vs Plus Jakarta.
- In the workspace, Glass light is almost indistinguishable from Classic: the 0.88-alpha wells hide the mesh. Glass is visible only in the chrome, the picker and the overlays.
- **Recommendation:** one token set. Glass becomes the default, and Classic becomes "Glass with transparency off": the same tokens with opaque surfaces. That is already how `prefers-reduced-transparency` behaves.

**H2. Type hierarchy is flat: everything in the workspace is 10–13px [Verified, Both]**
- Measured visible text at 1440×900: 10px ×1, 11px ×16, 12px ×51, 13px ×15, and nothing larger.
- Source uses `text-2xs` (11px) 112 times and `text-3xs` (10px) 45 times. CompanionPanel alone uses 21 instances of 10px, including body copy.
- Hierarchy is carried only by weight and colour, so file names, metadata, status and chrome all read at the same level.
- **Recommendation:** a role-based scale.
  - `row` 13px: file names, log and terminal text.
  - `ui` 12px: controls and labels.
  - `meta` 11px: the minimum for any readable text.
  - `3xs` 10px: only kbd hints and count badges.
  - `title` 15–16px: dialog and panel titles.

**H3. Settings information architecture: AI and Companion live under Appearance [Verified, Both]**
- The Appearance tab holds the Glass toggle, a permanently expanded 2D colour picker (about a quarter of the dialog), density, dock position, four Companion switches, and a "Google Gemini AI & Companion Tiers" card.
- That card carries three tier badges ("Ultra · Team · Enterprise (Under Construction)"), a 50-word marketing paragraph and its own **Save AI settings** button. Every other setting applies instantly, so the save model is mixed. (`SettingsDialog.vue:809-1080`)
- **Recommendation:**
  - Add a **Companion & AI** nav section.
  - Collapse the custom colour picker behind a "Custom…" swatch.
  - Cut the tier copy to one line plus a link.
  - Keep the explicit save only for the API-key form, since it has Test connection, and label it as part of that form.

**H4. Pane headers wrap asymmetrically, so the two column headers misalign [Verified C + G; Source]**
- `FileToolbar` wraps to a second row when its own pane is under 580px wide (`@[580px]`).
- Measured at a 1100×700 viewport:
  - At a 38/62 split, the local header is 65px tall and the remote one 37px, so the local column header sits **28 CSS px lower** (103 vs 75).
  - At the default 50/50 split (550px each), both headers wrap to 65px, so the chrome stack grows back at ordinary laptop widths.
- The live 1938px capture shows the same offset.
- In a dual-pane tool, the eye compares rows across the two sides, so this breaks a core scan line.
- **Recommendation:**
  1. Share the compact state: if either pane is under the breakpoint, both use the same layout, so the headers always match in height.
  2. Before wrapping at all, move the secondary actions (New file, Bookmarks, Filter) into the existing `⋯` menu, so one row holds down to about 420px.
  3. Wrap, on both sides together, only below that width. The narrow-pane fixes from the 11-11 round must keep working.

### Medium

**M0. Selection depends on a 2px bar; the fill alone is barely visible [Computed, Both]**
- Fill contrast against the surface: Glass light 1.22:1 (`bg-primary/14`), Glass dark 1.29:1, Classic light 1.44:1 (`/25`).
- The future default (Glass) has the weakest fill.
- **Recommendation:** raise the Glass fill to `/22`, matching Classic, and keep the bar (`FileRow.vue:16`).

**M1. First run stacks four interruptions [Verified, C]**
- The sequence: legal consent, then the "Meet Ferry Companion" popover, then the "Modern Glass UI" promo toast, then the Trust-this-server modal.
- After connecting, the top-centre promo toast sits over the pane toolbars.
- **Recommendation:**
  - Show one notice at a time.
  - Delete the Glass promo once Glass is the default.
  - Delay the Companion notice until after the first successful connect and a stretch of inactivity.

**M2. Amber is used for AI help as well as warnings [Source + Verified]**
- The sparkles "ask Companion" action is `color="warning"` in `TransferItem.vue:111`, `ActivityItem.vue:105`, `TerminalView.vue:403` and `SyncDialog.vue:386`. It is `primary` in `LogLineInspector.vue:152` and `neutral` in `EditorToolbar.vue:132`.
- Users read amber as "something is wrong".
- **Recommendation:** one AI-action style: neutral ghost or soft, with the sparkles icon in `text-primary`. Keep amber only for real warning states, such as Monitor's spike alert.

**M3. Too many button styles [Source, Both]**
- 277 `UButton`s. Variants: ghost 119, outline 70, soft 57, subtle 16, link 2, none 2, plus implicit solid.
- In the picker's empty state, the primary "Add site" (soft) and the secondary "Import sessions" (outline) carry almost the same weight.
- **Recommendation:** a role map.
  - Primary: solid primary, one per surface.
  - Secondary: outline neutral.
  - Toolbar/tertiary: ghost neutral.
  - Destructive: error.
  - Soft: only for a toggled-on state (bandwidth capped, Transfer selected).
  - Retire `subtle` for buttons.

**M4. Radius drift [Source, Both]**
- Counts: `rounded-md` 90, `rounded` 67, `rounded-full` 67, `rounded-xs` 24, `rounded-lg` 19, `rounded-sm` 3. Glass adds 0.625 and 0.75rem.
- **Recommendation:** three steps. Control (`--ui-radius`), container (`--ferry-radius-card`), and pill (full) for status dots and badges only.

**M5. The header's right side is a row of equal-weight icons [Verified, Both]**
- Up to 10 controls: busy, update, Search, Companion, theme, save-site, history, settings, full screen, local-pane toggle. All are xs ghost buttons at the same rank.
- **Recommendation:**
  - Group as `[status] | Search | Companion | History · Settings`.
  - Move the theme toggle into Settings and the palette (it is already in the palette).
  - Move the local-pane toggle next to the pane it controls.

**M6. The Permissions column is the loudest metadata [Verified, Both]**
- The default friendly label is "Read, Write & Execute": a 120px button on every row, louder than Size or Modified. It also describes owner bits only (`utils/permissions.ts:66`).
- **Recommendation:** shorter friendly labels ("Full", "Read & write", "Read only", "No access"), a narrower `--col-permissions`, and the full octal kept in the tooltip. Update `permissions` tests.

**M7. Companion's visual weight and fixed violet [Verified, G]**
- The orb avatar and two mesh lobes use a fixed hue of 295–300 (`main.css:459`, `:521`), whatever accent the user has chosen.
- Split mode takes about 27% of the width and drops the remote Modified column.
- **Recommendation:** derive the orb and mesh hues from the accent, apply the 11px floor (H2), and make overlay the default Companion mode below about 1280px.

**M8. Picker balance [Verified, C]**
- With no sites, the short "Sites" empty card sits beside a tall Quick Connect form, and both float in the upper-middle of the window.
- **Recommendation:** stretch both cards to equal height, centre the empty state inside its card, and make Quick Connect the lead column when there are no sites (`SessionManagerView.vue`).

### Low
- **L1.** 14 uppercase micro-headings remain, against the sentence-case rule in design doc 03: CommandPalette "ACTIONS", ShortcutsDialog, site group headings, LogLineInspector, ProcessTable, EditorCustomizePopover, JumpHostHopEditor, SyncDialog. [Source]
- **L2.** The date column mixes two formats: "Dec 1, 09:31 AM" for this year and "Apr 23, 2025" (no time) otherwise. That produces ragged widths. Use one fixed-width format, with the full date in the tooltip (`utils/format.ts:28`). [Source]
- **L3.** The Classic modal scrim is very light, so the file rows behind Settings compete with it. [Verified C]
- **L4.** Some targets are under 24px tall: breadcrumb segments (20px), column sort headers (16px) and permission chips (20px). Icon buttons pass. [Verified]
- **L5.** Dark Glass muted text in the wells is 6.76:1. That passes AA but misses DESIGN.md's own ≥7:1 target. [Computed]
- **L6.** Small redundancies:
  - The dock's "Transfer queue" header label repeats the tab name.
  - The command palette ranks window actions (Minimize, Full screen) alongside core actions.
  - Only one palette item shows a shortcut hint. [Verified/Source]

## Proposed hierarchy and design direction: "quiet instrument"

Five levels of emphasis. Each step down loses contrast, size or saturation, never all three at once:
1. **Content:** file names, terminal, log lines. 13px, `text-highlighted`/`default`, on the most opaque surface (the well).
2. **Location and state:** the current breadcrumb segment, the active-pane edge, selection, connection dot. The accent is used here and on the primary action, nowhere else.
3. **Actions:** ghost neutral icons until hover. One solid primary per surface: Connect, Transfer selected, Save.
4. **Metadata:** size, date, permissions. 11–12px, `text-muted`, tabular, short.
5. **Chrome:** tabs, dock strip, status bar. The translucent tier, quietest text.

Glass becomes the default. Translucency stays only on Tier-1 chrome and overlays; wells stay near-opaque. The mesh derives from the accent. There is one neutral family: switch Nuxt `neutral` to `slate` and delete the hard-coded Glass text hexes. One radius scale, one button role map, one AI-action style. Classic is the same system with `--ferry-glass-*` set opaque. Ferry's identity (dual pane, accent engine, environment colours on tabs, Plus Jakarta and the mono fonts, restrained motion tokens) is unchanged.

## Implementation plan (each phase is its own PR)

Guardrails for every phase:
- Follow DESIGN.md: never nest `backdrop-filter`, no per-row blur, never remount `TerminalView`/`BottomDock`, keep `--ferry-caption-bg` opaque, keep both reduced-motion and reduced-transparency fallbacks.
- When a phase touches a component, replace that component's `glassUiEnabled` ternaries with tokens where it can. There is no big-bang removal.

**Phase 0: Record the audit (docs only)**
- Save this audit as `docs/ui-ux-audit-2026-12-01.md`, following the existing naming.
- Link it from DESIGN.md §2.
- Take fresh evidence captures from the test env (never the live window, which shows a real internal host and local folder names) into `docs/product-testing/evidence/2026-12-01/`.

**Phase 1: Token foundation (H1, M4, L5)**
- Update DESIGN.md §1 and Golden Rule 1 here, not in Phase 7. Glass is the target default by the user's decision, and Classic becomes "the same tokens, opaque". The change to Classic's greys is intended, and the PR says so.
- `vite.renderer.config.mts`: set `neutral: 'slate'`.
- `main.css`: drop the hard-coded Glass text hexes so both modes resolve the same `--ui-text-*`. Add `--ferry-radius-control/container`. Make `.ferry-ambient-canvas` mesh lobes use accent-derived `--ui-color-primary-*` in place of the fixed violet `oklch(… 295–300)`.
- `docs/design-system/02-styling-and-tokens.md` and `03-typography-system.md`: document the radius steps, the role-based type scale (H2) and the button role map (M3).
- Verify: re-run the contrast script in all four mode×theme combinations. Check the Win11 caption sync (`resolveCaptionColorRef`) still gets an opaque colour.

**Phase 2: Workspace hierarchy (H4, M0, M6, L2, L4)**
- `FileToolbar.vue` + `FilePane.vue`: overflow secondary actions into `⋯` first. Derive one shared `compactHeader` flag from the narrower pane (e.g. in `ui.store`, fed by each pane's container width) so both headers switch together.
- `FileRow.vue`: raise the Glass selection fill to `/22`. Narrow the permissions column.
- `utils/permissions.ts` (+test): short friendly labels.
- `utils/format.ts` (+`format.test.ts`): one fixed-width date format.
- Raise breadcrumb and sort-header hit areas to 24px without changing the row's visual height (padding or a pseudo-element).
- Keep: Ctrl+F filter focus (`toolbarRef`), drag-and-drop on the pane root, bookmarks.

**Phase 3: Settings structure (H3, L3)**
- `SettingsDialog.vue`: add a `companion` nav entry with its own `SettingsRow` group and move the four Companion switches plus the AI provider card into it. Trim the tier copy.
- Collapse the colour picker behind a "Custom…" swatch.
- Darken the Classic modal overlay through the `UModal` `ui.overlay` class.
- Keep the arrow-key tablist behaviour and focus trap (11-21 audit B16).

**Phase 4: Action and colour semantics (M2, M3, M5, L1, L6)**
- Apply the AI-action style in `TransferItem`, `ActivityItem`, `TerminalView`, `SyncDialog`, `LogLineInspector` and `EditorToolbar`.
- Apply the button role map to the picker (`SessionManagerView`: Add site becomes solid).
- `SiteTabBar.vue`: group the header controls with separators, move the theme toggle out, and move the local-pane toggle beside the pane.
- Sentence-case the 14 micro-headings.
- Drop the "Transfer queue" label. Give the Import/Export button an `aria-label`.

**Phase 5: First run and the picker (M1, M8)**
- `App.vue`: queue notices so only one shows at a time.
- `CompanionTrigger.vue`: show the notice after the first connect and idle time.
- `SessionManagerView.vue`: equal-height columns, and Quick Connect leads when there are no sites.

**Phase 6: Type floor (H2, M7 type part)**
- Replace `text-3xs` with `text-2xs` wherever it holds readable text: CompanionPanel, TerminalCommandBar, LogTailViewer, Monitor/ProcessTable, TunnelsPanel, BottomDock badges excepted.
- Add `text-base`/`text-lg` titles to the dialog and panel headers that currently use `text-sm`.
- Check virtualizer `estimateSize` where row text size changes.

**Phase 7: Make Glass the default (H1 completion, M7)**
- Gate: re-verify the 11-21 Glass audit blockers B1–B7. Commit `e6e6773` (#151, "remediate Modern Glass UI audit regressions") touched the files behind them: CommandPalette, LogSearchBar, ConnectionModals, PathBreadcrumb, BottomDock, FileToolbar. This should be a short re-check in the test env, not an open dependency.
- `ui.store.ts`: the default `glassUiEnabled` becomes true for new installs, and a stored `'false'` is respected.
- Remove the promo toast (`App.vue`) and the "In Development" badge (`SettingsDialog.vue:817`).
- Rename the Classic toggle to "Reduce transparency".
- Tint the Companion orb from the accent (`CompanionAvatar.vue`). Make overlay the default Companion mode below about 1280px.
- Confirm DESIGN.md (already updated in Phase 1) matches what shipped.

## Verification (every phase)
- `npm run typecheck` and `npm test`, plus the targeted tests named above (`format.test.ts`, the `permissions` test, `ui.store.test.ts`, `rowStyle`/FileRow tests if present).
- Visual check through the test env:
  ```powershell
  node test-env/scripts/setup-env.mjs
  ```
  ```powershell
  node test-env/harness/ferry-test-host.mjs --profile=audit --port=45811
  ```
  Then Quick Connect to `127.0.0.1:2299` (test credentials in `test-env/README.md`). Capture before and after at 1440×900 and 1100×700, in Classic and Glass, light and dark.
- DOM checks in the browser pane:
  - Both panes' first `[role=row]` top values are equal at uneven pane widths (H4).
  - The visible font-size histogram has no readable text under 11px (H2).
  - No control under 24px tall (L4).
- Re-run `node .agent/handoff/ui-polish-contrast.mjs` (update its token values first if Phase 1 changed them): text ≥4.5:1 everywhere and ≥7:1 in wells; selection fill plus bar gives a ≥3:1 non-colour cue.
- Regression: xterm stays mounted across dock and theme toggles; drag-and-drop; Ctrl+K and Ctrl+F; accent presets keep working in both modes.
