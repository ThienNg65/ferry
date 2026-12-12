# Mac App Store submission kit

Ready-to-paste App Store Connect content for the Mac App Store listing (#214, #216). Everything here
can be prepared without the Apple Developer account. Paste it in once the app record for `js.ferry.app`
exists. Facts are checked against `main` as of 2026-12-05; re-check the **Before you paste** list if
much has changed since.

## Before you paste: blockers and decisions

1. **Paid unlocks must use In-App Purchase.** PR #347 (freemium licensing) sells Pro through Paddle
   and verifies license keys in the app. On the Mac App Store, unlocking features with a payment made
   outside Apple's In-App Purchase is rejected under App Review Guideline 3.1.1. The store build needs
   one of these before it is submitted:
   - Pro sold through In-App Purchase (StoreKit) in the store build;
   - the store build fully unlocked, or free tier only, with no license entry, upgrade prompts, or
     links to buy elsewhere.

   This kit assumes the state of `main` today: no licensing. If #347 lands first, the App Privacy
   answers below change too (see [App Privacy](#app-privacy)).
2. **Privacy policy URL.** `https://www.ferryssh.com/privacy` shows Policy Version 1 (2026-11-26) and
   does not mention macOS. `PRIVACY.md` in this repo is version 1.2 and covers the Mac App Store build
   (sandbox container, Keychain, no update checks). Publish 1.2 or later on the website before
   submitting; Apple's reviewers compare the policy with the app.
3. **Support URL.** `https://www.ferryssh.com/support` returns 404, and this repository is private, so
   its Issues page is not public. Either add a support page to the website or use the public
   `ferry-release` Issues page (below).
4. **Reviewer test server.** App Review needs an SSH/SFTP server it can log in to. The account owner
   has to provide one (host, port, username, password) with a few sample files and a log being written
   to. The host and port go in the review notes and the username and password in App Store Connect's
   sign-in fields; keep all of them out of this repository.
5. **Companion AI.** It is off by default and only sends data after the user picks a provider. The
   store build offers only **Google Gemini (BYO key)**. **Ferry Pro Managed AI** is left out, because
   its access token is bought outside In-App Purchase (item 1): the sidecar drops it from the
   provider list and rejects it, and a Ferry Pro choice saved elsewhere reads as off (its key is
   kept). Offering it again in the store build needs an In-App Purchase for the token.

## App information

| Field | Value | Limit |
| --- | --- | --- |
| Name | `Ferry: SSH, SFTP & Terminal` | 30 characters (27) |
| Subtitle | `Files, terminal and logs` | 30 characters (24) |
| Bundle ID | `js.ferry.app` | |
| SKU | `ferry-macos` | |
| Primary category | Developer Tools | |
| Secondary category | Utilities | |
| Copyright | `2026 The Ferry Team` | |
| Price | Free (see blocker 1 before adding any paid tier) | |
| Availability | macOS 13.5 or later, Apple silicon and Intel (universal) | |

The name must be unique on the App Store. If it is taken, `Ferry SSH & SFTP Client` (23) is the
fallback.

## URLs

| Field | Value |
| --- | --- |
| Privacy Policy URL (required) | `https://www.ferryssh.com/privacy` (after updating it, blocker 2) |
| Support URL (required) | `https://www.ferryssh.com/support` once it exists, otherwise `https://github.com/ThienNg65/ferry-release/issues` |
| Marketing URL (optional) | `https://www.ferryssh.com` |

## Promotional text

170 characters at most; can be changed without a new build.

```text
Browse servers side by side, open a terminal in the same tab, follow logs live and watch CPU and memory, all over one SSH connection. No account, no telemetry.
```

## Description

4,000 characters at most. Written for the sandboxed Mac build: it does not claim WinSCP or PuTTY
import, SSH agent support, or automatic `~/.ssh` scanning, none of which apply on the Mac App Store.

```text
Ferry is a fast, local-first SSH and SFTP workspace for developers, sysadmins and DevOps engineers who work with Linux servers every day. Browse files, run commands, follow logs and watch server health from one tab, over one SSH connection.

DUAL-PANE SFTP
Browse your Mac and the server side by side. Drag files between panes or in from Finder, queue transfers with retries and an optional bandwidth cap, and sync a folder one way with a preview of every change first.

SSH TERMINAL IN THE SAME TAB
Open an interactive terminal next to your files. No separate terminal window, no second login.

LIVE LOG TAIL
Follow remote logs as they are written, with level filters, keyword highlighting and search.

SERVER MONITOR
See CPU, memory, load, disk usage and the busiest processes on Linux servers, with nothing to install on the server.

EDIT AND ARCHIVE ON THE SERVER
Edit remote configuration files in the built-in code editor, preview files, and compress or extract archives where they are.

CONNECTIONS THAT FIT REAL INFRASTRUCTURE
Sign in with a password or a private key, connect through jump hosts and SOCKS or HTTP proxies, and answer real two-factor prompts. Host keys are verified on first use. Several servers can be open at once, each in its own tab. Import your saved hosts from an ssh config file you choose.

PRIVATE BY DESIGN
No account, no telemetry, no analytics, no ads. Your sites stay on your Mac, and saved passwords and key passphrases are encrypted with a key kept in your macOS Keychain. Ferry runs in the App Sandbox: it only reaches the folders and key files you choose, and remembers them for next time.

Light and dark themes, accent colours and a command palette are included.
```

## Keywords

100 bytes, comma-separated, no spaces needed after commas. The name and subtitle are already indexed,
so these avoid repeating `ssh`, `sftp`, `terminal`, `files` and `logs`.

```text
server,client,remote,linux,devops,sysadmin,transfer,upload,monitor,tail,scp,bastion,admin,deploy
```

Apple does not allow other apps' names in keywords, so `putty` and `winscp` are left out.

## Screenshots

Mac screenshots must be 16:10, one of 1280×800, 1440×900, 2560×1600 or 2880×1800, with up to ten per
localization. They must show the Mac app itself. The existing `docs/marketing/store-screenshots` are
Windows captures, so take new ones from the sandboxed ad-hoc build (`npm run pack:macos`) connected to
a demo server. Suggested order:

1. Dual-pane files with a transfer in progress
2. Terminal next to the file panes
3. Live log tail with a filter applied
4. Server monitor
5. Code editor on a remote config file
6. Site list with tabs for several servers

Do not show real hostnames, usernames or IP addresses.

## Age rating

Answer **None** to every content question and **No** to unrestricted web access, gambling and
contests. Ferry only connects to servers the user configures. Expected rating: 4+.

## App Privacy

Answers for `main` today (Companion AI off by default, no licensing, no update checks in the store
build).

**Do you or your third-party partners collect data from this app?** No → **Data Not Collected**.

Why this holds, against `PRIVACY.md` and the code:

- No analytics, crash reporting, advertising or tracking SDKs. The UI runs under a `default-src 'self'`
  Content Security Policy.
- Sites, history, host keys, bookmarks and settings are stored only in the app's sandbox container.
  Saved secrets are encrypted with a master key kept in the macOS Keychain.
- SSH and SFTP traffic goes straight to the servers the user configures; the developer never receives
  it.
- The store build does not check GitHub for updates (`UpdateState.managedBy` disables the updater).
- Companion AI is off by default. With **Google Gemini (BYO key)** the user's own key sends a redacted
  prompt from the Mac directly to Google, and nothing reaches the developer. **Ferry Pro Managed AI**
  is not offered in the store build.

Answers change if any of these become true; re-answer before submitting:

| Change | Effect on App Privacy |
| --- | --- |
| **Ferry Pro Managed AI** is offered in the store build again and its proxy keeps or logs prompts | Collected: **User Content** (other user content), linked to the user if the access token identifies them, purpose **App Functionality** |
| PR #347 licensing ships in the store build | Collected at least: **Identifiers** (device ID bound to the license) and **Purchases**, linked to the user, purpose **App Functionality**; email too if keys are emailed |
| Any crash reporting or analytics is added | **Diagnostics** or **Usage Data**, per the SDK |

Ferry never uses data for tracking, so **Used to track you** stays **No** in every case.

## Export compliance

`build/mas/Info.plist.template` sets `ITSAppUsesNonExemptEncryption` to `false`, so App Store Connect
does not ask the export questions on each build. The basis: Ferry uses only standard algorithms (SSH,
TLS), for authentication and to protect the user's own connections, and implements no proprietary or
non-standard cryptography. That is exempt from US export documentation.

**France is the exception.** Ferry's SSH encryption does not come from Apple's operating system: it
comes from the OpenSSL in the bundled Node.js runtime and the `ssh2` library. Apple requires a French
encryption declaration for an app that uses standard algorithms not provided by the operating system,
if the app is available in France. Choose one before submitting:

- **Remove France** from the app's availability. Nothing in the build changes: `false` stays
  correct.
- **Keep France.** File the declaration with ANSSI and upload it in App Store Connect (App
  Information > App Encryption Documentation). Once Apple approves it, App Store Connect gives an
  export compliance code. Then, in one PR, change the build to declare it:
  - in `build/mas/Info.plist.template`, set `ITSAppUsesNonExemptEncryption` to `<true/>` and add
    `<key>ITSEncryptionExportComplianceCode</key><string>…</string>` with that code;
  - in `scripts/smoke-macos-package.mjs`, change the encryption check to expect `true` and the code.

  Do not set `true` before the code exists: every uploaded build would then wait on the export
  compliance questions in App Store Connect.

If Apple's questionnaire appears, answer that the app uses encryption, and that it uses standard
algorithms instead of, or in addition to, the encryption in Apple's operating system. Revisit this if custom cryptography is
ever added; Ed25519 license verification (PR #347) is a standard algorithm and does not change the
answer.

## App Review notes

Paste into **App Review Information > Notes**. The **Sign-in information** section only has username
and password fields, so put the server's username and password there and fill in the host and port in
the notes below.

```text
Ferry is an SSH and SFTP client. To try it, connect to our test server:

Host: <test server host>
Port: <test server port>
Username and password: in the sign-in information

1. Click "Add site", enter the host and port above and the username and password from the sign-in information, and click "Save & Connect".
2. Accept the server's host key when asked. Ferry verifies host keys on first use.
3. The left pane shows folders on this Mac; the right pane shows the server. Drag a file between them to transfer it.
4. In the bottom dock, open Terminal for a shell on the server and Monitor for CPU and memory. To follow a log, go to /var/log on the server, right-click demo.log and choose "Tail this file live"; it appears in the Log Tail dock.

App Sandbox: Ferry only reads or writes local folders and key files the user selects in a standard open dialog (com.apple.security.files.user-selected.read-write) and keeps access with security-scoped bookmarks (com.apple.security.files.bookmarks.app-scope). It can also save downloads to the Downloads folder (com.apple.security.files.downloads.read-write). It never scans the disk or ~/.ssh. To use a private key, choose the key file in the site form. The only network entitlement is outgoing connections (com.apple.security.network.client), to the servers the user configures.

The bundled Node.js runtime (Contents/Resources/node) runs Ferry's SSH engine as a child process. It is signed with the inherit entitlement and runs in the same sandbox.

Updates come only from the Mac App Store; the app's own update checks are turned off in this build.

Ferry has no account and no in-app purchases, and the developer collects no data.
```

Before pasting, check that the labels in steps 1–4 ("Add site", "Save & Connect", the Terminal, Monitor and Log Tail docks, "Tail this file live") still match the build, that
`/var/log/demo.log` exists on the test server, and that the last line still holds. Check its two claims separately:

- **No in-app purchases:** false as soon as the build sells anything, including Pro through StoreKit
  (blocker 1), even if no data is collected. Then name each in-app purchase and say where the
  reviewer finds it. Apple reviews purchases as part of the app, so each one must be visible and
  buyable in the sandbox during review, and submitted together with the version. Unlocking Pro for
  the reviewer does not replace that.
- **The developer collects no data:** true only while the App Privacy answer is **Data Not
  Collected**. If licensing (blocker 1) or Companion AI (blocker 5) adds a collected data type,
  rewrite it to match the App Privacy answers.

## What's New (first release)

```text
Ferry is now on the Mac App Store.
```
