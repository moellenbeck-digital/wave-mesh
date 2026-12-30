# Design wavemesh

[Bebilderte Designübersicht als PDF](docs/design/wavemesh-design.pdf) · Stand
29.11.2026. Zeigt Produktfarben, transparente Wortmarken für helle und dunkle
Flächen sowie die Plattformansichten. Die noch offene Windows-Sichtprüfung ist
in der PDF gekennzeichnet.

Wie wavemesh aussieht und warum. Seit 29.11.2026 übernimmt die Produktpalette
Max’ Anthrazit-/Türkis-Entwurf. Die Farben sind aus dem gelieferten JPEG abgeleitet
und für lesbare Texte angepasst; es sind keine behaupteten Original-Designwerte.
Quelle der Wahrheit ist `design/product-colors.json`:

| Was | Wo |
|---|---|
| Tokens, Typo-Skala, `wc-*`-Komponenten der Weboberfläche | `apps/web/src/app/globals.css` |
| Das Zeichen und seine Zustandsfarben | `apps/tray/src/icon.ts` |
| Gemeinsame Produktpalette | `design/product-colors.json`, `bun run design:generate` und `bun run design:check` |
| Die Palette des Tray-Fensters | `apps/tray/src/window-win32-layout.ts` (`PALETTE`), `window-gtk.ts`, `window-macos.ts` |
| `icon.svg` und `favicon.ico` des Frontends | erzeugt mit `bun run icon` aus `icon.ts` |

Wer hier einen Wert ändert, ändert ihn dort — und umgekehrt.

---

## Grundsatz

**wavemesh gehört zur Familie von [wavecenter.org](https://wavecenter.org/de).**
Palette, Schriften und die `wc-*`-Komponenten sind von dort übernommen, damit
die Oberfläche als Teil derselben Familie gelesen wird. Eigen ist genau eine
Sache: **der Akzent ist Türkis statt Gold.** Die nativen Apps verwenden zusätzlich
die Anthrazit-Flächen aus Max’ Entwurf; mobile Hellmodi bleiben erhalten.

Daraus folgen die Regeln, die alles Weitere bestimmen:

- **Marke und Zustand haben unterschiedliche Rollen.** Türkis steht für Aktion
  und Auswahl. Grün kennzeichnet eine bekannte Verbindung, Amber einen Hinweis
  (etwa Relay), Rot einen Fehler. Immer mit Text, nie nur als Farbsignal.
- **Rot nur für Fehler** und für Zustände, die jemand beheben muss
  („nicht freigegeben“).
- **Ruhig statt bunt.** Native dunkle Flächen sind Anthrazit, Text ist nahezu
  weiß mit gedeckten Metadaten. Das helle Web behält Papier und Navy.
- **Kein Token ohne Nutzer.** Was in `globals.css` steht, wird von einer Seite
  getragen. Was keine Seite braucht, kommt nicht hinein.

---

## Marke

### Wortmarke

Verbindlich seit 29.11.2026 auf ausdrücklichen Benutzerwunsch:

- Der Produktname lautet **wavemesh**: durchgehend klein, zusammengeschrieben,
  ohne Leerzeichen und ohne Bindestrich. Das gilt auch im Fließtext, in
  App-Titeln, Dokumentationen, PDFs und Videos auf Deutsch und Englisch.
- Die Wortmarke besteht aus **wave in Schwarz (`#000000`)** und direkt daran
  **mesh in Produkt-Türkis (`#1ea08f`, `brand` in `design/product-colors.json`)**.
  Beide Teile stehen in Space Grotesk mit gleicher Größe und Stärke;
  im Web `text-xl`, `tracking-tight`.
- Auf hellen Flächen ist `wave` schwarz (`#000000`), auf dunklen Flächen weiß
  (`#ffffff`). `mesh` bleibt in beiden Varianten Produkt-Türkis (`#1ea08f`).
  Beide Wortmarken haben einen transparenten Hintergrund: keine weiße
  Trägerfläche, kein Rahmen und kein Schatten. Die Variante richtet sich nach
  der tatsächlichen Fläche unter der Wortmarke, nicht allein nach dem Systemmodus.
  Diese ergänzende Benutzerfreigabe vom 29.11.2026 ersetzt die zuvor geforderte
  helle Trägerfläche. Gewöhnliche UI-Texte mit dem Produktnamen folgen weiterhin
  den lesbaren Textfarben des jeweiligen Modus.
- In der Weboberfläche darf daneben in Slate der Name der Anwendung („Control“)
  stehen. Der zugängliche Name der Wortmarke lautet zusammenhängend `wavemesh`.

Diese Festlegung ersetzt die bisherige Wortmarke in Navy/Petrol und die
Schreibweisen „wave-mesh“ und „Wave Mesh“ als Produktname. Technische Kennungen
wie Repository-Namen, bestehende Domains, Paket-IDs und CLI-Befehle werden dadurch
nicht umbenannt. Bereits erzeugte Screenshots und PDFs dokumentieren ihren
damaligen Stand; bei einer Neuauflage gilt diese Regel.

### Gemeinsame Wortmarken-Ressource

`design/wordmark.png` wird mit `python3 scripts/wordmark.py` aus der eingecheckten
Space-Grotesk-Schrift (600) und `design/product-colors.json` erzeugt. Voraussetzung:
Pillow und fontTools mit WOFF2-Unterstützung. Derselbe Lauf erzeugt Web-, iOS- und
Android-Ressourcen sowie die eingebetteten PNG-/BGRA-Daten für macOS/Windows.
Der Generator erzeugt transparente Varianten: `wordmark.png` für helle Flächen
und `wordmark-dark.png` für dunkle. iOS wählt per Asset-Appearance, Android per
Night-Ressource. Der dunkle Desktop verwendet Weiß/Türkis; die helle Web-Kopfzeile
Schwarz/Türkis. Windows verrechnet den Alphakanal mit der tatsächlichen
Sidebar-Fläche, bevor GDI zeichnet; eine eigene Trägerfläche entsteht nicht.
Der zugängliche Name beider Varianten bleibt `wavemesh`.
Native Fenstertitel und kompakte mobile Titel bleiben normaler Text. Windows
verwendet im hohen Kontrastmodus stattdessen den Namen in den Systemfarben.

### Das Zeichen

Drei Knoten auf einer Scheibe, verbunden zu einem Dreieck, dessen Grundlinie
eine Welle ist — Mesh und Welle in einer Figur.

- **Es ist Geometrie, keine Datei.** Es steht einmal in
  `apps/tray/src/icon.ts` (64-Einheiten-Raster) und wird zur Laufzeit in genau
  der Größe gerastert, die die Plattform verlangt. `bun run icon` schreibt
  daraus `icon.svg` und `favicon.ico`; `apps/tray/test/icon.test.ts` schlägt
  fehl, wenn die eingecheckten Dateien nicht mehr dazu passen.
- **Klein wird es kräftiger gezeichnet.** Bis 32 px sind Striche und Knoten
  dicker und die Welle flacher. Wer das Zeichen anderswo verwendet, nimmt die
  erzeugten Dateien und zeichnet es nicht nach.
- **Der Zustand ist die Farbe des ganzen Zeichens**, nie ein Punkt daran:
  ein Punkt, der in 16 px passt, ist nicht lesbar. Unter macOS deshalb auch
  kein Template-Bild, das das System schwarz oder weiß färben würde.

| Zustand | Farbe | |
|---|---|---|
| Verbunden | `#1ea08f` | Produkt-Türkis; in der kleinen Statusscheibe bleibt der Zustand durch das ganze Zeichen erkennbar |
| Verbindet | `#d99a14` | Bernstein |
| Getrennt | `#7c8b9a` | Slate |
| Marke (Favicon / App-Icon) | `#1ea08f` | Türkis |

---

## Farben

### Weboberfläche (hell)

| Token | Wert | Verwendung |
|---|---|---|
| `paper` | `#fffdf8` | Seitenhintergrund, Header (85 % deckend, mit Blur) |
| `ink` | `#1a1a1a` | Grundtextfarbe, technische Werte (IP-Adressen) |
| `navy` | `#0f2744` | Überschriften, Namen, Beschriftungen, Sekundär-Buttons |
| `slate` | `#7c8b9a` | Nebentext, Metadaten, Abschnittstitel, Offline-Zustand |
| `accent` | `#077366` | Kontrast-Türkis: Primär-Buttons, Links zu Diensten, Online-Punkt, Fokus |
| `accent-strong` | Akzent mit 20 % Schwarz | Hover des Primär-Buttons, Text der Erfolgsmeldung |
| `line` | `#0f274414` | Navy 8 %: jede Trennlinie und jeder Kartenrand |
| — | `#ffffff` | Karten und Eingabefelder |
| — | `#dc2626` | Fehler (Meldung, Badge, Hinweistext) |

**Abstufungen per Deckkraft statt neuer Farben.** Hintergründe und Ränder
entstehen aus Navy, Petrol oder Rot mit Alpha:

| Deckkraft | Navy `#0f2744` | Türkis `#077366` | Rot `#dc2626` |
|---|---|---|---|
| 4 % (`0a`) | Hover von Zeilen (`bg-navy/4`), Hinweisflächen | — | — |
| 6 % (`0f`) | Kartenschatten, neutraler Badge, Abschnittslinie | Hintergrund Erfolgsmeldung | Hintergrund Fehler, Fehler-Badge |
| 8 % (`14`) | `line` | Akzent-Badge | — |
| 10 % (`1a`) | Header-Unterkante | — | — |
| 12 % (`1f`) | Rand Eingabefeld | Ring um den Online-Punkt | — |
| 15 % (`26`) | Rand Sekundär-Button | Rand Erfolgsmeldung | Rand Fehlermeldung |
| 30 % | — | Unterstreichung von Dienst-Links | — |

### Produktpalette für native Apps

| Rolle | Dunkel | Hell |
|---|---|---|
| Grundfläche | `#1c1d1f` | `#f3f5f4` |
| Inhaltsfläche | `#232429` | `#ffffff` |
| Seitenleiste | `#232429` | `#e8eeec` |
| Erhöhte Fläche | `#2c3032` | `#e3eae7` |
| Text | `#eff3f1` | `#182522` |
| Metadaten | `#b0bcb7` | `#52645d` |
| Links / Aktionstext | `#65d8c6` | `#077366` |
| Auswahl | `#1ea08f` | `#08786b` |
| Text auf Auswahl | `#09221f` | `#ffffff` |
| Primäraktion mit weißem Text | `#0b766a` | `#08786b` |
| Verbindung | `#54d48a` | `#197344` |
| Hinweis | `#ffc15a` | `#825600` |
| Fehler | `#ffadb5` | `#b02f3e` |

**Kontrast:** Kleine weiße Schrift auf dem Marken-Türkis wäre zu schwach.
Darum verwendet die ausgewählte Navigation dunklen Text; native Controls mit
weißem Auswahltext bekommen die dunklere Aktionsfläche. Die Token-Tests sichern
mindestens 4,5:1 für Textpaare und 3:1 für Eingabegrenzen. Das ist keine pauschale
Accessibility-Abnahme aller Systemcontrols. Dekorative Trennlinien dürfen leiser sein.

Die Desktop-Karte verwendet dieselbe Quelle über `TRAY_PALETTE`. Für macOS
bleibt Dark Aqua die native Umgebung. Fokus und Systemmenüs behalten ihre
Systemdarstellung. Linux ist nicht Teil dieser Styling-Abnahme.

Eine Verbindungszeile hat drei Zeilen: Wave-Name (`text`, fett), Wave-IP bzw.
Zustandstext und die Control-Server-Adresse des Profils, beide in `muted`. Die
Adresse steht, wie sie konfiguriert ist, mit Schema und Port wie die Dienst-URLs;
lange werden gekürzt (GTK, macOS in der Mitte mit Tooltip, Windows am Ende) und
weiten die Karte nicht auf.

### Lokale Geräteverwaltung (macOS)

Das Statusmenü öffnet ein dauerhaftes, vergrößerbares Hauptfenster. Es bleibt
beim Browserwechsel offen. Die vier Aufgaben stehen in der Seitenleiste;
Private und öffentliche Freigaben sowie Zertifikate sind eigene Einträge der Seitenleiste.
Die Auswahl bleibt bei Statusupdates erhalten. Benannte Formularzeilen sind
links ausgerichtet.
Eine Statusaktualisierung ersetzt keine Eingabefelder und setzt keine Entwürfe
zurück. Öffentliche und private Dienste haben getrennte Ansichten und benennen
ausdrücklich, wer den Dienst erreichen kann.

Die Fläche verwendet `card`, Texte `text`, primäre Aktionen `actionFill`.
Eingabefelder, Auswahlmenüs, Fokus und Bedienhilfen stammen aus AppKit unter
Dark Aqua. Systemtypografie hält native Eingaben und Labels konsistent.
Lange Diagnosen und DNS-Einträge stehen in einem auswählbaren Scrollbereich;
die Aktionsrückmeldung bleibt kurz, damit das Formular bedienbar bleibt.
Die Update-Ansicht gilt für das ganze Gerät. Sie zeigt Kanalwunsch und
serverseitige Zuweisung getrennt; vor der Installation nennt der Knopf den
Tunnel-Neustart. Dynamische Knopftitel und Accessibility-Namen ändern sich
gemeinsam, damit sichtbare Aktion und Screenreader-Ausgabe übereinstimmen.

### Mobile Apps

Die mobilen Apps teilen vier Aufgaben: **Dienste, Geräte, Diagnose,
Einstellungen**. iOS verwendet SwiftUI-Listen und Systemschrift, unten eine
Tab-Bar auf dem iPhone und seitliche Navigation auf dem iPad. Android verwendet
Compose mit Material-Navigation: unten auf Telefonen, seitlich ab 720 dp.
Breite Verzeichnisse zeigen Liste und Details nebeneinander; Diagnose und
Einstellungen erhalten die verfügbare Inhaltsbreite. Die Einstellungen sind
geräteweit, die anderen Bereiche beziehen sich auf den sichtbar gewählten Wave.

Die Farbquelle erzeugt dynamische iOS-Farbassets und Android `ProductColors.kt`.
Listenflächen, Metadaten, Navigation und Material-Container übernehmen die
Palette. iPhone und iPad verwenden die native Systemschrift und Dynamic Type;
Android behält Material-Bedienung und Systemschriftgrößen. Die Hell-/Dunkelwahl
folgt dem Gerät. Das App-Zeichen bleibt geometrisch unverändert.

Dienst öffnen und Details sind getrennte Aktionen. Geräteverbindung ist kein
Nachweis für Anwendungsfunktion oder Anmeldung. Ein ausgeschalteter Tunnel darf
alte Peer-Daten nicht als aktuelle Erreichbarkeit darstellen. Native Teilen-Menüs,
Zurück-Navigation und Systemschriftgrößen bleiben erhalten. Das App-Icon bleibt
das Zeichen weiß auf Türkis, erzeugt aus `markSvg()`.

### Windows-Verwaltungsfenster

Der Teststand verwendet ein persistentes Win32-Hauptfenster mit Standard-Eingaben,
Listen, Auswahlfeldern und Buttons. Die aktuelle Navigation ist als gedrückte
Auswahl erkennbar. Produktflächen und türkise Aktionstitel kommen aus derselben
Palette. Eingaben, Auswahlfelder und Checkbox-Zustände bleiben native Controls;
Segoe UI und Systemskalierung bleiben erhalten. Bei hohem Kontrast werden
Systemfarben verwendet, auch nach einem Wechsel während die App läuft. Lange Listen und der Inhalt kleiner Fenster sind scrollbar.
Unveränderte Statusmeldungen erzeugen keine neuen Controls und ersetzen keine
Eingaben. Das Schließen versteckt das Fenster; der Tunnel läuft weiter.

Tastatur, Narrator, hohe Kontraste und mehrere DPI-Skalierungen müssen vor einer
Windows-Freigabe auf Windows geprüft werden. Cross-Builds und Modelltests ersetzen
diese Prüfung nicht. Details und Abnahmeliste:
[`WINDOWS-MOBILE-UI-UMSETZUNG.md`](docs/WINDOWS-MOBILE-UI-UMSETZUNG.md).

---

## Typografie

| Rolle | Schrift |
|---|---|
| Display (Wortmarke, große Überschriften) | **Space Grotesk** 500/600/700 |
| Fließtext und UI | **Inter** |
| Code, IP-Adressen, Schlüssel | `ui-monospace, SFMono-Regular, "SF Mono", Menlo, monospace` |

Beide Webfonts liefert `next/font` selbst aus — zur Laufzeit geht keine Anfrage
an Google.

**Skala** (Utilities aus `globals.css`):

| Klasse | Größe | Gewicht | Zeilenhöhe |
|---|---|---|---|
| `text-display-md` | `clamp(1.5rem, 3vw, 2.5rem)` | 700 | 1.2 |
| `text-display-sm` | `clamp(1.25rem, 2vw, 1.75rem)` | 700 | 1.25 |
| `text-headline` | 1.375rem | 600 | 1.3 |
| `text-body-lg` | 1.0625rem | — | 1.7 |
| `text-body` | 0.9375rem | — | 1.7 |
| `text-body-sm` | 0.875rem | — | 1.6 |
| `text-caption` | 0.8125rem | — | 1.5 |
| `text-label` | 0.6875rem | 700 | 1.4, Sperrung 0.05em |

Die Display-Stufen und die Headline sind leicht enger gesetzt (−0.01em).
Abschnittstitel (`wc-section-title`) stehen in Versalien, 0.75rem, Slate,
gesperrt — im Tray-Fenster entsprechend `muted`, 0.75rem, Sperrung 0.14em.

---

## Komponenten

Alles Wiederkehrende ist eine `wc-*`-Utility in `globals.css`. Neue Seiten
setzen sich daraus zusammen, statt Stile nachzubauen.

| Klasse | Aussehen |
|---|---|
| `wc-card` | Weiß, Rand `line`, Schatten `0 1px 3px` Navy 6 % |
| `wc-section-title` | Versalien in Slate, darunter eine Linie Navy 6 % |
| `wc-badge` | Pille (`rounded-full`), 0.75rem, Farbe per Inline-Stil (siehe unten) |
| `wc-btn` + `wc-btn-primary` | Petrol, weißer Text, Radius 0.5rem, Hover `accent-strong` |
| `wc-btn` + `wc-btn-secondary` | Transparent, Navy-Text, Rand Navy 15 %, Hover Navy 3 % |
| `wc-input` | Weiß, Rand Navy 12 %, Radius 0.5rem, Fokus: Rand Petrol |
| `wc-label` | Navy, 0.875rem, 500 |
| `wc-alert-success` | Petrol 6 % Fläche, Text `accent-strong` — bewusst kein Grün |
| `wc-alert-error` | Rot 6 % Fläche, Rand Rot 15 %, Text `#dc2626` |

**Badges** gibt es in drei Tönen, immer heller Hintergrund mit kräftigem Text:

| Ton | Hintergrund | Text | Beispiel |
|---|---|---|---|
| Neutral | Navy 6 % | Slate | „flüchtig“ |
| Akzent | Petrol 8 % | Petrol | „2 Dienste“ |
| Fehler | Rot 6 % | Rot | „nicht freigegeben“ |

**Online-Zustand** in Listen: ein Punkt von 8 px — online Petrol mit einem
3-px-Ring Petrol 12 %, offline Slate mit 50 % Deckkraft.

---

## Layout

- **Header:** fest oben, 64 px hoch, Papier zu 85 % mit `backdrop-blur`, eine
  Haarlinie Navy 10 % darunter. Inhalt bis `max-w-7xl`.
- **Inhalt:** zentriert, `max-w-5xl`, `px-6 py-12`. Formulare und schmale
  Dialoge `max-w-md` bis `max-w-lg`.
- **Radien:** 0.5rem (`rounded-lg`) für Buttons, Felder und Hinweisflächen;
  Pillen für Badges; 12 px für die Tray-Karte, 8 px für ihre Zeilen.
- **Listen:** Zeilen getrennt durch `divide-line`, Zeilen-Hover Navy 4 %.
  Auf schmalen Bildschirmen stapeln sich die Spalten (`grid-cols-1`), ab `md`
  stehen sie nebeneinander.
- **Leere Zustände:** zentriert, ein Satz in Slate, darunter die nächste
  Handlung auf einer Fläche Navy 4 %.

---

## Bewegung

- Übergänge sind kurz: 0.2s für Buttons und Felder, 0.5s für Karten.
- Zwei Einblendungen: `animate-fade-in` (0.4s) und `animate-slide-up`
  (0.5s, 16 px von unten).
- `prefers-reduced-motion` schaltet alle Animationen und Übergänge praktisch ab.

---

## Sprache und Ton

- Die Oberfläche spricht **Deutsch und Englisch**, Englisch ist der Rückfall.
  Im Browser entscheidet der Umschalter DE | EN in der Kopfzeile (Cookie
  `wave_lang`), sonst die Sprache des Browsers; `<html lang>` folgt. CLI und
  Tray nehmen die Systemsprache, `WAVE_LANG` setzt sie fest.
- Im Deutschen wird **geduzt**, und es heißt **der Wave** („in deinem Wave“,
  „einem Wave beitreten“) — auch in CLI, Tray und den Apps.
- Kurz und konkret: sagen, was ist und was man tun kann — „In diesem Wave ist
  noch kein Gerät angemeldet.“, nicht „Keine Daten vorhanden.“
- Fachbegriffe, die man im Terminal wiederfindet (`wave-admin`, Tags wie
  `tag:nas`), stehen in Monospace.

---

## Zugänglichkeit

- Petrol auf Papier erreicht etwa 6 : 1, Navy auf Papier deutlich mehr — beides
  genügt WCAG AA für jeden Text.
- **Slate auf Papier erreicht nur etwa 3.5 : 1.** Das reicht für großen Text,
  nicht für kleinen. Slate trägt deshalb nur Nebensächliches (Metadaten,
  Beschriftungen); was jemand lesen *muss*, steht in Navy oder Ink.
- Die native Produktpalette prüft auch `muted` und `offline` als normalen Text
  mit mindestens 4,5 : 1. Offline wird zusätzlich durch den Zustandstext erkennbar.
- Zustand nie nur über Farbe: der Online-Punkt ist `aria-hidden`, der Zustand
  steht zusätzlich als Text da.


## Natives Mac-Hauptfenster (29.11.2026)

Die geprüfte Navigation aus `docs/prototypes/macos/` ist in AppKit übertragen:
184 pt breite Navigation in einer 216-pt-Sidebar, 28 pt Abstand zum
Arbeitsbereich, 18 pt oberer und 24 pt rechter Außenabstand;
Startgröße höchstens 1040 × 700 pt, Mindestgröße höchstens 820 × 520 pt,
bei kleinen Displays auf die verfügbare Fläche begrenzt. Systemschrift, Titel
20 pt, Dienstnamen 14 pt, Adressen/Geräte 12 pt und Pfadangaben 11 pt. Der
Arbeitsbereich scrollt, Navigation und Wave-Kopf bleiben sichtbar.

Das Fenster verwendet die gemeinsame Produktpalette: `background` für den
Arbeitsbereich, `sidebar` für die Navigation, `text`/`muted` für Inhalte.
Ausgewählte Navigation verwendet `selection` mit `onSelection`, Hauptaktionen
`actionFill` mit weißem Text; Dienst-Links verwenden `accent`. Die Palette liegt
in `design/product-colors.json` und wird auch von der Tray-Karte gelesen.

Fünf Aufgaben statt sechs gleichrangiger Verwaltungs-Tabs: Geräte, Dienste,
Freigaben dieses Macs, Diagnose, Einstellungen. Unter der
Gruppe „Freigaben dieses Macs“ stehen eingerückt „Im Wave“,
„Öffentlich über Pier“ und „Zertifikate“ (seit 30.12.2026, vorher Segmente). Öffentlicher Zugriff wird vor dem Senden zusammen mit dem
konkreten Ziel gezeigt und ausdrücklich bestätigt. Das Statusmenü enthält keine
Geräteliste mehr. Einstellungen gelten für den Mac und zeigen keinen Wave-Filter.

Native Suchfelder und Buttons liefern Tastaturbedienung und benannte
Accessibility-Elemente. ⌘F fokussiert die Suche der zuletzt geöffneten Liste (Geräte oder Dienste). Geräte ohne Dienste erhalten
keinen Aufklappknopf. Pfad-/Verbindungsstatus ist keine Zusicherung über die
Gesundheit einer Webanwendung. Alle Beschriftungen gibt es auf Deutsch und Englisch.


### Verdichtung nach Sichtprüfung (29.11.2026)

Dienste stehen in zweizeiligen Reihen mit einer flexiblen Namens-/Adressspalte,
140 pt für Gerät und Pfad sowie 108 pt für Öffnen und Kopieren. Ein dezenter
Trenner (`#2b303e`) hält lange Listen lesbar. Lange Namen/Adressen werden mittig
gekürzt, die vollständigen Werte bleiben als Tooltip und beim Kopieren erhalten.
Die Geräteansicht verwendet dieselben Spalten; Geräteadressen bleiben sichtbar.

Geräte und Dienste sind eigene Seiten mit eigener Suche (seit 30.12.2026, vorher
ein Ansichtsschalter auf einer Seite). Die Erklärung zum Tunnelstatus ist
über ein beschriftetes Info-Symbol abrufbar. Ein ruhender Pfad heißt „Kein
Datenverkehr“, fehlende Pfadbestätigung „Kein bestätigter Pfad“; daraus wird kein
laufender Verbindungsversuch oder geprüfter HTTP-Dienst abgeleitet. Kopieren
bestätigt sich 1,8 Sekunden direkt am Icon, ohne Banner oder Verschieben der Liste.
Die Sidebar nutzt 28-pt-Bedienelemente und 2 pt Abstand. Alle Teilbereiche starten
unsichtbar und werden erst für die ausgewählte Aufgabe eingeblendet.

### Verbindungsdetails

Die Detailseite ist eine Unterseite der Liste, aus der sie geöffnet wurde; die
Navigation behält hier ihre Markierung. Der Kopf bietet die eindeutige Rückaktion
„Zurück zu den Geräten“ bzw. „Zurück zu den Diensten“ statt eines Links auf die bereits geöffnete Seite. Zuerst stehen
Gerätename, DNS-Name, eigene IPv4-/IPv6-Adresse und Control-Server als beschriftete,
selektierbare Werte mit ausgerichteten Kopieraktionen. Adressen kommen aus
`profile.self`; die ebenfalls in `profile.addresses` enthaltenen Dienstadressen
werden nicht als Geräteadresse ausgegeben. Fehlende Werte heißen „Nicht verfügbar“
und haben keine aktive Kopieraktion.

Darunter folgen Browserverwaltung und ein abgetrennter Bereich „Diese Verbindung
entfernen“. Trennen und Verlassen werden dort unterschieden. Ein erster Klick auf
„Wave verlassen…“ zeigt die Folgen, den endgültigen Bestätigungsknopf und Abbrechen.
Die Erklärung bleibt am betroffenen Vorgang; sie erzeugt kein zusätzliches Banner
im Kopf. Profil- oder Seitenwechsel verwerfen die Bestätigung.

### Diagnose

Die Diagnose beginnt mit beschrifteten Zustandszeilen: lokaler Wave-Dienst,
Tunnel, Verbindungswege, Relay und Empfangszeit des letzten Status. Ruhende und
unbestätigte Pfade werden getrennt gezählt. Veraltete WireGuard-Messwerte oder
ein unterbrochener IPC-Kanal ergeben keine aktuelle Erreichbarkeitsaussage.
Die Übersicht ist keine DNS-, HTTP- oder Pier-Prüfung.

Darunter stehen die zuletzt vorgehaltenen Ereignisse. Aufeinanderfolgende
Netzwerkkarten ohne Änderungen und identische Meldungen werden zusammengefasst;
andere Ereignisse bleiben in ihrer Reihenfolge erhalten. Ein Umschalter zeigt
die technischen Originalmeldungen. „Diagnosedaten kopieren“ enthält unabhängig
vom Umschalter die Originalzeilen und beschriftete Verbindungsdaten. Fehlende
Ereignisse haben einen ausdrücklichen Leerzustand. Da der Dienst keine Zeitstempel
pro Ereignis liefert, ergänzt die Oberfläche keine erfundenen Zeiten.


## Pflege und Prüfnachweise zur Produktpalette

1. Werte ausschließlich in `design/product-colors.json` ändern.
2. `bun run design:generate` und `bun run icon` ausführen.
3. `bun run design:check` und `bun test apps/tray/test/product-colors.test.ts` prüfen.
4. Native Ansichten mit Beispieldaten ansehen; Auswahl, Fokus, Formulare und beide
   mobilen Farbmodi prüfen. Windows braucht zusätzlich einen echten Lauf.

Umsetzung und Screens: `docs/PRODUCT-COLORS-2026-11-29.md`.


### Linux-Teststand im Styleguide · 30.11.2026

Die PDF `docs/design/wavemesh-design.pdf` ergänzt auf Seite 12 und 13 echte
GTK-Aufnahmen auf Deutsch und Englisch. Sie dokumentieren die bisherige
Linux-Tray-Karte vor der Übertragung des Verwaltungsfensters. Es sind keine
Omarchy-/Hyprland-Aufnahmen. Den neueren lokalen Stand beschreibt
[`docs/LINUX-UI-UMSETZUNG.md`](docs/LINUX-UI-UMSETZUNG.md).

Quellen: `docs/design/linux/` (PNG und Prüfergebnisse), Docker-Test unter
`test/e2e/docker-ui/`. Die Website bietet macOS und Linux als getrennte
Ansichten an; ihre Linux-Bilder beziehen sich auf diesen früheren Teststand.

PDF neu erzeugen: `python3 scripts/build-design-pdf.py` (ReportLab, Pillow,
fontTools, Brotli). Ausgabe: `output/pdf/wavemesh-design.pdf`; nach Sichtprüfung
nach `docs/design/wavemesh-design.pdf` übernehmen. Der Generator verwendet die
Schriften und Aufnahmen dieses Repositories. Die bisherigen elf Seiten bleiben
als datierter Teststand vom 29.11.2026 erhalten.


## Natives Linux-Hauptfenster (30.11.2026)

Linux verwendet jetzt ein persistentes GTK4-Hauptfenster mit derselben
Aufgabenstruktur wie macOS und Windows: Geräte, Dienste, Freigaben dieses
Geräts, Diagnose, Einstellungen und Wave hinzufügen. Das Tray-Menü ist kompakt;
Linksklick oder „wavemesh öffnen“ präsentiert dasselbe Fenster. Schließen und
Escape verbergen es, der Tunnel läuft weiter. Die bisherige Overlay-Karte wird
neben dem Hauptfenster nicht mehr erzeugt.

Der Hintergrund, die Sidebar, Auswahl und Aktionen lesen ausschließlich
`design/product-colors.json`. Die transparente Wortmarke zeigt „wave“ weiß und
„mesh“ in Produkttürkis. Native GTK-Eingaben, Dropdowns, Listen und Buttons
liefern die Tastaturbedienung. Strg+F fokussiert die Suche. Fenstergröße zunächst
1040 × 700, mindestens 780 × 480; der Arbeitsbereich und lange Listen scrollen,
Sidebar und Wave-Kopf bleiben stehen. Einstellungen sind geräteweit.

Unter „Freigaben dieses Geräts“ stehen in der Sidebar „Im Wave“, „Öffentlich über Pier“ und
„Zertifikate“; der offene Eintrag ist markiert. Jede dieser Seiten zeigt ihre
Einträge in einem Dropdown mit „+“ zum Anlegen und „Bearbeiten“ für die Auswahl, oder genau ein Formular. Die Veröffentlichung erhält eine eigene
Prüfansicht mit Publikum, öffentlicher Adresse, lokalem Ziel, endgültiger
Bestätigung und Abbrechen. Verlassen ist ebenfalls zweistufig. Eingaben bleiben
bei Statusmeldungen und Navigation erhalten. Veraltete Daten werden benannt;
bei unterbrochener Daemon-Verbindung sind schreibende Aktionen gesperrt.

GTK-Steuerelemente werden anhand ihrer Identität weiterverwendet. Ein
Strukturwechsel löst den Fokus vor dem Entfernen alter Widgets; Neuzeichnen
läuft nach dem nativen Signalaufruf. Nur eine explizite Aktualisierung fragt
Pier-/Zertifikatsdaten ab, da eine Pier-Abfrage eine gemeinsame Zone anlegen kann.

Das Hauptfenster ist eine normale X11-/Wayland-Anwendung mit App-ID `wavemesh`,
keine bildschirmfüllende Layer-Surface. Die Abnahme in Docker nutzt GTK4/X11;
Omarchy/Hyprland, Wayland, ein echtes Tray-Panel, Screenreader und VPN-Verbindungen
brauchen weiterhin einen eigenen Lauf. Die historischen PDF-Seiten bleiben als
früherer Teststand erhalten; neue Aufnahmen und Prüfergebnisse stehen im
[Linux-Umsetzungsbericht](docs/LINUX-UI-UMSETZUNG.md).

### DSM-Arbeitsbereich

Die Synology-Oberfläche verwendet dieselben Aufgaben wie die Desktop-App:
Dienste, Geräte, Freigaben, Verbindung, Zertifikate, Diagnose und Einstellungen.
Die persistenten Dialoge bleiben vom austauschbaren Status getrennt, damit
Aktualisierungen keine Eingaben verwerfen. Formulare sind pro Wave getrennt.
`dsm-ui-view.ts` bezieht Hell-/Dunkel-Farben direkt aus
`design/product-colors.json`; die Wortmarke nutzt die transparenten Desktop-
Ressourcen. Keine eigene DSM-Palette. Die kompakte Seitenleiste wird bei schmalen
Fenstern zu einer umbrechenden Navigation. Öffnen eines Dienstes verwendet die
Verbindung des Browser-Geräts; der NAS-Status ist keine Aussage über diese
Verbindung oder die Anmeldung der Anwendung.
