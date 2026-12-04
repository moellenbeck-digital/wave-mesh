#!/usr/bin/env bash
# Phone screenshots for the Play listing, in English and German, from a running
# emulator (or a device) over adb. Needs a DEBUG build of the app: the sample
# data is written into the app's private preferences with `run-as`, which a
# release build does not allow. No VPN is started and no server is contacted:
# it is the same cached status the androidTest NavigationTest feeds the app
# (SharedPreferences "app", key "lastStatus"), and the same flag that marks the
# first-start statement as read ("disclosureAccepted.v1").
#
#   mobile/android/store/screenshots.sh [--apk path/to/app-debug.apk] [--out dir] [--serial emulator-5554]
#
# Result: <out>/<language>/phoneScreenshots/NN-name.png, six per language, in
# the folder layout fastlane `supply` and the Play Console upload understand.
# Needs: adb, python3 on the host; an emulator with Android 13+ (API 33), where
# `cmd locale set-app-locales` exists; a 1080 x 2400 phone image is the usual choice.
set -euo pipefail

PACKAGE=org.wavemesh.app
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT="$HERE/screenshots"
APK=""
SERIAL=""

while [ $# -gt 0 ]; do
  case "$1" in
    --apk) APK="$2"; shift 2 ;;
    --out) OUT="$2"; shift 2 ;;
    --serial) SERIAL="$2"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

adb_() { if [ -n "$SERIAL" ]; then adb -s "$SERIAL" "$@"; else adb "$@"; fi; }

adb_ get-state >/dev/null 2>&1 || { echo "no device: start an emulator first (adb devices)" >&2; exit 1; }
[ "$(adb_ shell getprop sys.boot_completed | tr -d '\r')" = 1 ] || { echo "the emulator has not finished booting" >&2; exit 1; }
SDK="$(adb_ shell getprop ro.build.version.sdk | tr -d '\r')"
[ "$SDK" -ge 33 ] || { echo "API $SDK: per-app languages need API 33 or newer" >&2; exit 1; }

if [ -n "$APK" ]; then adb_ install -r "$APK" >/dev/null; fi
adb_ shell pm list packages "$PACKAGE" | grep -q "package:$PACKAGE\$" || { echo "$PACKAGE is not installed; pass --apk (a debug build)" >&2; exit 1; }
adb_ shell run-as "$PACKAGE" true 2>/dev/null || { echo "run-as is refused: install the debug build, not the release" >&2; exit 1; }

# The sample data: two waves, services and devices on example domains, the way
# NavigationTest builds its status. Only the cached status is read while the
# tunnel is down, so devices say "status unavailable" instead of inventing a
# reachability -- which is also the truth of a screenshot.
read -r -d '' STATUS <<'JSON' || true
{"running":false,"port":0,"waves":[
 {"id":"home","controlUrl":"https://wave.example.org","label":"home.example","hostname":"phone","dnsName":"phone.home.example","ipv4":"10.20.0.7","enabled":true,"connected":true,"relay":"relay-1","relayOffered":true,"resolver":"10.20.0.53",
  "peers":[
   {"hostname":"nas","dnsName":"nas.home.example","ipv4":"10.20.0.2","online":true,"via":"relay","rttMs":38,"lastHandshakeSeconds":12},
   {"hostname":"laptop","dnsName":"laptop.home.example","ipv4":"10.20.0.3","online":true,"via":"198.51.100.4:41641","rttMs":9,"lastHandshakeSeconds":31},
   {"hostname":"raspberry","dnsName":"raspberry.home.example","ipv4":"10.20.0.4","online":true,"via":"idle","lastHandshakeSeconds":240}],
  "services":[
   {"name":"Grafana","dnsName":"grafana.home.example","ipv4":"10.20.0.2","url":"https://grafana.home.example"},
   {"name":"Home Assistant","dnsName":"home-assistant.home.example","ipv4":"10.20.0.4","url":"https://home-assistant.home.example"},
   {"name":"Notes","dnsName":"notes.home.example","ipv4":"10.20.0.3","url":"https://notes.home.example"}]},
 {"id":"work","controlUrl":"https://wave.example.org","label":"work.example","hostname":"phone","dnsName":"phone.work.example","ipv4":"10.30.0.9","enabled":true,"connected":true,"relay":"relay-1","relayOffered":true,"resolver":"10.30.0.53",
  "peers":[{"hostname":"build","dnsName":"build.work.example","ipv4":"10.30.0.2","online":true,"via":"relay","rttMs":41,"lastHandshakeSeconds":20}],
  "services":[{"name":"Wiki","dnsName":"wiki.work.example","ipv4":"10.30.0.2","url":"https://wiki.work.example"}]}]}
JSON
STATUS="$(printf '%s' "$STATUS" | tr -d '\n')"

PREFS="<?xml version='1.0' encoding='utf-8' standalone='yes' ?>
<map>
    <boolean name=\"disclosureAccepted.v1\" value=\"true\" />
    <string name=\"lastStatus\">$STATUS</string>
</map>"

# Taps the element whose text (or content description) equals $1, found with
# uiautomator; fails loudly when it is not on screen.
tap_text() {
  local file; file="$(mktemp)"
  adb_ shell uiautomator dump /sdcard/wm-ui.xml >/dev/null
  adb_ pull /sdcard/wm-ui.xml "$file" >/dev/null
  local xy
  xy="$(python3 -I - "$file" "$1" <<'PY'
import re, sys
import xml.etree.ElementTree as ET
tree, wanted = sys.argv[1], sys.argv[2]
best = None
for node in ET.parse(tree).iter("node"):
    if wanted in (node.get("text"), node.get("content-desc")):
        x1, y1, x2, y2 = map(int, re.findall(r"\d+", node.get("bounds")))
        # The bottom navigation shows the label twice (item and text): the larger box is the item.
        if best is None or (x2 - x1) * (y2 - y1) > best[0]:
            best = ((x2 - x1) * (y2 - y1), (x1 + x2) // 2, (y1 + y2) // 2)
if best is None:
    sys.exit(1)
print(best[1], best[2])
PY
  )" || { rm -f "$file"; echo "not on screen: $1" >&2; exit 1; }
  rm -f "$file"
  # shellcheck disable=SC2086
  adb_ shell input tap $xy
  sleep 1
}

shot() { # shot <dir> <name>
  mkdir -p "$1"
  adb_ exec-out screencap -p > "$1/$2.png"
  # Play wants 24-bit PNGs without alpha; screencap writes RGBA. Flatten when ImageMagick is there.
  if command -v magick >/dev/null 2>&1; then
    magick "$1/$2.png" -background white -alpha remove -alpha off "$1/$2.png"
  elif command -v convert >/dev/null 2>&1; then
    convert "$1/$2.png" -background white -alpha remove -alpha off "$1/$2.png"
  else
    echo "  (no ImageMagick: $2.png keeps its alpha channel; flatten it before the upload)" >&2
  fi
  echo "  $2"
}

launch() {
  adb_ shell am force-stop "$PACKAGE"
  adb_ shell am start -n "$PACKAGE/.MainActivity" >/dev/null
  sleep 3
}

# A clean status bar: 12:00, full battery, no notifications.
adb_ shell settings put global sysui_demo_allowed 1
adb_ shell am broadcast -a com.android.systemui.demo -e command enter >/dev/null
adb_ shell am broadcast -a com.android.systemui.demo -e command clock -e hhmm 1200 >/dev/null
adb_ shell am broadcast -a com.android.systemui.demo -e command battery -e level 100 -e plugged false >/dev/null
adb_ shell am broadcast -a com.android.systemui.demo -e command network -e wifi show -e level 4 >/dev/null
adb_ shell am broadcast -a com.android.systemui.demo -e command notifications -e visible false >/dev/null
trap 'adb_ shell am broadcast -a com.android.systemui.demo -e command exit >/dev/null 2>&1 || true' EXIT

# language | label of Services | Devices | Diagnostics | Settings | Service details | Back to list
# (the texts of res/values/strings.xml and res/values-de/strings.xml)
shoot_language() {
  local lang="$1" services="$2" devices="$3" diagnostics="$4" settings="$5" details="$6" back="$7"
  local dir="$OUT/$lang/phoneScreenshots"
  echo "$lang"
  adb_ shell pm clear "$PACKAGE" >/dev/null
  adb_ shell cmd locale set-app-locales "$PACKAGE" --locales "$lang" >/dev/null
  launch
  shot "$dir" 01-disclosure

  adb_ shell am force-stop "$PACKAGE"
  printf '%s' "$PREFS" | adb_ shell "run-as $PACKAGE sh -c 'mkdir -p shared_prefs && cat > shared_prefs/app.xml'"
  launch
  shot "$dir" 02-services
  tap_text "$details"
  shot "$dir" 03-service-detail
  tap_text "$back"
  tap_text "$devices"
  shot "$dir" 04-devices
  tap_text "$diagnostics"
  shot "$dir" 05-diagnostics
  tap_text "$settings"
  shot "$dir" 06-settings
}

shoot_language en-US "Services" "Devices" "Diagnostics" "Settings" "Service details" "Back to list"
shoot_language de-DE "Dienste" "Geräte" "Diagnose" "Einstellungen" "Dienstdetails" "Zurück zur Liste"

# Leave the emulator as found: no sample data, system language for the app.
adb_ shell pm clear "$PACKAGE" >/dev/null
adb_ shell cmd locale set-app-locales "$PACKAGE" --locales "" >/dev/null 2>&1 || true
echo "done: $OUT"
