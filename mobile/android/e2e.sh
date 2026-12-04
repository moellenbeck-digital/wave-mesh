#!/usr/bin/env bash
set -euo pipefail

# The Android app's end-to-end cases, in an emulator (contract e2e-test/1).
#
#   mobile/android/e2e.sh <nr>          only the cases marked t<nr>_*
#   mobile/android/e2e.sh <nr> --alle   every instrumented test (the marker is ignored)
#   mobile/android/e2e.sh --alle        the same, without a number
#
# Exit 0 green, 1 red, 3 no case with this marker.
#
# A case is one test method under app/src/androidTest named t<nr>_<what>, for
# the ticket that brought it (see app/src/androidTest/README.md).
#
# Environment:
#   WAVE_AVD              AVD to start when no device is attached (default: wave-e2e)
#   WAVE_E2E_OUT          where reports, logcat and screenshots go (default: mobile/android/build/e2e)
#   WAVE_E2E_SKIP_CORE=1  do not rebuild the Go core (it is already in app/libs)
#   WAVE_TEST_*           passed to the tests as instrumentation arguments
#                         (WAVE_TEST_CONTROL_URL -> waveTestControlUrl, ...); the
#                         access to the test system lives there and nowhere in the repo

cd "$(dirname "$0")"
android="$PWD"
mobile="$(dirname "$android")"

usage() { echo "usage: $0 <nr> [--alle] | --alle" >&2; exit 2; }

nr="" all=0
for arg in "$@"; do
  case "$arg" in
    --alle) all=1 ;;
    ''|*[!0-9]*) usage ;;
    *) [[ -z "$nr" ]] || usage; nr="$arg" ;;
  esac
done
[[ -n "$nr" || $all -eq 1 ]] || usage

tests="$android/app/src/androidTest"
if [[ $all -eq 0 ]] && ! grep -rqE "fun t${nr}_[A-Za-z0-9_]+\(" "$tests"; then
  echo "no case marked t${nr}_ under app/src/androidTest" >&2
  exit 3
fi

out="${WAVE_E2E_OUT:-$android/build/e2e}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"

if [[ "${WAVE_E2E_SKIP_CORE:-}" != "1" ]]; then
  "$mobile/build.sh" android
fi

sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
[[ -n "$sdk" ]] || { echo "ANDROID_HOME is not set" >&2; exit 1; }
export PATH="$sdk/platform-tools:$sdk/emulator:$PATH"

# A device: the one attached, or the AVD started here (and stopped again).
started=""
if ! adb get-state >/dev/null 2>&1; then
  avd="${WAVE_AVD:-wave-e2e}"
  echo "starting emulator $avd"
  emulator -avd "$avd" -no-window -no-audio -no-boot-anim -no-snapshot-save >"$out/emulator.log" 2>&1 &
  started=$!
  adb wait-for-device
fi
cleanup() { [[ -z "$started" ]] || adb emu kill >/dev/null 2>&1 || true; }
trap cleanup EXIT
until [[ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == "1" ]]; do sleep 2; done
adb shell input keyevent 82 >/dev/null 2>&1 || true

# Installed by Gradle, run by hand: connectedAndroidTest would uninstall the app
# at the end (and with it the screenshots), and it leaves no point between
# install and run to allow the VPN.
( cd "$android" && ./gradlew --no-daemon :app:installDebug :app:installDebugAndroidTest )

# Android asks before an app may start a VPN; the dialog would stop the run.
adb shell appops set org.wavemesh.app ACTIVATE_VPN allow

args=()
if [[ $all -eq 0 ]]; then
  args+=(-e tests_regex "'.*#t${nr}_.*'")
fi
while IFS='=' read -r name _; do
  [[ "$name" == WAVE_TEST_* && -n "${!name:-}" ]] || continue
  # WAVE_TEST_CONTROL_URL -> waveTestControlUrl
  key="$(awk -v s="${name}" 'BEGIN{n=split(tolower(s),p,"_");r=p[1];for(i=2;i<=n;i++)r=r toupper(substr(p[i],1,1)) substr(p[i],2);print r}')"
  # adb shell joins its arguments into one command line on the device.
  args+=(-e "$key" "'${!name//\'/\'\\\'\'}'")
done < <(env)

adb logcat -c || true
adb shell rm -rf /sdcard/Android/data/org.wavemesh.app/files/ui-qa >/dev/null 2>&1 || true

set +e
adb shell am instrument -w -r "${args[@]}" \
  org.wavemesh.app.test/androidx.test.runner.AndroidJUnitRunner >"$out/instrumentation.txt" 2>&1
set -e

adb logcat -d >"$out/logcat.txt" 2>&1 || true
mkdir -p "$out/screenshots"
adb pull /sdcard/Android/data/org.wavemesh.app/files/ui-qa/. "$out/screenshots/" >/dev/null 2>&1 || true

# The runner's own verdict: "OK (n tests)" or "FAILURES!!!"; anything else
# (a crash, a missing runner) is red as well.
grep -E '^(OK|FAILURES|Tests run|INSTRUMENTATION_(FAILED|CODE)|  *\.\.\.)|Error in ' "$out/instrumentation.txt" | tail -20 || true
grep -E 'INSTRUMENTATION_STATUS: (test|class)=' "$out/instrumentation.txt" | paste - - | sed 's/INSTRUMENTATION_STATUS: //g' | sort -u >"$out/cases.txt" || true
# A skipped case (assumption failure, code -4) is not red, but it says why.
if grep -q 'INSTRUMENTATION_STATUS_CODE: -4' "$out/instrumentation.txt"; then
  grep -oE '(t[0-9]+ skipped|AssumptionViolatedException)[^\r]*' "$out/instrumentation.txt" | sort -u | sed 's/^/skipped: /' | tee "$out/skipped.txt"
fi
if grep -q '^OK (0 tests)' "$out/instrumentation.txt"; then
  echo "no case ran" >&2
  exit 3
fi
if grep -q '^OK (' "$out/instrumentation.txt"; then
  echo "green: $(grep '^OK (' "$out/instrumentation.txt")"
  exit 0
fi
echo "red; see $out/instrumentation.txt and $out/logcat.txt" >&2
exit 1
