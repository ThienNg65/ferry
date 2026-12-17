#!/usr/bin/env bash
set -euo pipefail

has_nvidia=0
if [[ -r /proc/driver/nvidia/version || -d /sys/module/nvidia ]]; then
  has_nvidia=1
fi

is_wayland=0
if [[ "${XDG_SESSION_TYPE:-}" == "wayland" || -n "${WAYLAND_DISPLAY:-}" ]]; then
  is_wayland=1
fi

if [[ "$has_nvidia" -eq 1 && "$is_wayland" -eq 1 && -z "${WEBKIT_DISABLE_DMABUF_RENDERER+x}" ]]; then
  export WEBKIT_DISABLE_DMABUF_RENDERER=1
fi

script_path="$(readlink -f -- "${BASH_SOURCE[0]}" 2>/dev/null || printf '%s' "${BASH_SOURCE[0]}")"
script_dir="$(cd -- "$(dirname -- "$script_path")" && pwd -P)"

if [[ -x "$script_dir/lib/ferry/ferry" ]]; then
  exec "$script_dir/lib/ferry/ferry" "$@"
fi

if [[ -x "/app/lib/ferry/ferry" ]]; then
  exec "/app/lib/ferry/ferry" "$@"
fi

exec "/usr/lib/ferry/ferry" "$@"
