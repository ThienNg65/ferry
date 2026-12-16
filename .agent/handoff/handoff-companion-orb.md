# Next session: implementation plan for the Companion Orb (Aurora)

Paste everything below the line into a new Claude Code session in `C:\toys\ferry-dev\ferry`.

---

Write the implementation plan for the Ferry Companion orb redesign. Use the `superpowers:writing-plans` skill.
Do not implement anything yet; the output of this session is the plan document only.

**The approved design (source of truth):** `docs/superpowers/specs/2026-11-26-companion-orb-design.md`.
Read it fully first. Everything in its sections 3, 4 and 6 is decided; do not reopen look, colour, state set,
build approach or streaming source. Section 9 lists four calls I made; keep them unless the user says otherwise.

**Read before planning:**
- `DESIGN.md` (golden rules 1, 5, 10, 11 matter most here), `docs/motion-system.md`, and
  `src/renderer/src/assets/main.css` for the `--ferry-motion-*` tokens. Reuse `src/renderer/src/utils/motionTokens.ts`.
- `.claude/PROJECT_MAP.md` (conventions and gotchas).
- Code the change touches:
  - `src/renderer/src/components/companion/CompanionAvatar.vue` (rewritten in place, same props plus `prod`, `noticing`)
  - `src/renderer/src/components/companion/CompanionTrigger.vue` (16px, line ~132)
  - `src/renderer/src/components/companion/CompanionPanel.vue` (20px header ~275, empty state ~466 becomes 96px,
    chat input for `listening`, message rendering for the chunked reveal)
  - `src/renderer/src/stores/companion.store.ts`: `CompanionAvatarState` (~line 74), `effectiveAvatarState` (~298),
    `requestAiChat` (~713), `deliverAiOrLocalReply` (~768), `pulseTalking` (~702), `ensureReleasesLoaded`
  - `src/renderer/src/components/shell/SiteTabBar.vue` `envBorder` (~156) and `src/renderer/src/utils/environment.ts`
    for the production lookup
  - `src/renderer/src/utils/companionStress.test.ts:208` asserts `'talking'`; it must become `'streaming'`
- Visual reference for exact SVG layers: `.superpowers/brainstorm/12799-1795624210/content/aurora-states-v2.html`
  (state sheet) and `streaming-prod-options.html` (S1 Lift and P1 Lower rim light). These are throwaway mockups:
  copy geometry, not code style. The palette in the spec (fixed brand blue) overrides the accent-following colours
  in `aurora-states-v2.html`.

**Facts already established (don't re-derive):**
- AI replies are not streamed: `requestAiChat` does one `companionAiChat` IPC call and returns the full text.
  The "streaming" state is driven by a client-side chunked reveal (spec 5.3).
- Production in the app uses the `error` colour (`ENVIRONMENT_TAB_BORDER.prod = 'border-error'`), so the orb's prod
  rim uses `var(--ui-error)`; AI failure uses `var(--ui-warning)`.
- Accent presets include Red and Orange, which is why the orb uses a fixed brand blue.

**What the plan must cover:**
1. Store: new state union, precedence, `hasNotice` and `prod` getters, `setListening`, error set/clear, replacing
   `pulseTalking` with the reveal, with unit tests written first (TDD).
2. Chunked reveal: chunker as a small pure util with tests (chunk count, ~1.2s cap, reduced-motion bypass, instant
   completion on interrupt), `aria-busy` handling, cards/actions shown after the reveal.
3. `CompanionAvatar.vue` rewrite: SVG layers, unique ids via `useId()`, per-state CSS custom properties, 16px
   simplified rendering (no SVG filters, still), animation gating (panel open or thinking/streaming, paused when the
   window is hidden or unfocused), reduced motion.
4. Wiring in `CompanionTrigger.vue` and `CompanionPanel.vue` (labels/tooltips next to the orb, 96px hero).
5. Verification steps from spec section 7, including the manual performance check next to a running terminal.

**Project rules to carry into the plan:**
- Run `npm run typecheck` before every build; `npm test` for tests; single file: `npx vitest run <path>`.
- `npm install` needs `--registry=https://registry.npmjs.org` (no new dependencies are expected).
- Conventional Commits, and no AI attribution or `Co-Authored-By` trailers in commit messages.
- Branch is `feat/ferry-companion-78`. The spec and this handoff are uncommitted; ask before committing.
- `.superpowers/` is not in `.gitignore`; don't commit it.

Save the plan as `docs/superpowers/plans/2026-11-26-companion-orb.md` and ask me to review it before any code.
