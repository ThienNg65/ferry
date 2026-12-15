# macOS native shell (Mac App Store build)

On macOS Ferry runs as a native Swift app (`macos/`) that hosts the Vue UI in a `WKWebView` and the Node sidecar over stdio. Windows and Linux still use Neutralino. The Mac App Store build is sandboxed, so a few behaviours differ.

**Requirements:** macOS 13.5+ (Node 24's minimum). Mac App Store users on older macOS keep their last installed build.

## Build and check

The default package excludes development and self-test hooks. Use the static smoke path for this release-like artifact:

```bash
npm run pack:macos
npm run smoke:macos -- --skip-launch
```

For local runtime smoke tests, explicitly build an ad-hoc artifact with isolated development hooks. Never distribute this artifact:

```bash
node scripts/pack-macos.mjs --dev-hooks
npm run smoke:macos
node scripts/smoke-macos-package.mjs --arch x86_64
node scripts/smoke-macos-external-url.mjs
```

`--dev-hooks` is permitted only for ad-hoc builds without a provisioning profile. Signed builds reject it, and packaging verifies the compiled hook policy in both universal slices. The macOS CI external-link job uses this disposable ad-hoc path; the Mac App Store workflow does not enable development hooks.

## Store packaging (Phase 3)

`npm run pack:macos` also does the store signing and packaging: it embeds the provisioning profile, signs inside-out (nested code with the child entitlements, then the app, never `--deep`) and runs `productbuild` to make the `.pkg`. Every input is optional (`--sign <identity>` overrides the app identity):

| Variable | Purpose |
| --- | --- |
| `FERRY_MAS_APP_IDENTITY` | Apple Distribution / 3rd Party Mac Developer Application identity. Unset: ad-hoc. |
| `FERRY_MAS_INSTALLER_IDENTITY` | 3rd Party Mac Developer Installer identity. Unset: `Ferry-unsigned.pkg`, not uploadable. |
| `FERRY_MAS_PROFILE` | Mac App Store `.provisionprofile`; embedded, and its application and team identifiers are added to the signing entitlements. |
| `FERRY_MAS_KEYCHAIN` | Keychain that holds the identities (the CI temporary keychain). |
| `FERRY_BUILD_NUMBER` | `CFBundleVersion`; must increase on every App Store upload (CI uses `<run number>.<run attempt>`, so a re-run never reuses one). |

`.github/workflows/mas.yml` builds unsigned on pull requests and signed on a manual run with `sign` (release builds are off until macOS ships paid). Until the signing secrets exist, a build runs unsigned with a warning (and skips the upload) instead of failing; a manual run that asks for signing still fails if any is missing. It reads the secrets `MAS_APP_CERT_P12`, `MAS_APP_CERT_PASSWORD`, `MAS_INSTALLER_CERT_P12`, `MAS_INSTALLER_CERT_PASSWORD` and `MAS_PROFILE_BASE64` (the files base64-encoded).

### Signing rehearsal

`bash scripts/mas/rehearse-signing.sh [--skip-build]` runs the signed path without Apple certificates. It generates throwaway self-signed application and installer identities and a fake provisioning profile, imports them with the same `scripts/mas/import-identities.sh` the release build uses, then signs, packages and checks the result. Its output goes to `dist/macos-rehearsal`, so it never replaces a real build in `dist/macos`. The `rehearse-signing` job in `mas.yml` runs it on manual (`workflow_dispatch`) runs with `MAS_REHEARSAL_TRUST=1`, which trusts the certificates for the run so the installer signature is exercised too; the script accepts that only on GitHub Actions, whose runners are discarded with the trust still in place. Locally the `.pkg` is left unsigned and that check is skipped. A passing rehearsal proves the scripts and workflow, not App Store acceptance: `TeamIdentifier` stays unset and the profile is not signed by Apple.

## App Store Connect upload (Phase 4)

The `upload` job in `mas.yml` runs only on a manual run with `upload` (which also signs) started from a `ferry-v*` release tag; published releases do not trigger it. It runs in the `app-store` GitHub environment: give that environment a required reviewer and keep the `ASC_*` secrets there, not at repository level, so a run from any other ref never receives the upload key. It downloads the signed `Ferry.pkg` and runs `scripts/mas/upload-to-app-store.sh`, which reads the bundle ID and versions from the package and uploads it with `xcrun altool --upload-package`. It needs these secrets, and skips with a warning while any is missing:

| Secret | Value |
| --- | --- |
| `ASC_KEY_ID` | App Store Connect API key ID (Users and Access > Integrations). |
| `ASC_ISSUER_ID` | Issuer ID from the same page. |
| `ASC_KEY_P8` | Contents of the downloaded `AuthKey_<key id>.p8`. |
| `ASC_APP_ID` | The app's numeric Apple ID (the app's App Information page). |

The script refuses unsigned packages. `MAS_UPLOAD_DRY_RUN=1` prints the upload command instead of running it and accepts an unsigned package, so the version extraction can be tried on the rehearsal output. An upload only succeeds with a package signed by the real certificates for an app record that exists in App Store Connect.

If an upload fails or the job is interrupted, Apple may still have received the build, and a received build can take a while to appear in App Store Connect, so not seeing it there proves nothing. To retry, start a new run of the workflow (**Run workflow** with `upload`) and pick the release tag (for example `ferry-v1.9.1`) under **Use workflow from**. Do not start it from the default branch: a manual run builds the ref selected there, and if `main` has moved on since the release it would upload a different commit. The new run's build number (`<run number>.<attempt>`) is higher than any earlier run's, which is safe either way. Re-running an older run keeps its run number, so after a later build has been uploaded it would produce a lower build number, which App Store Connect rejects. **Re-run failed jobs** uploads the same package and build number again, so use it only when App Store Connect's upload status or Apple's processing email confirms the build was not received. If that stays unclear, ask Apple Developer Support.

## Sandbox behaviour

| Area | Behaviour |
| --- | --- |
| Folders and files | Only what you pick in a system dialog or drop on the window. Picks are stored as security-scoped bookmarks (`fs-access.json`) and restored at launch, before the sidecar starts, so the sidecar inherits access. |
| SSH private keys | Pick the key file in the site form. Generated keys are written to the app container's `~/.ssh` (the real home is not writable). The built-in generator is used if `ssh-keygen` is unavailable. |
| `~/.ssh/config` import | The sandbox hides the real file. Import sites shows **Choose ~/.ssh/config…**; the picked file is parsed. |
| SSH agent | Not verified in the sandbox. Expect it to be unavailable; use key files. A narrow socket exception can be evaluated later. |
| Finder drag and drop | The shell reads dragged file URLs, keeps access to them, and the page resolves dropped files to real paths, so large files do not hit the 16 MB staging limit. Needs a manual check with a real drag. |
| Updates | Disabled; the store delivers updates. `UpdateState.managedBy` hides the controls. |
| Keychain | Master key lives in the login Keychain under service `js.ferry.app`. |
| Monitor | Needs a Linux `/proc` on the remote host (same as other platforms). |
| Companion AI | Google Gemini (your own key) only. Ferry Pro Managed AI is left out, because its token is sold outside In-App Purchase (App Review Guideline 3.1.1); a saved Ferry Pro choice reads as off and its key is kept. |

## Keychain prompts on development builds

Ad-hoc signed builds (`pack-macos.mjs` default) get a new code hash on every rebuild, so macOS asks for the login password when the app reads its master key. This only affects developers rebuilding locally. Release builds are signed with a stable Apple identity (Phase 3), so end users are not prompted. Touch ID is not offered for this read: it needs the data-protection keychain, which requires a provisioning profile.
