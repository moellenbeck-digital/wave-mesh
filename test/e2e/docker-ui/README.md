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

## Bedienung und Screenshots

```bash
./test/e2e/docker-ui/run.sh
# Optional: eigenes Ausgabeverzeichnis
./test/e2e/docker-ui/run.sh "$PWD/output/linux-docker-2026-11-30"
```

Der Runner baut das UI-Image und verwendet dieselben vorhandenen Linux-Volumes
wie oben. Repository und Abhängigkeiten werden nur lesend eingebunden; nur das
Ausgabeverzeichnis ist beschreibbar. Der Testcontainer hat kein Netzwerk und
keine zusätzlichen Capabilities. GTK-Barrierefreiheit ist für diesen Test
deaktiviert; eine Screenreader-Abnahme ist damit ausdrücklich nicht verbunden.

Er führt die Tray-Tests mit aktiviertem nativen GTK-Test aus. `smoke.ts` bedient
anschließend die echte GTK-Oberfläche über X11-Mauseingaben (`xdotool`): Dienste
aufklappen, URL weitergeben, Gerätenamen in die echte Zwischenablage kopieren,
Verbindung umschalten, gesperrten Schalter prüfen und mit Escape schließen.
100 Latenzupdates müssen die aufgeklappte Zeile samt Widgets erhalten. Browser-
und Verbindungsaktionen werden in lokalen Callbacks aufgezeichnet; es wird
kein Dienst geöffnet und keine VPN-Verbindung aufgebaut.

Ausgaben: `tests.log`, `smoke.log`, `results.json`, `linux-de.png`, `linux-en.png`.
Die PNGs sind unveränderte Aufnahmen des nativen Fensters mit Beispieldaten.
Sie dokumentieren die bisherige Overlay-Karte. Das neue Hauptfenster wird
zusätzlich durch `management-smoke.ts` geprüft (siehe unten).

### Stand 30.11.2026

Ausgeführt unter Docker Desktop auf einem ARM-Mac: Linux arm64, Bun 1.4.2,
Debian Bookworm, GTK 4.8.3, Xvfb/X11. 178 Tests bestanden, 13 plattformspezifische
Tests übersprungen, keine Fehler; zusätzlich 9 native Bedienungsprüfungen bestanden.

**Grenzen:** Kein Omarchy-/Hyprland-Test, kein Wayland-Layer-Shell, keine reale
Tray-Leiste, kein Screenreader und kein echter VPN-Tunnel. Linux amd64 wurde in
diesem Durchlauf nicht geprüft. Diese ursprünglichen neun Prüfungen betreffen die frühere Overlay-Karte.


## Neues GTK-Hauptfenster

Derselbe Runner führt zusätzlich `management-smoke.ts` aus. Er verwendet echte
GTK-Controls und X11-Maus-/Tastatureingaben; nur die IPC-Antworten des Daemons
sind Beispieldaten. Keine echten Netzwerk- oder Veröffentlichungsaktionen.
Die Screenshots heißen `linux-management-*.png`, der Bericht
`management-results.json`. `G_DEBUG=fatal-criticals` macht GTK-Criticals zum
Testfehler. Für Klicks bleibt die Taste über mehrere GTK-Pump-Durchläufe gedrückt;
GTK kann dadurch Press- und Release-Zustand getrennt verarbeiten.

Geprüft werden Suche mit Strg+F, reale Zwischenablage und genaue Dienstadresse,
100 Status-Pushes ohne Ersatz der Eingaben/Listen, Wave-Auswahl bei zwei Profilen
am selben Server, lokale Freigabe mit erhaltenem Entwurf, Pier-Prüfansicht und
Bestätigung, Zertifikatsanfrage, geräteweite Update-Einstellungen, Abbrechen und
Bestätigen beim Verlassen, URL-Validierung beim Beitreten, Offline-Sperre,
Escape/Wiederöffnen und scrollbare Bedienung bei 820 × 520.

Die GTK-Lebenszyklus-Tests unter `apps/tray/test/management-gtk.test.ts` prüfen
die tatsächliche Plattformweiche und stellen sicher, dass unsichtbare Updates
keine Widgets aufbauen und keine Netzwerkbefehle auslösen.


### Kompilierten Client mitprüfen

Nach `WAVE_BUILD_VERSION=0.19.1+linux-ui.20261130 bun run build:clients`:

```bash
WAVE_TEST_COMPILED=1 ./test/e2e/docker-ui/run.sh
```

`compiled-smoke.ts` startet einen lokalen D-Bus-StatusNotifier-Host und das
kompilierte `wave-linux-arm64` bzw. `wave-linux-amd64` passend zur Container-CPU.
Es prüft die Registrierung, öffnet über `Activate` das echte Hauptfenster und
stellt sicher, dass wiederholtes Aktivieren dasselbe Fenster verwendet. Der
Daemon-Socket fehlt absichtlich; es werden keine Zugangsdaten oder Profile des
Hosts verwendet. Die Aufnahme heißt `linux-compiled-no-daemon.png`.
