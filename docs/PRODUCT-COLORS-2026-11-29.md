# Gemeinsame Produktpalette · 29.11.2026

Max’ dunkler Entwurf ist die Grundlage für die Farben von macOS, Windows, iOS und
Android. Die bestehende Navigation bleibt erhalten. Die im JPEG gemessenen
Grundflächen und der Türkis-Ton wurden in eine Palette mit lesbaren Textvarianten
überführt. Es handelt sich um eine Farb-/Styling-Übernahme, keinen pixelgleichen
Nachbau des gesamten vorgeschlagenen Screens.

## Verbindliche Quelle

Der verbindliche Produktname lautet **wavemesh**, klein und ohne Trennzeichen.
Die Wortmarke zeigt **wave in Schwarz (`#000000`)** und **mesh in Türkis
(`#1ea08f`)**, direkt aneinander in Space Grotesk. Ergänzend freigegeben ist
**wave in Weiß (`#ffffff`) auf dunklen Flächen**, mit unverändert türkisem `mesh`.
Beide Varianten sollen transparent und ohne Trägerfläche eingebunden werden.
Die technischen Ressourcen sind auf diese transparenten Varianten umgestellt.
Neue Aufnahmen und die PDF zeigen die Variante ohne weiße Trägerfläche. Diese ergänzende Benutzerfestlegung vom
29.11.2026 ist in `DESIGN.md` und `AGENTS.md` hinterlegt. Die Wortmarke ist in den Apps
eingebunden; die PDF wurde mit aktualisierten Aufnahmen ergänzt. Unveränderte
Funktionsansichten stammen weiter aus dem vorherigen Bildrundgang.

`design/product-colors.json` enthält Marke sowie semantische Rollen für Hell und
Dunkel. Marke: **#1ea08f**, dunkle Grundfläche **#1c1d1f**, Oberfläche **#232429**.
Die Regeln stehen in `DESIGN.md` und `AGENTS.md`. Der frühere Mac-Farbstopp ist auf
ausdrücklichen Benutzerwunsch aufgehoben; die Funktionen bleiben erhalten.

- Desktop importiert die Werte aus `apps/tray/src/product-colors.ts`.
- `bun run design:generate` erzeugt iOS-Farbassets und das opaque App-Icon,
  Android `ProductColors.kt`/Markenfarbe und die Web-Akzentdatei.
- `bun run design:check` erkennt Abweichungen. Die Tray-Tests führen diesen Check
  mit aus. `bun run icon` aktualisiert Web-Icon und Favicon aus derselben Marke.
- Der hellen Weboberfläche bleiben Papier und Navy erhalten; ihr Akzent verwendet
  die lesbare dunkle Türkis-Abstufung.

Türkis kennzeichnet Aktionen und Auswahl, Grün eine bekannte Verbindung, Amber
Hinweise, Rot Fehler. Status bleibt zusätzlich als Text vorhanden. Die Aussage
„Alles erreichbar“ aus dem Entwurf wurde nicht übernommen: eine Geräteverbindung
beweist weder die Funktion einer Anwendung noch deren Anmeldung.

## Plattformen

| Plattform | Umsetzung | Nachweis und Grenze |
|---|---|---|
| macOS | Anthrazit-Flächen, dauerhaft türkise Seitenauswahl mit dunklem Text, türkisfarbene Öffnen-Aktionen, grüner Verbindungsstatus; native Controls | Isolierte native Vorschau mit Beispieldaten, Ansichten Dienste/Freigaben geprüft. Der laufende VPN-Daemon wurde nicht ersetzt. |
| iOS / iPadOS | Dynamische Farbresourcen, Listeneinträge, Metadaten, Sidebar-Auswahl und leere Detailfläche; Hell/Dunkel folgt dem Gerät | iPhone in Hell und Dunkel, iPad in Dunkel; Navigation, Suche und Details in XCTest. FakeTunnel, kein echter VPN-Nachweis. |
| Android | Gemeinsame Compose-/Material-Farben einschließlich Navigation, Feldern, Konturen und Status | Drei Instrumentierungstests in beiden Farbmodi; neun Unit-Tests, Build und Lint erfolgreich. Gespeicherte Beispieldaten, kein echter VPN-Nachweis. |
| Windows | Produktflächen, Aktionstitel und gemeinsame Tray-Palette. Standard-Eingaben, Checkboxen und Listen behalten native Zustands-/Fokusdarstellung. Hoher Kontrast schaltet auf Systemfarben um. | AMD64-/ARM64-Builds und gemeinsame Modelltests. Native Darstellung, Narrator, Fokus und Kontrastwechsel müssen noch auf Windows geprüft werden. |

Windows-Navigation verwendet jetzt ausdrücklich den Checkbox-Stil für die
gehaltene Auswahl (zuvor wurde ein Default-Pushbutton mit `BM_SETCHECK` kombiniert).
Die neue Zeichenroutine lässt die Standard-BUTTON-Semantik bestehen; sie hält
GDI-Ressourcen pro Fenster und gibt sie beim Schließen des Renderers frei.
Grundlagen: [WM_DRAWITEM](https://learn.microsoft.com/en-us/windows/win32/controls/wm-drawitem),
[DRAWITEMSTRUCT](https://learn.microsoft.com/en-us/windows/win32/api/winuser/ns-winuser-drawitemstruct),
[HIGHCONTRASTW](https://learn.microsoft.com/en-us/windows/win32/api/winuser/ns-winuser-highcontrastw).

## Prüfung

- 190 Tray-Tests bestanden, zwei Linux-/GTK-Tests auf diesem Mac übersprungen.
- Kontrastprüfung: alle festgelegten Textpaare mindestens 4,5:1, Eingabegrenzen
  mindestens 3:1. Die türkise Auswahl hat mit dunklem Text 5,14:1.
  Das ist keine vollständige Accessibility-Abnahme der Systemcontrols.
- TypeScript-Prüfung für Hauptprojekt und Web bestanden.
- Biome: keine Fehler; die vorhandenen sechs Warnungen/fünf Hinweise bleiben.
- Desktop-Pakete mit Version `0.18.1+product-colors.20261129` gebaut.
- Simulator-/Emulator-Aufnahmen liegen unter `docs/measurements/product-colors`.
  Ein zunächst falsch konfigurierter Dunkeltest wurde erkannt und mit explizit
  gestartetem Simulator und deaktiviertem parallelem XCTest-Lauf wiederholt.

## Ansehen und weitergeben

`docs/measurements/product-colors/index.html` ist die bebilderte Übersicht.
Auf diesem Mac wird sie über den bereits laufenden lokalen Bildrundgang-Server
angeboten: <http://127.0.0.1:63002/docs/measurements/product-colors/>.
Diese Adresse gilt nur auf diesem Mac.

`dist/product-colors-preview` enthält lokale Testpakete. Die Windows-Vorschau-EXEs
verwenden ausschließlich Beispieldaten; die `wave-windows-*.zip` enthalten den
vollständigen Client. Android ist ein Debug-APK. Das iOS-Gerätearchiv ist
unsigniert und keine direkt installierbare IPA. Keine Store- oder Release-
Veröffentlichung wurde vorgenommen.

## Wortmarke umgesetzt · 29.11.2026

Alle sichtbaren Produktnamen in den angepassten Desktop-, Web- und mobilen
Oberflächen lauten `wavemesh`. Die gemeinsame Grafik aus `scripts/wordmark.py`
verwendet Space Grotesk 600, Schwarz für `wave`, Produkt-Türkis für `mesh` und
eine weiße Trägerfläche. Systemtitel und kompakte mobile Titel bleiben Text.
Windows behält im hohen Kontrastmodus die Systemfarben für den Produktnamen.

Die lokale Mac-Oberfläche wurde atomar ersetzt und neu gestartet; der Daemon
blieb mit PID 66097 aktiv, der IPC-Status weiterhin `up`. Neue Pakete stehen in
`dist/wordmark-preview` mit Prüfsummen; die iOS-Gerätefassung ist unsigniert.
Windows-AMD64/ARM64 wurden gebaut, nicht auf Windows ausgeführt.

Prüfungen: 190 Tray-Tests bestanden (zwei GTK-Tests ausgelassen), TypeScript,
Web-Produktionsbuild, iOS-Simulator-/Gerätebuild, iPhone-/iPad-Navigation und
Wortmarken-Zugänglichkeit sowie Android-Build/Lint/Unit-/Bedientests. Ein Android-
Suchtest scheiterte im ersten Lauf beim Sichtbarkeitscheck und bestand im
Wiederholungslauf sowie nach der Korrektur des kompakten Titels. Der Desktop-
Ressourcencheck überschritt unter parallelen Builds sein 5-Sekunden-Testlimit;
die Suite bestand mit 30 Sekunden Testlimit. Diese Läufe sind keine Hardware-
oder vollständige Screenreader-Abnahme.

Neue Bildnachweise: `docs/measurements/product-colors/wordmark-*`;
`wordmark-evidence.json` enthält deren Prüfsummen. Die elfseitige PDF unter
`output/pdf` wurde mit der Wortmarke und neuen Mac-/iPhone-/iPad-/Android-
Aufnahmen neu erzeugt und nach dem Rendern visuell geprüft.

## Transparente Varianten umgesetzt · 29.11.2026

Die ergänzende Freigabe ist umgesetzt: `wave` schwarz auf hellen Flächen,
weiß auf dunklen; `mesh` unverändert #1ea08f. Die PNGs besitzen echte Alpha-
Transparenz. iOS-Assets und Android-Night-Ressourcen wählen die Variante;
Mac verwendet die dunkle Variante, Web die helle. Windows verrechnet Alpha
mit der Sidebar-Fläche und verwendet im hohen Kontrastmodus Systemfarben.

Mac lokal ersetzt (Daemon PID 66097 unverändert, IPC `up`). Neue Pakete liegen
in `dist/transparent-wordmark-preview`, Build 0.18.1+wordmark.20261129.2.
190 Desktop-Tests, Web-Build, Android-Build/Lint/Unit-Tests und je drei Bedientests
in Hell/Dunkel bestanden. iPad-Navigation und iPhone-Wortmarke in Hell/Dunkel
bestanden; iOS-Gerätearchiv unsigniert gebaut. Windows-Laufzeit bleibt offen.
Die elfseitige PDF enthält die neuen transparenten Aufnahmen und wurde gerendert
und visuell geprüft. Bildnachweise und Prüfsummen: `transparent-wordmark-evidence.json`
im Produktfarben-Bildrundgang. Die vorherigen Wortmarken-Pakete sind historische
Zwischenstände mit weißer Trägerfläche und werden durch diese Pakete ersetzt.
