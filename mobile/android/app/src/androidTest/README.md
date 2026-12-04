# Android app tests (instrumented, in an emulator)

Run with `mobile/android/e2e.sh` (contract `e2e-test/1`):

```bash
mobile/android/e2e.sh 22          # only the cases of ticket #22 (t22_*)
mobile/android/e2e.sh --alle      # every test here
```

Exit 0 green, 1 red, 3 no case with this marker. Reports, logcat and screenshots
land in `mobile/android/build/e2e/` (`WAVE_E2E_OUT`). Without an attached device
the script starts the AVD named in `WAVE_AVD`. In CI the workflow
`.github/workflows/android-e2e.yml` runs `--alle` on API 34 (x86_64, KVM).

## The marker `t<nr>`

- One case = one test method `t<nr>_<what>`, `<nr>` the ticket that brought it
  (e.g. `t22_anmelden_und_erreichen`). Tests without a marker (e.g.
  `NavigationTest`) run only with `--alle`.
- A case creates its own test data and removes it again.
- The VPN consent is granted before the run (`appops set org.wavemesh.app
  ACTIVATE_VPN allow`), so no system dialog stops it; the emulator runs the real
  `VpnService`.

## Access to the test system

Never in the repo. `e2e.sh` passes every `WAVE_TEST_*` variable as an
instrumentation argument in camel case (`WAVE_TEST_CONTROL_URL` →
`waveTestControlUrl`), read in a test with
`InstrumentationRegistry.getArguments()`. A case that needs the test system and
does not get it is skipped (assumption failure) and says which argument is
missing. In CI the values come from repository secrets of the same names.
