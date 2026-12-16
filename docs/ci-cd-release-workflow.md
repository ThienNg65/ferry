# CI/CD & Release Engineering Workflow

This document describes the CI/CD pipeline and release process for Ferry.

---

## 1. Overview

Ferry is a Neutralinojs + Node.js sidecar desktop application. Each desktop release is an immutable client deployment published with auto-update metadata (`latest.yml`).

The pipeline follows these rules:
- CI never pushes to `main`. CI workflows never commit or push back to it.
- Google Release Please sets versions and changelogs before release, through an automated Release PR that accumulates changes.
- A maintainer gates every release. Desktop installers (`.exe`) and portable archives (`.zip`) are packaged and published only when a maintainer merges the Release PR or triggers manual recovery (`workflow_dispatch`) for an existing `ferry-vX.Y.Z` tag. The release job checks that the checked-out commit matches the tag SHA before publishing.
- Every non-draft PR runs typechecking, unit tests, automation script tests, the Vite build and a bundled-sidecar smoke test on Linux. Windows NSIS packaging and the full Neutralino smoke test run only for host/fs/packaging/dependency changes or the `ci:full` label. Nothing runs on push to `main`; `publish-assets` re-runs the full Windows gate on the release tag.

---

## 2. Visual Architecture & Workflow

```mermaid
flowchart TD
    classDef dev fill:#e0f2fe,stroke:#0284c7,stroke-width:2px,color:#0369a1;
    classDef ci fill:#fef3c7,stroke:#d97706,stroke-width:2px,color:#92400e;
    classDef bot fill:#f3e8ff,stroke:#9333ea,stroke-width:2px,color:#6b21a8;
    classDef release fill:#dcfce7,stroke:#16a34a,stroke-width:2px,color:#15803d;

    subgraph Phase1["1. Feature Development & PR"]
        A["Developer creates feature branch"]:::dev --> B["Commit with Conventional Commits"]:::dev
        B --> C["Open Pull Request to main"]:::dev
        C --> D["ci.yml on non-draft PRs:\nLinux checks (typecheck, tests, build, sidecar smoke);\nWindows verify only for filtered paths or ci:full"]:::ci
        D -->|Checks pass & Review approved| E["Merge PR into main"]:::dev
    end

    subgraph Phase2["2. Automated Release PR Management"]
        E --> F["release.yml triggers on main"]:::ci
        F --> G["release-please runs on ubuntu-latest"]:::bot
        G --> H{"Release created?"}:::bot
        H -->|No| I["Update/open Release PR & run sync-public-readme"]:::bot
        I --> K["Team continues normal development"]:::dev
    end

    subgraph Phase3["3. Release Publishing or Manual Recovery"]
        K -->|Maintainer merges Release PR| L["release-please creates ferry-vX.Y.Z tag\nand sets release_created = true"]:::release
        L --> O["publish-assets runs on windows-latest"]:::ci
        M["Maintainer triggers workflow_dispatch\nwith existing ferry-vX.Y.Z tag"]:::release --> O
        O --> P["Verify tag SHA & package.json version,\nrun tests, build, NSIS package & smoke test"]:::ci
        P --> Q["Optional SignPath signing, verify latest.yml,\ngenerate WinGet manifests"]:::ci
        Q --> R["Publish to ThienNg65/ferry-release\nand legacy ThienNg65/ferry bridge"]:::release
    end
```

---

## 3. Conventional Commits Standard

Release Please relies on [Conventional Commits](https://www.conventionalcommits.org/) to automatically decide whether to bump the **major**, **minor**, or **patch** version, and to categorize entries in `CHANGELOG.md`.

| Commit Prefix | SemVer Impact | Changelog Section | Example |
| :--- | :--- | :--- | :--- |
| `feat:` | **Minor** (`0.x.0`) | Features | `feat(sites): add JSON export for saved sites` |
| `fix:` | **Patch** (`0.0.x`) | Bug Fixes | `fix(terminal): prevent cursor lock on pane switch` |
| `perf:` | **Patch** (`0.0.x`) | Performance Improvements | `perf(log): virtualize tail buffer above 5000 lines` |
| `docs:` | None (unless configured) | Documentation | `docs(readme): update installation guidance` |
| `refactor:` | None | Code Refactoring | `refactor(ipc): simplify envelope serialization` |
| `test:` | None | Tests | `test(sites): add test for DPAPI credential encryption` |
| `chore:` | None | Miscellaneous Chores | `chore(deps): update @neutralinojs/lib to 6.10.0` |
| `BREAKING CHANGE:` or `!` | **Major** (`x.0.0`) | Breaking Changes | `feat!: redesign entire IPC contract protocol` |

> [!TIP]
> If a pull request contains multiple commits, make sure the PR title or the squash-merge commit message follows Conventional Commits format, because Release Please reads the commits that land on `main`.

---

## 4. Workflows Breakdown

### `ci.yml` (Validation Workflow)
- **Triggers**: pull requests targeting `main` only (`opened`, `synchronize`, `reopened`, `ready_for_review`, `labeled`). There is **no CI run on push to `main`**: the PR already tested that code, and `publish-assets` re-checks the exact release tag.
- **Skipped on purpose** (job-level `if:` on every job, never a workflow-level `paths`/`types` filter, so a skipped job counts as passed):
  - draft PRs (they run again on `ready_for_review`);
  - the Release Please branch (`release-please--*`), which only changes `CHANGELOG.md`, `package.json` and `VERSION`.
- **Label events run the full checks.** Every `labeled` event validates the PR again, not only `ci:` labels. A run that skipped its jobs would report them as passed and replace a failed result for the same revision. Labels added by workflows with `GITHUB_TOKEN` (such as `phase:intake`) start no run.
- **Concurrency**: group `ci-<PR number>` with `cancel-in-progress: true`, so a newer push or label event cancels the older run and validates the same revision again.
- **Permissions**: Read-only (`contents: read`).

```mermaid
flowchart TD
    A["Push to feature branch"] --> B{"PR open & not draft?"}
    B -- no --> Z["Nothing runs"]
    B -- yes --> C["CI (older run for same PR cancelled)"]
    C --> D["Always (Linux): checks = typecheck + test + build + bundled-sidecar smoke\nremote-shell-integration (+ SFTP read test)\npr-title"]
    C --> E{"host/fs/packaging/deps files changed\nor label ci:full?"}
    E -- yes --> F["Windows verify: build + NSIS + package + full smoke"]
    E -- no --> F2["verify skipped"]
    C --> G{"macOS files changed\nor label ci:macos?"}
    G -- yes --> H["macOS external-links smoke\n(+ mas.yml build if MAS paths)"]
    G -- no --> H2["skipped"]
    D --> M["Merge to main"]
    M --> R["release.yml only: release-please updates Release PR\n(CI skipped on release-please branch)"]
    R --> S["Maintainer merges Release PR"]
    S --> T["publish-assets on exact tag (Windows):\ntypecheck + test + package + smoke + publish"]
    T --> U["release: published -> mas.yml signed build + App Store upload"]
```

| Job | Runner | Runs when |
|---|---|---|
| `changes` | Linux | always (path filter outputs for the jobs below) |
| `checks` | Linux | always |
| `remote-shell-integration` | Linux + Docker | always |
| `verify` | Windows | `windows` filter matches, or label `ci:full` |
| `verify-macos-external-links` | macOS | `macos` filter matches, or label `ci:macos` |

#### Job `checks` (`ubuntu-latest`)
`setup-node-deps` (Node `24.22.3`, `npm ci`), then `npm run typecheck`, `npm test`, `node --test .github/scripts/*.test.mjs`, `npm run build` and `npm run smoke:sidecar`.

`smoke:sidecar` runs `scripts/smoke-neutralino-package.mjs --sidecar-only`. It starts the bundled `out/sidecar/index.cjs` with the current Node and drives it over WebSocket RPC against an in-process SSH/SFTP/PTY server (no Docker), covering `fs:local:*`, `fs:remote:*`, transfers, `tail:*` and `terminal:*`. Nothing in that path needs Windows, so it runs on every PR, and a bundling or `vite build` break fails here instead of at release.

It sets `FERRY_ALLOW_INSECURE_KEYFILE=1` because the sidecar's master key comes from `unwrapOrCreateMasterKey` (`src/main/host/masterKey.ts`). Linux runners have no `secret-tool`, and without that opt-in the Linux path fails closed. The variable exists for exactly this CI/headless case, so no app code changes.

#### Job `remote-shell-integration` (`ubuntu-latest`)
Starts a disposable OpenSSH/SFTP container, then runs `RemoteShell.integration.test.ts` and `RemoteShell.read.integration.test.ts` against it. The read test used to be its own `sftp-read-integration.yml` workflow, which duplicated this job's VM, container and `npm ci`.

#### Job `verify` (`windows-latest`)
Runs the Windows DPAPI tests, `npm run build`, installs NSIS, `npm run package`, checks the canonical distribution (one `Ferry-Setup-*.exe`, one `Ferry-Portable-*-win-x64.zip`, a nonempty `dist/latest.yml`, no legacy `dist/Ferry-Neutralino-*`) and runs `npm run smoke:neutralino` (artifact checks, PE icon/version, portable zip, NSIS install and upgrade, plus the same sidecar RPC smoke against the packaged `node.exe`).

It runs only when the `windows` filter matches:

| Path | What it protects |
|---|---|
| `src/main/host/**` | DPAPI master key, koffi/Win32 window FFI |
| `src/main/fs/**` | Windows-only case-insensitive branches in `LocalFsService.ts` that touch the real filesystem |
| `scripts/pack-neutralino.mjs`, `scripts/smoke-neutralino-package.mjs` | the packaging and smoke scripts themselves |
| `build/neutralino-installer.nsi`, `neutralino.config.json` | installer and shell config |
| `package.json`, `package-lock.json`, `.github/actions/setup-node-deps/**` | dependency and Node changes that alter what ships |

`src/sidecar/**` is deliberately not listed: the Linux sidecar smoke covers it. When you add a Windows-only code path, add its folder to the `windows` filter in `ci.yml`. `ci.yml` is not in its own filters, so editing the workflow does not trigger the macOS job.

#### Labels
- `ci:full` forces the Windows `verify` job. Use it when a change outside the filter could behave differently under the packaged Windows `node.exe`.
- `ci:macos` forces `verify-macos-external-links`.

#### Manual runs and always-on gates
- `mas.yml` `rehearse-signing` runs only through `workflow_dispatch`; run it by hand when `scripts/mas/**` changes. The unsigned `mas` build still runs on PRs that touch its paths. `msix.yml` is unchanged.
- `publish-assets` (below) is the always-on full gate on the release tag: typecheck, tests, package and smoke on Windows before anything is published.
- Only the release gate catches a change outside the Windows filter that breaks something only Windows does. Use `ci:full` when in doubt.

#### Checking usage
Settings → Billing → Actions usage report shows per-workflow minutes. Compare a week before and after a CI change.

#### Before and after

| Stage | Before | After |
|---|---|---|
| Build + bundled-sidecar smoke | Only inside Windows `verify` | Every non-draft PR push, on Linux |
| Windows package + NSIS + full smoke on a PR | Every non-draft PR push | Only for filtered paths, or label `ci:full` |
| Draft PR push | Full CI | Nothing |
| Rapid pushes to a PR | Every run completes | Older run cancelled |
| Merge to `main` | Full CI again + SFTP read + release-please | release-please (+ README sync) only |
| Release PR updates | Full CI x2 per merge | CI jobs skipped |
| Release (tag) | `publish-assets` builds, tests, packages, smokes, publishes | Unchanged |
| macOS | Ran on edits to its own workflow file; `rehearse-signing` on PRs | Self-trigger removed; `rehearse-signing` manual; `ci:macos` to force |

### `release.yml` (Release & Recovery Workflow)
- **Triggers**:
  - `push` to `main` (automatic Release Please flow).
  - `workflow_dispatch` with required input `tag_name` (manual recovery for an existing release tag, e.g., `ferry-v0.23.0`).
- **Workflow-level Permissions**: `contents: write`, `pull-requests: write`.

#### Job 1: `release-please` (`ubuntu-latest`)
- Runs only when `github.event_name == 'push'`.
- Runs `googleapis/release-please-action@v4` using `release-please-config.json` and `.release-please-manifest.json` with `secrets.RELEASE_TOKEN || secrets.GITHUB_TOKEN`.
- Maintains the open Release PR with updated `package.json`, `package-lock.json`, `neutralino.config.json`, and `CHANGELOG.md`.
- When `release_created != 'true'`, checks out `main`, sets up Node `24.22.3`, and runs `node .github/scripts/sync-release-pr-version.mjs` to keep the plain-text `VERSION` file on any open `release-please--branches--main--*` PR branch synchronized with `package.json` and `.release-please-manifest.json` (since `release-please`'s generic updater skips plain unannotated files).
- When the Release PR merges, creates the `ferry-vX.Y.Z` tag and source GitHub Release, outputting `release_created = true`, `tag_name`, and `version`.

#### Job 2: `sync-public-readme` (`ubuntu-latest`)
- Runs when `github.event_name == 'push' && needs.release-please.outputs.release_created != 'true'`.
- **Permissions**: `contents: read`.
- Checks out `main`, sets up Node `24.22.3`, verifies `ThienNg65/ferry-release` is public via the GitHub API, and runs `node .github/scripts/publish-public-release.mjs --sync-readme` using `secrets.PUBLIC_RELEASE_TOKEN`.

#### Job 3: `publish-assets` (`windows-latest`)
- Runs when `always() && (github.event_name == 'workflow_dispatch' || needs.release-please.outputs.release_created == 'true')`.
- **Permissions**: `contents: write`, `actions: read`.
- **Steps in execution order**:
  1. **Resolve release target**: selects `inputs.tag_name` (manual recovery) or `needs.release-please.outputs.tag_name` (automatic), validates `^ferry-v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$`, and strips `ferry-v` to derive `version`.
  2. **Checkout exact tag**: runs `actions/checkout@v4` with `ref: ${{ steps.target.outputs.tag_name }}`.
  3. **Verify checked-out release tag commit**: verifies `git rev-list -n 1 "refs/tags/$RELEASE_TAG"` matches `git rev-parse HEAD` (fails closed on mismatch).
  4. **Verify public publishing access**: verifies `ThienNg65/ferry-release` is public via the GitHub API.
  5. **Setup dependencies**: runs `./.github/actions/setup-node-deps`.
  6. **Verify package version matches release tag**: asserts `package.json`'s `version` equals `RELEASE_VERSION`.
  7. **Detect published assets**: looks up the release `ThienNg65/ferry-release` already has for the tag (`gh release view --json assets`, piped through `.github/scripts/published-assets.mjs`) and exposes `published=true|false`. A missing release counts as not published; any other lookup failure stops the run. A release that has some but not all of `Ferry-Setup-*.exe`, `Ferry-Portable-*-win-x64.zip`, `latest.yml` and `latest.yml.sig` is a partial publish and fails the run, naming what is missing.
  8. **Pre-publish verification (fail closed)**:
     - `npm run typecheck`
     - `npm test`
     - `node --test .github/scripts/*.test.mjs`
  9. **Install and verify NSIS compiler**: installs `nsis.install` (`3.12.0`), verifies `makensis.exe /VERSION`, and exports `FERRY_MAKENSIS` and `FERRY_REQUIRE_NSIS=1`. Skipped when assets are already published.
  10. **Build, package, and smoke test**: runs `npm run package` and `npm run smoke:neutralino`. Skipped when assets are already published. `npm run package` refuses to run unless `bin/neutralino-win_x64.exe` matches the SHA-256 pinned in `scripts/lib/neutralinoBinary.mjs`.
  11. *(Optional / Dormant)* **SignPath Authenticode signing** (runs only when `vars.SIGNPATH_ORGANIZATION_ID != ''` and nothing is published yet):
      - Uploads `dist/Ferry-Setup-*.exe` via `actions/upload-artifact`.
      - Submits signing request via `signpath/github-action-submit-signing-request` (`SIGNPATH_API_TOKEN`, `SIGNPATH_ORGANIZATION_ID`, `project-slug: ferry`, `signing-policy-slug: release-signing`).
      - Regenerates `dist/latest.yml` via `node ./.github/scripts/regenerate-update-yml.js`.
  12. **Download published assets** (only when assets are already published): `gh release download` fetches the four assets into `dist/`, so the steps below work on exactly the files users already have.
  13. **Verify complete installer and update metadata** (both paths): asserts one `dist/Ferry-Setup-*.exe`, one `dist/Ferry-Portable-*-win-x64.zip`, nonempty `dist/latest.yml`, zero legacy `dist/Ferry-Neutralino-*` or `dist/latest-neutralino.yml` files, and runs `node ./.github/scripts/regenerate-update-yml.js --verify --version "$EXPECTED_VERSION"`.
  14. **Sign update manifest**: signs `dist/latest.yml` into `dist/latest.yml.sig` (see "Update manifest signing"). Skipped when assets are already published, so the published signature is never replaced.
  15. **Generate and upload WinGet manifests** (stable `X.Y.Z` versions only, skipped for prereleases): computes the installer SHA-256, runs `scripts/generate-winget-manifest.mjs`, and uploads `winget-manifests-<version>` via `actions/upload-artifact`.
  16. **Create verified public changelog commit**: runs `node .github/scripts/publish-public-release.mjs` using `RELEASE_TOKEN || GITHUB_TOKEN` and `PUBLIC_RELEASE_TOKEN`.
  17. **Publish signed-commit-backed public GitHub Release**: verifies any existing tag in `ThienNg65/ferry-release` points to `VERIFIED_SHA`. It creates the release with the four assets, or edits the title and notes of an existing release. It uploads assets only when nothing is published yet, and never with `--clobber`.
  18. **Trigger website rebuild**: sends a `POST` request to `secrets.VERCEL_DEPLOY_HOOK_URL` if configured.
  19. **Publish legacy bridge release**: unless `vars.PUBLISH_LEGACY_FERRY == 'false'`, uploads to `${{ github.repository }}` (`ThienNg65/ferry`) using `RELEASE_TOKEN || GITHUB_TOKEN` only the assets that release does not already have, never replacing one.
- **Action pinning**: every `uses:` in every workflow and in `.github/actions/` is a full commit SHA followed by a `# vX` comment, enforced by `.github/scripts/release-idempotent-workflow.test.mjs`. Dependabot (`.github/dependabot.yml`) opens one grouped `ci: bump ...` pull request a week for the workflows and the local composite action, rewriting both the SHA and the comment. Review it like any change to the release pipeline: these actions run with the release secrets, so read what the new version changed before merging. A new folder under `.github/actions/` must be added to the `directories` list (a test fails otherwise). To bump one by hand, resolve the new tag with `git ls-remote --tags https://github.com/<owner>/<repo> <tag>` (use the `^{}` line for annotated tags), replace the SHA, and keep the comment in step.

#### Manual Recovery (`workflow_dispatch`)
If `publish-assets` fails after Release Please has already created `ferry-vX.Y.Z`, re-run **Release** from the GitHub Actions UI using **Run workflow** and provide the existing tag name (e.g. `ferry-v1.4.0`). The `release-please` and `sync-public-readme` jobs are skipped, while `publish-assets` checks out the exact immutable tag and re-runs the typecheck and tests.

What happens next depends on what `ThienNg65/ferry-release` already holds for that tag:

| Release state | Recovery behaviour |
|---|---|
| No release, or a release with none of the four assets | Builds, smoke tests, signs and uploads as a normal run |
| All four assets (`Ferry-Setup-*.exe`, `Ferry-Portable-*-win-x64.zip`, `latest.yml`, `latest.yml.sig`) | Downloads them, re-verifies them, and only fills the gaps (release notes, WinGet manifests, the legacy bridge feed). No build, no smoke test, no signing, no upload to the public release |
| Some but not all of the four | Fails with the missing names. Delete the incomplete release by hand, then re-run |

Published assets are never replaced: a rebuild is not byte-identical, and users may already have downloaded the original, so replacing it would invalidate the hash and signature they hold. If a published asset is genuinely wrong, delete the release by hand and re-run; the next run builds a new one.

#### Secrets & Variables Scope
- `GITHUB_TOKEN` / `secrets.RELEASE_TOKEN`: Release Please PR/tag management and legacy bridge release asset uploads in `ThienNg65/ferry`.
- `secrets.PUBLIC_RELEASE_TOKEN`: Scoped token for `sync-public-readme` and publishing verified changelog commits and release assets to `ThienNg65/ferry-release`.
- `secrets.SIGNPATH_API_TOKEN` & `vars.SIGNPATH_ORGANIZATION_ID`: Optional SignPath Authenticode signing (dormant when `SIGNPATH_ORGANIZATION_ID` is unset).
- `secrets.VERCEL_DEPLOY_HOOK_URL`: Optional website rebuild trigger after public release publication.
- `secrets.FERRY_LICENSE_PUBLIC_KEY`: Ed25519 SPKI public key embedded in the sidecar. Required when `FERRY_RELEASE_BUILD=1`; the build rejects private keys.
- `secrets.FERRY_LICENSE_API_URL`: License service base URL embedded in the sidecar. Must use `https://` when `FERRY_RELEASE_BUILD=1`.
- `secrets.FERRY_UPDATE_PUBLIC_KEY`: Ed25519 SPKI public key the updater uses to verify `latest.yml.sig`. Embedded in the sidecar; required when `FERRY_RELEASE_BUILD=1` (also for `msix.yml`). Must be a dedicated key, not the license key.
- `secrets.UPDATE_SIGNING_PRIVATE_KEY`: The matching Ed25519 private key (PKCS8 PEM). Read only by the "Sign update manifest" step, never written to disk. The release fails when it is missing.
- `vars.PUBLISH_LEGACY_FERRY`: Set to `'false'` only when disabling legacy bridge asset uploads to `ThienNg65/ferry`.

#### Update manifest signing

##### What
Two halves of one Ed25519 keypair, plus the file they produce.

| Name | Kind | Who uses it | Where it lives |
|---|---|---|---|
| `UPDATE_SIGNING_PRIVATE_KEY` | Private (PKCS8 PEM). Never share it. | Only the "Sign update manifest" step in `release.yml`. It is never written to disk. | GitHub secret on `ThienNg65/ferry`, plus a copy in the password manager |
| `FERRY_UPDATE_PUBLIC_KEY` | Public (SPKI PEM). Safe to expose. | The sidecar build (`vite.sidecar.config.mts`) embeds it in the app. `release.yml` and `msix.yml` read it from the secret. | GitHub secret on `ThienNg65/ferry`, and baked into every release build |
| `latest.yml.sig` | Release asset (86 characters) | The updater in the installed app | Published next to `latest.yml` on the release |

`latest.yml.sig` is a base64url Ed25519 signature over the exact bytes of `latest.yml`. The private key creates it at release time. The public key, built into the app, checks it.

These keys are **only** for auto-update. They are unrelated to licensing and subscriptions, which use `FERRY_LICENSE_PUBLIC_KEY` and the license API. They must also be a separate keypair from the license key.

##### Why
`latest.yml` tells the updater which installer to download and which SHA-512 it must have. The installer and its hash come from the same feed, so anyone who can change the feed can change both and the hash check still passes. The signature adds a secret that the feed does not hold. Without the private key, a changed `latest.yml` fails verification and the app refuses to update.

Using a dedicated keypair keeps the blast radius small: a leaked update key cannot mint licenses, and a leaked license key cannot sign updates.

##### How to get the two keys
1. **Generate the pair once**, in your own terminal so the private key never appears in a chat or a CI log:
   ```powershell
   node scripts/license/generate-keypair.mjs
   ```
   It prints four blocks. Use only these two and ignore `KEY_ENCRYPTION_SECRET` and `KEY_DERIVATION_SECRET`, which belong to the website:

   | Printed block | Becomes |
   |---|---|
   | `LICENSE_PRIVATE_KEY` | `UPDATE_SIGNING_PRIVATE_KEY` |
   | `LICENSE_PUBLIC_KEY` | `FERRY_UPDATE_PUBLIC_KEY` |

   Run it fresh. Do not reuse your existing license keypair.
2. **Back up the private key** in the password manager before doing anything else. It cannot be recovered from the public key or from GitHub, which never shows a secret again after it is saved.
3. **Add both as repository secrets** on `ThienNg65/ferry`: Settings, Secrets and variables, Actions, New repository secret. Paste each value whole, including the `-----BEGIN ...-----` and `-----END ...-----` lines.
4. **Check them** by running a release. The "Sign update manifest" step must pass and `latest.yml.sig` must appear in the release assets. The step also verifies the new signature against `FERRY_UPDATE_PUBLIC_KEY`, so a private key that does not pair with the public key fails the release instead of publishing an update nobody can install.

##### How it behaves
| Situation | Result |
|---|---|
| Release build with both secrets set | `latest.yml.sig` is created, published, and verified by the app on every update check |
| Release build without `FERRY_UPDATE_PUBLIC_KEY` | The build fails with "FERRY_RELEASE_BUILD=1 requires FERRY_UPDATE_PUBLIC_KEY" |
| Release without `UPDATE_SIGNING_PRIVATE_KEY` | "Sign update manifest" fails and nothing is uploaded |
| Dev build, local run, ordinary PR CI | No key is embedded and the check is skipped, so nothing changes |
| App released before this feature | Ignores the `.sig` and installs the first signed release through the existing SHA-512 check |
| Installed app, `.sig` missing, malformed or not matching | The update check fails with "Update manifest signature is invalid (...)" and the security log records `updater.manifest_signature_invalid` |

Verification runs before the manifest is parsed, uses the same host and redirect checks as the manifest fetch, and caps the `.sig` at 1 KB.

##### Operating the keys
- **Rotation:** ship the new public key in a release signed with the old key, wait until users have updated, and only then switch `UPDATE_SIGNING_PRIVATE_KEY`. Switching both at once strands every client that still embeds the old key.
- **Lost private key:** nothing can sign a manifest that installed apps will accept. Those apps cannot update themselves and users must reinstall from the website. Generate a new pair, ship it in a fresh installer and rotate from there.
- **Leaked private key:** an attacker would also need to control the release feed, but treat it as serious. Rotate as above and ship the new public key quickly; installed apps keep trusting the old key until they update.
- **Failure symptoms:** "UPDATE_SIGNING_PRIVATE_KEY is not configured" or "does not match FERRY_UPDATE_PUBLIC_KEY" means the secrets are missing or are not a pair. Fix them and re-run **Release** with the existing tag.

---

## 5. Configuration Files

### `release-please-config.json`
Specifies package release type (`node`), tracks `VERSION` and `neutralino.config.json` (`$.version`) in `extra-files`, and maps commit types to human-readable changelog sections.

### `.release-please-manifest.json`
The source of truth for the current released version (e.g. `{".": "1.4.0"}`). Release Please reads this manifest instead of scanning remote git tags, so historical tag inconsistencies cannot corrupt SemVer.

---

## 6. Required GitHub Repository Settings

To allow `release-please` to manage pull requests automatically:
1. Navigate to **Settings** → **Actions** → **General** in the GitHub repository.
2. Under **Workflow permissions**, ensure **"Allow GitHub Actions to create and approve pull requests"** is checked.
3. If your GitHub organization restricts this permission, ensure `secrets.RELEASE_TOKEN` (a Personal Access Token with `repo` scope) is configured in repository secrets.

---

## 7. Manual Release Smoke Checklist

Automated CI covers unit tests, automation script tests, packaging, and `npm run smoke:neutralino`. It does not exercise interactive WebView2 UI flows. Before a release, or right after shipping it, check the packaged Windows app by hand:
1. Connect to an SSH/SFTP site and close the last connected tab via **X**, **middle-click**, and **`Ctrl+W`**; confirm **Site Management** returns in each case.
2. Open multiple tabs and verify closing individual and multiple tabs behaves cleanly.
3. Verify active-dialog behavior while closing tabs or disconnecting.
4. Focus the SSH terminal and verify **`Ctrl+W`** behavior.
5. Verify slow or disconnected SSH session teardown completes without hanging, then reconnect successfully.
6. Before each release, run `npm run smoke:neutralino` locally with `FERRY_SMOKE_LICENSE_TOKEN` set to a token minted for that machine by `scripts/license/mint-offline-token.mjs --billing one-time`. This exercises the live Pro log-tail path. Release CI deliberately does not hold the license signing key, so it only checks the unlicensed (Free, `PRO_REQUIRED`) behavior.

---

## 8. Documentation Maintenance

Whenever `.github/workflows/ci.yml` or `.github/workflows/release.yml` changes (triggers, jobs, verification steps, signing conditions, or publication targets), review and update this runbook and the **Releasing** section of `README.md` in the same PR.
