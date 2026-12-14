#!/usr/bin/env bash
# Build Blender assets headless, export GLB to public/models, render previews, run checks.
#   art/build.sh                       all assets
#   art/build.sh pagoda                one asset
#   art/build.sh pagoda --update-budget
#   art/build.sh pagoda --no-render    skip preview renders
set -euo pipefail
cd "$(dirname "$0")/.."
BLENDER="${BLENDER:-/opt/homebrew/bin/blender}"
ASSETS=(pagoda core lantern gate bridge rocks)
if [[ $# -gt 0 && "$1" != --* ]]; then ASSETS=("$1"); shift; fi
BUILD_FLAGS=(); CHECK_FLAGS=()
for a in "$@"; do
  case "$a" in
    --update-budget) CHECK_FLAGS+=("$a") ;;
    --no-render) BUILD_FLAGS+=("$a") ;;
  esac
done
status=0
for asset in "${ASSETS[@]}"; do
  log="art/out/$asset/blender.log"
  mkdir -p "art/out/$asset"
  echo "== build $asset"
  "$BLENDER" -b --factory-startup --python-exit-code 1 --python "art/build_$asset.py" -- ${BUILD_FLAGS[@]+"${BUILD_FLAGS[@]}"} >"$log" 2>&1 \
    || { echo "BUILD FAILED, see $log"; tail -20 "$log"; status=1; continue; }
  grep -E "BUILD_OK" "$log"
  if grep -qE "^Traceback|Error:" "$log"; then echo "errors in $log"; grep -E -A3 "^Traceback|Error:" "$log" | head -20; status=1; fi
  echo "== check $asset"
  "$BLENDER" -b --factory-startup --python-exit-code 1 --python art/check.py -- "$asset" ${CHECK_FLAGS[@]+"${CHECK_FLAGS[@]}"} 2>&1 \
    | sed -n '/^{/,/^CHECK_/p' || status=1
done
exit $status
