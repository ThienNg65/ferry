# Terms of Service for Ferry

**Effective Date:** 2026-12-04  
**Terms Version:** 1.3  
**Maintainer:** The Ferry Team  
**Contact:** [support@ferryssh.com](mailto:support@ferryssh.com), [GitHub Issues](https://github.com/ThienNg65/ferry-release/issues), [GitHub Security Advisories](https://github.com/ThienNg65/ferry-release/security/advisories/new)

By downloading, installing, or using **Ferry**, you agree to these Terms of Service.

## 1. License Grant & Tiers

Ferry is proprietary software owned by **The Ferry Team**. Subject to your compliance with these Terms, The Ferry Team grants you a personal, non-exclusive, non-transferable, revocable license to install and use Ferry under the **Free**, **Pro** (Monthly or Yearly subscription), or **Pro Lifetime** (One-Time Purchase) plan. You may not redistribute, resell, rent, sublicense, or remove or bypass license checks or technical limitations in Ferry. Releases of Ferry up to and including v1.9.1 were published under the MIT License; that license remains in effect for those versions only.

All local SSH/SFTP features, local Companion snippets, offline diagnostics, and Bring-Your-Own-Key (BYO) Google Gemini API integration (up to 3 AI chats/day on Free, unlimited on Pro) work locally without creating an account. If a legacy Ferry Pro Managed AI proxy setting was previously configured, prompts redacted locally are sent only to that configured endpoint. When you configure a third-party AI provider (such as Google AI Studio / Gemini API) with your own API key, your use of that API is governed by the respective provider's terms. Third-party open-source components bundled with Ferry remain subject to their respective licenses, listed in [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt).

### Ferry Pro licensing, plans & ownership

- **Free ($0):** may be used anywhere, including at work, with up to 4 saved sites, 2 simultaneous session tabs, 1 active live log, and 3 Companion AI chats per day. Saved tunnel rules remain viewable and editable, and full SFTP, the SSH Terminal, Modern Glass UI, Light/Dark mode, and the first 3 accent presets are included. Proxy profiles, jump hosts, port forwarding, folder sync, file visibility filters, live Resource Monitor refresh (1s-10s) and process details, Pro customization (custom accent colors beyond the first 3 presets, custom workspace layout, Pro terminal/editor themes, custom fonts, >5k scrollback, and power editor code customization), and more than 1 active live log, 4 saved sites, 2 session tabs, or 3 daily Companion AI chats require Pro. The Mac App Store build includes all features and has no licensing.
- **Ferry Pro (Monthly or Yearly subscription):** includes a 7-day free trial (cancel anytime before day 7 via https://www.ferryssh.com/account and pay nothing), all updates while subscribed, and activation on up to 3 devices.
- **Ferry Pro Lifetime (One-Time Purchase):** single payment, all future app updates included, works 100% offline after activation, and activation on up to 3 devices.
- **Trials, refunds and revocation:** the 7-day trial is available once per person and device. Purchases can be refunded within 7 calendar days through Paddle; where applicable consumer law or Paddle's Buyer Terms provide additional statutory rights, Paddle handles those requests accordingly; a fully refunded or charged-back key is revoked for new activations, and an activated device returns to Free the next time Ferry starts with a connection to the license service. Offline devices keep working until then.
- **Your data stays yours:** if a trial ends or Pro lapses, you keep access to everything you saved. You can still view, connect to, edit, delete and export your sites.
- **Payments:** handled by Paddle as merchant of record; Paddle's terms apply to the purchase.

## 2. Acceptable & Lawful Use

You are solely responsible for how you use Ferry and for all data you transfer or modify using it. You agree to:
- Connect only to servers, networks, and files you own or have explicit authorization to access.
- Comply with all applicable local, national, and international laws and regulations.
- Verify SSH host-key fingerprints on first connection and whenever a host-key mismatch warning appears.

## 3. Security & Unsigned Installer Notice

Ferry stores site credentials locally, encrypted with a master key protected by Windows DPAPI on Windows or the macOS Keychain on macOS, but no local storage mechanism can protect against a compromised host OS or user account. Additionally, until code-signing is enabled, Windows SmartScreen may warn on unsigned installers (builds from the Mac App Store and Microsoft Store are signed by their stores); always verify downloads come from the official [Ferry Releases](https://github.com/ThienNg65/ferry-release/releases) repository.

## 4. Disclaimer of Warranties & Limitation of Liability

To the maximum extent permitted by applicable law:
- **Ferry is provided "AS IS", without warranty of any kind**, express or implied, including but not limited to merchantability, fitness for a particular purpose, uptime, or non-infringement.
- In no event shall the authors or copyright holders be liable for any claim, damages, data loss, or other liability arising from your use of Ferry, including file transfers, remote edits, deletions, or directory synchronization. Always maintain backups of critical files.

## 5. Copyright & Contact

If you have copyright, licensing, or legal questions regarding Ferry, please contact The Ferry Team at [support@ferryssh.com](mailto:support@ferryssh.com), [GitHub Issues](https://github.com/ThienNg65/ferry-release/issues), or [GitHub Security Advisories](https://github.com/ThienNg65/ferry-release/security/advisories/new).
