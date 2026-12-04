# Play-Store-Paket (Android, `org.wavemesh.app`)

Alles, was für den Store-Eintrag von wavemesh nötig ist und sich als Datei erzeugen lässt. Ticket: #29.
Der Produktname heißt überall **wavemesh** (klein, zusammengeschrieben, siehe `AGENTS.md`).

| Datei | Inhalt |
|---|---|
| `listing.json` | Titel, Kurzbeschreibung, Beschreibung in `en-US` (Standard) und `de-DE` |
| `icon-512.png` | App-Symbol, 512 × 512, 32-Bit-PNG (RGBA) |
| `feature-graphic.png` | Feature-Grafik, 1024 × 500, RGB ohne Alpha |
| `generate-graphics.ts` | erzeugt die beiden PNGs aus den Produktdateien |
| `screenshots.sh` | macht im laufenden Emulator je Sprache sechs Handy-Screenshots |
| `play-console.md` | Angaben zum Eintragen: Datenschutz-URL, Datensicherheit, VpnService, IARC, Kategorie |
| `../../../test/mobile/store-listing.test.ts` | prüft Feldlängen und Bildmaße |

## Ablauf

1. **Texte prüfen und ändern**: nur in `listing.json`. Danach `bun test test/mobile/store-listing.test.ts`: der Test wird rot,
   sobald ein Feld zu lang ist, und nennt das Feld.
2. **Grafiken neu erzeugen** (nur nötig, wenn Marke, Wortmarke oder Farbe sich ändern):
   `bun mobile/android/store/generate-graphics.ts`. Das Skript liest `design/product-colors.json`
   (`brand`, dunkler Hintergrund), die Marke aus `res/drawable/ic_launcher_foreground.xml` (die Geometrie ist im Skript
   nachgebaut, mit demselben Sinus wie im Vektor) und `design/wordmark-dark.png` (weiß + türkis, transparent). Es braucht nur
   Bun, keine Bildbibliothek, und die Ausgabe ist bei gleicher Eingabe byteweise gleich. Die Marke ist in
   `icon-512.png` 1,35-fach größer als in der Launcher-Maske, weil Play das Symbol selbst beschneidet und das Quadrat
   sonst leer wirkt.
3. **Screenshots**: Debug-Build bauen (`mobile/build.sh android`, dann `./gradlew :app:assembleDebug`), Emulator
   (Android 13+, Handy-Image, z. B. 1080 × 2400) starten, dann
   `mobile/android/store/screenshots.sh --apk mobile/android/app/build/outputs/apk/debug/app-debug.apk`.
   Ergebnis: `screenshots/en-US/phoneScreenshots/01…06-*.png` und `screenshots/de-DE/…`, je Hinweisseite, Dienste,
   Dienstdetails, Geräte, Diagnose, Einstellungen.
   Das Skript schreibt dieselben Beispieldaten in die privaten Einstellungen der App (`run-as`, daher nur Debug), die
   `NavigationTest` verwendet (`lastStatus` in den SharedPreferences `app`), setzt `disclosureAccepted.v1` und stellt die
   App-Sprache mit `cmd locale set-app-locales` um. Es startet **keinen** VPN und kontaktiert keinen Server; die Geräteliste
   zeigt deshalb „Status unavailable/unbekannt“ statt einer erfundenen Erreichbarkeit. Die Statusleiste wird per
   System-UI-Demomodus aufgeräumt (12:00 Uhr, Akku voll) und danach zurückgesetzt. Die Namen im Beispiel sind
   `*.example`-Domains. *Das Skript ist geschrieben und syntaktisch geprüft, aber noch nicht auf einem Emulator gelaufen.*
4. **In die Console übertragen**: Reihenfolge und alle Antworten stehen in `play-console.md`.

## Grenzen der Play Console (Stand der Prüfung im Test)

| Feld | Grenze |
|---|---|
| Titel | höchstens 30 Zeichen |
| Kurzbeschreibung | höchstens 80 Zeichen |
| Beschreibung | höchstens 4000 Zeichen |
| App-Symbol | 512 × 512 px, 32-Bit-PNG mit Alpha erlaubt, höchstens 1024 KB |
| Feature-Grafik | 1024 × 500 px, JPEG oder 24-Bit-PNG **ohne Alpha** |
| Handy-Screenshots | 2 bis 8 je Sprache, JPEG oder 24-Bit-PNG ohne Alpha, Kantenlänge 320 bis 3840 px, längere Kante höchstens doppelt so lang wie die kürzere |

Hinweis: `screencap -p` liefert PNG mit Alpha-Kanal. Play nimmt Screenshots mit Alpha nicht in jedem Fall an; falls
die Console einen ablehnt, ohne Alpha speichern (z. B. `convert in.png -background white -alpha remove out.png` oder
als JPEG). Der Test prüft nur die Texte und die zwei Grafiken, die hier im Repo liegen.

## Was nur in der Console geht

- App anlegen, Kategorie, Kontakt-E-Mail, Datenschutz-URL eintragen.
- Datensicherheit, VpnService- und Vordergrunddienst-Erklärung (mit Video), Inhaltseinstufung (IARC),
  Zielgruppe, Anzeigen, App-Zugriff für die Prüfer: alles in `play-console.md`.
- Die Texte und Bilder dieses Ordners hochladen (die Play-API aus `play.mjs` setzt sie nicht; `play.yml` lädt nur das Bundle).
- Das **erste** Bundle von Hand in einen Test-Track laden (`mobile/README.md`, Vorbedingungen), erst danach arbeitet `play.yml`.
- Entscheidungen: Kontakt-E-Mail, welche Datenschutz-URL, Kontoart (Organisation/privat, bestimmt, ob ein Geschlossener Test
  nötig ist), Einordnung in „Datensicherheit“ (siehe die Entscheidungspunkte in `play-console.md`).
- Die Datenschutzerklärung auf wave-mesh.org nennt nur „iPhone und iPad“; vor der Einreichung um Android ergänzen (liegt nicht in diesem Repo).
