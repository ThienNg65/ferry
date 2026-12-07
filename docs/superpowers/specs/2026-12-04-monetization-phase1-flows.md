# Ferry Phase 1 — Pricing & Licensing Flows (Paddle)

Companion to [2026-12-03-monetization-phase1-design.md](2026-12-03-monetization-phase1-design.md),
[the implementation plan](../plans/2026-12-04-monetization-phase1.md) and
[the audit](2026-12-04-monetization-phase1-audit.md).

**Merchant of Record: Paddle** (decided 2026-12-04, replaces the spec's Polar.sh pick). Paddle has no
built-in license keys, so the Worker issues `FERRY-` keys itself from Paddle webhooks, keeps the key
registry and device list in KV, and emails the key through Resend. All audit decisions (B1–B3, F1–F8,
P1–P8, A1–A5) are resolved below.

Price tags:

| Tag | Price | Who | Devices | Updates |
|---|---|---|---|---|
| Free | $0 | Anyone, including at work | Any | All |
| Pro Personal | $29 | Bought & owned by an individual, usable anywhere including at work | 3 | 1 year (updater check deferred to ~Month 10; Pro stays active on all builds) |
| Pro Personal, PPP | ~$14.50 | Personal, PPP countries via Paddle `unit_price_overrides` (VN, IN, ID, BR, PH, PK…) | 3 | Same as Personal |
| Pro Commercial | $59 per seat | Bought & owned by a company (VAT invoice, reassignable seats) | 3 per seat | Same as Personal |
| Renewal | ~50% of tag | Existing Pro owners | Same | +1 year (deferred to ~Month 10 alongside updater `releaseDate` check) |

PPP uses **Paddle's native `unit_price_overrides`** on the Personal price (confirmed: lowers actual USD amount per ISO country code, automatic at checkout, no coupon code to leak) + `Paddle.PricePreview` on `ferryssh.com` (no Vercel geo-header code needed).

---

## 1. Business flow (what the customer experiences)

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant W as ferryssh.com
    participant P as Paddle checkout
    participant M as User's inbox
    participant F as Ferry app

    U->>F: Install Ferry (Store / GitHub / WinGet)
    F-->>U: Free tier: 3 sites, 2 tabs, full SFTP + Terminal

    U->>F: Click a Pro feature (Monitor details, 4th live log, Sync, Tunnels, 4th site, 3rd tab...)
    F-->>U: Upgrade dialog: Start trial / Enter key / Buy

    opt Try before buying
        U->>F: Start 14-day trial (enter email)
        alt First trial on this PC and email
            F-->>U: Pro unlocked for 14 days
            M-->>U: Day-12 reminder
        else Trial already used
            F-->>U: Trial already claimed, buy or enter key
        end
    end

    U->>F: Click Buy Ferry Pro
    F->>W: Open pricing page in browser
    W-->>U: Show Personal $29 and Commercial $59

    alt Visitor is in a PPP country
        W-->>U: Lower Personal price (Paddle PricePreview + unit_price_overrides)
    end

    alt Pro Personal
        U->>P: Checkout $29 (or PPP price)
    else Pro Commercial
        U->>P: Checkout $59 x seats
    end
    P-->>U: Payment taken, VAT handled by Paddle
    P->>M: Paddle receipt
    M-->>U: Separate Ferry email with license key FERRY-XXXX

    U->>F: Paste license key
    alt Key valid and device slots left
        F-->>U: Pro unlocked, works offline from now on
    else All device slots used
        F-->>U: Device limit reached, deactivate another PC first
    else Wrong or refunded key
        F-->>U: Key not valid
    end

    Note over U,F: 1 year later (Month 10+ renewal & updater check)
    alt Keeps current version or Store build
        F-->>U: Pro stays active (B1 Option a)
    else Direct-install updater checks releaseDate > updatesUntil
        F-->>U: Prompt 50% renewal before installing newer update (deferred to ~Month 10)
    end

    opt Moves to a new PC
        U->>F: Old PC: Deactivate this device
        U->>F: New PC: paste the same key
    end

    opt Lost the key email
        U->>W: Resend my key (enter purchase email)
        M-->>U: Key emailed again to that address only
    end

    opt Asks for refund within 14 days
        U->>P: Refund request
        P-->>U: Money back
        Note over F: Key is revoked for new activations. Offline token already on the PC stays valid (accepted risk)
    end
```

---

## 2. Technical flow (with handling cases)

### 2a. App startup — offline license check

```mermaid
sequenceDiagram
    autonumber
    participant R as Renderer (license.store)
    participant S as Sidecar (LicenseService)
    participant D as license.json

    R->>S: license:getStatus
    S->>D: openSafeConf('license')
    alt File corrupt
        D-->>S: Quarantined by openSafeConf, empty state
        S-->>R: tier free
    else No token
        S-->>R: tier free (trialUsed from file)
    else Token present
        D-->>S: ferry1.payloadB64.sigB64, lastSeenAtMs
        S->>S: crypto.verify Ed25519 over payloadB64 bytes
        alt Signature bad (tampered)
            S-->>R: tier free, file kept
        else machineHash differs (copied to another PC)
            S-->>R: tier free, file kept
        else type trial
            S->>S: now = max(Date.now, lastSeenAtMs)
            alt now not past expiresAt
                S-->>R: tier trial, trialDaysLeft
            else Expired
                S-->>R: tier free, trialUsed true
            end
        else type pro
            S-->>R: tier personal or commercial, isPro true (updatesUntil shown for display, updater check deferred to ~Month 10)
        end
    end
    S->>D: Advance lastSeenAtMs (at most once a minute)
```

### 2b. Purchase fulfilment — Paddle webhook issues the key

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant P as Paddle
    participant WK as Worker (license-api)
    participant KV as Cloudflare KV
    participant RS as Resend

    U->>P: Complete checkout (price id Personal or Commercial, quantity)
    P->>WK: POST /paddle/webhook transaction.completed + Paddle-Signature header
    WK->>WK: Verify HMAC-SHA256 of ts:rawBody with PADDLE_WEBHOOK_SECRET, reject old ts
    alt Signature invalid or stale
        WK-->>P: 401, nothing written
    else Valid
        WK->>KV: get event:eventId
        alt Already processed (Paddle retry)
            WK-->>P: 200, no new key
        else New event
            WK->>KV: get txn:txnId (reuse existing key on crash/retry)
            WK->>WK: Map price id to personal or commercial (unknown price: log + 200)
            WK->>WK: Generate FERRY-XXXX key (crypto random), encrypt with KEY_ENCRYPTION_SECRET, maxDevices = 3 x quantity
            WK->>KV: put key:sha256(key) + txn:txnId + event:eventId
            WK-->>P: 200 immediately (under Paddle 5 s limit)
            Note over WK,RS: Inside ctx.waitUntil(...)
            WK->>P: GET /customers/customerId (PADDLE_API_KEY)
            WK->>KV: update key email + email:sha256 index
            WK->>RS: Cancel matching scheduled trial reminder if any
            WK->>RS: Send license key email
            alt Customer lookup or Resend fails
                WK->>KV: put pending:licenseId (retried every 15 min by Cron Trigger, alerts after 24 h)
            end
        end
    end
```

### 2c. Activation in the app

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant R as Renderer
    participant S as Sidecar (LicenseService)
    participant D as license.json
    participant WK as Worker
    participant KV as Cloudflare KV

    U->>R: Paste key in Upgrade dialog or Settings > License
    R->>S: license:activate(key)
    S->>S: Validate FERRY- format, compute machineHash
    S->>WK: POST /license/activate {licenseKey, machineHash, deviceLabel} (15s timeout)

    alt Network error / timeout / proxy blocks fetch
        WK--xS: no response
        S-->>R: LICENSE_ERROR, existing token untouched
        Note over R: Corporate proxy fallback (F3): paste offline token from support in Settings > License
    else Worker reachable
        WK->>WK: Body cap 4 KB, validate machineHash (64 hex), rate-limit per IP
        WK->>KV: get key:sha256(licenseKey)
        alt Not found
            WK-->>S: 404 no token
            S-->>R: LICENSE_ERROR "Key not valid"
        else status revoked (refund / chargeback)
            WK-->>S: 403 revoked
            S-->>R: LICENSE_ERROR "Key not valid"
        else Same machineHash already active
            WK->>WK: Reuse that activationId (reinstall, no new slot)
        else Slots full
            WK-->>S: 403 limit
            S-->>R: LICENSE_ERROR "Deactivate another device"
        else Slot free
            WK->>KV: append activation {activationId, machineHash, deviceLabel, at}
        end
        Note over WK,KV: KV is eventually consistent, two PCs at the same second can both get a slot (accepted)
        WK->>WK: Sign payload {type pro, tier, machineHash, updatesUntil, licenseId, activationId} with Ed25519 secret
        WK-->>S: token, activationId, maskedKey, tier, updatesUntil
        S->>S: Verify signature + machineHash BEFORE saving
        alt Verification fails
            S-->>R: LICENSE_ERROR, nothing saved
        else Valid
            S->>D: Save token, maskedKey, activationId
            S-->>R: license:status-change (tier personal or commercial)
            R-->>U: Pro unlocked, "Updates through YYYY-MM-DD"
        end
    end
```

### 2d. Refund / chargeback

```mermaid
sequenceDiagram
    autonumber
    participant P as Paddle
    participant WK as Worker
    participant KV as Cloudflare KV

    P->>WK: POST /paddle/webhook adjustment.created or adjustment.updated
    WK->>WK: Verify Paddle-Signature (60 s, any h1), dedupe adjustment:id:status
    WK->>KV: get txn:txnId to find the key
    alt Full refund (approved, all items type full) or chargeback
        WK->>KV: key status = revoked
    else chargeback_reverse (dispute won)
        WK->>KV: key status = active
    else Partial refund
        Note over WK: Log only, leave key active (support adjusts maxDevices via /admin/reset-devices)
    else credit or chargeback_warning
        Note over WK: Ignore
    end
    WK-->>P: 200
    Note over WK: Tokens already on PCs stay valid offline. Only new activations are blocked
```

### 2e. Trial start

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant R as Renderer
    participant S as Sidecar
    participant D as license.json
    participant WK as Worker
    participant KV as Cloudflare KV
    participant RS as Resend

    U->>R: Start 14-day trial (email)
    R->>S: license:startTrial(email)
    S->>WK: POST /trial/start {email, machineHash}
    alt Network error
        S-->>R: LICENSE_ERROR
    else Reached
        WK->>KV: get trial:m:machineHash, trial:e:sha256(email)
        alt Either key exists
            WK-->>S: 409 TRIAL_ALREADY_USED
            S->>D: trialUsed = true
            S-->>R: LICENSE_ERROR "Trial already claimed"
        else New
            WK->>KV: put both keys {createdAt, expiresAt}
            WK->>RS: Schedule Day-12 reminder via Resend scheduled_at (confirmed up to 30 days ahead, includes unsubscribe link)
            WK->>KV: Store reminderEmailId in trial:e:sha256(email) for cancel-on-purchase
            WK-->>S: signed trial token, expiresAt
            S->>S: Verify signature + machineHash
            S->>D: Save token, trialUsed = true
            S-->>R: license:status-change (trial, 14 days)
        end
    end
```

### 2f. Feature gate (every Pro action)

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant R as Renderer (guardPro)
    participant S as Sidecar IPC handler
    participant L as LicenseService

    U->>R: Open Monitor details / 4th live log / Sync / Tunnels / new site / 3rd tab
    alt Renderer knows user is Free
        R-->>U: UpgradeProDialog(feature) or TailLimitDialog(log_tail), no IPC sent
    else Renderer thinks Pro (or check skipped)
        R->>S: monitor:start / tail:start / sync:run / tunnels:start / sites:create / session:open
        S->>L: requirePro(feature) or Free quota check
        alt isPro or within Free quota
            S-->>R: ok, feature runs
        else Free or expired
            L-->>S: throw SshError PRO_REQUIRED (proFeature)
            S-->>R: ok false, code PRO_REQUIRED, proFeature
            R-->>U: UpgradeProDialog(proFeature) or TailLimitDialog(log_tail)
        end
    end
    Note over S: Never gated: list, edit basic fields, delete, export, or connecting to already-saved jump-host / default-proxy / tunnel sites (B2)
    Note over S: Quick Connect jump-host / custom proxy IS gated in session:open (R2-1). File filters are renderer-only soft gate (R2-10)
```

### 2g. Deactivate (move to a new PC)

The app keeps only the masked key, so it proves ownership with the signed token instead. The Worker
checks its own signature and removes the activation in KV. This closes audit item B3.

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant R as Renderer
    participant S as Sidecar
    participant D as license.json
    participant WK as Worker
    participant KV as Cloudflare KV

    U->>R: Settings > License > Deactivate this device
    R->>S: license:deactivate
    S->>WK: POST /license/deactivate {token}
    alt Worker unreachable
        Note over S: Best effort, slot stays used until support runs reset-devices.mjs; the app warns that the release was not confirmed
    else Reached
        WK->>WK: Verify Ed25519 signature on token, read licenseId + activationId
        alt Signature bad
            WK-->>S: 400 (slot stays used until support runs reset-devices.mjs; the app warns that the release was not confirmed)
        else Valid
            WK->>KV: remove activationId from key record
            WK-->>S: ok
        end
    end
    S->>D: Clear token, maskedKey, activationId (keep trialUsed, lastSeenAtMs)
    S-->>R: license:status-change (free)
    Note over U,KV: Dead PC (P6): support runs 1-command reset-devices.mjs -> POST /admin/reset-devices
```
