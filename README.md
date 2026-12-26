# Ferry

Files, SSH terminal, live logs, and server monitoring in one lightweight desktop app for Windows, Linux, and macOS, over a single SSH connection.

Ferry is a local-first SSH/SFTP desktop workspace built with Neutralinojs (`WebView2` / `WebKitGTK` / `WKWebView`), a Node.js v24 sidecar, and Vue 3. SSH/SFTP only, with no FTP/FTPS/SCP.

**Website:** [www.ferryssh.com](https://www.ferryssh.com), **Install:** [Microsoft Store](https://apps.microsoft.com/detail/9PJPWK568P53) or [GitHub Releases](https://github.com/ThienNg65/ferry-release/releases/latest)

![Ferry workspace demo](public/demo.gif)

## Features

- **1-Click Migration:** Import existing saved sessions from **WinSCP**, **PuTTY**, **FileZilla** (`sitemanager.xml`), **MobaXterm** (`.mxtsessions`), **Termius** (CSV), and **`~/.ssh/config`** (passwords are never imported), or export saved sites to standard OpenSSH config.
- **Dual-Pane SFTP, Diff & Editor:** Side-by-side local/remote file browser with OS drag-and-drop, `Ctrl+C`/`Ctrl+V` file copy/paste, quick search (`Ctrl+F`), one-way folder sync with preview, local vs. remote text diff viewer, multi-tab remote code editor with DevOps linting, Copy Path submenu with site Web URL mapping, per-connection [File Visibility Filters](docs/file-visibility-filters.md), archive compress/extract, bandwidth caps, and retry queue.
- **Integrated SSH Terminal & Port Forwarding:** GPU-accelerated `@xterm/xterm` terminal and per-host SSH port forwarding (`-L`/`-R` tunnels) embedded alongside your files on the same server tab.
- **Live Remote Log Tailing (`tail -F`):** Follow server logs as they are written with level filtering, keyword highlighting, and search.
- **Built-In Server Resource Monitor:** Track live CPU, memory, load averages, disk usage, and top processes over the same SSH connection, plus an Activity dock tab for long-running operations.
- **Ferry Companion (Optional):** Built-in workspace assistant with What's New, guided tour, local shell snippets, plain-English command cards, log/spike diagnostics, and optional BYO Google Gemini AI.
- **SSH & Local-First Privacy:** Supports passwords, SSH keys, SSH agents, opt-in per-site SSH agent forwarding, jump hosts (bastions), SOCKS/HTTP proxies, trust-on-first-use host-key verification, and real 2FA/keyboard-interactive prompts. Zero telemetry, zero mandatory cloud accounts, and local OS encryption (Windows DPAPI, Linux `libsecret`, macOS Keychain).
- **Workspace:** Browser-style multi-session tabs, color-coded environments, directory bookmarks, command palette (`Ctrl+K` / `Cmd+K`), and light/dark themes.

## Screenshots

**Dual-pane file browser:** local and remote side by side, with sort, multi-select, and per-file permissions.

![Dual-pane file browser](public/files.jpg)

**One-way folder sync:** mirror a local folder to (or from) a remote one.

![Sync folders dialog](public/sync.jpg)

**Built-in resource monitor:** live CPU, memory, disk usage, and a top-processes table for the connected server.

![Resource monitor](public/monitor.jpg)

| **Flexible connections:** password, private key, or SSH agent auth, with jump-host and proxy support. | **Customizable:** accent color, transfer bandwidth cap, and default proxy settings. |
|---|---|
| ![Add site dialog](public/connection.jpg) | ![Settings dialog](public/settings.jpg) |

## Installation

Install Ferry through any official channel for your OS:

### Windows (Windows 10 / 11 x64)

1. **Microsoft Store (Recommended):** [Microsoft Store listing](https://apps.microsoft.com/detail/9PJPWK568P53) (`ms-windows-store://pdp/?productid=9PJPWK568P53`) for a 1-click signed MSIX install with no Windows SmartScreen warning and automatic Store updates.
2. **WinGet:**
   ```powershell
   winget install --id ThienNg65.Ferry -e
   ```
3. **GitHub Releases (`Ferry-Setup-*.exe` or `Ferry-Portable-*-win-x64.zip`):** Download the NSIS installer or portable archive from [Ferry releases](https://github.com/ThienNg65/ferry-release/releases/latest).
   - Direct `.exe` installers are currently **unsigned**, so Windows SmartScreen may warn on first run (`More info` then `Run anyway`). Prefer the Microsoft Store build for a signed install.

### Linux (x64 & ARM64)

- **Debian / Ubuntu (`.deb`):** `ferry_*_amd64.deb` / `ferry_*_arm64.deb` from [Ferry releases](https://github.com/ThienNg65/ferry-release/releases/latest)
- **Fedora / RHEL (`.rpm`):** `ferry-*-1.x86_64.rpm` / `ferry-*-1.aarch64.rpm` from [Ferry releases](https://github.com/ThienNg65/ferry-release/releases/latest)
- **Portable Archive (`.tar.gz`):** `Ferry-*-linux-x64.tar.gz` / `Ferry-*-linux-arm64.tar.gz` with Ed25519-signed auto-updates and `SHA256SUMS-linux-*.txt`

### macOS 13.5+ (Beta, Unsigned)

1. **Terminal Install (Recommended, skips browser Gatekeeper prompt):**
   ```sh
   curl -fsSL https://www.ferryssh.com/install.sh | sh
   ```
   Verifies SHA-256 against `SHA256SUMS-macos.txt` and installs `/Applications/Ferry.app` (or `~/Applications/Ferry.app`).
2. **Direct DMG (`Ferry-*-arm64.dmg` / `Ferry-*-x86_64.dmg`):** Download from [Ferry releases](https://github.com/ThienNg65/ferry-release/releases/latest). For browser downloads of unsigned Beta builds, run `xattr -dr com.apple.quarantine /Applications/Ferry.app` or allow it in **System Settings > Privacy & Security > Open Anyway**.

## Plans

Ferry's **Free** plan allows personal and commercial use with core SFTP, SSH terminal, folder sync, live log tailing, server monitoring, and 5 built-in Companion AI chats/day. **Ferry Pro** (7-day in-app trial, monthly, yearly, or one-time Lifetime on [www.ferryssh.com](https://www.ferryssh.com/pricing)) unlocks unlimited saved sites, tabs, live logs, Pro themes/custom layout, and 75 built-in AI chats/day (unlimited with a BYO Google Gemini API key).

## Development

Requires Node.js >=24.15.0.

```bash
npm install --registry=https://registry.npmjs.org
npm run dev              # build renderer + sidecar and launch Neutralinojs shell
npm run typecheck        # vue-tsc + tsc --noEmit
npm run build            # build renderer (out/renderer/) and sidecar (out/sidecar/index.cjs)
npm run package          # build + package Neutralino portable zip, NSIS installer, latest.yml
npm run package:msix     # build + package Microsoft Store MSIX
npm run pack:macos       # package macOS .app / .dmg
npm run smoke:neutralino # packaged NSIS upgrade & live SSH/SFTP/PTY/Tail smoke test
npm run smoke:sidecar    # sidecar-only smoke test (Linux needs FERRY_ALLOW_INSECURE_KEYFILE=1)
npm run smoke:macos      # packaged macOS smoke test
npm test                 # vitest run (single pass)
```

See [CLAUDE.md](CLAUDE.md), [AGENTS.md](AGENTS.md), [DESIGN.md](DESIGN.md), and [.claude/PROJECT_MAP.md](.claude/PROJECT_MAP.md) for architecture, design-system guardrails, and development conventions.

## Releasing

- **CI (`.github/workflows/ci.yml`):** Runs on non-draft PRs. Linux `checks` runs `typecheck`, `test`, `build`, and `npm run smoke:sidecar`. Windows `verify` and macOS jobs are path-gated (or triggered via `ci:full` / `ci:macos` labels).
- **Releases (`.github/workflows/release.yml`):** Google `release-please` maintains an accumulating Release PR on `main` (`chore: release X.Y.Z`) updating `package.json`, `VERSION`, and `CHANGELOG.md`. Merging it tags the release, runs the full `publish-assets` gate, and publishes installers and update metadata to `ThienNg65/ferry-release` (and supports manual `workflow_dispatch` recovery for an existing `ferry-vX.Y.Z` tag).
- See [the CI/CD & release runbook](docs/ci-cd-release-workflow.md) for the full pipeline breakdown.

Microsoft Store builds are signed by the Store; direct GitHub Windows `.exe` and macOS Beta `.dmg` installers currently ship unsigned.

## Sponsor

If you find Ferry useful and would like to support its development, you can sponsor on [GitHub Sponsors](https://github.com/sponsors/ThienNg65).

## Legal, Privacy & Licenses

- **License:** Proprietary ([LICENSE](LICENSE), governed by [TERMS.md](TERMS.md)). Third-party notices in [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt)
- **Privacy Policy:** [PRIVACY.md](PRIVACY.md) (local-first; zero telemetry, cookies, analytics, or AI training)
- **Terms of Service:** [TERMS.md](TERMS.md)
- **Maintainer Contact:** The Ferry Team at [support@ferryssh.com](mailto:support@ferryssh.com), [GitHub Issues](https://github.com/ThienNg65/ferry-release/issues), or [GitHub Security Advisories](https://github.com/ThienNg65/ferry-release/security/advisories/new)
