#!/usr/bin/env bash
# Native GTK smoke test; no host display, daemon, credentials or network access.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
output="${1:-$repo/output/linux-docker}"
mkdir -p "$output"
output="$(cd "$output" && pwd)"

docker image inspect wave-e2e >/dev/null
volumes=()
for entry in root apps-tray packages-ipc packages-i18n; do
  volume="wave-e2e-nm-$entry"
  if ! docker volume inspect "$volume" >/dev/null 2>&1; then
    echo "Missing $volume; prepare Linux dependencies as described in $here/README.md" >&2
    exit 1
  fi
  case "$entry" in
    root) path=node_modules ;;
    *) path="${entry%-*}/${entry##*-}/node_modules" ;;
  esac
  volumes+=(-v "$volume:/repo/$path:ro")
done

docker build -q -t wave-tray-ui-test "$here"
docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges \
  -v "$repo:/repo:ro" -v "$output:/artifacts" "${volumes[@]}" \
  -e WAVE_TEST_COMPILED="${WAVE_TEST_COMPILED:-0}" -e WAVE_TEST_GTK=1 -e GTK_A11Y=none -e G_DEBUG=fatal-criticals wave-tray-ui-test \
  timeout 180 dbus-run-session -- xvfb-run -a -s '-screen 0 1280x900x24' \
  sh -c 'bun test apps/tray/test > /artifacts/tests.log 2>&1 || { cat /artifacts/tests.log; exit 1; }; tail -n 5 /artifacts/tests.log; bun test/e2e/docker-ui/smoke.ts && bun test/e2e/docker-ui/management-smoke.ts && if [ "$WAVE_TEST_COMPILED" = 1 ]; then bun test/e2e/docker-ui/compiled-smoke.ts; fi' \
  2>&1 | tee "$output/smoke.log"
echo "Results and screenshots: $output"
