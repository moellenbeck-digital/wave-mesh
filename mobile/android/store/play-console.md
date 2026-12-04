# Play Console: Angaben zum Eintragen (wavemesh, `org.wavemesh.app`)

Für den Menschen, der die App in der Play Console anlegt. Alles unten ist aus dem Code der App abgeleitet
(Stand `main`, Belege im Anhang als `Datei:Zeile`). Wo eine Entscheidung nötig ist, steht **Entscheidung**.
Texte des Store-Eintrags stehen in [`listing.json`](listing.json), Grafiken und Screenshots siehe
[`README.md`](README.md).

## 1. Stammdaten der App

| Feld | Wert |
|---|---|
| App-Name | `wavemesh` (en-US: „wavemesh – self-hosted VPN“, de-DE: „wavemesh – eigenes Mesh-VPN“) |
| Standardsprache | Englisch (en-US), Übersetzung Deutsch (de-DE) |
| App oder Spiel / Preis | App, kostenlos |
| Kategorie | **Tools** (Werkzeuge); Tag „VPN“, falls die Console Tags anbietet |
| Kontakt-E-Mail (öffentlich) | `<KONTAKT-EMAIL>` (Platzhalter). **Entscheidung:** Die Datenschutzerklärung nennt `admin@moellenbeck-digital.io`; die Adresse wird im Store öffentlich angezeigt. |
| Website | https://wave-mesh.org |
| Anzeigen | Nein (die App enthält keine Werbung, `build.gradle.kts:77-98` hat keine Werbe-/Analyse-Bibliothek) |
| In-App-Käufe | Nein (keine Billing-Bibliothek, keine Berechtigung dafür) |
| Zielgruppe | 18+ (kein Angebot für Kinder; Families Policy entfällt) |
| App-Zugriff („App access“) | Eingeschränkt: Die App braucht einen wavemesh-Control-Server und eine Freigabe im Browser. Für die Prüfer eine Test-Adresse samt Zugang und Schritte angeben. **Entscheidung/offen:** Testserver und Testkonto bereitstellen. |
| Weitere Erklärungen | Regierungs-App: Nein · Finanzfunktionen: Nein · Gesundheits-App: Nein · Nachrichten-App: Nein · COVID-19: Nein |
| Neue Entwicklerkonten | Ein privates Konto, das nach 11/2023 angelegt wurde, braucht vor der Produktion einen Geschlossenen Test (12 Tester, 14 Tage). Ein Organisationskonto nicht. **Entscheidung:** welches Kontoart `Moellenbeck-Digital UG` hat. |

## 2. Datenschutzerklärung (URL)

Geprüft am 04.12. 20:46 Uhr (Berlin):

| URL | HTTP |
|---|---|
| https://wave-mesh.org/en/privacy | **200** |
| https://wave-mesh.org/datenschutz | **200** (deutsche, rechtsverbindliche Fassung) |
| https://wave-mesh.org/de/privacy | 308 → `/privacy` → **404** (nicht verwenden) |

- Play nimmt **eine** URL je App. Empfehlung: `https://wave-mesh.org/en/privacy` (Standardsprache Englisch); die
  englische Seite sagt selbst, dass nur die deutsche Fassung rechtsverbindlich ist. **Entscheidung:** oder
  `https://wave-mesh.org/datenschutz`.
- **Lücke vor dem Einreichen schließen:** Beide Seiten beschreiben nur „Die App für iPhone und iPad“ und
  erwähnen Android nicht (Suche nach „Android“: 0 Treffer). Play verlangt, dass die Erklärung die Datenverarbeitung
  *dieser* App abdeckt. Abschnitt auf „iPhone, iPad und Android“ erweitern (die Aussagen stimmen sachlich für
  Android, siehe Anhang A) und Google Play neben dem App Store als Bezugsquelle nennen. Die Website liegt nicht
  in diesem Repo.

## 3. Datensicherheit („Data safety“)

Maßstab: Play zählt Daten als „erhoben“, sobald sie das Gerät verlassen. Die App schickt nichts an
Moellenbeck Digital und enthält keine Analyse/Werbung (Anhang A1, A6); Daten gehen nur an den Control-Server,
den die Person eingibt, und, falls wir ihn betreiben („Run by us“), dort im Auftrag des Kunden verarbeitet (siehe
Datenschutzerklärung). Deshalb konservativ als „erhoben“ melden.

**Abschnitt „Datenerhebung und -weitergabe“**

| Frage | Antwort |
|---|---|
| Erhebt oder teilt die App Nutzerdaten? | Ja |
| Sind alle Daten bei der Übertragung verschlüsselt? | Ja. Der Tunnel ist WireGuard, die Control-Adresse ohne Schema wird zu `https://` (A3). **Entscheidung:** Die App erlaubt auch `http://`, wenn jemand es eintippt (`url.go:30`); wer das nicht will, muss es im Code sperren, bevor „Ja“ uneingeschränkt stimmt. |
| Können Nutzer die Löschung ihrer Daten beantragen? | Ja: in der App „Diesen Wave verlassen“ (Gerät wird am Server abgemeldet, lokale Schlüssel gelöscht, A5); sonst per E-Mail an den Betreiber des Control-Servers bzw. `<KONTAKT-EMAIL>`. Als Lösch-URL die Datenschutzerklärung angeben. |

**Erhobene Datentypen** (nur diese; alles andere in der Console „Nein“):

| Datentyp (Console) | Was konkret | Erhoben | Weitergegeben | Pflicht/optional | Zweck |
|---|---|---|---|---|---|
| Geräte- oder andere IDs | öffentliche Schlüssel (Maschinen-, Node-, Disco-Schlüssel), Gerätename (Standard: Gerätename/Modell, änderbar), erreichbare Netzwerkadressen (IP:Port) des Telefons; Betriebssystem als „other“ (A2) | Ja | Nein¹ | erforderlich (ohne sie kein Beitritt) | App-Funktionalität |

¹ **Entscheidung:** Der Empfänger ist der vom Nutzer gewählte Control-Server (Selbstbetrieb) oder wir im Auftrag des
Kunden. Das ist nach Googles Definition keine „Weitergabe“ an Dritte (Dienstleister im Auftrag); wer vorsichtiger
sein will, setzt „Weitergegeben: Ja“ (Zweck App-Funktionalität). Dasselbe gilt für die Einordnung der IP-Adresse:
Play kennt dafür keinen eigenen Typ; „Geräte- oder andere IDs“ ist die nächstliegende Wahl.

**Ausdrücklich nicht erhoben (Begründung):**

- Standort, Kontakte, Fotos, Kamera, Mikrofon, Dateien, SMS, Anrufe: keine Berechtigung im Manifest (A7); der
  QR-Link kommt als Intent `wavemesh://join` aus einer anderen App, die App nutzt die Kamera nicht.
- Name/E-Mail/Konto: die Anmeldung läuft im Browser auf der Seite des Control-Servers, nicht in der App (A2).
- App-Aktivität, Absturzberichte, Diagnosedaten: keine Übertragung. Das Protokoll liegt nur lokal und verlässt das
  Gerät nur, wenn die Person „Teilen“ wählt (A4).
- Verkehr durch den Tunnel (Inhalte und Ziele): wird nur auf dem Gerät verarbeitet und Ende-zu-Ende zu den
  eigenen Geräten verschlüsselt weitergeleitet, nicht gespeichert, nicht an uns gesendet („kurzzeitige
  Verarbeitung“, keine Erhebung). **Zu bestätigen durch das Dev-Team:** Android setzt den Resolver geräteweit
  (`mobile/README.md`, „Android setzt DNS geräteweit“); Namen außerhalb der Waves gehen laut README an die zuvor
  genutzten Upstream-Resolver weiter. Vor dem Einreichen prüfen, dass dabei nichts protokolliert oder an den
  Control-Server gesendet wird (`waveengine/resolver.go:85-110`).

**Abschnitt „Sicherheitsmaßnahmen“:** Verschlüsselung bei der Übertragung: Ja · Löschung beantragen: Ja · Unabhängige
Sicherheitsprüfung: Nein (nichts belegt) · Families Policy: Nein.

## 4. VpnService-Erklärung (Policy „VpnService“)

Die Console fragt unter *App-Inhalte → VpnService* (Formular heißt in der Console „Erklärung zu VPN-Diensten“)
nach Kernfunktion, Nutzen und Datenverwendung. Texte zum Einfügen (Englisch ist die Konsolensprache der Prüfer;
deutsche Fassung zur Gegenkontrolle):

**Frage „Ist die VPN-Funktion die Kernfunktion der App?“ → Ja.** Kategorie: Zugriff auf ein privates Netzwerk
(selbst gehostetes Mesh-VPN). Falls die Auswahl andere Namen trägt, die Option für „remote access to a private or
corporate network“ wählen.

**Beschreibung (EN):**

> wavemesh is a client for a self-hosted WireGuard mesh network. The app uses Android's VpnService as its core
> function: it creates one tunnel through which the phone reaches the other devices and services in the user's own
> private network ("wave"), directly from device to device or through a relay of that network. Only addresses
> that belong to the user's waves are routed into the tunnel. All traffic between the user's devices is encrypted
> end to end with WireGuard; neither the relay nor the control server can read it. The app does not collect, sell
> or share user data, shows no advertising, contains no analytics or tracking, and does not redirect or modify
> traffic of other apps for any other purpose. Before the first connection a full-screen statement explains what
> the VPN connects and which data the control server the user entered receives (device name, public keys, network
> addresses); only after that does Android show its own VPN consent dialog.

**Beschreibung (DE):**

> wavemesh ist der Client für ein selbst gehostetes WireGuard-Mesh. Die App nutzt Androids VpnService als
> Kernfunktion: Sie richtet einen Tunnel ein, über den das Telefon die anderen Geräte und Dienste im eigenen
> privaten Netz („Wave“) erreicht, direkt von Gerät zu Gerät oder über ein Relay dieses Netzes. Nur Adressen der
> eigenen Waves werden in den Tunnel geleitet. Der gesamte Verkehr zwischen den Geräten ist Ende-zu-Ende mit
> WireGuard verschlüsselt; weder Relay noch Control-Server können ihn lesen. Die App erhebt, verkauft oder teilt
> keine Nutzerdaten, zeigt keine Werbung, enthält keine Analyse oder Tracking und leitet den Verkehr anderer Apps
> nicht zu anderen Zwecken um oder verändert ihn. Vor der ersten Verbindung erklärt eine eigene Seite, was das VPN
> verbindet und welche Daten der eingegebene Control-Server erhält (Gerätename, öffentliche Schlüssel,
> Netzwerkadressen); erst danach zeigt Android seinen eigenen VPN-Dialog.

Die Aussagen sind im Code belegt: Hinweisseite vor der Erlaubnis (A8), `BIND_VPN_SERVICE` (A7), nur
Wave-Routen (A9), kein Werbe-/Analyse-Code (A6), `addDisallowedApplication(packageName)` hält nur die App selbst
aus dem Tunnel (A9).

**Video (Pflicht):** Für die VpnService-Erklärung **und** die Erklärung zu Vordergrunddiensten (Manifest
`foregroundServiceType="specialUse"`, Subtype `vpn`, `AndroidManifest.xml:73-79`) verlangt Play ein Video (YouTube,
„nicht gelistet“ genügt, Link eintragen). Drehbuch, ca. 1 Minute, Emulator oder Gerät, Sprache Englisch:

1. App neu starten: die Hinweisseite („What it connects / What your control server learns / What we do not do“)
   zeigen, auf „Continue“ tippen.
2. Control-Server eintragen, „Log in“, Freigabe im Browser, zurück in die App.
3. Systemdialog „VPN-Verbindungsanfrage“ von Android zeigen und bestätigen.
4. Tunnel läuft: Schlüsselsymbol in der Statusleiste und Benachrichtigung „the tunnel is running“, Dienste und
   Geräte in der App, ein Dienst wird geöffnet.
5. Einen Wave verlassen („Leave this wave“) und „Disconnect“.

**Vordergrunddienst-Erklärung (`FOREGROUND_SERVICE_SPECIAL_USE`):** Anwendungsfall „vpn“: Der Tunnel muss weiterlaufen,
wenn die Person die App verlässt (Kommentar `AndroidManifest.xml:4-6`); Text wie oben, dasselbe Video.

## 5. Inhaltseinstufung (IARC-Fragebogen)

Kategorie im Fragebogen: **Hilfsprogramm/Produktivität/Tools** (nicht Spiel, nicht soziale App). Antworten:

| Frage | Antwort | Grund |
|---|---|---|
| Gewalt, Blut, Gewalt gegen Tiere | Nein | kein solcher Inhalt |
| Sexuelle Inhalte, Nacktheit | Nein | – |
| Vulgäre Sprache/Obszönes | Nein | – |
| Drogen, Alkohol, Tabak (Darstellung/Verkauf) | Nein | – |
| Glücksspiel, Wetten, simuliert oder echt | Nein | – |
| Angst/Horror | Nein | – |
| Diskriminierende oder Hass-Inhalte | Nein | – |
| Nutzergenerierte Inhalte, Chat, Austausch zwischen Nutzern | Nein | die App hat weder Chat noch Beiträge; sie verbindet Geräte derselben Person/Organisation |
| Standort mit anderen teilen | Nein | kein Standortzugriff (A7) |
| Digitale Güter kaufen / Echtgeld | Nein | kein Billing |
| Persönliche Daten an Dritte weitergeben | Nein (siehe Abschnitt 3) | nur an den gewählten Control-Server |
| Unbeschränkter Internetzugang / Browser | Nein | Die App ist kein Browser; Dienst-Links öffnen im Standardbrowser bzw. Custom Tab (`WaveScreen.kt:518`). **Entscheidung:** Wenn die Console die Frage anders formuliert („Links in externe Seiten“), mit Ja und dem Hinweis „öffnet nur vom Nutzer eingetragene Adressen“ beantworten. |
| Digitale Güter (Lootboxen etc.) | Nein | – |

Erwartetes Ergebnis (nicht verbindlich, entscheidet IARC): USK 0 / PEGI 3 / ESRB Everyone.
E-Mail für das Zertifikat: `<KONTAKT-EMAIL>`.

## 6. Reihenfolge in der Console

1. App anlegen (Name, Sprache, App, kostenlos), Kategorie Tools, Kontakt, Datenschutz-URL (Abschnitt 2).
2. Store-Eintrag: Texte aus `listing.json` (en-US, dann Übersetzung de-DE), `icon-512.png`, `feature-graphic.png`,
   Handy-Screenshots aus `screenshots/<Sprache>/phoneScreenshots/`.
3. App-Inhalte: Datenschutz, Anzeigen, App-Zugriff, Inhaltseinstufung (5), Zielgruppe, Datensicherheit (3),
   Vordergrunddienste und VpnService (4, Video nötig), Regierungs-/Finanz-/Gesundheits-Erklärungen.
4. Erstes Bundle von Hand in einen Test-Track hochladen (siehe `mobile/README.md`, Vorbedingungen von `play.yml`).

---

## Anhang: Belege (Datei:Zeile, Stand `main`)

Pfade relativ zu `mobile/`; `K` = `android/app/src/main/kotlin/org/wavemesh/app`, `M` = `android/app/src/main/AndroidManifest.xml`.

**A1 – Was das Gerät verlässt: nur zum Control-Server, Relay und zu Peers**

- `core/waveproto/control.go:7-18`: Registrierung sendet `machineKey`, `nodeKey`, `discoKey`, `hostname`, `os` (`"other"` für Telefone), optional `authKey`.
- `K/Pages.kt:254-256` und `res/values/strings.xml` (`disclosure_*`): die App sagt dasselbe vor der ersten Verbindung.
- `core/waveproto/netmap.go:47`: STUN-Server und Relays kommen aus der Netzkarte des Control-Servers; im Code (Go und Kotlin) steht kein fester Fremdhost (Suche nach Google/Cloudflare/Firebase/Sentry/Analytics: nur das Wort „advertising“ in einem Text).

**A2 – Keine Konten/Anmeldedaten in der App**

- `K/WaveVpnService.kt:238-241`: der Dienst gibt nur den Freigabe-Link weiter; die App öffnet ihn im Browser (`K/MainActivity.kt` `openApproval`, Custom Tab). Kein Formular für Name, E-Mail oder Passwort in der App.

**A3 – Verschlüsselung bei der Übertragung**

- `core/waveengine/url.go:24`: eine Adresse ohne Schema wird `https://…`; `url.go:30` lässt `http` und `https` zu (siehe Entscheidung in Abschnitt 3).
- Tunnel: WireGuard (`mobile/README.md`, „Der Zuschnitt“; Go-Kern mit wireguard-go); Relay-Verkehr ist ebenfalls WireGuard-verschlüsselt.

**A4 – Lokale Speicherung, Protokoll**

- `K/WaveState.kt:10-17,28-34`: Enrolment mit drei privaten Schlüsseln je Wave in `EncryptedSharedPreferences` (AES256-SIV/GCM, Master-Key im Keystore).
- `K/WaveVpnService.kt:228-234`: `saveState` schreibt dorthin.
- `M:17`: `allowBackup="false"`, die Schlüssel landen in keinem Backup.
- `K/WaveLog.kt:23-24`: Protokolldatei, auf 512 KiB begrenzt, nur lokal; `K/Pages.kt:206` und `K/WaveNavigation.kt:166` (`ACTION_SEND`): Weitergabe nur auf Wunsch der Person.
- `K/WaveModel.kt:90,288` und `K/Support.kt:107`: zuletzt gemeldeter Status in den privaten Einstellungen der App (`MODE_PRIVATE`), nicht übertragen.

**A5 – Löschung**

- `K/WaveVpnService.kt:287-290`: `logout` ruft den Kern.
- `core/waveengine/engine.go:690-737`: entfernt das Profil aus dem Zustand (`:704-708`), meldet das Gerät am Server ab (`:727`, höchstens 10 s, „best effort“), baut den Wave ab und speichert den Zustand ohne die Schlüssel (`:736`). Auf dem Server bleibt, was der Betreiber dort hält; Löschwünsche gehen an ihn.
- App löschen entfernt den Rest (kein Backup, `M:17`).

**A6 – Keine Werbe-/Analyse-/Tracking-Bibliothek**

- `android/app/build.gradle.kts:77-98`: Abhängigkeiten sind AndroidX (core, activity, compose, browser, security-crypto), das eigene `wavemobile.aar` und Testbibliotheken. Keine Google-Play-Dienste, kein Firebase, kein Werbe-SDK.

**A7 – Berechtigungen**

- `M:7-14`: `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_SPECIAL_USE`, `INTERNET`, `ACCESS_NETWORK_STATE`, `POST_NOTIFICATIONS` (Statusmeldung des Tunnels), `RECEIVE_BOOT_COMPLETED` („Automatisch verbinden“).
- `M:72`: `WaveVpnService` verlangt `BIND_VPN_SERVICE`; `M:73-79`: Vordergrundtyp `specialUse`, Subtype `vpn`.
- `M:41`: Link-Schema `wavemesh://join` (füllt nur den Server vor, tritt nichts still bei, `K/MainActivity.kt` `takeInvite`).
- Keine Standort-, Kamera-, Kontakt-, Speicher- oder Telefonberechtigung.

**A8 – Hinweisseite vor der VPN-Erlaubnis**

- `K/MainActivity.kt:60-66,115`: `disclosureAccepted.v1` steuert die Seite; ohne Zustimmung gelangt man nicht zur App.
- `K/Pages.kt:256-` (`DisclosurePage`): Inhalt aus `disclosure_*` (verbindet, Control-Server erfährt, was wir nicht tun); `disclosure_next`: danach fragt Android.
- `K/MainActivity.kt` `askForConsent` → `VpnService.prepare`: Systemdialog erst danach.

**A9 – Routen und Selbstausschluss**

- `core/wavesettings/settings.go:99-184`: Routen stammen aus den Waves (keine Default-Route).
- `K/WaveVpnService.kt:82`: `addDisallowedApplication(packageName)` hält die App selbst aus dem Tunnel; `:210`/`protectSocket`: der Kern schützt seine Sockets vor dem eigenen Tunnel.
