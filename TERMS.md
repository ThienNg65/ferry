# Terms of Service for Ferry

**Effective Date:** 2026-12-04  
**Terms Version:** 1.3  
**Maintainer:** ThienNg65  
**Contact:** [GitHub Issues](https://github.com/ThienNg65/ferry/issues) · [GitHub Security Advisories](https://github.com/ThienNg65/ferry/security)

By downloading, installing, or using **Ferry**, you agree to these Terms of Service and the [MIT License](LICENSE).

## 1. Open-Source License, Starter Tier & Optional Pro Services

Ferry's desktop client (the **Starter (Free)** tier) is free, open-source software distributed under the **MIT License**, including all local SSH/SFTP features, local Companion snippets, offline diagnostics, and Bring-Your-Own-Key (BYO) Google Gemini API integration. Optional managed services (such as a hosted **Ferry Pro** AI proxy) may be offered separately under their own subscription or service terms; using Ferry does not require a paid tier or account. When you configure a third-party AI provider (such as Google AI Studio / Gemini API) with your own API key, your use of that API is governed by the respective provider's terms. Third-party open-source components bundled with Ferry remain subject to their respective licenses, listed in [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt).

### Ferry Pro licensing, plans & ownership

- **Free ($0):** may be used anywhere, including at work, with up to 3 saved sites and 2 simultaneous session tabs. Full SFTP and the SSH Terminal are included.
- **Ferry Pro Personal:** bought and owned by an individual. The license stays with that person and may be used anywhere, including at work, on up to 3 of their devices (the same ownership model as JetBrains and Sublime individual licenses).
- **Ferry Pro Commercial:** bought and owned by a company, priced per seat, with a VAT invoice. Each seat may be reassigned between staff and includes 3 device activations.
- **Updates:** a Pro license includes one year of updates and keeps working on every version you have installed. A discounted renewal may be offered later.
- **Trials, refunds and revocation:** the 14-day trial is available once per person and device. Purchases can be refunded within 14 days through Paddle; a fully refunded or charged-back key is revoked for new activations. Tokens already activated on a device keep working offline.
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

Consistent with the MIT License:
- **Ferry is provided "AS IS", without warranty of any kind**, express or implied, including but not limited to merchantability, fitness for a particular purpose, uptime, or non-infringement.
- In no event shall the authors or copyright holders be liable for any claim, damages, data loss, or other liability arising from your use of Ferry, including file transfers, remote edits, deletions, or directory synchronization. Always maintain backups of critical files.

## 5. Copyright & Contact

If you have copyright, licensing, or legal questions regarding Ferry, please contact the maintainer via [GitHub Issues](https://github.com/ThienNg65/ferry/issues) or [GitHub Security Advisories](https://github.com/ThienNg65/ferry/security).
