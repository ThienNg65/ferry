# Noel Seasonal Theme & Holiday Discount Notice (Short Design)

## Intent & Why
Christmas is coming (today is Dec 21, 2026), and `ferry-website` (`26f5571`, synced on `main`) is currently running a live **Holiday Discount: 25% off Lifetime** (`$39` → `$29.25`, ends `2027-01-02T23:59:59Z`). Add a temporary, tasteful Noel ambient theme inside Ferry that turns on automatically during the holiday window, greets users with the upcoming Christmas + live website discount notice, and shuts itself off automatically after Jan 2, 2027.

## Goals, Non-Goals & Anti-Goals
- **Goals:**
  - Auto-enable a calm evergreen pine + soft warm-gold + frost ambient wash (`data-season="noel"`) during Dec 20 – Jan 2 without altering the user's saved `accentColor`.
  - Allow 1-click opt-out in Settings → Appearance (persisted via `ferry:ui:noelTheme`).
  - Show a compact, dismissible floating notice card during the active holiday discount window announcing Christmas is coming and the live **25% off Lifetime (`$29.25`, was `$39`)** offer on `ferryssh.com/pricing` (ends Jan 2, 2027, 23:59 UTC).
  - Echo the same 1-line holiday discount badge/note inside `UpgradeProDialog.vue` and `LicensePanel.vue` while the discount is active so pricing messaging matches `ferry-website`.
  - Automatically hide theme toggle and discount copy after the window expires — no rush cleanup release needed.
- **Non-Goals:**
  - No changes to `ferry-website` (the discount is already live on `main`).
  - No falling snow, infinite ambient animations, favicon swaps, or backend/IPC changes (`settings:setUiPref` already accepts any `ferry:ui:*` key ≤ 64 chars).
  - No new terminal color scheme or forced theme change.
- **Anti-Goals (would make this a failure):**
  - Showing external pricing/discount CTAs on Mac App Store builds (`license.storeBuild === true`).
  - Showing a "buy Lifetime 25% off" pitch to users who already own Pro (`license.isPro`).
  - Advertising an expired discount next December (discount window is pinned strictly to `2027-01-02T23:59:59Z`, matching `ferry-website`'s `HOLIDAY_DISCOUNT.endsAt`).
  - Using bright red in the ambient wash where it could be confused with `PROD` / error alerts.
  - Overlapping `ReviewPromptCard`, adding `backdrop-filter` to Layer 1 workspace panels, or unmounting `TerminalView`.

## Constraints
- Follow [DESIGN.md](../../../DESIGN.md): static `.ferry-ambient-canvas` (zero infinite `@keyframes`), zero blur on Layer 1 panels, Layer 2 `.ferry-overlay` for the floating card, opaque `--ferry-caption-bg` (`alpha === 255`) for Windows 11 DWM titlebar sync, `prefers-reduced-transparency` / `prefers-reduced-motion` honored, WCAG 2.2 AA contrast.
- Respect `license.storeBuild` (no external upgrade links) and `needsLegalConsent` (don't display notice before legal consent is accepted).
- Use `ferry:ui:*` prefs via `writeStored()` (zero sidecar/contract changes).
- Release note awareness: shipping as `feat:` triggers a minor bump in Release Please.

## Approaches Considered
1. **Date-gated CSS layer (`data-season="noel"`) + dismissible discount notice *(selected)*** — Scoped ambient override leaves `accentColor` intact, works for Free and Pro (not blocked by `FREE_MAX_ACCENT_PRESETS`), matches `ferry-website`'s exact end timestamp, and auto-expires. *Trade-off:* small seasonal CSS/util stays dormant after Jan 2 until removed later.
2. **Permanent "Pine / Noel" accent preset** — Smaller diff, no date logic. *Trade-off:* overwrites user's saved accent, can't blend pine + gold/frost, doesn't auto-expire.
3. **Full holiday skin with drifting snow + icon swap** — More festive. *Trade-off:* conflicts with DESIGN.md Rule #2 (static Layer 0 canvas) and adds GPU/cleanup cost for a ~12-day run.

## Design Decisions
- **Seasonal helper (`src/renderer/src/utils/season.ts`):**
  - `NOEL_CAMPAIGN_ID = '2026'`
  - `HOLIDAY_DISCOUNT_START_MS = Date.parse('2026-12-20T00:00:00Z')`
  - `HOLIDAY_DISCOUNT_END_MS = Date.parse('2027-01-02T23:59:59Z')` (exact match with `ferry-website/app/utils/paddle.ts` `HOLIDAY_DISCOUNT.endsAt`)
  - `HOLIDAY_DISCOUNT_COPY`: `25% off`, Lifetime `$39` → `$29.25`, ends Jan 2, 2027 (23:59 UTC), automatic local PPP pricing at checkout.
  - `isNoelSeason(now = new Date())`: Dec 20 – Jan 2 local calendar window (theme).
  - `isHolidayDiscountActive(nowMs = Date.now())`: `nowMs >= HOLIDAY_DISCOUNT_START_MS && nowMs <= HOLIDAY_DISCOUNT_END_MS` (discount notice & dialog note; never falsely fires in 2027+).
- **UI Store (`src/renderer/src/stores/ui.store.ts`):**
  - State: `noelThemeEnabled` (loaded from `ferry:ui:noelTheme`, defaults `true` — active only when `isNoelSeason()` is true), `noelNoticeDismissed` (loaded from `ferry:ui:noelNoticeDismissed`, true when equal to `NOEL_CAMPAIGN_ID`).
  - Getter/helper: `isNoelThemeActive` (`isNoelSeason() && noelThemeEnabled`).
  - `applyNoelSeasonClass(active)` toggles `data-season="noel"` on `document.documentElement` and re-runs `applyTheme(this.theme)` so Windows 11 `--ferry-caption-bg` stays synced.
  - Called on `initTheme()` / `hydrateFromPrefs()` and `setNoelThemeEnabled(enabled)`.
- **Scoped Noel Ambient CSS (`src/renderer/src/assets/main.css`):**
  - Under `html.ferry-glass[data-season="noel"]` (Light) and `html.dark.ferry-glass[data-season="noel"]` (Dark):
    - Overrides `--ferry-ambient-wash` to a restrained 3-stop wash: evergreen pine (`#1e7f5a` Light / `#166f4d` Dark), soft warm champagne gold (`#c99a3e` at low alpha), and cool frost highlight (`#9fd0e8` / `#4a89a8` at low alpha).
    - Overrides `--ferry-caption-bg` to a subtle opaque pine-tinted tray blend (`color-mix(in srgb, #1e7f5a 7%, ...)`).
    - Adds subtle warm-gold `--ferry-panel-sheen` tweak only if visually clean; zero changes to `--ui-primary`, `--ui-color-error-*`, or panel opacity/blur.
    - Explicitly disabled (`--ferry-ambient-wash: none`) under `prefers-reduced-transparency: reduce`.
- **Settings Toggle (`src/renderer/src/components/shell/SettingsDialog.vue`):**
  - Inside Appearance tab, rendered only when `isNoelSeason()` is true:
  - Row: **Holiday theme (Noel)** — "Seasonal pine & gold ambient wash (ends Jan 2)." with `USwitch` bound to `ui.noelThemeEnabled`.
- **Floating Holiday Notice (`src/renderer/src/components/shell/NoelNoticeCard.vue`):**
  - Mounted in `App.vue` only when `isHolidayDiscountActive() && !ui.noelNoticeDismissed && !licenseStore.storeBuild && !licenseStore.isPro && !needsLegalConsent && !reviewPrompt.visible`.
  - Uses `.ferry-overlay` in the same bottom-right slot as `ReviewPromptCard` (`bottom-10 right-3`, compact `inset-x-3 bottom-16`), `Escape` dismisses, focus-safe, with `aria-label="Holiday notice"`.
  - Layout sketch:
    ```
    ┌──────────────────────────────────────────┐
    │ ✦  Christmas is almost here          [×] │
    │    Get Ferry Lifetime for $29.25 ($39) — │
    │    25% off until Jan 2. Local PPP at     │
    │    checkout.                             │
    │                                          │
    │    [View 25% off]  [Turn off theme]      │
    └──────────────────────────────────────────┘
    ```
  - `View 25% off` opens `https://www.ferryssh.com/pricing` via `openExternal()` and dismisses the notice.
  - `Turn off theme` disables the Noel wash (`ui.setNoelThemeEnabled(false)`) and dismisses the notice (also easy to re-enable in Appearance).
  - `[×]` or `Escape` dismisses the notice only (`ui.dismissNoelNotice()`), keeping the Noel theme on.
- **Pricing Dialog Sync (`UpgradeProDialog.vue`, `LicensePanel.vue`):**
  - While `isHolidayDiscountActive() && !license.storeBuild && !license.isPro`, show one subtle pine-tinted pill/note above or beside the pricing button: `Holiday Discount: 25% off Lifetime ($29.25, was $39) · Ends Jan 2`.
- **Tests:**
  - `src/renderer/src/utils/season.test.ts`: boundary tests for `isNoelSeason()` (Dec 19, Dec 20, Dec 25, Jan 2, Jan 3) and `isHolidayDiscountActive()` (before start, active, exact end, 1ms after end, Dec 2027 must return `false`).
  - Store test coverage in `ui.store.test.ts` for `noelThemeEnabled` / `noelNoticeDismissed` defaults, persistence, and `data-season` DOM toggle.
  - Component test for `NoelNoticeCard.vue` verifying visibility gating (`storeBuild`, `isPro`, dismissed, `reviewPrompt.visible`) and actions (`View 25% off`, `Turn off theme`, Escape).

## Left to the Builder
- Exact alpha tuning of the 3 radial stops in `main.css` so both Light ("Porcelain Ambient") and Dark ("Obsidian Ambient") look festive without muting readability or clashing with warm/cool user accents.
- Choosing the crisp Lucide icon (`i-lucide-sparkles` or `i-lucide-snowflake` or `i-lucide-gift`) for `NoelNoticeCard.vue`.
- Verifying the production bundle across Light/Dark themes and `Reduce transparency` ON/OFF per `AGENTS.md`.
