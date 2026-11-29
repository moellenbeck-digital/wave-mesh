# Nativer GTK-Test ohne Desktop-Hardware

Der Test lädt die echte GTK-4.8-Bibliothek in Xvfb und prüft die Lebensdauer
der Widgets. Er ersetzt keine Wayland-/Tray-/Screenreader-Abnahme.

Zuerst einmal einen Test über `test/e2e/docker/run.sh` ausführen; dadurch
entstehen das Basisimage `wave-e2e` und die Linux-Abhängigkeiten in eigenen
Volumes. Danach aus der Repository-Wurzel:

```bash
docker build -t wave-tray-ui-test test/e2e/docker-ui
docker run --rm -v "$PWD:/repo" \
  -v wave-e2e-nm-root:/repo/node_modules \
  -v wave-e2e-nm-apps-tray:/repo/apps/tray/node_modules \
  -v wave-e2e-nm-packages-ipc:/repo/packages/ipc/node_modules \
  -v wave-e2e-nm-packages-i18n:/repo/packages/i18n/node_modules \
  -e WAVE_TEST_GTK=1 wave-tray-ui-test \
  dbus-run-session -- xvfb-run -a bun test apps/tray/test/window-gtk.test.ts
```

Die Host-Abhängigkeiten werden nicht durch Linux-Pakete überschrieben.
Der Test braucht keine privilegierten Container und keinen Zugriff auf das
Display des Hosts. Die fehlende AT-SPI-Verbindung im Container ist erwartbar.
