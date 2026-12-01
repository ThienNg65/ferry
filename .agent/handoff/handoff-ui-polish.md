# Session Handoff: UI polish from the 2026-12-01 audit

**Date:** 2026-12-01
**Audit (the plan):** [docs/ui-ux-audit-2026-12-01.md](../../docs/ui-ux-audit-2026-12-01.md) (untracked, not committed)
**Audited at:** `feat/modern-code-editor` HEAD `4ccad95` (2 commits ahead of `main`, not merged)
**Log Tail plan:** [docs/ui-ux-audit-2026-12-01-log-tail.md](../../docs/ui-ux-audit-2026-12-01-log-tail.md) (phases LT-A to LT-D, run after Phase 1)
**Mockup (before/after, private):** https://claude.ai/artifact/9npg7dKwz2DvWN3LWmxmNq
**Contrast check:** [ui-polish-contrast.mjs](ui-polish-contrast.mjs) (`node .agent/handoff/ui-polish-contrast.mjs`)
**Status:** audit only. No source file has been changed. Phase 0 is half done: the audit is saved, but it isn't linked from DESIGN.md yet and the evidence captures aren't saved.

---

## 1. Decisions already made (do not reopen)

- **Glass becomes the default.** Classic becomes "the same tokens, opaque", which is how `prefers-reduced-transparency` already behaves. Phase order follows from this, so every fix lands once.
- **One phase = one branch = one PR.** Phases are independently reviewable. Don't combine them.
- The taste skill (`design-taste-frontend`) was used only for its "one system" checklist. Its marketing-page rules and its scripts (`gate.mjs`, `consistency.mjs`) don't apply to Ferry. Don't run them; they write `.taste-skill/` state into the repo.

## 2. Base branch

`EditorToolbar.vue` (Phase 4) exists only on `feat/modern-code-editor`.
- If that branch has merged to `main`, cut every phase from `main`.
- If not, ask the user. Either cut from `feat/modern-code-editor`, or cut from `main` and skip the `EditorToolbar` item in Phase 4.

## 3. Test environment (already set up once on this machine)

```powershell
node test-env/scripts/setup-env.mjs
```
```powershell
node test-env/harness/ferry-test-host.mjs --profile=audit --port=45811
```

- Open `http://127.0.0.1:45811` in the built-in browser pane. Quick Connect to `127.0.0.1:2299` with the test credentials in `test-env/README.md`.
- The `audit` profile already has legal consent accepted, the host key trusted, and Glass + dark persisted.
- The harness serves the **built** `out/` folder. Run `npm run build` after each change before capturing.
- Never capture or commit the user's live Ferry window: it shows a real internal host and local folder names.

DOM check for H4 (header alignment) and H2 (type floor). Run it in the browser pane at 1100×700 after dragging the pane splitter to an uneven split:

```js
({
  panes: [...document.querySelectorAll('[data-pane]')].map(p => ({
    side: p.dataset.pane,
    w: Math.round(p.getBoundingClientRect().width),
    headerH: Math.round(p.children[0].getBoundingClientRect().height),
    firstRowTop: Math.round([...p.querySelectorAll('[role="row"]')].find(e => e.getBoundingClientRect().height > 0)?.getBoundingClientRect().top)
  })),
  fontSizes: (() => { const s = {}; document.querySelectorAll('body *').forEach(el => {
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) return;
    if (![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) return;
    const f = getComputedStyle(el).fontSize; s[f] = (s[f] || 0) + 1 }); return s })()
})
```

Baseline from the audit:
- At a 38/62 split, the local `firstRowTop` is 103 and the remote one 75.
- Visible text sizes are 10px ×1, 11px ×16, 12px ×51, 13px ×15.

## 4. Kickoff prompt for the next session (copy and paste)

```text
Implement Phase <N> of the Ferry UI audit.

Read first, in this order:
1. .agent/handoff/handoff-ui-polish.md (decisions, base branch, test env, DOM checks)
2. docs/ui-ux-audit-2026-12-01.md (findings and the phase you are doing; the "Implementation plan" section is the spec)
3. DESIGN.md and the design-system doc the phase touches (02 tokens, 03 typography)
4. .claude/PROJECT_MAP.md "Conventions" and "Gotchas"

Scope: only the findings listed under Phase <N>. If you notice something outside it, note it in the PR description; don't fix it.

Workflow:
- Use the frontend skill named in CLAUDE.md (design-taste-frontend) only for its "one system" checklist. Do not run its scripts.
- Create branch `fix/ui-audit-phase-<N>` from the base in handoff section 2.
- Before editing, capture "before" screenshots in the test env: 1440x900 and 1100x700; Classic and Glass; light and dark.
- TDD for logic: write or update the unit test first for any util you change (permissions.ts, format.ts, ui.store.ts), watch it fail, then make it pass.
- Make the smallest change that resolves each finding. Reuse existing tokens (--text-*, --ferry-motion-*, --ferry-radius-*), SettingsRow, the density setting and the existing ⋯ menu. No new dependencies, no new abstraction layers.
- Wherever you touch a component, replace its `ui.glassUiEnabled ? … : …` class branches with tokens if the result is visually equivalent. Don't sweep untouched files.

Guardrails (from DESIGN.md; breaking any of these blocks the PR):
- Never nest backdrop-filter. No blur, filter or shadow on virtualized rows.
- Never re-key or unmount BottomDock / TerminalView (xterm must survive dock and theme toggles).
- --ferry-caption-bg stays 100% opaque (Win11 caption sync).
- Keep the prefers-reduced-motion and prefers-reduced-transparency fallbacks.
- Text >= 4.5:1 everywhere, >= 7:1 in content wells. Readable text >= 11px.

Verify before saying done:
- npm run typecheck
- npm test (and name the targeted tests you ran)
- npm run build, then "after" captures in the same 8 combinations, plus the DOM check from handoff section 3
- node .agent/handoff/ui-polish-contrast.mjs (update its token values first if this phase changed them)
- Regression: drag-and-drop between panes, Ctrl+K, Ctrl+F, F2 rename, accent presets in both modes, terminal still alive after toggling dock side and theme

Commit with Conventional Commits (fix(ui): / feat(ui): / docs:) and no AI attribution or trailers. Don't push or open a PR until I say so. Report: what changed per finding ID, before/after capture paths, test output, and anything you could not verify.
```

Suggested order: 0 → 1 → 2 → 3 → 4 → 5 → 6 → 7.
- Phases 2–6 only depend on Phase 1's tokens.
- Phase 7 (flip the default) goes last and starts with a re-check of the 11-21 Glass audit blockers B1–B7 (likely closed by `e6e6773` / #151).

## 5. Still running on this machine

When this handoff was written, the following were still running:
- the `ferry-test-host` on port 45811 (profile `audit`);
- the Docker containers `ferry-test-sftp` and `ferry-test-staging`;
- the test proxy (ports 10800/18080).

Stop them with:

```powershell
node test-env/scripts/teardown-env.mjs
```

Add `--clean` to also delete `test-env/.runtime/`, which deletes the `audit` profile too.
