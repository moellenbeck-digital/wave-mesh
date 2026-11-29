# Wave Mesh – vom lokalen Projekt zur gemeinsamen Arbeit

Konzept vom 28.11.2026. Ziel: eine zusammenhängende Produkttour für Teams,
Interessenten und Administratoren. Erst Nutzen und tägliche Arbeit, danach
Berechtigungen, Infrastruktur und Betrieb. Sprecher ausschließlich ElevenLabs,
konfigurierte Stimme „Daniel – Corporate Narration“.

## Was wir aus der Referenztour übernehmen

Referenz: `/Users/moellenbeck/Movies/MD_Process/produkttour-2026-11-28-erweitert`.
Die 6:43 Minuten lange MD_Process-Tour begleitet eine synthetische Rechnung vom
Modell bis zum Ergebnis. Originalaufnahmen, sechs Kapitel, eine dauerhaft sichtbare
Kapitel- und Fortschrittsleiste sowie kurze Übergänge verbinden die Funktionen.
Sprechertext und Bildwechsel sind aufeinander abgestimmt. Gehaltene Frames geben
Zeit zum Lesen; Wartezeiten werden gekürzt.

Wave Mesh bekommt denselben erzählerischen Aufbau, seine eigene Gestaltung aus
DESIGN.md und mehr Zeit: etwa **12–15 Minuten**. Die vorhandene knapp fünfminütige
Anleitung bleibt als Detailhilfe für private Dienste und Pier erhalten.

## Die Geschichte

Nora entwickelt auf ihrem Mac eine kleine Projektanwendung. Ben soll sie intern
prüfen. Später möchte eine Kundin den freigegebenen Stand ansehen, ohne selbst dem
Wave beizutreten. Das Team nutzt außerdem Dienste auf einem NAS und im Cluster.
Am Ende muss der Administrator die Zugriffe nachvollziehen, einen temporären
Zugang zurücknehmen und den laufenden Betrieb im Blick behalten.

Ein durchgehendes Beispiel verbindet die Tour:

- Team-Wave: `studio.example`.
- Zweiter Wave: `labor.example`, um getrennte Arbeitsbereiche zu zeigen.
- Lokale Anwendung: `http://localhost:3000`.
- Privater Dienst: die vom Server gelieferte Adresse im Studio-Wave.
- Öffentliche Demo: die vom Server gelieferte Adresse in der Pier-Zone.

Alle Personen und Inhalte sind synthetisch. `.example`-Namen sind ausschließlich
Platzhalter. Ein echter Erreichbarkeitsnachweis benötigt die tatsächlich konfigurierte
Testadresse. Kein gezeigter Erfolgszustand ersetzt diesen Nachweis.

## Dramaturgie und Kapitel

| Kapitel | Geschichte und Frage | Funktionen und Aufnahmen | Sichtbares Ergebnis | Zielzeit |
|---|---|---|---|---|
| 1 · Das Projekt | Nora hat eine Anwendung auf ihrem Mac. Wie arbeitet das Team damit? | Kurzer Einstieg mit Mac, Teamgerät und Kundin; private und öffentliche Reichweite als zwei spätere Schritte ankündigen. | Das Ziel der Tour ist klar, bevor die Oberfläche erklärt wird. | 0:40 |
| 2 · Das Team verbinden | Ben kommt zum Projekt hinzu. | Browser-Anmeldung; Wave mit Namen und DNS-Suffix anlegen; Mitglieder und Einladungen; Mac-Beitritt und Gerätefreigabe; Tray und Verwaltungsfenster. Konto-Sicherheit mit Verweis auf Kapitel 7. | Zwei genehmigte Geräte gehören zum richtigen Wave. | 1:40 |
| 3 · Gemeinsam arbeiten | Nora und Ben finden Geräte und bestehende Dienste. | Live-Geräteliste; online/offline; Gerätename, Adresse und Kopieren; Dienste aufklappen/öffnen; Suche; mehrere Waves, auch an einem Server; verbinden/trennen. Direktpfad und Relay anhand des beobachteten Status erklären. | Ein vorhandener Dienst wird vom berechtigten Teamgerät erreicht; getrennte Waves bleiben nachvollziehbar. | 1:40 |
| 4 · Das lokale Projekt teilen | Ben soll Noras neue Anwendung intern prüfen. | Tab Privat; Name und Loopback-Ziel; private Dienstadresse; Freigabe und lokaler Verbindungstest; Aufruf vom zweiten Gerät. HTTP im verschlüsselten Tunnel und Browser-HTTPS kurz unterscheiden. | Die Anwendung bleibt auf localhost und ist über die erlaubte Wave-Verbindung erreichbar. | 1:35 |
| 5 · Die Kundendemo | Die Kundin soll genau diese Anwendung von außen sehen. | Öffentlich; Pier-Voraussetzungen und Geräteerlaubnis; Name, Ziel und Listener-Port; HTTPS-Veröffentlichung; Zertifikate und eventuelle DNS-Challenge; externer Aufruf; eigene Anmeldung der Anwendung. | Ein explizit freigegebener Dienst kann extern getestet werden. „Listener bereit“ bleibt vom externen Test getrennt. | 2:00 |
| 6 · Mit dem Team wachsen | Die Anwendung ist nicht der einzige Dienst. | Connector-Dienste auf Synology; Kubernetes-Operator mit Ingress/HTTPRoute; dieselbe Diensteliste aus Sicht des Mac; Maschinen ohne Browser und Pre-Auth-Keys als kurzer Betriebsübergang. | Mac, NAS und Cluster werden als unterschiedliche Quellen derselben nutzbaren Dienstadressen verständlich. | 1:25 |
| 7 · Zugriffe verantworten | Der Administrator grenzt Teamarbeit und Kundendemo bewusst ein. | Control-Web: Mitglieder/Rollen, Tags, Policy und Audit-Verlauf; Geräte entfernen; Pier-Erlaubnis; DNS-Konfiguration und eigener/geteilter Pier. Konto und Zwei-Faktor-Anmeldung im vorhandenen UI zeigen. Private und öffentliche Freigabe getrennt zurücknehmen; Trennen versus Wave verlassen. | Der Zuschauer erkennt, wo Rechte verwaltet werden und wie ein befristeter Zugang endet. | 2:20 |
| 8 · Verlässlich betreiben | Das Projekt bleibt im Alltag nutzbar. | Updates, Kanalwunsch, automatische Installation und angekündigter Tunnel-Neustart; Diagnose und Verbindungsverlust; CLI als zweiter Bedienweg; Selfhosting und Plattformübersicht mit tatsächlichem Prüfstand. Abschluss am Ausgangsprojekt. | Ein nachvollziehbarer Betrieb und ein klarer nächster eigener Einstieg. | 1:40 |

Richtwert: **13 Minuten**, einschließlich kurzer Übergänge. Das endgültige Timing
folgt den Aufnahmen und der natürlichen ElevenLabs-Sprechgeschwindigkeit.
Technische Erklärungen stehen neben dem passenden sichtbaren Vorgang. Eine lange
Architektureinführung vor dem ersten Nutzen entfällt.

## Beispiele für Sprechertext und Übergänge

**Einstieg:**

> Nora hat eine Anwendung gebaut. Auf ihrem Mac funktioniert sie bereits. Jetzt
> soll Ben sie prüfen — und später soll eine Kundin den freigegebenen Stand sehen.
> Wir begleiten dieses Projekt mit Wave Mesh: vom privaten Teamzugang bis zur
> öffentlichen Demo. Danach schauen wir auf die Rechte und den Betrieb dahinter.

**Vom Beitritt zur täglichen Arbeit:**

> Beide Geräte sind im Studio-Wave. Entscheidend ist jetzt, was das Team damit
> tun kann. Ben findet die Geräte unter ihren Namen und öffnet die freigegebenen
> Dienste direkt aus der Übersicht.

**Von vorhandenen Diensten zur eigenen Anwendung:**

> Die bestehenden Dienste sind erreichbar. Noras neue Anwendung läuft bisher
> nur auf ihrem Mac. Genau dieses lokale Ziel geben wir jetzt für den Teamtest frei.

**Von privat zu öffentlich:**

> Der interne Test ist abgeschlossen. Die Kundin soll einen Link bekommen, ohne
> ein Gerät im Wave anzumelden. Dafür richten wir einen öffentlichen Zugang über
> den Pier ein. Diese Entscheidung verändert, wer die Anwendung erreichen kann.

**Vom Nutzer zum Administrator:**

> Das Team kann arbeiten und die Demo ist vorbereitet. Nun wechseln wir die
> Perspektive: Wer darf welchen Dienst erreichen? Welche Freigabe soll bleiben,
> und welche nehmen wir nach dem Termin wieder zurück?

**Abschluss:**

> Aus einer lokalen Anwendung ist ein gemeinsamer Arbeitsablauf geworden:
> Geräte verbinden, intern zusammenarbeiten, ausgewählte Dienste öffentlich
> bereitstellen und Zugriffe bewusst verwalten. Beginne mit einem Wave und
> einem Dienst. Die weiteren Schritte bauen darauf auf.

## Abdeckung der vorhandenen Funktionen

„Gesamte Features“ bedeutet: alle wesentlichen vorhandenen Funktionsgruppen bekommen
einen Platz. Nicht jedes CLI-Flag oder jede Provider-Einstellung bekommt eine eigene
Klickanleitung. Die ausführliche Konfiguration kann an der passenden Kapitelmarke
vertieft werden, ohne die Hauptgeschichte zu unterbrechen.

| Funktionsgruppe | Kapitel | Oberfläche / Form |
|---|---|---|
| Anmeldung, Konto, optional konfigurierte Login-Anbieter, Zwei-Faktor-Anmeldung | 2, 7 | Control-Web; nur tatsächlich verfügbare Anbieter zeigen |
| Wave anlegen, Domain/DNS-Suffix, Beitritt und Gerätefreigabe | 2 | Control-Web + native Mac-App |
| Mitglieder, Einladungen, Rollen und Entfernen | 2, 7 | Control-Web |
| Tray, Verwaltungsfenster, Tabs, Verbindung und Status | 2, 3 | native Mac-App |
| Mehrere Waves, auch am selben Server | 3 | Wave-Auswahl + überprüfte Zuordnung der Geräte/Dienste |
| Geräte, IPv4/IPv6, DNS, Suche, Kopieren, Dienste öffnen, Live-Updates | 3 | Mac und Control-Web; technische Adressdetails kurz halten |
| WireGuard, direkter Pfad, NAT-Traversal, Relay-Fallback | 3, 8 | beobachteter Status + kurze erklärende Grafik; keine erfundene Live-Umschaltung |
| Private lokale HTTP(S)-Ziele, fertige Dienstadresse, Beenden | 4, 7 | Mac Privat + zweites Testgerät |
| Öffentliche lokale/LAN-Ziele, HTTPS, Entfernen | 5, 7 | Mac Öffentlich + externer Test |
| Zertifikate, DNS-Challenge, Gültigkeit und Erneuerung | 5, 7 | Mac Zertifikate + DNS-Verwaltung; keine privaten Schlüssel aufnehmen |
| Eigener/geteilter Pier und Gerätefreigabe | 5, 7 | passende Betreiberansicht bzw. erklärende Grafik |
| Synology-Connector und Kubernetes-Ingress/HTTPRoute | 6 | echte Dienstansicht; Infrastruktur nur als nachgewiesene Demo oder klar erklärte Architektur |
| Pre-Auth-Keys für Maschinen ohne Browser | 6 | Ablauf erklären, keine Schlüssel filmen |
| ACLs, Tags, Ports und Audit-Verlauf | 7 | Control-Web + positiver/negativer Zugriffstest, sofern verfügbar |
| Automatische Updates, Kanäle, Versionsanzeige | 8 | Mac Updates; Installation nur in isolierter Demo |
| Fehler, alte Statusdaten, lokaler Zieltest und Diagnose | 4, 8 | reale Fehlersituation der Demo und Wiederherstellung |
| CLI, Dienstinstallation/Autostart und Selfhosting | 8 | kurze Betriebsübersicht; eigene Einrichtungsschritte als Begleittext |
| Linux, Windows, iOS/Android und Grenzen der jeweiligen UI | 8 | Standübersicht, ohne Gleichstand aller Oberflächen zu behaupten |
| Deutsch/Englisch | 2, 8 | Sprachauswahl erwähnen; deutsche Hauptfassung mit Untertiteln |

Tarifzahlen und Lizenzdetails werden nicht nebenbei in eine Produktbehauptung
verwandelt. Falls sie Bestandteil der Schlussfolie werden, sind sie vor Aufnahme
gegen die gültige Produktinformation zu prüfen.

## Aufnahme- und Gestaltungsregeln

- Native Mac-App und Control-Web bilden die Hauptaufnahmen. Demodaten laufen
  möglichst gegen den echten lokalen Anwendungscode und einen isolierten Teststack.
- Die bisherigen UI-Fixtures eignen sich zum Planen. Simulierte Statuswerte dürfen
  nur als solche markiert erscheinen, insbesondere bei Zertifikaten und Erreichbarkeit.
- Vollflächige, lesbare Bedienaufnahmen mit gezielten Ausschnitten. Die bisherige
  dauerhafte große Textspalte wird durch kurze Kapitelüberschriften und punktuelle
  Hinweise ersetzt. Neue Begriffe bekommen bei Bedarf eine kurze Grafik.
- Originalmarke von Wave Mesh: Petrol, Navy/Papier beziehungsweise die dunkle
  Mac-Fläche; Space Grotesk und Inter. Die Referenztour liefert die Dramaturgie,
  nicht ihre orange Farbgebung oder ihren Avatar.
- Eine durchgehende Kapitel- und Fortschrittsleiste mit kurzen Labels:
  **Projekt · Team · Alltag · Privat · Öffentlich · Dienste · Rechte · Betrieb**.
- Nur tatsächliche Klicks und Ergebnisse zeigen. Pausen zum Lesen halten
  Originalframes; gekürzte Wartezeiten werden entsprechend kenntlich gemacht.
- ElevenLabs mit der konfigurierten Stimme. Bildwechsel und Untertitel folgen
  den zurückgegebenen Zeitmarken. Keine andere Sprachsynthese als Ersatz.
- Export: MP4, zuschaltbare deutsche Untertitel, SRT/VTT, Kapiteldatei und
  separate Kapitelclips. Sprechertexte und Schnittliste werden mitgeliefert.

## Was nicht als fertige Funktion verkauft wird

Roadmap-Einträge sind kein Funktionsnachweis. Insbesondere Zwischenablage-Sync,
Subnetz-Routing, Exit-Nodes, Domain-Aliase und neue Plattformoberflächen werden
nicht aus dem Architekturplan als bereits benutzbare Funktionen abgeleitet.
Für Windows und Mobilgeräte bleiben fehlende Hardwareabnahmen sichtbar; der
native neue Verwaltungsdialog ist zunächst macOS-spezifisch. Ein Container- oder
Core-Test wird nicht als Aufnahme von einem echten Telefon oder Cluster bezeichnet.

## Produktionsschritte

1. Funktionsabdeckung und Sprechertext gegen den aktuellen Quellstand abschließen.
2. Isolierten Demo-Wave und synthetische Teamdaten vorbereiten; benötigte
   Mac-/Browseransichten und Gegenstellen für die Nachweise festlegen.
3. Die Geschichte einmal vollständig durchlaufen. Ergebnisse und fehlende
   Voraussetzungen protokollieren, bevor eine Aussage darüber eingesprochen wird.
4. Aktuelle Bedienaufnahmen erzeugen, Nachweise und bloße Erklärgrafiken unterscheiden.
5. Daniel über ElevenLabs einsprechen lassen; Kapitelübergänge und Untertitel timen.
6. Schneiden, Bild/Ton/Untertitel und Kapitel prüfen; Hauptfilm und Kapitelclips exportieren.

Dieses Dokument ist das Storyboard. Es ist noch kein fertig produzierter neuer Film.

## Grundlage für die Funktionsprüfung

- `docs/MACOS-UI-UMSETZUNG.md`: aktueller Implementierungs- und Prüfstand.
- `apps/tray/src/management-macos.ts`, `management.ts`: native Abläufe.
- `apps/client/src/messages.ts`, `packages/ipc/src/protocol.ts`: CLI-/IPC-Funktionen.
- `apps/web/src/app/`: tatsächlich vorhandene Browser-Seiten.
- `README.md`: Dienst-, Zertifikats-, Connector- und Pier-Abläufe.
- `docs/PLAN.md`: Architektur und Roadmap; historische Statusabschnitte müssen gegen
  Implementierung und jüngere Prüfprotokolle abgeglichen werden.

## Produziert am 28.11.2026

Die Tour liegt unter `/Users/moellenbeck/Movies/Wave Mesh/produkttour-2026-11-28/exports/`:

- `index.html`: lokaler Player mit acht Kapitelsprüngen und Untertiteln.
- `Wave-Mesh-Produkttour-ElevenLabs.mp4`: 13:59 Minuten, 1080p, 25 fps.
- `kapitel/`: acht einzeln abspielbare Kapitel.
- `Sprechertext.md`, SRT/VTT und `Kapitel.txt`: Text und Navigation.

Stimme ausschließlich ElevenLabs, Daniel – Corporate Narration. Browser:
Originaloberfläche mit isolierten Beispieldaten. Mac: Originaloberfläche mit
simulierten RPC-Zuständen; Ansichten als Standbilder mit gezielten Ausschnitten.
Keine echte Veröffentlichung, Zertifikatsausstellung oder Aktualisierung.
Aufnahmeart und Simulation sind im Film gekennzeichnet. Der Film verbindet
Anwendung und Administration; er demonstriert nicht jedes CLI-Flag oder jede
administrative API. Insbesondere die Abrechnungs-API ist kein eigener Ablauf.

Vollständige Bild-/Ton-Dekodierung ohne Fehler; 234 zeitlich geprüfte
Untertitelabschnitte. Lokaler Player inklusive Kapitelsprung und schmalem
Viewport geprüft. Quellen, Schnittliste und Prüfbericht liegen neben den
Exports unter `scripts/` und `records/QA.md`.
