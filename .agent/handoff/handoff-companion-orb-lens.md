# Session Handoff — Companion Orb (frosted lens)

**Date:** 2026-11-27
**Branch / PR:** `feat/ferry-companion-78`, pushed at `78eef07`, part of draft PR [ThienNg65/ferry#165](https://github.com/ThienNg65/ferry/pull/165)
**Spec (source of truth):** `docs/superpowers/specs/2026-11-26-companion-orb-design.md` (sections 3, 4 and size rules revised on 2026-11-27)
**Plan (historical):** `docs/superpowers/plans/2026-11-26-companion-orb.md`
**Previous handoff:** `.agent/handoff/handoff-companion-orb.md` (the planning brief; superseded by this file)

---

## 1. What was built

The Companion's ferry-hull avatar is replaced by an orb that shows what the Companion is doing.

- **States** (derived in `companion.store.ts` `effectiveAvatarState`, never stored): `thinking` (`aiBusy || releasesLoading`) > `streaming` (`reveal` running) > `error` (`aiErrorLabel`) > `listening` (chat input focused and non-empty) > `idle`. Overlays: `isProd` / `prodSiteLabel` (active tab's site has `environment === 'prod'`) and `hasNotice`.
- **Chunked reveal:** AI and local replies render progressively (`utils/companionReveal.ts`: ≤20 chunks, 60ms ticks, ≤1.2s; skipped under reduced motion). Store owns the timer (`startReveal` / `finishReveal`); `pushMessage`, `closePanel`, `clearConversation`, leaving the chat view and `disposeTimers` all finish it. Cards, actions and feedback appear after the reveal. Screen readers get the full text through an `sr-only` span; the visible progressive span is `aria-hidden`. This is the seam for real provider streaming later.
- **Orb look (`CompanionAvatar.vue`):** after an in-app review the glossy "Aurora" sphere was replaced by a **frosted lens** made from Ferry's glass material:
  - 20px header and 96px empty-chat hero: translucent disc (accent mixed into white in light theme, into slate in dark theme), two blurred inner lights (accent + violet, like the ambient canvas), 1px specular edge plus keyline (`vector-effect: non-scaling-stroke`), faint accent halo.
  - 16px top bar: a Lucide-weight line glyph (1.33px ring + centre dot in `currentColor`); thinking = thicker spinning primary arc over a faded ring, error = amber ring, prod = red bottom arc, noticing = dot.
  - Colour follows the accent via `--ferry-companion-accent`, set in `ui.store.applyAccentColor`. Warm accents (`isWarmAccent` in `utils/colorRamp.ts`: saturation > 0.3 and hue < 60 or ≥ 330) fall back to brand blue `#3a7ce8` so the orb never reads as production (red) or failure (amber).
  - Animations run only when the window is visible and focused **and** (`live` prop, i.e. inside the open panel, or thinking/streaming). Reduced motion and reduced transparency handled in CSS.
- **Wiring:** trigger tooltip and aria-label carry the state, production and notice-title labels; panel header subtitle shows state / production; listening is set from the chat input and cleared when the input goes away or the panel closes.

## 2. Commits on the branch (on top of `ffaa330`)

| Commit | What |
|---|---|
| `2167cbb` | docs: spec and plan |
| `e88d8b1` | reveal planner util |
| `9e36d24` | store derives orb state, chunked reveal replaces `pulseTalking` (typecheck is red at this commit only) |
| `c3e02d7` | Aurora orb component (superseded look) |
| `e34ada7` | trigger / panel wiring, labels, 96px hero, progressive replies |
| `e4d181c` | fix: `listening` stuck after a view switch |
| `50f08fc` | fix: auto-scroll during reveal, sr-only full text, 20px renders full, small spec gaps |
| `78eef07` | frosted-lens restyle, 16px line glyph, accent following with warm fallback |

Each task got a spec + quality review; the branch got a whole-branch review and the restyle its own review (it caught a `:global(.dark)` selector that compiled to bare `.dark`; fixed before commit).

## 3. Verification status

- `npm run typecheck`: clean. `npm run build`: passes.
- `npm test`: all companion, store and colorRamp tests pass (157 in the focused set). Full suite intermittently fails 1–2 tests in `src/sidecar/wsExtension.test.ts`, `src/main/host/dpapiKey.test.ts`, `src/main/edit/EditSessionManager.integration.test.ts` or `src/main/host/upgradeMigration.test.ts`; the branch touches none of `src/main` or `src/sidecar` and they pass on rerun (flaky, pre-existing).
- **CI on #165:** not checked — `gh` is not installed on this machine, so the app could not bind the PR. Look at the Checks tab.
- **Not done (spec section 7, manual):**
  - Visual check of the frosted lens in the running app: light theme disc visibility on the white panel, dark theme (including error), 16px glyph next to the toolbar icons (closed and open), Orange/Red accent stays blue. Nobody has looked at the restyle rendered yet.
  - State matrix in light/dark × Classic/Glass with reduced motion and reduced transparency.
  - Renderer CPU/GPU next to a terminal running `top`: panel closed vs open while thinking (20px header now carries a blur filter while the panel is open).
  - A real NVDA pass of the reveal announcement.

## 4. Open items and known trade-offs

- **PR #165 text:** the orb summary pasted into the PR still describes the glossy look, fixed brand blue and 16px glow. Update it to the frosted lens.
- **Red accent + open panel:** the 16px ring turns `text-primary` (red), so the red prod arc blends in. Accepted; the panel header shows "Production" in text.
- **Parked minors:** last reveal chunk doesn't fire a lift; each reveal tick re-renders the panel's message list (fine at ≤100 messages); ~150 template lines inside `<template v-if="!isRevealing(msg)">` in `CompanionPanel.vue` were not re-indented; some tests don't restore stubs in `finally`; one panel test's `[aria-hidden]` selector could match vacuously.
- `aiErrorLabel` stays on the top-bar orb while the panel is closed until the next reply or until the panel is opened and closed (intended).
- `.claude/PROJECT_MAP.md` has a new convention line about the derived orb state (gitignored, local only).
- Untracked files left alone: `.agent/handoff/*`, `.superpowers/`, other docs under `docs/superpowers/` and `docs/ssh-connection-architecture.md`.

## 5. How to pick up

```powershell
npm run dev
```

Opens the app from this branch (the session left one running in a terminal tab). Trigger states: open the panel (Ctrl+Space) for idle at 96px; type in the input for listening; ask with AI configured, or open What's New, for thinking; any reply for streaming; an invalid Gemini key for error; connect a Production site for prod.

Single test files: `npx vitest run src/renderer/src/components/companion/`, `npx vitest run src/renderer/src/stores/__tests__/companion.store.test.ts`, `npx vitest run src/renderer/src/utils/colorRamp.test.ts`.

Project rules: Conventional Commits, no AI attribution or `Co-Authored-By` trailers, never commit `.superpowers/`, `npm install --registry=https://registry.npmjs.org` if installing.
