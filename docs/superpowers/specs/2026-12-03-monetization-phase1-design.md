# Ferry Monetization — Phase 1 Design Specification

**Date:** 2026-12-03
**Status:** Approved Strategy (Pre-Implementation)
**Scope:** Phase 1 Freemium + Pro Licensing, Storefront, and 30-Day Observation Plan

---

## 1. Intent & Context

Ferry is a proprietary, Windows-only Neutralinojs + Vue 3 SSH/SFTP client (migrated from MIT starting with the Phase 1 Pro release; earlier releases up to v1.9.1 remain MIT) competing in a market where WinSCP, FileZilla, and PuTTY are free, while Termius, Transmit, ForkLift, and Royal TS charge for polish, power workflows, sync, or teams.

### Baseline Traction (2026-12-03)
- **Microsoft Store:** 15 installs
- **GitHub (`ThienNg65/ferry-release`):** 599 total release asset downloads (includes `latest.yml` update checks and repeat upgrades)
- **Website (`ferryssh.com` via Vercel Analytics):** ~350–400 unique devices total; mostly mobile traffic from Threads (178 Android, 77 iOS) vs. **75 Windows devices**; top countries IN (76), VN (57), US (49), TW (24), MY (23), GB (20), DE (11)

### Business Goal
- **Phase 1 target:** **$300–$1,000/month** side income while maintaining another income source, proving willingness to pay before investing months in cloud infrastructure.
- **Revenue math (R2-26):** After Paddle's 5% + \$0.50 fee, net per sale is ~\$13.28 (PPP Personal), ~\$27.05 (US/EU Personal), and ~\$55.55 (Commercial). With a realistic IN/VN-heavy mix (e.g., 50% PPP Personal, 35% US/EU Personal, 15% Commercial → **~\$24 blended net/sale**, or conservative **\$20–\$24/sale**):
  - **\$300/mo** ≈ 13–15 sales/mo → ~500–750 new Windows installs/mo (at 2–3% freemium conversion)
  - **\$1,000/mo** ≈ 42–50 sales/mo → ~1,500–2,500 new Windows installs/mo
- **Core insight:** Shipping the paywall is ~20% of the work; shifting traffic from mobile Threads visitors to high-intent Windows developers (SEO + dev communities + MS Store/WinGet) is ~80%.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Ship a **Freemium** model with a clear, high-value **Ferry Pro** tier in weeks (not months), with ~$0/month fixed backend cost.
- Use a Merchant of Record (MoR) that handles global VAT/sales tax and pays out cleanly to an individual developer in Vietnam.
- Enforce licensing with cryptographic integrity (unforgeable keys, casual-reset-resistant trials, 100% offline execution after activation).
- Keep the free tier genuinely useful so free users drive organic word-of-mouth, SEO, WinGet, and Microsoft Store installs.

### Non-Goals (Phase 1)
- No E2EE cloud sync, user accounts, or team shared vaults yet (deferred to Phase 2 once Phase 1 proves demand).
- No macOS or Linux paid expansion yet — pause automatic Mac App Store releases by removing the `release: [published]` trigger from `.github/workflows/mas.yml` (keep `workflow_dispatch` for manual testing) so Apple 3.1.1 external-billing conflicts never trigger while Windows Phase 1 is validated.
- No Microsoft Store In-App Purchase (IAP) integration in Phase 1 (MS Store allows external billing with 0% MS fee for non-game Windows apps).

### Anti-Goals (Hard Rules)
- **Never hold customer data hostage:** When a 14-day trial expires—or if an existing user upgrades with >3 saved sites—never delete, hide, or lock saved sites, SSH keys, or configs. Existing sites must remain viewable, deletable, and exportable.
- **No heavy client-side DRM/obfuscation arms race:** Local desktop apps cannot be made 100% uncrackable. Optimize for making honest/busy devs pay effortlessly while stopping casual trial resets and forged keys.
- **Never exfiltrate SSH secrets:** Hostnames, credentials, private keys, and session contents must never leave the user's device.

---

## 3. Approaches Considered & Final Decisions

### Monetization Model
- *Rejected:* Paid-only upfront (kills conversion at 15 Store installs vs. free WinSCP), Subscription-only (high pushback without cloud sync), 14-day Trial-only (weaker top-of-funnel marketing than freemium).
- **Picked: Freemium (Free Core + Paid Pro) with Hybrid Value Ladder** — Phase 1 gates existing power workflows to generate revenue quickly; Phase 2 adds Snippets, E2EE Cloud Sync, and Teams.

### Pricing & Regional Access
- **One-time purchase with 1 year of updates** (JetBrains / Sublime ownership model — **R2-25**; optional 50% renewal deferred to ~Month 10):
  - **Free (\$0):** Usable anywhere, including at work (3 sites, 2 tabs, full SFTP + SSH Terminal).
  - **Ferry Pro — Personal (\$29 USD / PPP ~\$14.50 USD):** Bought and owned by an individual, usable anywhere including at work; license stays with the person (3 device activations).
  - **Ferry Pro — Commercial (\$59 USD/seat, flat globally):** Bought and owned by a company; VAT invoice + reassignable seats between staff (`3 * quantity` device activations).
- **Purchasing Power Parity (PPP):** Paddle Billing native `unit_price_overrides` on the **Personal** price (lowers the USD amount automatically by ISO `country_codes` for VN, IN, ID, BR, PH, PK, etc. — no coupon code to leak) + `Paddle.PricePreview` on `ferryssh.com`. Keep Commercial flat globally.

### Source Code & Code Signing
- *Rejected:* Open-core dual-repo maintenance (too much solo-dev overhead), source-available public repo (still loses SignPath free OSS signing).
- **Picked:** Make `ThienNg65/ferry` **private** from the Pro release onward; keep `ThienNg65/ferry-release` **public** for installers, `latest.yml`, changelogs, and issue tracker.
- Past MIT commits and releases up to and including v1.9.1 remain MIT legally; starting with Phase 1 Pro, Ferry ships under the proprietary licence in `TERMS.md` and `LICENSE` (D1, switched 2026-12-04).
- Drop SignPath OSS signing; promote **Microsoft Store (free MSIX signing, zero SmartScreen warnings)** as the primary Windows install channel until monthly revenue exceeds ~\$100/mo, then add **Azure Trusted Signing (~\$9.99/mo)** for direct GitHub `.exe` builds.

### Payment Processor (Merchant of Record)
- *Rejected:* Lemon Squeezy (closed for new merchant signups while winding down into Stripe Managed Payments), MS Store IAP only (locks out GitHub `.exe`/Portable/WinGet/future macOS), direct Stripe (unavailable natively in Vietnam without a US LLC).
- **Picked: [Paddle Billing](https://paddle.com)** *(updated 2026-12-04; replaces earlier Polar.sh draft)* — enterprise-trusted MoR for commercial desktop software, supports Vietnam payouts via **Payoneer** or **bank wire**, \$0/mo base fee (5% + \$0.50/tx), native per-country `unit_price_overrides` for PPP, and VAT-compliant B2B invoices for Commercial seats. Because Paddle has no built-in license-key generator, our Cloudflare Worker + KV issues `FERRY-` keys from `transaction.completed` webhooks, emails them via **Resend** (required), and handles `adjustment.created`/`adjustment.updated` refunds & chargebacks.
- *Integration reference:* [Paddle AI Integration Guides](https://developer.paddle.com/get-started/ai) ([Claude Code](https://developer.paddle.com/get-started/ai/claude-code) · [Gemini CLI](https://developer.paddle.com/get-started/ai/gemini-cli/)).
- *Verified Paddle facts (R2-22, R2-23):* Individuals/sole traders in Vietnam do **not** need a registered company (Sumsub KYC: ID + proof of address + liveness; Vietnam not restricted). `Paddle.PricePreview()` auto-detects IP and supports `VN`/`IN` (`VND`/`INR`); ensure **VND** is explicitly enabled in Paddle's currency conversion dashboard settings.

---

## 4. Free vs. Pro Feature Matrix

> Canonical categorized matrix for `ferry-website`: [2026-12-04-pricing-feature-matrix.md](./2026-12-04-pricing-feature-matrix.md) ([JSON](./pricing-feature-matrix.json)).

| Capability | Free (Anonymous Forever) | Ferry Pro (\$29 Personal / \$59 Commercial) |
|---|---|---|
| Dual-pane SFTP browser, drag-and-drop, recursive transfers, quick search, rename/chmod/delete, file preview, compress/extract, bandwidth cap | Included | Included |
| Interactive SSH Terminal (`@xterm/xterm`) | Included | Included |
| WinSCP / PuTTY session import, command palette, light/dark themes | Included | Included |
| Offline Companion (What's New, Guided Tour, Bug Report, local Snippets, Command History, Pre-Flight Guardrails) | Included | Included |
| Saved Sites | Up to **3** | **Unlimited** |
| Simultaneous Session Tabs | Up to **2** | **Unlimited** |
| Live Remote Log Tailing (`tail -F`) | Up to **3** concurrent logs | **Unlimited** concurrent logs |
| Companion AI (BYO Gemini key) | **10** AI chats / day | **Unlimited** AI chats |
| SSH Port Forwarding (Tunnels) | Saved rules viewable & editable; starting requires Pro (14-day Trial) | **Unlimited** tunnels |
| One-Way Folder Sync | 14-day Pro Trial | Included |
| Live Remote Resource Monitor (CPU/RAM/disk/processes) | CPU, RAM & Storage summary (30s refresh) | Live 1s-10s refresh, top processes & spike diagnostics |
| Jump-host (Bastion), Proxy Profiles, File Visibility Filters | Saved configs work; editing/creating requires Pro (14-day Trial) | Included |
| Usage & Ownership (R2-25) | Allowed anywhere, including at work | Personal (\$29): individual-owned, usable at work · Commercial (\$59/seat): company-owned, reassignable seats + VAT invoice |

### Non-Destructive Gating Behavior
- **Existing users with >3 saved sites & existing jump-host/proxy configs (B2):** All existing sites remain visible, connectable (up to the 2-tab limit, including already-saved jump-host and default-proxy configs), editable (basic fields), deletable, and exportable. Gate only *adding* new sites beyond 3, *creating/modifying* jump-host or proxy configs, or *opening* Pro-only tools.
- **Expired trial / Free mode clicking a Pro tool:** Opens a clean, non-blocking upgrade/trial dialog explaining what Pro unlocks, with buttons to **Start 14-day Trial** (if unused), **Enter License Key**, or **Buy Ferry Pro**.

---

## 5. Technical Architecture (~$0/mo Fixed Cost)

### 5.1 Cryptography & Offline Perpetual Fallback
- Generate an **Ed25519** keypair:
  - **Public key:** Embedded directly in Ferry's Node sidecar (release builds fail fast via `FERRY_RELEASE_BUILD=1` if empty).
  - **Private key:** Stored strictly as a Cloudflare Worker secret.
- Signed token payload (`ferry1.<payloadB64>.<sigB64>`, stored locally in `%APPDATA%\Ferry\license.json`):
  ```json
  {
    "v": 1,
    "type": "trial | pro",
    "tier": "trial | personal | commercial",
    "machineHash": "<sha256(machineGuid + appSalt)>",
    "issuedAt": "2026-12-03T00:00:00Z",
    "expiresAt": "2026-12-17T00:00:00Z",
    "updatesUntil": "2027-12-03",
    "licenseId": "<sha256(licenseKey)-or-null>",
    "activationId": "<uuid-or-null>"
  }
  ```
- **Local Verification Rules (100% offline after activation):**
  1. Verify Ed25519 signature against embedded public key.
  2. Verify `payload.machineHash === currentMachineHash`.
  3. If `type === "trial"`: valid while `Math.max(now, lastSeenAtMs) <= expiresAt` (monotonic clock floor).
  4. If `type === "pro"`: stays active on every build once activated (Microsoft Store safe — B1 Option a). `updatesUntil` and `licenseId` are stored in the token and KV so the direct-install updater `releaseDate` check (`latest.yml`) and 50% Year-2 renewal flow can be added cleanly around Month 10 (before Dec 2027).

### 5.2 Cloudflare Worker + KV Service (`api.ferryssh.com` or Worker URL)
Runs on Cloudflare Workers free tier + KV + Resend (required for key delivery & Day-12 `scheduled_at` trial reminders):
- `POST /paddle/webhook` — Verifies `Paddle-Signature` (`ts:rawBody` HMAC-SHA256), dedupes `event_id` in KV, generates `FERRY-` keys on `transaction.completed` (`maxDevices = 3 * quantity`), emails via Resend, and revokes/downsizes keys on approved `adjustment.created` / `adjustment.updated` (`refund`/`chargeback`).
- `POST /trial/start` — Validates `{ email, machineHash }`, rejects duplicate machine/email claims in KV (409), schedules Day-12 reminder via Resend `scheduled_at` (up to 30 days ahead, with consent & unsubscribe link), returns Ed25519-signed 14-day trial token.
- `POST /license/activate` — Validates `FERRY-` key against KV registry (enforcing `maxDevices` & reusing existing `activationId` on reinstall), returns Ed25519-signed offline token (`licenseId`, `activationId`, `updatesUntil`).
- `POST /license/deactivate` — Accepts `{ token }` (B3), verifies Worker's own Ed25519 signature, removes `activationId` from KV; app clears local `license.json`.
- `POST /license/resend` — Re-emails active keys to the purchase address only (never returns keys in HTTP response).
- `POST /admin/reset-devices` — Bearer-secret-protected endpoint + 1-command CLI script for dead-PC support tickets (P6).
- **Corporate proxy fallback (F3):** Settings → License includes a **"Paste offline activation token"** field reusing the same offline Ed25519 verifier, paired with a support CLI script (`mint-offline-token.mjs`).

### 5.3 Privacy Policy Update (`PRIVACY.md`)
Update `PRIVACY.md` to remain transparent and trustworthy:
- Free mode makes zero account or telemetry calls (only optional release update checks).
- Opt-in 14-day trial sends only the user's email (with explicit consent for a single Day-12 reminder + unsubscribe link) and a one-way salted `SHA-256(MachineGuid)` device hash (disclosed as a stable per-device identifier — A5).
- Paid activation sends the license key and hashed device ID to validate activation; payments and invoicing are handled by Paddle.
- SSH hosts, usernames, passwords, private keys, and transferred files **never** leave the user's machine.

---

## 6. Execution Checklist (Phase 1 & 30-Day Observation)

### Step 1: Storefront & Paddle Setup (Unblock First — Day 1–3)
- [ ] Update `ferryssh.com` with Pricing section (Free / \$29 Personal / \$59 Commercial + `Paddle.PricePreview` for localized PPP), 14-day Refund Policy, Privacy Policy, and Terms of Service.
- [ ] Sign up for **Paddle Billing** and complete seller/payout verification (Vietnam via Payoneer or bank wire).
- [ ] Create 2 one-time Prices in Paddle:
  - `Ferry Pro — Personal` (\$29 USD, with `unit_price_overrides` ~\$14.50 USD for PPP `country_codes` like `VN, IN, ID, BR, PH, PK`)
  - `Ferry Pro — Commercial` (\$59 USD per seat, flat globally, quantity selectable)
- [ ] Set up **Resend** with verified `ferryssh.com` sending domain (required for Paddle license-key email delivery & Day-12 trial reminders).

### Step 2: Infrastructure Prep
- [ ] Prepare Cloudflare account (Worker + KV namespace + 15-min Cron Trigger) and **Resend** account with verified `ferryssh.com` domain *(required for key delivery & Day-12 reminders; plan to upgrade from free 100/day tier before launch day)*.
- [ ] Generate Ed25519 keypair + 32-byte `KEY_ENCRYPTION_SECRET`; store private keys safely in password manager + Cloudflare Worker secrets (never in the repo).

### Step 3: Implementation & Release (Next Coding Session)
- [ ] Build and deploy Cloudflare Worker (`/paddle/webhook`, `/trial/start`, `/license/activate`, `/license/deactivate`, `/license/resend`, `/admin/reset-devices`, plus 15-min `pending:` Cron Trigger).
- [ ] Implement offline Ed25519 verifier, machine hash helper, live trial-expiry timer, and license store in Ferry's Node sidecar.
- [ ] Implement authoritative sidecar gates (including Quick Connect jump-host/custom-proxy) + renderer soft-gates (`file_filters`, `ImportSessionsDialog` slot pre-check, `UpgradeProDialog`, `SettingsDialog` License tab with offline token paste).
- [ ] Update CI/release workflows (`mas.yml` pause, `ci.yml` worker typecheck, `release.yml`/`msix.yml` license secrets), `PRIVACY.md`, `TERMS.md`, `LICENSE`, and `README.md`.
- [ ] Release Pro build to Microsoft Store, GitHub Releases (`ferry-release`), and WinGet (`ThienNg65.Ferry`).

### Step 4: Launch & 30-Day Observation
- [ ] Publish 3 high-intent SEO comparison pages on `ferryssh.com`:
  1. Modern WinSCP Alternative for Windows
  2. FileZilla Alternative with Built-in SSH Terminal & Resource Monitor
  3. Lightweight Termius Alternative (No Subscription)
- [ ] Record 3 short (~20s) demo clips (Dual-pane + Terminal, Resource Monitor, Folder Sync).
- [ ] Optimize Microsoft Store listing keywords/screenshots and WinGet description.
- [ ] Launch posts with demo media on Show HN, `r/selfhosted`, `r/sysadmin`, `r/devops`, `r/windows`, and YouTube Shorts.
- [ ] Track 4 funnel metrics for 30 days:
  1. Windows web visitors → installs (target: >20%)
  2. Installs → 14-day Pro trials started (target: >15%)
  3. Trials → Paid sales (target: >10% of trials, or 2–3% of total installs)
  4. Qualitative feedback from non-converting trial users (*"What stopped you from paying \$29?"*)

---

## 7. Phase 2 Triggers (Scaling from $1,000 → $3,000+/mo)

Do **not** build Phase 2 until Phase 1 demonstrates real paying customers. Once validated:
1. **Command Snippets & Saved Workflows** (drives Year-2 update renewals).
2. **Optional E2EE Cloud Sync & Team Shared Vaults** (\$5–\$8/mo add-on — creates recurring revenue and a true unbypassable server-side moat).
3. **macOS & Linux builds** (funded by Windows revenue).
