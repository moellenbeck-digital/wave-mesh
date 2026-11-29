# Wave Mesh: gemeinsames Mac-Arbeitsfenster

Bedienbarer UX-Entwurf, 29.11.2026. `index.html` direkt in Safari öffnen. Keine Verbindung zum Daemon, keine Netzabfragen, kein echter Tunnel und keine Veröffentlichung. Änderungen gelten nur bis zum Neuladen. Die native Anwendung wird durch diesen Entwurf nicht verändert.

## Gestaltungsplan

Farben: Fläche #14161f, Seitenleiste #1b1e29, aktive Fläche #263340, Text #edf0f7, sekundärer Text #a8b2c8, Petrol #73d1ca. Der helle Petrol-Ton hält Text und Fokus auf dunklem Grund lesbar. Systemschrift für native Anmutung, 13–15 px Lesetext, 26 px Bereichstitel; technische Adressen nur sekundär. Das vorhandene Wave-Zeichen wird wiederverwendet.

```text
Entwurfsleiste: Beispieldaten | Navigation vergleichen | DE/EN | Statusmenü
Wave Mesh / Dieser Mac   | Wave-Auswahl + Verbindung
Navigation              | Bereichstitel + Hauptaktion
                        | Suche + Dienste/Geräte
                        | strukturierte Zeilen mit Öffnen und Kopieren
```

Seitenleiste und kompakte Navigation zeigen dieselben Daten und Abläufe. Ziel: Geräte-/Dienstzugriff an einem Ort; Freigaben besitzen ihren Wave-Kontext; Einstellungen gelten für diesen Mac. Kurze Listenzeilen statt Dashboard-Kacheln. Keine dekorativen Animationen, keine zweite Geräteliste im Statusmenü. Vergleich vor Umsetzung: Eine zusätzliche Übersicht wurde weggelassen, weil sie in diesem Entwurf lediglich die Dienstliste und den ohnehin sichtbaren Verbindungsstatus wiederholen würde.

## Durchspielbare Aufgaben

1. „ArgoCD“ oder „grafana“ suchen, Dienst öffnen, Demo-Vorschau ansehen, Adresse kopieren. Geräteansicht mit aufklappbaren Diensten. Nulltreffer und Cmd/Ctrl+F.
2. Freigaben dieses Macs → Privat im Wave → Dienst freigeben. Name und lokales Ziel, lokale Zielprüfung, getrenntes Beenden mit Bestätigung.
3. Öffentlich über Pier → Veröffentlichung vorbereiten → Reichweite und Ziel prüfen → explizit veröffentlichen. Zertifikat/Listener simuliert; öffentliche Erreichbarkeit bleibt ausdrücklich ungeprüft.
4. Wave hinzufügen → Server/Name eingeben → Browserfreigabe simulieren. Wave-Kontext wechseln und laufende Eingaben pro Wave erhalten.
5. Diagnose → Verbindungsunterbrechung simulieren → letzte Daten sehen → erneut verbinden. Geräteeinstellungen und Updates bleiben unabhängig vom Wave.

Zusätzlich: kleines Statusmenü, Konfigurationsdetails, Zertifikatsverwaltung, gezielter Kontext für die Webverwaltung als Vorschau, Deutsch/Englisch, helle/dunkle Darstellung, Größenanpassung. In der späteren nativen Umsetzung müssen unterstützte Browserrouten und echte IDs verwendet werden. Demo-Zeitwerte und Zustände sind keine Messwerte.

Die Browserprüfung ersetzt weder native VoiceOver-Abnahme noch einen Nutzertest. Der Entwurf zeigt außerdem keine vollständige technische Update- oder Zertifikatsimplementierung.
