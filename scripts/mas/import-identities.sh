#!/usr/bin/env bash
# Imports the Mac App Store signing identities into a temporary keychain and appends the FERRY_MAS_*
# variables that scripts/pack-macos.mjs reads to MAS_ENV_FILE, one KEY=VALUE per line.
# Used by .github/workflows/mas.yml for real builds and by scripts/mas/rehearse-signing.sh.
#
# Inputs (environment):
#   MAS_APP_CERT_P12, MAS_APP_CERT_PASSWORD             base64 .p12 + password (required)
#   MAS_INSTALLER_CERT_P12, MAS_INSTALLER_CERT_PASSWORD base64 .p12 + password (required)
#   MAS_PROFILE_BASE64                                  base64 .provisionprofile (optional)
#   MAS_KEYCHAIN                                        keychain path to create (required)
#   MAS_ENV_FILE                                        file to append KEY=VALUE lines to, e.g.
#                                                       $GITHUB_ENV (required)
#   MAS_WORK_DIR                                        where decoded files go (default: keychain's dir)
#   MAS_ALLOW_UNTRUSTED=1                               accept identities macOS does not trust
#                                                       (self-signed rehearsal only)
set -euo pipefail

for v in MAS_APP_CERT_P12 MAS_APP_CERT_PASSWORD MAS_INSTALLER_CERT_P12 MAS_INSTALLER_CERT_PASSWORD MAS_KEYCHAIN MAS_ENV_FILE; do
  [ -n "${!v:-}" ] || { echo "::error::$v is not set" >&2; exit 1; }
done
keychain="$MAS_KEYCHAIN"
work="${MAS_WORK_DIR:-$(dirname "$keychain")}"
mkdir -p "$work"

password="$(uuidgen)"
# Workflow commands are read from stdout.
[ -n "${GITHUB_ACTIONS:-}" ] && echo "::add-mask::$password"
security create-keychain -p "$password" "$keychain"
security set-keychain-settings -lut 3600 "$keychain"
security unlock-keychain -p "$password" "$keychain"
# codesign and productbuild only find identities in the search list.
security list-keychains -d user -s "$keychain" $(security list-keychains -d user | tr -d '"')

app_p12="$work/app.p12"
installer_p12="$work/installer.p12"
trap 'rm -f "$app_p12" "$installer_p12"' EXIT
printf '%s' "$MAS_APP_CERT_P12" | base64 --decode > "$app_p12"
printf '%s' "$MAS_INSTALLER_CERT_P12" | base64 --decode > "$installer_p12"
security import "$app_p12" -k "$keychain" -P "$MAS_APP_CERT_PASSWORD" -T /usr/bin/codesign -T /usr/bin/security
security import "$installer_p12" -k "$keychain" -P "$MAS_INSTALLER_CERT_PASSWORD" -T /usr/bin/productbuild -T /usr/bin/productsign
security set-key-partition-list -S apple-tool:,apple: -s -k "$password" "$keychain" >/dev/null

# Installer certs are issued as "3rd Party Mac Developer Installer" (older) or "Mac Installer
# Distribution" (current). -v keeps only identities macOS trusts; parse with grep -E because BSD sed
# has no portable alternation.
if [ "${MAS_ALLOW_UNTRUSTED:-}" = 1 ]; then
  identities="$(security find-identity "$keychain")"
else
  identities="$(security find-identity -v "$keychain")"
fi
pick() { echo "$identities" | grep -E "\"($1):" | head -1 | sed 's/^[^"]*"\([^"]*\)".*/\1/' || true; }
app_identity="$(pick 'Apple Distribution|3rd Party Mac Developer Application')"
installer_identity="$(pick '3rd Party Mac Developer Installer|Mac Installer Distribution')"
[ -n "$app_identity" ] || { echo "::error::No application identity found in the imported .p12" >&2; exit 1; }
[ -n "$installer_identity" ] || { echo "::error::No installer identity found in the imported .p12" >&2; exit 1; }

{
  echo "FERRY_MAS_KEYCHAIN=$keychain"
  echo "FERRY_MAS_APP_IDENTITY=$app_identity"
  echo "FERRY_MAS_INSTALLER_IDENTITY=$installer_identity"
  if [ -n "${MAS_PROFILE_BASE64:-}" ]; then
    printf '%s' "$MAS_PROFILE_BASE64" | base64 --decode > "$work/Ferry.provisionprofile"
    echo "FERRY_MAS_PROFILE=$work/Ferry.provisionprofile"
  fi
} >> "$MAS_ENV_FILE"
echo "Imported: $app_identity / $installer_identity"
