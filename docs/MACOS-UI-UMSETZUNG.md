# macOS-Oberfläche: Umsetzung und Abnahme

Stand: 28. November 2026. Grundlage: [Analyse und Pakete A–H](MACOS-UI-ANALYSE.md).
Der Quellstand enthält die Umsetzung; die installierte Version 0.18.1 wurde
nicht ersetzt. Die folgenden Nachweise gelten für Entwicklungsbuilds und
isolierte Testumgebungen, nicht für einen veröffentlichten Release.

## Stand der Pakete

| Paket | Implementiert und geprüft | Verbleibende Abnahmegrenze |
|---|---|---|
| A – Messbasis | Reproduzierbarer nativer Benchmark, 14 Peers/60 Dienste und 100/300; Öffnen, RTT, Struktur, verborgen; interaktive Zeitmarken | OS-Eingabe bis Compositor separat messen; AX-Aktionen liefern keinen NSEvent-Zeitstempel |
| B – Mac-Performance | Autorelease-Pools, explizite Ownership, erhaltene Zeilen, kein Rendern verborgener Fenster; Langzeitmessungen | Vollständiger nativer Allocation-Trace, mehrere Displays und Sleep/Wake |
| C – IPC/Aktionen | Eigener Watch-Socket; serialisierte Antworten; Timeout beendet Socket; getrennte UI-Befehlsverbindungen, Fehler- und Busy-Zustände; zusammengefasste Snapshots mit UAPI-Zeitgrenze | Echter signierter Update-Neustart als Release-Abnahme |
| D – Verwaltung | Natives dauerhaftes Mac-Fenster, eindeutige Profilwahl, Beitritt/Abbruch/Browserfreigabe/Verlassen, eigene Details und Logs; Entwürfe überleben Pushes | Erstinstallation und vollständiger Browser-Login auf sauberem Mac |
| E – Pier/Zertifikate | Freigeben → Zertifikat, DNS-TXT-Anleitung, Teilfehler, Reparatur, Entfernen, Voraussetzungen, lokale TCP-/TLS-Diagnose | Echte öffentliche DNS-/CA-/Pier-Strecke und Mac-Host-Firewall |
| F – Private Dienste | CLI/IPC/Mac-Formular, separate Server-Verwaltung, IPv4/IPv6-Proxy mit Userspace-ACL; Reconnect, vollständiger Daemon-Neustart und Isolation zweier Waves | Reale Mac-/Windows-Adapter und Host-Firewalls |
| G – Alltag/Design | Gerätesuche, Kopierfeedback, Zertifikate, Update-Einstellungen; DE/EN, native Eingaben, dynamische AX-Namen, auswählbare Diagnosen | Vollständiger VoiceOver-Durchlauf; lange Nutzersitzung auf mehreren Displays |
| H – Plattformen | Gemeinsame Modelle/Protokolle, GTK-Zeilenwiederverwendung und Callback-Lebensdauer, Windows-Busy/Hidden-Verhalten, sechs Builds, mobile Vertrags-/Tunneltests | Siehe Funktionsmatrix: neues Verwaltungsfenster weiterhin nur macOS; echte Hardware fehlt bei den anderen Hosts |

Die ursprüngliche Analyse bleibt als Ausgangsbefund erhalten. Ihre Aussagen
„noch nicht umgesetzt“ und „nicht ausgeführt“ beschreiben den damaligen Stand.
Dieser Bericht ist der aktuelle Umsetzungs- und Prüfnachweis.

## Bedienung auf dem Mac

**Wave verwalten…** ist über die Tray-Karte und das Icon-Menü erreichbar.
Die Ansichten decken Gerät, Beitritt, öffentliche Dienste, Zertifikate,
private Dienste und Updates ab. Das Fenster bleibt beim Wechsel in den Browser
offen. Wave-Auswahl und Dienstentwürfe sind vom Statusstrom getrennt.

- **Öffentliche Dienste:** Name, HTTP(S)-Ziel mit Port und Listener-Port
  angeben. Die Aktion reserviert den Namen und fordert bei Bedarf das Zertifikat
  an. Eine DNS-Challenge oder fehlgeschlagene Ausstellung bleibt sichtbar;
  der bereits reservierte Name verschwindet dadurch nicht. Vorhandene Einträge
  lassen sich auswählen, reparieren, ändern, öffnen und zurücknehmen.
- **Private Dienste:** Loopback-Ziel angeben und innerhalb des gewählten Waves
  freigeben. Andere Waves erhalten dadurch keinen Zugriff. Der öffentliche
  Pier-Modus wird dabei nicht eingeschaltet.
- **Zertifikate:** Name, Gültigkeit, Erneuerungszeit und Zertifikatspfad ansehen;
  Ausstellung bzw. Erneuerung anstoßen. Schlüsselmaterial bleibt beim Daemon.
- **Updates:** Kanalwunsch und automatische Installation einstellen;
  installierte/verfügbare Version und serverseitig zugewiesene Kanäle sehen.
  Eine Installation nennt den Tunnel-Neustart. Ein geschlossener Socket ist
  noch kein Erfolgsnachweis: die neue Daemon-Version muss beobachtet werden.

Die Anzeige „Listener bereit“ und der Test „Lokales Ziel prüfen“ behaupten
keine öffentliche Erreichbarkeit. Letzterer baut TCP bzw. geprüftes TLS auf,
sendet aber keine HTTP-Anfrage und testet keine Anmeldung der Anwendung.

## Architektur und Fehlerkorrekturen

- `DaemonClient.watch()` hält intern einen eigenen Socket. Normale Befehle
  bleiben mit dem bisherigen Drahtvertrag kompatibel und laufen pro Socket
  nacheinander. Nach Timeout wird dieser Socket verworfen: eine späte Antwort
  kann dadurch keinen späteren Befehl beantworten.
- Jede UI-Schreibaktion öffnet eine eigene Befehlsverbindung. Browser-Approval
  blockiert weder Heartbeat noch Aktionen in anderen Waves. Letzte Daten bleiben
  bei Verbindungsverlust sichtbar; Schreibaktionen sind dann gesperrt.
- Ein WireGuard-UAPI-Austausch endet spätestens nach zwei Sekunden. Gleichzeitige
  Statusleser teilen eine Abfrage; verschiedene Waves werden parallel gelesen.
  Alte Handshakes bleiben mit Erfassungszeit erhalten. Nach zehn Sekunden ohne
  erfolgreiche UAPI-Messung bezeichnet die Karte sie ausdrücklich als veraltet.
- Native Unteransichten übertragen ihre Ownership an die Hierarchie innerhalb
  eines Autorelease-Pools. Fenster, Menü, Bilder, Handler und Runloop-Modus haben
  passende langlebige Retains. Unveränderte Zeilen behalten ihre Identität;
  RTT ändert den Tooltip. Verborgene Fenster merken sich nur den aktuellen Stand.
- GTK aktualisiert nach Rückkehr aus dem nativen Callback. Eine Aktion kann
  dadurch nicht ihren eigenen `JSCallback` freigeben. Zeilen bleiben bei
  identischem Inhalt und RTT-Änderungen erhalten. CSS wird über
  [`gtk_css_provider_load_from_data`](https://docs.gtk.org/gtk4/method.CssProvider.load_from_data.html)
  geladen, damit auch GTK 4.8 funktioniert; `load_from_string` benötigt GTK 4.12.
- Änderungen an der lokalen Zustandsdatei laufen innerhalb eines Prozesses pro
  Pfad nacheinander. Temporäre Datei mit Modus 0600 und Rename verhindern halbe
  JSON-Dateien. Das ist ausdrücklich keine prozessübergreifende Dateisperre.
- Zwei nebenbei reproduzierte Fehler sind behoben: `wave up --once` am Daemon
  beendet sich nun nach der Statusantwort; ein geändertes HTTP/HTTPS-Schema
  eines Dienstes löst jetzt auch eine neue Netzkarte mit aktualisierter URL aus.

## Performance-Nachweise

Alle Zeiten in Millisekunden, RSS in MiB; eigener Entwicklungsprozess auf
macOS arm64. Die alte installierte Tray-Version hatte zuvor etwa 2,7 GiB RSS
nach rund 13 Minuten erreicht. Diese Beobachtung ist kein kontrollierter
A/B-Benchmark mit identischem Workload.

Die [Messreihen als JSON](measurements/macos-ui-2026-11-28.json) bewahren
Zeitwerte und Speicherstichproben der wiederholbaren Läufe.

| Workload | Erste Verarbeitung | Median warm | p95 warm | Speicherbeobachtung |
|---|---:|---:|---:|---|
| Unverändert, 14/60, 300 Updates | ca. 100 | 0,030 | 0,083 | 108 → 123 inkl. Aufwärmen |
| RTT, 14/60, 30 Minuten | 85,2 | 0,310 | 0,489 | letzte 20 Minuten: 77,2 → 73,5; Bereich 72,9–79,8 |
| Alle Gerätenamen wechseln, 3000 Updates mit AppKit-Pump | 78,7 | 23,0 | 25,0 | 114,8 → 145,1; letzte 600 etwa +4 |
| RTT, 100/300, 300 Updates | 431,8 | 0,154 | 0,263 | 218 → 249 im kurzen Aufwärmlauf |
| Öffnen + `displayIfNeeded`, 14/60, 30 Öffnungen | 94,8 | 14,1 | 19,1 | 117,9 → 123,3 |

Beim Öffnungsbenchmark kamen vor der ersten Verarbeitung rund 55,8 ms für
Import/AppKit-Initialisierung und 45,2 ms für den Fensterkonstruktor hinzu.
Diese rund 196 ms zusammen enthalten noch keinen OS-Prozessstart.

Der 30-Minuten-RTT-Lauf verarbeitet den nativen Layoutbaum mit AppKit-Pump;
er hält die Karte nicht 30 Minuten sichtbar auf dem Desktop. Er ersetzt daher
keinen langen Compositor-/Display-Test. `vmmap` nach etwa 20 Minuten: 53,8 MiB
Physical Footprint, Spitze 106,3 MiB. `leaks`: 211 Objekte / 10,9 KiB, darunter
AppKit-/XPC-Zyklen; das Werkzeug schränkt wegen Debug-Berechtigungen die Analyse
ein. Eine Behauptung „keine nativen Leaks“ lässt sich daraus nicht ableiten.

Der erste Strukturtest ohne AppKit-Pump stieg von 107 auf 201 MiB; er wurde
nicht als gelungene Speicherabnahme verwendet. Der korrigierte Benchmark
pumpt die Ereignisschleife außerhalb der gemessenen Update-Zeit.

**Geschlossener 30-Minuten-Lauf:** 1800 Updates in 1802.4 Sekunden.
Update-Median 0.012 ms, p95 0.021 ms.
In den letzten 20 Minuten RSS 65.1 → 62.0 MiB,
Bereich 59.0–65.5 MiB. Damit bleibt der Zuwachs
unter dem Ziel von 20 MiB; ein stetiger Anstieg ist in diesem Lauf nicht sichtbar.
Physical Footprint nach rund 27 Minuten: 30,7 MiB, Spitze 31,6 MiB.
`leaks` meldet 212 Objekte / 11.216 Byte mit derselben Debug-Einschränkung wie
beim RTT-Lauf. Die rohe Heap-Anzeige ersetzt keine GC-/Allocation-Analyse.
Eine zusätzliche ruhende Tray-Fixture mit echtem 50-ms-AppKit-Pump verbrauchte
zwischen Minute 1:07 und 4:05 rund 0,72 Sekunden CPU, also etwa 0,40 % eines
Kerns. Daemon- und Netzwerk-CPU sind darin nicht enthalten.

Die interaktive Fixture misst vom nativen Eingabezeitstempel bis
`displayIfNeeded`. AX-Klicks besitzen hier keinen aktuellen `NSEvent`;
`eventToDisplayMs` bleibt dann absichtlich `null`. Ein tatsächlich bedienter
kalter Formular-Knopf brauchte im Handler 126 ms bis zum Zeichnen. Der
Compositor und die Eingabewarteschlange sind damit nicht gemessen.

Reproduktion:

```bash
bun scripts/benchmark-tray-macos.ts --mode unchanged --iterations 300
bun scripts/benchmark-tray-macos.ts --mode rtt --iterations 1800 --interval 1000
bun scripts/benchmark-tray-macos.ts --mode hidden --iterations 1800 --interval 1000
bun scripts/benchmark-tray-macos.ts --mode structure --iterations 3000
bun scripts/benchmark-tray-macos.ts --mode rtt --peers 100 --services 300
bun scripts/benchmark-tray-macos.ts --mode open --iterations 30 --interval 100
bun scripts/benchmark-tray-macos.ts --mode interactive --output /tmp/wave-clicks.jsonl
bun scripts/preview-management-macos.ts
```

## Funktion und Verträge anderer Plattformen

„Vorhanden“ bezeichnet hier Quellcode/Vertrag, nicht automatisch eine
Hardwarefreigabe. H zieht die gemeinsamen Verträge und bestehenden Renderer
nach; eine neue Verwaltung für jeden Host ist damit nicht vorgetäuscht.

| Funktion | macOS | Linux/GTK | Windows | iOS / Android |
|---|---|---|---|---|
| Tunnel, mehrere Waves, fertige Dienst-URLs | vorhanden | vorhanden | vorhanden | Go-Kern vorhanden |
| Stale-/Busy-/Fehler-/Kopierzustand im Desktop-Tray | umgesetzt | gemeinsamer Controller übernommen | gemeinsamer Controller übernommen | eigene native Modelle |
| Effiziente Tray-Aktualisierung | native Tests + Messungen | native GTK-4.8-Tests im Xvfb | Layouttests; verborgene Karte wird nicht neu berechnet | getrennte UI-Hosts |
| Neue Verwaltung mit Pier/Zertifikaten/privaten Diensten/Updates | natives Fenster | noch kein Verwaltungsrenderer | noch kein Verwaltungsrenderer | keine Hosting-Verwaltung |
| Private Dienste auf diesem Gerät anbieten | CLI/IPC/GUI | CLI/IPC | CLI/IPC, Hardware offen | nicht implementiert |
| Dienste anderer Geräte öffnen/kopieren | vorhanden | vorhanden | vorhanden | native Service-Zeilen vorhanden |
| Build-Nachweis | arm64 + amd64 | arm64 + amd64 | arm64 + amd64 | Go-Race-Tests und Go/Java/ObjC-Bindings |
| Laufzeit-Nachweis hier | AppKit, native Felder und Test-Proxys | echter WireGuard in Linux-Containern; GTK im Xvfb | keine echte Windows-Laufzeit | Go-Kern an echtem Linux-TUN, Direktpfad und Relay |

Für einen GTK-Verwaltungsrenderer kann `ManagementController` übernommen
werden. Für Windows braucht die neue Verwaltung echte zugängliche Controls
oder eine UIA-Schicht: die bestehende GDI-Karte bietet derzeit nur Escape als
Tastatursteuerung und ist kein Nachweis vollständiger Screenreader-Bedienung.
Mobile bleiben Verbraucher von Mesh-Diensten. Hosting auf Telefonen wäre eine
eigene Lebenszyklusentscheidung; es ist kein Nebenprodukt der neuen Desktop-API.

## Prüfprotokoll

- Gesamtsuite nach Update-Formular und Sicherheitskorrekturen: **2085 bestanden,
  0 fehlgeschlagen, 2 plattformbedingt übersprungen**, 127 Dateien, 9796 Assertions.
- Native Mac-Regressionen: Objektidentität bei Push/RTT, verborgenes Fenster,
  Eingaben und Entwürfe, doppelte Wave-Namen, gesperrte Aktionen bei Ausfall,
  erhaltene Update-Einstellungen und dynamische Accessibility-Beschriftung.
- IPC: Push vor Antwort, parallele Befehle/Watch-Aufrufe, verspätete Antwort,
  Timeout, Socket-Verlust, ungültiges JSON. Daemon: zehn Leser teilen zwei
  langsame Wave-Snapshots; der nächste Abruf wird wieder frisch gelesen.
- `bun run check`, Root-/Web-Typecheck, `bun run build:web` und alle sechs
  Desktop-Binaries erfolgreich. Vorhandene Biome-Warnungen: sechs, Hinweise: fünf.
- Linux-E2E: `two-nodes`, `two-waves`, `same-server`, `acl`, `shared-pier`,
  `local-services` erfolgreich. `same-server` enthält jetzt private Dienste
  gleichen Namens in beiden Waves und getrenntes Entfernen.
- `local-services`: echter Loopback-HTTP-Dienst durch WireGuard, unveränderter
  Host-Header, LAN-Ablehnung, Userspace-Port-ACL bei entfernter Kernel-Tabelle,
  Reconnect, kompletter Daemon-Neustart, Entfernen des letzten Listeners.
- `shared-pier`: zwei Waves, SNI zum richtigen Gerät, TLS mit Testzertifikaten,
  Portbegrenzung und Rücknahme. Dieser E2E-Test ersetzt die CA und verwendet
  eigene TLS-Testbackends; die eingebaute TLS-Proxy-/Zertifikatslogik ist separat
  durch die vorhandenen Clienttests geprüft.
- GTK: `window-gtk.test.ts` mit GTK 4.8, D-Bus und Xvfb erfolgreich. Der fehlende
  Accessibility-Bus im Container ist kein Screenreader-Nachweis.
  [Reproduzierbarer Aufruf](../test/e2e/docker-ui/README.md).
- Mobile: `mobile/build.sh check` mit Race-Tests und Bindings erfolgreich;
  `mobile-core.sh`, `mobile-nat.sh` und `mobile-nat.sh --symmetric` erfolgreich.
- Tatsächliche Mac-Vorschau: öffentliche/private Formulare und Update-Ansicht
  visuell geprüft; native AX-Felder; Eingabe über sekündliche Updates erhalten;
  Profilwechsel stellt Entwurf wieder her; Tab geht ins nächste Eingabefeld.
  Eine abgelehnte Update-Aktion zeigt den Fehler und erhält den geänderten
  Checkbox-Zustand im realen nativen Formular.

## Private Dienste: Sicherheit, Kompatibilität und Auslieferung

`wave serve app http://localhost:3000` bietet **HTTP im verschlüsselten Wave**
an. Für einen Browser-HTTPS-Kontext ist dieser Modus nicht geeignet. HTTPS zum
Loopback-Backend verwendet Systemvertrauen; Zertifikatsprüfung wird nicht abgeschaltet.

- Bind ausschließlich auf eigene Dienst-IPv4/IPv6, Port 80; niemals Wildcard.
- Ziele ausschließlich Loopback, ohne URL-Zugangsdaten, Pfad oder Query.
- Vor jedem Upstream-Verbindungsaufbau werden eigene Dienstzuordnung,
  Peer-Mitgliedschaft und signierte Ziel-/Portregeln geprüft. Policy-/Adress-
  Entzug beendet offene Streams und sperrt neue sofort, auch vor Listener-Abbau.
- Begrenzung auf 128 Streams je Wave-Proxy; Verbindungs- und Leerlauf-Timeouts.
- `/v1/local-services` verwaltet eine eigene vollständige Menge. Migration 0028
  ergänzt `wave_services.source`; `/v1/services` verwaltet Connector-Dienste.
  Namen können nicht zwischen beiden Verwaltungen übernommen werden.
- Backend-Ziele bleiben lokal. Der signierte Netmap-Vertrag bleibt unverändert;
  er trägt die bereits bestehenden Dienstadressen und die fertige HTTP-URL.
- Neue IPC-Felder sind optional. Ein alter Daemon sperrt die neuen UI-Aktionen
  über fehlende Capabilities. Ein alter Server antwortet auf die neue Route
  mit 404, statt einen unbekannten Parameter zu ignorieren.

Auslieferungsreihenfolge: **Control-Migration 0028 und neuer Control-Server,
anschließend Daemon und Tray gemeinsam aktualisieren**. Erst danach private
Zuordnungen anlegen. Vor einem Downgrade private Freigaben entfernen; alte
Daemons können unbekannte Zustandsfelder beim Schreiben verwerfen, alte
Server kennen die Trennung der Dienstquellen nicht. Kein Release, Deployment
oder Austausch der lokalen Installation wurde in dieser Arbeit durchgeführt.

## Konkrete verbleibende Release-Abnahmen

1. **Mac mit neu installierter Version:** Erstlogin, abgelaufene Freigabe,
   zweiter Wave am selben Server, Verlassen und erneuter Beitritt. Menü-Links,
   Links-/Rechts-/Control-Klick, Escape, Fokuswechsel, DE/EN und VoiceOver prüfen.
   Zwei Displays mit unterschiedlicher Skalierung, Sleep/Wake und Netzwechsel
   einbeziehen. Erwartung: keine verlorene Eingabe, eindeutige Wave-Zuordnung.
2. **Echter privater Mac-/Windows-Dienst:** Loopback-HTTP-App auf Port 3000;
   vom berechtigten zweiten Gerät über IPv4 und IPv6 öffnen. Fremder Wave und
   LAN müssen scheitern; ACL-Entzug muss laufende Streams schließen. Neustart
   des Rechners muss die gewünschte Freigabe wiederherstellen.
3. **Öffentliche Pier-Strecke:** Testdomain, erlaubtes Testgerät und erreichbarer
   Pier nötig. DNS-Wildcard prüfen, über UI veröffentlichen, echtes CA-Zertifikat
   bzw. manuelle TXT-Challenge abschließen. Aus einem externen Netz mit voller
   TLS-Prüfung aufrufen. Erlaubnis/Name zurücknehmen und sofortige Sperre prüfen;
   lokales Firewall-Diagnoseergebnis getrennt dokumentieren.
4. **Signiertes Update:** Zwei reale Release-Versionen mit passendem Manifest.
   Auto-Update aus/an, Kanalwunsch und serverseitige Zuweisung, abgelehntes Paket,
   erfolgreicher Daemon-/Tray-Neustart und Wiederanlauf beider Waves prüfen.
5. **Linux-Desktop / Windows-Hardware:** GTK unter Wayland und X11 inklusive
   Tray-Menü und Tastatur; Windows amd64/arm64 mit Named Pipes, LocalSystem-Task,
   NRPT, Wintun, HiDPI und Host-Firewall. Linux-Container und Cross-Builds decken
   diese Host-Eigenschaften nicht ab.
6. **Telefone:** reale iOS-/Android-Hosts mit VPN-Berechtigung, Browser-Rückkehr,
   Hintergrund, WLAN/Mobilfunk-Wechsel, zwei Waves und Öffnen/Kopieren der neuen
   privaten HTTP-URL. Die Go-Harness-Tests prüfen den Kern, nicht SwiftUI/Compose
   oder die OS-Entitlements.

Diese Abnahmen brauchen Zielhardware bzw. eine ausdrücklich ausgewählte
öffentliche Testumgebung. Sie sind keine bereits bestandenen Prüfungen.

## Ein Hauptfenster statt zweier Gerätelisten — 29.11.2026

Der freigegebene UX-Entwurf ist im nativen Mac-Host umgesetzt, nicht als
WebView oder lokale HTTP-Verwaltung. `management-macos.ts` übernimmt die vier
Bereiche Geräte & Dienste, Freigaben dieses Macs, Diagnose und Einstellungen.
Das Statusmenü öffnet dieses Fenster und schaltet Verbindungen; der bisherige
Mac-Kartenrenderer wird im normalen Tray nicht mehr instanziiert. Linux und
Windows behalten ihre vorhandene Karte.

Die Diensteliste hat Suche über alle Adressen, Öffnen und Kopieren sowie eine
alternative Geräteansicht. Geräte ohne Dienste haben keinen Aufklappknopf.
Zunächst werden 50 Dienste angelegt, weitere kommen auf Anforderung hinzu;
die Suche erfasst auch noch nicht dargestellte Dienste. Unveränderte Daten und
RTT-Meldungen erzeugen keine neuen Zeilen. Pfadänderungen ändern die Beschriftung,
nicht die Knöpfe. Die Darstellung eines Tunnelpfads behauptet keine geprüfte
HTTP-Erreichbarkeit. Veraltete Daten werden ausdrücklich gekennzeichnet.

Freigaben bleiben nach Profil-ID sowie privatem/öffentlichem Zugriff getrennt.
Vor `expose` zeigt die UI den konkreten Wave, Namen, lokalen Endpunkt, Port und
öffentlichen Zugriff. Nach einer Änderung an den Eingaben wird die Bestätigung
ungültig. Zertifikate bleiben aus dem Freigabebereich zugänglich; Beitritt ist
eine Aktion, Verlassen steht in den Verbindungsdetails. Einstellungen sind
geräteweit und blenden den Wave-Filter aus. Lange Rückmeldungen stehen vollständig
im scrollbaren Inhalt, die Zusammenfassung im festen Kopf. Aktualisieren ist
im Kopf erreichbar, auch bei langen Formularen.

### Prüfung

- Gesamte Bun-Suite: 2.089 bestanden, 2 GTK-Tests auf macOS übersprungen,
  keine Fehlschläge. Die nativen Workflow-Tests wurden nach den letzten
  Layout-/Listenänderungen sowie der asynchronen Rückmeldungszuordnung erneut
  ausgeführt: 15 Tests, 67 Zusicherungen grün.
- `bun run typecheck` und Host-Build erfolgreich.
- `bun run check` erfolgreich; sechs bereits vorhandene Warnungen und fünf
  Hinweise außerhalb dieser UX-Änderung bleiben bestehen.
- Native Tests prüfen erhaltene Eingaben, Profilwechsel am selben Server,
  geräteweite Einstellungen, Veröffentlichung erst nach Bestätigung,
  geänderte Eingaben nach der Prüfung, Suche jenseits der ersten 50 Zeilen,
  unveränderte native Zeilen und gesperrte Schreibaktionen bei Verbindungsverlust.
- Reproduzierbarer Lasttest: `bun scripts/benchmark-management-macos.ts` mit
  100 Geräten und 300 Diensten. Gemessen: Konstruktion 164 ms, erster Aufbau
  174 ms, unveränderte Pushes p95 0,172 ms, reine RTT-Änderungen p95 0,169 ms,
  RSS etwa 155 MiB. Das sind lokale AppKit-Messungen ohne Netzwerk, keine
  Aussage über langsame Control-Server oder andere Hardware. Ohne Begrenzung
  der ersten Darstellung hatte derselbe Aufbau 1.187 ms und 347 MiB benötigt.
- Die Computer-Use-Fenstererfassung meldete `cgWindowNotFound`, auch für den
  Finder. Deshalb stehen die abschließende Sichtkontrolle am entsperrten Mac
  und ein manueller VoiceOver-/Tastaturdurchlauf noch aus. AppKit-Testbilder
  prüften die Anordnung, konnten native compositorbasierte Bedienelemente aber
  nicht vollständig wiedergeben. Ein dabei erkannter Scrollfehler für kurze
  Listen wurde mit einem nach oben ausgerichteten Dokument-View korrigiert.

### Lokale Installation

Der Systemordner `/usr/local/bin` ist ohne Administratorpasswort nicht atomar
beschreibbar. Deshalb läuft die neue UI als Benutzerinstallation:

- Binary: `~/.local/share/wave/tray-dev/wave`.
- Autostart: `~/Library/LaunchAgents/net.wave.tray.local.plist`.
- Der bisherige Benutzeragent `net.wave.tray` ist deaktiviert; sein
  systemweites Plist und `/usr/local/bin/wave` bleiben erhalten.
- Der System-Daemon wurde nicht neu gestartet; derselbe Prozess behielt die
  bestehende Wave-Verbindung im Zustand `up`.
- Lokale UI bewusst als `0.0.0-dev` gebaut. So führt ein späterer Versionswechsel
  des separat installierten Daemons nicht zu einer Neustartschleife des Trays.
- Rückweg dokumentiert in `~/.local/share/wave/tray-dev/INSTALLATION.md`.
  Für einen späteren regulären Release wieder den System-Tray aktivieren.

Öffnen: Wave-Symbol in der Menüleiste → **Wave Mesh öffnen…**.


### Nacharbeit anhand des Nutzer-Screenshots, 29.11.2026, 09:33

Die erste native Umsetzung war zu weitläufig. Die Überarbeitung reduziert die
Sidebar-Abstände, fasst Suche und Ansichtswechsel zusammen, ersetzt den dauernden
Hinweis durch eine abrufbare Erklärung und ordnet Dienste in feste Spalten.
Kopieren gibt eine lokale Bestätigung am Icon. Lange Adressen bleiben vollständig
kopierbar und werden in der Anzeige gekürzt. Eine ruhende Verbindung heißt nun
„Kein Datenverkehr“; fehlende Pfadbestätigung wird nicht als aktiver
Verbindungsversuch dargestellt.

Die Computer-Use-Erfassung funktionierte zwischenzeitlich wieder: zwei native
Screenshots der Vorschau wurden visuell geprüft und die dabei sichtbare
uneinheitliche Spaltenausrichtung korrigiert. Danach trat `cgWindowNotFound`
wieder auf. Die schmale Ansicht wurde daher zusätzlich direkt in AppKit geprüft:
820 × 520 pt Inhalt, Aktionsspalten innerhalb der Zeilengrenzen und an derselben
Position bei verschieden langen Namen. Die Startgröße wurde separat als
1040 × 700 pt Inhalt bestätigt. Ein vollständiger manueller VoiceOver-Durchlauf
steht weiterhin aus.

Der Lasttest mit 100 Geräten und 300 Diensten bleibt vergleichbar: erster Aufbau
166 ms, unveränderte Pushes p95 0,236 ms, RTT-Änderungen p95 0,169 ms, RSS 164 MiB.
Eine Vorschau mit langen Adressen lässt sich über
`bun scripts/preview-management-macos.ts --compact` starten; sie verbindet sich
nicht mit dem Daemon. Der native Regressionstest prüft die schmale Geometrie.

Abschluss dieser Nacharbeit: 177 Tray-Tests bestanden, 2 GTK-Tests auf macOS
übersprungen, 501 Zusicherungen; Typprüfung und Biome erfolgreich (unveränderte
vorhandene Hinweise/Warnungen). Der neue Entwicklungsbuild wurde wieder in der
Benutzerinstallation unter `~/.local/share/wave/tray-dev/wave` abgelegt und nur
der Agent `net.wave.tray.local` neu gestartet.

### Verbindungsdetails nach Nutzer-Screenshot 09:45

Unbeschrifteter Textblock ersetzt durch fünf feste Datenzeilen mit Kopieraktionen.
Die eigene Adresse kommt ausdrücklich aus `profile.self`, nicht aus der Liste
aller Geräte- und Dienstadressen. Die Rückaktion im Kopf öffnet Geräte & Dienste;
dessen Navigation bleibt während der Detailansicht markiert. Verlassen steht nach
den Informationen in einem getrennten Bereich mit Bestätigung und Abbrechen.

Die native Vorschau wurde mit Computer Use visuell geprüft. Der Benutzer wechselte
während der anschließenden interaktiven Prüfung in die Diagnose; die weitere
Bestätigungs-/Abbruchprüfung erfolgte deshalb im isolierten nativen Regressionstest.
Er prüft zusätzlich die Navigation und die Unterscheidung eigener/Dienstadressen.
177 Tray-Tests bestanden, 2 GTK-Tests übersprungen, 512 Zusicherungen;
Typprüfung und Biome erfolgreich (vorhandene Warnungen unverändert).
Reproduktion der Beispielansicht: `bun scripts/preview-management-macos.ts --details`.

### Diagnose nach Nutzer-Screenshots 09:49/09:51

Der bisherige Identitäts-/Logblock ist durch eine Zustandsübersicht und einen
getrennten Ereignisbereich ersetzt. Beschriftete Werte unterscheiden lokalen
Dienst, Tunnel, Pfade und Relay; die Empfangszeit beschreibt den Status, nicht
ein einzelnes Ereignis. Nicht aktuelle Messwerte und unterbrochenes IPC werden
ausdrücklich berücksichtigt. Die bestehende WireGuard-Frischeprüfung wird geteilt.

Bekannte aufeinanderfolgende Netmap-Meldungen ohne Änderungen werden mit Anzahl,
Gegenstellen und letzter Übernahmedauer zusammengefasst. Änderungen, dazwischen
liegende Fehler und unbekannte Formate gehen nicht verloren. Die Originalansicht
und der kopierbare Bericht behalten alle vom Daemon gelieferten Zeilen. Der
Daemon hält derzeit acht Zeilen ohne einzelne Zeitstempel vor; die UI benennt
diese Einschränkung und zeigt bei leerer Liste einen Leerzustand.

181 Tray-Tests bestanden, 2 GTK-Tests auf macOS übersprungen, 531 Zusicherungen.
Typprüfung und Biome erfolgreich, bestehende sechs Warnungen/fünf Hinweise
unverändert. Die native Beispielansicht mit acht Routineereignissen wurde visuell
geprüft; der Original-Umschalter zeigte anschließend alle acht unveränderten Zeilen.
Die Vorschau trägt nun einen ausdrücklichen Beispieldaten-Titel.

Der Entwicklungsbuild wurde in die Benutzerinstallation übernommen und nur
`net.wave.tray.local` neu gestartet. Installiertes Binary und Build haben denselben
SHA-256-Hash; der Agent läuft ohne Fehlerausgabe. Der bestehende Wave meldet nach
der Installation weiterhin `up`. Die isolierte Vorschau wurde beendet.
