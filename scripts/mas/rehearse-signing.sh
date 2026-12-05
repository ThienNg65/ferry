#!/usr/bin/env bash
# Rehearses the signed Mac App Store path without Apple certificates: generates throwaway self-signed
# application and installer identities plus a fake provisioning profile, then runs the same import
# (scripts/mas/import-identities.sh), signing and packaging (scripts/pack-macos.mjs) and checks that a
# real release build uses. It proves the scripts and workflow plumbing, not App Store acceptance: the
# identities are self-signed and the profile is not signed by Apple.
#   bash scripts/mas/rehearse-signing.sh [pack-macos args, e.g. --skip-build]
# Output goes to dist/macos-rehearsal, never dist/macos, so it cannot replace a real build.
#
# MAS_REHEARSAL_TRUST=1 trusts the throwaway certificates for the run (sudo, admin trust domain) and
# removes that trust afterwards; a failed removal fails the run. It is accepted only on GitHub Actions,
# whose hosted runners are discarded after the job, so an interrupted run cannot leave trust behind on
# a developer Mac. Without it macOS does not trust the identities, so the import accepts untrusted
# identities and productbuild, which insists on a trusted installer identity, builds an unsigned .pkg
# instead; the .pkg signing checks are then skipped.
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
work="$(mktemp -d "${TMPDIR:-/tmp}/ferry-mas-rehearsal.XXXXXX")"
keychain="$work/rehearsal.keychain-db"
team='REHEARSAL0'
bundle_id="$(plutil -extract CFBundleIdentifier raw -o - "$root/build/mas/Info.plist.template" 2>/dev/null || echo js.ferry.app)"
out_dir="dist/macos-rehearsal"
trusted=''
if [ "${MAS_REHEARSAL_TRUST:-}" = 1 ]; then
  if [ "${GITHUB_ACTIONS:-}" != true ]; then
    echo "MAS_REHEARSAL_TRUST=1 is only for GitHub Actions runners; run without it locally" >&2
    rm -rf "$work"
    exit 1
  fi
  trusted=1
fi

cleanup() {
  local status=$?
  if [ -n "$trusted" ]; then
    for name in app installer; do
      # Only certificates that were trusted have a marker; their removal must succeed.
      [ -f "$work/$name.trusted" ] || continue
      if ! sudo security remove-trusted-cert -d "$work/$name.crt"; then
        echo "FAIL  could not remove trust for the rehearsal $name certificate" >&2
        status=1
      fi
    done
  fi
  security delete-keychain "$keychain" 2>/dev/null || true
  rm -rf "$work"
  exit "$status"
}
trap cleanup EXIT

# --- 1. Throwaway identities, named like the real ones so the identity lookup is exercised. ---
make_identity() { # <name> <common name> <extended key usage> <trust policy>
  local name="$1" cn="$2" eku="$3" policy="$4"
  cat > "$work/$name.cnf" <<EOF
[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = $cn
OU = $team
O = Ferry Rehearsal
[ext]
basicConstraints = critical, CA:false
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, $eku
EOF
  openssl req -x509 -newkey rsa:2048 -nodes -days 2 -config "$work/$name.cnf" \
    -keyout "$work/$name.key" -out "$work/$name.crt" 2>"$work/openssl.log" \
    || { cat "$work/openssl.log" >&2; exit 1; }
  # macOS `security import` needs the legacy PKCS#12 algorithms; OpenSSL 3+ needs -legacy for them.
  openssl pkcs12 -export -legacy -inkey "$work/$name.key" -in "$work/$name.crt" -passout pass:rehearsal \
    -out "$work/$name.p12" 2>/dev/null \
    || openssl pkcs12 -export -inkey "$work/$name.key" -in "$work/$name.crt" -passout pass:rehearsal \
      -out "$work/$name.p12"
  if [ -n "$trusted" ]; then
    sudo security add-trusted-cert -d -r trustRoot -p "$policy" -p basic -k /Library/Keychains/System.keychain "$work/$name.crt"
    touch "$work/$name.trusted"
  fi
}
# Common names stay under X.509's 64-character limit.
make_identity app "3rd Party Mac Developer Application: Rehearsal ($team)" codeSigning codeSign
# 1.2.840.113635.100.4.13 is Apple's package-signing extended key usage.
make_identity installer "3rd Party Mac Developer Installer: Rehearsal ($team)" 1.2.840.113635.100.4.13 pkgSign

# --- 2. Fake provisioning profile: a CMS-signed plist shaped like Apple's. ---
cat > "$work/profile.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Name</key><string>Ferry Rehearsal</string>
  <key>TeamIdentifier</key><array><string>$team</string></array>
  <key>Entitlements</key>
  <dict>
    <key>com.apple.application-identifier</key><string>$team.$bundle_id</string>
    <key>com.apple.developer.team-identifier</key><string>$team</string>
  </dict>
</dict>
</plist>
EOF
openssl cms -sign -binary -nodetach -outform DER -in "$work/profile.plist" \
  -signer "$work/app.crt" -inkey "$work/app.key" -out "$work/rehearsal.provisionprofile"

# --- 3. The real import script, fed the way the workflow feeds it from secrets. ---
MAS_APP_CERT_P12="$(base64 < "$work/app.p12")" \
MAS_APP_CERT_PASSWORD=rehearsal \
MAS_INSTALLER_CERT_P12="$(base64 < "$work/installer.p12")" \
MAS_INSTALLER_CERT_PASSWORD=rehearsal \
MAS_PROFILE_BASE64="$(base64 < "$work/rehearsal.provisionprofile")" \
MAS_KEYCHAIN="$keychain" \
MAS_WORK_DIR="$work" \
MAS_ENV_FILE="$work/env" \
MAS_ALLOW_UNTRUSTED="$([ -n "$trusted" ] && echo 0 || echo 1)" \
  bash "$root/scripts/mas/import-identities.sh"
echo "Imported identities ($([ -n "$trusted" ] && echo 'trusted, same lookup as a release build' || echo 'untrusted')):"
sed 's/^/  /' "$work/env"
# Read KEY=VALUE literally, as GitHub Actions reads $GITHUB_ENV: identity names contain spaces and
# parentheses, so the file must not be sourced.
while IFS='=' read -r key value; do export "$key=$value"; done < "$work/env"
if [ -z "$trusted" ]; then
  echo "Installer identity is untrusted: building an unsigned .pkg (set MAS_REHEARSAL_TRUST=1 to sign it)"
  unset FERRY_MAS_INSTALLER_IDENTITY
fi

# --- 4. The real signing and packaging. ---
# Our --out comes first, so it wins over any --out in the caller's arguments.
node "$root/scripts/pack-macos.mjs" --out "$out_dir" "$@"

# --- 5. The checks a signed release build runs, plus what this rehearsal can prove. ---
app="$root/$out_dir/Ferry.app"
fail=0
check() { if eval "$2"; then echo "PASS  $1"; else echo "FAIL  $1"; fail=1; fi; }

node "$root/scripts/smoke-macos-package.mjs" --app "$app" --skip-launch || fail=1
details="$(codesign -dvv "$app" 2>&1)"
node_details="$(codesign -dvv "$app/Contents/Resources/node" 2>&1)"
ents="$(codesign -d --entitlements - --xml "$app" 2>/dev/null)"
check 'app signed by the rehearsal identity' 'grep -qF "Authority=$FERRY_MAS_APP_IDENTITY" <<<"$details"'
check 'node signed by the rehearsal identity' 'grep -qF "Authority=$FERRY_MAS_APP_IDENTITY" <<<"$node_details"'
# codesign takes TeamIdentifier only from Apple-issued certificates, so self-signed shows "not set".
echo "INFO  $(grep -m1 '^TeamIdentifier=' <<<"$details" || echo 'TeamIdentifier=?') (Apple certificates set it)"
check 'provisioning profile embedded' 'cmp -s "$FERRY_MAS_PROFILE" "$app/Contents/embedded.provisionprofile"'
check 'application-identifier merged from the profile' 'grep -qF "$team.$bundle_id" <<<"$ents"'
check 'team-identifier merged from the profile' 'grep -q com.apple.developer.team-identifier <<<"$ents"'
check 'sandbox entitlements kept' 'grep -q com.apple.security.app-sandbox <<<"$ents"'
if [ -n "$trusted" ]; then
  pkg="$root/$out_dir/Ferry.pkg"
  pkg_sig="$(pkgutil --check-signature "$pkg" 2>&1 || true)"
  check '.pkg signed by the rehearsal installer identity' 'grep -qF "$FERRY_MAS_INSTALLER_IDENTITY" <<<"$pkg_sig"'
else
  pkg="$root/$out_dir/Ferry-unsigned.pkg"
  echo "SKIP  .pkg signature (installer identity untrusted)"
fi
check '.pkg payload holds Ferry.app' 'pkgutil --payload-files "$pkg" | grep -q "Ferry.app/Contents/MacOS/Ferry"'

if [ "$fail" -ne 0 ]; then
  echo "Signing rehearsal failed"
  exit 1
fi
echo "Signing rehearsal passed (self-signed identities; not uploadable)"
