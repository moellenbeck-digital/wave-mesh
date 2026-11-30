# wavemesh: neue Dialogführung unter Linux

Umsetzung für Release 0.20.0 vom 30.11.2026. Die nachfolgenden
Docker-Nachweise wurden mit Testbuild `0.19.1+linux-ui.20261130` erhoben.

## Bedienung

Das Tray öffnet ein einziges GTK4-Hauptfenster. Links stehen Geräte & Dienste,
Freigaben dieses Geräts, Diagnose, Einstellungen und Wave hinzufügen. Der
gewählte Wave und sein Verbindungszustand bleiben oberhalb des Arbeitsbereichs
sichtbar; Einstellungen gelten geräteweit und zeigen keinen Wave-Filter.

| Aufgabe | Umsetzung |
| --- | --- |
| Dienste nutzen | Suche mit Strg+F, native Liste, genaue Dienstadresse öffnen oder kopieren; Kopierrückmeldung bleibt 1,8 Sekunden sichtbar. |
| Geräte ansehen | Eigene Identität und andere Geräte; Connector-Dienste aufklappen. Geräte ohne Dienste haben keine wirkungslose Aufklappaktion. |
| Lokal freigeben | Name und lokales Ziel, vorhandene Freigaben auswählen, ändern, entfernen und bei unterstütztem Daemon prüfen. Entwürfe bleiben pro Wave erhalten. |
| Öffentlich über Pier | Konfiguration ausdrücklich laden, Name/Ziel/Port eintragen, Publikum und Adresse in einer gesonderten Prüfansicht bestätigen. Navigation verwirft eine offene Bestätigung. |
| Zertifikate | Vorhandene Zertifikate anzeigen; für Gerätename oder eingegebenen Namen anfordern/erneuern. Private Schlüssel bleiben beim Daemon. |
| Verbindung verwalten | Beschriftete Identität und Adressen, Browserverwaltung, Trennen sowie gesondertes zweistufiges Verlassen. |
| Diagnose | Zustandsübersicht, zusammengefasste oder originale Ereignisse und Kopieren des Diagnoseberichts. Keine Behauptung über die Gesundheit einer Webanwendung. |
| Updates | Installierte/verfügbare Version, Kanalwunsch und automatische Updates; Installation nur bei angebotenem Update. |
| Wave hinzufügen | Validierte Serveradresse, Browserfreigabe, weitere Wave am selben Server und Abbruch eines laufenden Beitritts. |

Bei unterbrochener Daemon-Verbindung wird der letzte Stand ausdrücklich als
veraltet gezeigt; schreibende Aktionen sind gesperrt. Schließen und Escape
verbergen das Fenster. Erneutes Öffnen verwendet dieselbe Instanz.

## Gestaltung und technische Grenzen

Die Farben stammen aus `design/product-colors.json`: Anthrazit für Arbeitsbereich
und Sidebar, Türkis für die Auswahl, dunkles Türkis für Hauptaktionen. Die
Wortmarke bleibt transparent, „wave“ weiß und „mesh“ türkis. GTK liefert native
Eingaben, Dropdowns, Listen, Checkboxen, Fokus und Scrollbereiche.

`management-gtk.ts` verwendet dieselbe `DesktopManagement`- und
`ManagementController`-Logik wie die andere Desktop-Implementierung. Es gibt
keinen zweiten Netzwerkclient. Die Plattformweiche lädt GTK nur unter Linux.
Fehlt GTK oder das Display, bleibt das D-Bus-Menü verfügbar; der Tunnel wird
nicht beendet. Die bisherige Overlay-Karte bleibt als Fallback-Code erhalten,
wird neben dem Hauptfenster aber nicht erzeugt.

Statusmeldungen ersetzen keine unveränderten Controls. Änderungen werden nach
der Rückkehr aus dem GTK-Signal verarbeitet. Vor dem Entfernen eines fokussierten
Widgets wird der Fokus gelöst. GTK-Criticals brechen den Docker-Test ab.

Das Hauptfenster ist ein normales Toplevel mit App-ID `wavemesh`, keine
Layer-Surface. Ein tilender Compositor darf es kacheln. Die frühere App-ID
`wave-tray` und ihre Overlay-Regeln gehören zur alten Karte.

## Nachweise

- Docker Desktop auf ARM-Mac: Debian Bookworm, Linux ARM64, GTK 4.8.3,
  Xvfb/X11, Bun 1.4.2; Container ohne Netzwerk, ohne zusätzliche Capabilities,
  Repository und Abhängigkeiten nur lesbar eingebunden.
- 180 Tray-Tests bestanden, 13 Tests anderer Plattformen übersprungen, keine
  Fehler. Darunter der native Lebenszyklus des neuen Hauptfensters.
- 14 native Prüfungen der neuen Dialogführung, zusätzlich neun Prüfungen der
  bisherigen GTK-Karte. Maus-/Tastatureingaben über X11; Zwischenablage echt,
  Daemon-Antworten und Aktionen an der IPC-Grenze simuliert.
- Kompilierter Linux-ARM64-Client: echte D-Bus-Registrierung, Öffnen über
  StatusNotifier-`Activate` und wiederholtes Aktivieren genau eines Fensters.
- Typprüfung, Biome und Builds für Linux/macOS/Windows jeweils AMD64/ARM64.
  Der Linux-ARM64-Build wurde im Container gestartet. Ein Cross-Build ist
  kein Laufzeitnachweis für die übrigen Ziele.

**Offen:** Omarchy/Hyprland, Wayland, eine echte Desktop-Tray-Leiste, Screenreader,
hohe Skalierungsfaktoren und echte VPN-/Pier-Verbindungen. Eine simulierte
IPC-Antwort ist kein Nachweis für eine erfolgreiche Veröffentlichung.
Die X11-Aufnahmen sind keine Omarchy-Screenshots.

Reproduzieren:

```bash
WAVE_BUILD_VERSION=0.19.1+linux-ui.20261130 bun run build:clients
WAVE_TEST_COMPILED=1 ./test/e2e/docker-ui/run.sh "$PWD/output/linux-management"
```

Voraussetzungen und isolierte Linux-Abhängigkeiten:
[`test/e2e/docker-ui/README.md`](../test/e2e/docker-ui/README.md).
Prüfergebnisse: [Management](measurements/linux-management/management-results.json),
[bisherige Karte](measurements/linux-management/results.json).

## Native Aufnahmen mit Beispieldaten

[Alle Aufnahmen als Bildrundgang](measurements/linux-management/index.html).

### Dienste und Geräte

![Neue Dienstansicht unter Linux](measurements/linux-management/linux-management-services-de.png)

![Geräte mit aufgeklappten Connector-Diensten](measurements/linux-management/linux-management-devices-de.png)

### Lokale Freigaben und Pier

![Lokale Freigabe mit erhaltenem Entwurf](measurements/linux-management/linux-management-private-de.png)

![Explizite Prüfung vor öffentlicher Freigabe](measurements/linux-management/linux-management-pier-de.png)

### Zertifikate und Diagnose

![Zertifikate](measurements/linux-management/linux-management-certificates-de.png)

![Diagnose mit Ereignissen](measurements/linux-management/linux-management-diagnostics-de.png)

### Verbindung und Einstellungen

![Verbindungsdetails](measurements/linux-management/linux-management-identity-de.png)

![Geräteweite Einstellungen](measurements/linux-management/linux-management-settings-de.png)

### Verbindungsverlust

![Englische Ansicht bei unterbrochener Daemon-Verbindung](measurements/linux-management/linux-management-offline-en.png)
