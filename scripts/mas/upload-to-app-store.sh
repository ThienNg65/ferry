#!/usr/bin/env bash
# Uploads a signed Mac App Store .pkg to App Store Connect with an App Store Connect API key.
#   bash scripts/mas/upload-to-app-store.sh [path/to/Ferry.pkg]   (default: dist/macos/Ferry.pkg)
#
# Inputs (environment):
#   ASC_KEY_ID      API key ID (App Store Connect > Users and Access > Integrations)
#   ASC_ISSUER_ID   issuer ID shown on the same page
#   ASC_KEY_P8      contents of the AuthKey_<key id>.p8 file
#   ASC_APP_ID      the app's numeric Apple ID (App Store Connect > App Information)
#   MAS_UPLOAD_DRY_RUN=1   print the upload command instead of running it; accepts an unsigned
#                          package, so it can be tried on the rehearsal output
# With any of the four ASC_* inputs missing, the upload is skipped with a warning and the script exits
# 0, so releases keep working until the account owner adds them.
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
pkg="${1:-$root/dist/macos/Ferry.pkg}"
warn() { if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::warning::$1"; else echo "WARNING: $1" >&2; fi; }

missing=()
for v in ASC_KEY_ID ASC_ISSUER_ID ASC_KEY_P8 ASC_APP_ID; do
  [ -n "${!v:-}" ] || missing+=("$v")
done
if [ "${#missing[@]}" -gt 0 ]; then
  warn "App Store Connect upload skipped: ${missing[*]} not set"
  exit 0
fi
[ -f "$pkg" ] || { echo "Package not found: $pkg" >&2; exit 1; }
[[ "$ASC_APP_ID" =~ ^[0-9]+$ ]] || { echo "ASC_APP_ID must be the app's numeric Apple ID" >&2; exit 1; }

# Uploading an unsigned or self-signed package only fails later, inside Apple's processing.
if ! pkgutil --check-signature "$pkg" >/dev/null; then
  [ "${MAS_UPLOAD_DRY_RUN:-}" = 1 ] || { echo "Package is not signed: $pkg" >&2; exit 1; }
  warn "Package is not signed; continuing because this is a dry run"
fi

# The bundle ID and versions altool needs are recorded in the package's Distribution file.
work="$(mktemp -d "${TMPDIR:-/tmp}/ferry-mas-upload.XXXXXX")"
trap 'rm -rf "$work"' EXIT
pkgutil --expand "$pkg" "$work/expanded"
bundle() { xmllint --xpath "string(//bundle[@path='Ferry.app']/@$1)" "$work/expanded/Distribution"; }
bundle_id="$(bundle id)"
short_version="$(bundle CFBundleShortVersionString)"
build_version="$(bundle CFBundleVersion)"
for value in "$bundle_id" "$short_version" "$build_version"; do
  [ -n "$value" ] || { echo "Could not read the bundle ID and versions from $pkg" >&2; exit 1; }
done
echo "Uploading $bundle_id $short_version ($build_version) from $pkg"

# Option names as listed by `xcrun altool --help` in Xcode 26.
cmd=(xcrun altool --upload-package "$pkg" --platform macos
  --apple-id "$ASC_APP_ID" --bundle-id "$bundle_id"
  --bundle-short-version-string "$short_version" --bundle-version "$build_version"
  --api-key "$ASC_KEY_ID" --api-issuer "$ASC_ISSUER_ID")
if [ "${MAS_UPLOAD_DRY_RUN:-}" = 1 ]; then
  echo "Dry run: ${cmd[*]}"
  exit 0
fi

# altool finds the key as AuthKey_<key id>.p8 in API_PRIVATE_KEYS_DIR; the work dir is deleted on exit.
mkdir -m 700 "$work/private_keys"
(umask 077 && printf '%s\n' "$ASC_KEY_P8" > "$work/private_keys/AuthKey_$ASC_KEY_ID.p8")
# A failed or interrupted upload may still have reached Apple. Re-running only the upload job sends
# the same package and build number again, which App Store Connect rejects if it already has it.
if ! API_PRIVATE_KEYS_DIR="$work/private_keys" "${cmd[@]}"; then
  # A received build can take a while to appear in App Store Connect, so its absence proves nothing.
  msg="Upload of $short_version ($build_version) failed, but Apple may still have received it. To retry, start a new run of this workflow (Run workflow with upload) from the release tag (Use workflow from > Tags, e.g. ferry-v$short_version), never the default branch, which may have moved on: it builds a higher number than any earlier run, so it is safe either way. A re-run of this run keeps its run number and could fall below a build uploaded since. Re-run only this job (same build $build_version) only if App Store Connect's upload status or Apple's processing email confirms the build was not received; if that stays unclear, ask Apple Developer Support."
  if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::error::$msg"; else echo "$msg" >&2; fi
  exit 1
fi
