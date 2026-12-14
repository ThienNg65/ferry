# Plan: fix CodeRabbit and collaborator findings on PR #347

## Context
PR #347 (draft, branch `add-marketing-docs`) adds Phase 1 freemium licensing. Two sets of findings are open on it:
- **CodeRabbit:** 6 Major, 29 minor and 1 nitpick.
- **Collaborator:** keep licensing out of the Mac App Store build, because Apple's guideline 3.1.1 forbids unlocking features with a payment made outside Apple.

Two Explore agents checked each finding against the current `phase1-finish` tree. All but one still apply. The exception is the BottomDock right-rail finding, which is stale.

**Your decisions:**
- **Mac App Store build:** fully unlocked.
- **Doc comments:** fix every one.
- **Where the fixes go:** `phase1-finish`, which later becomes the PR's branch.
- **Privacy contact:** point to `ThienNg65/ferry-release`.

## Step 0: precondition (yours, not mine)
A merge of `origin/main` (#349 and #358) into `phase1-finish` is in progress. `SettingsDialog.vue` is still marked `UU` but has no conflict markers left. Finish and commit that merge first. The Mac App Store work below depends on #358's `isMacAppStoreBuild()` (`src/main/host/distribution.ts`).

## Commit 1: `fix: refuse private keys and plain-HTTP license API in builds`
- **`scripts/lib/licensePublicKey.mjs`:**
  - Reject input that contains `PRIVATE KEY`.
  - Also check that `createPrivateKey(pem)` throws, so private-key formats without that header are rejected too.
  - Return the derived SPKI PEM: `key.export({ type: 'spki', format: 'pem' })`.
- **`vite.sidecar.config.mts`:**
  - When the env var is set, always run `parseLicensePublicKey`, not only in release builds.
  - Embed the returned PEM, never the raw env string.
  - In release builds (`FERRY_RELEASE_BUILD=1`), throw unless `new URL(FERRY_LICENSE_API_URL ?? default).protocol === 'https:'`.
- **Tests:** add a private-key case to `scripts/lib/licensePublicKey.test.mjs`. It already generates an Ed25519 pair and can use `.privateKey`.

## Commit 2: `fix: harden license Worker writes and trial start`
All in `workers/license-api/src/index.ts`, using `getJson` and `putJson`.
- **`deliverKey` (~396-416):**
  - Before the `email` write (~405) and the `emailedAt` write (~415), re-read `key:<id>`.
  - Change only those fields on the fresh copy. If the fresh copy is no longer `active`, skip sending.
  - KV has no compare-and-set, so this narrows the race without closing it. Add a short `shortcut:` comment saying so.
- **`handleAdjustment` (~450):** when the purchase record isn't found, don't write the dedupe marker. Return 503 instead so Paddle retries until `transaction.completed` has written the record.
- **`handleTrialStart` (~504-532):**
  - Call `signToken` first, then write the `trial:m:` and `trial:e:` markers, then schedule the reminder.
  - Make retries by the original claimant idempotent. If both markers exist and `trial:m:<hash>` matches the same email, sign again with the stored `expiresAt` and return 200, not 409.
- **Tests (`workers/license-api/src/index.test.ts`):** use the existing `makeKv`, `flush` and `fetchLog`, and add four cases:
  - A revocation that lands mid-delivery survives.
  - An adjustment for an unknown transaction returns 503 and writes no dedupe marker.
  - A signing failure leaves no trial markers.
  - A retried trial from the same machine and email returns the same `expiresAt`.

## Commit 3: `fix: keep clock floor in memory and report failed deactivation`
- **`src/main/license/LicenseService.ts` clock floor (~151-163):**
  - Keep `private maxSeenMs` and update it on every `advanceLastSeen`.
  - `lastSeenMs()` returns `max(maxSeenMs, stored)`.
  - Throttle only the `store.set('lastSeenAtMs', …)` call.
- **Deactivate (~363-377):**
  - Keep clearing local state, so an offline user can always drop to Free.
  - Return whether the Worker confirmed the release. Currently a 4xx such as `BAD_TOKEN` or a 429 resolves silently.
  - Expose it as `deactivateConfirmed?: boolean` on the result, or as a status field, whichever fits `contract.ts` with less change.
- **Renderer:** `LicensePanel.vue:37` shows a warning when the release wasn't confirmed: "This device switched to Free, but the slot may still be in use. Contact support to free it." Otherwise it shows the current success toast.
- **Tests (`LicenseService.test.ts`):**
  - Update the deactivate test at ~209 to cover both confirmed and unconfirmed.
  - Add a clock-floor test for an observation made within the 60 s flush window.

## Commit 4: `fix(ui): keep saved custom proxy on Free and restore import-limit counts`
- **`SiteFormDialog.vue:164`:** keep the seed's `proxyMode` in a ref, and skip the guard when `mode === seedProxyMode`. The form then no longer changes a saved custom proxy on its own. A Free user who picks `custom` again is still blocked. The jump-host watcher doesn't have this problem and stays as it is.
- **`ImportSessionsDialog.vue:116`:** put the interpolation back. ``Free includes ${FREE_MAX_SAVED_SITES} saved sites (${freeSlots} free). Deselect ${targets.length - freeSlots} or upgrade to import them all.``
- **BottomDock:** no change. Both rails call `onTabClick` (`BottomDock.vue:431` and `:549`), and the gates live in `MonitorPanel` and the sidecar. Reply on the PR instead (see the end).

## Commit 5: `feat: unlock all features in the Mac App Store build`
This reuses #358's pattern: the sidecar decides, the renderer follows a field.
- **`src/shared/license.ts` `LicenseStatus`:** add `storeBuild: boolean`.
- **`LicenseService.ts` when `isMacAppStoreBuild()` is true:**
  - `requirePro` and the instance gate (~423 and ~438) return without throwing. That covers every gate in `gates.ts`, the `*.ipc.ts` handlers, `SessionManager.ts:423` and companion's free-chat cap.
  - `getStatus()` returns a fixed status with `storeBuild: true` and a Pro-equivalent tier, without calling `getMachineHash` and without arming timers.
  - `startTrial`, `activate`, `importToken` and `deactivate` throw a typed error before any `fetch`.
- **Renderer:** `license.store` gets `storeBuild`.
  - `guard()` returns true.
  - `ProBadge.vue` renders nothing.
  - `SettingsDialog.vue` drops the "License & Plan" nav entry (~79).
  - `App.vue` doesn't mount `UpgradeProDialog`.
  - `api.ts:135` doesn't open any upgrade UI.
- **Tests:**
  - **Sidecar:** add a store-build `describe` in `licenseGating.ipc.test.ts`. It sets `vi.stubEnv('FERRY_DISTRIBUTION','mas')`, as `LocalFsService.test.ts:770` does, and checks one call per gate (sites, tabs, sync, monitor, tail, jump host, proxy, port forwarding) succeeds.
  - **License IPC:** in `LicenseService.test.ts`, check that each license IPC channel either rejects or returns the store status, with `fetch` not called.
  - **Renderer:** in `license.store.test.ts`, check that `guard()` returns true and the upgrade dialog stays closed.
- **Docs and workflow:**
  - `docs/macos-native-shell.md:27` and `:35`: say uploads happen only from a manual run with `upload` on the release tag.
  - `.github/workflows/mas.yml`: fix the header comment at lines 3-7. Leave the dead `github.event_name == 'release'` branches (`:41` and `:135`) alone so that turning release builds back on stays a one-line change.

## Commit 6: `docs: align privacy, terms and release secrets with licensing`
- **`PRIVACY.md`:**
  - Limit the unconditional claims at L13, L17, L21 and L45 to ordinary Free use, with "except as described in Licensing" pointing to the licensing section.
  - L59: name the macOS device identifier as well as Windows `MachineGuid`, taking the source from `machineId.ts`.
  - L65: send deletion requests through the private Security Advisory link on `ferry-release`, which L6 already lists, and no longer through a public issue.
  - Mention that the Mac App Store build sends nothing to the license service.
- **`TERMS.md` L18:** state that proxy, jump host, port forwarding, sync, Monitor and Live Log Tail need Pro. Match the gate list in `gates.ts` and `src/shared/license.ts`.
- **Version:** keep 1.3 and the same date, since 1.3 hasn't shipped yet. Update `renderLegalMarkdown.test.ts` only if its asserted text changes.
- **`ferry-release/PRIVACY.md`:** copy the same text into `C:\toys\ferry-dev\ferry-release\PRIVACY.md`. That's a separate repo and a separate commit, which you push yourself.
- **`docs/ci-cd-release-workflow.md` ~211:** add `secrets.FERRY_LICENSE_PUBLIC_KEY` (required when `FERRY_RELEASE_BUILD=1`) and `secrets.FERRY_LICENSE_API_URL` (must be https).

## Commit 7: `docs: fix review findings in plans, specs and handoffs`
For each of these, check it against the current code first, then fix it.
- **Handoffs:**
  - `.agent/handoff/handoff-monetization-next-phase.md:45` and `prompt-phase1-finish-and-inspect.md:63`: activations 1-3 work and the 4th is blocked (`DEVICES_PER_SEAT = 3`).
  - `.agent/handoff/handoff-feature-78.md:6` and `docs/superpowers/specs/2026-11-17-file-visibility-filters-design.md:122,159`: change `file:///C:` links to repo-relative links.
- **Monetization flows spec:** `2026-12-04-monetization-phase1-flows.md:342` should say "slot stays used until support runs reset-devices.mjs", plus the unconfirmed-release warning from Commit 3.
- **Other specs:**
  - `2026-11-21-ferry-companion-tiers-and-gemini-design.md:29`: move Live Log Tail to Pro.
  - `2026-11-27-monitor-service-names-design.md`: use 16384 at :50-51 and :90-91. At :70-72, the redaction must mask a secret-keyed `-D` value up to the end of the argument string.
  - `2026-11-17-file-visibility-filters-design.md:108`: the Quick Connect key format is `host:v2:…:<port>`.
  - `2026-12-03-modern-workbench-layout-redesign-design.md:206`: show a transfer indicator in Classic mode with `full` tool placement.
- **Plans:**
  - `2026-11-27-monitor-service-names.md:69`: apply the cap after excluding cached pids.
  - `2026-11-17-file-visibility-filters.md:82`: use `[\s\S]` in the glob. At :222, use `npx` instead of `npx.cmd`.
  - `2026-11-17-saved-site-select-vs-connect.md`: :23, Enter toggles in select mode. :40-47, target `SitesListPanel.vue`. :44, arrow keys only move focus. :54, put the connecting guard after the new-tab branch.
  - `2026-12-03-modern-workbench-review-fixes.md`: :67, flush the pending rAF before persisting. :72, make the drawer non-modal.
  - `2026-12-03-modern-workbench-layout-redesign.md:602-603`: render Sites for a connected compact tab.
- **Design-level comments, documented and not coded:** add these as accepted trade-offs next to A7 in `.agent/handoff/review-monetization-phase1.md`:
  - The device cap isn't atomic, because KV has no compare-and-set.
  - The trial endpoint doesn't verify mailbox ownership; only the per-IP limit applies.

## After the fixes
- **Updating the PR:** push `phase1-finish` to the PR's branch, or retarget the PR. You approve this separately, since it's an outward action.
- **Draft replies for the threads:** I'll write them in a scratch file:
  - **Stale BottomDock finding:** both rails call `onTabClick`, and the gate lives in `MonitorPanel` and the sidecar.
  - **Design trade-offs:** point to where they're documented.
  - **Collaborator:** confirm the "fully unlocked" choice.
- **Posting:** `gh` isn't installed and the browser pane isn't signed in to GitHub, so you post the replies.

## Verification
- `npm run typecheck`
- `npm test`: compare against the known failures `dpapiKey` and AiCompanion TLS SAN, which also fail on `main`.
- `npx vitest run workers/license-api scripts/lib src/main/license src/main/ipc/licenseGating.ipc.test.ts src/renderer/src/stores/__tests__/license.store.test.ts`
- **Build checks:**
  - `npm run build` with a private PEM in `FERRY_LICENSE_PUBLIC_KEY` must fail.
  - `FERRY_RELEASE_BUILD=1 FERRY_LICENSE_API_URL=http://x npm run build` must fail.
  - A normal build must contain only `BEGIN PUBLIC KEY`: `grep -c "PRIVATE KEY" out/sidecar/index.cjs` returns 0.
- **Store build, manual:** `FERRY_DISTRIBUTION=mas npm run dev`. There should be no License & Plan entry, no crowns and no upgrade dialog. A 4th saved site and a 3rd tab both work.
- **Not covered:** `npm run package`, the smoke tests (they need Node 24, which this machine doesn't have) and live Paddle sandbox events.
