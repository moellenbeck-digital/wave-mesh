# Prüfung des interaktiven Entwurfs

29.11.2026. Lokale HTML-Seite, Playwright/Chromium. Keine produktive Anwendung geändert.

## Durchgespielt

- Dienstsuche ohne Kenntnis des Connectors; Nulltreffer und Suche löschen.
- Dienstvorschau; Cmd+F, Enter und Escape mit Rückkehr zum Suchfeld.
- Private Freigabe mit lokalem Ziel; Entwurf bleibt beim Schließen erhalten.
- Lokale Zielprüfung ausdrücklich ohne Nachweis des externen Zugriffs.
- Öffentliche Freigabe mit eigenem Prüfschritt, öffentlicher Adresse und expliziter Bestätigung.
- Öffentliche Erreichbarkeit bleibt nach Veröffentlichung „Nicht von außerhalb geprüft“.
- Wave-Beitritt mit simulierter Browserfreigabe und anschließender Auswahl des neuen Waves.
- Verbindungsunterbrechung, sichtbarer letzter Stand, gesperrte Änderungen, Wiederverbindung.
- Geräteeinstellungen ohne Wave-Auswahl.
- Geräte-Aufklappzustand bleibt beim Wechsel der Navigationsvariante erhalten.
- Statusmenü enthält Wave-Verbindungen, keine zweite Geräte-/Dienstliste.
- Nicht-HTTP-Ziel wird zurückgewiesen.
- Abbruch eines Löschdialogs erhält die Freigabe; Bestätigung beendet nur diese Freigabe.
- Englische Beschriftungen und helle Darstellung.
- Vier Hauptbereiche bei 1024×700, 760×700 und 390×844: kein horizontaler Seitenüberlauf.
- Visuelle Prüfung von Seitenleiste, öffentlicher Freigabe und schmaler Darstellung. Überlappung der Wave-/Statuszeile auf schmalen Displays behoben und geometrisch nachgeprüft.

Bei der Prüfung wurden außerdem ein Enter-Standardverhalten beim Dialogöffnen und ein verzögertes Toggle-Ereignis beim Layoutwechsel korrigiert. Native Controls werden dadurch noch nicht getestet.

## Quellprüfung und Farben

`node --check app.js` erfolgreich. `bunx biome check docs/prototypes/macos/style.css` erfolgreich, ohne Warnungen. JavaScript mit Biome formatiert; die Projektkonfiguration bezieht JS/HTML nicht in ihren regulären Lint-Lauf ein.

Kontrast nach Quellfarben (gerundet):

| Paar | Verhältnis |
|---|---:|
| Sekundärtext dunkel / ausgewählte Fläche | 5,53:1 |
| Sekundärtext dunkel / erhöhte Fläche | 7,10:1 |
| Primärbutton dunkel, Text / Füllung | 8,34:1 |
| Sekundärtext hell / ausgewählte Fläche | 5,14:1 |
| Primärbutton hell, Weiß / Petrol | 6,04:1 |

## Grenzen und nächste Abnahme

Alle Zustände sind simuliert und nur im Arbeitsspeicher der Seite. Keine echten Netzwerk-, Zertifikats-, Update- oder Daemon-Aufrufe. Die Formulare sind Entwurfsabläufe, kein Ersatz für serverseitige Validierung. Keine vollständige WCAG-/VoiceOver-Abnahme. Safari wird zum Ansehen geöffnet; die automatisierte Prüfung lief in Chromium.

Vor der nativen Umsetzung mit dem Benutzer besonders vergleichen: Dienstliste zuerst, Bezeichnung „Freigaben dieses Macs“, Sichtbarkeit von Wave hinzufügen und Verbindungseinstellungen, Seitenleiste vs. kompakte Navigation. Native Fensterzugänglichkeit, echte Backend-Zustände, Skalierung bei sehr vielen Geräten und Status-Pushes bleiben Implementierungs-/Abnahmeaufgaben.
