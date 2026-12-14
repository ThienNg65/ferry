# Ferry Phase 1 Monetization — Audit Round 2 (response to planner)

**Date:** 2026-12-04
**Reviewed:** updated [plan](../plans/2026-12-04-monetization-phase1.md),
[spec](2026-12-03-monetization-phase1-design.md), [flows](2026-12-04-monetization-phase1-flows.md),
[handoff](../../../.agent/handoff/handoff-monetization-phase1.md), checked against code at `8139ed0`,
the CI workflows, and live Paddle and Resend docs (fetched 2026-12-04).
**Round 1:** [2026-12-04-monetization-phase1-audit.md](2026-12-04-monetization-phase1-audit.md)

All six decisions from round 1 are carried correctly into every document. The items below are what is
still wrong or missing. IDs continue from round 1 with an `R2-` prefix.

---

## 1. Must fix before implementing

### R2-1. Quick connect bypasses the jump-host and proxy gates (code)
`QuickConnectInput extends SiteInput {}` (`src/shared/contract.ts:261`), so a quick connect can carry
its own `jumpHosts` and `proxyMode: 'custom'` + `proxy`. Task 4 now gates these only on `sites:create`
and `sites:update`, never at connect time, so a Free user types them into quick connect every time.
**Fix:** in the quick-connect branch of `session:open` (`src/main/ipc/session.ipc.ts:78`), call
`requirePro('jump_host')` when `jumpHosts?.length` and `requirePro('proxy_profile')` when
`proxyMode === 'custom'`. Quick-connect input counts as creating config. Leave `openFromSite`
ungated. Add both cases to `licenseGating.ipc.test.ts`.

### R2-2. The webhook carries no customer email (Paddle docs)
`transaction.completed` has only `customer_id` (`ctm_…`), not the email
(developer.paddle.com/webhooks/transactions/transaction-completed). The key email, `/license/resend`
and the `email:<sha256>` index all depend on it.
**Fix:** add a `PADDLE_API_KEY` secret and fetch `GET /customers/{customer_id}` in the webhook
handler. Add it to the Task 3 secrets list, env docs and tests (mock the customer call, including its
failure).

### R2-3. Webhook must answer within 5 seconds, and the Resend-failure path loses keys
Paddle requires a 2xx within 5 s and retries non-2xx up to 60 times over about 2 days (live)
(developer.paddle.com/webhooks/respond-to-webhooks). The plan does KV reads/writes, the customer API
call (R2-2) and the Resend send inline, then returns 200 even when Resend fails. Two problems:
- The inline work risks the 5 s limit, which makes Paddle retry.
- After a Resend failure the plan says "retry on next webhook delivery", but it already returned 200
  and wrote `event:<id>`, so Paddle never redelivers. The buyer only gets the key if they find
  `/license/resend` themselves.

**Fix:**
- Make key creation idempotent on `txn:<txnId>`, not only `event:<id>`. If `txn:<txnId>` exists,
  reuse that key. This also covers a crash between writing the key and writing the event marker,
  which would otherwise issue a second key on retry.
- Do the customer lookup and the Resend send in `ctx.waitUntil(...)` after returning 200. Leave
  `emailPending: true` on failure.
- Add a retry path for `emailPending` keys: a Worker Cron Trigger that runs every 15 min, or have
  `/license/resend` and the success page cover it. Pick one and write it down.

### R2-4. Refund handling does not match Paddle's data model (Paddle docs)
- **No quantities on adjustments.** Partial refunds are amounts per item (`items[].amount`,
  `type: full | partial | tax | proration`). "Reduce `maxDevices` proportionally" has no quantity to
  work from.
- **More actions than refund/chargeback:** `credit`, `refund`, `chargeback`, `chargeback_reverse`,
  `chargeback_warning`, `chargeback_warning_reverse`, `credit_reverse`. A `chargeback_reverse` (you
  won the dispute) should restore a key revoked by `chargeback`.
- **Chargeback status on arrival is not documented.** Don't require `status === 'approved'` for
  chargebacks.
- **Double processing.** The same adjustment can arrive as `adjustment.created` (approved) and later
  `adjustment.updated`. Each has its own `event_id`, so event dedupe does not stop a seat reduction
  from being applied twice.

**Fix (simplest that is correct):**
- `refund` approved with all items `type: full`, or `chargeback`: set `revoked`.
- `chargeback_reverse`: set `active` again.
- `refund` with `partial`: log it and leave the key alone. Support adjusts seats by hand through
  `/admin/reset-devices`, extended with a `maxDevices` field.
- Ignore `credit` and the `chargeback_warning*` actions.
- Dedupe on `adjustment:<adjustment_id>:<status>`, not only `event_id`.
- Update flow 2d and the Task 3 tests to match.

### R2-5. `/license/resend` cannot recover the key as written
`key:<sha256(key)>` cannot be turned back into the key. The KV layout still carries an unresolved
`keyCipherOrMasked?` and an inline note about `KEY_ENCRYPTION_SECRET`, which is missing from the
secrets list.
**Fix:** decide on one approach.
- (a) Add the `KEY_ENCRYPTION_SECRET` secret and store the key AES-GCM encrypted.
- (b) Resend generates a new key and revokes the old one. With (b), activations must move to the new
  key, or the user loses their slots.

(a) is simpler. Remove the inline note either way.

### R2-6. Two flow diagrams do not render
Diagrams **2a** and **2e** fail to parse in Mermaid 11, because `;` ends a statement in sequence
diagrams.
- Line 138: `(updatesUntil shown for display; updater check deferred to ~Month 10)`
- Line 277: `(confirmed up to 30 days ahead; includes unsubscribe link)`

**Fix:** replace `;` with `,` on both lines. The other 6 diagrams render.

### R2-7. The Mac App Store build is not covered
The repo ships macOS. `mas.yml` builds and signs for the Mac App Store on every **published release**,
`pack-macos.mjs` runs `npm run build`, and `distribution.ts` detects MAS installs. The plan treats
Ferry as Windows-only. Problems:
- Apple requires In-App Purchase to unlock digital features in Mac App Store apps (guideline
  3.1.1). A build that gates features behind an external Paddle key is likely to be rejected.
- `pack-macos.mjs` does not run `pack-neutralino.mjs`, so the F2 empty-key check never runs. A Mac
  build can ship with no public key.
- `machineId.ts` reads only the Windows registry. On macOS every install falls back to
  `hostname:username`, which allows trial resets (A3), and `IOPlatformUUID` is ignored.

**Decide:** (a) pause `mas.yml` releases until a Mac plan exists, or (b) make macOS builds
always-Free (no gates) for Phase 1. The spec already lists macOS as a non-goal, so (a) is the smallest
change. In both cases move the F2 check into `vite.sidecar.config.mts`, which every build path uses,
gated on a `FERRY_RELEASE_BUILD=1` flag that the release workflows set.

### R2-8. The F2 empty-key check would break CI on every PR
`ci.yml` runs `npm run package` (line 105) and `npm run smoke:neutralino` (line 124) on PRs, and
`release.yml` and `msix.yml` package too. With F2 as written, every PR fails unless the key or
`FERRY_ALLOW_DEV_LICENSE=1` is set.
**Fix:** add workflow changes to the plan.
- `ci.yml`: set `FERRY_ALLOW_DEV_LICENSE=1`.
- `release.yml` and `msix.yml`: pass the `FERRY_LICENSE_PUBLIC_KEY` and `FERRY_LICENSE_API_URL`
  secrets.
- `ci.yml`: add a `npm run typecheck:worker` step (F7 says "or CI" but names no file).

The smoke test then asserts `tier: 'free'` and `PRO_REQUIRED` with the dev key, which is correct.

### R2-9. F1 define throws under Vitest unless guarded
Vitest does not load `vite.sidecar.config.mts`, so `__FERRY_ALLOW_TEST_OVERRIDE__` is undefined in
tests. A bare reference throws `ReferenceError`. Use the repo's existing pattern from
`src/sidecar/nodeHost.ts`: declare the constant and check
`typeof __FERRY_ALLOW_TEST_OVERRIDE__ === 'undefined' && process.env.VITEST`. Fix the plan's wording
"`true` only under Vitest": it is *undefined* under Vitest and `false` in bundles. The planned unit test
"verifying `__FERRY_ALLOW_TEST_OVERRIDE__ === false` ignores VITEST" cannot run inside Vitest. Check
the built `out/sidecar/index.cjs` instead (grep that the override branch is gone), or rely on the
packaged smoke test.

---

## 2. Fix in the plan (smaller)

- **R2-10. `file_filters` has no sidecar path.** Filters live in the renderer
  (`stores/fileFilters.store.ts`, `utils/fileVisibilityFilter.ts`). The "every Pro gate is enforced in
  the sidecar" claim and the `licenseGating.ipc.test.ts` "every gate" check cannot include it. Mark it
  as a renderer-only soft gate (accepted), and keep filters that are already saved working on Free.
- **R2-11. Unused build-date define.** After B1, `__FERRY_BUILD_DATE__` and the `FERRY_BUILD_DATE`
  part of F2 have no reader in Phase 1. Drop them until the Month-10 updater work. Spec §5.1 still
  says "Embed `APP_BUILD_DATE`". Remove it.
- **R2-12. Spec token example is stale.** It shows `"version": 1` (the plan uses `v: 1`) and
  `"licenseId": "<polar-license-id-or-null>"` (now `sha256(licenseKey)`).
- **R2-13. Spec checklist is stale.** Step 2 says "optional Resend account". Resend is required. Step
  3 lists only `/trial/start`, `/license/activate` and `/license/deactivate`; add `/paddle/webhook`,
  `/license/resend` and `/admin/reset-devices`.
- **R2-14. Trial expiring while the app is open.** The sidecar gate catches it, but the renderer
  badge keeps showing "Pro Trial" until reload. `LicenseService` should set a timer for `expiresAt`
  and broadcast `license:status-change`.
- **R2-15. Trial reminder reaches buyers.** Resend supports cancelling a scheduled email:
  `POST /emails/{id}/cancel`. Store the reminder's email id in `trial:e:*`, and cancel it on activation
  when the purchase email matches. Otherwise accept that some buyers get a "trial ending" email.
- **R2-16. Webhook timestamp tolerance.** The plan allows 300 s. Paddle's SDKs default to **5 s**.
  Use something like 60 s, and accept any of several `h1` values (Paddle sends more than one during
  secret rotation).
- **R2-17. CORS and abuse on `/license/resend`.** The website form calls the Worker from the
  browser, so the Worker needs CORS for `https://ferryssh.com` on that route only. Rate-limit per
  target email as well as per IP, or someone can flood a stranger's inbox. The Resend free tier is
  **100 emails/day, 3,000/month**, shared by key emails, resends and trial reminders. One busy launch
  day (Show HN) can use it up and block key delivery. Plan to move to the paid tier at launch, or at
  least alert when the quota runs low.
- **R2-18. `/license/activate` has no rate limit.** `/license/resend` has one. Keys are random enough
  that brute force is unrealistic, but add a per-IP limit for consistency.
- **R2-19. `mint-offline-token.mjs` needs the private key.** State that it reads the key from an
  environment variable or the password manager, never from a file in the repo.
- **R2-20. Paddle integration link.** `developer.paddle.com/get-started/ai/gemini-cli/` is the
  Gemini CLI setup page, which says Gemini CLI has been replaced by Antigravity CLI. For a Claude Code
  session, link `developer.paddle.com/get-started/ai/claude-code` (overview at `/get-started/ai`)
  in the plan, spec and kickoff prompt.
- **R2-21. Handoff claim is wrong.** The handoff says the docs "live in gitignored doc paths".
  `git check-ignore` matches none of them; they are untracked and will be committed with the branch.
  `ThienNg65/ferry` is still **public**, so these documents, including the admin endpoint and abuse
  analysis, become public when pushed. Decide whether to commit them before or after the repo goes
  private.

---

## 3. Facts to confirm with Paddle (not in public docs)

- **R2-22. Individual sellers in Vietnam.** Vietnam is not on Paddle's unsupported-seller list, and
  payouts are monthly by wire or Payoneer with a $100 threshold. No public page says whether an
  **individual without a company** can sell. Ask Paddle sales before building on it. This is the one
  dependency that can invalidate the whole plan.
- **R2-23. `Paddle.PricePreview` and overrides.** PricePreview geolocates by IP and returns
  localized prices. The docs do not explicitly say the result includes `unit_price_overrides`. It
  very likely does; confirm in sandbox with a VN or IN override before the pricing page depends on it.
- **R2-24. VPN buyers.** Checkout picks the override from geolocation, and the buyer can change
  country at checkout, which re-localizes the price. Anyone can claim a PPP country. This is the same
  weakness the coupon had, so accept it and add it to A1–A5.

---

## 4. Confirmed correct (no change)

- `Paddle-Signature: ts=…;h1=…`, HMAC-SHA256 over `ts:rawBody` with the destination secret.
- Dedupe on `event_id` (`notification_id` changes on replay).
- `transaction.completed` has `items[].price.id` and `items[].quantity`, so `maxDevices = 3 x quantity`
  works.
- Paddle Billing has no native license keys, so the Worker-issued keys are needed.
- `unit_price_overrides` per `country_codes` changes the amount actually charged. Checkouts in
  Vietnam show USD unless an override exists, which fits the plan.
- Resend `scheduled_at` up to 30 days ahead; available on the free plan.
- Ed25519 in Node 24 `crypto` and Workers WebCrypto, so there are no new dependencies.
- B2 is implemented correctly for saved sites (no gate in `openFromSite`).

---

## 5. Product questions the documents leave open

- **R2-25. Free is "no commercial use".** The feature matrix says Commercial/Company use is "No" on
  Free, yet the launch targets `r/sysadmin` and `r/devops`, people who use tools at work. That rule
  can only be enforced through the terms. Confirm it is intended, and state it plainly on the pricing
  page and in `TERMS.md`. The alternative is to drop the restriction and let Commercial be a
  per-seat invoice option for companies that need one.
- **R2-26. Revenue math.** At 5% + $0.50 the net per sale is about $13.28 for PPP Personal, $27.05
  for Personal and $55.55 for Commercial. The "~$28 blended" figure assumes few PPP sales, but the
  top traffic countries are IN and VN. Recheck the 11 and 36 sales/month targets with a realistic mix.
