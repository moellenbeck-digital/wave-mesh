# Windows und Mobil auf Basis der freigegebenen Mac-Oberfläche

Stand: 29.11.2026. Planungsgrundlage: Der Benutzer lässt die aktuellen Mac-Screens
so bestehen. Dieses Dokument hält die ursprünglichen Umsetzungspakete fest. Der aktuelle
Implementierungs- und Prüfstand steht in
[`WINDOWS-MOBILE-UI-UMSETZUNG.md`](WINDOWS-MOBILE-UI-UMSETZUNG.md).
Die folgende Bestandsaufnahme beschreibt den Stand vor der Portierung.

## Ziel und feste Grundlage

Die freigegebene Mac-Oberfläche bleibt die Referenz für Aufgaben, Begriffe,
Statusaussagen und Bestätigungen. Die Screens werden für diese Portierung nicht
erneut gestaltet. Referenzaufnahmen und Rundgang stehen in
`MACOS-UI-RUNDGANG-2026-11-29.md`.

Gemeinsam sind Wave-Auswahl, gezieltes Verbinden/Trennen, Dienste finden und öffnen,
Geräteidentität, verständliche Diagnose, eindeutige Fehlerzustände und DE/EN.
Navigation, Eingabe, Schriftgrößen, Tastatur und Systemintegration passen zur Plattform.

## Geprüfter Ausgangspunkt im Repository

| Bereich | Vorhanden | Für den neuen Stand erforderlich |
|---|---|---|
| Windows-Tunnel | Link-Backend, Daemon/Task-Installation, Named-Pipe-IPC, Tray-Icon | Plattform-Abnahme der vollständigen Bedienabläufe |
| Windows-Fenster | Kleine, mit GDI gezeichnete Gerätekarte | Persistentes Verwaltungsfenster mit allen Desktop-Aufgaben |
| Gemeinsames Desktop-Modell | `controller.ts`, `management.ts`, `management-view.ts`, `diagnostics-view.ts` | Verbleibende Workflow-Zustände aus dem Mac-Renderer lösen, ohne dessen Bedienung zu ändern |
| iOS | SwiftUI, Go-Kern, Network Extension, Beitritt, Waves, Geräte/Dienste, Verbindungsprüfung, Protokoll | Aufgabenorientierte Navigation, Wave-Auswahl, Such-/Detailansichten, Diagnosegliederung |
| Android | Compose, derselbe Go-Kern, VpnService, entsprechende App-Abläufe | Dieselbe fachliche Struktur, an Android angepasste Navigation und Bedienung |
| Mobile Verträge | Go-Status und JSON-Fixtures, Swift-/Kotlin-Decoder | Gezielte additive Ergänzungen für Herkunft, Aktualität und verfügbare Funktionen |

Belege:

- `apps/tray/src/management-window.ts` erstellt derzeit nur unter Darwin ein
  Verwaltungsfenster; alle anderen Plattformen erhalten `null`.
- `apps/tray/src/window-win32.ts` zeichnet die bisherige kleine Karte selbst.
- `apps/tray/src/index.ts` und `packages/ipc/src/client.ts` enthalten die gemeinsame
  Steuerung und den Transport über Named Pipes.
- `mobile/ios/Wave/WaveView.swift` und Androids `WaveScreen.kt` bündeln derzeit
  Waves, Dienste, Beitritt und Einstellungen in einer langen Ansicht.
- `mobile/ios/Wave/CheckView.swift` und Androids `Pages.kt` bieten bereits aktive
  TCP-Verbindungsprüfungen. Diese bleiben erhalten und werden nicht durch die
  passive Mac-Diagnose ersetzt.
- `mobile/core/wavemobile/mobile.go` bietet Beitritt, Pausieren, Status und
  Lebenszyklussteuerung, aber keine Desktop-Befehle für Serve, Expose oder Zertifikate.
- `mobile/README.md` dokumentiert offene Hardwareabnahmen. Diese Planung behauptet
  keinen seitdem erfolgten Gerätetest.

## Funktionsumfang nach Plattform

| Aufgabe | Windows | iPhone / Android |
|---|---|---|
| Wave wählen, beitreten, pausieren, verlassen | Vollständig wie Mac | Vollständig, mit System-VPN-Berechtigung und Browserfreigabe |
| Dienste suchen, öffnen und Adresse kopieren | Desktop-Liste | Touch-Liste, Detailseite, Teilen-Menü |
| Geräte und eigene Verbindungsdetails | Wie Mac | Eigene Detailseiten, große Schrift berücksichtigen |
| Private Dienste anderer Geräte nutzen | Ja | Ja, soweit Wave-Berechtigungen erlauben |
| Lokalen Dienst dieses Geräts anbieten | Desktop-Funktionsgleichheit als Ziel | Nicht Teil der ersten mobilen Version |
| Öffentlichen Dienst über Pier nutzen | Browser-Aufruf | Browser-Aufruf |
| Auf diesem Gerät per Pier veröffentlichen | Desktop-Funktionsgleichheit als Ziel | Eigenes späteres Vorhaben, kein leerer Freigabe-Tab |
| Zertifikate für lokale Veröffentlichung verwalten | Wie Mac | Keine funktionslose Kopie des Desktop-Formulars |
| Diagnose und Protokoll | Übersicht und Originalmeldungen | Übersicht, bestehender Verbindungstest, Protokoll teilen |
| Updates | Vorhandenes signiertes Desktop-Verfahren | Store/TestFlight bzw. jeweiliger Installationskanal |
| Mitglieder, Rollen und Richtlinien | Control-Web-Einstieg | Control-Web-Einstieg |

Ein Smartphone bedient in dieser ersten Stufe die angebotenen Dienste. Eine
spätere Fernverwaltung von Freigaben auf Mac/PC/Connector ist eine eigene Funktion:
Die lokale IPC-Schnittstelle ist keine vorhandene Fernsteuerungs-API. Dafür wären
Geräteadressierung, Autorisierung, Audit und ein expliziter Agentenbefehl nötig.

Das ist insbesondere auf iOS mehr als eine fehlende Formularseite. Apple nennt
das Hosting von Listenern/Proxys als nicht vorgesehenen Einsatz einer
Packet-Tunnel-Extension. Daraus folgt unsere Produktentscheidung, in der ersten
Mobilstufe keine Desktop-Hosting-Funktionsgleichheit zu versprechen; keine Aussage,
dass jede Form mobilen Hostings technisch unmöglich wäre.
[Apple TN3120](https://developer.apple.com/documentation/technotes/tn3120-expected-use-cases-for-network-extension-packet-tunnel-providers).

## Geplante Oberflächen

### Windows

Ein Hauptfenster und ein kompaktes Tray-Menü. Die linke Navigation entspricht dem
Mac: Geräte & Dienste, Freigaben dieses PCs, Diagnose, Einstellungen. Die
Wave-Auswahl und Verbindungsdetails bleiben im selben Zusammenhang. Schließen
des Fensters beendet nicht den Tunnel; erneutes Öffnen aktiviert dieselbe Instanz.

Die Windows-Fassung bekommt eigene native Bedienelemente. Ausgangspunkt für den
Techniknachweis ist ein Win32-Renderer im vorhandenen Bun/FFI-Host mit normalen
Eingaben, Buttons und Listen. Der heutige GDI-Popover wird nicht zu einer großen,
ausschließlich selbst gezeichneten Formularoberfläche ausgebaut.

Vor der flächigen Umsetzung werden Tastaturnavigation, Accessibility-Baum,
Skalierung und dynamische Listen auf Windows nachgewiesen. Scheitert dieser
Ansatz an diesen Kriterien, wird WinUI 3 als eigener Host bewertet. Dessen
NavigationView ist für adaptive Hauptnavigation vorgesehen; ein Wechsel würde
aber einen zusätzlichen Build-/Installationspfad und eine Entscheidung über die
Wiederverwendung der TypeScript-Controller erfordern. WinUI ist deshalb keine
versteckte Nebenentscheidung der Portierung.
[Microsoft NavigationView](https://learn.microsoft.com/en-us/windows/apps/design/controls/navigationview).

### iPhone und Android-Telefon

Vier feste Ziele: **Dienste, Geräte, Diagnose, Einstellungen**. Der aktuelle Wave
ist bei wavebezogenen Ansichten sichtbar und wechselbar. „Wave hinzufügen“ liegt
in der Wave-Auswahl; die Einstellungen bleiben geräteweit. Eine Dienstzeile öffnet
die Anwendung; weitere Daten und Aktionen liegen auf einer Detailseite bzw. in
einem beschrifteten Menü. Keine schmale Kopie der Desktop-Tabelle.

Auf iOS bleiben SwiftUI und die bestehende Tunnel-Extension; auf Android bleiben
Compose und VpnService. Systemnavigation, Zurück-Verhalten, Teilen-Menü und
Systemschriftgrößen kommen von der jeweiligen Plattform. Wiedererkennung entsteht
durch Aufgaben, Begriffe und Petrol-Akzent. Android muss dafür nicht weiter die
iOS-Zeichenweise einzelner Controls imitieren.

Auf Tablets/iPad wird derselbe Inhalt mit seitlicher Navigation und bei ausreichend
Platz mit Liste und Detail nebeneinander dargestellt. Kein separater Funktionssatz.
Apple empfiehlt stabile Hauptnavigation, Android beschreibt den Wechsel von
unterer Navigation zu seitlicher Leiste abhängig von der Fenstergröße.
[Apple Tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars),
[Android adaptive navigation](https://developer.android.com/develop/adaptive-apps/guides/build-adaptive-navigation).

## Umsetzungspakete in Reihenfolge

### P0 — Gemeinsame Regeln und unveränderte Mac-Referenz

- Aufgaben-/Zustandsmatrix und gemeinsame Beispieldaten festlegen: kein Wave,
  verbunden, pausiert, Freigabe ausstehend, Fehler, veralteter Status, kein Dienst,
  mehrere Waves am selben Server und lange Listen.
- Veröffentlichen-Prüfung, Abbrechen, Entwürfe pro Profil und destructive
  Bestätigungen als rendererunabhängige Workflows spezifizieren. Nur die dazu
  nötige Logik aus `management-macos.ts` herauslösen; Screens beibehalten.
- Fachliche Statusbedeutung für TS, Go, Swift und Kotlin als Vergleichsfälle
  festhalten. Mobile und Desktop behalten ihre unterschiedlichen Protokolle.
- Fähigkeiten explizit modellieren, z. B. lokale Freigabe und aktiver TCP-Test.
  Fehlende Fähigkeiten ergeben keine funktionslosen Aktionen.

**Abnahme:** Bestehende Mac-Regressionen bestehen; Screens und Bedienabläufe
unverändert. Kein ungewollter Befehl bei Wiederholung, Profilwechsel oder Abbruch.

### W1 — Windows-Techniknachweis und erste nutzbare Strecke

- `management-win32.ts` über die vorhandene Plattformweiche anbinden.
- Hauptfenster, Wave-Auswahl, Dienste-/Geräteliste, Suche, Öffnen/Kopieren und
  Verbindungsdetails implementieren; IPC- und Controller-Code wiederverwenden.
- Normale Benutzersitzung für die UI, bestehender System-Daemon als Gegenstelle.
  Named-Pipe-Zugriff und Browserstart auf dem tatsächlichen Ziel prüfen.
- Persistente Fensterinstanz, Größenänderung, Fokusreihenfolge und Erhalt von
  Auswahl/Scrollposition bei Pushes nachweisen.

**Abnahme:** Windows x64 und ARM64 bauen; auf mindestens einem Windows-System
funktionieren reale Verbindung und Dienstöffnung. Tab/Shift-Tab, Enter, Escape,
Strg+F, Narrator und 100/150/200-Prozent-Skalierung geprüft. Architekturentscheidung
zum Renderer vor W2 abgeschlossen.

### W2 — Windows-Desktop vervollständigen

- Private Freigaben, Pier-Prüfung und abschließende Veröffentlichung, Zertifikate,
  Diagnose und Updates an dieselben Workflows anbinden.
- Bestehenden Installations-/Autostartpfad erhalten. Das Ersetzen laufender EXE-Dateien
  und Tunnel-Neustarts bei Updates separat durchlaufen.
- UI-Aufbau und unveränderte Status-Pushes messen. Referenzlast: 100 Geräte,
  300 Dienste; keine komplette Neuerzeugung bei jedem unveränderten Push.

**Abnahme:** Private Freigabe von zweitem Gerät erreichbar; öffentlicher Dienst
von externer Gegenstelle geprüft; Entfernen beendet den jeweiligen Zugriff.
Entwürfe bleiben bei Push/Reconnect erhalten. Kein globaler UI-Stillstand bei
langsamen Befehlen. Installer, Upgrade und Rückkehr aus Standby geprüft.

### M1 — Gemeinsamer mobiler Zuschnitt und iOS

- Bestehende lange SwiftUI-Ansicht in die vier Aufgabenbereiche aufteilen.
- Wave-Auswahl und Suche ergänzen; eigene Geräteidentität und Dienstdetails
  separat anzeigen. Auswahl über Navigation und App-Rückkehr erhalten.
- Passive Übersicht und aktiven Verbindungstest unterscheiden; vorhandenen
  TCP-Test und Log-Export beibehalten. Ein TCP-Erfolg ist kein HTTP-/Login-Test.
- Statusvertrag nur additiv erweitern, wenn eine Aussage Daten braucht: z. B.
  eigene IPv6-Adresse, Gerätezuordnung eines Dienstes oder Messzeitpunkt. Fehlende
  Werte bleiben unbekannt; Zuordnung nicht aus zufällig ähnlichen Namen erraten.
- Decoder, Go-/Swift-Fixtures, deutsche/englische Texte und vorhandene UI-Tests
  gleichzeitig nachziehen. Alte gespeicherte Statusdaten müssen lesbar bleiben.

**Abnahme:** iPhone- und iPad-Layouts, Dynamic Type, VoiceOver, Dark/Light Mode,
Keyboard und leere/fehlerhafte Zustände im Simulator. Danach echter VPN-Lauf auf
iPhone: zwei Waves, Dienstöffnung, WLAN/Mobilfunk-Wechsel, Sperren/Entsperren und
Rückkehr in die App. Speicherverbrauch der Extension protokollieren.

### M2 — Android entsprechend umsetzen

- Dieselben fachlichen Fälle in Compose darstellen; gemeinsame Go-Verträge nutzen.
- Untere Navigation auf Telefonen, seitliche Navigation bei breiten Fenstern.
- Android-Zurück, Systemfreigabe, VpnService-Benachrichtigung, Konfigurationswechsel
  und Wiederherstellung der UI prüfen.
- Nicht unterstützte lokale Hosting-Aktionen bleiben außerhalb der Navigation.
- TalkBack, große Schrift, Tablet/Foldable und Dark/Light Mode abnehmen.

**Abnahme:** Dieselben Benutzeraufgaben wie auf iOS erfolgreich; echte
Android-Gerätetests mit Netzwechsel, Bildschirm aus/an, Prozessneustart,
VPN-Konflikt und zwei Waves. Hintergrundverhalten und Energiebedarf messen.
Ein Emulatorlauf ersetzt diese Abnahme nicht.

### R — Gemeinsame Freigabe

- DE/EN, keine Zugangsdaten in Diagnoseexporten, stabile Profilzuordnung und
  explizite unbekannte/veraltete Statuswerte plattformübergreifend prüfen.
- Screenshots und kurze Rundgänge pro Plattform erzeugen; Unterschiede zur
  Mac-Version in der Dokumentation führen.
- Windows-Testpaket sowie TestFlight-/Play-Testbuilds vorbereiten. Bestehende
  Release-Workflows nutzen; Store-Veröffentlichung ist ein eigener Abschluss.
- Jede Plattform erhält eine eigene Abnahmeliste. Ein grüner Go-Test ist kein
  Nachweis für eine funktionierende iPhone-VPN-Verbindung.

## Nächster konkreter Schritt und Abhängigkeiten

Als Erstes P0 und W1: derselbe ausgewählte Wave, dieselben Dienste und dieselben
Verbindungsdetails in einem persistenten Windows-Fenster. Danach W2, dann M1/M2.
Der mobile Funktionszuschnitt kann vorab als klickbarer Prototyp mit denselben
Beispieldaten konkretisiert werden.

Für die Abnahme werden eine Windows-Maschine/VM sowie ein echtes iPhone und
Android-Gerät mit passenden Testzugängen benötigt. Die Implementierung und
lokalen Vertrags-/UI-Tests können vorher beginnen. Belastbare Zeitangaben folgen
nach dem Windows-Techniknachweis und der Prüfung der verfügbaren Testgeräte.
