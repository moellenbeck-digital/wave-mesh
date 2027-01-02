# Changelog wavemesh

Selbst hostbares Mesh-VPN auf WireGuard-Basis.

---

## ✅ Stable v0.29.0 (02.01.2027)

### Fehlerbehebungen (gegenüber v0.28.0)

- **Windows: Nach einem Update startet der Dienst wieder.** Bisher beendete sich wave zum Aktualisieren und lief danach bis zum nächsten Neustart des Computers nicht mehr, obwohl die neue Version schon installiert war. Jetzt startet wave nach einem Update selbst wieder. Auf Geräten mit v0.28.0 oder älter führt noch die alte Version diesen Schritt aus. Dort musst du wave nach dem Update auf v0.29.0 ein letztes Mal von Hand starten oder den Computer neu starten.

---

## 🔬 Development v0.29.0-develop.1 (02.01.2027)

Keine Änderungen für Anwender gegenüber v0.28.0 (nur Testfixes unter Windows).

---

## ✅ Stable v0.28.0 (02.01.2027)

### Neue Funktionen (gegenüber v0.27.0)

- **Betreiber-API: Einmal-Schlüssel für Geräte.** Ein externer Provisioner kann über `POST /api/v1/server/waves/{wave}/device-keys` einen Schlüssel für das erste Gerät eines Kunden ausstellen. Er gilt genau einmal, 1 bis 60 Minuten (Standard 10), trägt ein Pflicht-Tag und funktioniert auch, wenn der Owner sein Konto nie bestätigt hat. Welche Tags ein Server-Token vergeben darf, legt `wave-admin server-token … --tags tag:a,tag:b` fest; ohne `--tags` ist keines erlaubt.
- **Betreiber-API: Start-Policy beim Anlegen eines Waves.** `POST /api/v1/server/waves` nimmt ein optionales Feld `policy` entgegen. Das Wave startet damit nie offen: Wave und Policy entstehen in einer Transaktion. Eine ungültige Policy ist 422 `invalid_policy`, dabei entsteht nichts; Warnungen (Tag oder Dienst noch unbekannt) stehen als `warnings` in der Antwort. Derselbe Aufruf noch einmal lässt die bestehende Policy unverändert.
- **Betreiber-API: Blockgröße beim Anlegen eines Waves wählen.** `POST /api/v1/server/waves` nimmt ein optionales Feld `prefix_length` (ganze Zahl von 16 bis 26) entgegen. Ohne Angabe bleibt es beim `/16`; mit `22` bekommt das Wave ein `/22` und es passen deutlich mehr Waves in den Container. Die Antworten nennen die Größe als `prefixLength`. Ungültige Werte sind 422 `invalid_prefix_length`, ein Block, der größer ist als der ganze `WAVE_IPV4_CONTAINER`, 422 `prefix_length_exceeds_container`. Dieselbe `external_id` mit anderer Größe ist 409 `external_id_conflict`. Die Größe lässt sich nachträglich nicht ändern, und auch Dienste belegen Adressen im Block. Bestehende Waves gelten als `/16`.

### Verbesserungen (gegenüber v0.28.0-develop.2)

- **Windows: Verbinden geht deutlich schneller.** Adressen, Routen, MTU und DNS richtet wave jetzt direkt über Windows ein statt über PowerShell. Bis ein Wave bereit war, dauerte es bisher 17 bis 26 Sekunden, jetzt etwa anderthalb; die meiste Zeit davon braucht die Firewall. Auch das Trennen geht schneller.

---

## 🔬 Development v0.28.0-develop.2 (02.01.2027)

### Neue Funktionen

- **Betreiber-API: Start-Policy beim Anlegen eines Waves.** `POST /api/v1/server/waves` nimmt ein optionales Feld `policy` entgegen. Das Wave startet damit nie offen: Wave und Policy entstehen in einer Transaktion. Eine ungültige Policy ist 422 `invalid_policy`, dabei entsteht nichts; Warnungen (Tag oder Dienst noch unbekannt) stehen als `warnings` in der Antwort. Derselbe Aufruf noch einmal lässt die bestehende Policy unverändert.

---

## 🔬 Development v0.28.0-develop.1 (02.01.2027)

### Neue Funktionen

- **Betreiber-API: Einmal-Schlüssel für Geräte.** Ein externer Provisioner kann über `POST /api/v1/server/waves/{wave}/device-keys` einen Schlüssel für das erste Gerät eines Kunden ausstellen. Er gilt genau einmal, 1 bis 60 Minuten (Standard 10), trägt ein Pflicht-Tag und funktioniert auch, wenn der Owner sein Konto nie bestätigt hat. Welche Tags ein Server-Token vergeben darf, legt `wave-admin server-token … --tags tag:a,tag:b` fest; ohne `--tags` ist keines erlaubt.

---

## ✅ Stable v0.27.0 (30.12.2026)

### Verbesserungen (gegenüber v0.26.1)

- **Tray: Geräte und Dienste sind jetzt zwei Seiten.** Im Hauptfenster (Linux, macOS, Windows) hat jede Liste einen eigenen Eintrag in der Seitenleiste und eine eigene Suche. Der Umschalter auf der gemeinsamen Seite entfällt.

- **Tray: Freigaben stehen direkt in der Seitenleiste.** „Im Wave“, „Öffentlich über Pier“ und „Zertifikate“ sind jetzt Menüpunkte unter „Freigaben dieses Geräts“ statt Umschalter auf der Seite.

- **Tray: Neu und Bearbeiten sind getrennt.** Freigaben und Zertifikate zeigen zuerst ihre Einträge in einem Dropdown. „+ Neuer Dienst“ bzw. „+ Neues Zertifikat“ öffnet ein leeres Formular, „Bearbeiten“ das ausgewählte. Nach dem Speichern ist das Formular wieder leer, auch beim Hinzufügen eines Waves. Einen Namen, den es schon gibt, legst du nicht mehr aus Versehen neu an.

---

## ✅ Stable v0.26.1 (30.12.2026)

### Verbesserungen (gegenüber v0.26.0)

- **macOS: Das Tray kommt auch dann auf die neue Version, wenn der erste Neustart scheitert.** Der Dienst versucht es nach einem Update mehrmals, statt nach einem Fehlschlag aufzugeben, und wartet, wenn gerade niemand angemeldet ist.
- **macOS und Windows: Updates installieren ohne Administratorrechte.** `wave update` und „Update jetzt installieren“ im Tray funktionieren jetzt auch für Standardkonten in der Gruppe `wave`. Der Dienst installiert weiterhin nur ein signiertes, neueres Release aus deinem Kanal. Den Update-Kanal oder automatische Updates ändern bleibt Administratoren vorbehalten.
- **iOS und Android: „Mit wave senden“ fragt zuerst nach dem Wave.** Über der Geräteliste steht ein Auswahlfeld mit deinen Waves, auch wenn du nur einen hast. Die Liste zeigt dann nur die Geräte des gewählten Waves, wie im Tray am Computer. Beim Öffnen ist der erste Wave gewählt.

---

## ✅ Stable v0.26.0 (30.12.2026)

### Verbesserungen (gegenüber v0.25.1)

- **iOS und Android: Die App trägt dieselbe Versionsnummer wie wavemesh.** Du siehst damit, zu welchem Release sie gehört. Das gilt ab der nächsten App-Version, die in den Stores erscheint.

### Fehlerbehebungen (gegenüber v0.25.1)

- **macOS: Das Tray-Symbol läuft nach einem Update in der neuen Version.** Bisher blieb in der Menüleiste das alte Menü stehen (zum Beispiel ohne „Datei senden…“), bis man sich abmeldete. Jetzt startet der Dienst das Tray nach jedem Update selbst neu, auch bei Selbst-Update und bei `wave install` ohne `sudo`. Bei einer vorhandenen Installation greift das mit dem ersten Update auf diese Version.

---

## 🔬 Development v0.26.0-develop.1 (30.12.2026)

### Fehlerbehebungen

- **macOS: Das Tray-Symbol läuft nach einem Update in der neuen Version.** Bisher blieb in der Menüleiste das alte Menü stehen (zum Beispiel ohne „Datei senden…“), bis man sich abmeldete. Jetzt startet der Dienst das Tray nach jedem Update selbst neu, auch bei Selbst-Update und bei `wave install` ohne `sudo`. Bei einer vorhandenen Installation greift das mit dem ersten Update auf diese Version.

---

## ✅ Stable v0.25.1 (29.12.2026)

### Verbesserungen (gegenüber v0.25.0)

- **Linux: wave sagt, wenn deine Firewall den Dateiempfang blockt.** Lässt ufw oder firewalld keine Dateien von anderen Geräten durch, steht im Tray-Menü „Dateiempfang blockiert…“. Ein Klick zeigt den Befehl, der sie nur aus deinen Waves durchlässt.
- **Verständlichere Meldung beim Senden.** Ist ein Gerät nicht erreichbar, nennt wave jetzt auch dessen Firewall als möglichen Grund.
- **Benachrichtigungen zeigen das wavemesh-Zeichen**, unter Linux und Windows, statt eines Buchstabens oder eines Systemsymbols.

---

## ✅ Stable v0.25.0 (29.12.2026)

### Neue Funktionen (gegenüber v0.24.3)

- **Dateien an ein anderes Gerät senden (Filedrop).** Eine Datei geht über wave direkt von einem Gerät an ein anderes in deinen Waves: im Tray-Menü über „Datei senden…“, im Datei-Manager per Rechtsklick „Mit wave senden“ (Finder, Windows-Explorer, Dolphin, Nautilus, Nemo, Caja) oder mit `wave send`. Auf dem Telefon steht wavemesh im Teilen-Dialog, sobald die installierte App-Version Filedrop enthält.
  - Gehört das Zielgerät demselben Benutzer, landet die Datei ohne Nachfrage im Downloads-Ordner. Ein anderer Benutzer wird gefragt und hat 60 Sekunden Zeit; ohne Antwort gilt die Datei als abgelehnt, und der Absender sieht das.
  - Gesendet werden kann an jedes Gerät, das die Zugriffsregeln des Waves erreichen lassen, ohne eigene Freigabe. Ist das Ziel offline, bekommt der Absender eine Meldung; eine spätere Zustellung gibt es nicht.
  - Eine vorhandene Datei wird nie überschrieben, und es gibt keine Größengrenze. Empfangen kann ein Gerät, auf dem das Tray läuft; Telefone senden nur.
- **Erst den Wave wählen, dann das Gerät.** Bist du in mehreren Waves, wählst du beim Senden oben den Wave und darunter eines seiner Geräte. Das Fenster sieht aus wie das Hauptfenster. Kann es sich unter macOS oder Windows nicht öffnen, erscheint stattdessen eine einfache Liste aller Geräte.

### Verbesserungen (gegenüber v0.25.0-develop.2)

- **Linux: „Datei senden…“ braucht kein zenity oder kdialog mehr.** Ab GTK 4.10 zeichnet wave die Dialoge selbst. Fehlte beides, passierte beim Klick bisher nichts; ist gar kein Dialog möglich, sagt wave das jetzt.
- **„Datei senden…“ steht im Tray-Menü oben**, direkt über „Einstellungen“.

---

## 🔬 Development v0.25.0-develop.2 (29.12.2026)

Keine Änderungen für Anwender gegenüber v0.25.0-develop.1.

---

## 🔬 Development v0.25.0-develop.1 (28.12.2026)

### Neue Funktionen

- **Dateien an ein anderes Gerät senden (Filedrop).** Eine Datei geht über wave direkt von einem Gerät an ein anderes in deinen Waves. Am Computer: im Tray-Menü „Datei senden…“ oder im Datei-Manager per Rechtsklick „Mit wave senden“ (Finder, Windows-Explorer, Dolphin, Nautilus, Nemo, Caja; auf der Kommandozeile `wave send`). Am Telefon: wavemesh erscheint im Teilen-Dialog von iOS und Android.
  - Gehört das Zielgerät demselben Benutzer, landet die Datei ohne Nachfrage im Downloads-Ordner. Bei einem anderen Benutzer erscheint dort eine Benachrichtigung mit „Annehmen“ und „Ablehnen“; ohne Antwort innerhalb von 60 Sekunden gilt die Datei als abgelehnt, und der Absender sieht das.
  - Gesendet werden kann an jedes Gerät, das die Zugriffsregeln des Waves erreichen lassen; es braucht dafür keine eigene Freigabe und keinen eigenen Port. Ist das Ziel offline oder nicht erreichbar, bekommt der Absender eine Meldung – eine spätere Zustellung gibt es nicht.
  - Eine vorhandene Datei wird nie überschrieben (`bericht (1).pdf`), es gibt keine Größengrenze, und die Datei wird beim Empfang auf Vollständigkeit geprüft. Empfangen kann ein Gerät, auf dem das Tray läuft; Telefone senden nur.
  - Wer wave installiert (`wave install`), bekommt den Eintrag im Datei-Manager automatisch.

---

## ✅ Stable v0.24.3 (23.12.2026)

### Fehlerbehebungen (gegenüber v0.24.2)

- **Windows: Der Wave verbindet sich schon nach der ersten Anmeldung.** Beim allerersten Start installiert Windows den Netzwerktreiber für den Tunnel. Dauerte das länger als fünf Sekunden, brach der Start ab, und erst ein zweites `wave up` half. wave wartet dort jetzt bis zu einer Minute.
- **Windows: `wave login` und `wave up` sagen, wenn der Dienst fehlt.** Bisher lief die Anmeldung im Browser durch und endete danach mit `EPERM: operation not permitted`. Jetzt kommt sofort der Hinweis, was zu tun ist.
- **Windows: Fehlender Zugriff auf den Dienst wird erkannt.** Darf dein Konto den Dienst noch nicht benutzen, etwa weil du dich seit der Installation nicht neu angemeldet hast, steht das jetzt in der Meldung.

---

## ✅ Stable v0.24.2 (15.12.2026)

### Fehlerbehebungen (gegenüber v0.24.1)

- **Windows: Administratoren können Updates wieder anstoßen.** `wave update` mit Installation, Kanal oder Auto-Update wurde unter Windows für jeden abgelehnt, auch aus einer erhöhten Eingabeaufforderung, weil der Dienst den Aufrufer nicht bestimmen konnte. Das geht jetzt für SYSTEM und erhöhte Administratoren; Standardkonten bleiben ausgeschlossen.
- **Windows: `wave install` ersetzt `wave.exe`, auch wenn sie noch läuft.** Hielt ein übrig gebliebenes Tray-Symbol die Datei offen, endete die Installation mit einem Zugriffsfehler, nachdem der Dienst schon gestoppt war. Die laufende Datei wird jetzt zur Seite geschoben und zurückgeholt, falls die neue ihren Platz nicht einnehmen kann.

### Performance

- **Windows: Der Tunnel kommt deutlich schneller hoch.** Adressen, Routen und DNS-Regeln werden gebündelt gesetzt statt einzeln. Gemessen an einem Wave mit neun Geräten: 17 s statt 61 s.

---

## ✅ Stable v0.24.1 (15.12.2026)

### Fehlerbehebungen (gegenüber v0.24.0)

- **Windows: kein Konsolenfenster mehr beim Start des Tray-Symbols.** Bisher öffnete sich bei jedem Start des Symbols ein leeres Konsolenfenster. Das Symbol läuft jetzt aus einer eigenen Kopie des Programms (`wave-tray.exe`), die keine Konsole öffnet; sie wird bei jeder Aktualisierung mitgezogen. Auch der Update-Dialog öffnet kein Konsolenfenster mehr.
- **Windows: wavemesh-Symbol statt eines fremden.** `wave.exe` trägt jetzt das wavemesh-Zeichen, und das Verwaltungsfenster zeigt es in der Taskleiste.

### Hinweise

- **Bestehende Windows-Installationen brauchen einmal `wave install`.** Eine Aktualisierung allein lässt die alte Aufgabe stehen, die weiter `wave.exe` startet – das Konsolenfenster bliebe.

---

## ✅ Stable v0.24.0 (15.12.2026)

*Stabile Version – enthält alles aus v0.24.0-develop.1.*

### Neue Funktionen (gegenüber v0.23.0)

- **Windows: Verwaltungsfenster im Aussehen von Linux und macOS:** Das Hauptfenster von wavemesh unter Windows folgt jetzt derselben Gestaltung wie unter Linux und macOS: dunkle Flächen samt dunkler Titelleiste, eigene Schaltflächen, Navigation und Listen mit zwei Zeilen je Eintrag sowie ein einheitliches Raster für Abstände. Ist in Windows der hohe Kontrast eingeschaltet, gelten ausschließlich die Farben des Systems. Einschränkung: Die Sprachausgabe nennt bei Navigation, Umschaltern und Kontrollkästchen nur den Namen, nicht den Zustand.

### Fehlerbehebungen

- iOS-Bedienungstests (#227) laufen wieder zuverlässig; die App selbst ist nicht betroffen. *(seit develop.1)*

---

## 🔬 Development v0.24.0-develop.1 (10.12.2026)

### Fehlerbehebungen

- iOS-Bedienungstest (#227): Die beiden Tests mit einer zweiten Welle am selben Server scheiterten, weil der Testhelfer `reveal` ein Element, das halb unter der schwebenden Navigationsleiste lag, immer nur nach oben aus dem Bild schob. Er scrollt jetzt nach der Lage des Elements in die passende Richtung. Außerdem beachtet der Helfer jetzt die offene Tastatur: Ein Feld oder eine Schaltfläche unter der Tastatur gilt nicht mehr als erreichbar, es wird nur oberhalb der Tastatur gescrollt, und der Tab-Wechsel tippt nicht mehr blind auf die Tastatur. Der Test `testTheDeviceNameIsShownAsTheWaveWillCallIt` liest die Vorschau des Gerätenamens jetzt nur noch, statt sie in den sichtbaren Bereich zu scrollen (sie lag unter der Tastatur und wurde nie als erreichbar anerkannt), und leert das Feld mit der Löschtaste statt über das Bearbeitungsmenü. Die Prüfungen der Tests bleiben unverändert; die App ist nicht betroffen.

---

## ✅ Stable v0.23.0 (08.12.2026)

*Stabile Version – enthält alles aus v0.23.0-develop.1 bis develop.13.*

### Neue Funktionen (gegenüber v0.22.1)

- **Post-Quanten-sicherer Schlüsseltausch im Tunnel:** Zwei Geräte mit aktuellem wave tauschen ihre Tunnelschlüssel hybrid aus, zusätzlich zum bisherigen Verfahren mit ML-KEM-768. Aufgezeichneter Verkehr lässt sich damit auch mit einem künftigen Quantenrechner nicht nachträglich entschlüsseln. Der Server schaltet das je Gerätepaar ein, sobald beide es können; Geräte mit älterem wave bleiben erreichbar. `wave status`, das Tray-Fenster und die Geräteliste im Browser zeigen „Post-Quanten“, wo es gilt. Betreiber können es mit `WAVE_PQ_HANDSHAKE=off` abschalten. *(seit develop.11)*
- **Betreiber-API für externe Provisioner (Server-Token):** Ein externer Dienst legt unter `/api/v1/server/…` je Abo ein Wave an, stellt Connector-Schlüssel und Service-Token aus, pausiert, setzt fort und löscht. Tokens erzeugt `wave-admin server-token`. Die API ist standardmäßig zu: nur Adressen aus `SERVER_API_ALLOWED_CIDRS` erreichen sie. Beschreibung: `docs/MANAGEMENT-API.md`. *(seit develop.1)*
- **Einladung wird bei Gerätefreigabe und erstem Login berücksichtigt:** Wer eingeladen ist, muss den Einladungslink nicht mehr öffnen. Beim ersten Login wird eine offene Einladung für die verifizierte Adresse angenommen; bei der Gerätefreigabe steht sie zur Auswahl und wird mit dem Absenden angenommen. *(seit develop.2, Auswahl statt Automatik seit develop.13)*

### Sicherheit

- **Ein Control-Server kann Geräte nicht mehr umleiten:** Ein Gerät nimmt aus der Netzkarte nur einzelne private Adressen an, die nicht im eigenen lokalen Netz liegen, und leitet nur Namen der Wave-Zone an den Wave-Resolver. Ein kompromittierter Server kann weder fremde Domains noch den eigenen Router oder öffentliche Adressen in den Tunnel ziehen.
- **Schlüssel eines anderen Geräts werden abgelehnt:** Ein Gerät kann sich nicht mit dem WireGuard- oder Disco-Schlüssel eines anderen registrieren und es so unerreichbar machen.
- **Schutz vor Überlastung:** Meldungen eines Geräts, die eine neue Netzkarte für den ganzen Wave auslösen, sind begrenzt. Das Relay begrenzt Verbindungen und Durchsatz, und mehrere Speicher des Servers wachsen nicht mehr unbegrenzt.
- **Robuster gegen gefälschte Pakete:** Wiederholte oder präparierte Pakete legen auf einem Gerät keine dauerhaften Pfade mehr an und bringen es nicht dazu, Tausende fremde Adressen anzusprechen.

### Fehlerbehebungen

- **Connector:** Der Pod meldet sich im Dienst selbst mit dem Pre-Auth-Key an (`wave daemon --join <url>`), ohne Start-Hook. Weitergeleitete Dienste bleiben nach einem Neustart erreichbar, Dienste werden nach jeder Anmeldung und jedem Wiederverbinden erneut gemeldet, und der Pod gilt erst als bereit, wenn Tunnel, Steuerverbindung und Weiterleitung stehen. *(develop.9, develop.10)*
- **Ein belegter Dienstname blockiert nicht mehr alle Dienste:** Die übrigen Dienste eines Connectors werden trotzdem veröffentlicht; der Konflikt steht im Log. *(develop.13)*
- **Linux:** Der Tunnel kommt beim ersten Start zuverlässig hoch, auch wenn `ip` eine Adresse als schon vergeben oder eine Route als schon entfernt meldet. *(develop.8)*
- **Windows:** Die Verbindung kommt nach `wave login` zustande, `wave` ist nach der Installation in jeder neuen Shell aufrufbar, und endet `wireguard.exe`, zeigt `wave status` die Wave als fehlgeschlagen samt Grund. *(develop.5 bis develop.7)*
- **Registrierung:** Der Link aus der Bestätigungsmail lässt sich im Browser wieder bestätigen. *(develop.4)*

### Hinweise

- Die Release-Archive, Container-Images und Apps bringen eine eigene Fassung von wireguard-go mit. Wer wireguard-go selbst installiert, behält den bisherigen Schlüsseltausch; `scripts/install-wireguard-go.sh` baut die passende Fassung.
- Ein Wave, dessen Adressen im selben Netz liegen wie das lokale Netz eines Geräts (Masken von /16 bis /31), verliert auf diesem Gerät die betroffenen Peers; das Log nennt sie als „not a wave address“.
- Über das Relay ist der Durchsatz je Gerät standardmäßig auf 16 MiB pro Sekunde begrenzt (`WAVE_RELAY_BYTES_PER_SECOND`).

---

## 🔬 Development v0.23.0-develop.13 (08.12.2026)

### Sicherheit

- **Post-Quanten-Handshake gilt ab dem Umschalten:** Stellt der Server ein laufendes Gerätepaar auf den hybriden Schlüsseltausch um, beginnt die Verbindung sofort neu. Bisher lief sie bis zu drei Minuten mit den alten Schlüsseln weiter, während die Anzeige schon „Post-Quanten“ sagte.
- **Verpasste Umstellung wird nachgeholt:** Ein Gerät, das die Umstellung eines Paares nicht mitbekommen hat, erhält sie mit dem nächsten Herzschlag. Vorher konnte ein solches Paar ohne Verbindung bleiben.
- **Ein Control-Server kann Geräte nicht mehr umleiten:** Ein Gerät nimmt aus der Netzkarte nur noch einzelne private Adressen an, die nicht im eigenen lokalen Netz liegen, und leitet nur Namen der Wave-Zone an den Wave-Resolver. Ein kompromittierter Server kann damit weder fremde Domains noch den eigenen Router oder öffentliche Adressen in den Tunnel ziehen.
- **Schlüssel eines anderen Geräts werden abgelehnt:** Ein Gerät kann sich nicht mehr mit dem WireGuard- oder Disco-Schlüssel eines anderen registrieren und es so unerreichbar machen.
- **Einladung wird nicht mehr durch einen Link angenommen:** Wer einen Freigabelink öffnet, tritt dadurch keinem Wave mehr bei. Die Einladung wird als Auswahl angeboten und erst mit dem Absenden angenommen.
- **Schutz vor Überlastung:** Meldungen eines Geräts, die eine neue Netzkarte für den ganzen Wave auslösen, sind begrenzt. Das Relay begrenzt Verbindungen und Durchsatz, und mehrere Speicher des Servers wachsen nicht mehr unbegrenzt.
- **Robuster gegen gefälschte Pakete:** Wiederholte oder präparierte Pakete können auf einem Gerät keine dauerhaften Pfade mehr anlegen und es nicht dazu bringen, Tausende fremde Adressen anzusprechen.

### Fehlerbehebungen

- **Ein belegter Dienstname blockiert nicht mehr alle Dienste:** Meldet ein Connector einen Namen, den schon ein Gerät trägt, werden die übrigen Dienste trotzdem veröffentlicht; der Konflikt steht im Log.

### Hinweise

- Ein Wave, dessen Adressen im selben Netz liegen wie das lokale Netz eines Geräts (Masken von /16 bis /31), verliert auf diesem Gerät die betroffenen Peers; das Log nennt sie als „not a wave address“.
- Über das Relay ist der Durchsatz je Gerät standardmäßig auf 16 MiB pro Sekunde begrenzt (`WAVE_RELAY_BYTES_PER_SECOND`).

---

## 🔬 Development v0.23.0-develop.12 (08.12.2026)

### Fehlerbehebungen

- **Client-Downloads für develop.11 nachgeliefert:** v0.23.0-develop.11 erschien ohne Client-Archive, weil der Release-Bau die Lizenzdatei von wireguard-go nicht fand. Dieses Release enthält dieselben Änderungen und dazu die Archive für Linux, macOS und Windows.

---

## 🔬 Development v0.23.0-develop.11 (08.12.2026)

### Neue Funktionen

- **Post-Quanten-sicherer Schlüsseltausch im Tunnel:** Zwei Geräte mit aktuellem wave tauschen ihre Tunnelschlüssel jetzt hybrid aus – zusätzlich zum bisherigen Verfahren mit ML-KEM-768, demselben Handshake, den Tailscale eingeführt hat. Aufgezeichneter Verkehr lässt sich damit auch mit einem künftigen Quantenrechner nicht nachträglich entschlüsseln. Der Server schaltet das je Gerätepaar ein, sobald beide es können; Geräte mit älterem wave bleiben wie bisher erreichbar. `wave status`, das Tray-Fenster und die Geräteliste im Browser zeigen „Post-Quanten“, wo es gilt. Betreiber können es mit `WAVE_PQ_HANDSHAKE=off` abschalten.

### Hinweise

- Die Release-Archive, Container-Images und Apps bringen dafür eine eigene Fassung von wireguard-go mit. Wer wireguard-go selbst installiert (etwa aus der Distribution), behält den bisherigen Schlüsseltausch; `scripts/install-wireguard-go.sh` baut die passende Fassung.

---

## 🔬 Development v0.23.0-develop.10 (07.12.2026)

### Fehlerbehebungen

- **Connector: Anmeldung ohne Start-Hook und nie mehr über den Browser:** Der Connector-Pod (und der Pier) melden sich jetzt im Dienst selbst mit dem Pre-Auth-Key an (`wave daemon --join <url>`, Schlüssel aus `WAVE_AUTH_KEY`). Der Start-Hook, der zweimal das Beenden eines Pods blockierte, entfällt. War der Control-Server kurz nicht auflösbar, blieb das Gerät bisher dauerhaft auf „wartet auf Freigabe im Browser“ stehen – jetzt wartet die Anmeldung mit Schlüssel einen Netz- oder DNS-Fehler ab, und ein liegengebliebener Versuch ohne Schlüssel wird durch einen mit Schlüssel ersetzt.
- **Connector: Dienste werden wieder gemeldet:** Der Operator wartet auf die Anmeldung des Connectors und auf dessen Steuerverbindung und meldet die Dienste nach jeder neuen Anmeldung, nach jedem Wiederverbinden und zusätzlich alle fünf Minuten erneut. Dienste fehlten bisher, wenn der Operator vor der Anmeldung gestartet war, bis der ganze Pod neu startete.

### Verbesserungen

- **Connector: Readiness-Probe:** Der Pod gilt erst als bereit, wenn der Tunnel steht, die Steuerverbindung hält und die Weiterleitungssperre offen ist. `wave status` kennt beides intern als Teil des Dienststatus.

---

## 🔬 Development v0.23.0-develop.9 (07.12.2026)

### Fehlerbehebungen

- **Connector: Weitergeleitete Dienste bleiben nach einem Neustart erreichbar:** Nach einem Neustart des Connector-Pods blieb die Weiterleitungssperre (`wave-gate-wave0`) mitunter geschlossen – der Tunnel stand, aber jede Verbindung zu einem Dienst im Cluster lief in eine Zeitüberschreitung. Ursache war die Anmeldung im Start-Hook des Pods, die vor dem Dienst lief und kurz einen eigenen Tunnel aufbaute; dessen Ende schloss die Sperre wieder. Der Hook wartet jetzt auf den Dienst, und der Dienst bemerkt eine hinter seinem Rücken geschlossene Sperre (bei jeder Netzkarte und alle 30 Sekunden) und öffnet sie wieder. Das Protokoll sagt jetzt, ob die Weiterleitung offen ist oder gehalten wird und warum.

---

## 🔬 Development v0.23.0-develop.8 (07.12.2026)

### Fehlerbehebungen

- **Linux: Der Tunnel kommt beim ersten Start zuverlässig hoch:** Meldete `ip` beim Einrichten, dass eine Adresse schon vergeben oder eine Route schon weg ist („address already assigned“, „No such process“), brach der Start ab und die Wave blieb bis zu einem Neustart „fehlgeschlagen“ – auf einem frisch gestarteten Connector-Pod in zwei von drei Starts. Solche Meldungen gelten jetzt als Erfolg, Adressen und Routen einer Schnittstelle werden nacheinander statt gleichzeitig geschrieben, und scheitert der Start dennoch an der Schnittstelle, versucht der Dienst es nach 2, 5 und 10 Sekunden erneut.

---

## 🔬 Development v0.23.0-develop.7 (07.12.2026)

### Fehlerbehebungen

- **Windows: Endet `wireguard.exe`, ist die Wave nicht mehr „verbunden“:** Beendet sich der WireGuard-Prozess nach dem Start, stoppt wave den Tunnel und `wave status` zeigt die Wave als fehlgeschlagen, samt Grund. Im Fehlertext steht jetzt die eigentliche Fehlerzeile von wireguard.exe statt der letzten Debug-Zeilen; fehlt sie, sagt der Text das und weist darauf hin, dass Windows Exit-Code 1 auch für ein von außen beendetes Programm meldet. Das Log nennt außerdem, warum wave einen Tunnel anhält („stopping wave0: …“), und meldet für einen Tunnel im Anhalten nicht mehr „0 peer(s)“.

---

## 🔬 Development v0.23.0-develop.6 (07.12.2026)

### Fehlerbehebungen

- **Windows: `wave` ist nach der Installation in jeder neuen Shell aufrufbar:** `wave install` trägt `C:\Program Files\wave` in den System-PATH ein (einmalig, vorhandene Einträge bleiben unverändert), und `wave uninstall` nimmt den Eintrag wieder heraus. Bereits geöffnete Shells müssen neu gestartet werden; die Ausgabe von `wave install` weist darauf hin.

---

## 🔬 Development v0.23.0-develop.5 (07.12.2026)

### Fehlerbehebungen

- **Windows: Verbindung kommt nach `wave login` zustande:** wave versucht nicht mehr, die von Windows selbst vergebene Adresse (169.254.x.x bzw. fe80::) der Schnittstelle zu entfernen. Bisher brach der Aufbau damit ab und `wave status` zeigte `powershell failed: Remove-NetIPAddress`. Ist eine zu entfernende Adresse schon verschwunden, läuft der Aufbau ebenfalls weiter.

---

## 🔬 Development v0.23.0-develop.4 (06.12.2026)

### Fehlerbehebungen

- **Registrierung lässt sich im Browser bestätigen:** Der Link aus der Bestätigungsmail öffnet die Seite wieder mit einem Klick auf „Bestätigen“. Bisher schlug die Bestätigung im Browser mit einem Fehler fehl.

---

## 🔬 Development v0.23.0-develop.3 (06.12.2026)

Keine Änderung für Anwender: Zwei Tests im Client und im E2E-Lauf sind stabiler geworden.

---

## 🔬 Development v0.23.0-develop.2 (06.12.2026)

### Neue Funktionen

- **Einladung wird bei Gerätefreigabe und erstem Login automatisch angenommen:** Ein eingeladener Käufer muss den Einladungslink nicht mehr öffnen. Öffnet er den Freigabelink eines Geräts oder meldet er sich zum ersten Mal an, nimmt der Server die offene Einladung für seine **verifizierte** Adresse selbst an (Rolle, Sperren und Plätze wie beim Klick auf den Link). Nennt der Freigabelink ein Wave (`wave`), wird nur die Einladung für dieses Wave angenommen; ohne Hinweis wird genau eine offene Einladung angenommen, bei mehreren nichts. Das Audit-Log des Waves zeigt `invite.accept` mit dem Hinweis „automatisch bei Gerätefreigabe“ bzw. „automatisch beim Login“.

---

## 🔬 Development v0.23.0-develop.1 (06.12.2026)


### Neue Funktionen

- **Betreiber-API für externe Provisioner (Server-Token):** Ein externer Dienst kann pro Abo ein eigenes Wave anlegen, ohne Handarbeit auf dem Control-Server. Der Betreiber erzeugt mit `wave-admin server-token` ein Token, das an kein Wave gebunden ist (Bereiche `waves:read`, `waves:write`, `connector-keys:write`, `service-tokens:write`; weiter `server-tokens` und `revoke-server-token`). Unter `/api/v1/server/…` legt der Dienst ein Wave an (wiederholbar über `external_id`, der Owner wird wie bei einem bezahlten Kauf behandelt: Konto vorhanden → Owner, sonst offene Einladung), stellt einen wiederverwendbaren Connector-Schlüssel mit Tag und ein Service-Token für die Wave-API aus, pausiert und setzt fort, löscht (endgültig nach `SERVER_API_RETENTION_DAYS`, Standard 30 Tage) und fragt den Zustand ab. Die API ist **standardmäßig zu**: nur Adressen aus `SERVER_API_ALLOWED_CIDRS` erreichen sie. Ein Service-Token gilt dort nicht, ein Server-Token nicht in der Wave-API; jede Änderung steht mit `server-token:<name>` im Audit-Log. Beschreibung: `docs/MANAGEMENT-API.md` und `docs/management-api.openapi.yaml`.

---

## ✅ Stable v0.22.1 (05.12.2026)

### Fehlerbehebungen (gegenüber v0.22.0)

- **Logo in der Weboberfläche wieder sichtbar:** Die Wortmarke in der Kopfzeile des Control-Servers wurde als defektes Bild angezeigt, weil das Web-Image die statischen Dateien aus `public/` nicht mitbrachte.

---

## ✅ Stable v0.22.0 (05.12.2026)

*Stabile Version – enthält alles aus v0.22.0-develop.1 bis develop.5 und dazu die Fehlerbehebungen aus der Sicherheitsprüfung.*

### Neue Funktionen (gegenüber v0.21.0)

- **Management-API mit Service-Token:** Mitglieder, ACL-Gruppen und Pre-Auth-Keys eines Waves lassen sich von einem externen Dienst verwalten, ohne Web-Sitzung. Tokens je Wave in der Weboberfläche oder mit `wave-admin service-token`. Beschreibung: `docs/MANAGEMENT-API.md`. *(seit develop.2, Pre-Auth-Keys seit develop.3, Einschränkungen seit develop.4)*
- **Wave-Vorauswahl bei `login`** und **`wave install --no-tray` / `--json`** für Desktop-Launcher. *(seit develop.1)*
- **Daemon ohne Administratorrechte bedienen (macOS, Windows)** über die Gruppe `wave`; Updates und Update-Einstellungen bleiben Administratoren vorbehalten. *(seit develop.1)*

### Entfernt

- **`wave cert --hook`** gibt es nicht mehr; Dienste lädt man über eine systemd-Path-Unit bzw. `WatchPaths` (launchd) auf `fullchain.pem` neu. *(seit develop.5)*

### Sicherheit und Fehlerbehebungen

- **Netzkarten werden strenger geprüft:** Ein Gerät nimmt nur eine Netzkarte an, die für es selbst ausgestellt ist, und keine ältere als die zuletzt angewandte. Als Routen werden nur einzelne Wave-Adressen übernommen, nie ganze Netze. Filterregeln enthalten nur noch Adressbereiche und können keine Befehle in Firewall-Skripte schreiben. Gilt auch für iOS und Android.
- **Kein fremder Peer kann den Verkehr eines anderen übernehmen:** Eine Adresse, von der ein Peer gerade antwortet, wechselt nur nach einer bestätigten Antwort den Besitzer.
- **Daemon, Relay und Control-Server stürzen nicht mehr über fehlerhafte Eingaben ab** (überlange DNS-Namen, kaputte WebSocket-Nachrichten).
- **Zertifikatsnamen** müssen gültige DNS-Namen sein; sie werden nicht mehr ungeprüft zu Verzeichnispfaden.
- **Anmeldung:** Fremde Seiten können keine Formulare mehr im Namen eines angemeldeten Browsers absenden. Weiterleitungen nach der Anmeldung verlassen den Server nicht mehr. Passwort- und Code-Versuche werden auch bei gleichzeitigen Anfragen korrekt gezählt.
- **Hinter einem Reverse Proxy** unterscheidet der Server Clients jetzt über `X-Forwarded-For`, aber nur von den in `WAVE_TRUSTED_PROXIES` genannten Proxys. **Betreiber:** Variable setzen, sonst teilen sich alle Clients eine Drossel (der Server warnt beim Start).
- **Entfernte Mitglieder** werden sofort vom Control-Server getrennt, nicht erst beim nächsten Herzschlag.
- **Einladungslinks** legen kein bestätigtes Konto mehr an; die Adresse muss später nachgewiesen werden.
- **Geteilter Pier:** Kein Wave kann eine Domain unter der Zone des geteilten Piers als eigenen Suffix wählen.
- **Windows:** Task-Definitionen und PID-Dateien liegen neben dem Binary unter `Program Files\wave`, nicht mehr unter ProgramData. Das Tray öffnet nur noch `http(s)`-Links und nicht mehr über `cmd`.
- **Releases** entstehen nur noch aus Commits auf `main`.

---

## 🔬 Development v0.22.0-develop.5 (04.12.2026)

### Entfernt

- **`wave cert --hook` gibt es nicht mehr:** Der Befehl lief bei jeder Erneuerung mit root- bzw. Systemrechten, und das war mehr Vollmacht, als ein Zertifikat braucht. `wave cert --hook …` bricht jetzt mit einer Erklärung ab. Bestehende Zertifikate mit Hook werden weiter erneuert, der Hook läuft aber nicht mehr; das Log sagt es einmal. Lade den Dienst stattdessen selbst neu, wenn sich die Datei ändert, etwa mit einer systemd-Path-Unit (Linux) oder `WatchPaths` in launchd (macOS) auf `fullchain.pem`.

---

## 🔬 Development v0.22.0-develop.4 (04.12.2026)

### Fehlerbehebungen

- **Zertifikats-Hook nur noch mit Admin-Rechten:** Unter macOS und Windows dürfen auch normale Konten der Gruppe `wave` mit dem Dienst sprechen. Ein `wave cert --hook …` läuft aber bei jeder Erneuerung als root bzw. LocalSystem, deshalb nimmt der Dienst einen Hook dort nur noch von root oder aus einer Eingabeaufforderung mit Administratorrechten an. Ein Zertifikat ohne Hook bleibt für die Gruppe möglich. `wave certs` zeigt jetzt unter jedem Zertifikat, welcher Befehl nach der Erneuerung als root läuft.
- **Management-API nimmt nur bestätigte Konten direkt auf:** `PUT /members/{email}` nimmt ein bestehendes Konto nur noch auf, wenn es die Adresse bestätigt hat. Konten mit derselben, aber unbestätigten Adresse bekommen eine Einladung, die sich nur mit Nachweis annehmen lässt. Gibt es zwei bestätigte Konten zur Adresse, antwortet die API mit 409 `ambiguous_account`. `DELETE` entfernt jedes Mitgliedskonto der Adresse.
- **Service-Tokens hängen an ihrem Ersteller:** Wird der Ersteller aus dem Wave entfernt, zum Mitglied gemacht oder löscht er sein Konto, werden seine Tokens widerrufen. Verliert er die Rolle auf anderem Weg, lehnt die API mit 401 `token_creator_gone` ab. Tokens aus der Shell gelten weiter.
- **Pre-Auth-Keys über die API eingeschränkt:** Für Owner und Admins stellt die API keine Keys mehr aus (403 `protected_member`). Ein Token darf Geräten nur noch die Tags geben, die ihm beim Anlegen mitgegeben wurden (`wave-admin service-token … --tags tag:kiosk` oder das neue Feld in der Weboberfläche), sonst 403 `tag_not_allowed`. **Bestehende Tokens haben keine Tags:** Wer Keys mit Tag ausstellt, braucht ein neues Token.

---

## 🔬 Development v0.22.0-develop.3 (04.12.2026)

### Neue Funktionen

- **Geräteanmeldung ohne Browser-Klick (Management-API):** Ein Dienst mit Service-Token (Bereich `auth-keys:write`, bisher nur reserviert) stellt mit `POST /api/v1/waves/{wave}/members/{email}/auth-keys` einen Pre-Auth-Key für ein Gerät eines Mitglieds aus. Das Gerät meldet sich damit per `login {controlUrl, authKey}` an und erscheint in der Weboberfläche unter dem Nutzer, nicht unter dem Token. Der Key gilt genau einmal und standardmäßig 10 Minuten (`minutes` von 1 bis 60); optional geben `hostname` und `tag` dem Gerät Namen und Geräte-Tag. Der Klartext (`wavekey-…`) steht nur in der Antwort. Ist die Person kein Mitglied, antwortet die API mit 409 `not_member` und lädt niemanden ein; wiederverwendbare Keys gibt es über die API nicht. Gerätelimit und Abrechnung gelten beim Einlösen wie bei der Browser-Freigabe, ein abgelehntes Gerät lässt den Key unverbraucht. Das Audit-Log zeigt `auth-key.create` (Akteur `token:<name>`) und die Anmeldung des Geräts mit Bezug zum Key. Beschreibung: `docs/MANAGEMENT-API.md`.

---

## 🔬 Development v0.22.0-develop.2 (04.12.2026)

### Neue Funktionen

- **Management-API mit Service-Token:** Ein externer Dienst (z. B. der Aktivierungsdienst des Launchers) kann die Mitglieder eines Waves und deren ACL-Gruppen automatisch verwalten – ohne Web-Sitzung und ohne Datenbankzugriff. Owner und Admins erzeugen, listen und widerrufen die Tokens je Wave in der Weboberfläche („Service-Tokens“ neben Zugriff und Zertifikaten) oder mit `wave-admin service-token`, `service-tokens` und `revoke-service-token`. Das Token wird genau einmal angezeigt, gespeichert wird nur sein Hash; es gilt nur für sein Wave, hat Bereiche (`members:write`, `acl-groups:write`) und läuft ab (Standard 90 Tage). Die versionierte REST-API unter `/api/v1/waves/{wave}/…` listet und ändert Mitglieder (Einladung, falls es das Konto noch nicht gibt) sowie einzelne Einträge der ACL-Gruppen. Wiederholte Aufrufe sind idempotent (`added`/`invited`/`removed`/`unchanged`), gleichzeitige Änderungen überschreiben sich nicht, jede Änderung steht mit dem Token als Akteur im Audit-Log, und je Token gilt ein Rate-Limit (`WAVE_API_RATE_LIMIT`, Standard 120 Aufrufe/Minute, danach 429 mit `Retry-After`). Owner und Admins lassen sich über die API weder entfernen noch herabstufen. Beschreibung: `docs/MANAGEMENT-API.md` und `docs/management-api.openapi.yaml`.

---

## 🔬 Development v0.22.0-develop.1 (04.12.2026)

### Neue Funktionen

- **Wave-Vorauswahl bei `login`:** Ein Desktop-Launcher kann `login` mit `waveId` aufrufen. Der Daemon hängt den Wave als `&wave=<id>` an den Freigabelink (der Status zeigt genau diesen Link und nennt die `waveId`). Ist man am Control-Server in mehreren Waves, ist auf der Freigabeseite – auch im Web-Chooser – der genannte Wave schon ausgewählt; die Freigabe bleibt ein Klick. Wer dort nicht Mitglied ist, sieht die normale Auswahl ohne Fehler. Der Parameter übersteht auch Anmeldung und das Anlegen des ersten Waves. Ältere Daemons ignorieren das Feld.
- **`wave install --no-tray` und `--json`:** Die Installation richtet Dienst und Socket ein, aber keinen Tray-Autostart – für Desktop-Launcher mit eigenem Icon. Ein schon eingerichteter Tray bleibt unverändert. `--json` gibt das Ergebnis als ein JSON-Objekt aus (Text nur auf stderr). Der Exit-Code 0 gilt nur, wenn der Daemon auf dem Socket antwortet.
- **Daemon ohne Administratorrechte bedienen (macOS, Windows):** `wave status`, `wave up` und `wave down` gehen jetzt auch mit einem Standardkonto (macOS) bzw. aus einer nicht erhöhten Eingabeaufforderung (Windows), ebenso das Tray. `wave install` legt dafür die Gruppe `wave` an (macOS per `dseditgroup`, Windows als lokale Gruppe), trägt den installierenden Nutzer ein und nennt Gruppe und Hinweis auf die neue Anmeldung. Unter macOS ist `wave` statt `admin` die Voreinstellung der Socket-Gruppe (`--group` hat weiter Vorrang). Unter Windows bekommt die Pipe `\\.\pipe\wave-waved` eine eigene ACL: SYSTEM und Administratoren Vollzugriff, die Gruppe `wave` Lesen und Schreiben, sonst niemand; fehlt die Gruppe, bleibt die Standard-ACL. Linux bleibt unverändert.
- **Update nur für Administratoren:** `wave update` mit Installation und jede Änderung von Kanal oder automatischen Updates sind unter macOS und Windows root bzw. Administratoren vorbehalten. Alle anderen bekommen eine verständliche Meldung (Deutsch/Englisch) und sehen weiterhin den Update-Status; lässt sich der Aufrufer nicht sicher bestimmen, wird abgelehnt. Das Lesen des Status bleibt frei.

---

## ✅ Stable v0.21.0 (01.12.2026)

### Neue Funktionen

- **Synology mit vollständiger Dialogführung:** Die DSM-Seite bietet jetzt Dienste, Geräte, Freigaben dieser DiskStation, Verbindung & Identität, Zertifikate, Diagnose und Einstellungen. Navigation, Produktfarben und transparente Wortmarke folgen macOS und Linux; Hell/Dunkel richtet sich nach dem Systemmodus.
- **Private NAS-Dienste und Pier:** Lokale Dienste lassen sich im privaten Wave freigeben, prüfen und wieder entfernen. Öffentliche Freigaben über Pier sind getrennt und benötigen eine Bestätigung mit Name und Ziel; vor dem Veröffentlichen wird die Berechtigung erneut geprüft.
- **Zertifikate und Updates im DSM:** Zertifikate auflisten, anfordern und erneuern, automatische Updates einstellen und ein vom Daemon geprüftes Update installieren. Die Zuordnung von Zertifikaten zu DSM-Diensten bleibt in der DSM-Systemsteuerung.

### Bedienung

- Suche, Wave-Auswahl und Formularentwürfe bleiben bei Statusaktualisierungen erhalten. Entwürfe sind je Wave getrennt. Statusabfragen pausieren bei verstecktem Browser-Tab und während Änderungen.
- Diagnose zeigt Verbindungswege und aufklappbare Protokolle. Ein Gerätepfad wird nicht als erfolgreicher Anwendungstest dargestellt; das Öffnen eines Dienstes verwendet die Wave-Verbindung des Browser-Geräts.
- Deutsch und Englisch, schmale Bildschirmansichten, helle und dunkle Produktfarben.

### Technische Änderungen und Prüfung

- `dsm-ui-view.ts` rendert die neue Oberfläche; Browsersteuerung und Produktstil liegen in `dsm-ui-script.ts` und `dsm-ui-style.ts`. `dsm-ui-management.ts` übersetzt eine begrenzte Liste von UI-Aktionen in bestehende Daemon-Kommandos.
- Alle Verwaltungsaktionen verlangen weiterhin DSM-Token, bestätigte Sitzung, Administratorrechte und den eigenen Ursprung. Die API weist fremde Profile, Shell-Hooks und frei angegebene Update-Adressen ab. Zertifikatsantworten enthalten keine privaten Schlüssel oder Dateipfade.
- Die Vorabfassung wurde auf einer DS920+ installiert: Daemon und bestehender Tunnel liefen, ein HTTPS-Dienst war über den Wave erreichbar. Browserbedienung wurde mit simulierten DSM-Sitzungen und Aktionen geprüft. **Noch offen:** vollständige Bedienprüfung in einer angemeldeten DSM-Sitzung, neue Freigaben und Zertifikatsausstellung auf dem NAS sowie NAS-Neustart. Details stehen in `docs/DSM.md`.
- Desktop-Archive für Linux, macOS und Windows sowie DSM-7-Pakete für x86_64 und ARM64 werden aus demselben Quellstand gebaut. Dieser Release enthält keine Änderungen an den mobilen Apps und keinen Store-Upload.

---

## ✅ Stable v0.20.0 (30.11.2026)

### Neue Funktionen

- **Linux-Hauptfenster:** Geräte und Dienste, lokale Freigaben, öffentliche Freigaben über Pier, Zertifikate, Diagnose und Updates sind jetzt in einem nativen GTK4-Fenster erreichbar. Die Navigation und Produktfarben folgen der neuen Desktop-Oberfläche. Eingaben bleiben bei Statusmeldungen erhalten; öffentliche Freigaben und das Verlassen eines Waves benötigen eine Bestätigung.
- **Linux-Bedienung:** Suche mit Strg+F, kopierbare Adressen, auswählbare Diagnosedaten und scrollbare Formulare. Der Tray-Klick öffnet stets dasselbe Fenster; Schließen und Escape lassen den Tunnel weiterlaufen. Deutsch und Englisch sind verfügbar.
- Docker-Prüfung mit echter GTK4-Oberfläche und kompiliertem ARM64-Client. Omarchy/Hyprland, echte VPN-Verbindungen und Screenreader sind noch nicht abgenommen.

### Fehlerbehebungen

- iOS-Bedienungstest: Schalter werden vor dem Tippen vollständig zwischen Navigations- und Tab-Leiste gescrollt. So trifft der Test bei zwei Waves nicht versehentlich „Trennen“. Die Prüfungen für unabhängiges Pausieren bleiben erhalten.
- iOS-Einreichung: Apples aktueller Status `READY_FOR_DISTRIBUTION` wird als bereits veröffentlicht erkannt. Update-Texte werden dadurch auch nach der Freigabe von 0.18.1 gesetzt.
- **Sperre aus dem Tunnel: Lücken beim Anhalten, bei `down` und `up` und beim Entfernen von Peers geschlossen
  (#172):** Beim Anhalten sperrt der Daemon ein zweites Mal, bevor er endet, wenn eine Netzkarte noch geschrieben
  wurde, und entfernt alle Peers, wenn er nicht sperren kann. Eine laufende Netzkarte schreibt danach keine neuen
  Peers mehr. Was ein angehaltener Tunnel verspätet schreibt, schreibt sein Nachfolger neu. Peers und Adressen, die
  eine Netzkarte wegnimmt, werden vor dem Filter entfernt. Eine Ablehnung von `iptables-nft` durch den Kernel gilt
  nicht mehr als vorübergehend.
- **Anhalten bei gehaltener iptables-Sperre (#172):** Der Daemon versucht bis zu 204 s je Tunnel, die Sperre zu
  setzen, und entfernt ab dem ersten Fehlschlag die Peers. Bisher gab er nach einem Versuch auf und endete mit offener
  Weiterleitung.
- **Verspätete Namensauflösung beim Anhalten (#172):** DNS-Einstellungen, die erst nach dem Anhalten eines Tunnels
  ankommen, werden zurückgenommen, und ein noch startender Resolver wird geschlossen. Übernimmt währenddessen ein neuer
  Tunnel das Interface, schreibt er seine Namen erneut.
- **Kernel ohne conntrack-Match:** Die Sperre gilt nicht mehr als gesetzt, wenn eine `nat`-Regel auf die Maschine
  selbst führt oder `nat` nicht lesbar ist. Verschiedene Schreibweisen derselben IPv6-Adresse gelten als gleich.
- **Längere Zeit zum Anhalten:** `stop_grace_period` des Daemons auf der Synology steht auf 654 s (vorher 360 s), die
  systemd-Unit bekommt `TimeoutStopSec=654`. Normal endet der Daemon sofort. Bestehende Linux-Installationen bekommen
  den Wert erst mit erneutem `sudo wave install`.
- **Sperre aus dem Tunnel: Folgepunkte aus der Prüfung von #176 (#177):** Ein Beenden des Daemons (SIGTERM) während
  `down` wartet jetzt, bis der Tunnel angehalten und gesperrt ist. Ein neuerer Tunnel behält sein Interface, wenn der
  alte danach angehalten wird oder ein Start scheitert. Ein Schreibzugriff auf die Peers, der erst nach Ablauf der
  Wartezeit eintrifft, wird überschrieben und hinterlässt keinen veralteten Stand mehr. Was ein später Aufruf des alten
  Tunnels an Adressen, Routen und DNS ändert, stellt der Nachfolger sofort wieder her. Scheitert das Schreiben der
  Peers, holt der erneute Versuch auch Adressen, Routen, DNS und lokale Dienste nach.

---

## ✅ Stable v0.19.1 (29.11.2026)

### Neue Funktionen

- **Ein Hauptfenster auf macOS und Windows:** Dienste, Geräte, Freigaben, Verbindungsdetails, Zertifikate, Diagnose und Einstellungen sind direkt erreichbar. Suche, Öffnen und Kopieren erleichtern die Arbeit mit vielen Diensten.
- **Lokale Dienste im privaten Wave freigeben:** Eine gespeicherte Zuordnung verbindet den Dienst auf diesem Gerät mit einer Adresse im Wave. Die Freigabe berücksichtigt die Zugriffsregeln, bleibt bei Neustarts erhalten und ist von einer öffentlichen Pier-Veröffentlichung getrennt.
- **Pier und Zertifikate in der Desktop-Oberfläche:** Lokales Ziel prüfen, öffentliche Freigabe bestätigen, Zertifikate anfordern und bestehende Freigaben verwalten. Fehler und noch offene Voraussetzungen sind sichtbar.
- **Neue mobile Navigation:** Dienste, Geräte, Diagnose und Einstellungen auf iPhone und iPad; auf Tablets mit getrennter Liste und Detailansicht. Der Android-Quellstand enthält dieselbe Aufgabenstruktur; Google Play wird bei diesem Release nicht veröffentlicht.
- **Synology-Connector ohne Kubernetes und iptables-Fallback:** Die Neuerungen aus 0.19.0-develop.1 sind enthalten. Unter Linux wird die Weiterleitung gesperrt, solange die Policy nicht erfolgreich angewendet ist.

### Verbesserungen und Fehlerbehebungen

- **Einheitlicher Auftritt als wavemesh:** Anthrazit und Türkis, transparente Wortmarke mit schwarzem oder weißem „wave“ passend zur Fläche. Mobil folgen die Farben dem hellen oder dunklen Systemmodus.
- **Flüssigeres Öffnen und Aktualisieren auf dem Mac:** Erhaltene Steuerelemente, gebündelte Statusabfragen und begrenzte WireGuard-Abfragen reduzieren unnötige Arbeit. Verborgene Fenster werden nicht laufend neu gezeichnet.
- **Verlässliche Bedienzustände:** Entwürfe und Auswahl bleiben bei Aktualisierungen erhalten; laufende Aktionen und Verbindungsfehler werden angezeigt. Ein Gerätepfad wird nicht als erfolgreicher Anwendungstest ausgegeben.
- **Dienstadressen bleiben aktuell:** Änderungen zwischen HTTP und HTTPS werden über die Netzkarte weitergegeben.

### Für Betreiber und Abnahme

- Der Tag v0.19.0 wurde durch ein zu knappes CI-Zeitlimit beim Prüfen des generierten App-Icons gestoppt und nicht als Release veröffentlicht. 0.19.1 enthält dieselben Funktionen mit einer auf Linux geprüften Zeitgrenze; die Prüfaussagen bleiben unverändert.

- Migration `0028_local-services.sql` ergänzt die Verwaltung lokaler Dienste. Control-Server vor der Nutzung neuer Freigaben aktualisieren; vorhandene Connector-Dienste bleiben bestehen.
- Die iOS-Version wird separat über TestFlight und App Review veröffentlicht. Ein GitHub-Release bedeutet nicht, dass Apple das Update bereits freigegeben hat.
- Native Windows-Abnahme, echte mobile VPN-Läufe mit der neuen Oberfläche und vollständige Screenreader-Abnahme stehen noch aus. Simulator- und Cross-Build-Prüfungen ersetzen diese nicht.

### Technische Änderungen

- Gemeinsame Desktop-Controller und Darstellungsmodelle; native AppKit-/Win32-Renderer, SwiftUI- und Compose-Navigation.
- IPC für lokale Dienste und Dienstprüfungen, getrennte Watch-/Befehlskanäle und zeitlich begrenzte UAPI-Abfragen.
- Gemeinsame Farbquelle `design/product-colors.json`, generierte Plattformressourcen und Designvorgabe unter `docs/design/wavemesh-design.pdf`.
- Enthält die Änderungen seit v0.18.1 einschließlich `9e72c7d`, `b16bb1c`, `13fc582` und `60c16d8` sowie die in diesem Release zusammengeführte UI-Überarbeitung.

---

## 🔬 Development v0.19.0-develop.1 (29.11.2026)

### Neue Funktionen

- **Connector auf einer Synology, ohne Kubernetes:** Unter `deploy/synology` liegt ein Docker-Projekt für den DSM
  Container Manager, mit dem ein NAS Dienste aus dem Heimnetz in einen Wave stellt, mit Caddy davor. Die Namen stehen
  in `WAVE_SERVICES` (ohne TLS zusätzlich in `WAVE_SERVICES_NO_TLS`), ein Operator ist nicht nötig. Auf einem echten
  NAS ist der Aufbau noch nicht geprüft.
- **Der Connector leitet aus dem Tunnel nur zu seinem Backend weiter:** Vom Start an, auch vor dem ersten Abgleich und
  nach dem Anhalten, wird alles andere verworfen. `WAVE_INTERFACE` ändert die gesperrten Schnittstellen (Standard
  `wave+`).
- **Nichts aus dem Tunnel wird weitergeleitet, bevor die Policy angewendet ist:** Unter Linux sperrt der Daemon beim
  Start, beim Anhalten und nach einem Fehler beim Anwenden die Weiterleitung aus seinem Tunnel und öffnet sie erst
  mit der nächsten gelungenen Policy; ein Wave ohne Policy öffnet mit der ersten Netzkarte. Die Sperre gilt auch für
  Dienstadressen eines Connectors. Lässt sie sich auf einer weiterleitenden Maschine nicht setzen, kommt der Tunnel
  erst hoch, wenn es gelingt. Ein **laufender** Tunnel kann dabei alle Peers verlieren: Scheitert die neue Policy und
  lässt sich auch die Sperre nicht schreiben, entfernt der Daemon die Peers, bis eines von beidem gelingt (erneuter
  Versuch nach 5 bis 60 Sekunden). Auf der Synology setzt zusätzlich `wave-connector guard` die Sperre des Connectors vor
  dem Start des Daemons; dafür Image und `docker-compose.yml` gemeinsam erneuern.
- **Ohne nftables mit iptables:** Fehlt dem Kernel nftables, setzen Connector und Daemon unter Linux ihre Regeln mit
  iptables. Damit gelten die Port-Regeln einer Policy auch dort. `WAVE_NETFILTER=auto|nft|iptables` legt die Wahl
  fest.

### Fehlerbehebungen

- **Sperre aus dem Tunnel bleibt auch bei Fehlern beim Schreiben der Peers zu (#172):** Scheitert das Schreiben der
  Peers, öffnet der Daemon die Weiterleitung beim erneuten Versuch erst, nachdem die Peers geschrieben sind. Ein
  Schreiben, das hängt, gilt nach 10 Sekunden als gescheitert und lässt die Sperre nicht offen. Ein verspätetes
  Schließen beim Anhalten trifft nur noch den eigenen Tunnel, nie den, der nach `down` und `up` entstanden ist.
  Auf der Synology gibt `stop_grace_period` des Daemons (360 s) dem Anhalten Zeit für den schlimmsten Fall.

---

## ✅ Stable v0.18.1 (26.11.2026)

### Fehlerbehebungen

- **Selbstaktualisierung hängt nicht mehr und rollt nicht mehr zu früh zurück:** Ein Gerät, das einen Namen über den Pier veröffentlicht, konnte beim Neustart für ein Update hängen bleiben: die Tunnel waren abgebaut, die neue Version startete aber nicht. Startete sie später doch, rollte sie sich sofort zurück und wurde danach nicht mehr angenommen. Der Neustart wartet jetzt höchstens 15 Sekunden auf den Abbau, und die fünf Minuten Probezeit einer neuen Version zählen ab ihrem ersten Start, nicht ab der Installation. Wer 0.18.0 deshalb nicht bekommen hat, bekommt 0.18.1 wieder automatisch.
- **Geteilter Pier neben einem eigenen Pier:** Ein Gerät, das in einem Wave mit eigenem Pier Namen veröffentlicht, kann in einem anderen Wave jetzt auch Namen über den geteilten Pier veröffentlichen. Bisher wurde das fälschlich abgelehnt.

---

## ✅ Stable v0.18.0 (26.11.2026)

### Neue Funktionen

- **Geteilter Pier: Dienste ins Internet stellen ohne eigenen Pier (M17):** Ein Wave ohne eigenen Pier stellt Namen mit `wave expose` über den geteilten Pier des Servers ins offene Netz, unter einer Zone des Waves aus drei Wörtern: `<app>.brave-teal-otter.<WAVE_SHARED_PIER_DOMAIN>`. Eigene Domain, DNS-Provider und öffentliche Adresse braucht es dafür nicht. Wer eine eigene Domain mit DNS-Provider hat, kann stattdessen `pier.<eigene-domain>` wählen (DNS-Seite des Waves oder `wave-admin pier-zone`). TLS endet weiterhin auf dem Gerät, der Pier erreicht nur den freigegebenen Port und sieht sonst nichts vom Wave. Im Wave löst der Name direkt auf das Gerät auf. Ein Gerät kann nur in einem Wave Namen über den geteilten Pier veröffentlichen; Waves mit eigenem Pier bleiben unverändert. *(seit develop.3)*
- **Pier-Freigabe durch Owner und Admins:** In der Geräteliste schalten Owner und Admins frei, welches Gerät Namen veröffentlichen darf; Ausschalten nimmt seine Namen zurück. Bisher ging das nur auf der Shell des Servers. *(seit develop.3)*
- **Passwort vergessen (#159):** Wer ein Konto mit E-Mail und Passwort hat, setzt über einen einmaligen Link aus der Mail (gilt 1 Stunde) ein neues Passwort. Die Antwort ist für jede Adresse gleich, Anfragen sind gedrosselt, nach dem Zurücksetzen sind alle Sitzungen beendet, ein zweiter Faktor bleibt. Braucht einen Mailserver (`WAVE_SMTP_URL`, `WAVE_MAIL_FROM`); ohne ihn bleibt alles wie bisher. *(seit develop.1)*

### Fehlerbehebungen

- **Passwort vergessen:** Das Formular für das neue Passwort wurde je nach Browser abgewiesen und nimmt die Eingaben jetzt an. *(seit develop.2)*
- **Namen über den geteilten Pier lösen im Wave auf**, auch auf dem Gerät selbst. *(seit develop.4)*

### Technisch

- **Für Betreiber:** `wave-admin set-shared-pier`, `clear-shared-pier` und `pier-zone`, dazu `WAVE_SHARED_PIER_DOMAIN`, `WAVE_SHARED_PIER_DNS_PROVIDER` und `WAVE_SHARED_PIER_DNS_TOKEN`. Die Domain gehört auf die Public Suffix List und ist nie die des Control-Servers. Migration `0027` ist additiv; Waves mit Pier oder vergebenen Namen behalten ihre Zone.
- Die Zufallsnamen der Zonen kommen aus `unique-names-generator` (Adjektiv, Farbe, Tier). Schon vergebene Namen bleiben.

---

## 🔬 Development v0.18.0-develop.4 (26.11.2026)

### Fehlerbehebungen

- **Namen über den geteilten Pier lösen im Wave auf:** Ein Name, den ein Gerät über den geteilten Pier veröffentlicht
  (`<app>.<zufall>.w-pier.net`), ließ sich auf den Geräten des Waves nicht auflösen, auch nicht auf dem Gerät selbst.
  Er löst jetzt auf die Adresse des Geräts im Wave auf, der Weg führt also direkt dorthin und nicht über den Pier.

---

## 🔬 Development v0.18.0-develop.3 (26.11.2026)

### Neue Funktionen

- **Geteilter Pier: Dienste ins Internet stellen ohne eigenen Pier (M17):** Ein Wave ohne eigenen Pier stellt Namen
  jetzt über den geteilten Pier des Servers ins offene Netz, mit `wave expose`. Die Namen liegen unter einer zufälligen
  Zone des Waves, `<app>.<zufall>.<WAVE_SHARED_PIER_DOMAIN>`. Eigene Domain, DNS-Provider und öffentliche Adresse
  braucht es dafür nicht. Wer eine eigene Domain mit DNS-Provider hat, kann stattdessen `pier.<eigene-domain>` wählen
  (DNS-Seite des Waves oder `wave-admin pier-zone`). TLS endet weiterhin auf dem Gerät. Der Pier erreicht nur den
  freigegebenen Port des Geräts und sieht sonst nichts vom Wave.
- **Pier-Freigabe durch Owner und Admins:** In der Geräteliste schalten Owner und Admins mit einem Schalter frei, welches
  Gerät Namen veröffentlichen darf. Ausschalten nimmt die Namen des Geräts zurück. Bisher ging das nur auf der Shell
  des Servers.
- **Für Betreiber:** `wave-admin set-shared-pier`, `clear-shared-pier` und `pier-zone`, dazu die Variablen
  `WAVE_SHARED_PIER_DOMAIN`, `WAVE_SHARED_PIER_DNS_PROVIDER` und `WAVE_SHARED_PIER_DNS_TOKEN`. Ein Gerät kann nur in
  einem Wave Namen über den geteilten Pier veröffentlichen. Waves mit eigenem Pier bleiben unverändert.

---

## 🔬 Development v0.18.0-develop.2 (16.11.2026)

### Fehlerbehebungen

- **Passwort vergessen: neues Passwort setzen klappt wieder:** Das Formular für das neue Passwort (Link aus der Mail)
  wurde je nach Browser abgewiesen. Es nimmt die Eingaben jetzt an.

---

## 🔬 Development v0.18.0-develop.1 (16.11.2026)

### Neue Funktionen

- **Passwort vergessen (#159):** Auf der Passwort-Anmeldung gibt es den Link „Passwort vergessen“. Wer ein Konto mit
  E-Mail und Passwort hat, bekommt per Mail einen einmaligen Link (gilt 1 Stunde) und stellt damit ein neues Passwort
  ein. Die Antwort ist für jede Adresse gleich („Falls es ein Konto gibt, wurde eine Mail gesendet“), die Anfrage ist
  gegen Dauerversuche gedrosselt, eine neue Anfrage macht frühere Links ungültig. Nach dem Zurücksetzen sind alle
  Sitzungen des Kontos beendet; angemeldet wird nicht automatisch, ein eingerichteter zweiter Faktor bleibt. Es braucht
  einen Mailserver (`WAVE_SMTP_URL`, `WAVE_MAIL_FROM`); ohne ihn fehlen Link und Endpunkte, und
  `/api/auth/providers` meldet `passwordReset: false` – Selfhosting ohne SMTP bleibt unverändert.

---

## ✅ Stable v0.17.0 (16.11.2026)

### Neue Funktionen

- **Gratis-Tarif für gehostete Konten (#117, #116):** Wer seine E-Mail-Adresse bestätigt hat, legt ohne Zahlung ein Konto mit bis zu 3 Waves an. Ein kostenloses Konto fasst höchstens 3 Personen (Mitglieder und offene Einladungen) und 100 Geräte über alle seine Waves. Ein Gerät, das schon im Konto ist, belegt in einer weiteren Wave keinen zusätzlichen Platz. Ein späteres Abo hebt die Grenzen an; eine Kündigung bringt das Konto zurück in den Gratis-Tarif, ohne dass sich an Waves, Schlüsseln, Adressen oder Verbindungen etwas ändert. Zwei Gratis-Konten werden nie zu zwei: Passen die Waves des zweiten in die Grenzen des ersten, gehen sie dorthin, sonst bricht die Verknüpfung mit Nennung der überschrittenen Grenze ab. *(seit develop.6, develop.8)*
- **Kundenkonto als Abrechnungseinheit (#114):** Ein Kundenkonto besitzt mehrere Waves; neue Bezahl-Waves landen im Konto ihres Eigentümers. Bestehende Waves ordnet `wave-admin migrate-accounts [--dry-run]` ohne neue Anmeldung der Geräte zu. *(seit develop.4)*
- **Tarif und Nutzung im Konto (#119):** Die Kontoübersicht zeigt Tarif, Waves, Personen und Geräte als „belegt von erlaubt“ und erklärt, wie gezählt wird. Quotenmeldungen nennen die Zahlen und den nächsten Schritt; `wave up`, der Dienst und die DSM-Oberfläche zeigen die Gerätegrenze lesbar auf Deutsch oder Englisch. *(seit develop.8, develop.11)*
- **Ein Gerät in mehreren Waves:** Der Geräteschlüssel gilt je Wave statt für den ganzen Server. Anfragen eines Geräts in mehreren Waves nennen ihre Wave im Header `X-Wave-Id`; bisherige Geräte und Clients sind nicht betroffen. *(seit develop.6)*
- **Registrierungsseite `/signup` (#147, #150):** Die Seite erklärt den Gratis-Tarif und bietet die Registrierung über die eingerichteten Anbieter an, optional mit E-Mail und Passwort über den Link aus der Bestätigungsmail. Standardmäßig ist sie aus; `WAVE_SIGNUP_ENABLED=true` schaltet sie ein. *(seit develop.13, develop.14)*
- **Konto selbst löschen (#31, Pflicht für Google Play und DSGVO Art. 17):** Auf `/account/delete` löscht ein angemeldeter Benutzer sein Konto samt Daten. Die Seite zeigt vorher, was geschieht: Waves, in denen man allein ist, werden gelöscht; Waves mit anderen Mitgliedern gehen an einen anderen Administrator. Ein laufendes Abo wird nicht automatisch gekündigt, die Seite weist darauf hin. *(seit develop.15)*

### Fehlerbehebungen

- **Personengrenze im Gratis-Konto lückenlos (#115):** Die Grenze von drei Personen gilt für jedes neue Mitglied, auch bei `wave-admin add-member`. Gleichzeitige Einladungen um den letzten Platz vergeben ihn nur einmal. Bestehende Mitglieder, Geräte und Einladungen bleiben auch über dem Limit unangetastet. *(seit develop.12)*
- Bei einem Konto, das nur über Wave-Abos bezahlt ist, zählt die Personenanzeige wie die Grenze. *(seit develop.11)*

### Technisch

- **Adressnetze für mehr Gratis-Waves (#118):** Neue Gratis-Waves bekommen ein `/24` (`WAVE_FREE_IPV4_PREFIX_LENGTH`), neue abgerechnete Waves ein `/16`. Bestehende Waves, Adressen und Tunnel bleiben unverändert. `wave-admin capacity` zeigt die belegten und freien Blöcke; `WAVE_CAPACITY_RESERVE` (Standard 4) hält ganze `/16` für abgerechnete Waves frei. *(seit develop.10)*
- Die Dokumentation zum Gratis-Tarif steht in `docs/GRATIS-TARIF.md` und `docs/FREE-PLAN.md`; das Selfhosting nennt die Elastic License 2.0 und ihre Einschränkung für gehostete Dienste. *(seit develop.11)*

---

## 🔬 Development v0.17.0-develop.15 (15.11.2026)

### Neue Funktionen

- **Konto selbst löschen (#31, Pflicht für Google Play und DSGVO Art. 17):** Auf der neuen Seite `/account/delete`
  (Link „Konto löschen …“ auf der Kontoseite) löscht ein angemeldeter Benutzer sein Konto samt Daten. Vorher zeigt die
  Seite, was geschieht: Waves, in denen man allein ist, werden mitgelöscht; Waves mit anderen Mitgliedern bleiben und
  gehen an einen anderen Administrator; die übrigen verlässt man. Ist man dort der letzte Administrator, nennt die Seite
  den Wave und sperrt das Formular, bis er übergeben oder gelöscht ist. Bestätigt wird mit der eigenen Adresse (ohne
  Adresse, etwa bei Instagram, mit dem Wort `DELETE`), bei aktiver Zwei-Faktor-Anmeldung zusätzlich mit einem Code.
  Ein laufendes Abo wird nicht automatisch gekündigt: Die Seite nennt die betroffenen Waves und weist darauf hin,
  dass es im Kundenportal gekündigt werden muss. Danach ist die Anmeldung mit diesem Konto nicht mehr möglich.

---

## 🔬 Development v0.17.0-develop.14 (15.11.2026)

### Neue Funktionen

- **Registrierung mit E-Mail und Passwort auf `/signup` (#150):** Die Seite bietet neben den OIDC-Anbietern immer auch
  ein Formular für E-Mail und Passwort an; ohne Anbieter steht nur das Formular da. Das Konto entsteht erst, wenn der
  Link aus der Bestätigungsmail benutzt wurde (einmal gültig, 24 Stunden); vorher gibt es weder Anmeldung noch
  Wave. Danach folgt die Anmeldung und das Formular für den ersten Wave. Eine Adresse, die schon ein Konto hat,
  bekommt dieselbe Antwort wie eine neue und eine Mail „Du hast bereits ein Konto“ mit Link zur Anmeldung;
  Konten werden nie zusammengeführt. Die Registrierung ist gegen Dauerversuche gedrosselt. Sie braucht einen
  Mailserver (`WAVE_SMTP_URL`, `WAVE_MAIL_FROM`); ohne ihn fehlen das Formular und der Endpunkt, und
  `/api/auth/providers` meldet `passwordSignup: false`. `WAVE_SIGNUP_ENABLED` bleibt maßgeblich: aus heißt 404 für
  die Seite und die Endpunkte.

---

## 🔬 Development v0.17.0-develop.13 (15.11.2026)

### Neue Funktionen

- **Registrierungsseite `/signup`, per Konfiguration abschaltbar (#147):** Die Seite erklärt den Gratis-Tarif
  (Waves, Personen, Geräte), weist auf die bestätigte E-Mail-Adresse (`email_verified`) hin und bietet die
  Registrierung über die eingerichteten OIDC-Anbieter an; der erste Login legt das Konto an. Die Anmeldeseite
  zeigt den Link „Konto erstellen“. `WAVE_SIGNUP_ENABLED` steht standardmäßig **aus** (nur `true` oder `1`
  schaltet an): dann 404 und kein Link, alles wie bisher. Passwort-Konten entstehen weiter nur über Setup- oder
  Einladungslink.

---

## 🔬 Development v0.17.0-develop.12 (14.11.2026)

### Fehlerbehebungen

- **Personengrenze im Gratis-Konto lückenlos (#115):** Die Grenze von drei Personen gilt jetzt zentral für jedes
  neue Mitglied (auch `wave-admin add-member`), nicht mehr nur an einzelnen Aufrufstellen. Zwei gleichzeitige
  Einladungen, Annahmen oder Hinzufügungen um den letzten Platz vergeben ihn nur einmal. Die Adresse eines
  Mitglieds mit unbestätigter E-Mail macht eine Einladung nicht mehr kostenlos. Bestehende Mitglieder, Geräte
  und Einladungen bleiben auch über dem Limit unangetastet; abgewiesen wird nur Neues.

---

## 🔬 Development v0.17.0-develop.11 (14.11.2026)

### Neue Funktionen

- **Gratis-Tarif verständlich (#119):** Die Kontoübersicht (`/account#plan`) zeigt Tarif, Waves, Personen und
  Geräte als „belegt von erlaubt“ und erklärt, wie gezählt wird (über alle Waves des Kontos, offene
  Einladungen reservieren einen Platz, wer in mehreren Waves ist, zählt einmal). Beim Einladen steht die
  aktuelle Belegung der Personen dabei, nur auf gehosteten Servern mit Tarif.
- **Quotenfehler mit nächstem Schritt:** Die Meldungen zu Wave-, Personen- und Gerätegrenze nennen die Zahlen
  („3 / 3“) und was zu tun ist (Einladung zurückziehen, Gerät entfernen, Wave löschen oder Abo abschließen).
  Auch `wave up`, der Dienst und die DSM-Oberfläche zeigen die Gerätegrenze jetzt lesbar auf Deutsch oder
  Englisch statt als rohe Serverantwort.
- **Dokumentation:** Gratis-Tarif und unbegrenztes Selfhosting stehen in Deutsch und Englisch in
  `docs/GRATIS-TARIF.md`, `docs/FREE-PLAN.md` und den Konto-Abo-Dokumenten.

### Fehlerbehebungen

- Bei einem Konto, das nur über Wave-Abos bezahlt ist, zählt die Personenanzeige jetzt so wie die Grenze
  (Mitgliedschaften plus offene Einladungen).

---

## 🔬 Development v0.17.0-develop.10 (14.11.2026)

### Neue Funktionen

- **Mehr Platz für Gratis-Waves (#118):** Neue Gratis-Waves bekommen ein kleineres Adressnetz (`/24`,
  einstellbar mit `WAVE_FREE_IPV4_PREFIX_LENGTH`), neue abgerechnete Waves behalten ein `/16`. So passen
  deutlich mehr Waves auf einen Control-Server. Bestehende Waves, Geräteadressen, Namen und Tunnel
  bleiben unverändert.
- **Kapazitätsbericht:** `wave-admin capacity` zeigt belegte und freie Adressblöcke je Größe. Eine
  Reserve ganzer `/16` für abgerechnete Waves (`WAVE_CAPACITY_RESERVE`, Standard 4) bleibt frei; wird
  sie unterschritten, steht eine Warnung im Log und neue Gratis-Anmeldungen werden mit der Meldung
  „keine Wave-Kapazität“ abgelehnt, ohne dass ein Konto ohne Wave entsteht.

### Technisch

- Die Adressvergabe behandelt gemischte Blockgrößen und läuft serialisiert, sodass parallele
  Anlagen nie überlappende Netze erzeugen.

---

## 🔬 Development v0.17.0-develop.9 (14.11.2026)

Keine Änderung für Anwender: Der E2E-Test `billing.sh` prüft das Gratis-Konto jetzt richtig. Eine bestätigte Adresse legt ein Gratis-Konto mit Wave an, eine unbestätigte bekommt 403 `unverified-email`. Das Verhalten der Anwendung ist unverändert.

---

## 🔬 Development v0.17.0-develop.8 (14.11.2026)

### Neue Funktionen

- **Gratis-Start für gehostete Konten (#117):** Wer seine E-Mail-Adresse bestätigt hat, legt ohne
  Zahlung ein Konto mit bis zu 3 Waves an. Das Konto entsteht mit dem ersten Wave. Ein kostenloses
  Konto fasst höchstens 3 Personen (Mitglieder und offene Einladungen) und 100 Geräte über alle seine
  Waves. Ein späteres Abo hebt die Grenzen an; eine Kündigung bringt das Konto zurück in den
  Gratis-Tarif, ohne dass sich an Waves, Schlüsseln, Adressen oder Verbindungen etwas ändert.
- **Waves ohne Stripe:** Wo Waves verkauft werden, entscheidet sich das Anlegen je Benutzer statt für
  den ganzen Server. Unbestätigte Adressen, Platzhalter-Konten und gesperrte Wegwerf-Domains
  bekommen eine eigene, verständliche Meldung.
- **Konten verknüpfen:** Zwei Gratis-Konten werden nie zu zwei. Passen die Waves des zweiten in die
  Grenzen des ersten, gehen sie dorthin; sonst bricht die Verknüpfung mit der Meldung ab, welche
  Grenze überschritten würde. Es wird nichts geändert.
- **Missbrauchsschutz:** Das Anlegen von Waves ist je Benutzer und je Adresse begrenzt (Antwort 429
  mit Wartezeit). Jede Entscheidung steht im Log.
- **Konto-Bereich:** Unter „Dein Konto“ zeigt der neue Abschnitt „Tarif und Nutzung“ den Tarif
  (Gratis oder Bezahlt) und die Nutzung gegen die Grenzen. Liegt ein Konto nach einer Kündigung über den
  Gratis-Grenzen, steht dort konkret, wie viele Waves, Personen und Geräte zu viel sind und welche
  Personen und Geräte in welchem Wave stecken. Das System entfernt dabei nichts.
- **Downgrade-Prüfung für die Abrechnung:** Die Seite kann vor einer Kündigung abfragen, ob ein Konto in die
  Gratis-Grenzen passt (`GET /api/billing/accounts/:id/downgrade-check`).

---

## 🔬 Development v0.17.0-develop.7 (14.11.2026)

Keine Änderung für Anwender: Der Oberflächentest `@t116` zum Gerätekontingent liegt jetzt in `apps/e2e`.

---

## 🔬 Development v0.17.0-develop.6 (14.11.2026)

### Neue Funktionen

- **Gerätegrenze für kostenlose Konten (#116):** Ein gehostetes Gratis-Konto kann höchstens 100
  verschiedene Geräte über alle seine Waves anmelden. Das 101. Gerät wird mit einer verständlichen
  Meldung abgewiesen: im Browser in der Sprache des Benutzers, bei Pre-Auth-Key und Connector als
  Fehler mit Grund und Code `device_limit`. Ein Pre-Auth-Key wird dabei nicht verbraucht. Ein Gerät,
  das schon im Konto ist, belegt in einer weiteren Wave keinen zusätzlichen Platz; wird ein Gerät
  entfernt, ist sein Platz sofort wieder frei. Konten mit Abo und selbst betriebene Server bleiben
  unbegrenzt.

### Änderungen

- **Ein Gerät kann in mehreren Waves stehen:** Der Schlüssel eines Geräts ist jetzt je Wave eindeutig
  statt auf dem ganzen Server. Anfragen eines Geräts in mehreren Waves nennen ihre Wave im Header
  `X-Wave-Id`, sonst antwortet der Server mit 409. Bisherige Geräte und Clients sind nicht betroffen.
  Hintergrund: `docs/DEVICE-IDENTITY.md`.

---

## 🔬 Development v0.17.0-develop.5 (14.11.2026)

Keine fachlichen Änderungen gegenüber v0.17.0-develop.4. Der Stand enthält nur einen zusätzlichen Oberflächentest zum Kundenkonto (Ticket #114).

---

## 🔬 Development v0.17.0-develop.4 (14.11.2026)

### Neue Funktionen

- **Gehostetes Kundenkonto als Abrechnungseinheit:** Ein Kundenkonto besitzt mehrere Waves und ist weder der
  Benutzer noch die Anmeldung über einen Anbieter. Neue Bezahl-Waves landen automatisch im Konto ihres
  Eigentümers, und das Konto folgt dem Wave bei der Kontoverknüpfung. Selbst betriebene Server brauchen
  keines. Die Kontingent-Durchsetzung bleibt unverändert.
- **`wave-admin migrate-accounts [--dry-run]`:** Ordnet bestehende Bezahl-Waves je Eigentümer einem
  Kundenkonto zu, ohne dass sich ein Gerät neu anmelden muss. Wiederholbar, alles oder nichts; bei unklaren
  Fällen (doppelte Adresse, abweichender Eigentümer) bricht der Befehl ab und nennt sie.

---

## 🔬 Development v0.17.0-develop.3 (12.11.2026)

Keine fachlichen Änderungen gegenüber v0.17.0-develop.2. Der Stand entspricht Stable v0.16.2 (Release-Ticket #110).

---

## ✅ Stable v0.16.2 (12.11.2026)

### Fehlerbehebungen

- **Client verbindet sich nach dem Neustart von selbst:** Direkt nach dem Booten ist die Systemuhr oft noch nicht
  synchronisiert, der Server lehnte die Anmeldung mit „clock-skew" ab, und alle Waves blieben getrennt, bis man
  eingriff. Der Client (Desktop und Mobil-Kern) wartet jetzt auf die Zeitsynchronisation, versucht es erneut und
  zeigt „Systemuhr weicht ab, warte auf Zeitsynchronisation“; jede andere Ablehnung wird weiter sofort gemeldet. *(seit develop.1)*

### Technisch

- **Web-Oberfläche baut ohne Font-Download:** Die Schriften (Space Grotesk, Inter) liegen jetzt im Repository und
  werden lokal eingebunden, statt beim Bauen von Google geladen zu werden. Das Schriftbild bleibt unverändert. *(seit develop.2)*

---

## 🔬 Development v0.17.0-develop.2 (12.11.2026)

### Technisch

- **Web-Oberfläche baut ohne Font-Download:** Die Schriften (Space Grotesk, Inter) liegen jetzt im Repository und
  werden lokal eingebunden, statt beim Bauen von Google geladen zu werden. Ein Netzfehler dabei ließ das
  Web-Image des Development-Releases scheitern. Das Schriftbild bleibt unverändert.

---

## 🔬 Development v0.17.0-develop.1 (12.11.2026)

### Fehlerbehebungen

- **Client verbindet sich nach dem Neustart von selbst:** Direkt nach dem Booten ist die Systemuhr oft noch nicht
  synchronisiert, der Server lehnte die Anmeldung mit „clock-skew" ab, und alle Waves blieben getrennt, bis man
  eingriff. Der Client (Desktop und Mobil-Kern) wartet jetzt auf die Zeitsynchronisation, versucht es erneut und
  zeigt „Systemuhr weicht ab, warte auf Zeitsynchronisation“; jede andere Ablehnung wird weiter sofort gemeldet.

---

## ✅ Stable v0.16.1 (11.11.2026)

### Fehlerbehebungen

- **Synology DSM 7:** Die Anmeldung reagiert auch dann, wenn DSM die CGI-Eingabe nach dem Formular offen hält. TLS-Fehler werden sichtbar angezeigt, und ein lokales Wave-Profil lässt sich nach Rückfrage aus der DiskStation entfernen.
- **Paket-Upgrade:** DSM findet die benötigten Upgrade-Hooks. Das erneute Setup als root funktioniert auch dann, wenn die Gruppe `wave` bereits existiert, und versucht auf einer DiskStation keinen Benutzer-Tray zu starten.

### Installation

- Die DSM-Anleitung beschreibt Installation und Upgrade ohne SSH über den Aufgabenplaner. Nach jedem SPK-Upgrade muss `/var/packages/wave/scripts/setup` einmal erneut als root ausgeführt werden.

### Technische Änderungen

- `8f2b723` korrigiert CGI-Eingabe, Fehleranzeige, lokales Profil-Entfernen, wiederholbares Setup und DSM-Upgrade-Hooks. Die Paketstruktur und der Hardwaretest auf der DS920+ sind in `docs/DSM.md` dokumentiert.

---

## ✅ Stable v0.16.0 (10.11.2026)

*Stabile Version – enthält alles aus v0.16.0-develop.1 bis v0.16.0-develop.6, dazu den Firewall-Hinweis bei `wave expose`.*

### Neue Funktionen (gegenüber v0.15.1)

- **`wave expose` nennt eine Firewall, die den Pier aussperrt:** Ein freigegebener Name funktionierte vom eigenen
  Gerät aus, aus dem Internet aber nicht, weil ufw (oder firewalld) die Verbindungen des Piers auf dem
  Wave-Interface verwirft. `wave expose` und `wave expose --list` sagen das jetzt unter Linux und nennen den Befehl
  zum Freigeben, z. B. `sudo ufw allow in on wave1 to any port 443 proto tcp`. Geöffnet wird nichts von selbst.
  Unter macOS und Windows wird noch nicht nachgesehen. *(neu)*
- **Getrennte Konten geführt verknüpfen:** Wer sich über einen Anbieter ohne bestätigte Adresse angemeldet hat und
  deshalb ein zweites Konto bekam, führt es über `/account/link` in drei Schritten mit dem bestehenden zusammen –
  Waves, Mitgliedschaften und Geräte gehen mit. Übersicht, `/account`, `/waves/new` und die Gerätefreigabe weisen
  darauf hin. *(seit develop.1, Hinweis seit develop.4)*
- **Wave-Auswahl auf der Startseite:** Bei mehreren Waves ein Dropdown statt aller Karten untereinander; die Auswahl
  steht in der Adresse und wird gemerkt. *(seit develop.1)*
- **Wave löschen, verlassen und abmelden leichter finden:** Abschnitt **Aufräumen** in der Wave-Karte und
  **Komplett abmelden** auf `/account`. *(seit develop.1)*
- **Tray-Fenster zeigt die Control-Server-Adresse** jeder Verbindung. *(seit develop.1)*
- **DNS-Provider-Seite übersichtlicher**, mit **Bearbeiten** und **Entfernen** für den eingerichteten Provider.
  *(seit develop.1)*
- **Wave anlegen:** Fehler stehen am Feld statt auf einer nackten Seite, und das Domain-Feld nennt das Format
  vorab. *(seit develop.1)*

### Fehlerbehebungen (gegenüber v0.15.1)

- **Eigene Domain als Wave-Domain:** Apex und `www` der Domain lösen wieder normal auf; an das Wave gehen nur noch
  die Namen, die es kennt. *(seit develop.6)*
- **Kopfzeile bei 360 px:** „?“-Link und „Abmelden“ liegen wieder ganz im Bild. *(seit develop.6)*

---

## 🔬 Development v0.16.0-develop.6 (10.11.2026)

### Fehlerbehebungen

- **Kopfzeile auf schmalen Schirmen:** Bei 360 px Breite liegen „?“-Link und „Abmelden“ wieder vollständig im Bild. Die E-Mail-Adresse wird dort zuerst gekürzt; Sprachumschalter, Link und Knopf behalten ihre Größe. Ab mittlerer Breite bleibt alles wie bisher.
- **Eigene Domain als Wave-Domain: Webseite und Apex bleiben erreichbar:** Bei einer Wave-Domain wie
  `rolenz-digital.de` schickt der Client nicht mehr die ganze Domain an das Wave, sondern nur noch die Namen, die das
  Wave kennt (Geräte, Dienste und Pier-Namen). `rolenz-digital.de` und `www.rolenz-digital.de` löst das System wieder
  wie vor der Wave-Installation auf. Die Namensliste wird mitgeführt, wenn ein Gerät oder Dienst dazukommt oder
  wegfällt; Einträge einer älteren Client-Version werden entfernt. Bei einer Wave-Domain unter `.internal` ändert sich
  nichts, dort funktioniert `ping laptop` weiter ohne Domain-Zusatz; bei einer eigenen Domain gibt es bewusst keinen
  Such-Zusatz mehr, Namen werden vollständig geschrieben.

---

## 🔬 Development v0.16.0-develop.5 (09.11.2026)

Keine Änderung für Anwender: Der Typecheck des Web-Builds prüft das Testverzeichnis nicht mehr mit.

---

## 🔬 Development v0.16.0-develop.4 (09.11.2026)

### Neue Funktionen

- **Hinweis auf ein getrenntes Konto bei Wave-Anlage und Gerätefreigabe:** Wer mit einem Konto angemeldet ist, das
  von einem bestehenden Konto getrennt geführt wird, sieht auf `/waves/new` und bei der Gerätefreigabe einen Hinweis
  mit dem Weg zur Verknüpfung über `/account/link`, statt dass ein Wave unbemerkt fehlt.

---

## 🔬 Development v0.16.0-develop.3 (09.11.2026)

Keine Änderung für Anwender: Die Probe-Tests `@t82` und `@t85` in `apps/e2e` sind entfernt.

---

## 🔬 Development v0.16.0-develop.2 (09.11.2026)

### Intern

- **Probe der roten Schleife:** Ein weiterer Oberflächentest (`apps/e2e`, Marke `@t85`) erwartet auf der Anmeldeseite
  einen Text, der noch nicht existiert. Er dient der Prüfung des Stufen-Ablaufs und ändert nichts am Verhalten der Anwendung.

---

## 🔬 Development v0.16.0-develop.1 (08.11.2026)

### Neue Funktionen

- **Oberflächentest für die Anmeldeseite:** Ein neuer automatischer Test (`apps/e2e`) prüft, dass `/login`
  lädt, ein Formular mit E-Mail- und Passwortfeld zeigt und eine Schaltfläche zum Anmelden hat. Die Anmeldung
  selbst und die Seite bleiben unverändert.
- **Tray-Fenster zeigt die Control-Server-Adresse jeder Verbindung:** Unter Wave-Name und Wave-IP steht in
  jeder Zeile von „Verbindungen“ jetzt die Adresse des Control-Servers, so wie sie für das Profil
  konfiguriert ist (mit Schema, Port und Pfad). Gleichnamige Waves und mehrere Server sind damit auseinanderzuhalten.
  Unter Linux (GTK) und macOS wird eine lange Adresse in der Mitte gekürzt und steht vollständig im Tooltip der
  Zeile; unter Windows, wo das Fenster selbst gemalt ist und keine Tooltips hat, wird sie am Ende gekürzt. Schalter und
  Wave-Name samt Wave-IP bleiben unverändert, das Fenster wird dadurch nicht breiter. Peer- und Dienstliste,
  Tray-Menü und IPC bleiben unberührt.
- **Getrennte Konten nach der OIDC-Anmeldung geführt verknüpfen:** Wer sich über einen Anbieter angemeldet hat,
  der die E-Mail-Adresse nicht bestätigt hat, bekam bisher ein eigenes Konto neben dem bestehenden – und blieb
  auch nach der späteren Bestätigung getrennt, ohne zu sehen, warum sein Wave fehlt. Jetzt zeigt die Übersicht
  (und `/account`) in diesem Fall, welches Konto aktiv ist und warum ein erwarteter Wave fehlen kann, und
  `/account/link` führt in drei Schritten zusammen: **1.** die Adresse beim Anbieter frisch bestätigen (er fragt
  erneut nach der Anmeldung), **2.** nachweisen, dass das bestehende Konto dir gehört (Passwort samt
  Zwei-Faktor-Code oder ein anderer Anmeldeweg dieses Kontos – das meldet dich dort nicht an), **3.** eine
  Seite nennt vorher mit Zahlen und Namen, was übergeht, und erst ein Klick auf **Konten zusammenführen**
  führt es aus. Anmeldungen, eigene Waves (Abrechnung bleibt am Wave), Mitgliedschaften und Geräte (bleiben
  verbunden, Namen und Adressen unverändert) gehen an das bestehende Konto; alle Sitzungen des getrennten Kontos
  enden, danach bist du als das bestehende Konto angemeldet. Die Anfrage gilt 10 Minuten, einmal und lässt sich
  abbrechen. **Unverändert:** eine gleiche, aber unbestätigte Adresse verknüpft nie von selbst. Deutsch und Englisch.
  Der Hinweis steht jetzt auch dort, wo ein getrenntes Konto nach der Anmeldung landet und sonst versehentlich
  einen weiteren Wave anlegt oder ein Gerät freigibt: auf **Wave anlegen** (`/waves/new`, auch wo Waves nur
  über ein Abo entstehen) und in der **Gerätefreigabe** (`/devices/choose` bzw. der Zwischenschritt über
  `/waves/new`), im Web wie auf den schlichten Seiten des Control-Servers ohne Frontend. Andere Konten sehen
  nichts davon; Formular und Freigabe bleiben benutzbar, es wird nichts blockiert oder verknüpft.
- **Wave löschen, verlassen und abmelden leichter finden:** In der Wave-Karte steht unter der Überschrift
  **Aufräumen** offen, was sonst eingeklappt war: **Wave löschen** (Eigentümer, weiter mit getipptem Namen)
  bzw. **Wave verlassen** (alle anderen), samt den Folgen im Klartext. Der Eigentümer liest dort, dass er nicht
  verlassen kann (eine Übertragung der Eigentümerschaft gibt es noch nicht). Neu auf `/account` (Anker
  `#abmelden`): **Komplett abmelden** erklärt Web-Abmeldung (nur die Browser-Sitzung), `wave logout` am Gerät und
  Wave verlassen. Im Header führt der Link „Wie melde ich mich komplett ab?“ dorthin. Deutsch und Englisch.
- **DNS-Provider-Seite übersichtlicher:** Ist für eine Wave ein Provider eingerichtet (auch „Manuell“),
  nennt `/waves/<id>/dns` ihn in einem eigenen Bereich mit Einrichtungsdatum und bietet daneben
  **Bearbeiten** und **Entfernen** an. Das Formular ist dann zunächst zu; **Bearbeiten** öffnet es mit dem
  aktuellen Provider, **Abbrechen** schließt es wieder. Ohne Provider bleibt alles wie bisher.
- **Wave anlegen: Fehler im Formular statt auf einer nackten Seite:** Eine ungültige Domain
  (z. B. `martins-synologie` ohne Punkt) oder ein ungültiger Name zeigt das Formular wieder,
  mit der Fehlermeldung direkt am Feld, dem erlaubten Format und einem Beispiel. Eingegebenes
  bleibt stehen. Das Domain-Feld nennt das Format auch vorab. Ein Suffix wird weiterhin nicht
  automatisch ergänzt, weil sonst eine Zone ohne öffentliches Zertifikat entstünde.
- **Wave anlegen: Formathinweis auch im Frontend:** Das Domain-Feld auf `/waves/new` nennt das erlaubte
  Format (mindestens zwei Labels, a–z, 0–9, Bindestrich) samt Beispiel schon vor dem Absenden, auf
  Deutsch und Englisch.
- **Wave-Auswahl auf der Startseite:** Wer mehrere Waves hat, sieht nicht mehr alle Karten
  untereinander, sondern wählt die Wave in einem Dropdown und sieht nur deren Karte. Die Auswahl
  steht in der Adresse (`/?wave=…`) und wird gemerkt; nach dem Anlegen oder Beitreten ist die neue
  Wave die gewählte.

---

## ✅ Stable v0.15.1 (07.11.2026)

### Sicherheit (gegenüber v0.15.0)

- **Pier und `wave expose` gehärtet** nach einer Durchsicht der ganzen Kette:
  - Der Wildcard-Record `*.pier.<domain>` verschwindet jetzt auf jedem Weg, auf dem
    der Pier-Knoten geht (Logout, Mitglied entfernt, Wave gelöscht), statt auf eine
    womöglich aufgegebene IP zu zeigen.
  - `deny-pier` räumt die Namen in derselben Transaktion ab; ein gleichzeitiger
    Claim kann den Entzug nicht mehr überleben.
  - Pier-Namen höchstens 63 Zeichen, kein Punycode (`xn--`).
  - Der Pier hat eine harte Frist für das ClientHello, parst erst, wenn es
    vollständig sein kann, begrenzt Verbindungen je Name und schließt ruhende
    Verbindungen.
  - `wave expose` verweigert einen Port, auf dem schon ein anderer Dienst lauscht,
    sowie Ziele auf Link-Local-Adressen (Cloud-Metadaten) und die Schleife über den
    eigenen Pier-Namen.
  - Das Manifest des Piers ohne ServiceAccount-Token, mit seccomp und
    schreibgeschütztem Dateisystem.

---

## ✅ Stable v0.15.0 (07.11.2026)

### Neue Funktionen (gegenüber v0.14.0)

- **DNS-Provider im Browser:** Eigentümer und Admins richten auf der neuen
  Seite „Zertifikate“ (`/waves/<id>/dns`) ein, wie ihr Wave die
  dns-01-Challenge beantwortet: Cloudflare, Hetzner, IONOS, INWX oder manuell.
  Die Zugangsdaten werden vor dem Speichern gegen die Zone geprüft, verschlüsselt
  abgelegt und nie wieder angezeigt; bisher ging das nur mit
  `admin.ts set-dns-provider` auf dem Server.

- **Pier: ein Name aus dem Wave im offenen Netz:** Ein Gerät kann einen Namen
  in der Pier-Zone des Waves (`app.pier.wave.example.com`) aus dem Internet
  erreichbar machen, ohne eingehenden Port, feste Adresse oder Portfreigabe im
  Router. Dafür gibt es das Image `wave-pier` (den Pier-Knoten): Er liest nur den Namen aus dem
  Verbindungsaufbau und reicht die Verbindung durch den Wave an das Gerät weiter.
  Er hält keinen Schlüssel und sieht keinen Klartext — die Verschlüsselung endet
  auf dem Gerät, mit dessen eigenem Zertifikat. Ein unbekannter Name oder ein
  Ziel, das nicht erreichbar ist, wird einfach getrennt, ohne Fehlerseite.
- **Zwei Schlösser für den Pier:** Der Betreiber erlaubt den Pier je Gerät
  (`admin.ts allow-pier` / `deny-pier`, Vorgabe ist aus), und erst danach kann
  dessen Besitzer einen Namen und einen Port freigeben. Wird die Erlaubnis
  zurückgenommen, gehen die Namen des Geräts mit. Die Geräteliste zeigt, welches
  Gerät den Pier nutzen darf und welches der Pier ist (`admin.ts set-pier`).
- **Ein DNS-Eintrag für die ganze Pier-Zone:** `admin.ts set-pier` schreibt
  einmal `*.pier.<domain>` (A und AAAA) auf die öffentliche Adresse des Piers,
  `clear-pier` löscht ihn wieder — bei Cloudflare, Hetzner, IONOS und INWX.
  Verwaltet der Wave seine Zone von Hand, nennt der Server den Eintrag als
  Aufforderung. Eine Freigabe schreibt danach nichts mehr ins DNS, und Pier-Namen
  kommen Geräten und Diensten nicht in die Quere. Das Label der Zone wählt der
  Betreiber mit `set-pier --label`, Vorgabe ist `pier`.
- **Pier-Namen lösen auch im Wave auf:** Innerhalb des Waves beantwortet der
  Resolver einen freigegebenen Namen mit der Wave-Adresse des Geräts — auf dem
  Desktop wie auf dem Telefon. Der Umweg über den Pier entfällt.
- **`wave expose`: einen lokalen Dienst ins Internet stellen:** `wave expose
  app http://localhost:3000` gibt `app.pier.wave.example.com` frei; der Dienst
  darf auf dem Gerät oder im LAN laufen (`http://` oder `https://`, mit Port).
  Der Dienst des Geräts beendet die Verschlüsselung selbst, mit dem Zertifikat
  des Geräts für den Namen, und reicht den Verkehr an den Dienst weiter — der
  Pier sieht keinen Klartext. `wave expose --list` zeigt die Namen und wie es um
  jeden steht, `--remove` nimmt einen heraus, `wave pier status` sagt, warum ein
  Name noch nicht geht (kein Zertifikat, Tunnel unten, Gerät offline). Vorher
  muss der Betreiber den Pier für das Gerät erlaubt haben; sonst nennt die
  Meldung `admin.ts allow-pier` als nächsten Schritt.
- **Zertifikat für die eigenen Pier-Namen:** Ein Gerät bekommt jetzt auch für die
  Namen ein Zertifikat, die es selbst freigegeben hat — nicht für den ganzen
  Wave, nicht für Namen anderer Geräte, und nur solange der Betreiber den Pier
  erlaubt. Nach dem Entfernen läuft ein schon ausgestelltes Zertifikat bis zu
  seinem Ablauf weiter.

### Änderungen

- **Domain wechseln, solange Namen im offenen Netz stehen:** `admin.ts
  set-domain` und das Webformular lehnen ab, solange der Wave Pier-Namen oder
  einen Pier hat, und nennen sie. Erst entfernen (`wave expose --remove`,
  `clear-pier`), dann umziehen.

---

## ✅ Stable v0.14.0 (05.11.2026)

### Neue Funktionen (gegenüber v0.13.0)

- **Besucherstatistik über die eigene Domain (Plausible):** Die Weboberfläche kann
  Plausible einbinden, ohne dass der Browser je einen fremden Server anspricht:
  Script und Ereignisse laufen über `/_plausible/` der eigenen Adresse. Es zählt
  nur, wo `NEXT_PUBLIC_PLAUSIBLE_DOMAIN` und `NEXT_PUBLIC_PLAUSIBLE_SRC` gesetzt
  sind (optional `NEXT_PUBLIC_PLAUSIBLE_API_HOST`); sonst wird nichts eingebunden
  und nichts gesendet. Es landen keine IDs, Einladungstoken, Gerätenamen oder
  Adressen in der Statistik: Pfade wie `/waves/<id>/invited` werden zu
  `/waves/:id/invited`, Query-String und Fragment entfallen, eigene Eigenschaften
  zu Ereignissen werden verworfen — auf dem Server, bevor etwas weitergeht.

---

## ✅ Stable v0.13.0 (28.10.2026)

*Enthält alles aus v0.13.0-develop.1 bis v0.13.0-develop.3.*

### Neue Funktionen (gegenüber v0.12.0)

- **Installationspaket für Synology DSM 7:** Zu jedem Release gibt es je ein
  Paket für Intel/AMD-Geräte (`x86_64`) und für ARM-Geräte (`armv8`), das sich
  im Paketzentrum per „Manuelle Installation“ einspielen lässt. Das Paket läuft
  unter einem eigenen Paketbenutzer, den DSM 7 akzeptiert; weil Pakete von
  Drittanbietern dort nicht selbst als root starten, braucht der Dienst einmalig
  `sudo /var/packages/wave/scripts/setup` (per SSH oder als Aufgabe im
  Aufgabenplaner von DSM, siehe `docs/DSM.md`). Danach läuft wave als Dienst und
  startet nach jedem Neustart von allein; die Konten, die `wave` bedienen
  dürfen, kommen in die DSM-Gruppe `wave`. Vor dem Entfernen des Pakets gehört
  `sudo /var/packages/wave/scripts/setup uninstall` ausgeführt. Auf einer echten
  Synology ist das noch nicht ausprobiert. *(seit develop.1)*
- **wave im Hauptmenü von DSM:** Auf einer Synology steht wave jetzt wie
  Tailscale im Hauptmenü. Die Seite zeigt die Waves der DiskStation mit
  Verbinden und Trennen, meldet sie bei einem weiteren Wave an (Adresse des
  Control-Servers eintragen, Freigabelink im Browser öffnen) und listet die
  Geräte samt ihren Diensten, die sich per Klick öffnen. Nur Administratoren
  der DiskStation sehen und benutzen sie. Wer den Dienst vor dieser Version
  eingerichtet hat, führt `sudo /var/packages/wave/scripts/setup` einmal neu aus,
  sonst darf die Seite nicht mit ihm sprechen — sie sagt das dann auch. Auf
  einer echten Synology ist das noch nicht ausprobiert. *(seit develop.3)*
- **`wave cert` legt Zertifikate direkt in den Zertifikatspeicher von DSM:**
  Auf einer Synology erscheint das Zertifikat ohne Kopieren und Importieren
  unter Systemsteuerung → Sicherheit → Zertifikat, und jede Erneuerung
  aktualisiert denselben Eintrag, statt einen neuen anzulegen. Einmalig wird
  das Zertifikat dort einem Dienst zugeordnet; die Dienste, die es nutzen,
  werden bei jeder Erneuerung neu geladen. `--no-dsm` schaltet das ab,
  `--dsm` erzwingt es. Auf allen anderen Systemen bleibt alles wie bisher.
  *(seit develop.1)*
- **`wave install --binary <Pfad>`:** Das Binary bleibt dort, wo es liegt,
  statt nach `/usr/local/bin/wave` kopiert zu werden. *(seit develop.1)*

### Fehlerbehebungen (gegenüber v0.12.0)

- **Rollenauswahl in der Mitgliederliste lesbar, auch auf sehr schmalen
  Displays:** Ist die Rolle änderbar, ist die Rolle-Spalte jetzt breit genug,
  dass der Rollenname in der Auswahl vollständig zu lesen ist; „Speichern“ steht
  daneben, die Spalten von Mitglieds- und Einladungszeilen bleiben ausgerichtet.
  Reicht bei 320 px der Platz nicht, steht „Speichern“ unter der Auswahl und ragt
  nicht mehr über die Zeile hinaus, die Seite lässt sich nicht mehr seitwärts
  schieben. Ab 375 px ändert sich nichts. *(seit develop.1, develop.2)*

---

## 🔬 Development v0.13.0-develop.3 (27.10.2026)

### Neue Funktionen

- **wave im Hauptmenü von DSM:** Auf einer Synology steht wave jetzt wie
  Tailscale im Hauptmenü. Die Seite zeigt die Waves der DiskStation mit
  Verbinden und Trennen, meldet sie bei einem weiteren Wave an (Adresse des
  Control-Servers eintragen, Freigabelink im Browser öffnen) und listet die
  Geräte samt ihren Diensten, die sich per Klick öffnen. Nur Administratoren
  der DiskStation sehen und benutzen sie. Wer den Dienst vor dieser Version
  eingerichtet hat, führt `sudo /var/packages/wave/scripts/setup` einmal neu aus,
  sonst darf die Seite nicht mit ihm sprechen — sie sagt das dann auch. Auf
  einer echten Synology ist das noch nicht ausprobiert.
- **Einrichten ohne SSH:** `docs/DSM.md` beschreibt, wie der einmalige
  Root-Schritt als Aufgabe im Aufgabenplaner von DSM läuft statt per SSH.

---

## 🔬 Development v0.13.0-develop.2 (27.10.2026)

### Fehlerbehebungen

- **Synology-Paket lässt sich auf DSM 7 installieren:** Das Paket verlangte
  Root-Rechte, und DSM 7 lehnte es bei „Manuelle Installation“ mit „… kann nicht
  installiert werden, da es mit Root-Rechten ausgeführt wird“ ab. Es läuft jetzt
  unter einem eigenen Paketbenutzer, den DSM akzeptiert. Den Dienst, der root
  braucht, richtet man nach der Installation einmal per SSH ein:
  `sudo /var/packages/wave/scripts/setup`. Danach läuft er als Dienst und startet
  nach jedem Neustart von allein; die Konten, die `wave` bedienen dürfen, kommen
  in die DSM-Gruppe `wave`. Das Paketzentrum zeigt das Paket auch vor diesem
  Schritt nicht als abgestürzt. Vor dem Entfernen des Pakets gehört
  `sudo /var/packages/wave/scripts/setup uninstall` ausgeführt. Anleitung in
  `docs/DSM.md` und in den Release-Hinweisen; auf einer echten Synology ist das
  noch nicht ausprobiert.
- **Rollenauswahl auf sehr schmalen Displays (320 px):** „Speichern“ ragte neben der
  Rollenauswahl über die Zeile hinaus, die Seite ließ sich seitwärts schieben. Reicht
  der Platz nicht, steht „Speichern“ jetzt unter der Auswahl; der Rollenname bleibt
  vollständig lesbar. Ab 375 px ändert sich nichts.

---

## 🔬 Development v0.13.0-develop.1 (27.10.2026)

### Neue Funktionen

- **Installationspaket für Synology DSM 7:** Zu jedem Release gibt es je ein
  Paket für Intel/AMD-Geräte (`x86_64`) und für ARM-Geräte (`armv8`), das sich
  im Paketzentrum per „Manuelle Installation“ einspielen lässt. Auf DSM 7
  starten Pakete von Drittanbietern nicht selbst als root, deshalb braucht der
  Start einmalig einen Befehl per SSH; die Anleitung steht in den
  Release-Hinweisen und in `docs/DSM.md`. Danach läuft wave als Dienst und
  startet nach jedem Neustart von allein.
- **`wave cert` legt Zertifikate direkt in den Zertifikatspeicher von DSM:**
  Auf einer Synology erscheint das Zertifikat ohne Kopieren und Importieren
  unter Systemsteuerung → Sicherheit → Zertifikat, und jede Erneuerung
  aktualisiert denselben Eintrag, statt einen neuen anzulegen. Einmalig wird
  das Zertifikat dort einem Dienst zugeordnet; die Dienste, die es nutzen,
  werden bei jeder Erneuerung neu geladen. `--no-dsm` schaltet das ab,
  `--dsm` erzwingt es. Auf allen anderen Systemen bleibt alles wie bisher.
- **`wave install --binary <Pfad>`:** Das Binary bleibt dort, wo es liegt,
  statt nach `/usr/local/bin/wave` kopiert zu werden.

### Fehlerbehebungen

- **Rollenauswahl in der Mitgliederliste lesbar:** Ist die Rolle änderbar, ist die
  Rolle-Spalte jetzt breit genug, dass der Rollenname in der Auswahl vollständig
  zu lesen ist; „Speichern“ steht daneben. Die Spalten von Mitglieds- und
  Einladungszeilen bleiben ausgerichtet, auch auf schmalen Displays.

---

## ✅ Stable v0.12.0 (24.10.2026)

*Enthält alles aus v0.12.0-develop.1 bis v0.12.0-develop.2.*

### Neue Funktionen (gegenüber v0.11.0)

- **Administratoren stufen andere Administratoren herab:** Die Rollenauswahl
  „Mitglied“/„Administrator“ steht für Eigentümer und Administratoren jetzt bei
  jedem anderen Mitglied außer dem Eigentümer. Bisher durfte nur der Eigentümer
  einen Administrator herabstufen. Andere Administratoren aus dem Wave
  entfernen darf weiterhin nur der Eigentümer. *(seit develop.1)*
- **`wave-admin create-wave <email> <name> [domain]`:** Der Betreiber legt
  einen Wave für ein bestehendes Konto ausdrücklich von der Shell aus an, auf
  jedem Server. Ohne Domain gibt es den Platzhalter `<name>.wave.internal`.
  Ein so angelegter Wave hat kein Abo, also keine Platzgrenze und keine Pause.

### Fehlerbehebungen (gegenüber v0.11.0)

- **Auf einem Server mit Abrechnung legt niemand mehr selbst einen Wave an:**
  Bisher konnte dort jedes angemeldete Konto ohne Abo einen eigenen Wave
  aufmachen, auch wer gerade von einem gebuchten Platz entfernt worden war.
  Ein Wave entsteht dort jetzt nur noch über ein Abo oder durch den Betreiber.
  Die Seite „Wave anlegen“ erklärt das, statt ein Formular zu zeigen, und die
  Übersicht bietet den Knopf nicht mehr an. `wave-admin set-password` legt dort
  keinen Wave mehr nebenbei an. Auf einem selbst betriebenen Server ändert sich
  nichts.

---

## 🔬 Development v0.12.0-develop.2 (23.10.2026)

*Keine Code-Änderung gegenüber v0.12.0-develop.1.* Erneuter Build, weil das
web-Image von v0.12.0-develop.1 nicht gebaut wurde und dieses Release deshalb
nicht fertig geworden ist.

---

## 🔬 Development v0.12.0-develop.1 (23.10.2026)

### Neue Funktionen

- **Administratoren stufen andere Administratoren in der Mitgliederliste
  herab:** Die Rollenauswahl „Mitglied“/„Administrator“ erscheint jetzt für
  Eigentümer und Administratoren bei jedem anderen Mitglied außer dem
  Eigentümer, auch bei Administratoren. Bisher durfte das nur der Eigentümer.
  Die eigene Rolle und die des Eigentümers bleiben unverändert, reine Mitglieder
  sehen keine Auswahl, und die Änderung steht weiter im Audit-Log
  (`member.role`). Andere Administratoren aus dem Wave entfernen darf weiterhin
  nur der Eigentümer.

---

## ✅ Stable v0.11.0 (22.10.2026)

*Enthält alles aus v0.11.0-develop.1 bis v0.11.0-develop.3.*

### Neue Funktionen (gegenüber v0.10.0)

- **Admins und Eigentümer ändern Rollen in der Mitgliederliste:** Bei jedem
  Mitglied, dessen Rolle man ändern darf, steht jetzt eine Auswahl
  „Mitglied“/„Administrator“ mit „Speichern“. Der Eigentümer stellt jedes andere
  Mitglied um, ein Administrator befördert Mitglieder zu Administratoren; einen
  anderen Administrator herabstufen darf nur der Eigentümer. Die Rolle des
  Eigentümers und die eigene Rolle bleiben unverändert. Die neue Rolle gilt
  sofort auch für Regeln mit `role:` in der Zugriffsrichtlinie, und die Änderung
  steht im Audit-Log (`member.role`). *(seit develop.3)*

### Fehlerbehebungen (gegenüber v0.10.0)

- **Der Client bricht beim Verbinden nicht mehr ab, wenn der Control-Server
  nicht erreichbar ist:** Ist der Server beim Start oder bei `wave login`/
  `wave up` nicht erreichbar (Verbindung verweigert, Zeitüberschreitung, Netz
  nicht da, Server startet gerade neu) oder meldet das Betriebssystem beim
  Auflösen des Servernamens `getaddrinfo ETIMEOUT`, versucht der Client es mit
  wachsenden Pausen (0,5 bis 30 Sekunden) so lange erneut, bis die Verbindung
  steht oder du abbrichst. Das gilt für `wave up`, `wave login` und den Dienst
  sowie für die iOS- und die Android-App. Im Terminal steht dabei, warum und
  wann der nächste Versuch kommt; der Dienst zeigt „wartet auf den
  Control-Server“ statt „fehlgeschlagen“, und `wave down` beendet das Warten.
  Eine falsche Adresse, eine Ablehnung des Servers, Zertifikatsfehler und bei
  einem eben eingegebenen Login ein unbekannter Servername werden weiter sofort
  gemeldet. In den Apps gibt es das Abbrechen jetzt auch, solange noch
  verbunden wird. *(seit develop.1, DNS-Timeout seit develop.2)*

---

## 🔬 Development v0.11.0-develop.3 (22.10.2026)

### Neue Funktionen

- **Admins und Eigentümer ändern Rollen in der Mitgliederliste:** Bei jedem
  Mitglied, dessen Rolle man ändern darf, steht jetzt eine Auswahl
  „Mitglied“/„Administrator“ mit „Speichern“. Der Eigentümer stellt jedes andere
  Mitglied um, ein Administrator befördert Mitglieder zu Administratoren; einen
  anderen Administrator herabstufen darf nur der Eigentümer. Die Rolle des
  Eigentümers und die eigene Rolle bleiben unverändert. Die neue Rolle gilt
  sofort auch für Regeln mit `role:` in der Zugriffsrichtlinie, und die Änderung
  steht im Audit-Log (`member.role`).

---

## 🔬 Development v0.11.0-develop.2 (20.10.2026)

### Fehlerbehebungen

- **Ein DNS-Timeout beim Verbinden bricht den Client nicht mehr ab:** Meldet
  das Betriebssystem beim Auflösen des Servernamens `getaddrinfo ETIMEOUT`
  (oder antwortet der Namensserver nicht, lehnt ab oder fällt aus), wartet der
  Client jetzt mit wachsenden Pausen und versucht es erneut, bis die Verbindung
  steht. Das gilt auch für ein Gerät, das sich noch nie angemeldet hat, und für
  den Linux-Dienst beim Start, der auf „wartet auf den Control-Server“ bleibt,
  statt „fehlgeschlagen“ zu zeigen. Ein unbekannter Servername bei einer eben
  eingegebenen Adresse und Zertifikatsfehler werden weiter sofort gemeldet. Die
  iOS- und die Android-App verhalten sich bei einem DNS-Timeout genauso.

---

## 🔬 Development v0.11.0-develop.1 (20.10.2026)

### Fehlerbehebungen

- **Beim ersten Verbinden wartet der Client auf den Control-Server, statt
  abzubrechen:** Ist der Server beim Start oder bei `wave login`/`wave up`
  nicht erreichbar (Verbindung verweigert, Zeitüberschreitung, Netz nicht da,
  Server startet gerade neu), versucht der Client es mit wachsenden Pausen
  (0,5 bis 30 Sekunden) so lange erneut, bis die Verbindung steht oder du
  abbrichst. Das gilt für `wave up`, `wave login` und den Dienst sowie für die
  iOS- und die Android-App. Im Terminal steht dabei, warum und wann der nächste
  Versuch kommt; der Dienst zeigt „wartet auf den Control-Server“ statt
  „fehlgeschlagen“, und `wave down` beendet das Warten. Eine falsche Adresse,
  eine Ablehnung des Servers und Zertifikatsfehler werden weiter sofort
  gemeldet. Bei einem Login, den du gerade eingegeben hast, gilt ein
  unbekannter Servername ebenfalls weiter sofort als Fehler. In den Apps gibt
  es das Abbrechen jetzt auch, solange noch verbunden wird.

---

## ✅ Stable v0.10.0 (13.10.2026)

*Enthält alles aus v0.10.0-develop.1.*

### Neue Funktionen (gegenüber v0.9.0)

- **Waves verkaufen, Teil Control-Server:** Eine Verwaltungs-API unter
  `/api/billing/*`, über die wave-mesh.org nach einer Zahlung mit Stripe einen
  Wave anlegt, ihn bei ausbleibender Zahlung pausiert und nach einer Kündigung
  nach einer Frist löscht. Ein pausierter Wave behält alle Daten, nur sehen
  sich seine Geräte nicht mehr. Ein bezahlter Wave nimmt höchstens so viele
  Personen auf, wie gebucht sind. Der neue Eigentümer legt sein Passwort über
  einen Link fest, den die Seite ihm schickt. Ohne `WAVE_BILLING_TOKEN` gibt es
  nichts davon; selbst betriebene Server ändern sich nicht.
  - Ein bezahlter Wave gehört nur einem bestätigten Konto oder einem
    Platzhalter, nie einem unbestätigten Konto mit fremder Anmeldung. Meldet
    sich der Eigentümer mit Google an, bevor er den Link nutzt, übernimmt diese
    Anmeldung den Platzhalter, statt ein zweites Konto ohne Wave anzulegen.
  - Ein gekündigter Wave bleibt gekündigt, auch wenn ein veraltetes Ereignis
    später „aktiv“ meldet, und ein gebuchter Wave lässt sich nicht von Hand
    löschen, solange sein Abo läuft.
  - Ein pausierter Wave sagt auf seiner Karte, warum die Geräte niemanden
    sehen, und bekommt keine Zertifikate, auch keines, das vor der Pause
    bestellt war. Ein beendetes Abo nennt das Datum der Löschung.
  - Hat sich der Eigentümer schon mit Google angemeldet, bevor er den Link aus
    der Mail nutzt, zieht der bezahlte Wave in dieses Konto um, statt dass der
    Link verfällt. *(neu in diesem Release)*

### Fehlerbehebungen (gegenüber v0.9.0)

- **Ein Telefon auf Mobilfunk weckt seinen Wave nicht mehr bei jedem
  Aufwachen.** Hinter dem NAT des Mobilfunkanbieters bekam es nach jedem
  Schlaf einen neuen Port und veröffentlichte ihn sofort — jedes Mal eine
  neue Netzkarte für alle Geräte im Wave, 73-mal in 18 Stunden. Ein neuer
  Port geht jetzt erst hinaus, wenn er sich über eine halbe Minute hält.
  Gilt für die Apps, den Desktop-Client und den Connector. *(seit develop.1)*
- **Der Control-Server trennt schlafende Telefone nicht mehr jede Minute**
  (Deployment `deployment/server/overlays/prod`): der Proxy davor lässt eine
  stille Verbindung jetzt eine Stunde offen statt 60 Sekunden. Wer einen
  eigenen nginx-Ingress vor `/v1/control` betreibt, setzt
  `proxy-read-timeout` und `proxy-send-timeout` ebenso. *(seit develop.1)*

---

## 🔬 Development v0.10.0-develop.1 (13.10.2026)

### Fehlerbehebungen

- **Ein Telefon auf Mobilfunk weckt seinen Wave nicht mehr bei jedem
  Aufwachen.** Hinter dem NAT des Mobilfunkanbieters bekam es nach jedem
  Schlaf einen neuen Port und veröffentlichte ihn sofort — jedes Mal eine
  neue Netzkarte für alle Geräte im Wave, 73-mal in 18 Stunden. Ein neuer
  Port geht jetzt erst hinaus, wenn er sich über eine halbe Minute hält.
  Gilt für die Apps, den Desktop-Client und den Connector.
- **Der Control-Server trennt schlafende Telefone nicht mehr jede Minute**
  (Deployment `deployment/server/overlays/prod`): der Proxy davor lässt eine
  stille Verbindung jetzt eine Stunde offen statt 60 Sekunden. Wer einen
  eigenen nginx-Ingress vor `/v1/control` betreibt, setzt
  `proxy-read-timeout` und `proxy-send-timeout` ebenso.

---

## ✅ Stable v0.9.0 (11.10.2026)

*Enthält alles aus v0.9.0-develop.1 bis v0.9.0-develop.3.*

### Neue Funktionen (gegenüber v0.8.0)

- **Die Android-App sieht aus und verhält sich wie die iPhone-App**: dieselben
  Abschnitte und Texte, Anmelden ohne vorheriges Verbinden, Freigabe im
  Browser, Waves pausieren, prüfen und verlassen, Protokoll teilen, Beitritt
  per QR-Code und „Automatisch verbinden“ nach einem Neustart. *(seit develop.3)*
- **Aus dem Cluster in den Wave: der Connector beantwortet die Namen selbst.**
  Ein Dienst, der im Wave dazukommt, ist nach Sekunden auflösbar; der Eintrag
  in CoreDNS muss nie mehr angefasst werden. Wer die Egress-Komponente schon
  nutzt, stellt ihn einmal um (siehe `coredns.example.yaml`). *(seit develop.1)*

### Fehlerbehebungen (gegenüber v0.8.0)

- **Die iPhone-App hält das Telefon nicht mehr ständig wach** — es wachte Tag
  und Nacht alle fünf bis sechs Sekunden auf, jetzt etwa zehnmal seltener.
  *(seit develop.2)*
- **Ein Connector im Cluster schiebt dem Wave nicht mehr jede Minute eine neue
  Netzkarte zu**, die jedes Telefon weckte. *(seit develop.2)*
- **Die Android-App stürzte nach der Freigabe nicht mehr ab**, behält nach dem
  Verlassen des letzten Waves ihre Namensauflösung, steht nach dem Verbinden
  nicht mehr eine halbe Minute still und zeigt Fehler beim Anmelden an.
  *(seit develop.3)*
- **Der Update-Dialog unter macOS zeigt Umlaute richtig** — statt „verf√ºgbar“
  steht dort wieder „verfügbar“. *(neu in diesem Release)*
- **Neue Karten im Zugriffsgraphen landen an einem freien Platz** statt unter
  einer bestehenden. *(seit develop.1)*

---

## 🔬 Development v0.9.0-develop.3 (11.10.2026)

### Neue Funktionen

- **Die Android-App sieht aus und verhält sich wie die iPhone-App.** Dieselben
  Abschnitte und Texte, auf Deutsch und Englisch, hell und dunkel. Anmelden
  startet den Tunnel von selbst, die Freigabeseite öffnet sich im Browser und
  verschwindet nach der Freigabe wieder. Jeder Wave lässt sich pausieren,
  prüfen („Verbindung prüfen“) und mit Rückfrage verlassen; Dienste öffnen sich
  mit einem Tippen, Namen und Adressen lassen sich kopieren. Dazu ein eigener
  Gerätename, ein teilbares Protokoll, Beitritt per QR-Code und „Automatisch
  verbinden“, das den Tunnel nach einem Neustart zurückbringt.

### Fehlerbehebungen

- **Die Android-App stürzte direkt nach der Freigabe ab**, sobald sie die erste
  Netzkarte übernahm.
- **Nach dem Verlassen des letzten Waves löste das Android-Telefon keine Namen
  mehr auf.**
- **Nach jedem Verbinden stand der Tunnel unter Android eine halbe Minute**, weil
  er beim Start den Port wechselte.
- **Fehler beim Anmelden blieben unter Android unsichtbar**, und „Anmelden“
  ohne vorheriges „Verbinden“ tat nichts.

---

## 🔬 Development v0.9.0-develop.2 (11.10.2026)

### Fehlerbehebungen

- **Die iPhone-App hält das Telefon nicht mehr ständig wach.** Nach jedem
  Aufwachen fragte der Tunnel seine Server, ob die Verbindungen noch stehen —
  und die Antworten weckten das Telefon gleich wieder. So wachte es Tag und
  Nacht alle fünf bis sechs Sekunden auf. Jetzt fragt es höchstens einmal pro
  Minute; im ersten Protokoll danach wachte es etwa zehnmal seltener auf.
- **Weniger Unruhe im ganzen Wave durch einen Connector im Cluster.** Ein
  Connector hinter dem NAT eines Kubernetes-Clusters meldete jede Minute eine
  neue Adresse, die niemand je erreicht hat, und jede Meldung schob allen
  Geräten im Wave eine neue Netzkarte zu — jedes Telefon wurde davon geweckt.
  Eine solche Adresse wird erst gemeldet, wenn sie sich bestätigt; bei einem
  NAT, das jedes Mal eine neue vergibt, bleibt es ruhig.

---

## 🔬 Development v0.9.0-develop.1 (11.10.2026)

### Neue Funktionen

- **Aus dem Cluster in den Wave: der Connector beantwortet die Namen selbst.**
  Ein Pod, der einen Namen im Wave aufruft, bekommt ihn jetzt vom Connector
  aufgelöst, der die Netzkarte kennt — ein Dienst, der im Wave dazukommt, ist
  nach Sekunden auflösbar, und ein Name, den es nicht gibt, ist sofort „gibt es
  nicht“ statt einer Adresse, an der die Verbindung erst abgewiesen wird. Der
  Eintrag in CoreDNS ist dafür ein einfaches `forward` auf eine feste Adresse
  und muss nie mehr angefasst werden. Wer die Egress-Komponente schon nutzt,
  stellt den CoreDNS-Eintrag einmal um (siehe `coredns.example.yaml`).

### Fehlerbehebungen

- **Neue Karten im Zugriffsgraphen lagen unter alten.** Wer einmal eine Karte
  verschoben hatte, bekam eine später hinzugefügte Karte (etwa „alle Dienste“)
  genau unter eine bestehende gelegt. Neue Karten rücken jetzt an einen freien
  Platz.

---

## ✅ Stable v0.8.0 (09.10.2026)

*Enthält alles aus v0.8.0-insiders.1 und v0.8.0-develop.1 bis v0.8.0-develop.3.*

### Neue Funktionen (gegenüber v0.7.0)

- **Die Telefon-Apps für iPhone, iPad und Android.** Ein Telefon ist in
  mehreren Waves zugleich, mit direktem Weg und Relay als Rückfall; jeder Wave
  hat seinen eigenen Schalter, verbindet sich nach Neustart und Netzwechsel von
  selbst wieder und sagt, was mit ihm nicht stimmt, statt nur „nicht
  verbunden“. Dazu ein eigener Gerätename, ein teilbares Protokoll, „Verbindung
  prüfen“ je Wave und Dienste, die sich mit einem Tippen öffnen. Die App nimmt
  keinem anderen VPN ungefragt den Platz weg. *(seit develop.2)*
- **Telefon per QR-Code hinzufügen:** „Telefon hinzufügen“ in der
  Weboberfläche zeigt einen Code, die Kamera öffnet die App mit dem Server
  schon eingetragen. *(seit develop.3)*
- **Mehrere Waves am selben Server**, etwa für getrennte Projekte: auf dem
  Desktop mit `wave login <url> --new-wave`, in der App mit „Weiteren Wave an
  diesem Server hinzufügen“. *(seit develop.2)*
- **In der Weboberfläche** erscheinen Telefone als iOS bzw. Android mit ihrer
  Version, Geräte lassen sich umbenennen, und Mitglieder können einen Wave
  selbst verlassen. *(seit develop.2)*
- **`svc:*` in den Zugriffsregeln** gibt alle Dienste im Wave frei, auch
  künftige, aber kein Gerät. *(seit develop.1)*
- **Apple-signierte und notarisierte macOS-Clients** für Intel und Apple
  Silicon. *(seit insiders.1)*

### Fehlerbehebungen (gegenüber v0.7.0)

- **Weniger Akkuverbrauch auf dem Telefon.** Weder das Telefon noch die
  Desktops im Wave messen ruhende Geräte ständig neu oder schicken Keepalives;
  ruhende Geräte stehen überall als „ruht“. Der Server schickt keine neue
  Netzkarte mehr, wenn sich nichts geändert hat. Beim ersten Paket nach einer
  Pause geht die Verbindung kurz über das Relay, bis der direkte Weg wieder
  steht — ein Server ohne Relay findet zwischen zwei Geräten hinter NAT keinen
  direkten Weg mehr. *(seit develop.2 und develop.3)*
- **Ein neues Gerät im Wave riss bestehende Verbindungen nicht mehr ab**: Der
  Desktop-Client wechselt seinen Port nur noch, wenn gar kein Peer erreichbar
  ist. *(seit develop.3)*
- **Ein Connector, der nichts mehr trägt, wird neu gestartet**, statt online
  auszusehen und keinen Dienst mehr erreichbar zu machen. *(seit develop.3)*
- Der Connector meldet seine echte Version statt `v0.0.0-dev`.
  *(seit develop.1)*

> Geräte auf `develop`, die zwischendurch v0.8.0-insiders.1 installiert hatten,
> bekamen keine Develop-Builds mehr angeboten: `0.8.0-develop.N` gilt nach
> Semver als älter als `0.8.0-insiders.1`. Mit v0.8.0 sind alle Kanäle wieder
> auf demselben Stand.

---

## 🔬 Development v0.8.0-develop.3 (09.10.2026)

### Neue Funktionen

- **„Verbindung prüfen“ in der iPhone-App:** pro Wave eine Seite, die in
  Sätzen sagt, was geht und was nicht — Tunnel, Control-Server, Relay,
  Namensauflösung, jedes Gerät (erreichbar, ruht, offline, nie erreicht) —
  und zu jedem Dienst eine echte Verbindung durch den Tunnel aufbaut.
- **Telefon per QR-Code hinzufügen:** In der Weboberfläche zeigt „Telefon
  hinzufügen“ bei jedem Wave einen Code. Die iPhone-Kamera öffnet damit die
  App mit dem Server schon eingetragen; die App fragt, bevor sie verbindet,
  und freigegeben wird wie immer im Browser.
- **Die iPhone-App schreibt ins Protokoll, was iOS über sie misst:** einmal
  am Tag CPU-Zeit, Daten über Mobilfunk und WLAN und die Zeit im Hintergrund,
  getrennt für App und Tunnel, und warum ein Lauf endete, wenn er abstürzte,
  hing oder zu viel CPU brauchte.
- **TestFlight per Knopfdruck, erst nach allen Tests:** Vor dem Upload laufen
  Unit-Tests, Go-Kern, die End-to-End-Tests des Telefon-Kerns gegen echte
  Server und die iOS-Tests im Simulator; ein roter hält den Build auf.
- **TestFlight per Knopfdruck:** Der Workflow „TestFlight“ baut die iPhone-App
  aus dem gewählten Stand, signiert sie und lädt sie hoch — gestartet von Hand
  in GitHub, auch aus der GitHub-App auf dem Telefon. Die Build-Nummer ist die
  nächste freie in App Store Connect, die Schlüssel kommen aus 1Password.
- **Der Status des Telefons kennt je Gerät die Byte-Zähler von WireGuard
  selbst** — damit lässt sich sehen, ob über eine Verbindung wirklich etwas
  läuft, statt es aus dem Pfad zu schließen.

### Fehlerbehebungen

- **Die Telefone kommen endlich zur Ruhe.** Das Telefon selbst sendete schon
  nichts mehr an ruhige Geräte, aber jeder Laptop und jeder Server im Wave
  maß alle drei Sekunden jeden Weg zum Telefon und schickte alle 25 Sekunden
  ein Keepalive — und weckte damit das Mobilfunkmodem immer wieder. Jetzt
  verhalten sich auch die Desktop-Clients so wie das Telefon: Gemessen wird nur
  ein Gerät, mit dem gerade gesprochen wird, Keepalives gibt es nicht mehr, und
  `wave status` sowie das Tray zeigen ruhende Geräte als „ruht“. Wirksam wird
  das, sobald die Desktops diese Version haben. Beim ersten Paket nach einer
  Pause geht die Verbindung kurz über das Relay, bis der direkte Weg wieder
  steht — ein Server ohne Relay findet zwischen zwei Geräten hinter NAT keinen
  direkten Weg mehr.
- **Mit zwei Waves auf dem iPhone ging der zweite nicht:** Jeder Dienst im
  ersten Wave antwortete, im zweiten nichts, bis der erste pausiert wurde. iOS
  schickte alles mit der Adresse des ersten Waves los. Der Tunnel setzt jetzt
  selbst die richtige Absenderadresse je Wave.
- **Ein neues Gerät im Wave riss bestehende Verbindungen ab.** Der
  Desktop-Client wechselte seinen UDP-Port, sobald irgendein Peer noch keinen
  Weg hatte — und das hat jedes Gerät, das gerade beitritt. Telefone, die
  ruhige Geräte seit dem Akku-Fix nicht mehr ständig anpingen, brauchten dann
  über zehn Sekunden, um den neuen Port zu finden. Gewechselt wird jetzt nur
  noch, wenn gar kein Peer mehr erreichbar ist.
- „Noch nicht erreicht“ stand auch bei Geräten, die nur ruhen: Seit das
  Telefon ruhige Geräte nicht mehr anpingt, gibt es mit ihnen keinen
  Handshake, und das ist kein Fehler.
- **Der Server schickte ständig neue Netzkarten an alle Geräte**, in einem Wave
  mit einem Dutzend Geräten etwa alle acht Sekunden: Jedes Gerät, das seine
  Adressen neu meldete, löste eine aus, auch wenn sich nichts geändert hatte.
  Das weckte jedes Telefon und kostete Akku. Gleiche Adressen ändern jetzt
  nichts mehr.
- **Ein Connector, der nichts mehr trägt, wird neu gestartet.** Er konnte am
  Steuerkanal hängen, beim Server als online gelten und trotzdem keinen
  einzigen Dienst mehr erreichbar machen. Eine Liveness-Probe fragt jetzt den
  Daemon: Tunnel oben, Relay verbunden, und mit mindestens einem Peer ein
  Handshake in den letzten zehn Minuten.

---

## 🔬 Development v0.8.0-develop.2 (08.10.2026)

### Neue Funktionen

- **Die Telefon-Apps sind bereit für App Store und Google Play.** Sie heißen
  jetzt wave-mesh, tragen das Zeichen als App-Icon und Petrol als Akzent und
  zeigen vor der ersten Verbindung einmal, was mit Daten geschieht: kein Server
  von Moellenbeck Digital im Weg, keine Analyse, keine Werbung. Die iOS-App
  läuft auf iPhone und iPad ab iOS 17, die Android-App ab Android 10 und zielt
  auf API 36, wie Google Play es verlangt.
- **Die iPhone-App verbindet sich von selbst wieder** nach Neustart und
  Netzwechsel, bis man ausdrücklich trennt.
- **Jeder Wave hat seinen eigenen Schalter**, wie im Tray: pausieren, ohne ihn
  zu verlassen, und ohne neue Bestätigung wieder einschalten.
- **Ein eigener Gerätename** statt „iPhone“; die App zeigt vorher, wie das Gerät
  im Wave heißen wird („Möllenbeck“ wird zu `moellenbeck`, nicht `m-llenbeck`).
- Eine wartende Anmeldung lässt sich **abbrechen**, „Wave verlassen“ fragt nach,
  und Namen und Adressen der Geräte lassen sich kopieren.
- Die iPhone-App hat ein **Protokoll** (teilbar), in dem steht, was Tunnel und
  App getan haben.
- **Aus der App in die Weboberfläche**, und Dienste öffnen sich mit einem
  Tippen. Ein Wave sagt, was mit ihm nicht stimmt — vom Server entfernt (mit
  „Erneut anmelden“), abgelehnte Netzkarte, nicht hochgekommen — statt nur
  „nicht verbunden“; bei jedem Gerät steht der letzte Handshake.
- **Neben Tailscale:** iOS lässt nur ein VPN zu. Die App nimmt beim ersten
  Öffnen keinem anderen den Platz weg, fragt, bevor sie einen anderen VPN
  verdrängt, und „Automatisch verbinden“ lässt sich ausschalten.
- Die Bestätigungsseite teilt die Anmeldung mit Safari: wer im Control-Server
  angemeldet ist, muss sich nicht jedes Mal neu anmelden.
- In der Weboberfläche: Telefone erscheinen als iOS bzw. Android mit ihrer
  Version, Geräte lassen sich umbenennen, und Mitglieder können einen Wave
  selbst verlassen.
- **Die iPhone-App sagt pro Wave, ob ein Relay da ist:** „Relay verbunden“,
  „Relay nicht verbunden“ oder „Dieser Server bietet kein Relay an“ — ohne
  Relay bleiben Geräte, die das Telefon nicht direkt erreicht, etwa ein
  Connector in einem Cluster, unerreichbar. Ein Gerät, das der Server online
  nennt, mit dem aber noch nie ein Handshake zustande kam, steht als „Noch
  nicht erreicht“ da.
- **Das Protokoll der Telefon-Apps sagt, was mit DNS los ist:** eine Zeile
  pro Wave mit Zone, eigener Adresse, Resolver und der Zahl der Geräte und
  Dienste, und eine Zeile, wenn ein Name gefragt wurde, den die Netzkarte
  nicht kennt („dns: grafana.… is not in the netmap of …"), je Name höchstens
  einmal pro Minute.
- **Mehrere Waves am selben Server**, für getrennte Projekte oder Firmen auf
  einem Control-Server: auf dem Desktop mit `wave login <url> --new-wave`, in
  der iPhone-App mit „Weiteren Wave an diesem Server hinzufügen". Jeder ist
  eine eigene Anmeldung mit eigenen Schlüsseln und Adressen, heißt nach seiner
  DNS-Zone (`wave down project-b.wave.internal`) und lässt sich einzeln
  pausieren und verlassen; die Geräte des einen sehen die des anderen nicht.

### Fehlerbehebungen

- **Die Telefon-Apps verbrauchen deutlich weniger Akku.** Der Tunnel schickte
  ständig Pakete, auch wenn gar nichts darüber lief: alle drei Sekunden eine
  Messung an jedes Gerät im Wave und alle 25 Sekunden ein Keepalive. Damit kam
  das Mobilfunkmodem nie zur Ruhe. Jetzt misst das Telefon nur noch Geräte,
  mit denen es gerade spricht; die anderen stehen in der App als „ruht“. Auch
  das Aufwachen des iPhones baut nicht mehr jedes Mal alle Verbindungen neu
  auf, sondern fragt nur nach, ob sie noch stehen.
- **Das Protokoll der iPhone-App war nach längerer Laufzeit schwarz**, und
  Teilen schickte nichts: es wurde als ein einziger Textblock gezeichnet, der
  für iOS zu groß war, und als Text geteilt, den Messenger wie Telegram ab
  einer gewissen Länge nicht verschicken. Jetzt Zeile für Zeile und als Datei
  `wave-mesh-log-<datum>.txt`.
- **Die iPhone-App ist sparsamer und robuster geworden**, nachdem sie sich bei
  einem Tester von selbst beendet hatte. Ein Netzwechsel, der vor dem fertigen
  Start des Tunnels ankam, konnte den Tunnel abstürzen lassen. Die App las bei
  jedem Neuzeichnen das ganze Protokoll und stapelte Statusabfragen, wenn der
  Tunnel langsam antwortete; beides passiert nicht mehr.
- **Mit zwei Waves löste das iPhone nur die Namen des ersten auf**, wenn der
  Server des anderen keine eigene Resolver-Adresse reserviert hatte. Dann stand
  eine Adresse des Telefons selbst in der DNS-Liste, und Anfragen dorthin kamen
  nie im Tunnel an. Sie wird nicht mehr angeboten; der Resolver an der
  reservierten Adresse beantwortet die Namen aller Waves.
- Liegt die DNS-Zone eines Waves innerhalb der eines anderen
  (`team.ops.example.com` in `ops.example.com`), antwortet auf dem Telefon
  jetzt die nähere Zone. Vorher meldete die äußere für jedes Gerät der inneren
  „gibt es nicht".
- **Auf dem Telefon kam nach dem Anmelden nichts an.** Beide Apps lasen die
  Routen aus dem Kern in einer Form, die es nicht mehr gab; iOS wendete
  deshalb weder Adressen noch Routen noch DNS an, Android ebenso wenig. Ein
  Test hält die Form jetzt zwischen Kern und App fest.
- **Anmelden auf dem iPhone tat nichts, solange der Tunnel aus war.** Jetzt
  startet die App den Tunnel selbst, öffnet die Bestätigungsseite direkt in der
  App und zeigt, wo die Anmeldung steht — und warum sie scheitert, statt die
  Eingabe still zu verwerfen. Ist schon ein Wave da, heißt der Bereich
  „Weiteren Wave hinzufügen".
- **Eine abgebrochene Anmeldung legte den Tunnel lahm.** Wer die
  Bestätigungsseite schloss, hinterließ einen nie bestätigten Wave, und an dem
  scheiterte danach jeder Start des Tunnels. Jetzt wird er vergessen, und ein
  Wave, der nicht hochkommt, hält die anderen nicht mehr auf.
- Mit zwei Waves sprang die Liste in der App jede Sekunde; sie bleibt jetzt in
  der Reihenfolge, in der die Waves dazukamen.
- Auf dem Telefon rissen neue Netzkarten jedes Mal alle WireGuard-Sitzungen ab,
  und das Telefon meldete jede Minute seine Adressen neu — womit der Server dem
  ganzen Wave eine neue Netzkarte schickte. Beides passiert nur noch bei einer
  echten Änderung; nach einem Netzwechsel verbindet es sofort neu, und ein vom
  Server entferntes Gerät hängt nicht mehr ohne Hinweis.
- Trennen konnte auf einem stillen Tunnel hängen, bis zufällig ein Paket kam.
- Die iOS-App ließ sich nicht bauen: die Tunnel-Extension nutzte Schnittstellen, die es
  nur unter macOS gibt, und den falschen Namen für die Rückrufe des Go-Kerns.
- Die Android-App ließ sich nicht bauen: das Symbol ihrer Benachrichtigung war keine
  öffentliche Ressource von Android.

---

## 🔬 Development v0.8.0-develop.1 (06.10.2026)

### Neue Funktionen

- **`svc:*` in den Zugriffsregeln:** gibt alle Dienste im Wave frei — auch die,
  die ein Connector erst später meldet —, aber kein einziges Gerät. Damit lässt
  sich „alles aus dem Cluster“ freigeben, ohne dass die Policy bei jedem neuen
  Ingress angepasst werden muss. Wie jeder Dienst nur als Ziel einer Regel; im
  Zugriffsgraphen steht dafür immer eine eigene Karte.

### Fehlerbehebungen

- Der Connector meldet in der Geräteliste seine echte Version statt
  `v0.0.0-dev` (ab dem ersten Image, das mit diesem Release gebaut wird).

---

## 🧪 Insiders v0.8.0-insiders.1 (05.10.2026)

### Verbesserungen

- **Apple-signierte und notarisierte macOS-Clients** für Intel und Apple Silicon.
  Sowohl `wave` als auch das beigelegte `wireguard-go` tragen eine Developer-ID-
  Signatur. Das bestehende Archivformat und der automatische Updateweg bleiben
  erhalten. Die Signaturen und Apple-Tickets werden vor der Veröffentlichung geprüft.
- Die macOS-Archive enthalten keine zusätzlichen Apple-Metadatendateien mehr.

### Technische Änderungen

- Release-Job auf macOS, isolierter temporärer Schlüsselbund und eigener
  1Password-Vault für die Apple-Zugangsdaten; Bereinigung auch bei Fehlern.
- Finale Prüfsummen und Ed25519-Manifest werden erst nach der Apple-Signierung
  erstellt. Ein zusätzlicher Signierungsnachweis enthält Hashes und Submission-IDs.
- Automatisierte Tests für Signaturprüfung, abgelehnte Notarisierung, sichere
  Archivextraktion und Entfernung privater Dateien.

### Bekannte Einschränkungen

- Einzelne Binaries unterstützen kein Stapling: Gatekeeper benötigt für das
  Notarisierungsticket eine Online-Verbindung. Die unabhängige Download-,
  Installations- und Auto-Update-Abnahme auf einem weiteren Mac steht noch aus.

---

## ✅ Stable v0.7.0 (05.10.2026)

*Enthält alles aus v0.7.0-develop.1 bis v0.7.0-develop.3.*

### Neue Funktionen (gegenüber v0.6.0)

- **Zwei-Faktor-Anmeldung mit einer Authenticator-App** für die Anmeldung mit
  E-Mail und Passwort. Eingerichtet wird auf der Seite „Dein Konto“ (die eigene
  Adresse oben rechts): QR-Code scannen, ersten Code bestätigen, zehn
  Wiederherstellungscodes sichern. Für das verlorene Telefon gibt es einen
  Wiederherstellungscode oder `wave-admin disable-2fa <email>`.
  *(seit develop.1)*
- **Aus einem Cluster in den Wave.** Pods in einem Cluster mit Connector
  erreichen Dienste und Geräte des Waves über deren Namen, etwa
  `https://plausible.wave.example.com` — auch Dienste, die ein anderer Cluster
  in den Wave stellt. TLS bleibt Ende zu Ende; nur HTTP und HTTPS. Je Cluster
  einzuschalten mit der Komponente `components/egress` und einem
  CoreDNS-Eintrag nach Vorlage. *(seit develop.3)*

> Wer sich über Google oder Pocket ID anmeldet, nutzt deren zweiten Faktor. Die
> Clients haben sich seit v0.6.0 nicht geändert; Geräte auf dem Kanal stable
> bekommen v0.7.0 trotzdem angeboten.

---

## 🔬 Development v0.7.0-develop.3 (05.10.2026)

### Neue Funktionen

- **Aus einem Cluster in den Wave.** Pods in einem Cluster mit Connector
  erreichen Dienste und Geräte des Waves über deren Namen, etwa
  `https://plausible.wave.example.com` — auch Dienste, die ein anderer Cluster
  in den Wave stellt. TLS bleibt dabei Ende zu Ende; nur HTTP und HTTPS.
  Eingeschaltet wird es je Cluster mit der Komponente `components/egress` und
  einem CoreDNS-Eintrag, der als Vorlage beiliegt.

---

## 🔬 Development v0.7.0-develop.2 (04.10.2026)

*Derselbe Inhalt wie develop.1. Dessen Build ist an einem Fehler im Testskript
gescheitert und hat keine Images und kein Release hervorgebracht.*

---

## 🔬 Development v0.7.0-develop.1 (04.10.2026)

### Neue Funktionen

- **Zwei-Faktor-Anmeldung mit einer Authenticator-App** für die Anmeldung mit
  E-Mail und Passwort. Eingerichtet wird auf der neuen Seite „Dein Konto“
  (die eigene Adresse oben rechts): QR-Code scannen, ersten Code bestätigen,
  zehn Wiederherstellungscodes sichern. Danach fragt die Anmeldung nach dem
  Passwort noch nach dem Code aus der App.
- **Für das verlorene Telefon:** ein Wiederherstellungscode meldet einmal an,
  und der Betreiber kann den zweiten Faktor mit
  `wave-admin disable-2fa <email>` abschalten.

> Wer sich über Google oder Pocket ID anmeldet, nutzt deren zweiten Faktor;
> dort gibt es hier nichts einzurichten.

---

## ✅ Stable v0.6.0 (03.10.2026)

### Neue Funktionen (gegenüber v0.5.0)

- **Anmeldung über Pocket ID** und jeden anderen OpenID-Connect-Provider
  (Authelia, Authentik, Keycloak …). Der Betreiber trägt Issuer, Client-ID und
  einen Namen ein; auf der Anmelde- und der Einladungsseite steht dann etwa
  „Weiter mit Pocket ID". Mit Pocket ID meldet sich niemand mehr mit einem
  Passwort an, nur noch mit einem Passkey.

> Einladungen annehmen kann nur, wessen Adresse der Provider als bestätigt
> meldet — in Pocket ID ist das die Einstellung „Emails Verified". An den
> Clients hat sich nichts geändert; Geräte auf dem Kanal stable bekommen v0.6.0
> trotzdem angeboten, mit demselben Code wie v0.5.0.

---

## ✅ Stable v0.5.0 (02.10.2026)

*Enthält alles aus v0.5.0-develop.1.*

### Neue Funktionen (gegenüber v0.4.0)

- **Deutsch und Englisch überall.** Weboberfläche, die Seiten des
  Control-Servers, `wave`, das Tray-Icon, `wave-admin` und die Apps gibt es in
  beiden Sprachen; ist die eigene keine davon, gilt Englisch. *(seit develop.1)*
- **Umschalter DE | EN in der Kopfzeile** der Weboberfläche, auch vor der
  Anmeldung. Ohne Wahl gilt die Sprache des Browsers. *(seit develop.1)*
- **`wave` und das Tray-Icon folgen der Systemsprache**, `WAVE_LANG=en` oder
  `WAVE_LANG=de` legt sie fest. Meldungen des Dienstes erscheinen in der
  Sprache dessen, der sie liest. *(seit develop.1)*
- Das Tray-Menü sagt jetzt, warum sich ein Gerät nicht selbst aktualisiert.
  *(seit develop.1)*

### Verbesserungen (gegenüber v0.4.0)

- Ist eine Gerätefreigabe abgelaufen oder ein Wave noch leer, nennt die Seite
  den richtigen Befehl: `wave login <control-server-url>` statt `wave up`.
  *(seit develop.1)*

> Geräte auf dem Kanal stable bekommen diese Version von selbst angeboten. Die
> Protokolle des Dienstes und des Servers bleiben englisch.

---

## 🔬 Development v0.5.0-develop.1 (02.10.2026)

### Neue Funktionen

- **Deutsch und Englisch überall.** Weboberfläche, die Seiten des
  Control-Servers, `wave`, das Tray-Icon, `wave-admin` und die Apps gibt es in
  beiden Sprachen; ist die eigene keine davon, gilt Englisch.
- **Umschalter DE | EN in der Kopfzeile** der Weboberfläche, auch vor der
  Anmeldung. Ohne Wahl gilt die Sprache des Browsers.
- **`wave` und das Tray-Icon folgen der Systemsprache**, `WAVE_LANG=en` oder
  `WAVE_LANG=de` legt sie fest. Meldungen des Dienstes erscheinen in der
  Sprache dessen, der sie liest.
- Das Tray-Menü sagt jetzt, warum sich ein Gerät nicht selbst aktualisiert.

### Verbesserungen

- Ist eine Gerätefreigabe abgelaufen oder ein Wave noch leer, nennt die Seite
  den richtigen Befehl: `wave login <control-server-url>` statt `wave up`.

> Protokolle des Dienstes und des Servers bleiben englisch, damit man sie
> durchsuchen und vergleichen kann.

---

## ✅ Stable v0.4.0 (02.10.2026)

*Enthält alles aus v0.4.0-develop.1 und v0.4.0-develop.2.*

### Neue Funktionen (gegenüber v0.3.0)

- **Zugriffsregeln als Graph.** Auf der Zugriffsseite eines Waves stehen
  Mitglieder, Gruppen, Rollen, Tags, Dienste und „alle“ als Karten; eine Regel
  ist ein Pfeil, den man von einer Karte zur anderen zieht, und die Ports
  hängen an der Kante. Der erste Pfeil schaltet die Policy ein — ab dann gilt
  nur noch, was ein Pfeil erlaubt. *(seit develop.1)*
- **Gruppen und Tags direkt auf der Seite.** Gruppen werden angelegt und mit
  Mitgliedern gefüllt, Tags angelegt und Geräten gegeben. Die Seite zeigt
  dabei sofort, welche Geräte eine Karte trifft und wer danach wen erreicht —
  noch bevor gespeichert ist. Gespeichert wird alles auf einmal, mit
  „Rückgängig“ und „Verwerfen“ davor. *(seit develop.1)*
- Die Policy lässt sich weiterhin als JSON bearbeiten, aufklappbar unter dem
  Graphen. *(seit develop.1)*

### Verbesserungen (gegenüber v0.3.0)

- **Die Leiste zum Bearbeiten steht rechts neben dem Graphen**, die
  Zugriffsseite ist dafür so breit wie die Kopfzeile. *(seit develop.2)*
- Die Übersicht beginnt direkt mit den Wave-Karten. *(seit develop.1)*

> An den Clients hat sich nichts geändert. Geräte auf dem Kanal stable
> bekommen v0.4.0 trotzdem angeboten und installieren sie — mit demselben
> Code wie v0.3.0.

---

## 🔬 Development v0.4.0-develop.2 (01.10.2026)

### Verbesserungen

- **Die Leiste zum Bearbeiten steht rechts neben dem Graphen**, nicht mehr
  darunter: wer eine Karte oder einen Pfeil antippt, sieht sofort, was sich
  dort einstellen lässt. Die Zugriffsseite ist dafür so breit wie die
  Kopfzeile; auf schmaleren Bildschirmen rutscht die Leiste weiter unter den
  Graphen.

---

## 🔬 Development v0.4.0-develop.1 (01.10.2026)

### Neue Funktionen

- **Zugriffsregeln als Graph.** Auf der Zugriffsseite eines Waves stehen
  Mitglieder, Gruppen, Rollen, Tags, Dienste und „alle“ als Karten; eine Regel
  ist ein Pfeil, den man von einer Karte zur anderen zieht, und die Ports
  hängen an der Kante. Der erste Pfeil schaltet die Policy ein — ab dann gilt
  nur noch, was ein Pfeil erlaubt.
- **Gruppen und Tags direkt auf der Seite.** Gruppen werden angelegt und mit
  Mitgliedern gefüllt, Tags angelegt und Geräten gegeben. Die Seite zeigt
  dabei sofort, welche Geräte eine Karte trifft und wer danach wen erreicht —
  noch bevor gespeichert ist. Gespeichert wird alles auf einmal, mit
  „Rückgängig“ und „Verwerfen“ davor.
- Die Policy lässt sich weiterhin als JSON bearbeiten, aufklappbar unter dem
  Graphen.

### Verbesserungen

- Die Übersicht beginnt direkt mit den Wave-Karten, ohne Einleitung darüber.

---

## ✅ Stable v0.3.0 (01.10.2026)

*Enthält alles aus v0.3.0-develop.1.*

### Neue Funktionen (gegenüber v0.2.0)

- **Der Update-Dialog trägt das wave-Zeichen** statt eines Systemsymbols —
  unter macOS im Dialog, unter Windows im Fenster und in seiner Titelleiste,
  unter Linux in der Benachrichtigung. Unter Windows ist der Dialog ein eigenes
  kleines Fenster mit „Install now" und „Later" statt einer Ja/Nein-Abfrage.
  *(seit develop.1)*

> Geräte mit v0.2.0 bekommen diese Version von selbst angeboten — und sehen
> dabei den Update-Dialog zum ersten Mal, noch in seiner alten Form.

---

## 🔬 Development v0.3.0-develop.1 (01.10.2026)

### Neue Funktionen

- **Der Update-Dialog trägt das wave-Zeichen** statt eines Systemsymbols —
  unter macOS im Dialog, unter Windows im Fenster und in seiner Titelleiste,
  unter Linux in der Benachrichtigung. Unter Windows ist der Dialog dafür ein
  eigenes kleines Fenster mit „Install now" und „Later" statt einer
  Ja/Nein-Abfrage.

---

## ✅ Stable v0.2.0 (01.10.2026)

*Clients halten sich ab dieser Version selbst aktuell. Enthält alles aus
v0.2.0-develop.1 bis v0.2.0-develop.4.*

### Neue Funktionen (gegenüber v0.1.0)

- **Clients aktualisieren sich selbst.** Der Control-Server bietet neue
  Releases an, der Dienst installiert sie nach einer zufälligen Wartezeit von
  bis zu vier Stunden und kehrt von allein zur alten Version zurück, wenn die
  neue keinen Server erreicht. Installiert wird nur, was mit dem
  Release-Schlüssel signiert ist, und nie eine ältere Version. *(seit develop.1)*
- **Neue Befehle:** `wave version` zeigt die installierte Fassung und ob eine
  neuere ansteht, `wave update` installiert sie sofort, `--channel` und
  `--auto-update on|off` stellen Kanal und Automatik ein. *(seit develop.1)*
- **Update-Dialog:** Eine neue Version meldet sich einmal mit einem Dialog,
  der mit einem Klick installiert; Tooltip und Menü des Tray-Icons nennen sie
  ebenfalls. *(seit develop.1 und develop.4)*
- **Client-Versionen in der Weboberfläche:** Die Geräteliste zeigt, welche
  Version und welcher Update-Kanal auf jedem Gerät läuft, live aktualisiert.
  *(seit develop.2)*

### Für Betreiber

- `WAVE_UPDATE_CHANNELS` legt fest, welche Kanäle ein Server anbietet
  (`stable`, `insiders`, `develop`; der erste ist die Vorgabe, ungesetzt
  `stable`). Ohne `WAVE_GITHUB_TOKEN` — Fine-grained, nur dieses Repository,
  „Contents: read" — wird nichts angeboten.
- `wave-admin devices` zeigt Version und Kanal jedes Geräts.
- Eine Datenbankmigration läuft beim Rollout von selbst mit.

> Clients von v0.1.0 und älter können sich noch nicht selbst aktualisieren:
> auf jedem Gerät einmal von Hand `sudo ./wave install` mit dieser Version,
> danach geht es von allein.

---

## 🔬 Development v0.2.0-develop.4 (01.10.2026)

*Ein neues Update meldet sich jetzt mit einem Dialog.*

### ✨ Update-Dialog mit „Install now"

Steht eine neue Version bereit, erscheint einmal ein Dialog, der beide
Versionen nennt, sagt, wann sich das Gerät sonst selbst aktualisiert, und mit
einem Klick sofort installiert. Unter Linux ist das eine Desktop-Benachrichtigung
mit dem Knopf „Install now" — wo der Benachrichtigungsdienst keine Knöpfe kennt,
genügt ein Klick auf die Meldung —, unter macOS ein Dialog mit „Later" und
„Install now", unter Windows eine Meldung mit Ja und Nein.

Nach „Later" kommt der Dialog für diese Version nicht wieder; der Eintrag
„Install update now" im Menü des Tray-Icons bleibt.

> Zu sehen ist der Dialog ab dem ersten Update *nach* dieser Version: er muss
> im Tray stecken, das das Angebot bekommt.

---

## 🔬 Development v0.2.0-develop.3 (01.10.2026)

*Keine neuen Funktionen: ein Release, an dem sich die Selbst-Updates erproben
lassen. Ein Gerät mit v0.2.0-develop.1 oder .2 auf dem Kanal `develop` sollte
sich von selbst auf diese Version heben.*

---

## 🔬 Development v0.2.0-develop.2 (01.10.2026)

*Die Weboberfläche zeigt, welche Version auf jedem Gerät läuft.*

### ✨ Client-Version in der Geräteliste

In der Geräteliste steht jetzt unter dem Betriebssystem, welche Version des
Clients ein Gerät fährt und welchem Update-Kanal es folgt — etwa
`v0.2.0-develop.1 · develop`. So ist auf einen Blick zu sehen, wer zurückhängt.
Die Anzeige folgt live: meldet sich ein Gerät nach einem Update mit der neuen
Version, ändert sie sich ohne Neuladen. Geräte mit Clients von vor den
Selbst-Updates melden ihre Version nicht und stehen dort als „Version
unbekannt".

---

## 🔬 Development v0.2.0-develop.1 (01.10.2026)

*Installierte Clients halten sich ab jetzt selbst aktuell.*

### ✨ Clients aktualisieren sich selbst

Bisher blieb ein installiertes Gerät auf seiner Version stehen, bis jemand ein
neues Archiv holte und `wave install` noch einmal ausführte. Jetzt bietet der
Control-Server seinen Geräten neue Releases an, und der Dienst installiert sie
nach einer zufälligen Wartezeit von bis zu vier Stunden selbst. Erreicht die
neue Fassung danach binnen fünf Minuten keinen Server, kehrt das Gerät von
allein zur alten zurück und nimmt diese Version nie wieder.

Installiert wird nur, was mit dem Release-Schlüssel signiert ist, den das
Programm mitbringt — der Control-Server reicht Releases nur weiter und kann
nichts unterschieben. Ältere Versionen werden nie installiert.

```bash
wave version                     # welche Fassung, und ob eine neuere ansteht
wave update                      # die neuere jetzt statt später
wave update --channel insiders   # ein anderer Kanal, sofern der Server ihn anbietet
wave update --auto-update off    # nur noch anzeigen
```

Das Tray-Icon nennt ein anstehendes Update im Tooltip, im Menü (mit „Install
update now") und im Fenster.

### Für Betreiber

- **Welche Kanäle ein Server anbietet**, legt `WAVE_UPDATE_CHANNELS` fest:
  `stable`, `insiders`, `develop`, mehrere mit Komma, der erste ist die
  Vorgabe. Ungesetzt ist es `stable`. Ein Gerät kann sich einen anderen aus der
  Liste wünschen, keinen darüber hinaus.
- **Ohne `WAVE_GITHUB_TOKEN` wird nichts angeboten.** Nötig ist ein
  Fine-grained Token nur für dieses Repository mit „Contents: read"; er bleibt
  auf dem Server.
- **`wave-admin devices` zeigt jetzt die Version jedes Geräts** und seinen
  Kanal. Geräte mit älteren Clients stehen dort als „version unknown".
- Eine neue Datenbankmigration läuft beim Rollout von selbst mit.

> Der erste Client mit dieser Funktion muss noch einmal von Hand installiert
> werden; ab dann geht es von allein.

---

## ✅ Stable v0.1.0 (01.10.2026)

*Die erste stabile Version: sie enthält alles aus v0.1.0-insiders.1 bis
v0.1.0-insiders.9 und dazu die Änderung unten.*

### 📦 Neues Zuhause: moellenbeck-digital

wave-mesh liegt jetzt im Repository `moellenbeck-digital/wave-mesh`. Die Images
kommen ab dieser Version aus `ghcr.io/moellenbeck-digital/wave-mesh/*`; wer sie
bisher unter `ghcr.io/pinguin45orga/wave-mesh/*` bezogen hat, stellt die
Adresse um. An bestehenden Anmeldungen, Geräten und Adressen ändert sich
nichts.

### Das Wichtigste aus den Vorschau-Versionen

- **Zugriffsregeln:** Eine Policy legt fest, wer wen erreicht — nach Personen,
  Gruppen, Rollen, Diensten oder Tags, mit Ports und Richtung. Ohne Policy
  erreicht weiterhin jedes Gerät jedes andere. *(seit insiders.5)*
- **Verlauf:** Jede Änderung an einem Wave wird mit Zeit und Person
  festgehalten. *(seit insiders.5)*
- **Neuer Name und eigenes Icon:** Aus wave-net wurde wave-mesh, mit eigenem
  Zeichen im Tray und im Browser-Tab. *(seit insiders.7 und insiders.9)*
- **Neue Lizenz:** Elastic License 2.0 statt MIT. *(seit insiders.9)*
- **Schonender fürs Netz:** Keine wachsenden Adresslisten mehr, die Heimrouter
  volllaufen ließen, und deutlich weniger Anfragen an Adressen, die nie
  antworten. *(seit insiders.1 und insiders.6)*
- **Robuster nach Ruhezustand und WLAN-Aussetzern:** Die Relay-Verbindung baut
  sich selbst neu auf, und der Verkehr kehrt auf den direkten Weg zurück.
  *(seit insiders.2)*

---

## 🧪 Insiders v0.1.0-insiders.9 (01.10.2026)

*Neu gegenüber v0.1.0-insiders.8.*

### ✨ Ein eigenes Icon

wave-mesh hat ein Zeichen: drei verbundene Knoten auf einer Scheibe, die
Grundlinie eine Welle. Es steht im Tray unter Linux, Windows und macOS und als
Symbol im Browser-Tab der Oberfläche. Der Tray zeigt den Zustand wie bisher an
der Farbe — Petrol verbunden, Gelb verbindend, Grau getrennt. Unter macOS
ersetzt es den farbigen Punkt in der Menüleiste; dort ist es neu und noch
nicht auf echter Hardware erprobt.

### 📄 Neue Lizenz: Elastic License 2.0

wave-mesh steht ab dieser Version unter der Elastic License 2.0 statt MIT.
Benutzen, verändern und weitergeben bleibt erlaubt, auch im eigenen
Unternehmen; nicht erlaubt ist, wave-mesh Dritten als gehosteten oder
verwalteten Dienst anzubieten. Frühere Versionen bleiben unter MIT.

---

## 🧪 Insiders v0.1.0-insiders.8 (30.09.2026)

*Neu gegenüber v0.1.0-insiders.7.*

### 🐛 Logo im Seitenkopf

Der Seitenkopf der Oberfläche zeigte noch „wavenet“; jetzt steht dort
„wavemesh“.

---

## 🧪 Insiders v0.1.0-insiders.7 (30.09.2026)

*Neu gegenüber v0.1.0-insiders.6.*

### ✨ Neuer Name: wave-mesh

Das Projekt heißt jetzt **wave-mesh** statt wave-net — in der Oberfläche, in
der Beschreibung des Dienstes auf dem Gerät und im Repository. Die Images
liegen ab dieser Version unter `ghcr.io/pinguin45orga/wave-mesh/*`. An
bestehenden Anmeldungen, Geräten und Adressen ändert sich nichts.

---

## 🧪 Insiders v0.1.0-insiders.6 (30.09.2026)

*Neu gegenüber v0.1.0-insiders.5.*

### 🐛 Weniger Fehlversuche ins Leere

Ein Gerät probiert jede Adresse, unter der ein anderes vielleicht erreichbar
ist — auch solche, die von hier aus gar nicht erreichbar sind, etwa das
Heimnetz eines anderen Standorts. Eine Adresse, die nie antwortete, bekam
bisher viermal pro Sekunde eine Anfrage, und zwar dauerhaft. Das kostete
Verbindungseinträge im eigenen Router und füllte das Log mit Hunderten von
Meldungen wie „socket error(s) ignored“ pro Minute. Nach den ersten fünf
Sekunden wird eine solche Adresse jetzt nur noch alle drei Sekunden gefragt,
so oft wie eine funktionierende. Verbindungen kommen genauso schnell zustande
wie vorher, auch auf den Telefonen.

---

## 🧪 Insiders v0.1.0-insiders.5 (29.09.2026)

*Neu gegenüber v0.1.0-insiders.2. Die Tags v0.1.0-insiders.3 und .4 wurden nie
veröffentlicht: der Test der Zugriffsregeln fand zuerst einen Fehler in sich
selbst und dann einen echten — unter Ubuntu 24.04 hätten Linux-Geräte die Ports
nicht durchgesetzt. Beides ist hier behoben.*

### ✨ Zugriffsregeln: wer wen erreicht

Bisher erreichte in einem Wave jedes Gerät jedes andere, auf allen Ports. Das
bleibt so, solange niemand etwas anderes festlegt. Jetzt lässt sich für einen
Wave eine Policy setzen, und dann ist nur noch erlaubt, was eine Regel nennt:
etwa „meine Geräte erreichen das NAS, aber nur für Dateifreigaben“, oder „der
Kubernetes-Connector erreicht niemanden von sich aus“.

- Regeln nennen Personen, Gruppen, Rollen, Dienste oder **Tags**. Ein Tag
  kennzeichnet eine Maschine — `tag:nas`, `tag:server` — und ein getaggtes
  Gerät zählt nicht mehr als Gerät seines Besitzers.
- Ein Gerät, das eine Regel nicht erlaubt, ist für die anderen gar nicht erst
  da. Das gilt sofort für jedes Gerät, auch für eines mit älterer Version.
- Die erlaubten **Ports und die Richtung** setzt jedes Gerät selbst durch:
  unter Linux und im Kern der Telefon-Apps geprüft, unter macOS und Windows
  neu und dort noch nicht auf echter Hardware erprobt. Welches Gerät die Ports
  hält, zeigt die neue Zugriffsseite.
- Verwaltet wird auf der neuen Seite **Zugriff** in der Wave-Karte, für
  Eigentümer und Admins, oder mit `wave-admin`.

### ✨ Verlauf

Jede Änderung an einem Wave — Regeln, Tags, Mitglieder, Einladungen, Geräte,
Domain — wird mit Zeit und Person festgehalten und ist auf der Zugriffsseite
zu sehen.

---

## 🧪 Insiders v0.1.0-insiders.2 (28.09.2026)

*Neu gegenüber v0.1.0-insiders.1.*

### 🐛 Nach dem Ruhezustand wieder erreichbar

Wachte ein Laptop aus dem Ruhezustand auf, blieb seine Verbindung zum Relay
still tot: die Anzeige sagte „relay connected“, aber Geräte, die nur über das
Relay erreichbar sind — etwa ein Connector in einem Kubernetes-Cluster —
standen auf „connecting…“, bis wave neu gestartet wurde. Jetzt prüft wave die
Relay-Verbindung alle 15 Sekunden und baut sie neu auf, sobald sie nicht mehr
antwortet. Das gilt ebenso für den Kern der Telefon-Apps, wo Schlafen der
Normalfall ist.

### 🐛 Der Verkehr findet ins lokale Netz zurück

Nach einem kurzen Aussetzer im WLAN konnte der Verkehr zwischen zwei Geräten im
selben Netz auf dem Umweg über den Router hängen bleiben, obwohl der direkte
Weg längst wieder da und mehr als doppelt so schnell war. Jetzt wechselt wave
zurück, sobald der direkte Weg deutlich schneller ist.

---

## 🧪 Insiders v0.1.0-insiders.1 (28.09.2026)

*Die erste Vorschau-Version: sie enthält alles aus den Development-Builds bis
v0.1.0-develop.28 und dazu die beiden Änderungen unten.*

### 🐛 wave legt keinen Router mehr lahm

Ein Gerät hinter einem NAT, das jeder Verbindung einen neuen Port gibt — ein
Kubernetes-Knoten, ein Handy-Hotspot —, meldete jede Minute eine neue eigene
Adresse und vergaß nie eine alte. Nach zwei Tagen waren es beim Connector gut
2600, und jedes andere Gerät im Wave versuchte sie alle mehrmals pro Sekunde.
Jeder dieser Versuche belegt auf dem Router davor einen Eintrag, und ein
Heimrouter ist damit irgendwann voll: das Internet wird für alle im Haus
langsam oder bricht ab.

Jetzt verfallen solche Adressen nach wenigen Minuten, Geräte vergessen
Adressen, die ein anderes Gerät nicht mehr meldet, und der Server gibt je
Gerät nur noch eine kleine Zahl weiter — auch für Geräte, die noch eine ältere
Version fahren. Das gilt ebenso für den Kern der Telefon-Apps.

### 🐛 Die ganze Zeile klappt die Dienste auf

Im Tray-Fenster unter macOS reagierte nur das kleine Dreieck auf einen Klick,
nicht der Name und die Adresse daneben. Jetzt klappt die ganze Zeile auf.

---

## 🔬 Development v0.1.0-develop.28 (26.09.2026)

*Die Dienste eines Clusters stehen jetzt überall dort, wo auch die Geräte
stehen — und ein Klick öffnet sie.*

### ✨ Dienste auf Klick, unter ihrem Gerät

Ein Connector bringt so viele Namen mit, wie der Cluster Ingresse hat. In der
Weboberfläche standen sie bisher alle ausgeschrieben unter ihrem Gerät und
schoben die Geräteliste aus dem Blick; auf dem Gerät selbst — im Tray-Fenster
und in `wave status` — gab es sie überhaupt nicht zu sehen.

Jetzt klappt ein Klick auf ein Gerät seine Dienste darunter auf, ein zweiter
klappt sie wieder zu, und ein Klick auf einen Dienst öffnet ihn im Browser.
Das gilt für die Weboberfläche und für das Tray-Fenster auf allen drei
Plattformen; welche Geräte offen sind, überlebt dabei die laufende
Aktualisierung. Geräte ohne Dienste bleiben, was sie waren.

`wave status` schreibt sie stattdessen eingerückt unter ihre Maschine — im
Terminal gibt es nichts anzuklicken. Es ist auch die einzige Ansicht, die die
Dienste des eigenen Geräts zeigt: wer den Client selbst als Connector fährt,
sah sie bislang nirgends.

### 🔗 Ein Link, überall derselbe

Ob ein Dienst `http` oder `https` spricht, weiß nur der Cluster; unter welcher
Domain er hängt, nur der Wave. Beides weiß der Server — und er schreibt die
Adresse jetzt einmal aus und schickt genau diese an alle: an den Browser, an
jedes Gerät, an die Shell. Vorher setzte sie sich jede Ansicht selbst zusammen,
und vier Schreibweisen derselben Adresse sind vier Gelegenheiten,
auseinanderzulaufen. Ein Dienst, der nur Klartext spricht, wird damit nirgends
mehr als `https`-Link angeboten — ein Link, der ins Leere geführt hätte.

---

## 🔬 Development v0.1.0-develop.27 (26.09.2026)

*Die Geräteliste in der Oberfläche aktualisiert sich von selbst.*

### ✨ Geräte, Status und Dienste ohne Neuladen

Bisher zeigte die Übersicht den Stand vom Moment des Aufrufs: ein Gerät, das
sich gerade verband, eines, das dazukam oder entfernt wurde, ein Cluster, der
andere Dienste meldete — nichts davon erreichte eine Seite, die schon offen
war. Man hat neu geladen und nachgesehen.

Die Karte hängt jetzt an einer laufenden Verbindung zum Control-Server und
zeichnet neu, sobald sich etwas ändert: der Punkt neben einem Gerät, die Zahl
in „3 von 5 Geräten verbunden", die Liste selbst und die Dienste darunter.

Zu sehen bekommt man dabei nur die Waves, in denen man ist — wer aus einem Wave
entfernt wird, sieht dessen Geräte auch in einem offenen Tab nicht weiter.
Reißt die Verbindung ab, sagt die Seite es und verbindet sich von selbst
wieder; bis dahin steht dort der Stand vom Laden, statt still zu veralten.

---

## 🔬 Development v0.1.0-develop.26 (24.09.2026)

*Das Tray-Fenster unter macOS geht wieder beim ersten Klick auf.*

### 🐛 Die Karte unter macOS brauchte zwei Klicks

Wer das Fenster über das Icon öffnete, danach woanders hin klickte und dann
wieder aufs Icon, sah nichts passieren — erst der zweite Klick brachte die
Karte zurück.

Dahinter steckte eine Karte, die sich nicht weggeräumt hat. Sie sollte
verschwinden, sobald man sich etwas anderem zuwendet, blieb aber stehen; der
nächste Klick aufs Icon tat deshalb genau das, was ein Klick auf eine offene
Karte tut — er hat sie geschlossen. Sie räumt sich jetzt selbst weg, sobald
sie den Fokus verliert, und der Klick, der das ausgelöst hat, macht sie nicht
im selben Atemzug wieder auf.

---

## 🔬 Development v0.1.0-develop.25 (23.09.2026)

*Ein fremdes Gerät kommt nicht mehr durch einen angeklickten Link in den Wave,
und ein Telefon, das das Netz wechselt, bleibt über das Relay erreichbar.*

### 🔒 Ein Gerät freizugeben ist ein Knopfdruck, nicht das Öffnen eines Links

Bisher genügte es, den Anmeldelink zu öffnen — damit war das Gerät im Wave.
Das reicht nicht: einen solchen Link bekommt jeder, der `wave login` gegen den
Server laufen lässt, und dafür braucht es weder Konto noch Einladung. Danach
genügte es, ein angemeldetes Mitglied auf den Link zu locken, und ein fremdes
Gerät saß im Wave — nachgestellt, mit Adresse, in jeder Netzkarte und auf
jedem Interface.

Die Seite zeigt jetzt nur noch; aufgenommen wird das Gerät erst mit dem
Absenden des Formulars. Der eine eingesparte Klick war genau der, der den
Schritt getragen hat. Gefragt wird dabei immer, auch wenn es nur einen Wave
gibt.

### 🐛 Ein Telefon, das das Netz wechselt, bleibt über das Relay erreichbar

Verband sich ein Gerät neu — WLAN auf Mobilfunk, der Normalfall auf dem
Telefon —, räumte die alte, zufallende Verbindung die gerade angelegte neue
wieder weg. Zu sehen war davon nichts: das Gerät galt weiter als verbunden,
nur kam über das Relay nichts mehr bei ihm an.

### 🛠 Weniger Angriffsfläche in den Images

Ein Abhängigkeits-Audit hat vier Lücken aufgedeckt und alle sind zu:
Release-Bau und Connector-Image stehen auf derselben, unterstützten
Go-Fassung wie der Rest des Repos; das Connector-Image schleppt keinen
Compiler-Baum mehr mit, den nie jemand ausführt; und die Datenbankschicht ist
auf eine Fassung ohne bekannte Schwachstelle gehoben.

---

## 🔬 Development v0.1.0-develop.24 (23.09.2026)

*Einen Wave zu administrieren braucht im Container keinen Pfad in den
Workspace mehr.*

### 🛠 Die Operator-CLI liegt als Binary im Control-Image

`wave-admin` steht im Image auf dem PATH. Wer einen Wave administriert, tippt
also `docker exec <container> wave-admin members <wave>` statt den Pfad in den
Workspace — und kann das Binary aus dem Image herauskopieren und anderswo
benutzen, weil alles darin steckt.

Aus dem Repo heraus ändert sich nichts: `bun apps/control/src/admin.ts` ist
weiterhin dasselbe Programm, und die Hilfe nennt von selbst den Weg, über den
sie gerade aufgerufen wurde, statt auf ein Verzeichnis zu zeigen, das nicht da
ist.

---

## 🔬 Development v0.1.0-develop.23 (23.09.2026)

*wave läuft jetzt auch auf dem Telefon — jedenfalls überall dort, wo es sich
ohne Telefon nachweisen lässt —, und wer seine Domain bei IONOS oder INWX hat,
bekommt seine Zertifikate ab jetzt ohne Handarbeit.*

> **v0.1.0-develop.22 gibt es gar nicht.** Der Tag existiert, aber der Lauf kam
> nicht bis zu den Images: die End-to-End-Tests scheiterten daran, dass der
> Go-Kern in einem Netz-Namespace gebaut wird, in dem es kein Netz gibt — und
> die dort eingestellte Go-Version war eine ältere, als der Kern verlangt, also
> wollte Go sich erst eine nachladen. Derselbe Inhalt trägt jetzt die `.23`.

### 📱 Mobile: ein Go-Kern für iOS und Android (D10 / M10)

Vom bisherigen Client läuft auf einem Telefon nichts: kein `Bun.spawn` für
wireguard-go, kein `ip` oder `resolvectl`, und die iOS-Tunnel-Extension ist bei
rund 50 MB gedeckelt. Portabel ist allein der Vertrag. Neu ist deshalb ein
gemeinsamer Kern in Go unter `mobile/core`, dazu die beiden Plattform-Hosts —
`NEPacketTunnelProvider` in Swift, `VpnService` in Kotlin —, die absichtlich
dünn bleiben: sie tun nur, was ausschließlich die Plattform kann.

- **Ein Tunnel, mehrere Waves.** Beide Plattformen erlauben genau einen Tunnel
  je App. Also liegt unten ein Gerät und darüber je Wave ein eigenes
  WireGuard-Device, dazwischen ein Demultiplexer, der nach Zielpräfix sortiert.
  Ein Telefon kann damit in zwei Waves gleichzeitig sein, mit getrennten
  Schlüsseln — derselbe öffentliche Schlüssel in jeder Netmap würde sonst zwei
  Waves mit einem gemeinsamen Mitglied erlauben, das Gerät wiederzuerkennen.
- **Ein UDP-Port für alles.** Der Loopback-Socket je Peer entfällt: als
  Bibliothek nimmt wireguard-go eine `conn.Bind` entgegen, und jede Wave
  bekommt davon eine Sicht, die nur ihre Pakete liefert. Ein Pfadwechsel fasst
  die WireGuard-Konfiguration weiterhin nie an — dort steht jetzt der Peer statt
  einer Adresse.
- **Ein Resolver mit Suffix-Tabelle, ohne eigenen Socket.** Die Anfrage kommt
  als Paket auf dem Tunnel an und die Antwort geht genauso zurück, samt
  Prüfsummen. PTR inklusive, damit `ping <name>` nicht acht Sekunden auf eine
  Rückwärtsauflösung wartet, die niemand beantwortet.
- **Der Netzwechsel ist der Normalfall.** WLAN → LTE löst sofort einen Rebind
  und neue Kandidaten aus, statt darauf zu warten, dass Peers unerreichbar
  werden. Das ist der Unterschied zwischen einer Pause, die niemand bemerkt,
  und zehn Sekunden ohne alles.
- **Zwei Waves dürfen sich weder Adressen noch Schlüssel teilen.** Auf einem
  gemeinsamen Socket entscheidet der Absenderschlüssel im Klartext, welcher Peer
  ein Disco-Paket geschickt hat — ein bösartiger Control-Server könnte sich
  sonst in das Nachschlagen einer fremden Wave hängen. Die zweite Wave wird
  abgelehnt, und beide werden genannt.

**Der Kern läuft an einem echten TUN.** Zwei E2E-Skripte setzen genau den Code,
der auf ein Telefon geht, auf ein echtes Tunnelinterface — die Gegenstelle ist
jeweils der gewöhnliche Client, also wird zugleich über die
Implementierungsgrenze geprüft. `mobile-core.sh`: ein Interface trägt zwei
Waves, ein UDP-Port für beide, ein Peer in jeder erreichbar, der Resolver
antwortet ohne Socket für beide Zonen, ein Neustart kommt mit denselben
Adressen und demselben Port zurück. `mobile-nat.sh`: derselbe Kern hinter einem
NAT puncht einen direkten Pfad, und hinter zwei symmetrischen NATs, wo Punching
nicht gelingen kann, läuft der Verkehr über das Relay. Damit ist abgedeckt, was
M10 verlangt — zwei Waves gleichzeitig, direkter Pfad und Relay-Fallback.

Vier Fehler sind dabei aufgefallen, keiner an einem Unit-Test: ein Tunnel, der
genau einmal hochkam und danach „bind is closed" meldete; ein Neustart, nach dem
die Peers 15 Sekunden ins Leere sendeten; ein Gerät mit zwei Waves, das die
erste erreichte und die zweite nicht, bei bestätigten Pfaden zu beiden; und ein
Absturz, sobald zum ersten Mal ein Relay im Spiel war.

### 🔎 Jeder Wave reserviert eine Adresse für seinen Resolver

Die 53. seines Blocks. Der Allokator vergibt sie nie an ein Gerät, und die
Netmap schickt sie mit. Nötig ist das für Clients, deren Resolver keinen
eigenen Socket hat: erreicht wird er nur, wenn seine Adresse in den Tunnel
*geroutet* und niemandem *zugewiesen* ist — eine Adresse, die das Interface
hält, beantwortet der Kernel lokal, wo nichts lauscht.

Das Feld ist dabei optional geworden statt vorbelegt: ein Wave, der vor der
Reservierung nummeriert wurde, kann die Adresse längst an einen Knoten vergeben
haben, und dann bleibt sie weg, statt das DNS aller Geräte auf ein Gerät zu
zeigen. Nebenbei ist damit eine Regelverletzung raus, die eine einwandfreie
Netmap irgendwann als gefälscht hätte melden können: unterhalb von `Netmap` darf
nichts einen Default haben.

**Auf einem Telefon gelaufen ist nichts davon.** Es gibt hier weder einen Mac
noch ein Android-Gerät; für iOS fehlt zusätzlich das Xcode-Projekt und ein
bezahlter Developer-Account, und der iOS-Simulator kann Network Extensions
ohnehin nicht ausführen. Derselbe Stand wie beim Windows-Tray: benannt, nicht
verschwiegen.

### 🔑 Zwei weitere DNS-Provider: IONOS und INWX

`set-dns-provider` kennt jetzt vier statt zwei. Wer seine Domain bei IONOS oder
INWX hat, bekommt damit unbeaufsichtigte Erneuerungen, statt für jede einen
TXT-Record von Hand anzulegen.

Die beiden Neuen sind nicht dieselbe Sorte Zugangsdaten wie die beiden Alten,
und das ist beim Einrichten zu wissen:

- **IONOS** meint hier *Hosting* DNS — die gewöhnliche Domain bei ionos.de —
  und nicht IONOS Cloud DNS. Getrennte Produkte mit getrennten APIs; der Key
  des einen ergibt beim anderen 401. Der Zugang ist ein API-Key der Form
  `<public prefix>.<secret>`.
- **INWX** hat keinen Token, der sich auf eine Zone einschränken ließe: es
  meldet sich mit Benutzername und Passwort an, bei aktiver Zwei-Faktor-Auth
  zusätzlich mit einem TOTP-Code, für den das Shared Secret hinterlegt wird.
  Diese Zugangsdaten können alles, was das Konto kann — ein Sub-Account nur für
  diese Domain ist die einzige Art, das einzugrenzen, und `set-dns-provider`
  sagt das beim Abfragen. Abgelegt wird die Angabe als JSON in derselben
  versiegelten Spalte wie ein Token.

`WAVE_DNS_SECRET` gilt unverändert für beide: ohne den Wert wird nichts
gespeichert. Und `set-dns-provider` probiert die Zugangsdaten weiterhin sofort
gegen die echte Zone — was nicht schreiben kann, wird nicht behalten.

Geprüft ist das gegen nachgebaute APIs, nicht gegen die echten: die Sitzung von
INWX samt Ablauf und zweitem Faktor, die Anführungszeichen, in denen IONOS
seine TXT-Werte zurückgibt, und für beide der Fall, auf den es ankommt — ein
Wildcard-Auftrag und sein Apex schreiben denselben Recordnamen mit
verschiedenen Werten, und keiner darf den anderen wegräumen.

---

## 🔬 Development v0.1.0-develop.21 (22.09.2026)

*Das Tray-Icon ist unter Windows nach dem Install sofort da, und der Link zu
einem Dienst führt endlich dorthin, wo er hinführen soll.*

> **v0.1.0-develop.20 gibt es nicht zum Herunterladen.** Der Tag existiert, und
> control und relay liegen unter dieser Nummer auf der Registry, aber der Lauf
> kam nicht bis zum Release: der Speicher der Organisation war voll, und damit
> schlug das Hochladen der Client-Archive fehl. Was dort hineingehört hätte,
> steht hier. Wer `develop` fährt, holt sich `.21` — dort stimmen alle vier
> Images wieder überein.

### Neue Funktionen

- **Unter Windows steht das Tray-Icon direkt nach `wave install` da.** Bisher
  wurde dort nur ein Anmelde-Task registriert — das Icon kam also erst beim
  nächsten Ab- und Anmelden, oder man startete `wave tray` von Hand, und der
  Schlusshinweis musste genau das zugeben. Jetzt startet es sofort, so wie es
  launchd und systemd auf den anderen beiden ohnehin tun. Es bleibt ein
  *optionaler* Schritt: ein Eingabeaufforderungs-Fenster als Administrator
  eines anderen Kontos kann keine fremde Sitzung bespielen, und ein Icon, das
  nicht startet, ist kein Tunnel, der gescheitert ist.
- **Das Icon verschwindet nicht mehr nach drei Tagen.** Der Aufgabenplaner
  beendet eine Aufgabe ohne ausdrückliche Zeitangabe nach drei Tagen, und auf
  einem Laptop ließ er sie im Akkubetrieb meist gar nicht erst starten — beides
  Voreinstellungen, die sich nur über eine Definitionsdatei abschalten lassen,
  und beides Fehlerbilder, die man morgens ohne Anhaltspunkt vorfindet. Ein
  Absturz führt jetzt außerdem zu einem Neustart statt zum Ende.
- **Der Link zu einem Dienst spricht das Protokoll seines Ingress.** Die
  Oberfläche baute jede Dienstadresse als `https`, und bei einem Cluster, der
  einen davon im Klartext ausliefert, ging der Link ins Leere. Ob TLS beendet
  wird, weiß nur der Cluster — es hängt am Ingress beziehungsweise am Listener
  des Gateways —, und er sagt es jetzt: Oberfläche und `admin.ts services`
  bauen den Link daraus. Wird ein Name über beide Wege bedient, gewinnt
  `https`.

### Wichtig zu wissen

- **Eine Version entsteht erst, wenn der Tunnel im Test wirklich hochkommt.**
  Die End-to-End-Tests — zwei Knoten im Tunnel, ein Gerät in zwei Waves, Hole
  Punching durch zwei NATs, Rückfall aufs Relay — laufen jetzt im
  Release-Lauf und halten Images und Binaries auf. Vorher liefen sie neben dem
  Release auf Pull Requests, konnten also rot sein, während eine Version
  herausging. Der Preis dafür steht in derselben Zeile: auf einen Push oder
  Pull Request reagiert nichts mehr, Prüfungen vor dem Commit sind damit
  Handarbeit.

---

## 🔮 Development v0.1.0-develop.19 (21.09.2026)

*Ein Gerät bekam die Adresse eines Dienstes -- und unter Windows kam daraufhin
gar kein Tunnel mehr hoch.*

### Fehlerbehebungen

- **Ein neues Gerät konnte die Adresse eines Dienstes bekommen.** Geräte und
  Dienste teilen sich in einem Wave eine Nummerierung, aber nur die Dienste
  wurden mit Blick auf beide Seiten vergeben. Ein Gerät, das nach einem Dienst
  dazukam, landete deshalb womöglich auf dessen Adresse -- und das fiel nicht
  dort auf, sondern auf ebendiesem Gerät, als etwas, das nach Netz aussieht:
  Der Tunnel kam nicht hoch, weil die Route für diese Adresse mit der eigenen
  Adresse kollidierte. Neue Geräte bekommen jetzt Adresse und Namen, die noch
  niemand hält; ein Gerät kann sich damit auch nicht mehr so nennen wie ein
  Dienst.
- **Unter Windows scheiterte der Start an einer Route, die schon da war.**
  Windows legt zu jeder Adresse eines Adapters selbst eine Route an. Der Client
  zählte die nicht mit, legte sie ein zweites Mal an, und die Absage darauf
  brach den ganzen Start ab. Angelegt wird jetzt nur, was fehlt.
- **Ein gescheiterter Start räumt hinter sich auf.** Vorher blieben Interface,
  Port, Adressen und Routen liegen; der nächste Versuch scheiterte dann an den
  Resten des vorigen statt an dem, was wirklich schiefging -- unter Windows
  dauerhaft, weil eine liegengebliebene Route dort jeden weiteren Versuch
  abweist.

---

## 🔬 Development v0.1.0-develop.18 (21.09.2026)

*Windows holt beim Tray auf.*

### Neue Funktionen

- **Das Tray-Fenster gibt es jetzt auch unter Windows.** Ein Linksklick aufs
  Icon öffnet dieselbe Karte, die Linux und macOS schon zeigen: oben der
  Gerätename, darunter jeder Wave mit einem eigenen Schalter zum Verbinden und
  Trennen, darunter die Maschinen mit Adresse, Namen und dem Weg, über den sie
  gerade erreicht werden — samt Knopf, der den Namen in die Zwischenablage
  legt. Vorher fiel der Linksklick dort ins Leere und alles hing am Menü der
  rechten Maustaste; das gibt es unverändert weiter. Das Fenster verschwindet,
  sobald man sich etwas anderem zuwendet, und auf Escape.

  Ungeprüft auf echter Hardware — hier steht keine Windows-Maschine. Geprüft
  ist, wo jedes Element landet und was ein Klick darauf auslöst.

---

## 🔬 Development v0.1.0-develop.17 (21.09.2026)

### Fehlerbehebungen

- **Die Ereignisliste des Clients ist wieder brauchbar.** Sie bestand zuletzt
  fast nur aus `socket error (ignored): unknown` — einer Meldung ohne Inhalt,
  die im Sekundentakt kam und die acht Zeilen verdrängte, für die die Liste da
  ist. Ursache sind ICMP-Ablehnungen von Adressen, die ein Peer angeboten hat
  und die von hier aus nicht erreichbar sind; das ist normal. Sie werden jetzt
  gezählt, und höchstens einmal pro Minute steht dort, wie viele es waren.

---

## 🔬 Development v0.1.0-develop.16 (21.09.2026)

*Zwei kleine Dinge in der Oberfläche, die vorher fehlten.*

### Neue Funktionen

- **Ein Dienst ist jetzt anklickbar.** Unter dem Connector steht seine Adresse
  als vollständige URL und führt direkt dorthin — erreichbar für jeden im Wave
  und für sonst niemanden, denn außerhalb löst der Name nicht einmal auf.
- **Der Name eines Waves lässt sich ändern**, von Eigentümer und
  Administratoren, in der Wave-Karte über der Domain. Das ist der billige
  Schritt: kein Gerät kennt den Namen, es muss also auch keines etwas
  übernehmen. Anders als beim Wechsel der Domain, bei dem jedes Gerät eine neue
  Netzkarte braucht.

---

## 🔬 Development v0.1.0-develop.15 (21.09.2026)

*Die Dienste eines Clusters sind jetzt auch zu sehen — und der Weg dorthin
funktioniert im echten Cluster.*

### Neue Funktionen

- **Die Oberfläche zeigt die Dienste eines Connectors.** Unter dem Gerät
  stehen die Namen, die es beantwortet, mit ihrer Adresse im Wave; am
  Gerätenamen sagt ein Abzeichen, wie viele es sind. Vorher sah ein Connector
  aus wie eine Maschine, die beigetreten ist und seitdem nichts tut — die
  Dienste waren in der Netzkarte, in den Routen und im Resolver, nur nirgends
  zu sehen.

### Fehlerbehebungen

- **Der interne Ingress-Controller antwortete auf alles mit 404.** Ihm fehlte
  ein Leserecht, ohne das er seine Konfiguration nie veröffentlicht — und das
  stand nirgends im Log, sondern nur als wiederholter Rechte-Fehler zu einer
  Ressource, die mit Ingresses nichts zu tun hat.

---

## 🔬 Development v0.1.0-develop.14 (21.09.2026)

*Das erste Mal, dass ein Cluster wirklich einen Dienst in einen Wave gestellt
hat — und die Fehler, die dabei sichtbar wurden.*

### Fehlerbehebungen

- **Ein Dienst aus dem Cluster war nicht erreichbar.** Name und Adresse kamen
  an, jedes Gerät hatte die Route, und trotzdem antwortete nichts: Der
  Connector hielt die Adressen seiner Dienste für seine eigenen und leitete sie
  deshalb nicht weiter — das Paket blieb bei ihm liegen. Aufgefallen ist das
  erst im echten Cluster, weil es den Fehler ohne Dienste gar nicht gibt.

### Neue Funktionen

- **Die Clusterseite bringt ihren eigenen Ingress-Controller mit** (Traefik,
  Klasse `wave`, nur ClusterIP), und davor eine Regel, die nur den Connector
  durchlässt. Erst das macht „nur aus dem Wave erreichbar" wahr: wave kann
  einen Dienst erreichbar machen, unerreichbar machen muss der Cluster. Wer
  schon einen internen Controller hat, nimmt diesen heraus.
- **Der Connector behält seine Anmeldung.** Er läuft als StatefulSet mit einem
  Volume, heißt dauerhaft `wave-connector-0` und hinterlässt nicht mehr bei
  jedem Rollout ein weiteres Gerät in der Wave, um das sich jemand kümmern
  muss.

---

## 🔬 Development v0.1.0-develop.13 (21.09.2026)

*Das Kustomize-Setup ist einmal auf einem echten Cluster gelaufen — und das
hat es verändert.*

### Neue Funktionen

- **Die Datenbank gehört zum Setup.** `deployment/server` bringt Postgres mit,
  statt es als Zusatz anzubieten: ein Wave braucht eine Datenbank, und eine
  optionale hieß, dass jedes Overlay daran denken muss. Was ein einzelner Pod
  mit einem Volume nicht kann — Backup, Failover, Point-in-Time-Restore —,
  steht dort, wo er definiert ist; der Patch, der ihn für einen verwalteten
  Dienst wieder herausnimmt, liegt im Prod-Overlay bereit.
- **Zugang zu den privaten Images.** Jeder Pod nennt ein Image-Pull-Secret, und
  jedes Overlay erzeugt es aus einer `dockerconfig.json` neben seiner
  `kustomization.yaml` — bisher konnte nur ziehen, wer die Images öffentlich
  hatte.
- **STUN ohne Load Balancer.** Wo die Plattform kein UDP über ihren Load
  Balancer trägt — bei Hetzner etwa —, geht STUN im Prod-Overlay direkt über
  einen `hostPort` auf den Knoten. Das ist sogar der bessere Weg: ohne
  kube-proxy im Pfad kann nichts die reflexive Adresse verfälschen. Der Preis
  steht daneben: der Pod ist damit an den Knoten gebunden, dessen Adresse die
  Geräte kennen.

### Fehlerbehebungen

- **Der Relay startete in Kubernetes gar nicht.** Ein Service namens
  `wave-relay` lässt Kubernetes die alte Docker-Link-Variable
  `WAVE_RELAY_PORT=tcp://…` setzen — und genau daraus liest der Relay seinen
  Port. Er endete mit „options.port … Received NaN", bevor er lauschte. Diese
  Variablen sind jetzt in allen Pods abgeschaltet; gefunden wird hier alles
  über DNS.
- **Das dokumentierte `kubectl exec` zum Anlegen eines Kontos brauchte `-it`.**
  `admin.ts set-password` fragt das Passwort auf stdin ab; ohne Terminal bekam
  es eine leere Pipe und schob es auf die Passwortlänge.

---

## 🔬 Development v0.1.0-develop.12 (21.09.2026)

*Ein Wave stellt jetzt Zertifikate auf seine Gerätenamen aus, nimmt die Dienste
eines Kubernetes-Clusters auf — und lässt sich selbst auf Kubernetes betreiben.*

### Neue Funktionen

- **Gültige Let's-Encrypt-Zertifikate auf Gerätenamen.** `wave cert` holt für
  ein Gerät ein Zertifikat auf seinen Namen im Wave; der Dienst erneuert es von
  da an unbeaufsichtigt, in dem Fenster, das die CA vorschlägt (ARI), sonst bei
  zwei Dritteln der Laufzeit. `--hook 'systemctl reload caddy'` sagt, was danach
  neu geladen werden soll, `wave certs` zeigt, was das Gerät hält.
- **Der Control-Server schreibt in die Zone des Waves.** Ein auf die Zone
  beschränkter API-Token — Cloudflare oder Hetzner — wird einmal je Wave
  hinterlegt (`admin.ts set-dns-provider`) und beim Hinterlegen sofort
  ausprobiert; genau dieser Schreibtest ist zugleich die Domain-Verifikation.
  Gespeichert wird der Token nur verschlüsselt (`WAVE_DNS_SECRET`).
- **Oder von Hand, bei jedem Hoster** (`set-dns-provider <wave> manual`).
  `wave cert` druckt dann den TXT-Record, den es braucht, und wartet darauf;
  sobald er in der Zone steht, läuft die Ausstellung weiter. Nachgesehen wird
  bei den autoritativen Nameservern der Zone, damit ein Resolver, der die
  Abwesenheit des Records gecacht hat, nicht eine Stunde lang blockiert.
  Ctrl-C ist dabei ungefährlich: derselbe Auftrag wird beim nächsten
  `wave cert` weitergeführt.
- **Ein Kubernetes-Cluster kann Dienste in den Wave stellen** (D11). Ein
  `Ingress` mit `ingressClassName: wave` bekommt einen Namen und eine eigene
  Adresse im Wave; erreichbar ist er dann genau über den Wave und sonst
  nirgends. Dafür gibt es `apps/connector` (hält den Tunnel, leitet weiter) und
  `apps/operator` (liest die Ingresses) samt Manifesten in
  `deployment/cluster/`. Im Cluster gefahren wurde das noch nicht.
- **Kustomize-Setup für den ganzen Stapel** (`deployment/`): Control-Server,
  Frontend und Relay in `deployment/server`, Connector und Operator in
  `deployment/cluster` — zwei Bäume, weil sie in verschiedenen Clustern laufen.
  Dazu veröffentlicht ein Release jetzt auch die Images `web` und `connector`,
  nicht mehr nur `control` und `relay`.
- **Pre-Auth-Keys** (`admin.ts auth-key <wave>`, `wave login --auth-key`):
  Enrolment ohne Browser, für Maschinen, an denen niemand sitzt. Einmalig,
  ablaufend und widerrufbar, auf Wunsch wiederverwendbar.
- **Ein Wave lässt sich löschen** — vom Eigentümer, und nur mit getipptem
  Namen. Jeder andere Schnitt ist umkehrbar, dieser nicht: jedes Gerät verliert
  seine Anmeldung, die Adressen fallen zurück und die Domain wird wieder frei.
  Auf der Shell heißt es `admin.ts delete-wave <wave>` und nennt vorher, wie
  viele Geräte und Mitglieder daran hängen.

### Wichtig zu wissen

- **Ein Dienst ist eine Adresse, kein Knoten.** Er hat keine Schlüssel und ist
  kein WireGuard-Peer: seine Adresse steht in den `allowedIps` des Connectors,
  und damit routet ihn jedes Gerät, ohne etwas Neues zu lernen.
- **Der private Schlüssel entsteht auf dem Gerät und bleibt dort.** Zum Server
  geht nur der Zertifikatsantrag, zurück kommt die öffentliche Kette — und kein
  Gerät bekommt je ein DNS-Token, denn wer `_acme-challenge` schreiben darf,
  darf die ganze Zone schreiben.
- **Ausgestellt wird auf den eigenen Gerätenamen.** Ein Wave unter dem
  Platzhalter `.internal` bekommt prinzipiell keines — dafür muss erst eine
  eigene Domain eingetragen sein.
- **Ein Wildcard braucht die Freigabe des Betreibers**
  (`admin.ts allow-wildcard <wave> <gerät>`), dann holt ihn
  `wave cert --wildcard` samt dem Namen der Zone selbst. Der Grund für die
  Freigabe: `*.wave.example.com` gehört keinem Gerät, sondern allen — wer den
  Schlüssel hält, kann jeder Name im Wave sein. Gedacht ist er für *eine*
  Maschine mit mehreren Diensten; auf mehrere verteilt wäre er das Gegenteil
  von dem, wofür der Rest gebaut ist. Zurücknehmen geht mit `deny-wildcard`.
- **Von Hand heißt auch: Erneuerung von Hand.** Der Dienst meldet dann, welcher
  Record fehlt, und versucht es später wieder — unbeaufsichtigt erneuert nur,
  wer einen Provider-Token hinterlegt hat.
- **Vorgabe ist das Staging-Verzeichnis von Let's Encrypt.** Auf die echte
  Ausstellung schaltet `WAVE_ACME_DIRECTORY` um; deren Rate Limits verbrennt ein
  Fehlversuch für eine Woche.
- **Jeder ausgestellte Name landet dauerhaft in den öffentlichen CT-Logs.**
  Deshalb wird nur auf Zuruf ausgestellt und nicht für jedes Gerät automatisch.

---

## 🔬 Development v0.1.0-develop.6 (17.09.2026)

*Die Domain eines Waves gehört jetzt seinem Eigentümer — sie wird beim Anlegen
angegeben statt vergeben.*

### Neue Funktionen

- **Beim Anlegen eines Waves wird nach Name und Domain gefragt.** Der erste
  Login legt kein Netz mehr ungefragt an: er führt auf ein Formular, und erst
  das Absenden erzeugt den Wave. Vorbelegt ist `<name>.wave.internal` — wer
  keine eigene Domain hat, behält das einfach und ändert nichts an seinem
  Vorgehen.
- **Eine eigene Domain benennt die Geräte.** Trägt man dort `wave.example.com`
  ein, heißt der Laptop `laptop.wave.example.com`. Das ist der Schritt, ohne
  den es später kein öffentliches HTTPS-Zertifikat auf einen Gerätenamen geben
  kann: für die Platzhalter-Domain `*.wave.internal` ist das grundsätzlich
  nicht möglich, weil sie niemandem gehört. Die Zertifikate selbst gibt es
  weiterhin nicht — nur die Voraussetzung dafür.
- **Die Domain lässt sich später wechseln**, in der Wave-Karte der Oberfläche
  für Eigentümer und Administratoren, auf der Shell des Servers mit
  `admin.ts set-domain <wave> <domain>`. Verbundene Geräte übernehmen die neuen
  Namen mit der nächsten Netzkarte. Zu wissen ist dabei: der Wechsel benennt
  **jedes** Gerät im Wave um.
- **`wave status` bleibt offen und zeichnet mit.** Pfad, Laufzeit und das Alter
  des letzten Handshakes aktualisieren sich im Sekundentakt, bis Strg-C — diese
  Werte sagen erst etwas, wenn man sie sich bewegen sieht. Für Skripte und die
  einzelne Momentaufnahme gibt es weiterhin `wave status --once`, und am Rohr
  verhält sich das Kommando unverändert.

### Fehlerbehebungen

- **Es entsteht kein Wave mehr, den niemand bestellt hat.** Weil die Anmeldung
  selbst keinen anlegt, kann auch keiner nebenbei entstehen — etwa wenn man
  sich anmeldet, bevor man eine Einladung in ein fremdes Netz öffnet. Vorher
  entschied die Reihenfolge zweier Klicks, ob man hinterher einen Wave zu viel
  hatte.
- **Eine schon belegte Domain wird benannt, nicht mit einem Serverfehler
  quittiert.** Zwei Waves können nicht dieselbe Zone beantworten; der Versuch
  scheiterte bisher unverständlich, jetzt sagt die Seite, was los ist.
- **Das erste Gerät eines frischen Kontos läuft nicht mehr ins Leere.**
  `wave login` führt durch Anmeldung, Wave-Formular und Gerätefreigabe
  hindurch; vorher endete die Freigabe mit einer Fehlermeldung, weil es noch
  kein Netz gab, in das das Gerät gehört hätte.

---

## 🔬 Development v0.1.0-develop.5 (17.09.2026)

### Neue Funktionen

- **Ein einzelnes Gerät lässt sich entfernen**, ohne das Mitglied mit
  hinauszuwerfen — für die Maschine, die verloren, verkauft oder irgendwo
  stehen geblieben ist, also gerade die, auf der `wave logout` niemand mehr
  ausführen kann. In der Geräteliste steht dafür ein Knopf, sichtbar für
  Eigentümer und Admins; auf der Shell des Servers gibt es
  `admin.ts devices <wave>` und `admin.ts remove-device <wave> <name|id>`. Das
  entfernte Gerät wird dabei getrennt, nicht bloß vergessen.

### Fehlerbehebungen

- **Die Verbindung zu einem Peer wechselt nicht mehr ständig zwischen direkt
  und Relay.** Über WLAN schwankt die gemessene Laufzeit desselben Pfades
  leicht zwischen 14 und 110 ms; entschieden wurde bisher auf der letzten
  Messung, und damit wechselte der Pfad bei fast jeder Sondierung. Jetzt zählt
  ein gleitender Mittelwert, und der Pfad, der den Verkehr schon trägt, gibt
  ihn nur an einen deutlich besseren ab. Von einem Pfad, der nicht mehr
  antwortet, fällt der Verkehr weiterhin sofort herunter.

---

## 🔬 Development v0.1.0-develop.4 (17.09.2026)

*Behebt, dass `wave login` den Freigabe-Link nicht mehr anzeigte.*

### Fehlerbehebungen

- **`wave login` zeigt den Freigabe-Link wieder an.** Lief ein Dienst, gab das
  Kommando gar nichts aus und wartete bis zu 15 Minuten stumm — ausgerechnet
  auf das Öffnen des Links, den es hätte anzeigen sollen. Unter Windows fiel
  das ab v0.1.0-develop.3 auf, weil es dort erstmals einen laufenden Dienst
  gibt; unter Linux und macOS betraf es jeden, der den Dienst installiert hatte.
- **`wave up` sagt jetzt, wenn es etwas ablehnt.** Wurde ein Wave nicht
  eindeutig benannt oder war die Adresse keine, entschied der Dienst das für
  sich und die Ausgabe schwieg dazu.

---

## 🔬 Development v0.1.0-develop.3 (17.09.2026)

*Macht den Windows-Client einrichtbar — bisher ließ er sich überhaupt nicht in
Betrieb nehmen — und legt jedem Archiv bei, was der Tunnel braucht.*

### Nichts mehr nachinstallieren

- **wireguard-go liegt jetzt in jedem Archiv bei**, für Linux, macOS und
  Windows in der jeweils passenden Architektur; unter Windows zusätzlich
  `wintun.dll`. `wave install` legt beides neben das Binary — der Dienst läuft
  als root beziehungsweise LocalSystem und findet nichts, was nur im PATH des
  Benutzers steht. Das `go install golang.zx2c4.com/wireguard@latest` aus der
  Einrichtung entfällt damit.
- **Fehlt eine der beiden Dateien, sagt `wave install` es und endet mit einem
  Fehler**, statt eine Einrichtung zu melden, aus der kein Tunnel werden kann.

### Windows

- **Der Client lässt sich einrichten und trägt einen Tunnel.** Bisher scheiterte
  `wave login` mit „Diese Sicherheitskennung kann nicht als Besitzer des Objekts
  zugeordnet werden", und `wave install` legte einen Dienst an, der nie startete.
  Beides hatte dieselbe Ursache: der Tunnel muss als LocalSystem laufen, und ein
  Prompt „als Administrator" genügt dafür nicht.
- **Eingerichtet wird jetzt eine geplante Aufgabe statt eines Dienstes.** Sie
  läuft als LocalSystem beim Systemstart und kommt nach einem Absturz von selbst
  wieder. Nachsehen lässt sie sich mit `schtasks /query /tn "wave daemon"`, nicht
  in `services.msc`. Beim Beenden werden die Waves erst ordentlich abgebaut,
  damit keine DNS-Regeln in der Registry zurückbleiben.
- **`wave install` sagt jetzt, wenn etwas schiefgegangen ist.** Zuvor meldete es
  „installed and running" und endete erfolgreich, auch wenn jeder einzelne
  Schritt gescheitert war — und die Fehlermeldungen der Windows-Werkzeuge kamen
  als nackte Zahlen heraus.

### Was weiterhin fehlt

Die Liste aus v0.1.0-develop.1 gilt unverändert, bis auf den ersten Punkt:
wireguard-go und `wintun.dll` liegen jetzt bei. **Der Windows-Client ist
weiterhin nie auf echter Hardware gelaufen** — auch das hier Beschriebene ist
geprüft, soweit sich das ohne Windows-Maschine prüfen lässt.

---

## 🔬 Development v0.1.0-develop.1 (17.09.2026)

*Die erste Version überhaupt. Sie ist zum Ausprobieren gedacht, nicht für den
Dauerbetrieb — siehe „Was noch fehlt" am Ende dieses Abschnitts.*

### Das Netz

- **Geräte finden sich selbst und verbinden sich direkt.** Jedes Gerät meldet
  sich bei einem Control-Server an und bekommt eine signierte Netzkarte; den
  Tunnel bauen die Geräte danach untereinander auf, ohne dass Verkehr über den
  Server läuft.
- **Auch hinter NAT, ohne Portfreigabe.** Zwei Geräte hinter getrennten Routern
  stanzen sich gegenseitig einen Weg; keine Konfiguration am Router nötig.
- **Relay als Rückfallebene.** Wo ein direkter Weg unmöglich ist — etwa hinter
  symmetrischem NAT — läuft die Verbindung über ein Relay, verschlüsselt wie
  jede andere. Taucht später doch ein direkter Weg auf, wird ohne Abriss
  umgeschaltet.
- **Namen statt Adressen.** `ping laptop` findet das Gerät im eigenen Wave.
  Rückwärtsauflösung inklusive, damit nichts mehr auf Namensabfragen wartet,
  die niemand beantwortet. Nur die Namen des Waves werden umgeleitet, die
  übrige Namensauflösung des Rechners bleibt unangetastet.

### Anmelden und verwalten

- **Anmeldung im Browser**, per Passwort oder über einen OIDC-Anbieter.
- **Mehrere Menschen in einem Wave.** Rollen (Eigentümer, Admin, Mitglied),
  Einladungen per einmaligem Link, und das Entfernen eines Mitglieds nimmt
  dessen Geräte mit.
- **Weboberfläche** für Geräte, Waves, Mitglieder und Einladungen.
- **Ein Gerät kann in mehreren Waves gleichzeitig sein** — etwa einem privaten
  und einem beruflichen, auf verschiedenen Servern, mit getrennten Schlüsseln.

### Auf dem eigenen Rechner

- **Ein einziges Binary** für alles: `wave up`, `wave status`, `wave login`,
  `wave profiles`, dazu Dienst und Tray-Icon. `wave install` richtet die
  Maschine ein, beigetreten wird danach mit `wave login <server-url>`.
- **Tray-Icon** unter Linux und macOS, mit einem Fenster, in dem sich jeder
  Wave einzeln schalten lässt.
- **Windows** ist neu dazugekommen: Tunnel, Adressen, Routen, Split-DNS,
  Windows-Dienst und Tray-Icon.
- **Fertige Binaries** hängen an diesem Release — Linux, macOS und Windows,
  jeweils für amd64 und arm64, mit Prüfsummen.
- **Server als Container-Images** für Control und Relay, für amd64 und arm64.

### Was noch fehlt

- **wireguard-go wird nicht mitgeliefert** und muss vorhanden sein
  (`go install golang.zx2c4.com/wireguard@latest` oder das Paket der
  Distribution). Unter Windows zusätzlich `wintun.dll`.
- **Der Windows-Client ist nie auf echter Hardware gelaufen.** Er ist gebaut
  und geprüft, soweit sich das ohne Windows-Maschine prüfen lässt — mehr nicht.
  Unter Windows fehlt außerdem das Fenster hinter dem Tray-Icon; dort trägt das
  Menü alles.
- **Keine Zugriffsregeln.** Alle Geräte aller Mitglieder eines Waves sehen sich
  gegenseitig.
- **Keine Zertifikate und keine automatische Domain-Einrichtung.** Namen
  funktionieren im Wave, öffentliche Zertifikate dafür gibt es noch nicht.
- **Keine Clients für iOS und Android.** Wie sie gebaut würden, ist entschieden
  und dokumentiert, gebaut sind sie nicht.

---

## Release-Prozess

Features durchlaufen die Phasen sequentiell, bevor sie alle Nutzer erreichen:

```
🔬 Development  →  🧪 Insiders  →  ✅ Stable
   (Vorabbau)      (Early Adopter)   (Alle Nutzer)
```

| Phase | Zielgruppe | Beschreibung |
|-------|------------|--------------|
| 🔬 **Development** | Entwickler | Vorabbau zum Ausprobieren. Kann kaputt sein. |
| 🧪 **Insiders** | Early Adopter | Vorschau-Version zum Testen vor dem Stable-Release. |
| ✅ **Stable** | Alle Nutzer | Produktionsreife Version. |

**Hinweis:** Jeder Abschnitt listet nur die Änderungen, die **neu** in dieser
Phase sind.
