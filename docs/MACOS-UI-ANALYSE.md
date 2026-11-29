# macOS-App: Funktionsabgleich, Performance und Ausbauplan

Stand: 28.11.2026. Untersucht: Quellstand `9e72c7d`, lokale Installation
`wave 0.18.1 (darwin-arm64)`, Bun 1.4.2, macOS 26.6.2.

## 1. Ergebnis und empfohlene Reihenfolge

Die lokale Mac-App ist bislang eine Statuskarte mit wenigen Aktionen. Der
Daemon kann bereits deutlich mehr: anmelden, mehrere Waves verwalten,
Zertifikate beziehen und erneuern, lokale HTTP-Dienste öffentlich über einen
Pier anbieten und diese Freigaben wieder entfernen. Diese Funktionen fehlen
überwiegend in der Oberfläche, nicht im Tunnelkern.

Das Stocken hat eine nachweisbare lokale Ursache: Bei jedem Status-Push wird
die komplette Cocoa-Karte neu gebaut, auch im geschlossenen Zustand. Dazu
kommen nicht ausgeglichene Objective-C-Objektbesitze und fehlende explizite
Autorelease-Pools. Die bestehende Installation zeigt hohe Speicherbelegung;
isolierte Versuche reproduzieren Wachstum bei unverändertem Inhalt.

**Empfehlung:** Zuerst Rendering, Speicherverwaltung und IPC-Antwortzuordnung
reparieren. Danach die Mac-App um ein dauerhaftes Verwaltungsfenster und den
bereits vorhandenen öffentlichen Pier-Ablauf erweitern. Anschließend eine
eigene private Freigabe lokaler Dienste bauen. Erst danach die Plattformen
anhand derselben Verträge und Abnahmekriterien nachziehen.

Die Unterscheidung ist wesentlich:

- **Privat im Wave:** Andere berechtigte Geräte erreichen einen Dienst auf dem
  Mac. Dafür braucht es keinen Pier.
- **Öffentlich über Pier:** Menschen ohne Wave-Verbindung erreichen eine
  HTTPS-Adresse. Dafür ist `wave expose` heute gebaut.

Eine neue Oberflächenoption „nur im Wave“ kann nicht einfach denselben
`expose`-Befehl aufrufen: Er beansprucht einen öffentlichen Pier-Namen.

## 2. Was untersucht und gemessen wurde

Gelesen wurden die macOS-Ansicht, Tray-Steuerung, IPC-Verträge und Client,
Daemon, Expose-Proxy, Zertifikatsprüfung, Pier- und Service-Routen sowie die
entsprechenden Tests. Linux, Windows, Web, iOS und Android wurden ergänzend
an ihren Implementierungen verglichen; dort fand kein Hardwaretest statt.

Auf dem lokalen Mac wurden Prozessdaten, ein dreisekündiges `sample` des
laufenden Trays, 20 reine Status-Abfragen und sechs Sekunden Status-Stream
aufgenommen. Die Statusdaten wurden nur als Mengen ausgewertet: ein
verbundener Wave, 14 Peers, 60 Dienste bei Peers, keine eigenen Dienste und
keine Pier-Einträge im betrachteten Status. Das sagt **nicht**, ob der Server
einen Pier anbietet oder diesem Gerät die Nutzung erlaubt.

Zusätzlich liefen isolierte Cocoa-Messungen mit synthetischen Daten. Sie
verwenden den echten `MacosWindow` und erzwingen nach `update()` ein
`layoutSubtreeIfNeeded`; sie verändern weder Tunnel noch Installation.

**Grenzen der Prüfung:** Computer Use konnte den ungebündelten
`/usr/local/bin/wave`-Prozess nicht als App adressieren; der Zugriff auf die
Menüleiste lief in ein Timeout. Deshalb gibt es hier keinen verifizierten
Screenshot und keine gemessene Zeit vom tatsächlichen Mausklick bis zum
ersten sichtbaren Bild. Die Aussagen zum Rendering stammen aus Code,
Prozessprofil und nativen Layout-Messungen. Installiertes Binary und
untersuchter Quellstand werden nicht als identischer Build vorausgesetzt.
Ein vollständiger neuer Codegraph wurde nicht erstellt; Belege sind die
unten verlinkten Implementierungen und die lokalen Versuche.

## 3. Funktionsvergleich

„Fehlt“ bedeutet hier: nicht im lokalen Mac-Fenster bedienbar. Es bedeutet
nicht automatisch, dass jede administrative Funktion in diese App gehört.

| Funktion | Client/Daemon heute | Mac-Fenster / Menü heute | Konsequenz |
|---|---|---|---|
| Wave verbinden und trennen | `up`, `down`, pro Profil | Schalter; zusätzlich Menü | Vorhanden, Aktionsstatus und Fehler ergänzen |
| Mehrere Waves, auch am selben Server | Eigene Profil-IDs | Verbindungen und gemischte Geräteliste | Profil-ID konsequent auch für neue Funktionen verwenden |
| Neuen Wave beitreten | `login`, `newWave`, Browserfreigabe | Nur Hinweis auf CLI; kein Formular | Wesentliche Einstiegslücke |
| Wave verlassen | `logout` | Fehlt | Mit klarer Trennung zwischen Trennen und Schlüssel entfernen ergänzen |
| Geräte, DNS-Namen und Verbindungspfad | Status mit Peers, IPv4/IPv6, RTT, Handshake | Name, IPv4, DNS kopieren, Pfad als Tooltip | Details fehlen; Kopieren braucht sichtbare Rückmeldung |
| Dienste anderer Geräte öffnen | `peer.services` | Aufklappen und Browser öffnen | Vorhanden; bei vielen Diensten Suche und stabile Liste nötig |
| Eigene Dienste sehen | `self.services` | Eigenes Gerät ist keine Maschinenzeile | Eigener Bereich „Dienste auf diesem Mac“ fehlt |
| Öffentliche lokale Freigabe | `expose`, `unexpose`, `exposed` | Fehlt vollständig | Vorhandene Backend-Funktion bedienbar machen |
| Pier-Zustand | `pier-status`, eigene/bediente Namen | Fehlt; `piers` wird im Fenster nicht ausgewertet | Eigenen Freigabestatus und Infrastrukturstatus unterscheiden |
| Zertifikat beziehen/erneuern | `cert`, `certs`, automatische Erneuerung | Fehlt | Im Freigabeablauf integrieren; Detailansicht für Ablauf und Fehler |
| Update installieren | `update` | Hinweis im Fenster, Dialog und Aktion im Menü | Vorhanden, aber verteilt |
| Updatekanal/Automatik einstellen | `update` mit Einstellungen | Fehlt | Unter App-Einstellungen, nicht pro Wave |
| Diagnose | Status, Ereignisse, Relay-/Tunnelinformationen | Sehr begrenzt | Verbindungsprüfung und lesbare Fehler anbieten |
| Daemon fehlt / Socket verweigert | Unterscheidbare Verbindungsfehler | Menü unterscheidet; Fenster nur „wartet auf Daemon“ | Konkreten Grund auch im Fenster zeigen |
| Dienst installieren/deinstallieren | `install`, `uninstall` | Fehlt | Eigener Einrichtungsweg; kein gewöhnlicher Verbindungsschalter |
| Mitglieder, ACL, DNS-Provider, Pier-Berechtigung | Control-Web/API bzw. Admin | Browser nur über Menü öffnen | Bewusst in Control belassen, aus der App passend verlinken |
| `localhost` ausschließlich privat freigeben | Kein allgemeiner Desktop-Befehl dafür | Fehlt | Eigene Backend-Funktion erforderlich |

Grundlage: [Tray-Steuerung](../apps/tray/src/index.ts),
[Fenstermodell](../apps/tray/src/window-view.ts),
[Menü und Aktionen](../apps/tray/src/view.ts),
[IPC-Verträge](../packages/ipc/src/protocol.ts),
[CLI-Befehle](../apps/client/src/messages.ts).

Zwei kleine, aber spürbare Detailprobleme: `windowView()` trägt `busy`,
`MacosWindow.connectionRow()` setzt damit aber keinen deaktivierten oder
wartenden Zustand. Außerdem lesen die Fehlerdarstellungen teilweise
`profile.message` statt der übersetzbaren `notice`. Das ist bei technischen
Originalfehlern sinnvoll, bei vorhandenen Notice-Codes jedoch unnötig englisch.

## 4. Warum die UI stockt

### 4.1 Messwerte

| Messung | Ergebnis | Einordnung |
|---|---|---|
| Laufender Tray nach ca. 13 Minuten | ca. 2,7 GiB RSS; `sample`: 5,8 GiB physical footprint | Unterschiedliche Speichermaße; nicht addieren |
| CPU-Stichproben Tray | ca. 22–39 % | Momentaufnahmen, kein Langzeitmittel |
| Daemon zur gleichen Zeit | ca. 61 MiB RSS, ca. 0,1–0,6 % CPU | Kein vergleichbarer Ressourcenverbrauch |
| 20 lokale Status-Abfragen | erste 9,15 ms, weitere 0,42–1,38 ms | In dieser Situation kein langsamer Datenlieferant |
| Status-Stream | nach Start ca. 1.000–1.002 ms Abstand | Erwarteter Einsekundentakt |
| Cocoa-Import / Konstruktor | ca. 33 / 77 ms | Prozessstartkosten, **keine** Klick-bis-Bild-Messung |
| 1 Peer, unveränderte Updates | warmer Median 7,3 ms | `update` plus erzwungenes Layout |
| 5 Peers, unveränderte Updates | warmer Median 16,3 ms | Bereits etwa ein 60-Hz-Bildintervall |
| 20 Peers, unveränderte Updates | warmer Median 51,8 ms | Blockiert die gemeinsame Ausführung merklich |
| 14 Peers, 60 Dienste eingeklappt | Median 21,1 ms | Separater Versuch mit 30 Updates |
| 14 Peers, 60 Dienste aufgeklappt | Median 90,2 ms, Maximum 99,4 ms | Separater Versuch mit 30 Updates |

Die Versuche sind kurze Einzelläufe unter der vorhandenen Systemlast, keine
stabilen p95-Werte. Layout wurde erzwungen, Bildschirm-Compositing nicht
gemessen. Trotzdem zeigen unveränderte Eingaben bereits vermeidbare Arbeit.
Apple nennt unter 100 ms als grobe Grenze für diskrete Interaktionen und
unter 5 ms als sinnvolle Größenordnung für Bildschirmaktualisierungen.
([Apple: Improving app responsiveness](https://developer.apple.com/documentation/xcode/improving-app-responsiveness))

### 4.2 Vollständiger Neuaufbau bei jedem Push — belegt

Der Weg ist:

```text
Daemon: alle 1.000 ms publish()
  → Status über lokalen Socket
  → DaemonClient.watch()
  → runTray.refresh()
  → windowView()
  → MacosWindow.update()
      alle Verbindungszeilen entfernen und neu erzeugen
      alle Geräte- und offenen Dienstzeilen entfernen und neu erzeugen
      Fenstergröße setzen und Fenster positionieren
```

Es gibt weder einen Vergleich des darzustellenden Inhalts noch eine
Sichtbarkeitsprüfung vor dem Neuaufbau. Die stabilen `MachineRow.key` werden
für den Aufklappzustand genutzt, **nicht** zur Wiederverwendung der Widgets.
Eine geänderte RTT im Tooltip zieht damit neue Schalter, Buttons,
Textfelder, Constraints und Größenberechnungen für die ganze Karte nach sich.
Auch der Fünfsekunden-Statuscheck im Tray liefert erneut `status` und stößt
über denselben Watcher eine Aktualisierung an.

Das Prozessprofil zeigt tatsächlich `NSButton`-Erzeugung, Größenbestimmung
und Layout-Arbeit auf dem Hauptthread. Dass dabei SwiftUICore in Apples
internen Control-Implementierungen auftaucht, macht die Wave-App selbst
nicht zu einer SwiftUI-App.

Belege: [refresh](../apps/tray/src/index.ts),
[update/replace/resize](../apps/tray/src/window-macos.ts),
[publish und ticker](../apps/client/src/daemon.ts).

### 4.3 Objektlebensdauer — belegt, genaue Aufteilung noch offen

Viele Views und Schalter entstehen per `alloc/init`. `replace()` entfernt
sie zwar aus der Hierarchie, gibt aber den ursprünglichen eigenen Besitz
nicht frei. `destroy()` schließt nur das Fenster. Auch Menü-Items werden
mit `alloc/init` erstellt, ohne anschließend den eigenen Besitz abzugeben.
Der Besitz des Menüs an einem Item ersetzt diesen ursprünglichen Besitz
nicht. Gleichzeitig gibt es keine explizite Pool-Grenze um Refresh und die
manuell gepumpte Ereignisschleife.

Apples Regeln verlangen den Ausgleich von eigenem `alloc`/`retain` durch
`release` oder `autorelease`; Autorelease-Pools begrenzen zusätzlich die
Lebensdauer temporärer Objekte. Die JavaScript-Garbage-Collection erledigt
beides nicht für rohe Objective-C-Pointer.
([Apple: Memory Management Policy](https://developer.apple.com/library/archive/documentation/Cocoa/Conceptual/MemoryMgmt/Articles/mmRules.html),
[Apple: Autorelease Pools](https://developer.apple.com/library/archive/documentation/Cocoa/Conceptual/MemoryMgmt/Articles/mmAutoreleasePools.html))

Isolierter Vergleich, 14 Peers und 60 aufgeklappte Dienste, 30 identische
Updates, RSS nach Update 1 und 30:

| Variante | Anfang | Ende | Differenz |
|---|---:|---:|---:|
| Unveränderter Code | 105,8 MiB | 467,9 MiB | +362,2 MiB |
| Nur Pool um jeden Update-/Layout-Durchlauf | 106,5 MiB | 230,5 MiB | +123,9 MiB |

**Nur einen Pool ergänzen reicht nicht.** Das Experiment reduziert die
Ansammlung temporärer Objekte, lässt aber weiteres Wachstum und die teure
Erzeugung bestehen. Eine vollständige Zuordnung der verbleibenden Bytes
braucht einen Allocation-/Leaks-Lauf. Dauerhafte Objekte müssen vor einer
Pool-Entleerung korrekt gehalten werden; ein pauschales `release` auf alle
Pointer würde Abstürze erzeugen.

Belege: [Objective-C-Bindung](../apps/tray/src/objc.ts),
[Cocoa-Fenster](../apps/tray/src/window-macos.ts),
[Cocoa-Menü](../apps/tray/src/backend-macos.ts).

### 4.4 Erstes Öffnen — Ursache teilweise offen

Der Fensterkonstruktor läuft schon **vor** `tray.start()`. Ein Klick wartet
nicht gezielt auf HTTP oder einen neuen Daemon-Status: `open()` aktiviert,
zeigt und positioniert die vorhandene Karte. Deshalb wäre „das Netz ist
langsam“ keine passende Erklärung für den gemessenen Normalfall.

Belegte zusätzliche Faktoren sind die in 50-ms-Schritten gepumpte AppKit-
Schleife, die gemeinsame Ausführung mit dem synchronen Zeilenaufbau und
der Ressourcenverbrauch vor dem Öffnen. Das erste sichtbare Layout und
Zeichnen können weitere Kosten verursachen; deren Anteil wurde hier nicht
gemessen. Beim Aufklappen vieler Dienste kommt der gemessene Neuaufbau dazu.

Separat gibt es eine bewusste 300-ms-Sperre nach automatischem Schließen
bei Fokusverlust. Sie verhindert ein sofortiges Wiederöffnen durch denselben
Klick. Sie darf nicht blind entfernt werden; ein schneller zweiter Klick
innerhalb dieser Zeit kann allerdings ebenfalls ignoriert werden.

Die Nachmessung muss unterscheiden: Prozessstart, erstes Öffnen nach Start,
erstes Öffnen nach längerer Leerlaufzeit, erneutes Öffnen und Öffnen nach
Displaywechsel bzw. Sleep/Wake. Auch die aktuelle Positionierung am
Hauptdisplay statt am tatsächlich geklickten Status-Item gehört geprüft.

### 4.5 Fehlende Aktionsrückmeldung und ein IPC-Fehler — belegt

`runTray()` sendet Befehle über dieselbe Verbindung, auf der `watch()`
Status-Pushes empfängt. In `DaemonClient.onData()` wird **jede** Antwort
zusätzlich an `pending.shift()` weitergereicht, auch ein unaufgeforderter
Status-Push. Request-IDs gibt es nicht.

Reproduktion mit einem isolierten Fake-Daemon:

```text
Client abonniert watch.
Client fragt certs an.
Fake-Daemon sendet zuerst einen Status-Push, 30 ms später certs.
Ergebnis des certs-Promises: type = status.
```

Damit können zukünftige Freigabe- und Zertifikatsaktionen vorzeitig oder
mit falschem Antworttyp abgeschlossen erscheinen. Zusätzlich bleiben
abgelaufene Request-Callbacks in `pending`; spätere Antworten können dadurch
weiter verschoben werden. Das ist ein Korrektheitsproblem, kein bloßes
Animationsthema. Die bisherige UI wertet Befehlsantworten ohnehin kaum aus,
wodurch Ablehnungen und laufende Aktionen unklar bleiben.

**Kleinste kompatible Reparatur:** eine ausschließlich lesende Watch-
Verbindung und getrennte Befehlsverbindungen, jeweils mit genau einem
offenen Request. Bei Timeout schließen; verspätete Antworten können dann
keinen Folgebefehl treffen. Ein längerfristiges Request-ID-Protokoll ist
möglich, aber keine Voraussetzung für die erste Reparatur.

### 4.6 Weitere Statusrisiken — im Code, hier nicht als Ursache gemessen

`Daemon.status()` liest Profile und wartet nacheinander auf die Tunnel-
Snapshots. `snapshot()` fragt WireGuard über UAPI ab; `uapiExchange()` hat
keine Zeitbegrenzung. Der Einsekunden-Ticker verhindert keine überlappenden
`publish()`-Läufe. Ein nicht antwortender UAPI-Socket kann daher frische
Statusdaten aufhalten und weitere Abfragen ansammeln.

Das war in den lokalen Messungen **nicht** der Engpass. Trotzdem gehören
Timeout, letzte bekannte Werte, eine Altersangabe und höchstens ein laufender
Snapshot-Aufbau in die Stabilisierung. Der UI-Thread darf keine Remote-
Abfragen abwarten, bevor er die vorhandene Ansicht zeigt.

Belege: [IPC-Client](../packages/ipc/src/client.ts),
[Daemon](../apps/client/src/daemon.ts),
[Engine-Snapshot](../apps/client/src/engine.ts),
[UAPI](../apps/client/src/wgctl.ts).

## 5. Pier und lokale Dienste: Was heute schon geht

### 5.1 Öffentlich über den Pier

Der vorhandene Weg ist:

```text
Browser außerhalb des Waves
  → öffentliches DNS → Pier:443
  → SNI-Auswahl, TLS bleibt verschlüsselt
  → WireGuard → Wave-Adresse des Macs:Listener-Port
  → TLS-Ende im Daemon auf dem Mac
  → http://127.0.0.1:3000
```

Der Mac ist dabei **Anbieter des lokalen Dienstes**, nicht selbst der
öffentliche Pier. Einen Laptop zum Pier-Knoten zu machen löst eine andere
Aufgabe und verlangt eine von außen erreichbare Infrastruktur. Im privaten
Wave kann ein Pier-Name direkt zum Anbieter aufgelöst werden, soweit dessen
Netmap ihn enthält; dazu braucht der Verkehr den öffentlichen Umweg nicht.

Voraussetzungen sind ein installierter Daemon, ein verbundenes Profil,
ein eigener oder geteilter Pier des Servers, die Pier-Erlaubnis für das
Gerät und ein gültiges Zertifikat für den tatsächlichen Namen. Die
Geräteerlaubnis lässt sich bereits im Control-Web durch Owner/Admin setzen.
Beim geteilten Pier muss außerdem die Filterdurchsetzung des Anbieters
bestätigt sein, bevor der Server den fremden Pier als Peer einträgt.

Beispiel für den heutigen CLI-Ablauf; Platzhalter durch die Auswahl aus
`wave profiles` und den tatsächlich vom Server gelieferten Namen ersetzen:

```bash
wave profiles
wave status --once

# Zuerst den lokalen Dienst starten und lokal prüfen.
curl -I http://127.0.0.1:3000

# Öffentliche Veröffentlichung, keine rein private Freigabe:
wave expose --control '<Wave-Auswahl>' app http://127.0.0.1:3000

# Exakten DNS-Namen aus der expose-Antwort übernehmen:
wave cert --control '<Wave-Auswahl>' 'app.<Pier-Zone>'
wave expose --control '<Wave-Auswahl>' --list
wave pier status

# Öffentliche Veröffentlichung zurücknehmen:
wave expose --control '<Wave-Auswahl>' --remove app
```

Bei genau einem Profil kann `--control` entfallen. Ein `curl -I` ist nur ein
einfacher lokaler Versuch; Anwendungen ohne HEAD-Unterstützung brauchen einen
passenden GET-/Health-Endpunkt. Für die echte Abnahme ist zusätzlich ein
Zugriff von außerhalb des Waves nötig. Ein Test auf demselben Mac kann den
öffentlichen Pier und eingehende Firewallregeln umgehen.

**Verhalten, das die UI erklären muss:**

- `expose` beansprucht zuerst den Namen. Ohne Zertifikat bleibt der Zustand
  `no-certificate`; das ist kein vollständig abgeschlossener Vorgang.
- Die Zone kann `pier.<eigene-domain>` oder eine vom Server zugewiesene Zone
  unter seiner Shared-Pier-Domain sein. Sie wird niemals im Frontend geraten.
- `--listen-port` ist der Port **auf der Wave-Adresse**, nicht der lokale
  Anwendungsport und nicht automatisch ein zusätzlicher öffentlicher Port.
  Außen bleibt der übliche Zugang HTTPS auf 443.
- `localUrl` erlaubt HTTP/HTTPS mit explizitem Port, keinen Pfad, keine
  Zugangsdaten und keine Query. LAN-Ziele sind ebenfalls möglich; Link-Local
  und bestimmte Schleifen werden abgelehnt.
- Der Proxy verändert den HTTP-Host nicht, stellt kein Benutzerlogin davor
  und erzeugt keine vertrauenswürdigen Forwarded-Header. Eine Anwendung kann
  den öffentlichen Host ablehnen oder falsche Redirects erzeugen. HTTPS-
  Upstreams brauchen ein vom System akzeptiertes Zertifikat.
- Es ist kein allgemeiner TCP-/UDP-Port-Forwarder: Der Zugang verwendet TLS
  mit SNI, der lokale Zielvertrag HTTP/HTTPS. SSH, Datenbanken und beliebige
  UDP-Dienste sind keine bestehenden UI-Freigabemodi.
- `listening` bedeutet nur: Der lokale Proxy lauscht. Es beweist weder, dass
  die Anwendung antwortet, noch dass DNS, Pier und der externe Weg funktionieren.
- Die automatische Host-Firewall-Hilfe prüft Linux-Werkzeuge. Unter macOS
  bedeutet ein fehlender Hinweis nicht „Firewall freigegeben“.
- Über den geteilten Pier begrenzt der Server Veröffentlichungen derselben
  Maschinenidentität auf einen Wave. Den Serverfehler anzeigen; keine
  fingierte universelle Regel aus Hostname oder Server-URL ableiten.

Belege: [Expose-Proxy](../apps/client/src/expose.ts),
[Daemon-Freigaben](../apps/client/src/daemon.ts),
[Pier-Routen](../apps/control/src/routes/piers.ts),
[Pier-Regeln](../apps/control/src/waves/piers.ts),
[Pier-Erlaubnis im Web](../apps/web/src/components/node-list.tsx).

### 5.2 Ausschließlich privat im Wave

Heute kann ein anderes Wave-Gerät einen Dienst direkt über
`<Mac-Wave-IP>:<Port>` bzw. den Geräte-DNS-Namen erreichen, **wenn** die
Anwendung an dieser Adresse lauscht und ACL/Host-Firewall den Port erlauben.
Ein ausschließlich an `127.0.0.1` gebundener Dienst wird durch den Tunnel
nicht automatisch erreichbar. Eine Bindung an die konkrete Wave-Adresse
ist für diesen Fall präziser als eine Freigabe auf sämtlichen LAN-Adressen.

Was fehlt, ist der allgemeine Desktop-Ablauf
„privater Dienstname → lokaler Proxy → localhost“. Die Service-Infrastruktur
existiert bereits: `/v1/services`, serviceeigene Adressen, Netmaps, DNS und
Anzeige bei Peers. Der vorhandene Connector leitet aber über Linux-
Netfilter zu einem gemeinsamen Backend weiter. Seine inzwischen vorhandene
statische `WAVE_SERVICES`-Konfiguration macht ihn nicht zu einem macOS-
localhost-Proxy.

**Vorgeschlagener Ausbau, noch nicht implementiert:**

1. Persistente private Zuordnungen je Profil: Name, Ziel-URL, gewünschtes
   Protokoll und Aktivierung. Beispielsweise später `wave serve`; der Name
   ist ein Vorschlag, kein heute vorhandener Befehl.
2. Der Daemon beansprucht private Dienstnamen über den bestehenden
   Service-Vertrag. Nur er kombiniert die vollständige gewünschte Liste;
   einzelne UI-Aktionen dürfen keine Dienste eines Operators überschreiben.
   `/v1/services` ersetzt ausdrücklich die ganze Menge eines Knotens.
3. Ein plattformunabhängiger Userspace-Proxy bindet an die zugewiesenen
   Wave-Dienstadressen. Das bestehende Link-Backend installiert Adressen und
   Routen. Keine Portfreigabe auf `0.0.0.0`, keine macOS-Portierung der
   Linux-Connector-Regeln als Voraussetzung.
4. Namensbelegung, Proxy-Bind und Netmap-Publikation werden als Zustandsablauf
   mit sichtbaren Teilfehlern modelliert. DNS/Service-URLs kommen weiterhin
   vom Server, `localUrl` bleibt auf dem Gerät.
5. Erste Version auf HTTP-Dienste begrenzen; TCP/UDP gesondert spezifizieren.
   WireGuard verschlüsselt den Transport zwischen den Geräten. Eine private
   HTTP-URL wird deshalb trotzdem nicht als HTTPS oder Browser-Secure-Context
   bezeichnet.
6. Private HTTPS-Namen brauchen eine zusätzliche Zertifikatsentscheidung:
   `checkNames()` erlaubt heute Gerätenamen, freigegebene Wave-Wildcards und
   eigene Pier-Namen, **nicht automatisch serviceeigene Namen**. Entweder
   gezielt Autorisierung für nachweislich eigene Services ergänzen oder
   für die erste Version HTTP verwenden. Für `.internal` gibt es kein
   öffentliches ACME-Zertifikat; eine private CA wäre ein eigenes Vorhaben.

Wichtige Abnahme: Derselbe Mac kann private Dienste in mehreren Waves
anbieten, ohne Cross-Wave-Routing. Das folgt nicht automatisch aus einem
globalen Listener; Besitz, Adressen und ACL müssen je Profil stimmen.

Belege: [Service-API](../apps/control/src/routes/services.ts),
[Service-Verwaltung](../apps/control/src/waves/services.ts),
[statischer Connector](../apps/connector/src/static-services.ts),
[Connector-Einstieg](../apps/connector/src/main.ts),
[Zertifikatsautorisierung](../apps/control/src/certs/issue.ts).

## 6. Zielbild der Mac-Oberfläche

### 6.1 Zwei Oberflächen mit unterschiedlichen Aufgaben

Die 420-Punkte-Karte bleibt der schnelle Zugang: Verbindungszustand, aktive
Waves, Geräte und ihre Dienste. Für Formulare kommt ein normales,
größenveränderbares Verwaltungsfenster hinzu. Dieses darf beim Wechsel zum
Browser für die Anmeldung nicht verschwinden und dabei den Entwurf verlieren.
Ein immer größer werdendes, bei Fokusverlust schließendes Popover passt
nicht zu Zertifikatsbestellung und Freigabeverwaltung.

```text
Menüleistenkarte                    Verwaltungsfenster
┌──────────────────────────┐       ┌──────────────────────────────────────────────┐
│ Dieser Mac               │       │ wave-mesh                      Team Wave  ▾ │
│ Verbunden                │       ├──────────────┬───────────────────────────────┤
│                          │       │ Übersicht    │ Dienste auf diesem Mac        │
│ Team Wave           [an] │       │ Geräte       │                               │
│ Privater Wave      [aus] │       │ Meine Dienste│ app                           │
│                          │       │ Zertifikate  │ http://127.0.0.1:3000          │
│ Geräte und Dienste       │       │ Diagnose     │ Öffentlich über Pier          │
│ ▸ cluster    60 Dienste  │       │              │ https://app.<Pier-Zone>       │
│   nas                    │       │ Einstellungen│ Proxy bereit · Ziel antwortet │
│                          │       │              │ [Öffnen] [Kopieren] [Ändern]  │
│ [Dienste verwalten]      │       │              │                               │
│ [Wave hinzufügen]       │       │              │ [Dienst hinzufügen]           │
└──────────────────────────┘       └──────────────┴───────────────────────────────┘
```

Die Auswahl im Verwaltungsfenster betrifft dessen Inhalte. Sie schaltet
keinen Tunnel um. App-Einstellungen wie Updates bleiben geräteweit.

### 6.2 Gestaltung innerhalb der vorhandenen Marke

Keine neue Palette und kein neues Kartenraster: `DESIGN.md` bleibt Grundlage.
Für die lokale dunkle Oberfläche sind die bestehenden Werte geeignet:

| Rolle | Wert |
|---|---|
| Hintergrund | `#14161f` |
| Text | `#d7dbe8` |
| Nebentext | `#7f88a3` |
| Linien | `#262b3b` |
| Aktion/Verbindung | `#0f6e6e` |
| Dienstlinks | `#7ecfcf` |

Die native Ansicht verwendet bereits Systemschriften. Empfehlung: diese
für Bedienelemente beibehalten, monospace nur für kopierbare technische
Adressen; keine Webfont-Abhängigkeit in die FFI-Ansicht bringen. Die
Dokumentation soll Web-Typografie und native Typografie ausdrücklich
unterscheiden, wenn das Zielbild umgesetzt wird.

Linksbündige Listen statt einer Karte pro Dienst; Name, Sichtbarkeit,
Adresse und Zustand in vorhersehbarer Reihenfolge. Der Akzent dient Aktionen
und Verbindungen. „Öffentlich“ wird ausgeschrieben, nicht allein eingefärbt.
Keine laufende Animation pro Status-Push. Suche bei großen Listen,
Tastaturbedienung, VoiceOver-Namen, sichtbarer Fokus und erhaltene
Scrollposition gehören zur Funktion. Ein Kopierbutton bestätigt kurz
„Adresse kopiert“ und verändert nicht die ganze Liste.

### 6.3 Konkreter Pier-Ablauf

Die primäre Bezeichnung lautet **„Dienst öffentlich freigeben“**;
„über Pier“ erklärt den Weg. Ein abstrakter „Pier einschalten“-Schalter
würde Infrastruktur, Berechtigung und Veröffentlichung vermischen.

1. **Wave wählen.** Stabile Profil-ID verwenden, nicht nur Control-URL.
2. **Lokales Ziel eingeben.** Beispiel `http://127.0.0.1:3000`.
   „Verbindung prüfen“ gibt lokale Fehler zurück; keine Behauptung über
   öffentliche Erreichbarkeit daraus ableiten.
3. **Öffentlichen Namen wählen.** Server liefert die Zone; Vorschau zeigt
   die vollständige öffentliche Adresse.
4. **Voraussetzungen anzeigen.** Pier vorhanden, Gerät erlaubt, Tunnel
   verbunden; Unbekannt und nicht erlaubt sind verschiedene Zustände.
   Fehlende Berechtigung führt zur Geräteverwaltung im Browser, nicht zu
   einer Selbstfreischaltung über den Maschinenschlüssel.
5. **Explizite Aktion „Öffentlich freigeben“.** Daneben steht verständlich,
   dass die Adresse auch ohne Wave-Verbindung erreichbar wird und die
   Anwendung selbst über den Zugang entscheidet.
6. **Fortschritt zeigen:** Name reserviert → Zertifikat wird eingerichtet →
   lokaler Proxy bereit. Die Oberfläche orchestriert `expose` und `cert`,
   hält aber keinen TLS-Schlüssel. Manuelle DNS-Challenges erscheinen mit
   kopierbaren TXT-Werten und einer fortsetzbaren Wartephase.
7. **Ergebnis mit getrennten Prüfungen:** Proxy bereit, lokales Ziel zuletzt
   geprüft, öffentlicher Zugang geprüft/unbekannt. Ein externer Test benötigt
   einen tatsächlich externen Prüfpunkt; ein Test auf dem Mac reicht nicht.
8. **Ändern und zurücknehmen.** Zielwechsel kann den bestehenden Claim
   aktualisieren. „Öffentliche Freigabe entfernen“ nimmt den Anspruch zurück.
   Einen zusätzlichen dauerhaften Pausenschalter erst anbieten, wenn dessen
   Backend-Semantik implementiert ist.

Scheitert das Zertifikat nach erfolgreichem Claim, bleibt eine sichtbare,
reparierbare Zeile stehen: „Name reserviert, Zertifikat fehlt“. Kein falsches
„fertig“, kein unbemerkter Restzustand. Abbrechen während der Einrichtung
muss erklären, ob nur das Warten endet oder der Name tatsächlich entfernt wird.

Bis private Freigaben implementiert sind, bekommt dieser erste Ablauf den
eindeutigen Titel „Öffentlich über Pier“. Erst die vollständige spätere
Diensteverwaltung bietet die Auswahl „Nur im Wave“ / „Öffentlich über Pier“;
dort ist privat die Vorgabe. Keine funktionslose private Option im ersten MVP.

### 6.4 Zustände und Aktionen

| Zustand | Aussage der UI | Nächste Handlung |
|---|---|---|
| Daemon nicht erreichbar | „Der Wave-Dienst ist nicht erreichbar.“ | Diagnose/Einrichtung |
| Zugriff verweigert | „Dieses Benutzerkonto darf den Wave-Dienst nicht steuern.“ | Konkrete lokale Anleitung |
| Pier nicht vorhanden | „Dieser Wave hat noch keinen Pier.“ | Control-Verwaltung öffnen |
| Gerät nicht erlaubt | „Öffentliche Freigaben sind für diesen Mac nicht erlaubt.“ | Geräteverwaltung öffnen |
| `no-certificate` | „Name reserviert. Zertifikat fehlt.“ | Zertifikat einrichten |
| `certificate-expired` | „Das Zertifikat ist abgelaufen.“ | Erneuerung prüfen/erneut versuchen |
| `tunnel-down` / `no-address` | „Der Wave ist getrennt / die Wave-Adresse fehlt.“ | Verbinden/Diagnose |
| `listening` | „Der lokale Proxy ist bereit.“ | Öffnen, getrennte Erreichbarkeit prüfen |
| `failed` | Konkreter Grund, etwa Port belegt | Ziel/Listener prüfen |
| `unmapped` | „Öffentlicher Name vorhanden, lokales Ziel fehlt.“ | Ziel zuordnen oder Freigabe entfernen |
| `not-claimed` | „Die öffentliche Freigabe besteht nicht mehr.“ | Lokal aufräumen oder bewusst erneut freigeben |

Eigene Pier-Namen und Namen, die ein echter Pier-Knoten für andere Geräte
bedient, bleiben unterschiedliche Ansichten. Ein gewöhnlicher Mac soll
nicht die Dienste fremder Geräte verwalten können.

## 7. Technische Aufteilung

Die bestehende Vertrauensgrenze bleibt sinnvoll:

```text
Mac-UI, ohne erhöhte Rechte
  ├─ langlebige Watch-Verbindung → lokaler Zustand
  └─ getrennte Befehlsverbindungen → bestätigte Aktionen
             ↓
Wave-Daemon
  ├─ Profile und lokale Zuordnungen
  ├─ Tunnel, Listener, Zertifikate und deren Schlüssel
  └─ signierte Geräte-API → Control-Server

Browser → Control-Web → administrative Rechte des Benutzers
```

### Daten, die zusätzlich gebraucht werden

- **Stabile Profilidentität in Ergebnissen.** Requests akzeptieren schon
  Profil-IDs über das historisch `controlUrl` genannte Feld. `ExposedName`,
  `ExposedList`, `PierRow` und `CertificateStatus` liefern aber nur die
  Control-URL. Ergebnisse müssen einen optionalen eindeutigen Profilbezug
  erhalten oder beim einmaligen Request sicher diesem Profil zugeordnet
  bleiben; zwei Waves am gleichen Server dürfen nicht zusammenfallen.
- **Lokale Freigabe-Snapshots:** konfigurierte Ziele, Listenerzustand,
  Zertifikatsmetadaten und zuletzt bekannte Claims. `Status.profiles[].piers`
  allein reicht dafür nicht; es enthält weder `localUrl` noch Erlaubnis und
  Listenerzustand. `pier-status` allein erkennt außerdem nicht dieselben
  Server-/Lokaldifferenzen wie `exposed`.
- **Voraussetzungen separat:** Pier vorhanden, erlaubt, Zone, optional
  own/shared, Filterstatus und letzter erfolgreicher Abruf. Das bestehende
  `ExposedList` enthält noch nicht alle gewünschten Diagnosedaten.
  Leere Listen sind kein Ersatz für eine Capability-Aussage.
- **Frische explizit:** `observedAt`/Revision und Verbindungszustand. Bei
  Socket-Abbruch letzte Daten sichtbar lassen und als veraltet kennzeichnen.
  Der heutige Weg `refresh(null)` lässt alles verschwinden.
- **Befehlszustand:** Profil/Aktion, läuft/erfolgreich/fehlgeschlagen,
  übersetzbare Notice mit Parametern, separat technisches Originaldetail.
  Eingabeentwürfe gehören in die UI, nicht in alle einsekündigen Snapshots.
- **Verwaltungslinks:** Für eine direkte Geräte-/Wave-Seite fehlen der
  heutigen Statusdarstellung Wave-ID und Node-ID. Einen passenden Link
  gezielt aus vertrauenswürdigem Kontext bereitstellen; bis dahin ehrlich
  die Control-Startseite öffnen, keinen Deep-Link aus dem Suffix erraten.

`exposedList()` fragt heute den Control-Server ab und prüft gegebenenfalls
Firewall-Hinweise. Es darf nicht pro Status-Push oder Render aufgerufen
werden. Die erste Shared-Pier-Abfrage kann sogar die Zone dauerhaft
zuweisen (`ensureSharedPierName`). Vorschlag: lokal cached Zustand anzeigen,
Remote-Abgleich beim Öffnen der Diensteverwaltung, nach Mutationen und
gezielt bei Invalidierung; langsame Abgleiche zusammenfassen, Ergebnisalter
anzeigen. Das lokale Listenmodell wird sofort aktualisiert, wenn der Daemon
einen Listener oder ein Zertifikat ändert.

### Renderer und UI-Zustand

Ein gemeinsamer Controller verarbeitet Snapshots und Befehlsantworten.
Der Renderer bekommt nur den daraus abgeleiteten Zustand. Statusdaten,
Benutzerauswahl, offene Zeilen und laufende Eingaben bleiben getrennt.

Für macOS:

1. Identische darstellbare Zustände früh überspringen. Funktionen in
   `labels` nicht naiv per JSON vergleichen; Sprache/Revision einbeziehen.
2. Bei geschlossenem Fenster nur den neuesten Snapshot merken; weder neue
   Widgets noch Layout für jeden Push. Beim Öffnen einmal den aktuellen
   Zustand anwenden. Ein Startgerüst darf vorab aufgebaut werden, um die
   erste Interaktion nicht mit sämtlicher Konstruktion zu belasten.
3. Zeilen nach Profil-/Peer-/Service-Key erhalten. Geänderte Texte,
   Tooltips oder Zustände am bestehenden Widget aktualisieren.
4. Größe/Position nur bei Struktur- bzw. Displayänderung setzen. Scroll-
   und Fokuszustand bei Datenaktualisierung erhalten.
5. Ownership pro nativer Objektart dokumentieren und korrekt freigeben;
   Pool-Grenzen und langlebige Pointer zusammen überprüfen. Auch Icon,
   Menü, Handler und Fensterabbau abdecken.
6. AppKit-Aufrufe bleiben auf dem dafür vorgesehenen Thread. Einfach in
   einen Worker verschieben ist keine Reparatur. Timer-/Runloop-Änderungen
   erst nach Messung, unter Erhalt der bekannten Fokus- und Klickregeln.

Ein vollständiger SwiftUI-/Webview-Neubau ist für die Fehlerbehebung nicht
erforderlich. Die erste Entscheidung fällt anhand der reparierten FFI-
Ansicht: Erreicht sie Performance-, Eingabe- und Accessibility-Ziele, wird
darauf aufgebaut. Falls das komplexere Verwaltungsfenster daran scheitert,
folgt eine eigene Architekturentscheidung über einen nativen macOS-Host.
Dieser hätte Folgen für Build, Signierung, Installation, Updates und die
gemeinsame Desktop-Auslieferung; er gehört nicht versteckt in den Pier-MVP.

## 8. Systematischer Umsetzungsplan

Die Pakete sind getrennt reviewbar. Die Reihenfolge bezeichnet Abhängigkeiten,
keine bereits zugesagte Kalenderplanung.

| Paket | Umfang und wichtigste Dateien | Abhängigkeit | Fertig, wenn … |
|---|---|---|---|
| **A – Reproduzierbare Basis** | Entwicklungsbenchmark und Zeitmarken für Snapshot, Refresh, Layout, Öffnen; `apps/tray/test`, Diagnosewerkzeuge | Keine | Installiertes Binary und Source-Build getrennt erfasst; 14/60-Fall und größerer Fall reproduzierbar; echte Klickmessung möglich |
| **B – macOS stabilisieren** | Ownership, Pools, Update-Vergleich, Wiederverwendung, unsichtbare Ansicht; `objc.ts`, `window-macos.ts`, `backend-macos.ts` | A | Kein monotones Wachstum, stabile Zeilen, flüssiges Öffnen; Fokus-/Escape-/Menüverhalten erhalten |
| **C – IPC und Aktionen verlässlich machen** | Watch/Befehle trennen, Timeout-Verhalten, Aktionsfehler; `packages/ipc`, `apps/tray/src/index.ts`; UAPI-/Snapshot-Zeitgrenzen | A, vor allen neuen Schreibaktionen | Push kann keine Befehlsantwort konsumieren; jede Aktion hat ein belastbares Ergebnis; abgebrochene Verbindung wird angezeigt |
| **D – Gemeinsames Zustandsmodell und Mac-Verwaltung** | Profil-IDs, frische/alte Daten, Controller, Verwaltungsfenster, Anmeldung/Verlassen, eigene Geräte-/Dienstedetails, DE/EN | B und C | Neue Anmeldung ohne CLI, Entwurf bleibt beim Browserwechsel erhalten, zwei Waves am selben Server sind eindeutig |
| **E – Pier als vollständiger Bedienablauf** | Freigabeliste, Ziel/Name, `expose` → `cert`, Reparatur/Entfernen, Voraussetzungen und Diagnose; Daemon/IPC/Tray | D | Ein lokaler HTTP-Dienst lässt sich von der UI bis zum überprüften öffentlichen HTTPS-Zugang und zurück bedienen |
| **F – Private lokale Dienste** | Private Zuordnungen, Service-Sync, Userspace-Proxy, CLI-/IPC-Verträge, Zertifikatsentscheidung, ACL-Isolation | C und D; eigener Backend-Review | `localhost` bleibt lokal gebunden; Dienst ist aus erlaubtem Wave erreichbar und außerhalb bzw. aus anderem Wave nicht |
| **G – Alltag und Design-Abnahme** | Suche, Kopierfeedback, Zertifikatsübersicht, Updates, VoiceOver/Tastatur, lange DE/EN-Texte; `DESIGN.md` abgleichen | D/E, F sobald verfügbar | Kernabläufe ohne Terminal, klare Teilfehler, keine Zustandsverluste bei Refresh |
| **H – Andere Plattformen** | Gemeinsame Verträge übernehmen; GTK-/Windows-Renderer und mobile UX gesondert prüfen | macOS-Referenz abgenommen | Pro Plattform durchgemessene, ehrliche Funktionsmatrix und erfüllte Abnahmekriterien |

### Zielwerte für A–C

Die folgenden Werte sind **Abnahmeziele**, keine bereits erreichten Ergebnisse:

- Warme Öffnung: p95 unter 100 ms vom Klick bis zur bedienbaren Karte auf
  diesem Mac. Kalter Prozessstart und erste Öffnung separat ausweisen.
- Unveränderter Push: keine neuen Zeilen, kein Layout; UI-Verarbeitung p95
  unter 2 ms. Typische kleine Änderungen sollten unter 5 ms bleiben.
- 30 Minuten mit 14 Peers/60 Diensten, offen und geschlossen: nach der
  Aufwärmphase kein stetiges Wachstum; als erstes praktisches Gate weniger
  als 20 MiB RSS-Zuwachs in den letzten 20 Minuten. Zusätzlich physical
  footprint und native Allokationen prüfen, nicht nur RSS.
- Geschlossenes Fenster: kein vollständiger Widget-Aufbau; CPU im ruhigen
  Zustand als Startziel unter 1 % im längeren Mittel auf diesem Mac.
- Eingaben reagieren sofort sichtbar; lange Netzwerk-/Zertifikatsaktionen
  laufen im Hintergrund und blockieren keine Navigation.
- Bei verzögertem UAPI und mehreren Waves bleibt ein begrenzter,
  nachvollziehbar veralteter Snapshot verfügbar; keine unbegrenzten
  parallelen Statusläufe.

### Notwendige Prüfungen

**IPC:** Push vor Antwort, mehrere schnelle Aktionen, verspätete Antwort
nach Timeout, Socket-Ende während einer Aktion und Reconnect. Die oben
gefundene `certs`/`status`-Reproduktion wird ein Regressionstest.

**Mac-Renderer:** Identische Pushes erhalten Objektidentität; RTT-Änderung
ersetzt keine Zeilen; Hinzufügen/Entfernen erhält Auswahl und Scrollstand.
Native Freigabe prüfen, ohne die gerade aktive Callback-Funktion oder ihren
Sender zu zerstören. Linksklick, Rechtsklick, Control-Klick, Escape,
Fokusverlust, mehrere Displays, Sleep/Wake und deutsche Texte real bedienen.

**Onboarding:** kein Daemon, verweigerter Socket, leerer Zustand, Anmeldung,
Browserfreigabe, abgelaufene Freigabe, zweiter Wave am selben Server,
erneute Anmeldung und Verlassen. Bei Änderungen an Login/Daemon gelten
zusätzlich die vorhandenen E2E-Vorgaben aus `AGENTS.md`; Linux-Netns-Tests
werden auf einem geeigneten Linux-System ausgeführt.

**Pier:** kein Pier, keine Erlaubnis, Name belegt, Port belegt, fehlendes
oder abgelaufenes Zertifikat, manuelles DNS, falscher Upstream-Host, lokales
Ziel offline, Tunnelunterbrechung, Daemon-Neustart, erneuerte Zertifikate,
Entfernen und administrative Rücknahme. Geteilten Pier mit bestätigtem und
fehlendem Filterstatus prüfen. Ein unabhängiger Client außerhalb des Waves
prüft die öffentliche Strecke; ein Wave-Peer prüft den internen Weg.

**Private Dienste:** nur-Loopback-Ziel, private Serviceadresse, Namenskonflikt,
mehrere Waves, ACL-Allow/Deny, IPv4 und explizit festgelegtes IPv6-Verhalten,
Restart und Entfernen des letzten Dienstes. Service-Sync darf keine
vorhandenen Connector-/Operator-Dienste versehentlich löschen.

Vor einem Implementierungs-Commit: `bun run check`, `bun run typecheck`,
`bun test` sowie die von der Änderung betroffenen E2E-/Hardwareprüfungen.
Die spätere Webänderung braucht zusätzlich ihren eigenen Typcheck/Build.

## 9. Was die anderen Versionen beitragen

| Oberfläche | Vorhandener Ansatz | Was übernehmen / zusätzlich prüfen |
|---|---|---|
| Linux-Tray | Dasselbe `WindowView`, GTK, ebenfalls vollständiger Zeilenersatz | Controller und Feature-Verträge übernehmen; Widget-/Callback-Lebensdauer sowie X11/Wayland/Layer-Surface messen |
| Windows-Tray | Dasselbe Modell, eigene GDI-Zeichnung; geschlossen wird schon nur Layout gerechnet | Nicht die Cocoa-Leakursache übertragen; GDI-Ressourcen, DPI, Trefferflächen, Tastatur/Accessibility und reale Hardware prüfen |
| Control-Web | Geräte, Mitgliedschaft, DNS/Provider, Pier-Erlaubnis und Shared-Zone-Wahl | Bleibt administrative Oberfläche; kann nicht unmittelbar `localhost` auf dem Mac konfigurieren, solange kein entsprechender Geräte-Steuerweg existiert |
| iOS | Native Listen, Beitreten, weiteren Wave hinzufügen, Verlassen, Prüfung und Support | Onboarding und Diagnose sind UX-Vorbilder; kein macOS-FFI-Renderer |
| Android | Vergleichbare Bedienabläufe mit eigener Plattform-UI und Go-Kern | Dieselben Begriffe und Zustände übernehmen; eigene Lifecycle-/VPN-Prüfung |

Die mobilen Apps sind bei Onboarding und Diagnose in Teilen weiter als
das Desktop-Tray. Das bedeutet keine Funktionsgleichheit des Kerns: Der
mobile Go-Kern bietet derzeit keinen Expose-Proxy und macht das Telefon
nicht zum Pier oder Anbieter. Zunächst passen dort Anzeige und Nutzung
von Diensten; Hosting wäre eine separate technische und produktseitige
Entscheidung mit eigener Lebenszyklusprüfung.

Referenzen: [GTK](../apps/tray/src/window-gtk.ts),
[Windows](../apps/tray/src/window-win32.ts),
[iOS](../mobile/ios/Wave/WaveView.swift),
[Android](../mobile/android/app/src/main/kotlin/org/wavemesh/app/WaveScreen.kt),
[Pier-Zone im Web](../apps/web/src/components/pier-zone-panel.tsx).

## 10. Verifikation dieser Analyse und offene Abnahmen

Gezielt ausgeführt wurden diese sechs vorhandenen Testdateien:

```bash
bun test apps/tray/test/window-view.test.ts \
  apps/tray/test/window-macos.test.ts \
  apps/tray/test/view.test.ts \
  apps/client/test/expose.test.ts \
  apps/client/test/daemon-expose.test.ts \
  apps/client/test/cli-expose.test.ts
```

Ergebnis: **104 bestanden, 0 fehlgeschlagen, 329 Assertions**, ca. 5,3 s.
Die Suite umfasst nativen macOS-Layoutabgleich sowie TLS-/Pier-Proxy-Tests
mit Testgegenstellen. Sie beweist weder stabile Langzeitspeichernutzung noch
öffentliche Erreichbarkeit der installierten Umgebung. Genau deshalb wurden
die Prozessmessung, Render-Experimente und IPC-Reproduktion ergänzt.

Nicht ausgeführt: Veröffentlichung eines echten Dienstes, neue
Zertifikatsbestellung, Änderung von Berechtigungen oder Firewallregeln,
Neustart/Ersetzen der Installation, vollständige plattformübergreifende
E2E-Suite. Der laufende Tray wurde nur beobachtet. Im Repository wurde für
diesen Auftrag ausschließlich dieses Analyse- und Planungsdokument ergänzt.

Offene Abnahmen vor Umsetzung bzw. Freigabe:

1. Tatsächliche Klick-bis-Bild-Messung und visuelle Prüfung des aktuellen
   Fensters nach Herstellung eines funktionierenden UI-Zugriffs.
2. Native Allocation-/Leaks-Prüfung nach Ownership-Reparatur, einschließlich
   Menü und dauerhaft gehaltener Pointer; ein Pool allein ist nachweislich
   unzureichend.
3. End-to-End-Nachweis eines echten öffentlichen Pier-Zugangs, einschließlich
   macOS-Filter und Host-Firewall. Der lokale Status ersetzt ihn nicht.
4. Architekturentscheidung für private Service-Namen und deren HTTPS-
   Autorisierung, bevor die Oberfläche diesen Modus anbietet.

Der nächste sinnvolle Implementierungsschritt ist **A–C als Stabilisierung**.
Danach lässt sich Pier auf einer verlässlichen Oberfläche ergänzen, während
private Dienste als klar abgegrenztes Backend-Paket folgen.
