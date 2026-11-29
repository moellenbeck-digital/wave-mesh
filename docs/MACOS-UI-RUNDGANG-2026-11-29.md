# Neue Mac-Oberfläche: Bildübersicht und vertonter Rundgang

Erstellt am 29.11.2026 auf Basis der aktuellen nativen Mac-Oberfläche, einschließlich
der neuen Verbindungsdetails und Diagnose.

Lokaler Ausgabeordner:
`/Users/moellenbeck/Movies/Wave-Mesh/UI-Rundgang-2026-11-29`

- `index.html`: Video, elf Kapitel, 13 kommentierte Ansichten, UX-Bewertung.
- `Gesamtuebersicht.png`: zehn Hauptansichten als große Bildübersicht, 3200 × 4061 px.
- `Wave-Mesh-Mac-Rundgang-ElevenLabs.mp4`: 8:46 Minuten, 2560 × 1440, H.264/AAC.
- SRT/VTT, Sprechertext, Kapitelzeiten, Produktionsskripte und QA-Protokoll.
- `Öffnen.command`: startet bei Bedarf den lokalen Server und öffnet den Browser.

Die zwölf Originalaufnahmen stammen aus der isolierten nativen Vorschau mit
Beispieldaten. Es wurden keine Dienste veröffentlicht und keine Tunnel verändert.
Die Ansichten werden als Lesepausen gehalten; es ist kein durchgehend aufgezeichnetes
Live-Video. Die zusätzliche Pier-Bestätigung ließ sich wegen `cgWindowNotFound`
nicht aufnehmen und wird ausdrücklich als Ablaufskizze erklärt. `--tour` an der
Vorschau beschreibt dafür eine erlaubte Beispielkonfiguration ohne Netzwerkzugriff.

Stimme ausschließlich ElevenLabs, konfigurierte Stimme „Daniel - Corporate
Narration“, Modell `eleven_multilingual_v2`. Zugangsdaten wurden nicht abgelegt.

## Sichtprüfung

Die gemeinsame Navigation, festen Aktionsspalten, beschrifteten Verbindungsdaten und
getrennten Diagnose-/Originalansichten sind in den Aufnahmen nachvollziehbar.
Die vollständige Betrachtung je Ansicht steht in `UI-Pruefung.md` im Ausgabeordner.

Konkrete Nacharbeit aus dieser Aufnahme:

1. Den langen Kopfknopf „Pier-Konfiguration laden“ bei schmalen Fenstern innerhalb
   des Inhalts halten.
2. Den Hinweis mit „Aktualisieren“ an die tatsächliche Knopfbeschriftung angleichen.
3. Doppelte Hinweise in Pier- und Beitrittsansichten entfernen.
4. Vollständigen manuellen VoiceOver-Durchlauf nachholen.
5. Private und öffentliche Erreichbarkeit weiter mit passenden Gegenstellen
   abnehmen; die Aufnahmen ersetzen diese Tests nicht.

## Prüfung der Ausgaben

- Vollständige MP4-Dekodierung ohne Fehler.
- Elf eingebettete Kapitel, 143 zeitlich konsistente Untertitelabschnitte.
- Gemessene integrierte Lautheit −16,1 LUFS.
- Wiedergabe und Sprung zum Diagnosekapitel im Browser geprüft.
- Alle 13 Ansichtswechsel ohne JavaScript-Fehler geprüft.
- Bei 390 px Breite kein horizontaler Überlauf.
- Videoausschnitt der Diagnose und große Gesamtübersicht visuell geprüft.
- Eigene native Vorschauprozesse nach Abschluss beendet.

Die vorausgehende App-Abnahme mit 181 bestandenen Tray-Tests und zwei auf macOS
übersprungenen GTK-Tests bleibt in `MACOS-UI-UMSETZUNG.md` dokumentiert. Für die
Ergänzung der Aufnahme-Fixture liefen Typprüfung und gezielte Biome-Prüfung erfolgreich.
