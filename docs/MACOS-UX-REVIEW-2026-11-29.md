# macOS: zwei Fenster, ein unklarer Arbeitsablauf

UX-/UI-Review vom 29.11.2026. Status: Analyse und Gestaltungsempfehlung; keine Änderung an Anwendung oder Installation.

## Ergebnis

Zwei umfangreiche, teilweise überlappende Bedienoberflächen sind für Wave Mesh nicht erforderlich. Empfohlen wird **ein dauerhaftes Hauptfenster für Geräte, Dienste und Freigaben**, ergänzt um ein **kleines Menüleistenmenü für Status, Verbinden/Trennen und „Wave Mesh öffnen…“**. Das Menü ist ein Schnellzugriff und enthält keine zweite vollständige Geräteverwaltung.

Die Hauptursache der Verwirrung ist die Aufgabenverteilung: Das kleine Fenster bietet die besser strukturierte Geräteliste; das große Fenster bietet mehr Aktionen, stellt dieselben Geräte aber als Text dar. Ein Wechsel kostet Orientierung und verbessert die eigentliche Alltagsaufgabe „Dienst finden und öffnen“ nicht zuverlässig.

Das frühere Ersetzen des Ansichts-Dropdowns durch Tabs war eine Verbesserung der Auffindbarkeit. Es hat die darüberliegende Informationsarchitektur nicht gelöst. Die bisherigen sechs Tabs mischen Objekte, Aufgaben und verschiedene Geltungsbereiche.

## Grundlage und Grenzen

- Zwei vom Benutzer gelieferte Screenshots vom 29.11.2026, 07:45 und 07:48.
- Aktueller Projektcode: `apps/tray/src/index.ts`, `window-macos.ts`, `window-view.ts`, `management-macos.ts`, `management.ts`, `management-messages.ts`.
- Projektvorgaben in `AGENTS.md` und `DESIGN.md`.
- Skills: [Frontend Design](/Users/moellenbeck/.agents/skills/frontend-design/SKILL.md) und [Design Critique](/Users/moellenbeck/.codex/plugins/cache/claude-cowork/design/1.1.0/skills/design-critique/SKILL.md).
- Ergänzend Apples Human Interface Guidelines und W3C-Kontrast-/Farbleitlinien; Quellen unten.

Dies ist eine heuristische Prüfung mit Codeabgleich, keine beobachtete Nutzerstudie und kein vollständiger VoiceOver-Test. Kein Tunnel wurde dafür getrennt, keine Freigabe verändert. Die Screenshots beweisen nicht, dass beide Fenster dauerhaft gleichzeitig offen stehen. Unterschiedliche sichtbare Maschinen können durch Scrollpositionen entstehen; daraus folgt kein Datenfehler. Die installierte Binary wurde in dieser Prüfung nicht erneut mit dem Arbeitsbaum abgeglichen.

## Warum es derzeit zwei Fenster gibt

`index.ts:67` erzeugt die Verwaltung; `index.ts:76` erzeugt zusätzlich das Tray-Fenster. Beide teilen den `TrayController`, haben aber unterschiedliche Darstellung und Interaktionsmodelle.

Die Tray-Karte ist ein flüchtiges, nicht verschiebbares Fenster, das bei Fokusverlust schließt (`window-macos.ts:402`, `:547`). Beim Klick auf „Wave verwalten…“ wird sie bereits ausdrücklich geschlossen (`:449`). Ein gleichzeitig stehenbleibendes Popup ist daher nicht die aus den Screenshots abzuleitende Hauptdiagnose.

Die Verwaltung ist ein dauerhaftes, vergrößerbares Fenster (`management-macos.ts:202`). Das ist für längere Eingaben und Browserfreigaben sinnvoll. Für diese Eigenschaft ist jedoch keine zweite parallele Geräteübersicht erforderlich. Der bisherige Tray-Zweck steht ausdrücklich in `AGENTS.md`; bei einer späteren Umstellung müssen diese Vorgaben und `DESIGN.md` mitgezogen werden.

## Aufgabenprüfung

| Aufgabe | Heute | Auswirkung | Empfohlen |
|---|---|---|---|
| Verbindung schnell prüfen | Schalter und IP in der Tray-Karte; anderer Verbindungsbutton in der Verwaltung | Gleicher Zustand, unterschiedliche Darstellung | Kompakter Status mit eindeutig benanntem Wave; gleiche Zustandswörter überall |
| Dienst finden | Unter einer Maschine aufklappen oder im anderen Fenster Text durchsuchen | Man muss zunächst den Host kennen oder das Fenster wechseln | Suche nach Dienst, Gerät, DNS-Name und IP im Hauptfenster |
| Dienst öffnen | Im Tray ist die Dienstzeile ein Button; im Verwaltungsüberblick wird sie als Text ausgegeben | Der ausführlichere Bildschirm verliert eine wichtige direkte Aktion | Strukturierte Zeile mit „Öffnen“ und „Adresse kopieren“ |
| Lokalen Dienst anbieten | Tabs „Privat“ oder „Öffentlich“ | Nutzer muss die Begriffe und die verstreute Anordnung verstehen | Bereich „Freigaben dieses Macs“, darin explizit getrennte private und öffentliche Abläufe |
| Weiterem Wave beitreten | Dauerhafter Tab neben Inhaltsansichten | Seltene Aktion wird zur Hauptnavigation | „Wave hinzufügen…“ als Aktion neben der Wave-Auswahl |
| Updates einstellen | Wave-Auswahl über dem Tab „Updates“ | Visuell wavebezogen, tatsächlich geräteweit | Geräteeinstellungen außerhalb des Wave-Kontexts |
| Berechtigungen ändern | Button öffnet `profile.controlUrl` | Browser kann auf Startseite oder anderem zuletzt gewählten Wave landen | Unterstützten, konkreten Wave-/Rechte-Kontext öffnen; Login-Rückkehr mitdenken |
| Verbindung entfernen | „Wave verlassen…“ mitten in der Hauptansicht | Dauerhafte Entfernung konkurriert mit alltäglichem Trennen | Verbindungsdetails bzw. Aktionenmenü, klare Folgen und eigene Bestätigung |

## Befunde mit Priorität

### Hoch: zwei unterschiedliche Objektmodelle für dieselben Geräte

Die Tray-Karte besitzt strukturierte `MachineRow`-/`ServiceRow`-Daten, Aufklappen, Kopieren und Öffnen. Die Verwaltung baut in `management-macos.ts:578` aus DNS-Namen, IPs, Diensten und Ereignissen einen String für ein einziges `NSTextView`.

Das Ergebnis wirkt wie eine Diagnoseausgabe. Hierarchie, zeilenbezogene Aktionen und gezielte Statusanzeige fehlen im Überblick. Lange Connector-Listen verschieben relevante Einträge nach unten. Ein Textfeld ist für kopierbare Diagnoseausgaben geeignet, als primärer Dienstbrowser aber unzureichend.

**Änderung:** Eine wiederverwendete strukturierte Geräte-/Dienstansicht im Hauptfenster. Diagnoseausgabe separat und kopierbar halten. Host-Zuordnung weiterhin anzeigen; zusätzlich eine nach Diensten durchsuchbare Darstellung anbieten. Anzeigenamen dürfen die tatsächlich gelieferte URL nicht verändern.

### Hoch: falsche Gewichtung im Verwaltungsfenster

Im ersten Screenshot folgen auf Überschrift, Wave-Auswahl und Tabs sechs breite Aktionszeilen: Trennen, Abbrechen, Browserverwaltung, Verlassen, Suchen, Aktualisieren. Die eigentlichen Geräte beginnen erst weit unten. Das entspricht unmittelbar dem vertikalen Stack im Code (`management-macos.ts:94–185`).

Gleich große Buttons suggerieren gleich wichtige Aufgaben. „Wave verlassen…“ ist wesentlich seltener und folgenreicher als ein Dienstaufruf. „Verbindungsaufbau abbrechen“ beansprucht dauerhaft Platz, obwohl kein Aufbau läuft.

**Änderung:** Oben kompakter Wave-Status und Suche, dann sofort die Liste. Trennen in die Statuszeile; Abbrechen nur als Teil eines laufenden Verbindungsaufbaus. Verlassen in Verbindungsdetails. Aktualisieren als kleine sekundäre Aktion mit erkennbarer Lade-/Fehlerrückmeldung. Fehlende Rechte oder Voraussetzungen weiterhin erklären, nicht unterschiedslos alle deaktivierten Controls verstecken.

### Hoch: Navigation vermischt Geltungsbereiche

„Dieses Gerät“ enthält andere Geräte, „Beitreten“ ist eine Aktion, „Öffentlich“ und „Privat“ sind Reichweiten von Freigaben, „Zertifikate“ sind technische Ressourcen, „Updates“ betreffen die ganze Installation. Die Reihenfolge trennt zudem Privat und Öffentlich durch Zertifikate.

**Änderung:** Dauerhafte Bereiche an Aufgaben ausrichten. Vorschlag: Übersicht, Geräte & Dienste, Freigaben dieses Macs; Diagnose und Einstellungen als nachgelagerte Bereiche. Zertifikate zunächst beim betroffenen Dienst sichtbar machen, mit weiterhin zugänglicher vollständiger Zertifikatsverwaltung für Geräte- und Sonderzertifikate. Geräteeinstellungen wie Updates außerhalb des ausgewählten Waves führen.

Tabs bleiben für wenige gleichartige Ansichten geeignet. Die Empfehlung ist nicht, zum verborgenen Ansichts-Dropdown zurückzugehen. Eine Sidebar ist bei dieser wachsenden Desktop-Struktur plausibel; bei geringer Breite muss sie einklappbar sein. Ob eine kleine Tab-Leiste nach der Neuordnung genügt, ist im Prototyp zu vergleichen.

### Hoch: Dienste sind hinter Infrastruktur versteckt

Die Tray-Liste beantwortet zuerst „Welche Maschinen gibt es?“. Häufig lautet die Aufgabe jedoch „ArgoCD öffnen“ oder „die Projektseite finden“. Bei vielen ähnlich benannten Connectors muss man sich merken, welcher Host welchen Dienst trägt. Die kleine Karte bietet keine eigene Suche.

**Änderung:** Suche unmittelbar erreichbar; Treffer zeigen Dienstname, Gerät, Wave und echte Adresse. Eine Geräteansicht bleibt für Administration erhalten. Favoriten oder zuletzt verwendete Dienste wären eine spätere, zu validierende Ergänzung – sie sind noch keine vorhandene Funktion und keine Voraussetzung für die erste Verbesserung.

### Mittel bis hoch: unklarer Wave-Kontext beim Wechsel in den Browser

Der Button „Berechtigungen im Browser verwalten“ öffnet in `management-macos.ts:316` lediglich die Server-URL. Ein expliziter ausgewählter Wave oder eine Rechte-Seite wird nicht übergeben. Das beweist nicht, dass der Browser immer falsch landet, lässt den Kontext aber von seiner Sitzung abhängig werden.

**Änderung:** Passende Browserroute und serverseitige Wave-ID korrekt auflösen; lokale Profil-ID nicht ungeprüft als Web-ID verwenden. Wo kein sicherer Direktlink möglich ist, „Webverwaltung öffnen…“ sagen und den Kontext verständlich übergeben.

### Mittel: Suche ohne klare Trefferkommunikation

Die Suche liest beim Rendern den Feldinhalt und filtert die zusammengesetzten Gerätetexte (`management-macos.ts:596`). Sie liefert keine strukturierte Trefferliste und keinen eigenen Nulltreffer-Zustand. Der sonstige Profiltext bleibt stehen. Der Suchknopf stößt über den gemeinsamen Handler ein Update an; Status-Pushes können das Feld ebenfalls beim Rendern berücksichtigen.

**Änderung:** Definierte lokale Filterung während der Eingabe, sichtbare Trefferzahl, „Keine Geräte oder Dienste gefunden“, Löschen der Suche und Cmd+F. Suchbereich ausdrücklich „in diesem Wave“ oder „alle Waves“. Die Suche darf nicht unbemerkt Verbindungen oder Netzabfragen auslösen.

### Mittel: Status, Fortschritt und Ergebnis sind zu wenig an die Aufgabe gebunden

Ein eingeschalteter Schalter ersetzt keine gut erkennbare Beschriftung „Verbunden“. Die Verbindungspfad-Informationen der Tray-Zeilen sind überwiegend Tooltips; Offline-Namen werden abgedunkelt. Die Verwaltung verwendet ein gemeinsames Ergebnisfeld je Wave, das über mehrere Tabs hinweg gelesen wird (`management-macos.ts:566`, `management.ts:message`). Eine Meldung aus der vorherigen Aufgabe kann dadurch im nächsten Tab ohne Kontext erscheinen.

**Änderung:** Verbunden, Verbindet, Freigabe im Browser nötig, Getrennt und Daten veraltet textlich unterscheiden. Aktionsmeldung am betroffenen Objekt anzeigen, mit Kontext und Wiederholungsaktion. Ladezustände nicht als leere Liste oder Erfolg darstellen. Die bereits vorhandene Trennung „lokales Ziel erreichbar“ versus „öffentlich von außen geprüft“ ausdrücklich erhalten.

### Mittel: kleine Displays und Informationsdichte

Das Verwaltungsfenster hat 700 × 700 pt Mindestinhalt und 760 × 780 pt Ausgangsgröße (`management-macos.ts:208`). Nur die Textausgabe ist scrollbar; die Aktionsstapel darüber verbrauchen feste Höhe. Eine Bildschirmaufnahme in Retina-Pixeln darf nicht mit diesen logischen Punkten gleichgesetzt werden. Ob das Fenster auf der konkreten Maschine über den sichtbaren Arbeitsbereich ragt, wurde hier nicht gemessen.

**Änderung:** Fenstergröße gegen den sichtbaren Arbeitsbereich begrenzen, größenflexibles Inhaltslayout und wiederhergestellte Fensterposition. Lange deutsche Beschriftungen und lange DNS-Namen bei schmalen Fenstern prüfen. Kompaktheit durch bessere Gruppierung erreichen, nicht durch kleinere Schrift.

### Mittel: Kontrast und Assistenzbedienung

Berechnung aus den deckenden Quellfarben, ohne Screenshot-Pixelschätzung:

| Kombination | Verhältnis | Beurteilung für kleine Schrift |
|---|---:|---|
| `text #d7dbe8` auf `card #14161f` | 13,04:1 | Gut |
| `muted #7f88a3` auf `card #14161f` | 5,11:1 | Über dem 4,5:1-Vergleichswert |
| `muted #7f88a3` auf `active #232838` | 4,16:1 | Zu schwach für normalen kleinen Text nach diesem Maßstab |
| `offline #5c6480` auf `card #14161f` | 3,08:1 | Zu schwach für lesbare Geräteinformation |
| `service #7ecfcf` auf `card #14161f` | 10,06:1 | Gut |

Die W3C-Werte dienen hier als überprüfbarer Gestaltungsmaßstab, nicht als Behauptung einer vollständigen WCAG-Zertifizierung einer nativen App. Offline-Gerätenamen bleiben Information; sie sollten nicht bloß deshalb wie unlesbare deaktivierte Bedienelemente erscheinen. Status zusätzlich mit Text kennzeichnen. [W3C: Textkontrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html), [W3C: Farbe](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html).

Positiv: Die Verwaltung setzt Accessibility-Namen für Felder, Tabs und Aktionen. Kopier-Symbole im Tray haben eine Accessibility-Beschreibung. Die Trefferfläche fürs Aufklappen ist im Code größer als das sichtbare Dreieck. Die Kritik „nur der kleine Pfeil ist klickbar“ wäre daher falsch.

Offen: verständliche VoiceOver-Namen und aufgeklappter Zustand der transparenten Zeilenbuttons, Fokusreihenfolge, Full Keyboard Access, Cmd+F, Enter für Treffer, Tastaturbedienung aller Freigaben. Native Controls allein beweisen diese Eigenschaften noch nicht. Die derzeitige dunkle Erscheinung ist erzwungen; Systemdarstellung und höherer Kontrast sollten gesondert geprüft werden. Der blaue native Schalter ist kein automatischer Bedienfehler; Markenfarben und systemnative Zustände müssen bewusst und dokumentiert zusammenpassen.

## Was erhalten bleiben sollte

- Sichtbare Navigation statt eines versteckten Ansichts-Dropdowns.
- Aufklappbare Dienste mit stabilen Zeilenschlüsseln und erhaltenem Aufklappzustand.
- Direkte Aktionen zum Öffnen und Kopieren; präziser sagen, ob DNS-Name, IP oder URL kopiert wird.
- Ein dauerhaftes Fenster, das Browserwechsel überlebt und Formulareingaben behält.
- Gemeinsamer Controller, Sperren laufender Aktionen und erkennbare veraltete Daten.
- Explizite Unterscheidung zwischen privater Freigabe und öffentlicher Veröffentlichung.
- Ehrliche Grenzen des lokalen Zieltests und eine Bestätigung vor dem Entfernen.
- Ruhige Wave-Palette und Systemschrift in nativen Controls. Ein kompletter Technologiewechsel ist für diese Verbesserung nicht erforderlich.

## Vergleich der Fenstermodelle

| Variante | Vorteil | Nachteil | Urteil |
|---|---|---|---|
| Nur ein großes Popup | Ein Einstieg, wenig Fensterverwaltung | Schlecht für längere Formulare, Browserwechsel und viele Geräte | Für den gewachsenen Funktionsumfang ungeeignet |
| Heutiges Popup plus heutige Verwaltung | Schneller Zugriff und dauerhafte Eingaben vorhanden | Doppelte Gerätelisten, andere Bedienung, schwacher Kontextwechsel | So nicht beibehalten |
| Hauptfenster plus sehr kleines Statusmenü | Ein Ort für die Arbeit; Verbindung bleibt schnell erreichbar | Hauptfenster muss die gute Gerätebedienung übernehmen | Empfehlung |
| Hauptfenster plus reichhaltiges Schnellzugriffs-Popup | Mehr Dienste ohne Hauptfenster erreichbar | Erneut zwei relevante Bedienoberflächen, zusätzlicher Pflegeaufwand | Erst nach belegtem Bedarf für Favoriten erwägen |

Apple sieht Menüleisten-Extras für schnell erreichbare App-Funktionen vor und empfiehlt bei überschaubaren Aufgaben ein Menü. Aufwendige Arbeitsabläufe brauchen dadurch nicht ins Menü gedrängt zu werden. Diese Leitlinie unterstützt den kleinen Statuszugriff; sie schreibt unser konkretes Fenstermodell nicht zwingend vor. [Apple: The menu bar](https://developer.apple.com/design/human-interface-guidelines/the-menu-bar).

## Vorgeschlagene Aufgabenstruktur

```text
Wave Mesh                                      [Verbunden] [Trennen]
Wave: ops.moellenbeck-digital.io                 [Wave hinzufügen…]

Übersicht              Geräte & Dienste              [Suchen … ⌘F]
Geräte & Dienste       Name       Gerät       Status        Aktion
Freigaben dieses Macs  ArgoCD     …connector  …             Öffnen
                       Grafana   …connector  …             Öffnen
Diagnose               …
Einstellungen
```

Schematische Anordnung, keine bereits implementierte Ansicht. Ein Dienststatus muss aus belegten Daten stammen: Ein erreichbares Gerät ist kein Nachweis eines erfolgreichen HTTP-Aufrufs. Unter „Einstellungen“ verschwindet der Wave-Bezug für globale Optionen oder wird deutlich als nicht anwendbar markiert.

Das kleine Menü enthält nur den Verbindungszustand mit eindeutigem Wave, Verbinden/Trennen, „Wave Mesh öffnen…“ und einen Weg zu den Einstellungen. Bei mehreren Waves erhält jede Verbindung ihren klaren Kontext. Eine vollständige Maschinenliste gehört dort nicht mehr hinein. Das Hauptfenster soll zusätzlich über einen verlässlichen App-Einstieg erreichbar sein; die Menüleiste darf nicht der einzig mögliche Zugang sein.

Die Wave-Auswahl selbst darf weiterhin ein Dropdown sein: Sie wählt gleichartige Objekte. Bei nur einem Wave kann der Name statisch erscheinen. Nummerierung und volle Server-URL sind keine primären Titel; Serverinformation bleibt in Details und bei Mehrdeutigkeit sichtbar.

„Freigaben dieses Macs“ führt eigene Angebote auf. „Privat im Wave“ und „Öffentlich über Pier“ bleiben explizite, getrennte Modi. Eine bestehende private Freigabe wird nicht durch einen beiläufigen Schalter öffentlich. Bei Veröffentlichung sind Wave, öffentlich erreichbarer Name, lokales Ziel und Reichweite vor dem Ausführen sichtbar. Zertifikatsprobleme werden an der betreffenden Veröffentlichung mit einer passenden Reparaturaktion erklärt.

Für Sidebar und Details liefert Apple passende Prinzipien: klare Bereichsnavigation, knappe Beschriftung und begrenzte Hierarchietiefe. Bei Platzmangel ist eine kompaktere Navigation zu erwägen. [Apple: Sidebars](https://developer.apple.com/design/human-interface-guidelines/sidebars).

## Systematischer nächster Schritt

1. **Informationsarchitektur festlegen.** Verantwortlichkeit jeder bisherigen Funktion einem Bereich zuordnen; Wave-Kontext und Geräte-Kontext trennen. Keine vorhandene Funktion verlieren. Aktuelle Zwei-Fenster-Vorgaben in AGENTS/DESIGN anschließend konsistent aktualisieren.
2. **Zwei einfache Entwürfe vergleichen.** Hauptfenster mit Sidebar versus neu geordnete, kompakte Hauptnavigation. Gleiche realistische Anzahl und Länge von Geräten/Diensten verwenden. Kein weiterer Farb- oder Animationsentwurf als Ersatz für diese Prüfung.
3. **Fünf Abläufe durchspielen.** Dienst finden/öffnen; lokalen Dienst privat anbieten; bewusst über Pier veröffentlichen; zweitem Wave beitreten; Verbindungsfehler verstehen. Erwartete Ergebnisse und Abbruchmöglichkeiten festhalten.
4. **Ein gemeinsames Listenmodell planen.** Vorhandene Daten, stabile IDs und Controller übernehmen. Suche, Auswahl, Aufklappzustand und Entwürfe bei Status-Pushes erhalten. Kontextübergabe an den Browser mit echten IDs spezifizieren.
5. **Erst danach implementieren.** Zunächst die strukturierte Hauptansicht, dann Menüleistenkarte reduzieren; Dienste, Zertifikate, Onboarding und Updates in die neue Struktur überführen.
6. **Auf dem Mac abnehmen.** Tastatur, VoiceOver, schmale Arbeitsfläche, mehrere Waves, lange Namen, Offline-/Fehlerzustände und Status-Pushes prüfen. Performance erneut messen; aus den Screenshots lässt sich keine aktuelle Laufzeitdiagnose ableiten.

## Abnahmekriterien für den späteren Entwurf

- Innerhalb eines zentralen Arbeitsfensters lassen sich Geräte und Dienste finden und öffnen; kein notwendiger Wechsel zwischen zwei Geräteansichten.
- Ein namentlich bekannter Dienst lässt sich über die Suche ohne Kenntnis des Connectors finden.
- Wave und Reichweite einer Freigabe sind vor dem Ausführen eindeutig.
- Updates sind erkennbar geräteweit, „Wave hinzufügen“ erkennbar eine Aktion.
- Verbunden, Verbindet, Freigabe ausstehend und veraltete Daten sind textlich unterscheidbar.
- Trennen und dauerhaftes Entfernen sind räumlich und sprachlich getrennt.
- Keine Erfolgsmeldung behauptet öffentliche Erreichbarkeit aufgrund eines lokalen Tests.
- Laufende Statusupdates verlieren weder Fokus, Suchbegriff, Auswahl, Scrollposition noch Entwurf.
- Alle Kernaktionen sind per Tastatur und mit verständlichen VoiceOver-Labels erreichbar.
- Kleine aktive Texte erreichen mindestens den 4,5:1-Entwurfsmaßstab; Status bleibt ohne Farberkennung verständlich.
- Ein Mac mit kleiner sichtbarer Arbeitsfläche bleibt ohne unerreichbare Formulare oder abgeschnittene Hauptaktionen bedienbar.

Es wurden noch keine Nutzerzeiten gemessen. Zeitziele oder eine behauptete prozentuale Produktivitätsverbesserung wären vor einem Vergleichstest unbelegt.

## Interaktiver Folgeentwurf

Der am selben Tag erstellte [Mac-Entwurf](prototypes/macos/index.html) macht die
vorgeschlagene Aufgabenstruktur mit lokalen Beispieldaten bedienbar. Oben lässt
sich zwischen Seitenleiste und kompakter Navigation wechseln. Die fünf
Hauptabläufe und zusätzliche Fehler-/Tastaturfälle wurden im Browser geprüft;
Details stehen im [Prüfprotokoll](prototypes/macos/review/QA.md).
Die gesonderte Übersicht entfällt im Entwurf, weil Verbindungsstatus und
Dienstliste ihren Inhalt bereits abdecken. Dies ist ein Prototyp für die
Gestaltungsabnahme, noch kein Umbau der installierten nativen Anwendung.

## Native Umsetzung

Die freigegebene Aufgabenstruktur wurde am 29.11.2026 in die Mac-App übertragen
und als Benutzer-Tray installiert. Verhalten, Messwerte, Installation und die
noch offene manuelle Sicht-/VoiceOver-Abnahme sind in
[MACOS-UI-UMSETZUNG.md](MACOS-UI-UMSETZUNG.md#ein-hauptfenster-statt-zweier-gerätelisten--29112026)
festgehalten. Der HTML-Entwurf bleibt eine eigenständige Demo.
