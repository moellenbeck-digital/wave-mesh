# Umsetzung Windows und Mobil

Stand: 29.11.2026. Arbeitsstand zum Goal aus `WINDOWS-MOBILE-UI-PLAN.md`.
Die freigegebene Mac-Oberfläche bleibt gestalterisch unverändert.

## Bereits implementiert

- Gemeinsame Veröffentlichungsprüfung in `ManagementController`: Die Bestätigung
  bindet Wave, Name, lokales Ziel und Port. Geänderte Eingaben erfordern eine neue
  Prüfung; offline und bei mehrfacher Betätigung wird nicht veröffentlicht.
  Der Mac-Renderer verwendet dieselbe Prüfung, ohne neue Bedienelemente.
- Windows: persistentes Win32-Hauptfenster mit Standard-Controls, vorhandener
  Named-Pipe-Steuerung, Wave-Auswahl, Dienst-/Geräteliste, Suche, Details, privaten
  Freigaben, Pier-Prüfung, Zertifikaten, Diagnose und Updates. Fenster schließen
  versteckt die Oberfläche; es stoppt keinen Tunnel. Die native Nachrichtenpumpe
  verwendet `IsDialogMessageW` für die Tastaturnavigation. Systemfarben bleiben
  erhalten. Fensterinhalt und lange Listen sind scrollbar.
- `DesktopManagement` hält Auswahl und Formulare unabhängig von Windows-Handles.
  Profilwechsel verwerfen Bestätigungen, Entwürfe bleiben je Wave erhalten.
  Unveränderte Listen werden bei Status-Pushes nicht erneut befüllt.
- iOS: Dienste, Geräte, Diagnose und Einstellungen; Tab-Bar auf dem iPhone,
  seitliche Navigation sowie Liste/Details auf dem iPad; Wave-Auswahl, Suche,
  Dienstdetails, Geräteidentität und System-Teilen.
- Android: dieselben Aufgaben, Material-Navigation unten beziehungsweise seitlich
  ab 720 dp, getrennte Details bei breiten Fenstern, Suche und System-Teilen.
  Navigationszustand bleibt beim Wechsel zum Protokoll/Verbindungstest erhalten.
- Mobile TCP-Verbindungstests, Browserfreigabe, QR-Beitritt, VPN-Konfliktdialog,
  automatische Verbindung und Protokollexport bleiben bestehen. Es gibt keine
  neuen Hosting-Aktionen auf Telefonen und keine neue Fernsteuerungs-API.

## Lokale Nachweise und Abnahmegrenzen

Ein kompilierter Windows-Build ist keine native Abnahme. Die Rendererwahl bleibt
bis zum nachstehenden Techniknachweis vorläufig; W2 ist als Teststand implementiert.
Die Implementierungsarbeit ist lokal möglich, die Hardwarefreigabe braucht die
unten genannten Geräte und Gegenstellen.

| Prüfung | Ergebnis |
|---|---|
| TypeScript und Biome | Typprüfung bestanden; Biome nach Formatierung der Aufnahme-Manifeste ohne Fehler, bestehende Hinweise/Warnungen bleiben |
| Tray-Suite, einschließlich Mac-Regression | 187 bestanden, 2 GTK-Tests auf macOS übersprungen; 876 Assertions im abschließenden Lauf |
| Go-Kern: Format, Vet, Race-Tests, Bindings | bestanden; Protokoll und Decoder wurden nicht verändert |
| Desktop-Pakete | sechs Zielarchitekturen erfolgreich gebaut; Windows x64/ARM64 als Testpakete kopiert |
| Windows-UI-Fixture | beide EXE-Dateien gebaut; 100 Geräte, 300 Dienste, zwei Profile an demselben Server; kein Daemonzugriff |
| Android | AAR, Debug-APK und unsigniertes Release-AAB gebaut; 9 Unit-Tests bestanden; Lint: 0 Fehler, 21 Warnungen |
| Android-UI | 3 Tests: Suche/Profilwahl, Details/Aufgaben, Wiederherstellung von Suche und Details; Telefon, dunkler Modus mit 150 % Schrift sowie breites Fenster auf Deutsch geprüft |
| iOS | XCFramework, Simulator-App und unsigniertes Gerätearchiv gebaut |
| iPhone-UI | erste vollständige Suite: 20 Tests bestanden; abschließend 3 gezielte Tests im hellen Modus und 2 bei Accessibility Extra Large im dunklen Modus bestanden |
| iPad-UI | Aufgabenwechsel und separate Dienstdetails bestanden; Verbindungstest bleibt erreichbar |
| Native Windows-Laufzeit | hier nicht verfügbar; keine Aussage über erfolgreiche Installation, Narrator oder reale Erreichbarkeit |
| Reale mobile VPN-Verbindung | nicht in diesem Lauf abgenommen; Simulator/FakeTunnel und Android-Cache-Fixture ersetzen keinen Netztest |

Die Android-Prüfung fand einen bestehenden Aufruf einer Android-11-API unter
`minSdk=29`. Die Abbruchdiagnose wird unter Android 10 jetzt ausgelassen.
`mobile/build.sh` richtet die native Go-Bibliothek explizit auf 16-KB-Seiten aus;
die entsprechenden Lint-Warnungen sind beseitigt. Ein echter 16-KB-Gerätelauf
bleibt ausstehend. [Android: Seitengrößen](https://developer.android.com/guide/practices/page-sizes).

### Zustände und gemeinsame Bedeutung

| Fall | Desktop / Windows | Mobil |
|---|---|---|
| Kein Wave | Beitreten verfügbar, profilbezogene Aktionen gesperrt | Beitritt in Einstellungen; leerer Dienste-Bereich führt dorthin |
| Verbunden | Daemonzustand und Gerätepfad, keine Aussage über Login der Anwendung | Tunnel-, Wave- und Peerzustand; Dienstöffnung bleibt eine eigene Aktion |
| Pausiert / Tunnel aus | Wieder verbinden, gespeicherte Identität bleibt | gespeicherte Geräte sichtbar, Erreichbarkeit unbekannt |
| Status veraltet / Control getrennt | Daemon nicht erreichbar ausdrücklich benannt; keine Schreibaktion | ohne laufenden Tunnel, aktivierten Wave und Control-Verbindung keine aktuelle Peer-Erreichbarkeit behauptet |
| Browserfreigabe ausstehend | Öffnen/Abbrechen im Beitritt | vorhandener Anmeldeablauf und VPN-Berechtigung erhalten |
| Fehler | Ergebnis im auslösenden Aufgabenbereich, kein optimistischer Erfolg | bestehende Fehleranzeige, Protokoll und aktiver TCP-Test |
| Kein Suchtreffer | leere Liste, kein Öffnen der zuvor gewählten Zeile | ausdrücklicher Leerzustand, Suche bleibt bearbeitbar |
| Mehrere Waves am selben Server | Profil-ID bindet Befehle, Formulare und Bestätigung | Profil-ID bindet Auswahl; Wechsel verwirft fremde Details |
| Geänderte Veröffentlichung | erneute Prüfung bei geändertem Namen, Ziel, Port; Doppelklick konsumiert nur eine Bestätigung | keine Hosting-Aktion, da der mobile Kern diese Funktion nicht anbietet |
| Lange Listen / Wiederherstellung | stabile Zeilenschlüssel und native Handles; Referenzlast 100/300 | lazy Listen; Android-Such-/Detailzustand mit StateRestorationTester geprüft |

Neue Funktionsfelder im mobilen JSON sind für diesen Zuschnitt nicht nötig.
Nicht vorhandene Gerätezuordnung oder Messzeitpunkte werden nicht aus Namen
abgeleitet. Desktop prüft die gemeldeten Fähigkeiten für private Freigaben und
aktive Diensteprüfung. Mobile behält den eigenen aktiven TCP-Test.

### Messung

`bun scripts/benchmark-management-desktop.ts` misst Status-Decodierung,
Controller und Darstellungsvorbereitung auf dem lokalen Mac (Bun 1.4.2).
Bei 100 Geräten/300 Diensten: erster Aufbau 3,48 ms, unveränderter Push
p50 0,062 ms, p95 0,366 ms, maximal 7,41 ms über 1000 Durchläufe; Auswahl bleibt
erhalten. Das ist **keine Windows-Zeichen-, IPC- oder Startzeitmessung**.
Native Messung und das Verhalten beim Monitorwechsel bleiben Teil von W1/W2.
Rohdaten: `measurements/windows-mobile/desktop-presentation-benchmark.json`.

### Pakete und Bildrundgang

Lokaler Ordner: `dist/platform-preview/2026-11-29/`. Er enthält zwei vollständige
Windows-ZIPs, zwei isolierte Windows-UI-Vorschauen, Android-Debug-APK und
unsigniertes AAB, iOS-Simulator-App und unsigniertes Gerätearchiv sowie Anleitung
und SHA-256-Prüfsummen. Die Windows-Builds heißen `0.18.1+ui-preview.20261129`.
Die mobilen Projektversionen bleiben 0.18.1/Build 1; vor TestFlight/Play sind die
Release-Schritte einschließlich Signierung und Buildnummer erforderlich.

[Bildrundgang und Prüfnachweise](measurements/windows-mobile/index.html).
Die Galerie wurde im Browser bei 390 und 1200 px geprüft: alle 14 Bilder laden,
kein horizontaler Überlauf; alle lokalen Links zeigen auf vorhandene Dateien.
`measurements/windows-mobile/Öffnen.command` öffnet sie per Finder-Doppelklick in Safari.
Die Bilder zeigen tatsächlich ausgeführte Simulator-/Emulator-Oberflächen mit
Beispieldaten. Es gibt keinen nachgebauten Windows-Screenshot. Der Mac-Rundgang
bleibt in `MACOS-UI-RUNDGANG-2026-11-29.md` unverändert.

Die Mac-Referenzdateien `management-view.ts` und `diagnostics-view.ts` stimmen mit
den vor der Portierung festgehaltenen SHA-256-Werten überein. Im Mac-Renderer wurde
nur die Veröffentlichungsprüfung an den gemeinsamen Controller delegiert; Layout
und Bedienelemente wurden in dieser Portierung nicht geändert.

## Windows-Abnahme

1. Isolierte UI-Fixture `scripts/preview-management-win32.ts` auf Windows starten.
   Sie zeigt 100 Geräte und 300 Dienste; sämtliche schreibenden Befehle werden
   lokal abgewiesen. Browserlinks sind in der Fixture deaktiviert. Sie verändert
   weder Daemon, Tunnel noch Serverdaten. `--en` wählt Englisch, sonst Deutsch.
2. Tab/Shift-Tab, Enter, Escape und Strg+F; Narrator liest Steuerelementname,
   Rolle, Zustand und Ergebnis. Hoher Kontrast sowie 100/150/200 Prozent Skalierung
   prüfen. Fokus, Auswahl und Scrollposition bei wiederholten Pushes beobachten.
3. Fenster verkleinern, maximieren, verstecken und über Tray wieder öffnen.
   Keine zweite Fensterinstanz; keine verlorenen Texteingaben.
4. Erst danach das vollständige Testpaket in einer Test-Wave installieren:
   Named-Pipe-Zugriff als normaler Benutzer, Anmeldung, mehrere Waves am selben
   Server, DNS und Dienstöffnung. Daemon läuft weiterhin als LocalSystem-Task.
5. Private Freigabe vom zweiten Gerät und Pier-Veröffentlichung von einer externen
   Gegenstelle prüfen, einschließlich Zertifikatfehler, Entfernen und Abbrechen.
6. Upgrade, gesperrte EXE-Dateien, Neustart und Standby separat prüfen. Keine
   Behauptung über erfolgreiche Installation aufgrund eines Cross-Builds.

## Mobile Hardware-Abnahme

Auf echtem iPhone und Android-Gerät: zwei Waves, Dienstöffnung, WLAN/Mobilfunk,
Sperren/Entsperren, VPN-Konflikt, Prozessneustart und Rückkehr in die App. Dazu
VoiceOver/TalkBack, große Schrift, Hell/Dunkel, Tablet sowie externe Tastatur.
Speicher der iOS-Extension und Android-Hintergrund-/Energieverhalten protokollieren.
Simulator/Emulator prüfen die Oberfläche; sie ersetzen diese Netzabnahme nicht.

Benötigt werden Windows-Maschine/VM, installierbares iPhone-Testprofil und ein
Android-Testgerät sowie eine Test-Wave und eine externe Gegenstelle für Pier.
Store-, TestFlight-/Play-Upload und Produktion sind nicht Teil dieser lokalen
Umsetzung. TestFlight benötigt einen signierten Geräte-/Archivbuild; ein
Simulator-Build ist dafür nicht verwendbar.

## Technische Quellen

- [Microsoft: IsDialogMessageW](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-isdialogmessagew)
- [Microsoft: DPI-Skalierung](https://learn.microsoft.com/en-us/windows/win32/learnwin32/dpi-and-device-independent-pixels)
- [Android: Compose-Tests](https://developer.android.com/develop/ui/compose/testing)
- [AndroidX Test: Espresso 3.7.0](https://developer.android.com/jetpack/androidx/releases/test)
  behebt den Zugriff auf die entfernte `InputManager.getInstance`-Methode.
  Compose zog im ersten Emulatorlauf noch Espresso 3.5.0 transitiv ein; die
  Testabhängigkeit ist deshalb ausdrücklich auf 3.7.0 gesetzt.
