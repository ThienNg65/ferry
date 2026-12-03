# Ferry Monetization — Phase 1 Design Specification

**Date:** 2026-12-03
**Status:** Approved Strategy (Pre-Implementation)
**Scope:** Phase 1 Freemium + Pro Licensing, Storefront, and 30-Day Observation Plan

---

## 1. Intent & Context

Ferry is currently an MIT-licensed, free, Windows-only Neutralinojs + Vue 3 SSH/SFTP client competing in a market where WinSCP, FileZilla, and PuTTY are free, while Termius, Transmit, ForkLift, and Royal TS charge for polish, power workflows, sync, or teams.

### Baseline Traction (2026-12-03)
- **Microsoft Store:** 15 installs
- **GitHub (`ThienNg65/ferry-release`):** 599 total release asset downloads (includes `latest.yml` update checks and repeat upgrades)
- **Website (`ferryssh.com` via Vercel Analytics):** ~350–400 unique devices total; mostly mobile traffic from Threads (178 Android, 77 iOS) vs. **75 Windows devices**; top countries IN (76), VN (57), US (49), TW (24), MY (23), GB (20), DE (11)

### Business Goal
- **Phase 1 target:** **$300–$1,000/month** side income while maintaining another income source, proving willingness to pay before investing months in cloud infrastructure.
- **Revenue math:** At ~$28 blended net/sale (after ~5% + \$0.50 MoR fees across PPP Personal, full-price Personal, and Commercial tiers):
  - **\$300/mo** ≈ 11 sales/mo → ~400–550 new Windows installs/mo (at 2–3% freemium conversion)
  - **\$1,000/mo** ≈ 36 sales/mo → ~1,200–1,800 new Windows installs/mo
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
- No macOS or Linux paid expansion yet (stay Windows-first to avoid doubling engineering and fighting Transmit/ForkLift before Windows converts).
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
- **One-time purchase with 1 year of updates + perpetual fallback** (optional 50% renewal for future updates):
  - **Ferry Pro — Personal:** **\$29** (3 device activations)
  - **Ferry Pro — Commercial:** **\$59** (company/work use, 3 device activations per seat)
- **Purchasing Power Parity (PPP):** ~50% discount code (e.g., `LOCAL50`) scoped to **Personal** tier only, surfaced on `ferryssh.com` for emerging markets (VN, IN, ID, BR, PH, PK, etc.) using Vercel's built-in `x-vercel-ip-country` header (no third-party PPP SaaS needed). Keep Commercial flat globally.

### Source Code & Code Signing
- *Rejected:* Open-core dual-repo maintenance (too much solo-dev overhead), source-available public repo (still loses SignPath free OSS signing).
- **Picked:** Make `ThienNg65/ferry` **private** from the Pro release onward; keep `ThienNg65/ferry-release` **public** for installers, `latest.yml`, changelogs, and issue tracker.
- Past MIT commits remain MIT legally; new Pro builds ship under a proprietary EULA.
- Drop SignPath OSS signing; promote **Microsoft Store (free MSIX signing, zero SmartScreen warnings)** as the primary Windows install channel until monthly revenue exceeds ~\$100/mo, then add **Azure Trusted Signing (~\$9.99/mo)** for direct GitHub `.exe` builds.

### Payment Processor (Merchant of Record)
- *Rejected:* Lemon Squeezy (closed for new merchant signups while winding down into Stripe Managed Payments), MS Store IAP only (locks out GitHub `.exe`/Portable/WinGet/future macOS).
- **Picked: [Polar.sh](https://polar.sh)** — supports individual developers in Vietnam via Stripe Connect Express local bank payouts, \$0/mo base fee (5% + \$0.50/tx), and native **License Key** benefits with configurable device activation limits and validation API.
- *Backup:* **Paddle** (supports Vietnam via Payoneer/wire) if Polar declines onboarding.

---

## 4. Free vs. Pro Feature Matrix

| Capability | Free (Anonymous Forever) | Ferry Pro (\$29 Personal / \$59 Commercial) |
|---|---|---|
| Dual-pane SFTP browser, drag-and-drop, recursive transfers, quick search, rename/chmod/delete, file preview, compress/extract, bandwidth cap | Included | Included |
| Interactive SSH Terminal (`@xterm/xterm`) | Included | Included |
| WinSCP / PuTTY session import, command palette, light/dark themes | Included | Included |
| Saved Sites | Up to **3** | **Unlimited** |
| Simultaneous Session Tabs | Up to **2** | **Unlimited** |
| One-Way Folder Sync | 14-day Pro Trial | Included |
| Live Remote Resource Monitor (CPU/RAM/disk/processes) | 14-day Pro Trial | Included |
| Live Remote Log Tailing (`tail -F`) | 14-day Pro Trial | Included |
| Jump-host (Bastion), Proxy Profiles, File Visibility Filters | 14-day Pro Trial | Included |
| Commercial / Company Use | No | Commercial tier (\$59) |

### Non-Destructive Gating Behavior
- **Existing users with >3 saved sites:** All existing sites remain visible, editable (or deletable/exportable), and usable up to the 2-tab limit; attempting to *add* a new site when `sites.length >= 3` prompts upgrade/trial.
- **Expired trial / Free mode clicking a Pro tool:** Opens a clean, non-blocking upgrade/trial dialog explaining what Pro unlocks, with buttons to **Start 14-day Trial** (if unused), **Enter License Key**, or **Buy Ferry Pro**.

---

## 5. Technical Architecture (~$0/mo Fixed Cost)

### 5.1 Cryptography & Offline Perpetual Fallback
- Generate an **Ed25519** keypair:
  - **Public key:** Embedded directly in Ferry's Node sidecar.
  - **Private key:** Stored strictly as a Cloudflare Worker secret.
- Embed `APP_BUILD_DATE` (ISO `YYYY-MM-DD`) into Ferry at build time.
- Signed token payload (JSON + Ed25519 signature, stored locally in `%APPDATA%\Ferry\license.json`):
  ```json
  {
    "version": 1,
    "type": "trial | pro",
    "tier": "trial | personal | commercial",
    "machineHash": "<sha256(machineGuid + appSalt)>",
    "issuedAt": "2026-12-03T00:00:00Z",
    "expiresAt": "2026-12-17T00:00:00Z",
    "updatesUntil": "2027-12-03",
    "licenseId": "<polar-license-id-or-null>"
  }
  ```
- **Local Verification Rules (100% offline after activation):**
  1. Verify Ed25519 signature against embedded public key.
  2. Verify `payload.machineHash === currentMachineHash`.
  3. If `type === "trial"`: valid while `now <= expiresAt` (with basic monotonic clock check against last-seen local timestamp).
  4. If `type === "pro"`: valid **forever** on any build where `APP_BUILD_DATE <= payload.updatesUntil` (perpetual fallback). If the user upgrades to a newer release built *after* `updatesUntil`, Ferry prompts to renew for new updates or roll back to their covered version.

### 5.2 Cloudflare Worker + KV Service (`api.ferryssh.com` or Worker URL)
Runs on Cloudflare Workers free tier + KV:
- `POST /trial/start`
  - Input: `{ email, machineHash }`
  - Validates email format; checks KV for `trial:machine:<machineHash>` and `trial:email:<sha256(normalizedEmail)>`.
  - Rejects duplicate claims (prevents resetting by deleting `%APPDATA%\Ferry`).
  - Records claim in KV, returns Ed25519-signed 14-day trial token, and optionally schedules a single Day-12 reminder email via Resend free tier.
- `POST /license/activate`
  - Input: `{ licenseKey, machineHash, deviceLabel }`
  - Calls Polar License Key Activation API (enforcing Polar's 3-activation limit and confirming product tier: Personal vs. Commercial).
  - Computes `updatesUntil = purchaseDate + 1 year`, signs offline token with Ed25519, returns signed token + Polar activation ID.
- `POST /license/deactivate`
  - Input: `{ licenseKey, activationId }`
  - Releases the device slot via Polar API and clears local `license.json` so the user can move their license to a new PC.

### 5.3 Privacy Policy Update (`PRIVACY.md`)
Update `PRIVACY.md` to remain transparent and trustworthy:
- Free mode makes zero account or telemetry calls (only optional release update checks).
- Opt-in 14-day trial sends only the user's email and a one-way salted hash of the device ID to issue a signed trial token.
- Paid activation sends the license key and hashed device ID to validate activation.
- SSH hosts, usernames, passwords, private keys, and transferred files **never** leave the user's machine.

---

## 6. Execution Checklist (Phase 1 & 30-Day Observation)

### Step 1: Storefront & Polar.sh Setup (Unblock First — Day 1–3)
- [ ] Update `ferryssh.com` with Pricing section (Free / \$29 Personal / \$59 Commercial + perpetual fallback), 14-day Refund Policy, Privacy Policy, and Terms of Service.
- [ ] Sign up for **Polar.sh** and complete individual/payout verification (Vietnam via Stripe Connect Express).
- [ ] Create 2 one-time products in Polar with License Key benefit (prefix `FERRY-`, max **3 activations**):
  - `Ferry Pro — Personal` (\$29)
  - `Ferry Pro — Commercial` (\$59)
- [ ] Create 1 PPP discount code (`LOCAL50`, 50% off, Personal tier only) and wire `x-vercel-ip-country` banner on `ferryssh.com`.

### Step 2: Infrastructure Prep
- [ ] Prepare Cloudflare account (Worker + KV namespace) and optional Resend account for Day-12 trial reminders.
- [ ] Generate Ed25519 keypair; store private key safely in password manager + Cloudflare Worker secret.

### Step 3: Implementation & Release (Next Coding Session)
- [ ] Build and deploy Cloudflare Worker (`/trial/start`, `/license/activate`, `/license/deactivate`).
- [ ] Implement offline Ed25519 verifier, machine hash helper, and license store in Ferry's Node sidecar.
- [ ] Implement soft paywall gates + License/Trial modal & status badge in Ferry's Vue UI (with non-destructive handling for >3 existing sites).
- [ ] Update `LICENSE`, `PRIVACY.md`, `TERMS.md`, and `README.md`.
- [ ] Follow `docs/REPOSITORY_MIGRATION.md` to make `ThienNg65/ferry` private while keeping `ThienNg65/ferry-release` public.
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
