# Ferry Phase 1 Pricing & Feature Matrix (`ferry-website` Reference)

**Date:** 2026-12-04  
**Status:** Canonical Phase 1 Reference (mirrored in [pricing-feature-matrix.json](./pricing-feature-matrix.json))  
**Tiers Covered:** Free (\$0), Pro Personal (\$29 one-time, PPP ~\$14.50), Pro Commercial (\$59/seat one-time)

## Tiers Overview

| Tier | Price | PPP | Billing | Devices | Updates |
|---|---|---|---|---|---|
| **Free** | \$0 | None (free globally) | Free forever, no account required | Unlimited | All updates |
| **Pro Personal** | \$29 USD | ~\$14.50 USD (Paddle `unit_price_overrides`) | One-time purchase, individual-owned, usable at work | 3 devices | 1 year of updates included |
| **Pro Commercial** | \$59 USD/seat | Flat globally | One-time purchase per seat, company-owned, reassignable seats + VAT invoice | 3 devices per seat | 1 year of updates + VAT invoice |

## Complete Categorized Feature Matrix

| Category | Feature | Free (\$0) | Pro Personal (\$29 one-time, PPP ~\$14.50) | Pro Commercial (\$59/seat one-time) |
|---|---|---|---|---|
| **Connections & Workspace** | Saved sites | Up to 3 (existing >3 never locked) | Unlimited | Unlimited |
| | Simultaneous session tabs | Up to 2 | Unlimited | Unlimited |
| | Quick Connect & browser-style tabs | Included | Included | Included |
| | Multi-hop SSH jump hosts (Bastions) | Saved configs keep working | Create & edit unlimited chains | Create & edit unlimited chains |
| | SOCKS5 & HTTP CONNECT proxy profiles | Saved configs keep working | Custom & default proxy profiles | Custom & default proxy profiles |
| | SSH Port Forwarding (Local & Remote Tunnels) | Saved rules viewable & editable; starting tunnels needs Pro (14-day trial) | Unlimited tunnels | Unlimited tunnels |
| | WinSCP, PuTTY & `~/.ssh/config` 1-click import | Imports that fit in your 3 free site slots | Unlimited | Unlimited |
| | Site groups, search, duplicate & vault export/import | Included (duplicate & import within 3 free site slots) | Included | Included |
| | Ed25519 SSH key generator, SSH Agent & 2FA/KBI | Included | Included | Included |
| **File Management & Transfers** | Dual-pane SFTP browser & OS drag-and-drop | Included | Included | Included |
| | Recursive transfer queue, retry & bandwidth cap | Included | Included | Included |
| | Built-in CodeMirror editor & external editor sync | Included | Included | Included |
| | File preview, rename, chmod permissions & symlinks | Included | Included | Included |
| | Archive Compress (.zip) & remote Extract Here | Included | Included | Included |
| | Directory bookmarks & searchable transfer history | Included | Included | Included |
| | One-way Folder Sync (preview, diff & mirror) | Not included (14-day trial) | Included | Included |
| | File visibility filters (custom hide patterns) | Saved filters keep working | Create & edit filters | Create & edit filters |
| **Terminal, Logs & Monitoring** | GPU-accelerated interactive SSH Terminal (`xterm.js`) | Included | Included | Included |
| | Live Remote Log Tailing (`tail -F`, level filter & search) | Up to 3 concurrent logs | Unlimited concurrent logs | Unlimited concurrent logs |
| | Live Remote Resource Monitor (CPU, RAM, disk, top processes, spike diagnostics) | CPU, RAM & Storage summary (30s refresh) | Live 1s-10s refresh, top processes & spike diagnostics | Live 1s-10s refresh, top processes & spike diagnostics |
| **Ferry Companion & Productivity** | What's New, Guided Tour & privacy-redacted Bug Report | Included | Included | Included |
| | Local shell Snippets, Command History & Pre-Flight Guardrails | Included | Included | Included |
| | Companion AI Chat, Quick Command, Explain Log & Diagnose Spike (BYO Gemini key; each counts as one chat, failed requests are not counted) | 10 AI chats / day | Unlimited AI chats | Unlimited AI chats |
| | Command Palette (`Ctrl+K`), Workbench/Classic/Glass UI & Accent Themes | Included | Included | Included |
| **Security, Privacy & Licensing** | Local-first Windows DPAPI credential encryption & zero telemetry | Included | Included | Included |
| | Trust-on-first-use (TOFU) host-key verification | Included | Included | Included |
| | Commercial / work usage | Allowed anywhere, including at work | Individual-owned, usable at work | Company-owned, reassignable seats |
| | Device activations | Unlimited | 3 devices | 3 devices per seat |
| | Offline execution & corporate proxy offline token | Offline forever | 100% offline after activation | 100% offline after activation |
| | Updates & billing | All updates | 1 year of updates included | 1 year of updates + VAT invoice |

## Footnotes & Planned for Phase 2

1. **Zero-hostage guarantee:** Existing >3 saved sites, saved jump-host/proxy configs, saved tunnel rules, and saved file visibility filters remain viewable, editable (non-Pro fields), deletable, and exportable on Free. SSH connect is never blocked.
2. **Planned for Phase 2 (not an active tier):** Synced Command Snippets & Saved Workflows for Year-2 renewal (local Snippets stay Free), optional E2EE Cloud Sync & Team Shared Vaults (\$5-\$8/mo add-on), and macOS/Linux paid builds.
