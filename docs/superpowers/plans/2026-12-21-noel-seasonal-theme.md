# Noel Seasonal Theme + Holiday Discount Notice Implementation Plan

> **For agentic workers:** Implement task-by-task with `superpowers:executing-plans`.

**Goal:** Auto-enable a calm pine/gold/frost Noel ambient theme Dec 20 – Jan 2 and show a dismissible notice about the live 25% off Lifetime discount.

**Architecture:** A pure date/eligibility helper (`utils/season.ts`), persisted flags + a `data-season="noel"` root attribute in `ui.store.ts`, scoped CSS custom-property overrides in `main.css`, a Settings toggle, a notice card mounted from `App.vue`, and discount copy in the upgrade/license surfaces.

**Tech Stack:** Vue 3, Pinia, Nuxt UI v4, Tailwind v4, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-noel-seasonal-theme-design.md`

## Global Constraints

- Branch `feat/noel-seasonal-theme`; no push or PR unless asked.
- No code comments. Conventional Commits, no AI attribution.
- Pref keys: `ferry:ui:noelTheme` (`'false'` = off), `ferry:ui:noelNoticeDismissed` (`'2026'` = dismissed). `NOEL_CAMPAIGN_ID = '2026'`.
- Discount window: `2026-12-20T00:00:00Z` to `2027-01-02T23:59:59Z` inclusive (matches ferry-website `HOLIDAY_DISCOUNT.endsAt`). Theme window: local Dec 20 to Jan 2.
- Lifetime `$29.25` (was `$39`), 25% off, pricing URL `https://www.ferryssh.com/pricing`.
- Never touch `--ui-primary`, error colors, `accentColor`, panel blur; no infinite animations; caption colors stay opaque.

## Tasks

0. Branch + commit docs.
1. `utils/season.ts`: `NOEL_CAMPAIGN_ID`, `HOLIDAY_DISCOUNT`, `isNoelSeason`, `isHolidayDiscountActive`, `shouldShowHolidayNotice` + tests.
2. `ui.store.ts`: `noelThemeEnabled`, `noelNoticeDismissed`, `noelThemeActive`, `setNoelThemeEnabled`, `dismissNoelNotice`, `data-season` attribute applied in `initGlassUi` and `hydrateFromPrefs` + tests.
3. `main.css`: Noel wash/caption overrides for light and dark glass; neutralised under `prefers-reduced-transparency` and `forced-colors`.
4. `SettingsDialog.vue`: "Holiday theme (Noel)" switch (only in season).
5. `NoelNoticeCard.vue` + `App.vue` wiring + tests.
6. `UpgradeProDialog.vue` / `LicensePanel.vue` discount copy + test.
7. Typecheck, full tests, build, UI verification.
