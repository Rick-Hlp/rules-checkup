#!/bin/sh
# macOS and Linux launcher. Use Node 22+, or a compatible Mira runtime.
set -eu
script_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
probe='process.exit(parseInt(process.versions.node, 10) < 22 || typeof WebSocket !== typeof Function ? 1 : 0)'

if command -v node >/dev/null 2>&1 && node -e "$probe" >/dev/null 2>&1; then
  exec node "$script_dir/checkup.mjs" "$@"
fi

mira_on_path=$(command -v Mira || command -v mira || true)
for runtime in "${MIRASIM_RUNTIME:-}" \
  "/Applications/Mira.app/Contents/MacOS/Mira" "${HOME}/Applications/Mira.app/Contents/MacOS/Mira" \
  "$mira_on_path" "/opt/Mira/mira" "/opt/Mira/Mira" "/opt/mira/mira" "/usr/lib/mira/mira" \
  "${HOME}/.local/bin/mira" "${HOME}/Applications"/Mira*.AppImage; do
  if [ -n "$runtime" ] && [ -f "$runtime" ] && [ -x "$runtime" ] &&
    ELECTRON_RUN_AS_NODE=1 "$runtime" -e "$probe" >/dev/null 2>&1; then
    export ELECTRON_RUN_AS_NODE=1
    exec "$runtime" "$script_dir/checkup.mjs" "$@"
  fi
done

printf '%s\n' 'Rules Checkup needs Node 22+ or a compatible Mira runtime. Set MIRASIM_RUNTIME to the Mira binary or AppImage for a custom install.' >&2
exit 69
