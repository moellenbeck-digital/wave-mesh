#!/usr/bin/env bash
# Fails when a built app or one of its extensions carries another version than
# the release's (package.json, see marketing-version.mjs). The store refuses an
# upload whose extensions differ from the app, and an old number here is what
# once made a v0.25.x build unsubmittable.
#
#   check-version.sh <path to Wave.app or the app inside an .xcarchive>
#
# macOS only (PlistBuddy). Used by upload.sh on the archive, before anything is
# uploaded, and by testflight.yml on the simulator build of the UI tests.
set -euo pipefail
cd "$(dirname "$0")"

app=${1:?usage: check-version.sh <path to .app>}
[[ -d "$app" ]] || { echo "check-version: $app is not a directory" >&2; exit 2; }
expected=$(node marketing-version.mjs)

bundles=("$app")
for extension in "$app"/PlugIns/*.appex; do
  [[ -d "$extension" ]] && bundles+=("$extension")
done
# App, tunnel and share extension: fewer means the check looks at the wrong thing.
if [[ ${#bundles[@]} -lt 3 ]]; then
  echo "check-version: expected the app and two extensions in $app, found ${#bundles[@]} bundle(s)" >&2
  exit 2
fi

status=0
for bundle in "${bundles[@]}"; do
  found=$(/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$bundle/Info.plist")
  if [[ "$found" == "$expected" ]]; then
    echo "ok       $(basename "$bundle"): $found"
  else
    echo "MISMATCH $(basename "$bundle"): $found, the release is $expected" >&2
    status=1
  fi
done
exit "$status"
