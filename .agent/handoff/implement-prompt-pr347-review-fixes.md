# Prompt: implement the PR #347 review fixes

Copy everything below the line into a new Claude Code session opened at `C:\toys\ferry-dev\ferry`.

---

Implement the approved plan in `docs/superpowers/plans/2026-12-06-pr347-review-fixes.md`. Read it in full first. Then read `CLAUDE.md` and `.claude/PROJECT_MAP.md`.

PR #347 is the draft "Phase 1 freemium licensing" PR, on branch `add-marketing-docs`. The plan fixes two sets of findings on it: CodeRabbit's review, and a collaborator's request to keep licensing out of the Mac App Store build. Each finding has already been checked against the code. These decisions are settled, so don't reopen them:

- **Mac App Store build:** fully unlocked. `requirePro` never throws there. All license UI is hidden, and the store build makes no license network calls and never runs `machineId`. Detect the build with `isMacAppStoreBuild()` in `src/main/host/distribution.ts`, the helper from #358.
- **CodeRabbit doc comments:** fix every one, including the comments on unrelated plans and specs.
- **Branch:** all work goes on `phase1-finish`. Don't push. Updating the PR is a separate step that the user approves.
- **Privacy contact:** deletion requests go through the private Security Advisory link on `ThienNg65/ferry-release`.
- **BottomDock right-rail finding:** stale. Change no code for it.

## Before you start

1. Run `git status`. If a merge is still in progress (`.git/MERGE_HEAD` exists, or files are marked `UU`), stop and ask the user to finish it. Don't resolve it or commit it yourself.
2. Make sure `src/main/host/distribution.ts` exports `isMacAppStoreBuild`.

## How to work

- Work through the plan's commits 1-7 in order, and make one commit for each. Use the plan's Conventional Commit subjects. Don't add AI attribution or trailers.
- For each finding:
  - Re-read the code first. Line numbers may have moved.
  - If a finding no longer applies, skip it and note the reason for the final report.
- Code rules from `CLAUDE.md`:
  - Add no code comments. The only exception is the plan's `shortcut:` note on the KV race.
  - Keep each change minimal and match the style of the surrounding code.
- Write the tests before the fix where the plan lists tests. Reuse the existing helpers:
  - `makeKv`, `flush` and `fetchLog` in `workers/license-api/src/index.test.ts`
  - `vi.stubEnv('FERRY_DISTRIBUTION','mas')`
  - the guard and assert pattern at `license.store.test.ts:76-81`
- Commit 6 also edits `C:\toys\ferry-dev\ferry-release\PRIVACY.md`. That is a separate repo. Commit there, but don't push.

## After each commit

Run `npm run typecheck` and the focused tests. Here are the focused tests for the first three commits:
```
npx vitest run scripts/lib/licensePublicKey.test.mjs     # commit 1
npx vitest run workers/license-api                       # commit 2
npx vitest run src/main/license                          # commit 3
```

## When you're done

1. Run `npm run typecheck` and `npm test`. Only these known failures are allowed, since they also fail on `main`:
   - `dpapiKey`
   - AiCompanion TLS SAN
2. Run the build checks from the plan's Verification section:
   - A private PEM must fail the build.
   - An `http://` API URL must fail a release build.
   - `out/sidecar/index.cjs` must contain no `PRIVATE KEY`.
3. Write draft replies for the PR threads into `.agent/handoff/pr347-review-replies.md`, one per CodeRabbit finding and one for the collaborator. Each reply says what changed and in which commit, or why the finding was skipped. Don't post them: `gh` isn't installed, and the user posts them.
4. Report in a short table: each finding, then fixed, skipped or stale, then the commit. After the table, list what you didn't verify. That includes `npm run package` and the smoke tests (they need Node 24) and live Paddle sandbox events.
