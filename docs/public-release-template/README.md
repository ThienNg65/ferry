# Ferry

**Files, terminal, live logs, and server monitoring in one lightweight desktop app for Windows, Linux, and macOS, over a single SSH connection.**

Ferry is a local-first SSH/SFTP desktop workspace for developers, sysadmins, and DevOps engineers. Instead of separate WinSCP, PuTTY, log tail, and monitoring windows, you connect once and manage remote files, run commands, watch live logs, and inspect server health side by side.

> **Website:** [www.ferryssh.com](https://www.ferryssh.com) · **Install from:** [Microsoft Store](https://apps.microsoft.com/detail/9PJPWK568P53) · [GitHub Releases](../../releases/latest)

![Ferry workspace demo](assets/demo.gif)

## Features

- **1-Click Migration:** Import existing saved sessions from **WinSCP**, **PuTTY**, **FileZilla** (`sitemanager.xml`), **MobaXterm** (`.mxtsessions`), **Termius** (CSV), and **`~/.ssh/config`** (passwords are never imported), or export saved sites to standard OpenSSH config.
- **Dual-Pane SFTP, Diff & Editor:** Side-by-side local/remote file browser with OS drag-and-drop, `Ctrl+C`/`Ctrl+V` file copy/paste, one-way folder sync with preview, local vs. remote text diff viewer, multi-tab remote code editor with DevOps linting, Copy Path submenu with site Web URL mapping, per-connection file visibility filters, archive compress/extract, bandwidth caps, and retry queue.
- **Integrated SSH Terminal & Port Forwarding:** GPU-accelerated `@xterm/xterm` terminal and per-host SSH port forwarding (`-L`/`-R` tunnels) embedded alongside your files on the same server tab.
- **Live Remote Log Tailing (`tail -F`):** Follow server logs as they are written with level filtering, keyword highlighting, and search.
- **Built-In Server Resource Monitor:** Track live CPU, memory, load averages, disk usage, and top processes over the same SSH connection.
- **Ferry Companion (Optional):** Built-in workspace assistant with What's New, guided tour, local shell snippets, plain-English command cards, log/spike diagnostics, and optional BYO Google Gemini AI.
- **SSH & Local-First Privacy:** Supports passwords, SSH keys, SSH agents, jump hosts (bastions), SOCKS/HTTP proxies, trust-on-first-use host-key verification, and real 2FA/keyboard-interactive prompts. Zero telemetry, zero mandatory cloud accounts, and local OS encryption (Windows DPAPI, Linux `libsecret`, macOS Keychain).
- **Workspace:** Browser-style multi-session tabs, colour-coded environments, directory bookmarks, command palette (`Ctrl+K` / `Cmd+K`), and light/dark mode.

## Screenshots

![Ferry file browser](assets/files.jpg)

![Folder synchronization](assets/sync.jpg)

![Resource monitor](assets/monitor.jpg)

| Connection settings | Appearance settings |
|---|---|
| ![Connections](assets/connection.jpg) | ![Appearance](assets/settings.jpg) |

## Download & Install

Pick the installation channel for your OS:

### Windows (Windows 10 / 11 x64)

1. **Microsoft Store (Recommended):** [Get Ferry from Microsoft Store](https://apps.microsoft.com/detail/9PJPWK568P53) (or open directly via [`ms-windows-store://pdp/?productid=9PJPWK568P53`](ms-windows-store://pdp/?productid=9PJPWK568P53))
   - 1-click Store-trusted install with **no Windows SmartScreen warning** and automatic Store updates.
2. **WinGet:**
   ```powershell
   winget install --id ThienNg65.Ferry -e
   ```
3. **Direct Windows Installer (`Ferry-Setup-*.exe`):** [Download from GitHub Releases](../../releases/latest)
   - NSIS installer with built-in automatic updates from this repository.
   - *Note:* The direct `.exe` installer is currently unsigned, so Windows SmartScreen may ask you to confirm (`More info` → `Run anyway`) on first run. Prefer the Microsoft Store build if you want a signed install.
4. **Portable ZIP (`Ferry-Portable-*-win-x64.zip`):** [Download from GitHub Releases](../../releases/latest)
   - Zero-install archive for jump boxes, restricted workstations, or USB drives.

### Linux (x64 & ARM64)

- **Debian / Ubuntu (`.deb`):** `ferry_*_amd64.deb` / `ferry_*_arm64.deb` under [GitHub Releases](../../releases/latest)
- **Fedora / RHEL (`.rpm`):** `ferry-*-1.x86_64.rpm` / `ferry-*-1.aarch64.rpm` under [GitHub Releases](../../releases/latest)
- **Portable Archive (`.tar.gz`):** `Ferry-*-linux-x64.tar.gz` / `Ferry-*-linux-arm64.tar.gz` (Ed25519-signed auto-updates, `SHA256SUMS-linux-*.txt`)

### macOS 13.5+ (Beta · Unsigned)

1. **Terminal Install (Recommended — skips browser Gatekeeper prompt):**
   ```sh
   curl -fsSL https://www.ferryssh.com/install.sh | sh
   ```
   Verifies SHA-256 against `SHA256SUMS-macos.txt` and installs `/Applications/Ferry.app` (or `~/Applications/Ferry.app`).
2. **Direct DMG (`Ferry-*-arm64.dmg` / `Ferry-*-x86_64.dmg`):** [Download from GitHub Releases](../../releases/latest)
   - Browser downloads of unsigned Beta `.dmg` builds trigger Gatekeeper. After dragging `Ferry.app` to Applications, run `xattr -dr com.apple.quarantine /Applications/Ferry.app` or use **System Settings → Privacy & Security → Open Anyway**.

<details>
<summary>Upgrading from legacy versions (v0.18.0 or earlier)</summary>

Updates are delivered through this repository's GitHub Releases (`ThienNg65/ferry-release`). Existing users of `v0.18.0` or earlier should install the latest release from [GitHub Releases](../../releases/latest) or the [Microsoft Store](https://apps.microsoft.com/detail/9PJPWK568P53) so future update checks point to `ferry-release`.

</details>

## Plans

Ferry's **Free** plan may be used for personal or commercial work with core SFTP, SSH terminal, folder sync, live log tailing, and server monitoring. **Ferry Pro** (available with a 7-day trial on [www.ferryssh.com](https://www.ferryssh.com)) unlocks unlimited saved sites, simultaneous tabs, concurrent live logs, layout/editor customization, and unlimited BYO Google Gemini AI chats.

## Support

Use [GitHub Issues](../../issues) for bugs and feature requests. Do not include passwords, private keys, or sensitive server details in issue reports.

For release notifications, follow [GitHub Discussions](../../discussions), subscribe to the [Releases Atom feed](../../releases.atom), or click **Watch** -> **Custom** -> **Releases** on this repository.

## Sponsor

If you find Ferry useful and would like to support its development, you can sponsor me on [GitHub Sponsors](https://github.com/sponsors/ThienNg65).

## License

See [LICENSE](LICENSE). Historical source releases were distributed under the MIT License; downloading an installer does not change rights already granted to earlier source releases.

---
Built and maintained by [ThienNg65](https://github.com/ThienNg65).
