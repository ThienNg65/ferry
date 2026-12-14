#!/usr/bin/env bash
set -u

out="$(cd "${1:?Usage: test-containers.sh <outdir> [docker-cli]}" && pwd)"
docker="${2:-docker}"
fail=0
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

ok() { echo "  [ok]   $1"; }
bad() { echo "  [FAIL] $1"; fail=$((fail + 1)); }
check() {
  if eval "$2" >/dev/null 2>&1; then
    ok "$1"
  else
    bad "$1"
  fi
}
step() {
  if $docker exec "$1" bash -c "$3" >"$tmp/step.log" 2>&1; then
    ok "$2"
  else
    bad "$2"
    sed 's/^/         /' "$tmp/step.log" | tail -10
  fi
}

deb="$(ls "$out"/ferry_*.deb 2>/dev/null | head -n 1)"
rpm="$(ls "$out"/ferry-*.rpm 2>/dev/null | head -n 1)"

if [[ -n "$deb" ]]; then
  echo "== Inspecting .deb ($deb)"
  check "deb lists /usr/bin/ferry, /usr/lib/ferry/ferry, bin/node, sidecar/index.cjs, .packaged, desktop, metainfo" \
    "dpkg-deb -c '$deb' | grep -q 'usr/bin/ferry$' && dpkg-deb -c '$deb' | grep -q 'usr/lib/ferry/ferry$' && dpkg-deb -c '$deb' | grep -q 'usr/lib/ferry/bin/node$' && dpkg-deb -c '$deb' | grep -q 'usr/lib/ferry/sidecar/index.cjs$' && dpkg-deb -c '$deb' | grep -q 'usr/lib/ferry/.packaged$' && dpkg-deb -c '$deb' | grep -q 'usr/share/applications/com.ferryssh.Ferry.desktop$' && dpkg-deb -c '$deb' | grep -q 'usr/share/metainfo/com.ferryssh.Ferry.metainfo.xml$'"
  check "deb declares GTK4, WebKitGTK 6.0, libsecret-tools, xdg-utils" \
    "dpkg-deb -f '$deb' Depends | grep -q 'libwebkitgtk-6.0-4' && dpkg-deb -f '$deb' Depends | grep -q 'libgtk-4-1' && dpkg-deb -f '$deb' Depends | grep -q 'libsecret-tools' && dpkg-deb -f '$deb' Depends | grep -q 'xdg-utils'"
  check "deb contains no Win32 koffi artifacts" \
    "! dpkg-deb -c '$deb' | grep -iE 'koffi|\.dll$|\.exe$'"

  echo "== Ubuntu 24.04 container install/remove/purge"
  deb_container="ferry-deb-test-$$"
  deb_name="$(basename "$deb")"
  $docker rm -f "$deb_container" >/dev/null 2>&1 || true
  $docker run -d --name "$deb_container" -v "$out:/pkg:ro" ubuntu:24.04 sleep infinity >/dev/null
  step "$deb_container" "apt-get install .deb" \
    "apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y /pkg/$deb_name desktop-file-utils"
  step "$deb_container" "installed files and executable permissions" \
    "test -x /usr/bin/ferry && test -x /usr/lib/ferry/ferry && test -x /usr/lib/ferry/bin/node && test -f /usr/lib/ferry/sidecar/index.cjs && test -f /usr/lib/ferry/renderer/index.html && test -f /usr/lib/ferry/.packaged"
  step "$deb_container" "desktop entry validates" \
    "desktop-file-validate /usr/share/applications/com.ferryssh.Ferry.desktop"
  step "$deb_container" "all shared libraries resolve via ldd" \
    "if ldd /usr/lib/ferry/ferry | grep -q 'not found'; then ldd /usr/lib/ferry/ferry; exit 1; fi"
  step "$deb_container" "dpkg -r and dpkg -P remove package cleanly" \
    "dpkg -r ferry && dpkg -P ferry && test ! -e /usr/bin/ferry && test ! -e /usr/lib/ferry/ferry"
  $docker rm -f "$deb_container" >/dev/null 2>&1 || true
else
  bad "No .deb artifact found in $out"
fi

if [[ -n "$rpm" ]]; then
  echo "== Inspecting .rpm ($rpm)"
  check "rpm lists /usr/bin/ferry, /usr/lib/ferry/ferry, bin/node, sidecar/index.cjs, .packaged, desktop, metainfo" \
    "rpm -qpl '$rpm' | grep -q '^/usr/bin/ferry$' && rpm -qpl '$rpm' | grep -q '^/usr/lib/ferry/ferry$' && rpm -qpl '$rpm' | grep -q '^/usr/lib/ferry/bin/node$' && rpm -qpl '$rpm' | grep -q '^/usr/lib/ferry/sidecar/index.cjs$' && rpm -qpl '$rpm' | grep -q '^/usr/lib/ferry/.packaged$' && rpm -qpl '$rpm' | grep -q '^/usr/share/applications/com.ferryssh.Ferry.desktop$' && rpm -qpl '$rpm' | grep -q '^/usr/share/metainfo/com.ferryssh.Ferry.metainfo.xml$'"
  check "rpm requires webkitgtk6.0, gtk4, libsecret, xdg-utils" \
    "rpm -qp --requires '$rpm' | grep -q 'webkitgtk6.0' && rpm -qp --requires '$rpm' | grep -q 'gtk4' && rpm -qp --requires '$rpm' | grep -q 'libsecret' && rpm -qp --requires '$rpm' | grep -q 'xdg-utils'"
  check "rpm contains no Win32 koffi artifacts" \
    "! rpm -qpl '$rpm' | grep -iE 'koffi|\.dll$|\.exe$'"

  echo "== Fedora container install/remove"
  rpm_name="$(basename "$rpm")"
  $docker run --rm -v "$out:/pkg:ro" fedora:41 bash -c "
    set -euo pipefail
    dnf install -y /pkg/$rpm_name desktop-file-utils >/tmp/install.log 2>&1 || { cat /tmp/install.log; exit 1; }
    test -x /usr/bin/ferry || exit 1
    test -x /usr/lib/ferry/ferry || exit 1
    test -x /usr/lib/ferry/bin/node || exit 1
    test -f /usr/lib/ferry/sidecar/index.cjs || exit 1
    test -f /usr/lib/ferry/renderer/index.html || exit 1
    test -f /usr/lib/ferry/.packaged || exit 1
    desktop-file-validate /usr/share/applications/com.ferryssh.Ferry.desktop || exit 1
    if ldd /usr/lib/ferry/ferry | grep -q 'not found'; then
      ldd /usr/lib/ferry/ferry
      exit 1
    fi
    rpm -V ferry || exit 1
    dnf remove -y ferry >/tmp/remove.log 2>&1 || { cat /tmp/remove.log; exit 2; }
    test ! -e /usr/bin/ferry || exit 2
    test ! -e /usr/lib/ferry/ferry || exit 2
    echo RPM-OK
  " >"$tmp/rpm.log" 2>&1
  rpm_code=$?
  check "Fedora dnf install, verify, ldd, and dnf remove succeed (exit $rpm_code)" \
    "test $rpm_code -eq 0 && grep -q 'RPM-OK' '$tmp/rpm.log'"
  if [[ "$rpm_code" -ne 0 ]]; then
    sed 's/^/         /' "$tmp/rpm.log" | tail -10
  fi
else
  bad "No .rpm artifact found in $out"
fi

echo "== $fail failed"
exit "$fail"
