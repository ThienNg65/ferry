# Privacy Policy for Ferry

**Effective Date:** 2026-12-04  
**Policy Version:** 1.3  
**Maintainer / Data Controller:** The Ferry Team  
**Contact:** [support@ferryssh.com](mailto:support@ferryssh.com), [GitHub Issues](https://github.com/ThienNg65/ferry-release/issues), [GitHub Security Advisories](https://github.com/ThienNg65/ferry-release/security/advisories/new)

Ferry is a local-first desktop SFTP/SSH client with a free tier for Windows and macOS. By default, Ferry operates entirely locally without user accounts, analytics, or advertising networks.

## 1. Data We Do Not Collect

Ferry does **not**:
- Collect, transmit, or sell personal data, usage telemetry, crash reports, or behavioral analytics during ordinary Free use. The opt-in trial and purchase flows described in [Section 5](#5-ferry-pro-plans-trials--licensing) are the only exception.
- Use HTTP cookies, advertising identifiers, or third-party tracking SDKs. (The application UI enforces a strict `default-src 'self'` Content Security Policy.)
- Require user accounts. Ferry on the Free plan never collects your email and sends no marketing communications. (Email is collected only in the two opt-in cases described in Section 5: starting a Pro trial and buying Ferry Pro.)
- Send any user data, credentials, or files for AI model training.
- Knowingly collect personal information from anyone, including children under 13 (or the applicable age of digital consent), other than the opt-in trial and purchase data described in [Section 5](#5-ferry-pro-plans-trials--licensing).

## 2. Data Stored Locally on Your Device

Ferry's configuration and state is stored **on your local machine** (except the licensing records the license service keeps, described in [Section 5](#5-ferry-pro-plans-trials--licensing)) under your OS user data directory and WebView `localStorage`. On Windows this is `%APPDATA%\Ferry`. On macOS (including the Mac App Store build, which runs in the App Sandbox) it is the app's `Application Support` folder inside its sandbox container (`~/Library/Containers/js.ferry.app/Data/Library/Application Support/Ferry`):

| Data | Storage Location | Purpose | Protection |
|---|---|---|---|
| Saved Sites, Proxy & Companion AI Settings | `sites.json`, `app-settings.json` | Store hostnames, ports, usernames, key paths, preferences, and optional Companion AI provider configuration | Passwords, key passphrases, and optional Companion AI API keys/tokens are encrypted at rest using a master key protected by Windows DPAPI (`CryptProtectData`) on Windows or the macOS Keychain on macOS, and never leave the local backend process decrypted |
| License Token & Daily AI-Chat Counter | `license.json` | Store your signed trial/Pro token, monotonic clock floor, and local daily Companion AI chat count (`aiChatDay`, `aiChatCount`) | Stored locally only; the daily AI-chat counter is never transmitted |
| Transfer & Operation History | `history.json` | Show recent transfers/operations in History | Capped at 2,000 entries and subject to your configured retention limit (default: 90 days) |
| Trusted SSH Host Keys | `known_hosts.json` | Trust-on-first-use SSH host-key verification | Local SHA-256 fingerprints; manageable/deletable in Settings |
| Directory Bookmarks | `bookmarks.json` | Quick navigation to saved folders | Local JSON |
| UI & Window Preferences | WebView `localStorage` | Theme, accent color, column layout, pane width, window bounds, local Companion snippets/history | Local browser storage only |
| Runtime Diagnostic Log | `neutralinojs.log` | Local Neutralino shell diagnostics | Written locally only |
| Temporary Staging / Edit Files | OS temp directory | Staging OS drag-and-drop uploads and external file edits | Cleaned up after transfer or edit session close |

## 3. Network Connections

Ferry initiates outbound network connections only in the following situations:
1. **Your SSH / SFTP / Proxy Connections:** When you connect to a server, Ferry connects directly to the hostnames, jump hosts, or proxies you configure.
2. **Application Update & Release Notes Checks (Optional, Windows direct download only):** Builds distributed through the Microsoft Store or the Mac App Store do not check GitHub for updates; the store delivers them. When **Automatically check for updates** is enabled (or when you explicitly click **Check for updates** or **Refresh** in Companion's What's New tab), Ferry fetches update metadata (`latest.yml`) and release notes from `https://github.com/ThienNg65/ferry-release` and `https://api.github.com/repos/ThienNg65/ferry-release/releases`. GitHub's standard server logs and [GitHub Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-privacy-statement) apply to those HTTP requests. You can disable automatic update checks at any time in **Settings → Updates & About**.
3. **Optional BYO Google Gemini API (Opt-In):** Companion AI is disabled (`Off`) by default. If you choose **Google Gemini (BYO Key)** in **Settings → Companion & AI**, prompts and bounded workspace diagnostic context are redacted locally on your device (stripping passwords, tokens, private keys, and IP addresses) before being sent directly from your machine to your configured Google Gemini API endpoint with `store: false` requested. Google's API terms and privacy policy govern requests sent with your own API key.
4. **Legacy Managed AI Proxy (If Previously Configured):** Ferry no longer offers a managed AI proxy option for new setups, but if a legacy managed-proxy setting was already configured, locally redacted Companion prompts are sent only to that configured URL.
5. **Ferry Pro licensing (opt-in only):** Using Ferry on the Free plan makes no license, account or telemetry calls, and the Mac App Store build makes no license calls at all. Starting a trial, activating a license key or deactivating a device contacts the Ferry license service, as described in Section 5.

## 4. Data Retention, Access & Deletion

Because your Ferry configuration is stored locally on your device, you have direct control at all times (licensing records held by the license service are covered in [Section 5](#5-ferry-pro-plans-trials--licensing)):
- **Retention Limits:** In **Settings → Privacy & Legal**, you can set the transfer/operation history retention window (`30 days`, `90 days`, `1 year`, or `Unlimited`). Expired entries are pruned automatically.
- **Data Access (Export):** Use **Settings → Privacy & Legal → Export My Data** to export a JSON file containing your local settings, site metadata (excluding passwords/passphrases), bookmarks, known hosts, and history.
- **Data Deletion:** Use **Settings → Privacy & Legal → Delete All Local Data** to permanently erase all saved sites, encrypted credentials, bookmarks, history, known hosts, settings, and UI preferences, or manually delete `%APPDATA%\Ferry` (Windows) or the `Ferry` folder in the app's `Application Support` container (macOS).

### macOS sandbox note
The Mac App Store build runs in the App Sandbox. Ferry can read or write local folders and SSH key files only after you select them in a system file dialog; it does not scan your disk or `~/.ssh` in the background.

## 5. Ferry Pro Plans, Trials & Licensing

**Plans.** Free ($0) may be used anywhere, including at work, with up to 3 saved sites, 2 simultaneous tabs, 3 concurrent live logs, and 10 Companion AI chats per day. Pro (Monthly or Yearly subscription) includes a 7-day free trial and activation on up to 3 devices. Pro Lifetime (One-Time Purchase) is a single payment that includes 1 year of app updates and activation on up to 3 devices.

**Opt-in 7-day trial.** If you start a trial, Ferry sends the license service your email address and a device hash. With your consent at that moment, we send you **one** reminder email around day 5 of the trial. The email carries an unsubscribe instruction (reply "unsubscribe"), and the reminder is cancelled automatically if you buy Ferry Pro first. The email and hash are used only to enforce one trial per person and device and to send that reminder.

**Device hash.** Ferry derives a one-way, salted SHA-256 hash from the Windows `MachineGuid`; on macOS and Linux (and if the Windows registry cannot be read) it uses your computer's hostname and OS username instead. The raw identifier never leaves your computer. The Mac App Store build never computes or sends this hash. The hash is a **stable per-device identifier**: the same device always produces the same hash, so the license service can bind a trial or license to a device and count activations. It is sent only when you start a trial, activate a license, deactivate a device, or when Ferry checks an activated license at startup (the hash is part of the signed token).

**Buying and activating.** Payments, taxes and invoicing are handled by Paddle, our merchant of record; Paddle's privacy policy governs checkout data. After purchase, Resend delivers your license key to the email address you gave Paddle, and keys are stored encrypted at rest on our license service. Activating a key sends the key and the device hash; the service returns a signed token that is stored locally in `license.json` and verified offline. When Ferry starts and can reach the license service, it sends that token once to check that the key has not been refunded and the device has not been deactivated; if the service cannot be reached, Ferry keeps working offline as before. The license service keeps your purchase email, the key, the hashes of activated devices and their device names (your PC's hostname) so that we can enforce device limits, re-send a lost key and process refunds.

**What never leaves your device.** SSH hosts, usernames, passwords, private keys, file names and transferred files are never sent to the license service, Paddle or Resend.

**Deletion.** Send a privacy or deletion request through the private [GitHub Security Advisory](https://github.com/ThienNg65/ferry-release/security/advisories/new) form on `ThienNg65/ferry-release`, not a public issue (do not post your email address or license key publicly); the Ferry Team will follow up privately to remove trial or purchase records. Delete All Local Data in Settings keeps `license.json` so a purchased license is not lost; delete it manually from `%APPDATA%\Ferry` to remove it.

## 6. Changes to This Policy

Updates to this Privacy Policy will be published in `PRIVACY.md` with a new Policy Version and Effective Date. Material changes will re-prompt acceptance in the application.
