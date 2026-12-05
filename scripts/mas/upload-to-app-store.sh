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
key_dir="$HOME/.appstoreconnect/private_keys"
key_file="$key_dir/AuthKey_$ASC_KEY_ID.p8"
wrote_key=''
trap 'rm -rf "$work"; [ -z "$wrote_key" ] || rm -f "$key_file"' EXIT
pkgutil --expand "$pkg" "$work/expanded"
bundle() { xmllint --xpath "string(//bundle[@path='Ferry.app']/@$1)" "$work/expanded/Distribution"; }
bundle_id="$(bundle id)"
short_version="$(bundle CFBundleShortVersionString)"
build_version="$(bundle CFBundleVersion)"
for value in "$bundle_id" "$short_version" "$build_version"; do
  [ -n "$value" ] || { echo "Could not read the bundle ID and versions from $pkg" >&2; exit 1; }
done
echo "Uploading $bundle_id $short_version ($build_version) from $pkg"

cmd=(xcrun altool --upload-package "$pkg" --type macos
  --apple-id "$ASC_APP_ID" --bundle-id "$bundle_id"
  --bundle-short-version-string "$short_version" --bundle-version "$build_version"
  --apiKey "$ASC_KEY_ID" --apiIssuer "$ASC_ISSUER_ID")
if [ "${MAS_UPLOAD_DRY_RUN:-}" = 1 ]; then
  echo "Dry run: ${cmd[*]}"
  exit 0
fi

# altool reads the key from this directory, found by its file name. A key already there (a developer's
# own) is used as is and left in place.
if [ ! -f "$key_file" ]; then
  mkdir -p "$key_dir"
  wrote_key=1
  (umask 077 && printf '%s\n' "$ASC_KEY_P8" > "$key_file")
fi
"${cmd[@]}"
