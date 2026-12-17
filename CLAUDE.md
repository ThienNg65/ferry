# CLAUDE.md

This file provides guidance to Claude Code and AI coding agents working in this repository. See also [`AGENTS.md`](AGENTS.md) for the cross-agent reading order.

## What this is

Ferry is a lightweight WinSCP alternative: a Neutralinojs (`WebView2`) + Node.js sidecar + Vue 3 desktop SFTP client (dual-pane file browser, recursive transfer queue with bandwidth cap, live remote log tail via `tail -F`, remote archive extract/compress, browser-like multi-session site tabs, an interactive SSH Terminal per site, server resource monitor, SSH tunnels, command palette, light/dark theme). SSH/SFTP only (no FTP/FTPS/SCP).

## Where to Look First

- **UI, visual design, layout, CSS, typography & motion:** Read [`DESIGN.md`](DESIGN.md) FIRST before designing or touching any file under `src/renderer/src/`. `DESIGN.md` is the single authoritative entrypoint for Ferry's **Ambient Inset Workbench** design system (indexing `docs/design-system/01..05` and `docs/motion-system.md`).
- **Full codebase map, conventions & gotchas:** Read [`.claude/PROJECT_MAP.md`](.claude/PROJECT_MAP.md) for any nontrivial backend/frontend task. Update it whenever you add a convention or hit a new gotcha worth remembering.
- **Architecture Decision Records:** [`docs/adr/`](docs/adr/), notably [ADR-0001: Neutralinojs + Node.js Sidecar Host Migration](docs/adr/0001-neutralinojs-migration.md).

## Commands

Requires Node.js >=24.15.0 (CI runs Node v24.22.3).

```bash
npm install --registry=https://registry.npmjs.org   # always pass --registry explicitly on this machine
npm run dev          # build renderer + sidecar and launch Neutralinojs (neu run)
npm run typecheck    # vue-tsc --build + tsc --build tsconfig.node.json, no emit (run before every build)
npm run build        # build both renderer (out/renderer/) and sidecar (out/sidecar/index.cjs)
npm run package      # build + package Neutralino portable zip, NSIS installer (Ferry-Setup-*.exe), and latest.yml
npm run smoke:neutralino # packaged NSIS upgrade & live SSH/SFTP/PTY/Tail smoke test
npm run smoke:sidecar # bundled out/sidecar/index.cjs smoke only, after build (Linux needs FERRY_ALLOW_INSECURE_KEYFILE=1)
npm test             # vitest run (single pass)
npm run test:watch   # vitest watch mode
```

Run a single test file: `npx vitest run src/main/ssh/shellEscape.test.ts`. Run by name: `npx vitest run -t "pattern"`.

Most tests are pure-logic unit tests needing no server. Real-server integration tests (`RemoteShell.integration.test.ts`, `SessionManager.integration.test.ts`, `SessionManager.jumphost.integration.test.ts`, `TransferQueue.integration.test.ts`) run against a local Docker SFTP/SSH container (command in `RemoteShell.integration.test.ts`'s header) and self-skip if the container is not running. `vitest.config.ts` sets `fileParallelism: false` because integration suites share on-disk `known_hosts.json` state.

## Architecture

- **Neutralinojs + Node.js sidecar host:** `src/main` logic runs in the bundled Node.js v24 sidecar (`src/sidecar/wsExtension.ts` + `createNodeHost` + DPAPI `src/main/host/dpapiKey.ts`), with `src/renderer` running inside Neutralino's WebView2 shell and communicating via `src/renderer/src/bridge/neutralinoApi.ts` (`window.api`). `system:startDrag` is an accepted platform no-op, while external OS drag-in stages up to 16 MB via `fs:local:stage-drop` with automatic post-upload cleanup.
- **Sidecar + Shell split:** `src/sidecar` + `src/main` (Node context: SSH/SFTP, filesystem, transfer queue, tail, terminal, archive, sites, auto-updater via `SidecarUpdater`, IPC handlers), `src/renderer` (Vue 3 + Pinia UI, using `neutralinoApi.ts` for native dialogs/window controls and sidecar WebSocket RPC for backend channels).
- **IPC contract:** Define channel names and payloads in `src/shared/contract.ts`. The renderer bridge forwards typed requests to the sidecar's authenticated loopback WebSocket.
- **IPC handlers:** Register them through `src/main/ipc/registerSidecar.ts`. The `handle()` wrapper in `ipc/envelope.ts` returns `{ok:true,data}` or `{ok:false,code,message}`. The sidecar broadcasts events through the host adapter; the renderer subscribes with `window.api.on(channel, cb)`.
- **Session ownership:** One `RemoteShell` (wraps one `ssh2.Client`) per connection, owned by the `SessionManager` singleton and keyed by a renderer-issued `sessionId` (the same saved site can have multiple concurrent tabs). `TailManager`, `TerminalManager`, and `TransferQueue` are separate singletons that look up a session's `RemoteShell`.
- **Service pattern:** `main/fs/` services (`LocalFsService`, `RemoteFsService`) are plain exported functions, not classes; stateful managers in `main/` (`SessionManager`, `SiteStore`, `TailManager`, `TransferQueue`, `TerminalManager`) are `getInstance()` singletons.
- **Renderer state:** One Pinia store per domain in `src/renderer/src/stores/` (`sites`, `sessions`, `localFs`, `remoteFs`, `transferQueue`, `tailStreams`, `terminalStreams` with `xterm.js` instances kept outside Pinia reactive state in a module-scoped `Map`, `ui`, `settings`, `ipcActivity`, `monitor`, `tunnels`, `operations`, `editSessions`, `companion`, `license`, `update`).
- **Secrets boundary:** Secrets never cross the IPC boundary decrypted. `SiteStore` returns only `hasPassword`/`hasPassphrase` booleans to the renderer; the sidecar decrypts saved secrets in memory via DPAPI when connecting.
- **Routing:** No `vue-router`; single window, view/tab switching is plain reactive state.

## CI/CD & Release Workflow (Release Please)

For full details, see [docs/ci-cd-release-workflow.md](docs/ci-cd-release-workflow.md).

- **Branch Protection:** `main` is protected. CI never pushes directly to `main`.
- **Commit Convention:** Always use **Conventional Commits** (`feat:`, `fix:`, `perf:`, `chore:`, `docs:`, `refactor:`, `test:`).
  - `feat:` triggers a minor bump (`0.x.0`); `fix:` / `perf:` triggers a patch bump (`0.0.x`); `feat!:` or `BREAKING CHANGE:` triggers a major bump (`x.0.0`).
- **Workflows:**
  - `.github/workflows/ci.yml`: Runs on non-draft PRs only. Linux `checks` runs `typecheck`, `test`, `build`, and `npm run smoke:sidecar`. Windows `verify` (NSIS package + full smoke) and macOS jobs are path-gated (or triggered by `ci:full` / `ci:macos` labels). `publish-assets` is the always-on full gate on release tags.
  - `.github/workflows/release.yml`: Runs Google `release-please` on `main`, maintaining one accumulating Release PR (`chore: release X.Y.Z`) that updates `package.json`, `VERSION`, and `CHANGELOG.md`. Merging it cuts the GitHub release and builds Windows/macOS release artifacts.
  - Do NOT manually hack versions in `package.json` on `main`.

## Development Rules

### UI & Design System
- Read [`DESIGN.md`](DESIGN.md) before designing or editing any Vue component, layout shell, CSS token, typography rule, or transition.
- Never animate layout properties (`width`, `height`) on panels containing virtualized lists, `ResizeObserver`, terminals, or `backdrop-filter`. Use composited `transform`/`opacity` only, or update layout in 1 frame.
- Split-pane resizers must use `PointerEvent` (`pointerdown`/`pointermove`/`pointerup`/`pointercancel`), throttle via `requestAnimationFrame`, measure the direct container's `getBoundingClientRect()` (never `window.innerWidth`), set `document.documentElement.dataset.resizing` during drag, and commit to store/`localStorage` only on drag end.
- Flex items with `min-w-0`/`min-h-0` that can shrink to `0px` while holding `shrink-0` children must include `overflow-hidden`.

### Code Comments
- Do not add comments when implementing code (no inline, block, JSDoc, or explanatory comments). Leave existing comments untouched unless the change removes the code they describe.

### Git Commit Attribution
- Never include AI attribution in Git commit messages.
- Do not append `Co-Authored-By`, `Generated with`, or any AI-related trailers.
- Commit messages must contain only the conventional commit subject and an optional description.
- Before committing, verify that the commit message contains no AI attribution.
- This rule applies to all agents, subagents, and automated commits.
