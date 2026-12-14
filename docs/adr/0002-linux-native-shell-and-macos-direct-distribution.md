# ADR-0002: Linux Native WebKitGTK Shell & macOS Direct Distribution Architecture

- **Status:** Accepted (Epic #431)
- **Date:** 2026-12-13
- **Baseline:** `ThienNg65/ferry` `main` (`v1.12.0`)
- **Reference Benchmark:** [libracoder/kiri](https://github.com/libracoder/kiri) (`main`)
- **Related Issues & PRs:** #283, #379, #380, #381, #285, #333, #363, #373, #427, #431

## 1. Executive Summary & Architectural Principles

Ferry is expanding from Windows (Neutralinojs + WebView2 + Node.js 24 LTS sidecar) to first-class **Linux** and **macOS** desktop releases. Rather than shipping short-term wrappers or fragmented distribution hacks, this specification establishes a clean, long-term architecture guided by four non-negotiable constraints:

1. **Unified WebKit + stdio Architecture on Unix:** Both macOS and Linux run thin native WebView shells (`WKWebView` on macOS, `WebKitGTK` on Linux) speaking to the same bundled Node.js 24 LTS sidecar over framed `stdio` JSON-RPC (`src/sidecar/sidecar.ts`) and serving UI assets via a custom `ferry://app` URI scheme.
2. **Full Free & Pro Monetization Parity:** Windows, Linux, and macOS Direct builds all preserve Ferry's **Free + Pro (Paddle + Ed25519)** licensing model without platform-specific paywall removal or store commissions.
3. **Zero Sandbox Friction for SSH/SFTP Workflows:** Developer tools need direct, predictable access to `~/.ssh/config`, identity keys, `$SSH_AUTH_SOCK` (`ssh-agent`, `1Password`, `gpg-agent`), and local dual-pane filesystems. Mac App Store (MAS) distribution is explicitly deferred in favor of **Notarized Direct `.dmg` + Homebrew Cask**.
4. **Production-Grade Packaging & Release Gates:** Adopting proven verification patterns from `libracoder/kiri`: per-architecture artifacts, real container install/remove tests on Linux, and automated code-signing/notarization release gates on macOS.

## 2. Decision 1: Linux Native Shell (`linux/`) vs. Neutralinojs v6

### 2.1 Why Neutralinojs v6 Is Rejected for Production

Although Epic #283 initially proposed Neutralinojs v6 as a fast v1 path, deeper code inspection of Ferry (`main` v1.12.0) and `libracoder/kiri` reveals four structural drawbacks:

- **Architectural Fragmentation:** Ferry already maintains `src/renderer/src/bridge/wkwebviewTransport.ts` and `src/sidecar/sidecar.ts` (stdio + `stdoutGuard.ts`) for macOS. Using Neutralinojs on Linux forces maintaining the local WebSocket extension bridge (`wsExtension.ts`) on Linux when Linux's WebKitGTK natively supports the exact same `webkit.messageHandlers` + custom URI scheme model as macOS `WKWebView`.
- **No Control Over WebKitGTK Lifecycle & Desktop Bugs:** Neutralinojs abstracts away GTK/WebKit internals, preventing Ferry from fixing well-known Linux desktop failure modes directly (Wayland `app_id` mapping, `WebKitWebProcess` crash-loop recovery, fontconfig cache stalls, and strict navigation policy enforcement).
- **SFTP Drag-and-Drop Limitations:** Ferry is a dual-pane SFTP client. Reliable OS-to-WebView file drag-and-drop without triggering WebView navigation requires native GTK drop hooks (mirroring `macos/Sources/Ferry/DropWebView.swift`).
- **Larger Attack Surface:** Neutralinojs opens a localhost WebSocket server and bundles third-party runtime binaries whose release cadence and security fixes are outside Ferry's control.

### 2.2 Stack Selection: GTK 4 + WebKitGTK 6.0 vs. GTK 3 + WebKitGTK 4.1

`webkit2gtk-4.0` (libsoup 2) has been deprecated/removed on modern Fedora and Ubuntu releases. The two viable stacks are:

| Dimension | GTK 4 + WebKitGTK 6.0 (`libwebkitgtk-6.0-4`) | GTK 3 + WebKitGTK 4.1 (`libwebkit2gtk-4.1-0`) |
| --- | --- | --- |
| **Upstream Status** | Active primary GNOME/WebKitGTK ABI | Maintenance-only (GTK 3 frozen) |
| **Target Distro Coverage** | Ubuntu 24.04 LTS / 26.04 LTS, Debian 13 (Trixie), Fedora 40+, Arch, Flathub `org.gnome.Platform` 47-49+ | Same + legacy Ubuntu 22.04 LTS / RHEL 9 (`glibc 2.35`) |
| **Wayland & HiDPI** | Native Wayland-first, crisp fractional scaling | Legacy Wayland backend, blurry fractional scaling edge cases |
| **File Dialogs & Drag-and-Drop** | Native `GtkFileDialog` (XDG Portal-aware) & `GtkDropTarget` | Older GTK 3 dialog & `drag-data-received` APIs |
| **Rust Ecosystem** | `gtk4` + `webkit6` (`0.6.x`, actively maintained) | `gtk` (`0.18`) + `webkit2gtk` (`2.0`, used by `kiri`) |

**Decision:** Target **GTK 4 + WebKitGTK 6.0** (`libwebkitgtk-6.0-4`, `libgtk-4-1`), matching Ferry's Linux baseline (Ubuntu 24.04+, Debian 13+, Fedora, and Flathub `org.gnome.Platform`). Only fall back to GTK 3 + WebKitGTK 4.1 if enterprise Ubuntu 22.04 / RHEL 9 support becomes a hard requirement.

### 2.3 Implementation Language: Rust vs. C

| Criterion | Rust (`gtk4` + `webkit6` + `serde_json`) | C (`gcc` + `pkg-config`) |
| --- | --- | --- |
| **Memory & Protocol Safety** | Safe UTF-8 handling, zero-UB JSON-RPC framing, structured error handling for stdio pipe & child process lifecycle | Manual memory/buffer management for streaming JSON-RPC and UTF-8 escaping |
| **Testing** | Built-in `cargo test` for lifecycle, reload guard, and fontconfig watchdog | Requires external test harness |
| **CI Build Time** | ~45-90s cached (`Swatinem/rust-cache`) | ~2s uncached |
| **Scope** | Thin shell only (~600-800 LOC); zero SSH/SFTP business logic | Thin shell only (~800-1,000 LOC) |

**Decision:** **Rust** (`linux/Cargo.toml`), keeping the crate strictly scoped to the native window shell, WebKitGTK bridge, and Node 24 LTS sidecar supervisor.

### 2.4 Mirroring `macos/Sources/Ferry/` in `linux/src/`

| Responsibility | `macos/Sources/Ferry/` (Existing) | `linux/src/` (New) |
| --- | --- | --- |
| App entry & window | `main.swift`, `AppDelegate.swift` | `main.rs`, `window.rs` (`gtk4::Application` with `com.ferryssh.Ferry`) |
| Custom URI scheme | `SchemeHandler.swift` (`ferry://app`) | `scheme.rs` (`WebContext::register_uri_scheme("ferry", ...)`) |
| JS <-> Native bridge | `Bridge.swift` (`webkit.messageHandlers`) | `bridge.rs` (`UserContentManager::register_script_message_handler`) |
| Sidecar supervisor | `Sidecar.swift` (Node 24 LTS stdio) | `sidecar.rs` (framed stdio, EOF detach, bounded `SIGTERM`/`SIGKILL`, `SIGPIPE` ignore) |
| Native file drop | `DropWebView.swift` | `drop.rs` (`GtkDropTarget` forwarding local paths over bridge) |
| Crash & env resilience | *(WKWebView process reload)* | `watchdog.rs` (`RELOAD_GUARD` + fontconfig stall recovery + GPU/Wayland check) |

**Frontend Transport Reuse:** Generalize `src/renderer/src/bridge/wkwebviewTransport.ts` into a shared WebKit transport (detecting `window.webkit?.messageHandlers?.ferry`), so macOS and Linux share identical renderer IPC code.

### 2.5 Mandatory Linux Production Hardening

1. **Wayland `app_id` & Dock Icon Binding:** Construct `gtk4::Application` with application ID `com.ferryssh.Ferry` and call `glib::set_prgname(Some("com.ferryssh.Ferry"))` before GTK init so Wayland compositors match `com.ferryssh.Ferry.desktop` and display Ferry's icon.
2. **Strict Navigation Policy (`decide-policy`):** Allow only initial/main-frame loads on `ferry://app`. Cancel all external navigations, dropped-file navigations, and `window.open` popups; dispatch external `https://` URLs cleanly via `xdg-open` / XDG OpenURI portal.
3. **WebProcess Crash-Loop Guard:** Track `web-process-terminated` events with a rate-limited `RELOAD_GUARD` (mirroring `kiri/src/ui/gtk.rs`) to auto-recover once from transient WebKit crashes without infinite reload loops.
4. **Fontconfig Cache Stall Watchdog:** Corrupt or stale `~/.cache/fontconfig/*.cache-*` files can stall `WebKitWebProcess` at 100% CPU before initial render (`kiri` #1078). Implement a 5-second startup watchdog: if the renderer has not signaled `ready`, record a cache fingerprint stamp and relaunch once with `XDG_CACHE_HOME` isolated to `~/.cache/ferry/ui`, never modifying the user's own `~/.cache/fontconfig`.
5. **GPU / NVIDIA + Wayland Policy:** Keep GPU acceleration enabled by default so Ferry renders Modern Glass UI (`backdrop-filter`) and `@xterm/addon-webgl`. To prevent NVIDIA + Wayland blank windows and Wayland Protocol Error 71 (WebKit bug `#280210`), `build/linux/ferry.sh` detects NVIDIA + Wayland and sets `WEBKIT_DISABLE_DMABUF_RENDERER=1` while respecting explicit user env overrides.
6. **Secrets & License Machine ID:**
   - Vault master key: Freedesktop Secret Service (`secret-tool` / `libsecret`) with `org.freedesktop.portal.Secret` fallback inside Flatpak (#381), failing closed outside CI.
   - License machine hash (`src/main/license/machineId.ts`): read `/etc/machine-id`, fallback `/var/lib/dbus/machine-id` (bind-mounted in Flatpak), deterministic SHA-256 (PR #427).

## 3. Decision 2: Linux Packaging, Distribution & CI Verification

### 3.1 Distribution Channels

| Channel | Architecture | Role | Notes |
| --- | --- | --- | --- |
| **Flathub (Flatpak)** | `x86_64`, `aarch64` | **Primary Universal** | App ID `com.ferryssh.Ferry`, `org.gnome.Platform` runtime, `LicenseRef-proprietary=https://www.ferryssh.com/terms`, domain verification via `ferryssh.com/.well-known/org.flathub.VerifiedApps.txt`. Permissions: `--share=network`, `--share=ipc`, `--socket=fallback-x11`, `--socket=wayland`, `--device=dri`, `--socket=ssh-auth`, `--talk-name=org.freedesktop.secrets`, `--filesystem=home`. |
| **`.deb` & `.rpm` (`nfpm`)** | `x86_64`, `arm64` | **Primary Direct** | Explicit dependencies on `libwebkitgtk-6.0-4` / `webkitgtk6.0`, `libgtk-4-1` / `gtk4`, `libsecret-tools`, `xdg-utils`. Installs `/usr/lib/ferry/.packaged` marker for `isPackageManaged()`. |
| **Portable `.tar.gz`** | `x86_64`, `arm64` | **Direct Archive** | Zero-install tarball bundling native shell + `resources` + SHA-256-verified Node 24 LTS (`>=24.22.3`) + `out/sidecar/index.cjs` (excluding Windows `koffi`). |
| **AppImage + `.zsync`** | `x86_64`, `aarch64` | **Optional Phase 4** | Bundle only Ferry's binary + Node sidecar (relying on host WebKitGTK) with `gh-releases-zsync` delta updates if user demand warrants it. |

### 3.2 Linux CI Verification Pipeline

1. **Unit & Shell Tests:** `cargo test` for `linux/` shell + Vitest suite for `machineId.ts`, `distribution.ts`, `nodeHost.ts`.
2. **Packaged Smoke (`scripts/smoke-linux-package.mjs`):** Verify bundle layout, executable permissions, absence of Win32 `koffi` artifacts, and run `xvfb-run` sidecar + IPC + SSH/SFTP smoke.
3. **Real Container Package Tests:** Spin up clean `ubuntu:24.04` and `fedora:latest` containers in GitHub Actions to run `apt install ./ferry_*.deb` / `dnf install ./ferry-*.rpm`, verify binary resolution, `.desktop` / MetaInfo validation (`desktop-file-validate`, `appstreamcli validate`), and clean uninstall.

## 4. Decision 3: macOS Direct Distribution (`.dmg` + Homebrew Cask)

### 4.1 Why Direct `.dmg` + Homebrew Cask Precedes Mac App Store

- **Monetization Integrity:** Keeps Ferry's **Free + Pro (Paddle + Ed25519)** tiers 100% identical to Windows and Linux. Avoids Apple Guideline 3.1.1 restrictions, StoreKit rewrites, and 15-30% platform fees.
- **Developer Ergonomics:** Running with **Hardened Runtime (without App Sandbox)** eliminates Security-Scoped Bookmark prompts (`Bookmarks.swift`) when accessing `~/.ssh/config`, private keys, `$SSH_AUTH_SOCK`, and local folders.
- **Native Adoption:** Developers install and update macOS CLI/SSH tools via `brew install --cask ferry`.

### 4.2 Per-Architecture Artifacts (`arm64` & `x86_64`)

Because Ferry bundles **Node.js 24 LTS**, a Universal `.app` ships two full Node runtimes and nearly doubles download size. Shipping separate `Ferry-<version>-arm64.dmg` (Apple Silicon) and `Ferry-<version>-x86_64.dmg` (Intel) reduces artifact size by ~45% and maps directly to Homebrew Cask's `on_arm` / `on_intel` blocks.

### 4.3 Code Signing, Hardened Runtime & Notarization Specification

| Binary Inside `Ferry.app` | Signing Identity | Hardened Runtime | Entitlements |
| --- | --- | --- | --- |
| `Contents/MacOS/Ferry` (Swift shell) | `Developer ID Application` | Yes (`--options runtime --timestamp`) | None required (no `app-sandbox`, no `disable-library-validation`, no `get-task-allow`) |
| `Contents/Resources/node` (Node 24 LTS) | `Developer ID Application` | Yes (`--options runtime --timestamp`) | `com.apple.security.cs.allow-jit` (required for V8 JIT). Only add `com.apple.security.cs.allow-unsigned-executable-memory` if verified necessary during release-gate smoke. |
| `Ferry-<v>-<arch>.dmg` | `Developer ID Application` | Notarized + Stapled | `xcrun notarytool submit --wait` -> `xcrun stapler staple` |

### 4.4 macOS Release Gate & Homebrew Automation

1. **Automated Release Gate (`scripts/release-gate-mac.mjs`):**
   - `codesign --verify --deep --strict --verbose=2 Ferry.app`
   - `spctl -a -vv -t exec Ferry.app` (post-notarization Gatekeeper check)
   - Verify zero dev-hook markers in the Swift binary (PR #333) and zero `com.apple.security.get-task-allow` / `app-sandbox` entitlements in Direct builds
   - Launch smoke inside an isolated `/tmp` home verifying `ferry://app` boot, Node 24 sidecar handshake, `edit:openLocal`, and clean bounded shutdown (PR #363)
   - Emit an atomic JSON pass receipt before publishing assets
2. **Homebrew Tap (`ThienNg65/homebrew-ferry` or `ferryssh/homebrew-tap`):**
   - Release workflow publishes `Ferry-<v>-arm64.dmg`, `Ferry-<v>-x86_64.dmg`, and `SHA256SUMS-macos` to `ThienNg65/ferry-release`.
   - Automated step computes SHA-256 hashes and opens a PR updating `Casks/ferry.rb` (`on_arm` / `on_intel`).
3. **Decoupled Update vs. License Detection (`src/main/host/distribution.ts`):**
   - `isPackageManaged()` detects Homebrew (`/opt/homebrew/Caskroom/ferry` or `/usr/local/Caskroom/ferry`), Flatpak (`/.flatpak-info`), Snap (`SNAP`), and Linux distro packages (`/usr/lib/ferry/.packaged`).
   - When `isPackageManaged()` is true, Ferry disables in-app binary self-updates and surfaces the native update channel (`Homebrew`, `Flathub`, `Snap`, or `your system package manager`), without ever disabling or unlocking Paddle Pro licensing.
