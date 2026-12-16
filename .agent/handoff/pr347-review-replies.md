# Draft replies for PR #347 review threads

Not posted. All fixes are on `phase1-finish` (not pushed). Commit hashes are local and will change if the branch is rebased.

## CodeRabbit

### License public key embedded in the build (Major)
Fixed in `603beee`. `parseLicensePublicKey` now rejects anything containing `PRIVATE KEY` and anything `createPrivateKey` can parse, then returns the derived SPKI PEM. `vite.sidecar.config.mts` runs it whenever the env var is set (not only for release builds) and embeds the returned PEM, never the raw string. A private PEM now fails the build. Test added in `licensePublicKey.test.mjs`.

### License API URL over plain HTTP (Major)
Fixed in `603beee`. With `FERRY_RELEASE_BUILD=1`, the sidecar config throws unless `FERRY_LICENSE_API_URL` parses as `https:`.

### `deliverKey` overwrites a concurrent revocation (Major)
Fixed in `27f3827`. The `email` write and the `emailedAt` write now re-read `key:<id>` and change only their own field on the fresh copy. If the fresh copy is no longer `active`, delivery stops before the e-mail is sent. KV has no compare-and-set, so this narrows the race and does not close it; there is a `shortcut:` note in the code. Two tests cover a revocation during the customer lookup and during the send.

### Adjustment for an unknown transaction is deduped and lost (Major)
Fixed in `27f3827`. When the purchase record is missing and the adjustment names a transaction, the Worker returns 503 without writing the dedupe marker, so Paddle retries until `transaction.completed` has written the record.

### Trial start writes markers before signing (Major)
Fixed in `27f3827`. The token is signed first, then the `trial:m:` and `trial:e:` markers are written, then the reminder is scheduled. A retry from the same machine and e-mail now gets 200 with the original `expiresAt` (the machine marker stores the e-mail hash); any other combination still gets 409. Tests added for a signing failure and for the retry.

### Clock floor only advances on a 60 s flush
Fixed in `41449ff`. `LicenseService` keeps `maxSeenMs` in memory; `lastSeenMs()` returns the larger of that and the stored value. Only the disk write is throttled. Test added for an observation inside the flush window followed by a clock rollback.

### Deactivate hides a failed release
Fixed in `41449ff`. Local state still clears, so an offline user can always drop to Free. `deactivate()` now returns `deactivateConfirmed` (false on a network error or any non-2xx answer such as `BAD_TOKEN` or 429), and `LicensePanel.vue` shows "This device switched to Free, but the slot may still be in use. Contact support to free it." instead of the success toast.

### SiteFormDialog reverts a saved custom proxy on Free
Fixed in `10fc916`. The dialog remembers the seed's `proxyMode` and skips the Pro guard when the mode equals it. Choosing `custom` again from another mode is still blocked. The jump-host watcher only fires when adding a first hop, so it is unchanged.

### ImportSessionsDialog message lost its numbers
Fixed in `10fc916`. The interpolation is back: "Free includes ${FREE_MAX_SAVED_SITES} saved sites (${freeSlots} free). Deselect ${targets.length - freeSlots} or upgrade to import them all."

### BottomDock right rail skips the Pro gate
Stale, no code change. Both rails call `onTabClick` (`BottomDock.vue` lines 431 and 549). The gates live in `MonitorPanel` and in the sidecar, which is authoritative, so the right rail cannot bypass them.

### PRIVACY.md and TERMS.md overstate "nothing leaves your device" and miss the Pro gates
Fixed in `14ee9ad`. The unconditional claims are limited to ordinary Free use and point to Section 5. The device-hash paragraph now says macOS and Linux use hostname plus OS username (from `machineId.ts`) as well as Windows `MachineGuid`. Deletion requests go through the private Security Advisory form on `ThienNg65/ferry-release`. TERMS lists the Pro-gated features. The same PRIVACY.md is committed in `ferry-release` (not pushed).

### Release docs miss the license secrets
Fixed in `14ee9ad`. `docs/ci-cd-release-workflow.md` lists `FERRY_LICENSE_PUBLIC_KEY` (required with `FERRY_RELEASE_BUILD=1`) and `FERRY_LICENSE_API_URL` (must be https).

### Doc comments on plans, specs and handoffs
Fixed in `49632f5`, checked against the current code first:
- Activations: three devices work, the fourth is blocked (`DEVICES_PER_SEAT = 3`).
- `file:///C:` links are now repo-relative (`handoff-feature-78.md`, file-visibility design spec).
- Monetization flows spec: slot stays used until support runs `reset-devices.mjs`, plus the unconfirmed-release warning.
- Companion tiers spec: Live Log Tail is 3 logs on Free, unlimited on Pro.
- Monitor service names design: 16384 chars, and the `-D` secret mask runs to the end of the argument string. Plan: the cap applies after excluding cached pids.
- File-visibility design: Quick Connect key is `host:v2:<username>@<host>:<port>`. Plan: `[\s\S]` in the glob, `npx` instead of `npx.cmd`.
- Workbench design: Classic mode with `full` tool placement shows a transfer indicator in the dock header. Review-fixes plan: pending rAF is cancelled and the width recomputed before persisting. Redesign plan: a connected compact tab renders Sites.
- Saved-site select plan: list wrappers are in `SitesListPanel.vue`; arrow keys move focus and also select outside select mode; the connecting guard is an `else if` after the new-tab branch.

Not changed, because the code contradicts the suggestion:
- Saved-site select plan, "Enter toggles in select mode": in `SiteRow.vue` Enter is prevented and does nothing in select mode, and Space toggles. The plan now says that.
- Review-fixes plan, "make the drawer non-modal": `SitesSidebar.vue` ships the tablet drawer as `role="dialog" aria-modal="true"` with a focus trap, so the plan already matches the code. Say so if you want the code changed to non-modal.

### Design-level comments (device cap not atomic, trial e-mail not verified)
Documented as accepted trade-offs, not coded. `.agent/handoff/handoff-monetization-next-phase.md` now has A7 (trial e-mail unverified, only the per-IP limit applies) and A9 (KV has no compare-and-set, so the device cap can briefly be exceeded). The A1-A8 list in the Phase 1 plan is where A7 and A8 are defined.

## Collaborator: keep licensing out of the Mac App Store build

Done in `81e1582`, as "fully unlocked", following Apple guideline 3.1.1. When `isMacAppStoreBuild()` is true:
- `getStatus()` returns a fixed Pro-equivalent status with `storeBuild: true`, so `requirePro` and every gate in `gates.ts`, the IPC handlers, `SessionManager` and Companion's free-chat cap pass.
- It never calls `getMachineHash` and arms no timers.
- `startTrial`, `activate`, `importOfflineToken` and `deactivate` throw before any `fetch`.
- The renderer hides the crowns, the "License & Plan" settings tab and `UpgradeProDialog`.
- Tests cover every gate, the license actions with `fetch` not called, and the renderer store.
- `mas.yml` header and `docs/macos-native-shell.md` now say uploads happen only from a manual run with `upload`.
- PRIVACY and TERMS state that the store build has no licensing.

Left alone: the dead `github.event_name == 'release'` branches in `mas.yml`, so turning release builds back on stays a one-line change.
