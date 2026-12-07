# Handoff: from Phase 1 licensing to next-phase planning

Written 2026-12-04 for the main planning session. Branch: `add-marketing-docs`.

## Where Phase 1 stands

- **Code:** `7b2bca9 feat: add Phase 1 freemium licensing with Paddle license API`, plus the uncommitted crown `ProBadge.vue` changes in 8 renderer files.
- **Review:** [review-monetization-phase1.md](review-monetization-phase1.md). The verdict is **safe after P0–P1 fixes**. There are no P0 findings and two P1s:
  - F1: the Worker can lose key delivery, and no endpoint recovers the key;
  - F2: the jump-host gate compares hops by index, so a Free user can't remove the first hop.
- **Fixes:** all review findings are fixed in `aa62148` (not pushed), following [implement-prompt-monetization-phase1-fixes.md](implement-prompt-monetization-phase1-fixes.md). F8, F9 and F11 were closed as doc changes. Re-verified: both typechecks pass, the full test run has 1756 passing and only the two known failures, and the build has no test-override code. The last gap, a replayed purchase that finds an undelivered key with no `pending:` marker, is closed in `3013111`: the Worker recreates the marker so the cron retries. Worker tests: 38 pass.
- **Verified:**
  - both typechecks pass;
  - the full test suite passes except the two known failures (`dpapiKey`, AiCompanion TLS SAN);
  - the 28 Worker tests pass;
  - the built sidecar contains no test-override code.
- **Never run:**
  - `npm run package` and `smoke:neutralino`, because the dev machine has Node 22 and they need 24.22.3;
  - the Worker on Cloudflare's real runtime;
  - a release build with the real public key;
  - live Paddle sandbox events.

## Phase 1 is not done until these are done (in order)

1. **Push `add-marketing-docs`** and open the PR to `main` (the fixes are already committed in `aa62148`).
2. **Get a Node 24 environment.** Then run `npm run package` and `npm run smoke:neutralino`, once without a license and once with a minted `FERRY_SMOKE_LICENSE_TOKEN`.
3. **Set up the infrastructure (owner):**
   - **Cloudflare:** create the KV namespace, put its ID in `wrangler.toml`, and confirm the 15-minute cron.
   - **Worker secrets:**
     - `LICENSE_PRIVATE_KEY`
     - `KEY_ENCRYPTION_SECRET`
     - `KEY_DERIVATION_SECRET` (new, from fix F3)
     - `PADDLE_WEBHOOK_SECRET`
     - `PADDLE_API_KEY`
     - `RESEND_API_KEY`
     - `ADMIN_API_SECRET`
   - **GitHub secrets:** `FERRY_LICENSE_PUBLIC_KEY` and `FERRY_LICENSE_API_URL`.
   - **Paddle:**
     - finish KYC;
     - create the Personal ($29) and Commercial ($59/seat) prices and replace the `pri_REPLACE_*` values;
     - smoke-check the PPP `unit_price_overrides` in the sandbox;
     - register the webhook URL.
   - **Resend:** verify `ferryssh.com`, and move off the free 100/day tier before launch day.
4. **Run end to end in the sandbox:**
   - buy, then check the key email arrives and that activation works on three devices, with the fourth blocked (`DEVICES_PER_SEAT = 3`);
   - refund, then check the key is revoked;
   - chargeback, then reverse it;
   - start a trial, then check the day-12 reminder is scheduled and that a purchase cancels it;
   - use "resend my key" from ferryssh.com;
   - paste an offline token behind a proxy.
5. **Publish on ferryssh.com:** pricing, the 14-day refund policy, Privacy 1.3 and Terms 1.3.
6. **Release** through Release Please to GitHub Releases, the Microsoft Store and WinGet.

## Accepted trade-offs to carry forward

| ID | Trade-off |
|---|---|
| A1 | Offline tokens survive a refund. |
| A2 | `lastSeenAtMs` is unsigned. |
| A3 | The non-Windows fallback hash allows trial resets. |
| A4 | Restoring a backup after deactivating keeps Pro while freeing the slot. |
| A5 | The MachineGuid hash is disclosed as a stable device ID. |
| A6 | VPN country-switching can game PPP pricing. |
| A7 (new) | The trial email is not verified, and only the per-IP rate limit (10 per hour) applies to `/trial/start`. |
| A9 (new) | The device cap is not atomic: KV has no compare-and-set, so two simultaneous activations can exceed it. Accepted risk: the excess does not expire, because Pro tokens carry no expiry and are removed only on deactivation or an admin reset. A lost update can also drop an activation from the record, so the server count can be lower than the number of live tokens. |
| ~~F8~~ *(superseded)* | Release CI no longer smoke-tests live tail. Superseded: Free now allows up to 3 concurrent live logs, so `smoke-neutralino-package.mjs` verifies live tail and 30s summary monitor on Free directly and checks `tunnels:start` for `PRO_REQUIRED`. |

## Deferred work that already has a date or a trigger

| Item | When | Notes |
|---|---|---|
| Updater `releaseDate` check, `__FERRY_BUILD_DATE__`, 50% Year-2 renewal | ~Month 10, **before Dec 2027** | `updatesUntil` and `licenseId` are already in tokens and KV. Pro must keep working on every installed build (B1, Microsoft Store safe). |
| Mac App Store releases | When macOS ships paid | `mas.yml` `release: [published]` is paused because of the Apple 3.1.1 external-billing rule. |
| Microsoft Store IAP | Not planned | External billing has a 0% fee for non-game apps. |
| Tier badge in `SiteTabBar` | Any time | Cosmetic; a known deviation. |

## Next phase: launch and measure, then decide on Phase 2

The design spec (§7) says: **do not build Phase 2 until Phase 1 has real paying customers.** So the next phase to plan is launch and 30-day observation. Phase 2 comes after that, and only if the numbers support it.

### Launch and observe (from design spec Step 4)

- **SEO pages:** three comparison pages, against WinSCP, FileZilla and Termius.
- **Demo clips:** three clips of about 20 s each, showing the dual pane with the terminal, the resource monitor, and folder sync.
- **Store listings:** Microsoft Store keywords and screenshots, and the WinGet description.
- **Launch posts:** Show HN, r/selfhosted, r/sysadmin, r/devops, r/windows, and YouTube Shorts.
- **Funnel targets over 30 days:**
  - web visitors to installs: more than 20%;
  - installs to trials: more than 15%;
  - trials to paid: more than 10%, or 2–3% of installs;
  - qualitative "what stopped you from paying $29?" feedback.
- **Open measurement gap:** Free makes no network calls by design, so installs and trial starts can only be counted from the store dashboards and Worker logs (`/trial/start`, `/license/activate`). Planning has to decide how to measure without adding telemetry to Free.

### Phase 2 candidates, in the spec's order, once validated

1. **Command snippets and saved workflows:** the reason to renew in Year 2.
2. **Optional E2EE cloud sync and team shared vaults:** a $5–8/month add-on. It brings recurring revenue and the first protection that can't be bypassed on the client. It needs accounts, so it reopens the "no accounts" stance and the privacy policy.
3. **macOS and Linux paid builds:** funded by Windows revenue. They need the MAS billing question settled and a stronger machine ID than the A3 fallback.

## Questions the planning session should answer

1. Which number decides go or no-go for Phase 2, and by when? The spec gives a $1,000 → $3,000+/month range but no single gate.
2. Is a key-delivery or Worker incident a launch blocker? There is no alerting beyond `log('error')` today, so decide on a cheap alert path (Cloudflare Logpush, a Resend email to the owner, etc.).
3. Should the F3/A1-class licensing weaknesses wait for cloud sync, which brings server-side checks anyway, or get an earlier fix, such as a periodic online revalidation on Pro only?
4. Should the Year-2 renewal (~Month 10) be planned alongside snippets, so renewal has a feature to sell?
5. macOS: when, and through the Mac App Store or direct distribution?

## Files to read first

- `docs/superpowers/specs/2026-12-03-monetization-phase1-design.md`: goals, anti-goals, §6 launch steps, §7 Phase 2 triggers.
- `docs/superpowers/plans/2026-12-04-monetization-phase1.md`: locked decisions and accepted trade-offs.
- `docs/superpowers/specs/2026-12-04-monetization-phase1-flows.md`: purchase, trial, refund and renewal flows.
- [review-monetization-phase1.md](review-monetization-phase1.md): open risks.
- `docs/ci-cd-release-workflow.md`: how a release is cut.
