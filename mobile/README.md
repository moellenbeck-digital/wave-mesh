# wave auf dem Telefon (D10 / M10)

Ein gemeinsamer Kern in Go, die Oberfläche nativ. Warum überhaupt Go und nicht
der vorhandene Client, steht in [`docs/PLAN.md`](../docs/PLAN.md) unter D10: auf
iOS und Android gibt es kein `Bun.spawn`, kein `ip`, kein `resolvectl`, kein
`Bun.udpSocket` — und die iOS-Tunnel-Extension ist bei rund 50 MB gedeckelt, was
eine JS-Runtime darin ausschließt. Portabel ist allein der Vertrag.

```
mobile/
  core/      Go-Kern: alles, was entscheidet. Läuft unter `go test`.
  fixtures/  erzeugt die Vergleichsdaten aus der TypeScript-Seite
  ios/       NEPacketTunnelProvider und SwiftUI
  android/   VpnService und Compose
  build.sh   bindet den Kern (`ios`, `android`), oder prüft ihn (`check`)
```

## Befehle

```bash
./mobile/build.sh check      # gofmt, go vet, go test -race und gobind — braucht kein Telefon
./test/e2e/mobile-core.sh             # der Kern an einem echten TUN, zwei Waves, ein Interface
./test/e2e/mobile-nat.sh              # derselbe Kern durch zwei NATs: direkter Pfad
./test/e2e/mobile-nat.sh --symmetric  # ... und über das Relay, wo Punching nicht geht
./mobile/build.sh ios        # Wavemobile.xcframework (nur auf macOS, braucht Xcode)
./mobile/build.sh android    # wavemobile.aar (braucht ANDROID_HOME mit NDK)
./mobile/build.sh clean

cd mobile/fixtures && bun run generate   # Vergleichsdaten neu erzeugen
```

Weder `.xcframework` noch `.aar` liegen im Repo: je rund 30 MB übersetztes Go,
beide aus dem Quellbaum daneben reproduzierbar. Gepinnt ist die Eingabe —
`core/go.mod` hält wireguard-go, die Krypto-Bibliothek *und* gomobile selbst,
Letzteres als Tool-Abhängigkeit. Eine zweite Nummer im Shell-Skript wäre eine
zweite Stelle zum Vergessen.

## Oberfläche und lokale UI-Prüfung (29.11.2026)

Dienste, Geräte, Diagnose und Einstellungen sind getrennte Aufgaben. iPhone und
Android-Telefon verwenden untere Navigation; iPad und breite Android-Fenster
seitliche Navigation und Verzeichnis/Details nebeneinander. Die Wave-Auswahl
verwendet Profil-IDs, nicht die Server-URL. Suche, Dienstdetails und System-Teilen
benötigen keine Erweiterung des Go-Statusvertrags. Bestehende gespeicherte Daten
bleiben lesbar. Lokales Hosting und Pier-Veröffentlichung sind Desktop-Aufgaben;
Mobilgeräte nutzen die angebotenen Dienste.

```bash
# Nach ./mobile/build.sh ios und xcodegen in mobile/ios:
xcodebuild -project mobile/ios/Wave.xcodeproj -scheme Wave \
  -destination 'platform=iOS Simulator,name=iPhone 17' CODE_SIGNING_ALLOWED=NO test

# Nach ./mobile/build.sh android, mit JAVA_HOME und ANDROID_HOME:
mobile/android/gradlew -p mobile/android \
  '-Dorg.gradle.jvmargs=-Xmx3g -XX:MaxMetaspaceSize=1g' \
  :app:testDebugUnitTest :app:lintDebug :app:connectedDebugAndroidTest
```

Die Android-UI-Tests verwenden gespeicherte Beispieldaten und starten keinen VPN.
Die iOS-UI-Tests verwenden den bestehenden FakeTunnel. Sie prüfen Bedienabläufe,
nicht die Erreichbarkeit einer realen Gegenstelle. Androids Go-Bibliothek wird
mit expliziter 16-KB-ELF-Ausrichtung gebaut; der Lauf auf einem echten 16-KB-Gerät
bleibt ein eigener Nachweis. Die Diagnose historischer Prozessabbrüche ist erst
ab Android 11 verfügbar und wird unter Android 10 ausgelassen.

Testpakete, Aufnahmen, konkrete Nachweise und offene Hardwareprüfungen stehen in
[`WINDOWS-MOBILE-UI-UMSETZUNG.md`](../docs/WINDOWS-MOBILE-UI-UMSETZUNG.md).

## Der Zuschnitt

**Ein Tunnel, N WireGuard-Devices.** Beide Plattformen erlauben genau einen
Tunnel je App. Also liegt unten ein Gerät und darüber je Wave ein virtuelles
`tun.Device`, dazwischen ein Demultiplexer, der ausgehende Pakete nach
Zielpräfix sortiert (`wavetun`). Die Routing-Tabelle dafür ist genau die, deren
Disjunktheit schon `waveoverlap` garantiert — es kommt keine Bedingung hinzu.

**Ein Socket, N Waves.** `wavemagic` besitzt den einen öffentlichen UDP-Port;
jede Wave bekommt daraus eine `conn.Bind`-Sicht, die nur ihre Pakete liefert.
Der Loopback-Socket je Peer entfällt damit: er existiert auf dem Desktop nur,
weil Bun wireguard-go keine `conn.Bind` anbieten kann. Als Bibliothek nimmt es
die echte entgegen, und ein Pfadwechsel fasst die WireGuard-Konfiguration
weiterhin nie an — der Endpoint *ist* der Peer (`wave://<nodeKey>`), keine
Adresse.

**Ein Resolver ohne eigenen Socket.** Die Anfrage kommt als Paket auf dem
Tunnel an. Der Demultiplexer erkennt die Adresse, `wavedns` beantwortet sie aus
einer Suffix→Wave-Tabelle, und die Antwort wird als IP-Paket zurückgeschrieben —
samt Prüfsummen, die über IPv6 nicht optional sind. Bedingung dafür: die
Resolver-Adresse ist **geroutet und keinem zugewiesen**. Eine Adresse, die das
Interface hält, beantwortet der Kernel lokal, wo nichts lauscht. Deshalb
reserviert jeder Wave eine — die 53. seines Blocks, die der Allokator nie
vergibt und die in `dns.resolverAddress` steht.

**N Control-Verbindungen, unverändert.** Die einzige Schicht, die D10 so lässt,
wie sie war: drei Waves heißen drei Maschinenschlüssel, drei gepinnte
Signaturschlüssel, drei Sockets. Sie wissen nichts voneinander.

Was daran festliegt:

- **Schlüssel dürfen sich so wenig überschneiden wie Adressen.** Disco-Pakete
  tragen den Absenderschlüssel im Klartext, und auf einem gemeinsamen Socket
  schlägt die Zuordnung über alle Waves hinweg nach. Ein bösartiger
  Control-Server könnte sonst einen Peer mit dem Disco-Key eines fremden Waves
  ankündigen. `waveoverlap` lehnt den zweiten Wave deshalb ab und nennt beide —
  genau wie bei Adressen.
- **Erst die Vereinigung, dann anwenden.** `setTunnelNetworkSettings` ist atomar
  und kennt kein Teilversagen, also *muss* die Kollisionsprüfung vorher
  stattfinden. Und weil erneutes Anwenden den Tunnel kurz unterbricht, geht eine
  Netmap, die nichts geändert hat, gar nicht erst an die Plattform
  (`wavesettings.Settings.Equal`).
- **Der Netzwechsel ist der Normalfall.** WLAN→LTE löst sofort Rebind, Neu-
  sammeln und `publishEndpoints` aus. Auf dem Desktop wartet der Rebind, bis
  Peers unerreichbar sind; hier wäre das der Unterschied zwischen einer Pause,
  die niemand bemerkt, und zehn Sekunden ohne alles.
- **Aufwachen ist kein Netzwechsel.** `wake()` ruft `Core.Woke()`: STUN neu
  fragen, Control und Relay anklopfen statt neu verbinden, kein neuer Port.
- **Kein Paket ohne Grund — der Akku.** Geprobt wird nur ein Peer, dem in den
  letzten 45 s etwas geschickt wurde, und WireGuard hält kein Keepalive. Jedes
  Paket hält auf Mobilfunk das Funkmodul Sekunden lang wach; Probes alle 3 s an
  jeden Peer hießen ein Modem, das nie schläft. Ein ruhender Peer steht im
  Status als `idle`.
- **Android bekommt bei jedem `establish()` einen neuen Deskriptor** und
  schließt den alten. Der Kern muss ihn also austauschen können
  (`Core.ReplaceTunnel`); iOS behält seinen Packet Flow und ruft das nie.
  **Übergeben wird er mit `detachFd()`, nie bloß verliehen:** der Kern schließt
  den alten selbst, wenn er tauscht. Schloss Kotlin ihn danach noch einmal,
  brach Android den Prozess ab (fdsan, seit Android 11) — die App starb an der
  ersten Netzkarte, direkt nach der Freigabe (Emulator, 11.10.2026).
- **Ohne Wave braucht der Tunnel trotzdem eine Adresse.** Android verweigert
  Einstellungen ohne eine; dann blieben Routen und Resolver des eben
  verlassenen Waves stehen, und das Telefon verlor jede Namensauflösung.
  `applySettings()` nimmt dann den Platzhalter, ohne Route und ohne DNS.
- **Der erste `onAvailable` ist kein Netzwechsel.** Android meldet das
  bestehende Netz sofort beim Registrieren; als Wechsel gelesen zog jeder Start
  auf einen neuen UDP-Port um, und der Tunnel stand eine halbe Minute. Wie der
  erste Pfad-Update unter iOS sagt er nur, wo wir sind.
- **Android setzt DNS geräteweit.** `VpnService.Builder.addDnsServer()` kennt
  kein `matchDomains` wie iOS. Die Invariante „nie den System-Resolver
  übernehmen" ist dort nicht haltbar, und aus dem sonst optionalen Weiterreichen
  an die vorherigen Upstreams wird eine Pflicht — sonst bräche jeder Name auf
  dem Telefon, der nicht in einem Wave liegt.
- **Zwei Waves auf einem Interface brauchen eine Quelladressen-Regel.** Mit
  lauter `/32` nimmt der Kernel die erste Adresse des Interfaces; ein Paket in
  die zweite Wave geht dann mit der Quelladresse der ersten hinaus und wird von
  der Gegenseite verworfen. Deshalb bekommen die eigenen Adressen den Präfix,
  der ihre Wave abdeckt (`wavesettings/prefix.go`, abgeleitet aus der Netmap),
  und jede Route trägt zusätzlich ihre Quelladresse — das Erste ist alles, was
  iOS und Android können, das Zweite nutzt Linux. iOS wählt trotzdem die erste
  Adresse für alles; deshalb schreibt der Kern eine fremde Quelladresse auf die
  des Ziel-Waves um und bildet die Antwort zurück ab (`wavetun/source.go`).
- **Ein Neustart wechselt den UDP-Port nicht.** Er ist das, wohin die Peers
  senden gelernt haben, und auf einem frischen Port senden sie 15 Sekunden
  weiter an den alten. `DefaultListenPort` ist deshalb dieselbe 41641 wie auf
  dem Desktop; nur der Rebind nach einem Netzwechsel zieht absichtlich um.
- **Beide Plattformen müssen unsere Sockets aus ihrem eigenen Tunnel halten.**
  Unter Android ist das `VpnService.protect`; ohne das liefe der verschlüsselte
  Verkehr in den Tunnel, den er trägt — ein Fehlerbild, das wie ein Peer
  aussieht, der nie antwortet. Der Kern reicht jeden Socket durch
  `Callbacks.ProtectSocket`.

## Der Vertrag wird gegen die TypeScript-Seite geprüft

„Beide Implementierungen sind sich einig" ist eine Aussage über Bytes und kann
von keiner Seite allein gemacht werden. `mobile/fixtures` erzeugt deshalb mit
dem Code, der produktiv läuft, eine Datei mit kanonischem JSON, einer signierten
Netmap, versiegelten Disco-Paketen, einer STUN-Antwort aus unserem eigenen
Server und DNS-Antworten — und die Go-Tests lesen sie. Eine kanonische Kodierung,
die sich in einem Zeichen unterscheidet, ist eine Signatur, die nicht verifiziert,
und auf dem Telefon liest sich das als „netmap signature does not verify": wie
ein Angriff, obwohl es ein Tippfehler ist.

In der Fixture steckt absichtlich ein Feld, das kein Schema kennt. Der Go-Kern
verifiziert die *Bytes*, die ankamen, und liest sie erst danach — was nicht
gelesen wird, kann auch nicht verlorengehen. Das ist dieselbe Regel wie auf der
anderen Seite (`looseObject`, keine `.default()`), nur an einer Stelle, an der
sie sich nicht brechen lässt.

## Was der Kern an einem echten TUN beweist

Zwei Skripte fahren genau diesen Kern auf Linux, mit `mobile/core/cmd/wave-harness`
als Bindeglied: es liefert die zwei Dinge, die sonst die Plattform liefert —
einen Deskriptor und etwas, das die berechneten Settings anwendet (hier über
`ip`). Die Gegenstelle ist jeweils der gewöhnliche Bun-Client, also sind es
zugleich Tests über die Implementierungsgrenze hinweg.

**`mobile-core.sh`** — zwei Control-Server, zwei Waves: ein Interface trägt
beide und es gibt kein `wave1`, ein öffentlicher UDP-Port für beide, ein Peer in
jeder Wave erreichbar, der Resolver antwortet ohne Socket für beide Zonen und
schweigt für alles andere, seine Adresse ist geroutet und keinem zugewiesen, und
ein Neustart kommt mit denselben Adressen und demselben Port zurück, ohne dass
jemand etwas neu freigeben muss.

**`mobile-nat.sh`** — derselbe Kern hinter einem NAT, mit zwei Relays und zwei
STUN-Servern aus der Netmap. Ohne Flag punchen die beiden Implementierungen
einen direkten Pfad gegeneinander; mit `--symmetric` vergeben die NAT-Router pro
Fluss einen zufälligen Port, Punching kann prinzipiell nicht gelingen, und der
Verkehr läuft über das Relay — nachgesehen an dessen Zähler, nicht nur am Log.
Damit ist das Abnahmekriterium von M10 vollständig: zwei Waves, direkter Pfad,
Relay-Fallback.

**Vier Fehler sind dabei aufgefallen, keiner an einem Unit-Test:**

1. **Die `conn.Bind` funktionierte genau einmal.** wireguard-go schließt und
   öffnet sie im Normalbetrieb bei jedem `Up()`; ein Bind, das `Close` für
   endgültig nahm, antwortete danach für immer „bind is closed" — ein Tunnel,
   der nie hochkommt.
2. **Der Neustart wechselte den UDP-Port**, und die Peers sendeten 15 Sekunden
   weiter an den alten. Ein Tunnel, der beidseitig oben aussieht und nichts
   trägt.
3. **Die Quelladresse.** Mit zwei Waves auf einem Interface ging ein Paket in
   die zweite Wave mit der Quelladresse der ersten hinaus und wurde verworfen —
   das Gerät erreichte die erste Wave und die zweite nicht, bei bestätigten
   Pfaden zu beiden.
4. **Eine nil-Map ließ jede Wave mit Relay abstürzen.** Aufgefallen erst, als es
   zum ersten Mal ein Relay gab: auf einem flachen Testsegment braucht niemand
   eins.

Alle vier stehen jetzt als Test da, drei davon zusätzlich als Unit-Test.

## Sprachen

Englisch ist die Grundsprache, Deutsch die Übersetzung; welche gilt, entscheidet
die Systemsprache des Telefons. Einen Schalter in der App gibt es nicht. Beide
Plattformen nehmen dafür ihren eigenen Mechanismus, und der deutsche Text folgt
der Weboberfläche: „du", „der Wave", „Diesen Wave verlassen".

- **iOS: ein String Catalog**, `ios/Wave/Localizable.xcstrings`. Schlüssel ist
  der englische Text selbst. `Text("…")`, `Button("…")` und `Section("…")`
  schlagen Literale von allein nach; was als gewöhnlicher `String` entsteht
  (etwa der Pfad eines Peers), geht ausdrücklich durch `String(localized:)`.
  Eine Interpolation wird dabei zu einem Formatschlüssel — `"\(via) ·
  \(rtt) ms"` mit `String` und `Int` heißt im Katalog `%@ · %lld ms`. Das ist
  der eine Schlüssel, den Xcode beim ersten Öffnen bestätigen sollte: stimmt er
  nicht genau, steht still der englische Text da. Der Katalog gehört in
  **beide** Targets — die Fehlermeldungen der Extension schlagen in deren
  eigenem Bundle nach, nicht in dem der App.
- **Android: Ressourcen**, `res/values/strings.xml` und
  `res/values-de/strings.xml`, gelesen über `stringResource()` in Compose und
  `getString()` im Dienst (Benachrichtigung und ihr Kanal). Der App-Name
  `wave-mesh` ist `translatable="false"` — ein Name, kein Wort.

Was der Kern sagt — Fehlermeldungen aus `login` und `logout`, Log-Zeilen —
bleibt Englisch: er läuft unter `go test` ohne Plattform und kennt keine
Sprache.

## Bauen und hochladen

```bash
./mobile/build.sh ios && cd mobile/ios && xcodegen generate   # dann Wave.xcodeproj in Xcode öffnen
./mobile/build.sh android && cd mobile/android && ./gradlew :app:assembleDebug
./gradlew :app:bundleRelease                                  # das .aab für Google Play
```

Das Xcode-Projekt steht als Text in `ios/project.yml` (XcodeGen); das
`.xcodeproj`, beide `Info.plist` und die Entitlements schreibt `xcodegen
generate`, keines davon liegt im Repo. Lokal signiert Xcode automatisch mit dem
Team `L6R92A4Y7C`. Für den Store signiert `ios/upload.sh`: ein eigener,
temporärer Schlüsselbund mit dem Distribution-Zertifikat, die beiden
App-Store-Profile, Archiv, Export und Upload zu App Store Connect über den
API-Schlüssel — alles aus Umgebungsvariablen, nichts bleibt liegen. Dasselbe
Skript läuft lokal und in CI.

**Versionierung.** Die iOS-Version (`CFBundleShortVersionString`) ist immer die
Release-Version: `version` in der Wurzel-`package.json`, ohne Vorabkennzeichen
(`0.26.0-develop.3` wird `0.26.0`, Apple nimmt nur `X.Y.Z`). Sie wird nirgends
von Hand gepflegt. `ios/marketing-version.mjs` leitet sie ab; `upload.sh` und die
iOS-Tests in `testflight.yml` übergeben sie als `MARKETING_VERSION` an
`xcodebuild`. In `ios/project.yml` steht nur der Platzhalter `0.0.0`, einmal in
den gemeinsamen Einstellungen — er gilt damit für App, Tunnel- und
Share-Extension, die der Store mit gleicher Version verlangt. Die Build-Nummer
(`CURRENT_PROJECT_VERSION`) ist davon getrennt: App Store Connects nächste.
Geprüft wird auf zwei Ebenen: `test/mobile/marketing-version.test.mjs` (läuft in
`bun test`) prüft die Verdrahtung, `ios/check-version.sh` liest die fertige App
samt Extensions aus (`upload.sh` am Archiv vor dem Upload, `testflight.yml` am
Simulator-Build) und schlägt bei jeder Abweichung von `package.json` fehl.
Lokal prüfen (macOS):

```bash
node mobile/ios/marketing-version.mjs                       # die erwartete Version
cd mobile/ios && xcodegen generate
xcodebuild -project Wave.xcodeproj -target Wave -showBuildSettings \
  MARKETING_VERSION="$(node marketing-version.mjs)" | grep MARKETING_VERSION
./check-version.sh <Pfad zu wave-mesh.app>                  # App + beide Extensions
```

Android folgt derselben Regel: `android/app/build.gradle.kts` liest den
`versionName` aus der Wurzel-`package.json` und schneidet ein Vorabkennzeichen
ab. Der `versionCode` ist davon getrennt: Plays nächster.

Fest und nie mehr änderbar, sobald die App im Store ist:

| | iOS | Android |
|---|---|---|
| App | `org.wavemesh.app` | `org.wavemesh.app` |
| Tunnel | Extension `org.wavemesh.app.tunnel` | `WaveVpnService` im selben Paket |
| Gemeinsam | App-Gruppe `group.org.wavemesh.app` | — |
| Mindestens | iOS 17, iPhone und iPad | Android 10 (API 29), Ziel API 36 |

**Android folgt der iOS-App**, im Verhalten und im Aussehen: dieselben
Abschnitte, dieselben Texte (aus `Localizable.xcstrings`, mit „Android“ statt
„iOS“), dieselben Abläufe — Anmelden startet den Tunnel selbst, die
Freigabeseite öffnet sich von allein (Custom Tab statt
`ASWebAuthenticationSession`, aus demselben Grund: er teilt die Anmeldung des
Browsers) und geht nach der Freigabe wieder, ein Wave lässt sich pausieren,
prüfen und verlassen, das Protokoll teilen, ein QR-Code (`wavemesh://join`)
fragt vor dem Beitritt. Gezeichnet wird die gruppierte Liste von iOS in
Compose (`Theme.kt`), mit den Systemfarben von iOS in hell und dunkel. Wer an
einer der beiden Apps etwas an Verhalten, Text oder Gestalt ändert, zieht die
andere nach. Was es nur auf einer Seite gibt, hat dort seinen Grund: On-Demand
heißt unter Android ein Neustart-Empfänger (`BootReceiver`), MetricKit ein
Blick auf `ApplicationExitInfo` beim Start — beides landet im Protokoll.

Beide Apps zeigen vor der ersten Verbindung einmal, was mit Daten geschieht —
App Review verlangt das von VPN-Apps (Richtlinie 5.4), Google Play ähnlich für
`VpnService`. Erst danach legt iOS die VPN-Konfiguration an bzw. fragt Android
nach der Erlaubnis. Der Text sagt nur, was stimmt: kein Server von uns im Weg,
keine Analyse, keine Werbung. Ändert er sich, bekommt `disclosureAccepted.v1`
eine neue Nummer, damit er erneut erscheint.

## Store-Releases per Workflow

Drei Workflows, alle nur per Hand gestartet (Actions-Tab oder GitHub-App auf dem
Telefon), nie durch einen Push — ein Build, der Tester erreicht, ist eine
Entscheidung wie ein Release:

| Workflow | Tut | Eingaben |
|---|---|---|
| `testflight.yml` | iPhone-App bauen, signieren, in TestFlight hochladen | `upload` (an) |
| `appstore.yml` | einen Build, der schon in TestFlight ist, zur App-Store-Prüfung einreichen | `build_number`, `notes_de`, `notes_en`, `dry_run` (an) |
| `play.yml` | Android-App bauen, mit dem Upload-Key signieren, in einen Play-Track laden | `track` (`internal`), `confirm` |

**Google Play (`play.yml`).** Läuft dieselben Prüfungen wie `testflight.yml`
(Unit-Tests, Go-Kern, E2E), baut dann `./mobile/build.sh android` und
`bundleRelease` und lädt das AAB hoch. Der `versionCode` steht nicht mehr fest
im Code: der Workflow fragt Play nach dem höchsten, den es kennt (jedes Bundle,
jede Track-Version), und übergibt den nächsten als `-PwaveVersionCode`; ohne ihn
bleibt ein lokaler Build bei 1. Auf `production` läuft er nur mit zwei
Schlüsseln: `confirm` muss `production` lauten und der Lauf muss auf `main`
sein, und der Job `gate` läuft im GitHub-Environment `play-production`, das ein
Admin auf „Required reviewers“ stellt — der Lauf wartet dann dort auf ein Go.
(Ohne Reviewer am Environment bleibt nur die erste Hürde. Dort auch
„Deployment branches: main“ setzen.)

**App Store (`appstore.yml`).** Verwendet den App-Manager-Schlüssel aus dem
1Password-Item „Apple App Manager “ (Dateianhang `AuthKey_X345H3WN8D.p8`),
mit dem Issuer aus „Apple Notarization“. Der Upload-Schlüssel allein darf
keine Version veröffentlichen. Reicht einen vorhandenen TestFlight-Build ein:
`build_number` ist die Build-Nummer aus TestFlight, `notes_de` und `notes_en`
sind „Was ist neu“ (ein Zeilenumbruch als `\n`). Der Release-Typ der Version
wird auf **manuell** gesetzt: nach der Freigabe durch Apple wartet sie, bis
jemand in App Store Connect auf „Veröffentlichen“ drückt. Mit `dry_run` (Standard:
an) liest der Lauf nur: er prüft, dass Build und Version da und verarbeitet
sind, dass die Version eine Einreichung annimmt und kein anderer Antrag läuft,
und nennt im Lauf-Protokoll, was ein echter Lauf ändern würde — er ändert und
reicht nichts ein. Ein echter Lauf (`dry_run` aus) wird nur auf `main`
angenommen. Hat die App noch keine veröffentlichte Version, nimmt App Store
Connect kein „Was ist neu“; die Notizen werden dann nicht gesetzt (der Lauf
sagt es).

**Vorbedingungen** (nicht Teil der Workflows):

- Im 1Password-Tresor „wave-mesh CI“ liegt das Item „Google Play API -
  wave-mesh“ mit den Feldern `google_play_service_account_json`,
  `google_play_package_name`, `android_upload_keystore_base64`,
  `android_upload_key_alias`, `android_upload_keystore_password` und
  `android_upload_key_password`. Tresor, Item und Feldnamen stehen in
  `play.yml` (`PLAY_ITEM` und der Schritt „Load the store material“). Das Dienstkonto
  braucht in der Play Console das Recht, Releases zu verwalten.
- Die erste Android-Version muss einmal von Hand in der Play Console
  hochgeladen sein; ohne sie bricht `play.yml` bei der Frage nach dem
  `versionCode` mit einer Meldung ab.
- Als GitHub-Secret gibt es nur `OP_SERVICE_ACCOUNT_TOKEN`; alles andere kommt
  zur Laufzeit aus 1Password, wird maskiert, und Schlüsseldatei und Keystore
  liegen nur als temporäre Dateien auf dem Runner.
- Für die Freigabe auf `production`: Environment `play-production` mit
  Reviewer anlegen (Settings → Environments).
- `appstore.yml`: der Build ist in TestFlight fertig verarbeitet; Metadaten,
  Screenshots und App-Review-Angaben der App sind in App Store Connect gepflegt.

## Tests und Diagnose

```bash
cd mobile/core && go test ./wavesettings ./waveengine   # die Form von Einstellungen und Status, als Datei
cd mobile/android && ./gradlew :app:testDebugUnitTest   # liest dieselben Dateien, dazu Gerätename und QR-Link
cd mobile/ios && xcodegen generate && \
  xcodebuild -scheme WaveTunnelTests -destination 'platform=iOS Simulator,name=iPhone 17 Pro' test
```

```bash
cd mobile/ios && xcodebuild -scheme Wave -destination 'platform=iOS Simulator,name=iPhone 17 Pro' test
test/e2e/docker/run.sh mobile-lifecycle.sh       # die App-Abläufe durch den echten Kern, auf Linux
```

Die App testet sich in zwei Hälften. **Über dem Tunnel** — was sie zeigt, fragt
und tut — mit UI-Tests im Simulator (`WaveUITests`, auf Deutsch, also mit den
Übersetzungen): Hinweis beim ersten Start, Beitritt, Gerätename, falsche
Adresse, Abbruch, Pausieren, Verlassen mit Rückfrage, vom Server entfernt,
anderes VPN, getrennter Tunnel, Dienste, Weboberfläche, Protokoll, „Automatisch
verbinden“. Den Tunnel gibt es im Simulator nicht; an seiner Stelle steht
`FakeTunnel`, das dieselben Nachrichten mit dem JSON des Kerns beantwortet — nur
in Debug-Builds und nur mit `-UITestFakeTunnel`, im Release ist es nicht
enthalten. **Den Tunnel selbst** testet `mobile-lifecycle.sh` auf Linux durch
den echten Kern, über dieselbe Schnittstelle (`wavemobile`).

`core/wavesettings/testdata/settings.json` und `core/waveengine/testdata/status.json`
sind der Vertrag zwischen dem Kern und den Apps: Go prüft, dass es genau diese
Form schreibt, die iOS-Tests lesen genau diese Dateien (neu erzeugen mit
`-update`). Auf dem Telefon selbst gibt es unter **Protokoll** alles, was
Tunnel und App getan haben — Start, Anmeldung, die angewendeten Adressen,
Routen und DNS-Domains, jeden Fehler. Es bleibt auf dem Gerät, bis man es teilt.

## Was offen ist, und was ungeprüft

- **Kein Lauf auf echter Hardware.** Beide Apps bauen und starten (Simulator,
  Emulator), der Tunnel selbst aber nicht: `NEPacketTunnelProvider` gibt es im
  iOS-Simulator nicht, und im Emulator fehlt ein Control-Server. Der erste
  echte Lauf ist der über TestFlight bzw. den internen Test in Google Play.
- **Wie viel Speicher die Extension mit mehreren Waves braucht**, ist nicht
  gemessen. iOS beendet sie bei etwa 50 MB ohne sichtbaren Absturz; wireguard-go
  verkleinert seine Puffer für iOS, aber für *ein* Device, und hier ist es eines
  je Wave. Der Kern setzt unter iOS eine weiche Grenze für den Go-Heap
  (`wavemobile/memory.go`) und schreibt alle fünf Minuten ins Protokoll, was er
  hält — die Zahlen von einem echten Telefon mit zwei Waves stehen noch aus.
- **Der Gerätename auf iOS** ist seit iOS 16 nur noch das Modell („iPhone“);
  die App lässt deshalb einen eigenen Namen eingeben. Er gilt für den nächsten
  Beitritt — ein Wave, in dem das Gerät schon ist, behält seinen Namen, weil der
  Control-Server ihn nur beim Enrolment übernimmt.
- **Android signiert noch nicht für Google Play.** `bundleRelease` erzeugt das
  `.aab` unsigniert; Upload-Schlüssel und Signierung kommen mit der App in der
  Play Console.

Das ist derselbe Stand wie beim Windows-Tray und bei den Cluster-Manifesten:
benannt, nicht verschwiegen.
