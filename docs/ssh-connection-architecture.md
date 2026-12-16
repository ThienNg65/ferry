# How Ferry Connects to a Remote Server over SSH

This document explains how **Ferry** establishes, secures, authenticates, and maintains an SSH/SFTP connection—written so both **engineers/colleagues** and **customers** can understand what happens behind the scenes.

---

## 1. Big Picture (Plain-English Summary)

When you click **Connect** in Ferry, the UI never handles raw SSH sockets or saved passwords directly. Instead:

1. The **UI (Neutralino WebView2)** asks the local **Node.js Sidecar** to open a session (`session:open`) using a unique `sessionId`.
2. If connecting to a saved site, the sidecar decrypts credentials **in memory only** right at connect time—encrypted secrets are never sent back to the UI.
3. The sidecar opens the network path: either a **direct TCP connection**, or a **SOCKS5 / HTTP `CONNECT` proxy tunnel**.
4. If **Jump Hosts (bastions)** are configured, Ferry connects and authenticates hop-by-hop, forwarding each next hop through an encrypted SSH tunnel (`forwardOut`).
5. On every hop (and the target server), Ferry verifies the server's **SSH Host Key** against `known_hosts.json` (**Trust On First Use / TOFU**) before sending credentials.
6. Ferry authenticates using **Password**, **Private Key**, **SSH Agent**, or **2FA / Keyboard-Interactive** prompts.
7. Once ready, one `ssh2.Client` connection is wrapped in a `RemoteShell` that multiplexes **SFTP** (file browsing/transfers), **Exec** (remote commands, archive, tail), and an **Interactive Terminal (PTY)**.

```mermaid
flowchart LR
    UI["Ferry UI<br/>(Vue 3 in WebView2)"] -->|"IPC / WebSocket RPC<br/>session:open (no decrypted secrets)"| Sidecar["Node.js Sidecar<br/>(SessionManager)"]
    Sidecar -->|"Optional Hop 0<br/>SOCKS5 or HTTP CONNECT"| Proxy["Proxy Server"]
    Proxy -->|"TCP"| Hop1["Jump Host 1..N<br/>(Optional Bastions)"]
    Sidecar -->|"Direct TCP<br/>(if no proxy)"| Hop1
    Hop1 -->|"SSH forwardOut<br/>Encrypted Tunnel"| Target["Target SSH Server<br/>(Port 22 / Custom)"]
    Sidecar -.->|"1 Connection -> Multiple Channels"| Channels["SFTP + Remote Exec + Terminal PTY"]
```

---

## 2. End-to-End Connection Lifecycle

Every connection attempt goes through `SessionManager.connect()` (`src/main/ssh/SessionManager.ts`). Notice how user-facing prompts (**Host Key** and **2FA**) **pause the 20-second connection timer** so the connection does not time out while a human is reading a fingerprint or typing an OTP code.

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant UI as "Renderer UI (sessions.store.ts)"
    participant IPC as "IPC / Sidecar (session.ipc.ts)"
    participant SM as "SessionManager & Stores"
    participant Net as "TCP / Proxy / Jump Hops"
    participant SSH as "Target ssh2.Client"

    User->>UI: Click Connect (Saved Site or Quick Connect)
    UI->>IPC: invoke("session:open", { sessionId, siteId | quickConnect, trustedHostKey? })
    IPC->>SM: openFromSite() or openQuickConnect()

    opt Saved Site
        SM->>SM: Decrypt password / passphrase / proxy secret in memory (DPAPI + AES-256-GCM)
    end

    SM-->>UI: session:progress ("Searching for host / proxy...")

    alt Proxy Configured (SOCKS5 or HTTP CONNECT)
        SM->>Net: connectViaProxy() (15s timeout)
    else Direct Connection
        SM->>Net: net.createConnection({ autoSelectFamily: true }) (20s timeout)
    end

    loop For each Jump Host (Hop 0 .. N-1)
        SM->>Net: SSH Handshake + Host Key Check + Auth on Hop i
        SM->>Net: hopClient.forwardOut("127.0.0.1", 0, nextHost, nextPort)
        Note over SM,Net: Resulting stream becomes `sock` for Hop i+1 or Target
    end

    SM->>SSH: client.connect({ sock, hostVerifier, keepaliveInterval: 10s, tryKeyboard: true })
    SM-->>UI: session:progress ("Authenticating...")

    SSH->>SM: hostVerifier(serverKey)
    alt First time seeing host:port
        SM->>SM: Pause 20s connect timer
        SM-->>UI: event("session:host-key-prompt", { host, port, fingerprint })
        UI->>User: Show Trust Host Key dialog
        User-->>UI: Accept / Reject
        UI->>IPC: invoke("session:host-key-respond", { requestId, accept })
        SM->>SM: Resume connect timer (save to known_hosts.json if accepted)
    else Key differs from known_hosts.json
        SM-->>UI: Reject with HOST_KEY_MISMATCH
    end

    opt Server sends keyboard-interactive challenge (PAM / 2FA)
        SSH->>SM: event("keyboard-interactive", prompts)
        SM->>SM: partitionPrompts(prompts, password)
        opt Non-password prompts remain (e.g., OTP / 2FA)
            SM->>SM: Pause 20s connect timer
            SM-->>UI: event("session:keyboard-interactive-prompt")
            UI->>User: Show 2FA / OTP dialog
            User-->>UI: Submit code
            UI->>IPC: invoke("session:keyboard-interactive-respond", { requestId, responses })
            SM->>SM: Resume connect timer & call finish(answers)
        end
    end

    SSH-->>SM: event("ready")
    SM->>SM: Wrap client in RemoteShell, status = "connected"
    SM-->>UI: event("session:status-change", "connected")
    IPC-->>UI: Return { sessionId, status: "connected" }
    UI->>IPC: Load initial remote directory (SFTP) & pre-open Terminal shell
```

---

## 3. Transport, Proxy & Jump-Host Tunneling

When both a **Proxy** and **Jump Hosts** are configured, Ferry isolates their responsibilities cleanly:

- **Proxy (`ProxyConnector.ts`)** only establishes the **outer TCP transport to Hop 0** (either the first jump host, or the target server if there are no jump hosts).
  - **SOCKS5**: uses the `socks` package (`SocksClient.createConnection`), supporting optional username/password.
  - **HTTP `CONNECT`**: opens a TCP socket and sends an HTTP/1.1 `CONNECT host:port` request (with optional `Basic` `Proxy-Authorization`). Any leftover bytes sent immediately after `HTTP/1.1 200` headers are pushed back onto the stream (`socket.unshift`) so the SSH banner is never lost.
  - **Proxy timeout**: `15,000 ms` (independent of the SSH handshake timeout).
- **Direct TCP (`SessionManager.ts`)**: uses Node's `net.createConnection` with Happy Eyeballs (`autoSelectFamily: true`, `autoSelectFamilyAttemptTimeout: 250`) so dual-stack IPv4/IPv6 hosts resolve fast.
- **Jump Hosts (`forwardThroughJump`)**: each bastion establishes its own `ssh2.Client` (also verified against `known_hosts.json`). Once ready, Ferry calls `jumpClient.forwardOut('127.0.0.1', 0, nextHost, nextPort)` to obtain a tunneled duplex stream, which is passed as `config.sock` into the next hop's `ssh2.Client`.

```mermaid
flowchart LR
    subgraph Local["Your Computer (Ferry Sidecar)"]
        SM["SessionManager"]
    end

    subgraph Outer["Hop 0 Transport (1st Machine Only)"]
        P["SOCKS5 / HTTP Proxy<br/>(Optional, 15s timeout)"]
    end

    subgraph Bastion["SSH Jump Chain (Optional)"]
        J1["Jump Host 1<br/>(Own Host Key + Auth)"]
        J2["Jump Host 2<br/>(Own Host Key + Auth)"]
    end

    subgraph Dest["Final Destination"]
        T["Target Server<br/>(Own Host Key + Auth)"]
    end

    SM -->|"TCP or Proxy Tunnel"| P
    P -->|"Raw TCP Stream"| J1
    SM -.->|"Direct TCP (if no proxy)"| J1
    J1 -->|"ssh2 forwardOut<br/>(Encrypted Channel)"| J2
    J2 -->|"ssh2 forwardOut<br/>(Encrypted Channel)"| T
```

---

## 4. Host-Key Verification (TOFU & Mismatch Protection)

Ferry implements **Trust On First Use (TOFU)** via `KnownHostsStore` (`src/main/ssh/KnownHostsStore.ts`), persisted in `known_hosts.json` inside the app data directory under keys formatted as `"host:port"` with `SHA256:<base64>` fingerprints.

```mermaid
flowchart TD
    Key["Server presents public key"] --> FP["Compute SHA256 fingerprint"]
    FP --> Lookup{"Entry in known_hosts.json<br/>for host:port?"}

    Lookup -->|"No (First connection)"| Prompt["Pause timer & ask user<br/>(session:host-key-prompt)"]
    Prompt -->|"User Accepts"| Save["Save fingerprint to known_hosts.json<br/>& continue handshake"]
    Prompt -->|"User Rejects"| Cancel["Abort with CANCELLED"]

    Lookup -->|"Yes: Matches stored key"| Match["Verify OK — continue handshake"]

    Lookup -->|"Yes: Key CHANGED"| Force{"User explicitly retried<br/>with trustedHostKey for THIS host:port?"}
    Force -->|"No"| Block["Abort with HOST_KEY_MISMATCH<br/>Log security event & show warning modal"]
    Force -->|"Yes"| Prompt
```

> [!IMPORTANT]
> When a host-key mismatch occurs and the user chooses **"Trust & Reconnect"**, Ferry passes `trustedHostKey: { host, port }` scoped **strictly to that single host and port**. If a jump host and the target server both had changed keys, trusting one will never silently trust the other.

---

## 5. Authentication & 2FA Flow

Ferry supports three primary authentication methods (`AuthMethod`: `'password' | 'privateKey' | 'agent'`), while always enabling `tryKeyboard: true` so servers using PAM or 2FA/OTP challenges work seamlessly:

| Auth Method | What Ferry Does Before/During Connect | Error Handling & Edge Cases |
| :--- | :--- | :--- |
| **`password`** | Decrypts saved password in-memory (or uses Quick Connect input) and passes `config.password`. | If the server routes password auth through `keyboard-interactive` (common with Linux PAM), `partitionPrompts()` automatically fills any prompt matching `/password/i`. |
| **`privateKey`** | Reads the key file from disk (`readFile(privateKeyPath)`) and attaches optional decrypted `passphrase`. | Supports encrypted/unencrypted OpenSSH/PEM keys. |
| **`agent`** | Resolves agent socket (`\\.\pipe\openssh-ssh-agent` on Windows, `pageant` if overridden, or `$SSH_AUTH_SOCK` on POSIX) and runs `probeAgent()` pre-flight. | Distinguishes **"agent not running"** and **"0 keys loaded"** before connecting, and rewrites generic `ssh2` failures into an actionable message showing how many keys were offered. |
| **2FA / OTP (`keyboard-interactive`)** | Any prompt not matching `/password/i` (e.g., `"Verification code:"`, `"Duo passcode"`) is forwarded to the UI via `session:keyboard-interactive-prompt`. | Connect timeout pauses while the user types the OTP; dismissing the dialog sends empty answers so the server cleanly rejects auth. |

---

## 6. Post-Connect Architecture & Session Lifecycle

Once `ssh2.Client` emits `'ready'`, `SessionManager` wraps it in a `RemoteShell` (`src/main/ssh/RemoteShell.ts`) and stores the active session keyed by `sessionId` (so the same saved site can have multiple independent tabs).

- **One TCP/SSH connection, multiple subsystems**:
  - **SFTP (`RemoteShell.sftp()`)**: Lazily opens and caches one SFTP channel for directory listings, file stats, previews, uploads, and downloads.
  - **Remote Exec (`RemoteShell.exec()` / `execLines()`)**: Opens short-lived or streamed exec channels for remote unzip/archive, recursive delete, disk/system monitor, and live log tailing (`tail -F`).
  - **Interactive Terminal (`TerminalManager`)**: Opens a PTY shell channel over the same `ssh2.Client`.
- **Keepalives**: Configured at `keepaliveInterval: 10_000` ms with `keepaliveCountMax: 3` (~30 seconds of unanswered keepalives before dropping a dead peer).
- **Why Ferry does NOT auto-reconnect browsing tabs**:
  - If a file-browser session drops unexpectedly (`close` while `connected`), `SessionManager` marks it `error` and notifies the user instead of silently reconnecting—because silent reconnects risk acting on stale directory listings or partially written transfers. (By contrast, live log tailing in `TailManager` manages its own reconnect behavior.)
- **Clean teardown (`SessionManager.close`)**:
  - Cancels in-flight connect attempts (`abort()`), resolves any pending host-key or 2FA prompts, stops `TailManager`, `TerminalManager`, `OperationRegistry`, `MonitorManager`, and `EditSessionManager` for that `sessionId`, and closes the target `ssh2.Client` followed by all jump-host clients in reverse order.

---

## 7. Quick FAQ for Customers & Colleagues

### For Customers
- **Are my passwords stored safely?**
  Yes. Saved passwords, key passphrases, and proxy passwords are encrypted at rest using **AES-256-GCM** (`src/main/host/secretBox.ts`), sealed with a 32-byte master key protected by **Windows DPAPI (`CurrentUser`)** in `Local State` (`src/main/host/dpapiKey.ts`). Secrets are only decrypted inside the local Node.js sidecar memory at connect time. Quick Connect passwords live in volatile UI memory only for that tab and are never saved to `localStorage` or disk.
- **Why did Ferry show a "Host Key" popup on my first connection?**
  That is standard SSH **Trust On First Use (TOFU)** security. Ferry displays the server's `SHA256` key fingerprint so you can confirm you are talking to the intended server before your login credentials are sent.
- **Why did Ferry block my connection with a "Host Key Mismatch" warning?**
  The server presented a different public key than the one saved in `known_hosts.json`. This happens either when a server is rebuilt/rekeyed, or during a Man-in-the-Middle (MITM) attack. Ferry refuses to connect until you explicitly choose to trust the new key.
- **Does Ferry support 2FA / OTP / Bastion servers / SOCKS5 or HTTP proxies?**
  Yes—multi-hop SSH jump hosts, SOCKS5 and HTTP `CONNECT` proxies, SSH agents (Windows OpenSSH Agent, Pageant, `SSH_AUTH_SOCK`), and interactive 2FA/OTP prompts are all built in.

### For Engineers / Colleagues (Codebase Map)

| Layer | File | Responsibility |
| :--- | :--- | :--- |
| **UI State & Retry** | [`src/renderer/src/stores/sessions.store.ts`](../src/renderer/src/stores/sessions.store.ts) | Tab lifecycle, `openSession`, progress events, host-key & 2FA modals, scoped mismatch retry |
| **IPC Validation** | [`src/main/ipc/session.ipc.ts`](../src/main/ipc/session.ipc.ts) | Validates `session:open`, `session:close`, prompt responses against `src/shared/contract.ts` |
| **Connection Orchestrator** | [`src/main/ssh/SessionManager.ts`](../src/main/ssh/SessionManager.ts) | Proxy/TCP setup, jump-host `forwardOut` loop, `ssh2.Client` connect, timeouts, teardown |
| **Proxy Tunneling** | [`src/main/ssh/ProxyConnector.ts`](../src/main/ssh/ProxyConnector.ts) | SOCKS5 (`socks`) and hand-rolled HTTP/1.1 `CONNECT` tunnel |
| **Host Key Store** | [`src/main/ssh/KnownHostsStore.ts`](../src/main/ssh/KnownHostsStore.ts) | `SHA256` fingerprinting, TOFU decision logic, `known_hosts.json` persistence |
| **2FA Prompt Split** | [`src/main/ssh/keyboardInteractive.ts`](../src/main/ssh/keyboardInteractive.ts) | Auto-answers password prompts, forwards OTP/2FA challenges to UI |
| **SSH Agent Probe** | [`src/main/ssh/agentDiagnostics.ts`](../src/main/ssh/agentDiagnostics.ts) | Pre-flight agent socket/identity check and clear auth failure messages |
| **Session Multiplexer** | [`src/main/ssh/RemoteShell.ts`](../src/main/ssh/RemoteShell.ts) | Wraps connected `ssh2.Client` for lazy SFTP, buffered/streamed `exec`, retries, aborts |
| **Secret Encryption** | [`src/main/sites/SiteStore.ts`](../src/main/sites/SiteStore.ts) / [`src/main/host/dpapiKey.ts`](../src/main/host/dpapiKey.ts) | Encrypts/decrypts saved credentials at rest using DPAPI-wrapped AES-256-GCM |
