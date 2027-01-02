# wavemesh

## Verbindlicher Produktname und Wortmarke (29.11.2026)

Der Produktname lautet **wavemesh**, immer klein und zusammengeschrieben, ohne
Leerzeichen oder Bindestrich — auch in App-Titeln, Fließtext, PDFs und Videos,
auf Deutsch und Englisch. Die Wortmarke zeigt **wave schwarz (`#000000`)** und
direkt anschließend **mesh türkis (`#1ea08f`, `brand` aus
`design/product-colors.json`)**. Beide Teile verwenden Space Grotesk in gleicher
Größe und Stärke. Ergänzende Benutzerfreigabe: Auf dunklen Flächen ist `wave`
weiß (`#ffffff`), auf hellen schwarz. `mesh` bleibt immer Produkt-Türkis.
Beide Wortmarken haben einen transparenten Hintergrund, ohne weiße Trägerfläche,
Rahmen oder Schatten. Nach der tatsächlichen Hintergrundfläche auswählen.
Diese Regel ersetzt ausdrücklich die vorherige Vorgabe einer hellen Trägerfläche;
gewöhnlicher UI-Text folgt weiterhin den semantischen Textfarben. Details stehen
unter „Wortmarke“ in `DESIGN.md`. Diese Benutzerfestlegung ersetzt ältere Angaben
zu „wave-mesh“/„Wave Mesh“ und Navy/Petrol als Wortmarke. Bestehende technische
Kennungen (Domains, Repository-/Paketnamen, CLI) bleiben unverändert.

Selbst hostbares Mesh-VPN auf WireGuard-Basis. Architektur und Meilensteine
stehen in [`docs/PLAN.md`](docs/PLAN.md) (Entscheidungen D1–D17, Roadmap M0–M18).
Erledigt: M0–M6 sowie M11, M10 (bis auf den Lauf auf echter Hardware, siehe
„Telefone") und M13 (bis auf den ersten echten Release, siehe
„Selbstaktualisierung"). M5 und M6 sind zusammen fertig geworden, weil beide dieselbe
Arbeit brauchten: Schreibzugriff auf die echte Zone. Der Server schreibt jetzt
über eine Provider-API hinein, und genau das ist zugleich die Verifikation —
wer die Zone schreiben kann, besitzt sie (siehe „Zertifikate"). Offen bleiben
die CNAME-Delegation (braucht autoritatives DNS, also M9) und die Aliase aus D6.
Den öffentlichen Wildcard-Record gibt es inzwischen für die Zone des Piers (M12, siehe „Der
Pier“); eine zweite Art, einen Namen auf die Wave-Adresse zu veröffentlichen, die
M5 meinte, gibt es nicht.

## Befehle

```bash
bun test                 # die ganze Suite (PGlite, kein Docker nötig); die Zahl steht im CI-Lauf, nicht hier
bun run check            # Biome (Lint + Format)
bun run typecheck        # tsc --noEmit, strict inkl. noUncheckedIndexedAccess
bun run db:up            # Postgres für die Entwicklung
cd apps/control && bun run db:migrate

bun run build:client     # ./dist/wave für diese Maschine
bun run build:clients    # alle sechs Ziele (Linux/macOS/Windows × amd64/arm64)
bun run build:spk        # Synology-DSM-7-Pakete aus den Linux-Archiven in dist/ (nach build:clients -- --package)
bun run images:build     # Control- und Relay-Image aus der docker-compose.yml
bun run stack:up         # Postgres, Migration, Control und Relay im Container
bun run stack:down

bun run dev:web          # Next.js auf :3000 (API-Pfade gehen an :8080)
bun run build:web        # Produktionsbuild des Frontends
cd apps/web && bun run typecheck   # eigener Lauf: DOM und JSX, nicht Bun

./test/e2e/two-nodes.sh      # Tunnel im LAN
./test/e2e/two-waves.sh      # ein Gerät in zwei Waves gleichzeitig
./test/e2e/same-server.sh    # ... in zwei Waves am selben Server
./test/e2e/shared-pier.sh    # der geteilte Pier: zwei Waves, ein Pier, SNI zum richtigen Gerät
./test/e2e/local-services.sh # private Loopback-Dienste: WireGuard, Userspace-ACL, Neustart, Entfernen
./test/e2e/nat-traversal.sh  # Hole Punching durch zwei NATs
./test/e2e/relay-fallback.sh # symmetrisches NAT → Relay
./test/e2e/acl.sh            # eine Policy: Peers über die Netzkarte, Ports über nftables
./test/e2e/billing.sh        # Abrechnungs-API: Wave anlegen, pausieren, fortsetzen, Plätze, Löschen
./test/e2e/iptables.sh       # Connector-Regeln und Portfilter mit echtem iptables-legacy (Docker)
./test/e2e/docker/run.sh fail-closed-nft.sh  # nichts weitergeleitet vor der Policy, mit echtem nft
./test/e2e/synology.sh       # deploy/synology als ganzer Stapel mit Control-Server und zweitem Gerät (Docker)

./test/e2e/mobile-core.sh    # der Go-Kern an einem echten TUN: zwei Waves, ein Interface
./test/e2e/mobile-nat.sh                # derselbe Kern durch zwei NATs, direkter Pfad
./test/e2e/mobile-nat.sh --symmetric    # ... und über das Relay, wo Punching nicht geht

./mobile/build.sh check      # der Go-Kern: gofmt, go vet, go test -race, gobind
./mobile/build.sh ios        # Wavemobile.xcframework (nur macOS, braucht Xcode)
./mobile/build.sh android    # wavemobile.aar (braucht ANDROID_HOME mit NDK)
cd mobile/fixtures && bun run generate   # Vergleichsdaten für die Go-Tests

scripts/install-wireguard-go.sh          # unser wireguard-go (D17) nach ~/go/bin/wireguard

bun scripts/release-key.ts               # neues Release-Schlüsselpaar (D13)
WAVE_RELEASE_SIGNING_KEY=… bun scripts/release-manifest.ts dist   # signiertes manifest.json
```

Die E2E-Tests brauchen **kein root**: sie starten sich in einem unprivilegierten
User-Namespace neu und legen dort Netns, veth, NAT und TUN an. Voraussetzungen:
`wireguard-go` in **unserer Fassung** (`scripts/install-wireguard-go.sh` →
`~/go/bin/wireguard`, siehe „Post-Quanten-Handshake“), `nftables`, `tc`. Liegt ein
anderes `wireguard-go` auf dem PATH, nimmt `lib.sh` das — dann
`WAVE_WIREGUARD_GO=~/go/bin/wireguard` setzen, sonst scheitern die D17-Schritte
in `two-nodes.sh` und `mobile-core.sh`.

## Aufbau

| Pfad | Inhalt |
|---|---|
| `apps/control` | Login (Passwort/OIDC), Node-Registrierung, signierte Netmaps, Mitglieder und Einladungen, `/v1/control` (WS) |
| `apps/relay` | STUN (UDP) und Relay (WS) in einem Prozess |
| `apps/client` | ein Binary, alle Rollen: `wave up/status/login/profiles`, `wave cert`, `wave expose`/`wave pier status`, `wave daemon`, `wave tray`, `wave install` |
| `packages/ipc` | Protokoll und Client des Steuersockets, von CLI und Tray genutzt |
| `packages/proto` | Zod-Schemas — der Vertrag zwischen beiden Seiten |
| `packages/crypto` | Schlüssel, Signaturen, kanonisches JSON, Request-Signierung, DER/CSR/X.509 |
| `packages/disco` | authentifizierte Discovery-Pakete (X25519 + XChaCha20-Poly1305) |
| `packages/magicsock` | UDP-Multiplexer vor WireGuard, STUN-Client, Relay-Client |
| `packages/dns` | DNS-Codec und Split-DNS-Resolver |
| `packages/sni` | den Namen vom Anfang einer Verbindung lesen (SNI, `Host`), ohne sie zu öffnen — Connector-Egress und Pier |
| `packages/i18n` | welche Sprache jemand liest: Cookie, `Accept-Language`, Systemsprache, Rückfall Englisch |
| `apps/tray` | Tray-Icon: Linux über D-Bus, macOS über `bun:ffi` und Cocoa |
| `apps/connector` | Cluster-Seite von D11: leitet die Dienstadressen des Waves an den internen Ingress-Controller weiter |
| `apps/operator` | liest `Ingress`/`HTTPRoute` der Klasse `wave` und meldet die Namen dem Control-Server |
| `apps/pier` | Pier-Knoten (D12, Image `wave-pier`): liest die SNI, schlägt den Namen in `Netmap.piers` nach und spleißt per WireGuard an das Gerät |
| `apps/web` | Next.js-Oberfläche: Anmeldung, Wave- und Geräteübersicht, Gerätefreigabe, Mitglieder und Einladungen |
| `mobile/core` | der Go-Kern für iOS und Android (D10) — dieselben Verträge, ein Tunnel, N Waves |
| `mobile/ios`, `mobile/android` | die Plattform-Hosts: `NEPacketTunnelProvider` und `VpnService`, beide absichtlich dünn |

**Das zentrale Konstrukt:** Der MagicSock besitzt den einzigen öffentlichen
UDP-Port. wireguard-go lauscht nur auf Loopback, und jeder Peer bekommt einen
eigenen Loopback-Socket, den WireGuard als dessen Endpoint sieht. Ein
Pfadwechsel fasst die WireGuard-Konfiguration deshalb nie an, und das Relay ist
kein Sonderfall, sondern ein Pfad wie jeder andere — Pfade werden nach RTT
sortiert, ein direkter gewinnt automatisch.

Der Loopback-Socket ist dabei ein Behelf, kein Teil der Idee: er existiert, weil
Bun wireguard-go keine `conn.Bind` anbieten kann. Auf dem Telefon nimmt der
Go-Kern die echte entgegen, und der Endpoint ist dort der Peer statt einer
Adresse — siehe „Telefone".

## Oberfläche und Control-Server

Der Control-Server bleibt der einzige öffentliche Port. `WAVE_WEB_URL` schaltet
das Frontend dazu: gesetzt, leitet er die Browser-Routen auf dessen Seiten um
(`/login`, `/devices/connected`, `/devices/expired`) und reicht alles, was er
nicht selbst besitzt, per `hono/proxy` dorthin weiter. Ungesetzt bleibt das
heutige, absichtlich karge HTML — genau das, wogegen die E2E-Tests laufen, die
`bun src/index.ts` allein starten.

Zwei Dinge hängen daran:

- **Der Proxy folgt keinen Weiterleitungen** (`redirect: "manual"`). Täte er es,
  stünde der Browser weiter auf `/` und sähe die Login-Seite.
- **Ein WebSocket lässt sich über `fetch` nicht upgraden.** Deshalb gehört jede
  Socket-Route zum Control-Server, `/v1/control` und `/api/events` tun das
  schon. Aus demselben Grund läuft es in der Entwicklung andersherum: der
  Browser spricht mit `next dev` auf :3000, und `next.config.ts` leitet die
  API-Pfade an :8080 — sonst gäbe es kein Hot Reload. Next leitet dabei auch
  den Upgrade weiter, der Socket geht also in beiden Richtungen über dieselbe
  Herkunft wie die Seite; nachgemessen am 26.09.2026 gegen `next dev`.

Das Frontend fasst die Datenbank nie an; alles kommt über `/api/me`,
`/api/waves/:id/nodes` und `/api/auth/providers` mit dem Sitzungscookie des
Browsers. Wer was sehen darf, entscheidet damit nur eine Stelle.

Gestalterisch folgt die Oberfläche <https://wavecenter.org/de>: dieselbe Palette
(`#fffdf8` Papier, `#0f2744` Navy, `#7c8b9a` Slate), Space Grotesk und Inter,
dieselben `wc-*`-Komponenten. Eigen ist nur der Akzent — dort Gold, hier
Türkis `#1ea08f` als Produktfarbe, mit dunklerer Textvariante `#077366` auf hellen Flächen.
Die gemeinsame Quelle ist `design/product-colors.json`; `bun run design:generate`
erzeugt mobile Ressourcen und Web-Akzent-Tokens. Die Tokens stehen in `apps/web/src/app/globals.css`; wer dort etwas
hinzufügt, das keine Seite trägt, lässt es besser weg. Farben, Typografie,
Komponenten und Regeln für Web und Tray sind in `DESIGN.md` zusammengefasst —
wer dort oder an den Tokens etwas ändert, zieht das andere nach.

### Besucherstatistik (Plausible)

Plausible läuft im Ops-Cluster ohne öffentlichen Endpunkt. Das Frontend reicht
Script und Events deshalb über die eigene Domain weiter: `/_plausible/…`
(`apps/web/src/app/%5Fplausible/[...path]/route.ts`, Logik als reine Funktionen
in `apps/web/src/lib/plausible.ts`, Tests in `test/web/plausible.test.ts`). Der
Control-Server proxyt den Pfad wie jeden anderen, der Prod-Ingress braucht
nichts Neues (ein Pfad `/` auf `wave-control`); Header und Body kommen
unverändert beim Frontend an, auch `X-Forwarded-For`.

- **Ohne Variablen kein Tracking.** `NEXT_PUBLIC_PLAUSIBLE_DOMAIN` und
  `NEXT_PUBLIC_PLAUSIBLE_SRC` müssen beide gesetzt sein, sonst steht kein
  Script im HTML und `/_plausible/…` antwortet überall mit 404. Dev und Test
  senden also nichts. `NEXT_PUBLIC_PLAUSIBLE_API_HOST` ist die Basis des
  Event-Endpunkts (`data-api` = Wert + `/api/event`). Prod:
  `control.wave-mesh.net`, `/_plausible/js/script.js`, `/_plausible`.
- **Zur Laufzeit gelesen, nicht eingebacken.** Das Root-Layout rendert das
  Script-Tag bei jeder Anfrage aus `process.env`; ein `process.env.NEXT_PUBLIC_…`
  im Quelltext würde Next beim Build festschreiben, und das Image gälte nur für
  eine Umgebung. Ops setzt die Variablen am Deployment `wave-web`, ein neuer
  Build ist dafür nicht nötig.
- **Kein offener Proxy.** Der Upstream steht als Konstante im Code. Erlaubt sind
  genau `GET /_plausible/js/script.js` und `POST /_plausible/api/event`, alles
  andere unter `/_plausible/` ist 404. `d` (die Site) wird auf die konfigurierte
  Domain gesetzt, niemand kann Ereignisse für fremde Sites einspeisen. Der Body
  ist auf 8 KiB begrenzt (413), ein nicht erreichbarer oder langsamer Upstream
  (5 s) ist 502, nie ein hängender Request. Weitergereicht werden nur
  `X-Forwarded-For`, `User-Agent` und `content-type` — nie Cookies oder
  `Authorization`.
- **Datenschutz: gefiltert wird auf dem Server.** Die Oberfläche ist angemeldet
  nutzbar, Pfade tragen Wave-IDs und Einladungstokens, Query-Strings Gerätenamen.
  Bevor ein Event weitergeht, schreibt `sanitizeEvent` es um: `u` verliert Query,
  Fragment und Zugangsdaten, und der Pfad wird gegen die Seiten von
  `apps/web/src/app` geprüft — bekannte Namen bleiben, jede ID wird `:id`, jedes
  Token `:token` (`/waves/:id/invited`, `/join/:token`); was nicht auf der Liste
  steht, wird ersetzt, auch wenn es harmlos aussieht. Der Referrer wird genauso
  behandelt (eigene Seiten normalisiert, fremde auf Ursprung und Pfad ohne Query).
  Von allem anderen bleiben nur `n`, `d` und `w`; **`p` (Custom Props), `m`,
  `revenue` und jedes unbekannte Feld werden verworfen.** Ein neuer Seitenname
  gehört in `ROUTES` in `apps/web/src/lib/plausible.ts` — vergisst man es, steht
  in der Statistik `:id` statt des Namens, nie die ID.
- **Eine CSP gibt es im Repo nicht** (nur im Client-Code), deshalb auch keinen
  CSP-Test. Käme eine, gehören nur die eigenen `/_plausible/`-Pfade in
  `script-src` und `connect-src`, nie der Plausible-Host.
- **`_plausible` allein wird nicht geroutet:** Ordner mit `_`-Präfix sind im
  App-Router private Ordner. Der Ordner heißt deshalb `%5Fplausible`.

## Sprachen

Alles, was ein Mensch liest, gibt es auf **Deutsch und Englisch** — Web,
die eigenen Seiten des Control-Servers, CLI, Tray, `wave-admin` und die beiden
Apps. **Englisch ist der Rückfall**, für jede Sprache, die keine von beiden ist,
und für `LANG=C` auf einem Server. Im Deutschen wird geduzt, und es heißt
*der* Wave.

Wer welche Sprache bekommt, steht an genau einer Stelle, in `@wave/i18n`
(`packages/i18n`), und sonst nirgends:

- **Im Browser** gilt das Cookie `wave_lang` (der Umschalter DE | EN in der
  Kopfzeile), dann `Accept-Language`, dann Englisch — `requestLocale()`. Web
  und Control-Server fragen beide diese Funktion, denn sie liefern Seiten unter
  derselben Herkunft aus; zwei Regeln hießen zwei Sprachen auf einem Bildschirm.
- **Auf der Maschine** gilt `WAVE_LANG`, dann `LANGUAGE`/`LC_ALL`/
  `LC_MESSAGES`/`LANG`, dann die Einstellung von macOS bzw. Windows —
  `systemLocale()` in `@wave/i18n/system`. Ein Tray, das launchd oder der
  Aufgabenplaner startet, hat kein `LANG`; dort ist die Systemeinstellung die
  einzige Quelle.

Die Texte selbst liegen beim jeweiligen Programm, als Katalog
`const en = {…}` und `const de: typeof en = {…}` — ein fehlender oder
überzähliger Schlüssel im Deutschen ist damit ein Typfehler, kein leeres
Etikett. Keine Bibliothek: der Client wird mit `bun build --compile` gebaut,
und genau dort zerlegen sich Abhängigkeiten still (siehe Tray).

Was daran festliegt:

- **Logs bleiben englisch**, überall: Journal, Daemon-Log, die `recent`-Zeilen
  in `wave status`, die Logs des Control-Servers. Sie werden gesucht, in Issues
  kopiert und von den E2E-Skripten gegrept; eine Zeile, die sich mit der
  Sprache dessen ändert, der den Dienst gestartet hat, taugt für nichts davon.
  Das Maschinenprotokoll (`/v1/*`, die Control-WebSocket) bleibt es ebenso.
- **Der Daemon kennt keine Sprache.** Er läuft als root ohne das `LANG` von
  irgendwem, und systemd gibt Diensten das aus `/etc/locale.conf` mit — deshalb
  setzt `cli.ts` für `wave daemon` ausdrücklich keine. Was er einem Menschen
  sagt, schickt er als **Code mit Parametern** (`notice` in `@wave/ipc`,
  `notice.ts`), CLI und Tray sagen es in ihrer Sprache. Daneben steht immer der
  englische Satz in `message`: ein älterer Client liest nur den, und das
  Journal bekommt dieselben Worte. Ein Grund, der aus Netz oder Dateisystem
  kommt, bleibt, wie er kam — ihn zu übersetzen hieße raten.
- **Gemeinsame Wörter liegen einmal in `@wave/ipc`** (`words.ts`): wie ein Peer
  erreicht wird und „wartet auf Freigabe im Browser“. CLI, Tray-Menü und
  Tray-Fenster sagten sie vorher dreimal.
- **Tests sehen Englisch.** Kein Test setzt eine Sprache, also gilt der
  Rückfall, und die englischen Zusicherungen bleiben, wie sie sind. Die
  E2E-Skripte setzen `WAVE_LANG=en` in `lib.sh`, weil sie an einer Stelle
  CLI-Ausgabe lesen.
- **Die Apps nehmen die Sprache des Telefons**, über String Catalog (iOS) und
  `values-de/strings.xml` (Android); einen Umschalter gibt es dort nicht.
  Ungeprüft wie alles Mobile: die Schlüssel interpolierter Strings unter iOS
  müssen in Xcode einmal nachgesehen werden (`mobile/README.md`).

## Die Geräteliste lebt

`/api/events` ist das Gegenstück zu `/v1/control` für die andere Seite: ein
Knoten bekommt eine signierte Netzkarte geschoben, ein Browser die Geräteliste,
die er gerade zeichnet. Sie ändert sich, wenn ein Gerät sich verbindet oder
verschwindet, wenn eines dazukommt oder entfernt wird und wenn ein Connector
andere Dienste meldet — ohne dass jemand neu lädt.

Es ist ein nackter WebSocket, **kein socket.io**. Der Grund ist nicht
Geschmack: `Bun.serve` nimmt genau einen `websocket`-Handler entgegen, und
darüber liegt schon die Route der Knoten; socket.io bräuchte dagegen einen
`node:http`-Server, an den es sich hängt, dazu seinen eigenen Handshake mit
HTTP-Polling als Rückfallebene und eine zweite Herkunft für den
Sitzungscookie. Gegengerechnet steht ein Reconnect mit Backoff in zwanzig
Zeilen im Frontend, und die Verträge — Zod-Schemas, signierte Dokumente —
gehören hier ohnehin uns.

Was daran festliegt:

- **Der `NetmapHub` ist der eine Haken.** Alles, was eine Geräteliste ändert,
  schiebt ohnehin schon eine Netzkarte: Freigabe, Registrierung, Entfernen,
  Dienste. Der Feed hängt deshalb an `hub.onChange()` und nicht an den
  Aufrufern — der nächste Aufrufer vergäße es, und eine Seite, die nie
  aktualisiert, sieht nicht kaputt aus. Online und offline kann ohnehin nur der
  Hub wissen: es ist eine gehaltene Verbindung, nichts in der Datenbank.
- **Verglichen wird, was ein Browser sähe.** Die meisten Netzkarten-Stöße sind
  Kandidaten, und die zeigt keine Seite. Der Feed baut die Liste, vergleicht
  ihr JSON mit dem zuletzt gesendeten und schweigt, wenn sich nichts geändert
  hat. Ein Schwung — zwanzig Knoten melden nach einem Netzwechsel ihre
  Endpunkte — fällt damit auf einen Push zusammen, und gleichzeitige Läufe
  sammeln sich zu einem Nachlauf.
- **Immer die ganze Liste, nie ein Delta.** Dasselbe wie bei den Diensten (D11):
  ein verpasstes Delta hinterlässt eine Seite mit einem Gerät, das es nicht mehr
  gibt, und nichts, woran das auffiele.
- **Ein Socket je Seite, und welche Waves er trägt, entscheidet der Server.**
  Aus der Sitzung, nicht aus einem Parameter — dieselbe eine Stelle, die auch
  für `/api/waves/:id/nodes` entscheidet, wer was sehen darf. Wofür er sich
  anmeldet, steht danach für die Dauer der Verbindung fest — wer einem weiteren
  Wave beitritt, lädt die Seite dabei ohnehin neu.
- **Der Socket sagt, was er hören will; die Datenbank sagt, was er bekommt.**
  Vor jedem Push wird die Mitgliedschaft nachgesehen. Wer aus einem Wave
  entfernt wird, behält seine Sitzung, und sein offener Socket bekäme sonst
  weiter die Liste eines Waves, in dem er nicht mehr ist — auch dann, wenn das
  Entfernen von der Shell kam, wo es keinen Feed gibt, dem man es sagen könnte.
  Der Wave fliegt dabei aus dem Socket, die Antwort kostet also eine Abfrage
  und nicht eine je Push.
- **Was den Socket schützt, ist `SameSite=Lax`** — genau wie die Formulare
  daneben. Ein WebSocket-Handshake ist keine Top-Level-Navigation, das
  Sitzungscookie geht also von einer fremden Seite aus nicht mit, und ohne
  Sitzung wird mit 4401 geschlossen. Deshalb gibt es hier auch keinen Token im
  Query-String: der stünde in jedem Proxy-Log.
- **Die Dienste liegen eingeklappt unter ihrem Gerät.** Ein Connector bringt
  beliebig viele mit, und ausgeschrieben schöben sie die Geräte darunter aus
  dem Blick — aufgemacht wird auf Klick. Das ist dabei ein echter `<button>`
  und kein anklickbares `div`: Tastatur, Fokus und `aria-expanded` gibt es
  damit geschenkt. Den Knopf bekommt nur ein Gerät, das auch Dienste hat; eines
  ohne wäre ein Knopf, der nichts tut. Der Zustand gehört der Zeile, nicht der
  Liste — ein Push ersetzt die Geräte, und über `key={node.id}` bleibt ein
  offenes Gerät offen.
- **Die Startseite zeigt eine Wave-Karte, die Auswahl steht in der URL.**
  Bei mehr als einer Wave wählt ein `<select>` (`WaveSelect`) die Karte:
  `?wave=<id>`, sonst das Cookie `wave_current`, sonst die erste Wave
  (`pickWave` in `lib/wave-select.ts`). Nur für die gezeigte Wave laufen
  `fetchNodes` und `fetchMembers`. Der Wechsel ist ein `router.replace` und
  lässt andere Parameter (`joined`) stehen; das Cookie schreibt die Auswahl
  selbst. Anlegen und Beitreten leitet der Control-Server mit `?wave=<neue id>`
  um, damit die neue Wave die gezeigte ist.
- **Die Karte bleibt serverseitig, nur die Geräte darin sind gelebt.**
  `DeviceFeed` ist der Provider um die Karte herum, `LiveNodeList` und die
  beiden Zähler sind seine einzigen Leser. Der Socket liefert die Listen aller
  Waves, gelesen wird nur die der gezeigten. `@/lib/control` importiert
  `next/headers` — wer daraus mehr als Typen in eine Client-Komponente zieht,
  bricht den Build, und das ist die Grenze, an der diese Teilung hängt.
- **Zeiten fallen beim Hydrieren auseinander.** „vor drei Minuten" zählt ab
  jetzt, und der Server steht auf UTC, der Browser nicht. Die Zelle trägt
  deshalb `suppressHydrationWarning`: die Fassung des Browsers ist die richtige,
  und über den Unterschied muss niemand gewarnt werden.
- **Der Feed lebt im Prozess, wie der Hub.** Derselbe Grund, aus dem Control
  mit genau einer Replika läuft (siehe Deployment) — ein zweiter Pod hätte die
  Hälfte der Browser und erführe nie, dass die andere Hälfte etwas Neues braucht.
- **Eine unterbrochene Verbindung sagt das.** Das Frontend verbindet mit
  Backoff neu und beim Sichtbarwerden des Tabs sofort — ein Hintergrundtab
  bekommt seinen Socket eingefroren. Solange keiner steht, sagt die Seite, dass
  die Geräte so dastehen wie beim Laden; still veraltet zu sein wäre schlimmer
  als gar nicht zu leben.

**Dieselben Dienste stehen auch auf dem Gerät**, seit dem 26.09.2026: im
Tray-Fenster und in `wave status`. Der Weg dorthin ist die Netzkarte, nicht die
Browser-API — sie nennt je Dienst den Knoten, der ihn trägt, und
`servicesOf()` in `engine.ts` dreht das um, sodass jeder Peer im IPC-Status
seine eigenen mitbringt. **Die Adresse bringt er fertig mit** und keine
Oberfläche setzt sie zusammen; dass Browser und Gerät dieselbe Zeichenkette
bekommen, hält ein Test in `web-api.test.ts` fest. Zwei Dinge unterscheiden die
drei Oberflächen, und beides folgt aus dem, womit man es bedient:

- **Im Terminal wird nichts weggeklappt.** `wave status` zeichnet im
  Sekundentakt neu und hat nichts, worauf man klicken könnte; die Dienste
  stehen deshalb eingerückt unter ihrer Maschine, mit Schema und Adresse. Der
  Preis ist bekannt: ein Cluster mit zwanzig Ingressen schreibt zwanzig Zeilen.
- **Auch die eigenen.** Nur dort — läuft der Bun-Client selbst als Connector,
  sind seine Dienste in `addresses` sonst bloß nackte Adressen. Das Tray-Fenster
  listet Maschinen, und die eigene ist keine.

## Plattformen

Der Bun-Client zielt auf **macOS, Linux und Windows**, jeweils auf **arm64 und
amd64**. iOS und Android sind nicht in dieser Liste und werden es nicht: dort
läuft von diesem Client nichts, und die Plattformweichen unten haben keine
Entsprechung. Sie bekommen den Go-Kern aus `mobile/` — siehe „Telefone". Alles, was im Client dazukommt, muss auf allen dreien laufen. Wo das
(noch) nicht geht, sagt die Plattformweiche es ausdrücklich, statt still etwas
anderes zu tun — `UnsupportedPlatform` im Tray ist das Muster: benennen, dass
es dort nichts gibt, und dazusagen, dass der Tunnel davon unberührt bleibt.

Die Weichen stehen an drei Stellen, und nur dort gehört Plattformwissen hin:

| Weiche | Zuständig für |
|---|---|
| `apps/client/src/link-platform.ts` | Interface, Adressen, Routen, DNS (`LinkBackend`) — Linux, macOS, Windows |
| `apps/tray/src/backend.ts` | Tray-Icon |
| `apps/tray/src/window.ts` | Das Fenster hinter dem Icon |
| `apps/tray/src/prompt.ts` | Der Update-Dialog (D13) |
| `planInstall()` in `apps/client/src/install.ts` | Dienst, Autostart, Dateiorte |

Die Engine fragt die Weiche, statt selbst zu entscheiden — `resolverAddress()`
ist das jüngste Beispiel: dass der Resolver unter macOS auf Loopback lauschen
muss, weiß das Backend, nicht `syncDns()`.

Unter Windows trägt der Tunnel: Link-Backend (`link-windows.ts`), Install-Plan
und UAPI stehen, seit dem 17.09.2026 das Tray-Icon mit seinem Menü
(`backend-win32.ts`) und seit dem 21.09.2026 auch das Fenster dahinter
(`window-win32.ts`) — ein Linksklick öffnet dieselbe Karte wie unter Linux und
macOS. Ungeprüft ist alles davon auf echter Hardware: es gibt hier keine
Windows-Maschine, die Backends sind über injizierte Runner und reine
Layout-Funktionen getestet, nicht gefahren.

Sechs Dinge sind dort anders, und jedes hat einen Grund:

- **Windows-API statt PowerShell, und nie `netsh`** (`winnet.ts`). `netsh`
  druckt für Menschen und ist **lokalisiert** — auf einem deutschen Windows
  heißt die Spalte „IP-Adresse“. PowerShell war die Antwort darauf, aber jeder
  Start von `powershell.exe` mit NetTCPIP kostet rund 2 s, bevor er etwas tut.
  Nacheinander waren das 61 s für einen Wave mit neun Geräten (15.12.2026) und
  nach dem Bündeln immer noch 17–26 s (02.01.2027). Adressen, Routen und MTU
  gehen deshalb über `bun:ffi` an die IP-Helper-API (iphlpapi.dll; dieselben
  Aufrufe wie bei wireguard-windows), der DNS-Suffix an `SetInterfaceDnsSettings`
  und die NRPT-Regeln direkt in den Registry-Schlüssel, aus dem der DNS-Client
  sie liest (`…\Dnscache\Parameters\DnsPolicyConfig`; Werte wie bei
  `Add-DnsClientNrptRule`). Ein Durchlauf dauert damit Millisekunden. Die
  Struktur-Offsets sind am 02.01.2027 gegen einen echten `wave0` geprüft
  worden (x64, nur lesend). `SetInterfaceDnsSettings` nimmt die GUID **als
  Wert**: Unter x64 ist das ein Zeiger, unter arm64 sind es zwei Register.
  Deshalb unterscheidet sich die Deklaration je Architektur. **Ein Alias löst
  sich noch auf, wenn der Adapter schon weg ist** — `ConvertInterfaceAliasToLuid`
  liefert weiter eine LUID. Erst `setMtu()` merkt es und meldet es als Fehler.
  Nur die **Firewall** läuft noch über PowerShell, und zwar über COM
  (`HNetCfg.FwPolicy2`), nicht über die NetSecurity-Cmdlets: Die lesen für jede
  Frage alle Regeln der Maschine (`Get-NetFirewallRule -Group` 2,1 s bei 529
  Regeln, COM 145 ms). Die Gruppe zu löschen und neu zu schreiben ist auch der
  schnellste Weg, sie zu ändern: rund 180 ms, bei 2 Regeln wie bei 8.
  Änderungen an Ort und Stelle brauchten 119 bzw. 342 ms, weil jede
  geschriebene Eigenschaft einzeln übernommen wird, und `Remove-NetFirewallRule`
  2,4–3,8 s (gemessen am 02.01.2027 mit Adminrechten). Übrig bleibt der
  Prozessstart mit rund 1,2 s beim Verbinden und beim Trennen. Weg wäre er nur
  mit COM über `bun:ffi` (vtable-Aufrufe), was deutlich mehr Aufwand ist.
- **Die Routen des Kernels heißen `Local`, unsere `NetMgmt`.** Windows leitet
  aus jeder Adresse On-Link-, Host- und Multicast-Routen ab; sie zu löschen
  bricht den Adapter. Das ist dieselbe Unterscheidung wie die S/I/i/m-Flags
  unter macOS, nur als Feld: `Protocol` der Routentabelle, 2 (Local) oder 3
  (NetMgmt).
- **Alles in den `ActiveStore`.** Was die IP-Helper-API anlegt, gehört dem
  Adapter und geht mit ihm. Eine persistente Route überlebte den Neustart
  und zeigte auf einen Adapter, den es noch nicht gibt — der Wave wäre bis zum
  Hochkommen des Tunnels ein schwarzes Loch.
- **Split-DNS ist die NRPT, Search ist das Connection-Specific Suffix.** Eine
  NRPT-Regel schickt einen Namensraum an einen Server und lässt den Rest der
  Auflösung in Ruhe — genau die Anforderung. Und anders als unter macOS geht
  hier auch die Search-Seite: das Suffix hängt am Adapter, reicht also nicht
  über den Tunnel hinaus. `Set-DnsClientGlobalSetting` wäre systemweit und ist
  deshalb tabu. Wichtig: **eine NRPT-Regel kennt keinen Port**, der Resolver
  muss also auf 53 lauschen — was geht, weil jeder Wave unter Windows wie unter
  Linux eine eigene Tunneladresse hat. Fehlt `SetInterfaceDnsSettings` (vor
  Windows 10 2004), wird nur geroutet und `searched: false` gemeldet.
- **Der wintun-Adapter gehört dem Prozess, wie ein utun unter macOS.** Es gibt
  kein Kommando, das ihn löscht; `remove()` signalisiert eine PID aus
  `%PROGRAMFILES%\wave\run\<iface>.pid` — **nicht unter ProgramData**: dort
  darf jedes Konto Ordner anlegen und behält Vollzugriff auf das Angelegte, und
  der Daemon beendet als LocalSystem, was in der Datei steht. Aus demselben
  Grund liegen die Task-Definitionen (`wave-daemon.xml`, `wave-tray.xml`) neben
  dem Binary und nicht mehr in ProgramData, und ProgramData steht nicht mehr in
  den Suchpfaden für `wireguard.exe`/`wintun.dll`. Deshalb läuft wireguard-go dort im
  Vordergrund — aber **ohne `-f`**: unter Windows forkt es ohnehin nicht, und
  das Flag gibt es dort nicht.
- **Die UAPI ist eine Named Pipe, kein Socket.** `uapiExchange()` spricht
  deshalb `node:net` statt `Bun.connect` — dieselbe Aufrufform liefert beides,
  derselbe Grund wie beim Steuersocket. Und **Bereitschaft wird durch Verbinden
  geprüft, nicht durch `existsSync`**: eine Pipe taucht nie im Dateisystem auf,
  eine Datei-Prüfung hätte auf einem längst fertigen Tunnel das Timeout
  ausgesessen (`uapiReady()`).

**Der Daemon läuft als geplanter Task unter LocalSystem, nicht als Dienst.**
Das ist keine Bequemlichkeit, sondern zwei Messungen vom 17.09.2026:

- **wireguard-go verlangt LocalSystem.** Seine UAPI-Pipe entsteht mit dem
  Security-Descriptor `O:SYD:P(A;;GA;;;SY)(A;;GA;;;BA)S:(ML;;NWNRNX;;;HI)` —
  Eigentümer SYSTEM. Einen Eigentümer darf ein Prozess nur auf eine SID seines
  eigenen Tokens setzen, und SYSTEM steht dort auch bei einem *erhöhten*
  Administrator nicht. Sonst Fehler 1307, „Diese Sicherheitskennung kann nicht
  als Besitzer des Objekts zugeordnet werden". Ein erhöhter Prompt reicht also
  nicht; nur LocalSystem reicht. Deshalb ist der Fallback `runHere()` in der
  CLI unter Windows eine Sackgasse — dort trägt ausschließlich der Daemon.
  `wave login` und `wave up` verweigern deshalb dort ohne Dienst
  (`tunnelNeedsService()`), außer mit `--no-daemon`. Eine Pipe, deren ACL das
  Konto abweist, meldet Windows als **EPERM**, nicht EACCES (`connectFailure()`).
- **Der erste Start installiert den wintun-Treiber** und braucht dafür Sekunden:
  auf die UAPI-Pipe wird unter Windows 60 s gewartet statt 5 (23.12.2026).
- **Ein echter Dienst ist mit `bun:ffi` nicht baubar.** Ein Dienst muss
  `StartServiceCtrlDispatcher` aufrufen und `ServiceMain` auf dem Thread des
  SCM halten, bis er stoppt. Ein `JSCallback` kann das nicht: mit
  `threadsafe: true` reicht er den Aufruf an die Eventloop seines Besitzers
  weiter und **kehrt sofort zurück** (gemessen: Fremd-Thread nach ~0 ms weg,
  JS-Rumpf lief noch 1500 ms), ohne `threadsafe` hängt der Fremd-Thread und der
  Rumpf läuft **nie**. `sc create` auf `wave.exe` endet damit immer in 1053,
  „hat nicht rechtzeitig auf die Startanforderung reagiert". Der Versuch ist
  gemacht; er muss nicht wiederholt werden. Ein In-Process-Ausweg gäbe es nur
  über selbst geschriebenen Maschinencode für zwei Architekturen.

Nachgesehen wird deshalb mit `schtasks /query /tn "wave daemon"`, nicht in
`services.msc`. Drei Dinge hängen daran:

- **Die Definition ist eine XML-Datei, keine Kommandozeile.** Zwei der
  nötigen Einstellungen haben kein Flag: `<RestartOnFailure>` und
  `<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>`. Ohne Letzteres beendet der
  Aufgabenplaner den Daemon nach drei Tagen — ein Fehlerbild, das nach Netz
  aussieht. Die Datei wird als **UTF-16 mit BOM** geschrieben: `schtasks /xml`
  nimmt das seit je, UTF-8 erst neuere Windows-Versionen. Der Preis gegenüber
  `sc failure restart/2000` ist die Mindestwartezeit: `PT1M` ist der Boden,
  den der Aufgabenplaner erzwingt.
- **Erst `wave down`, dann `/end`.** Einen Task zu beenden ist ein harter Kill,
  und die NRPT-Regeln eines Waves sind Registry-Einträge — die überlebten den
  Prozess und schickten einen Namensraum weiter an einen Resolver, den es nicht
  mehr gibt. Dasselbe Paar steht in `uninstall()`.
- **Eine laufende `.exe` lässt sich nicht ersetzen.** Der Daemon *ist* diese
  Datei, also muss er weg sein, bevor irgendetwas geschrieben wird — dafür gibt
  es `InstallPlan.before`, das vor dem Binary läuft. Das Tray gehört dort
  dazu: es hält seine Kopie `wave-tray.exe` genauso fest (und der Task einer
  älteren Installation `wave.exe` selbst). Unter Unix
  braucht es das nicht: über eine laufende Datei umzubenennen ist genau das,
  worauf `replaceFile()` baut.
- **Das Tray ist ein zweiter Task, und aus denselben Gründen eine XML-Datei.**
  Es gehört dem angemeldeten Benutzer, nicht der Maschine: Logon-Trigger,
  `InteractiveToken` und `LeastPrivilege` — ein Icon gehört in eine Sitzung,
  ein erhöhtes ließe sich vom Desktop darunter nicht bedienen, und ohne
  Passwort registrieren lässt sich nur das. Ohne `<ExecutionTimeLimit>PT0S`
  wäre das Icon nach drei Tagen weg, und `DisallowStartIfOnBatteries` stünde
  auf seiner Vorgabe, die es auf einem Laptop meist gar nicht erst starten
  ließe — dieselben zwei Einstellungen ohne Flag wie beim Daemon. `wave
  install` **startet es sofort**, wie launchd und systemd es auf den anderen
  beiden tun, aber als *optionalen* Schritt: ein erhöhter Prompt eines anderen
  Kontos kann keine fremde Sitzung bespielen, und ein Tray, das nicht startet,
  ist kein Tunnel, der gescheitert ist.
- **Das Tray startet aus `wave-tray.exe`, damit kein Konsolenfenster aufgeht.**
  Ob ein Prozess eine Konsole bekommt, entscheidet das Subsystem-Feld im
  PE-Header, bevor eigener Code läuft; `wave.exe` braucht sie für die CLI. Die
  Kopie unterscheidet sich nur in diesem Feld (`windows-tray-binary.ts`). Sie
  steckt in keinem Archiv: `wave install` schreibt sie, und der Daemon gleicht
  sie **bei jedem Start vor dem Steuersocket** ab — sonst sähe das Tray nach
  einem Update eine fremde Version und startete sich endlos neu.
  `conhost.exe --headless` ist kein Ersatz (gemessen am 15.12.2026): der
  Exit-Status wird immer 0, und `schtasks /end` lässt `wave.exe` laufen.
  Kindprozesse des Trays brauchen seither `windowsHide`, und das versteckt
  auch deren erstes Fenster — deshalb der Umweg in `windowsDialog()`.

**`InstallPlan.before` ist Best effort und schweigt.** Bei einer
Erstinstallation gibt es nichts zu stoppen, und das Binary, das diese Schritte
aufrufen, existiert noch gar nicht — `spawnRunner()` fängt deshalb auch den
Spawn-Fehler ab. Die Fehlschläge zu klassifizieren statt zu schweigen ist keine
Option: `schtasks` ist **lokalisiert** (dieselbe Falle wie bei `netsh`), und
**Bun kappt einen Windows-Exit-Status auf acht Bit** — 1053 kommt als 29 an,
1073 als 49. Weder Text noch Zahl taugen als Merkmal.

**Und `sc.exe` schreibt seine Meldungen auf stdout, nicht auf stderr.** Deshalb
liest `spawnRunner()` beide Ströme in *ein* Feld. Solange nur stderr gelesen
wurde, war es leer, der Rauschfilter konnte nie greifen, und ein Lauf, in dem
alles erwartbar war, meldete drei Fehlschläge ohne eine einzige Meldung — und
`install()` sagte danach trotzdem „wave is installed and running" und gab 0
zurück. Fehlschläge werden jetzt gezählt; einer genügt für Status 1.

**`wave install` legt die Abhängigkeiten immer mit hin.** Der Daemon läuft als
root beziehungsweise LocalSystem und sieht weder PATH noch GOPATH des
Benutzers — was dort liegt, findet er nicht. Deshalb kopiert der Install
wireguard-go neben das Binary, und unter Windows dazu `wintun.dll`; ohne die
DLL startet wireguard-go, meldet ein Device und scheitert am ersten Adapter —
ein Fehlerbild, das nach Netz aussieht und keines ist. Drei Dinge daran:

- **Gesucht wird zuerst neben dem laufenden Binary** (`selfDir` in
  `findWireguardGo()` und `findWintun()`), erst danach auf dem PATH und in den
  üblichen Ecken. Ein entpacktes Archiv bringt damit die Fassung mit, die zu
  diesem Build gehört, statt an eine ältere auf dem PATH zu geraten. Nur
  `WAVE_WIREGUARD_GO` beziehungsweise `WAVE_WINTUN_DLL` schlägt das noch.
- **`wintun.dll` wird auch dort gesucht, wo wireguard-go gefunden wurde** —
  die beiden reisen in aller Regel zusammen.
- **Fehlt eines von beiden, ist der Install gescheitert**, nicht bloß
  kommentiert: er zählt es als Fehlschlag und endet mit Status 1. Ein Install,
  aus dem kein Tunnel werden kann, darf sich nicht gelungen nennen.

Beides liegt im Release-Archiv bei (siehe Images und Releases), der Install
findet also im Normalfall genau die Fassung, die zu diesem Build gehört.

Zur Architektur: keine Annahmen über Wortbreite oder Aufrufkonvention. Das
trifft vor allem `bun:ffi` — eine Signatur, die auf arm64 aufgeht, muss auch
auf amd64 stimmen, und variadische C-Funktionen wie `objc_msgSend` übergeben
ihre Argumente auf beiden Architekturen unterschiedlich.

## Ein Wave und seine Domain

**Ein Wave entsteht nicht von selbst.** Die Anmeldung legte früher ungefragt
einen an; heute landet ein erster Login auf `/waves/new` und der Wave entsteht
erst mit dem Absenden — mit Namen und **DNS-Suffix**, beide vom künftigen
Eigentümer. Der Grund ist der Suffix: unter ihm hängt jeder Gerätename
(`laptop.wave.example.com`), und ein öffentliches Zertifikat gibt es nur für
eine Domain, die dem Nutzer wirklich gehört (D6/D7). Das ist nichts, was ein
Server raten kann.

Der Standard ist `<name>.wave.internal`. `.internal` lässt sich nie delegieren,
ein Platzhalter kollidiert also nie mit einer echten Zone — er kann dafür aber
auch nie ein Zertifikat tragen. Wer keine Domain hat, behält ihn und zieht
später um.

Was daran festliegt:

- **Die Eingabe ist der ganze Suffix, nicht eine Basis.** `wave.example.com`
  ergibt `laptop.wave.example.com`, nicht `laptop.robin.wave.example.com`. Das
  Formular ist mit `<name>.wave.internal` vorbelegt, was man tippt, gilt —
  dieselbe Bedeutung, die `admin.ts set-domain` schon immer hatte.
- **Die Domain braucht mindestens zwei Labels, ein Suffix wird nie automatisch
  ergänzt.** `martins-synologie` ist abgelehnt, nicht zu `martins-synologie.wave.internal`
  ergänzt: still ergäbe das eine Zone ohne öffentliches Zertifikat, und der Hinweis
  im Formular (behalte den Vorschlag nur, wenn du keine eigene Domain hast) wäre
  hinfällig. `POST /waves` zeigt bei einer ungültigen Domain oder einem ungültigen
  Namen mit 400 das Formular erneut (`createForm()` in `routes/waves.ts`, dieselbe
  Funktion wie das GET): Eingabe erhalten, Fehler am Feld, Format und Beispiel
  dabei — das Domain-Feld trägt den Formathinweis auch ohne Fehler. Das gilt für
  das schlichte Formular des Servers; mit `WAVE_WEB_URL` gehört `/waves/new` dem
  Frontend (siehe dort).
- **Zwei Waves können nicht dieselbe Zone beantworten.** `dns_suffix` trägt
  einen Unique-Index; `createWave()` und `setWaveDomain()` fragen vorher nach
  und geben `{ conflict: "suffix" }` zurück, statt die Ausnahme des Index
  durchzureichen — die kann kein Aufrufer von „Datenbank weg" unterscheiden.
  Die Route macht daraus 409, nicht 500.
- **Der Umzug zählt `netmapVersion` hoch und schiebt.** Jedes Gerät hält eine
  Netmap mit dem alten Suffix; ohne den Stoß beantwortet sein Resolver weiter
  eine Zone, die der Wave verlassen hat. Auf denselben Wert zu setzen zählt
  nichts hoch — es hat sich nichts geändert.
- **`waveSetup()` ist die eine Stelle, die „hat der schon ein Netz?"
  beantwortet.** Login-Weiterleitung, `/api/me` und das Formular fragen alle
  dasselbe; drei eigene Antworten hießen, jemanden auf ein Formular zu
  schicken, das er nicht braucht.
- **Der `next`-Parameter läuft durch.** `wave login` auf einem frischen Konto
  geht Browser → Login → Formular → Gerätefreigabe: `/machine/authorize` ohne
  Wave leitet auf `/waves/new?next=…` weiter, statt wie früher mit 400 „no
  wave" zu antworten. Ohne das bliebe die Anfrage hängen und der Mensch müsste
  den Link aus dem Terminal noch einmal öffnen.
- **`ensureWaveForUser()` bleibt für den Weg ohne Browser.**
  `admin.ts set-password` kann niemanden fragen und nimmt deshalb weiter den
  Platzhalter — außer auf einem Server mit Abrechnung, dort legt nur
  `create-wave` von Hand einen an (siehe „Abrechnung“). Eine wartende Einladung hält es dort nach wie vor zurück; das
  Formular dagegen zeigt die Einladung an und legt trotzdem an, wenn jemand
  darauf besteht — die Regel schützt vor *automatischen* Waves, nicht vor
  gewollten.

`bun test` deckt den Anmeldeweg nicht ab: `browser_login` in `test/e2e/lib.sh`
legt den Wave inzwischen mit einem eigenen POST an. Wer an Login, `up` oder dem
Daemon etwas ändert, fährt die E2E-Skripte.

## Zwei-Faktor-Anmeldung (TOTP)

Wer sich mit **E-Mail und Passwort** anmeldet, kann einen zweiten Faktor
einschalten: einen Code aus einer Authenticator-App (RFC 6238, SHA-1, 30 s,
sechs Ziffern — das, was jede App erzeugt). Eingerichtet wird auf `/account`
(der Link ist die eigene Adresse in der Kopfzeile), mit QR-Code, Bestätigung
durch einen ersten Code und zehn Wiederherstellungscodes, die genau einmal
angezeigt werden.

```bash
wave-admin disable-2fa <email>    # das verlorene Telefon
```

Was daran festliegt (`apps/control/src/auth/two-factor.ts`, `totp.ts`):

- **Nur der Passwort-Login fragt.** Google und Pocket ID bringen ihren eigenen
  zweiten Faktor mit; ein Konto ohne Passwort hat hier nichts einzurichten.
- **Zwischen Passwort und Code gibt es keine Sitzung**, sondern eine
  *Challenge*: ein Cookie `wave_2fa` (Pfad `/auth/password`), in der Tabelle
  `login_challenges` nur als SHA-256, fünf Minuten gültig, fünf Versuche. Sie
  öffnet nichts außer dem einen Formular.
- **Gedrosselt wird je Konto, nicht je Challenge.** Wer das Passwort hat, kann
  beliebig viele Challenges öffnen; zehn falsche Codes je Viertelstunde und
  Konto sind die Grenze, sonst ließe sich die Million Codes durchprobieren.
  Dieselbe Grenze gilt für Abschalten und neue Wiederherstellungscodes — eine
  gestohlene Sitzung soll sich nicht zum Abschalten durchraten können.
- **Jeder Code gilt einmal.** Angenommen wird ein Schritt davor und danach (Uhren
  laufen auseinander), aber nie ein Schritt, der nicht neuer ist als der zuletzt
  angenommene (`users.totp_last_step`). Hochgesetzt wird in *einer* Anweisung
  mit der Bedingung im `WHERE`, ebenso das Verbrauchen eines
  Wiederherstellungscodes — zwei gleichzeitige Anfragen mit demselben Code
  kommen nicht beide durch.
- **Aktiv erst nach einem bestätigten Code.** Ein QR-Code, den nie jemand
  gescannt hat, sperrt niemanden aus; bis dahin liegt das Geheimnis in
  `totp_pending_secret`.
- **Abschalten verlangt einen Code** (oder einen Wiederherstellungscode), nicht
  bloß die Sitzung. Ohne beides bleibt nur der Operator.
- **Das Geheimnis liegt unversiegelt in der Datenbank.** Abgewogen, nicht
  vergessen: es zählt nur zusammen mit dem Passwort, und das liegt als
  Argon2id-Hash daneben. Wer einen Dump hat *und* das Passwort knackt, kommt
  durch — dagegen hülfe ein eigener Schlüssel in der Umgebung wie bei den
  DNS-Tokens, um den Preis einer weiteren Variable, ohne die nichts geht.
- **Wiederherstellungscodes** sind 50 Bit, `abcde-fghij`, gespeichert als
  SHA-256 (zufällig genug, dass es nichts zu raten gibt — wie bei den
  Einladungen). Beim Eintippen zählen Groß-/Kleinschreibung, Leerzeichen und
  Bindestrich nicht.
- **Der QR-Code entsteht im Browser** (`qrcode`, als SVG). Das Geheimnis geht
  an keinen fremden Dienst.
- **`set-password` lässt den zweiten Faktor, wie er ist.** Ein neues Passwort ist
  kein Grund, den Code abzuschalten — dafür gibt es `disable-2fa`.

## Konto löschen (DSGVO Art. 17, Google Play)

`POST /api/me/delete` (JSON `{ email, code? }`) löscht das angemeldete Konto samt
Daten; `GET /api/me/delete-preview` sagt vorher, was es täte
(`apps/control/src/auth/delete-account.ts`, Route in `routes/account.ts`).

- **Die Seite** ist `/account/delete` (feste Adresse, die Hilfe-Seite verlinkt darauf;
  `apps/web/src/app/account/delete/page.tsx`, Formular `components/delete-account.tsx`,
  Texte `i18n/delete-account.ts`, Lesen und Entscheiden `lib/delete-account.ts`). Ohne
  Sitzung geht sie über `/login?next=/account/delete` und kommt zurück. Sie lädt die
  Vorschau und zeigt vor der Bestätigung die Folgen je Wave (mitgelöscht, übergeben,
  verlassen), abgerechnete Waves mit dem Hinweis auf das Kundenportal und, bei einem
  verhindernden Wave, nur die Sperrmeldung mit den Namen bei gesperrtem Formular. Die
  Seite entscheidet nichts: Jeder Fehlercode des Servers (`confirmation-mismatch`,
  `invalid-code`, `code-required`, `throttled`, `last-admin`) hat einen eigenen Satz.
  Nach Erfolg zeigt sie „Konto gelöscht“ ohne Sitzung. Einstieg: Abschnitt auf `/account`.
  Oberflächentest: `apps/e2e/tests/t31-konto-loeschen.e2e.ts` (Marke `@t31`), die Konten
  entstehen über Einladungen und löschen sich im Test selbst.
- **Bestätigung:** die eigene Adresse (Groß-/Kleinschreibung egal); ein Konto ohne
  Adresse (Instagram) tippt im selben Feld `DELETE`. Mit aktivem TOTP ist ein Code
  oder Wiederherstellungscode Pflicht, geprüft und gedrosselt wie bei `/api/me/2fa/disable`.
- **Waves** (`waves.owner_user_id` kaskadiert, ein bloßes Löschen des Benutzers risse
  jeden eigenen Wave samt Mitgliedern mit): einziges Mitglied → der Wave geht mit
  (`deleteWave`, Pier-DNS wie sonst); weitere Mitglieder und ein anderer Admin →
  Übergabe an den Owner bzw. ältesten Admin, der Wave bleibt; weitere Mitglieder und
  der Benutzer ist der letzte Owner/Admin → 409 `last-admin` mit den Waves, nichts
  wird geschrieben. Geräte gehen überall, die Netzkarten der bleibenden Waves werden
  neu verteilt.
- **Abrechnung verhindert nichts.** Das Abo gehört dem Zahlungsdienst, nicht diesem
  Server: es läuft nach dem Löschen weiter, bis der Kunde es im Kundenportal kündigt.
  Die Vorschau nennt die betroffenen Waves (`billed`), die Logzeile
  `account-delete: subscription <id> … of wave <id>` hält es für den Betreiber fest
  (ohne Personenbezug). Ein übergebener Wave behält seine `wave_billing`-Zeile, verliert
  aber das Kundenkonto (`account_id` wird `null`).
- **Audit:** jeder bleibende Wave bekommt `account.delete` (Rolle, Zahl entfernter
  Geräte; `actor` = `deleted-account`, kein Benutzer, keine Adresse). Frühere Einträge
  mit der Person als `actor` oder `target` werden anonymisiert, offene Einladungen an
  ihre Adresse zurückgezogen.

## Anmeldung über OIDC (Pocket ID)

Neben Passwort und Google gibt es einen OpenID-Connect-Provider, geschrieben
und getestet für [Pocket ID](https://pocket-id.org) — Passkeys und sonst
nichts, also die Anmeldung, bei der kein Mitglied je ein Passwort tippt.
Authelia, Authentik oder Keycloak sprechen dasselbe.

```bash
WAVE_OIDC_ISSUER=https://id.example.com   # wie der Provider sich selbst nennt
WAVE_OIDC_CLIENT_ID=…
WAVE_OIDC_CLIENT_SECRET=…                  # weglassen für einen öffentlichen Client
WAVE_OIDC_NAME="Pocket ID"                 # steht auf dem Knopf; Vorgabe: Host des Issuers
```

In Pocket ID ist die Callback-URL `<WAVE_BASE_URL>/auth/oidc/callback`.

Was daran festliegt (`apps/control/src/auth/oidc.ts`):

- **Von Hand, nicht über arctic.** arctic holt sich Token über das globale
  `fetch`; hier ist das Netz ein Parameter, und der Test stellt einen eigenen
  Provider auf, der den PKCE-Verifier so prüft wie Pocket ID.
- **Geprüft wird alles, was sich prüfen lässt:** die Discovery muss den
  konfigurierten Issuer nennen, die Signatur des ID-Tokens gegen die JWKS
  (RS*, PS256, ES256/384, EdDSA — nie `none`, nie HMAC), dazu `iss`, `aud`,
  `azp` und `exp`. Die Spezifikation erlaubte, sich stattdessen auf TLS zum
  Token-Endpunkt zu verlassen; prüfen kostet einen Schlüsselabruf und lässt
  nichts zu diskutieren. Ein unbekanntes `kid` holt die JWKS einmal neu —
  so sieht eine Schlüsselrotation aus.
- **PKCE immer**, mit und ohne Secret.
- **Der Issuer ist Teil der Identität.** Gespeichert wird `oidc:<issuer>` als
  Provider: `sub` ist nur innerhalb eines Ausstellers eindeutig, und ein Wave,
  der den Provider wechselt, darf dessen Nutzer 42 nicht in das Konto des
  alten lassen. Der Preis: nach einem Wechsel des Issuers ist jeder Login
  zunächst ein neues Konto, und erst eine *bestätigte* Adresse verknüpft es
  wieder mit dem alten.
- **`https://` ist Pflicht**, außer auf Loopback.
- **Einladungen brauchen `email_verified`.** Pocket ID sagt das nur, wenn die
  Einstellung „Emails Verified“ es tut — im strengen Modus erst, wenn die Person
  den Bestätigungslink geklickt hat. Ohne das meldet man sich an, kann aber
  keine Einladung annehmen und wird nicht mit einem bestehenden Konto
  verknüpft. Das ist die Regel aus „Mehrere Benutzer“, nicht ein Fehler hier.
- **Ist der Provider nicht erreichbar**, antwortet `/auth/oidc/start` mit 502,
  statt in die Leere weiterzuleiten. Die Discovery wird beim ersten Login
  geholt, nicht beim Start — ein Control-Server startet auch, wenn Pocket ID
  gerade nicht da ist.

## Registrierung mit E-Mail und Passwort (`/signup`, #150)

`/signup` (nur mit `WAVE_SIGNUP_ENABLED`) bietet neben den OIDC-Anbietern immer
auch E-Mail und Passwort an -- ohne Anbieter steht nur das Formular da. Das
Konto entsteht erst, wenn der Link aus der Bestätigungsmail benutzt wurde.

```bash
WAVE_SMTP_URL=smtp://user:pass@mail.example.com:587   # smtps://host:465 für TLS von Anfang an
WAVE_MAIL_FROM="wave-mesh <noreply@example.com>"      # Pflicht mit WAVE_SMTP_URL
```

Was daran festliegt (`auth/signup-password.ts`, `routes/signup.ts`, `mail.ts`):

- **Ohne `WAVE_SMTP_URL` gibt es keine Passwort-Registrierung.** Kein Formular
  auf `/signup`, `POST /auth/signup` und `/auth/signup/confirm` antworten 404,
  `/api/auth/providers` meldet `passwordSignup: false`. Es gibt keinen Weg, eine
  Adresse zu bestätigen, also darf es auch kein Konto ergeben. Eine URL ohne
  Absender (`WAVE_MAIL_FROM`) oder mit anderem Schema verweigert `loadConfig()`
  beim Start. Der Versand ist ein `Mailer` (`mail.ts`, nodemailer); `createApp`
  nimmt einen anderen entgegen, die Tests einen Sammler (`test/mail-sink.ts`).
  Scheitert der Versand, antwortet die Registrierung mit 503 -- gleich für
  bekannte und unbekannte Adressen.
- **Eine Registrierung ist keine Zeile in `users`.** Ein Konto, das es gibt,
  kann sich anmelden; eine unbestätigte Adresse darf das nicht. Adresse und
  Argon2id-Hash des Passworts stehen in `signup_verifications`, vom Token nur
  dessen SHA-256 (wie bei `password_setups`, deren Tabelle nicht passt: dort
  gibt es das Konto schon und der Link setzt nur das Passwort). Den Link löst
  `confirm()` ein: erst dann entsteht der Benutzer, `email_verified` gesetzt,
  mit der Identität `password`. Der Link gilt einmal und 24 Stunden.
- **Das Öffnen des Links legt nichts an.** `GET /signup/confirm?token=…` zeigt nur
  einen Knopf; der POST macht das Konto. Sonst verbrauchte der Scanner einer
  Mailbox, der jeden Link abruft, das Token vor seinem Besitzer. Angemeldet wird
  nicht automatisch: danach folgt der Login (`?next=/waves/new`), wie beim
  OIDC-Erstlogin, und der Link allein ist keine Sitzung.
- **Gleiche Antwort für jede Adresse.** Status, Weiterleitung auf `/signup/sent`
  und Seite sind für neue und vergebene Adressen gleich, ebenso der Fehlerfall
  (Rate-Limit, Mail-Fehler). Das Passwort wird immer gehasht, auch wenn die
  Adresse vergeben ist, und es geht immer genau eine Mail raus. Gehört die Adresse
  einem OIDC- oder Passwort-Konto (oder einem unbestätigten Anbieter-Konto), ist
  das die Mail „Du hast bereits ein Konto“ mit Login-Link: **keine
  Zusammenführung**, nichts wird geändert. Eine Adresse mit unbestätigter
  Registrierung bekommt eine neue Mail, das alte Token ist ungültig, und es
  bleibt bei einem Konto. Ein Platzhalter aus einer Zahlung (unbestätigt, ohne
  Passwort und Login) zählt als frei und wird bei der Bestätigung übernommen, wie
  bei einem ersten Anbieter-Login (`auth/identity.ts`). Entsteht zwischen
  Registrierung und Klick ein Konto zur Adresse, verbraucht der Link sich ohne
  Wirkung: das gewählte Passwort wird nie ein Zugang zu einem fremden Konto.
- **Drei Drosseln**, im Prozess gezählt wie `LoginThrottle`: je Adresse und
  Quelle (5 in 15 Minuten), je Adresse von überall (5 in der Stunde, begrenzt
  die Mails an ein fremdes Postfach) und je Quelle (20 in der Stunde). Jede
  Anfrage zählt, auch die abgelehnte, und gezählt wird vor jeder Prüfung --
  die Ablehnung hängt an den Anfragen, nie an der Adresse.
- **Mit Frontend** (`WAVE_WEB_URL`) gehören die Seiten (`/signup`, `/signup/sent`,
  `/signup/confirm`) dem Frontend; Control nimmt nur die POSTs und leitet mit
  einem Code im Query zurück (`/signup?error=password-too-short`, `…confirm?state=done|gone`).
  Selektoren der Oberfläche: `data-signup`, `data-field`, `data-action`.

## Passwort vergessen (`/password/forgot`, #159)

Wer ein Konto mit E-Mail und Passwort hat, wählt auf der Passwort-Anmeldung
„Passwort vergessen“, bekommt per Mail einen einmaligen Link und stellt damit
ein neues Passwort ein. Es gibt es **nur mit Mailserver** (`WAVE_SMTP_URL`,
`WAVE_MAIL_FROM`, siehe oben), unabhängig von `WAVE_SIGNUP_ENABLED`: ohne ihn
fehlt der Link auf der Anmeldung, `GET /password/forgot`, `/password/reset` und
`POST /auth/password/forgot`, `/auth/password/reset` antworten 404, und
`/api/auth/providers` meldet `passwordReset: false`. Selfhosting ohne SMTP bleibt
unverändert. Code: `auth/password-reset.ts`, `auth/password-reset-mail.ts`,
`routes/password-reset.ts`.

- **Eigene Tabelle `password_resets`**, nicht `password_setups` (dort heißt
  „hat schon Zugang“ 410, hier ist es der Normalfall). Vom Token nur der
  SHA-256; gilt **einmal und 1 Stunde**. Eine neue Anfrage widerruft die offenen
  Links der Adresse; ein eingelöster Link die übrigen des Kontos.
- **Die Anfrage antwortet immer gleich** (Weiterleitung auf
  `/password/forgot/sent`, derselbe Text), ob es ein Konto gibt oder nicht. Die
  Mail geht erst **nach** der Antwort raus (Fehler nur ins Log, nie zur Person),
  und die Antwort kommt frühestens nach `minDurationMs` (400 ms), damit die Laufzeit
  nichts verrät. Mail mit Link nur an Adressen mit Passwort-Konto (das Konto, das
  `verifyLogin` anmeldet); ein Konto nur mit Anbieter-Login bekommt eine Mail
  ohne Link, Unbekannte und Zahlungs-Platzhalter nichts.
- **Drei Drosseln** wie bei der Registrierung (je Adresse+Quelle 5/15 min, je
  Adresse 5/h, je Quelle 20/h), eigene Zähler (`resetThrottles`); jede Anfrage
  zählt vor jeder Prüfung. Ohne Frontend 429 mit Seite, mit Frontend eine
  Weiterleitung mit `?error=throttled` (wie bei `/signup`).
- **Das Öffnen des Links verbraucht nichts**: `GET /password/reset?token=…` prüft
  (`isLive`) und zeigt das Formular; mit Frontend fragt dessen Seite
  `GET /api/auth/password-reset/check?token=…`. Der POST prüft `sameOrigin`
  (wie das Setup-Formular, `net/same-origin.ts`), Länge (`MIN_PASSWORD_LENGTH`
  bis `MAX_PASSWORD_LENGTH`) und löst in **einer Transaktion** unter
  `lockAddress` ein.
- **Nach dem Reset:** Hash ersetzt, **alle Sitzungen des Kontos beendet** (und
  halbe Logins mit zweitem Faktor), **keine automatische Anmeldung** -- die
  Weiterleitung geht auf die Anmeldung mit `?notice=password-changed`, der
  Zweitfaktor bleibt.
- **Selektoren der Oberfläche:** `data-reset` (`request-form`, `sent`, `form`,
  `gone`, `again`, `error`), `data-field`, `data-action` (`reset-request`,
  `reset-submit`), `a[href="/password/forgot"]` (`data-field="forgot-link"`),
  Hinweis auf der Anmeldung `data-login="notice"`.

## Getrennte Konten verknüpfen (`auth/account-link.ts`)

`resolveUser` verknüpft nur auf eine Adresse, die der Anbieter als bestätigt
meldet, und ein Login mit bekannter Identität kehrt sofort zurück. Hat ein
Anbieter die Adresse beim ersten Login nicht bestätigt, entsteht Konto B neben
dem bestätigten Konto A — und B bleibt auch nach der Bestätigung getrennt.
**Das ändert sich nicht:** eine gleiche, aber unbestätigte Adresse führt nie
zur automatischen Verknüpfung. Stattdessen führt eine geführte Verknüpfung B in
A zusammen, in drei Schritten, nur in dieser Reihenfolge, jeder serverseitig
geprüft:

1. **Frischer Nachweis der Adresse.** B (angemeldet) startet die Verknüpfung
   (`POST /account/link/start`); der Anbieter authentifiziert neu (OIDC:
   `prompt=login&max_age=0`; liefert er `auth_time`, muss es nach dem Start
   der Anfrage liegen). Im Callback muss `emailVerified` gelten und die
   Identität (`provider` + `subject`) **B** gehören. A ist das *eine* Konto, dessen
   `users.email` der Adresse entspricht und das selbst bestätigt ist; kein A
   oder mehrere → Meldung, nichts ändert sich.
2. **Nachweis der Kontrolle über A**, ohne Sitzung — B bleibt B: A's Passwort
   (mit Zwei-Faktor-Code, falls A einen hat; ob A einen hat, sagt die Seite erst
   nach dem richtigen Passwort) oder ein *anderer* Anbieter als der
   verknüpfte, dessen Identität A gehört. Die Anbieter-Anmeldung legt nichts
   an und aktualisiert nichts. Die Zähler für falsche Passwörter und Codes sind dieselben
   wie beim Login (`LoginThrottle`-Instanzen in `createApp`).
3. **Bestätigungsseite** mit Zusammenfassung (`describeMerge`), dann
   `POST /account/link/confirm`. Ein GET ändert nie etwas.

Die Anfrage ist die Tabelle `account_links` (Token als SHA-256 wie
`password_setups`, Cookie `wave_link`): gebunden an B, A, Identität und Adresse,
10 Minuten gültig, einmal verwendbar, abbrechbar; eine neue Anfrage von B
storniert die alte. Jeder Schritt lädt Anfrage, Identität und A neu (`bindings`);
die Ausführung (`mergeAccounts`) läuft in **einer Transaktion** unter
`lockAddress`, sperrt Anfrage, A und B und prüft alles erneut.

Was beim Zusammenführen passiert (die Bestätigungsseite nennt es vorher mit
Zahlen und Namen): alle Identitäten von B gehen an A; Waves von B
(`waves.ownerUserId`) gehen an A — dort wird A Eigentümer, auch wenn A schon
Mitglied war (ein Wave braucht seinen Eigentümer mit Rolle `owner`; das ist die
einzige Stelle, an der sich A's Rolle ändert); Billing hängt am Wave und bleibt;
Mitgliedschaften gehen an A, ist A schon Mitglied, bleibt A's Rolle und B's Zeile
entfällt; Geräte (`nodes.userId`) gehen an A und bleiben verbunden (Netmap-Broadcast
je Wave, kein Disconnect); `wave_auth_keys`, Einladungs- und Audit-Bezüge wandern
mit, damit nichts mit B verschwindet oder seinen Urheber verliert; alle Sitzungen
von B enden, B wird gelöscht (damit auch die Anfrage), A bekommt eine **neue**
Sitzung. Pro berührtem Wave steht `account.link` im Audit-Log.

**Auf der Oberfläche:** `/api/me` nennt unter `account` die Logins und `linkable`
(Adresse nicht bestätigt, Login über Anbieter). Das Frontend zeigt darauf einen
Hinweis (welches Konto aktiv ist, warum ein Wave fehlen kann) auf Übersicht und
`/account` sowie dort, wo man versehentlich einen weiteren Wave anlegt oder ein
Gerät freigibt: `/waves/new` (auch bei „Wave-Anlage nicht erlaubt“) und
`/devices/choose`, mit Link zu `/account/link` (Web) bzw. der schlichten Seite des
Control-Servers (ohne `WAVE_WEB_URL`: `plainLinkNotice` auf `/waves/new` und
`/machine/authorize`). Er nimmt nichts weg: Formular und Freigabe bleiben
benutzbar. Der Hinweis sagt **nie**, ob ein anderes
Konto die Adresse hält — das erfährt nur, wer sie im ersten Schritt frisch
nachgewiesen hat; sonst wäre es eine Abfrage, welche Adressen hier ein Konto
haben.

## Zertifikate

**Der Node macht den Schlüssel, der Server redet mit der CA.** Das ist die
ganze Form von D7, und sie ist so geschnitten, dass keine Seite den Schaden der
anderen anrichten kann: Ein Node erzeugt einen P-256-Schlüssel und einen CSR
und schickt nur den CSR; der Control-Server prüft die Namen darin, beantwortet
die dns-01-Challenge in der Zone des Waves und reicht die fertige Kette zurück.
**Kein privater Schlüssel verlässt je einen Node, und kein Node bekommt je ein
DNS-Token** — ein Token, das `_acme-challenge` schreiben darf, darf die ganze
Zone schreiben.

```bash
# Operator, einmal je Wave
bun apps/control/src/admin.ts set-dns-provider    <wave> <cloudflare|hetzner|ionos|inwx|manual>
bun apps/control/src/admin.ts dns-provider        <wave>
bun apps/control/src/admin.ts remove-dns-provider <wave>
bun apps/control/src/admin.ts certs               <wave>
bun apps/control/src/admin.ts allow-wildcard      <wave> <gerät>
bun apps/control/src/admin.ts deny-wildcard       <wave> <gerät>

# auf dem Gerät
wave cert [name…] [--wildcard] [--dsm | --no-dsm]
wave certs
```

**Es gibt zwei Betriebsarten, und `manual` ist keine zweite Wahl.** Es gibt
hunderte DNS-Hoster; jeder implementierte Provider deckt genau einen davon ab,
und für den eigenen ist das erfahrungsgemäß genau dann keiner, wenn man ihn
braucht. Im manuellen Modus nennt der Server den Record und wartet, bis er in
der Zone steht — bei jedem Hoster, ohne Zugangsdaten, und ohne dass hier
vorher jemand etwas gebaut haben muss. Der Preis steht in derselben Zeile: die
Erneuerung braucht dann auch wieder einen Menschen. Ein Provider ist die
Bequemlichkeit, `manual` die Zusicherung, dass es überhaupt geht.

```
$ wave cert

This wave answers dns-01 by hand, so laptop.wave.example.com needs a record first:

  name   _acme-challenge.laptop.wave.example.com
  type   TXT
  value  0Zq8…

Waiting... Ctrl-C is safe: `wave cert` takes the same order up again.
```

Was daran festliegt:

- **Das Staging-Verzeichnis ist der Vorgabewert.** `WAVE_ACME_DIRECTORY` zeigt
  ohne Zutun auf Let's Encrypts Staging; die Produktion zu erreichen ist eine
  bewusste Zeile. Deren Rate Limits verbrennt ein Fehlversuch für eine Woche,
  und ein Testlauf oder ein frischer Container darf da nicht hineinlaufen.
- **Ohne `WAVE_DNS_SECRET` wird kein Token gespeichert.** Die Tokens liegen
  AES-256-GCM-versiegelt in `dns_credentials`; der Schlüssel steht in der
  Umgebung, so wie der Signaturschlüssel. Ein Datenbank-Dump ist sonst ein Satz
  Schlüssel zu fremden Domains — das ist der eine Wert hier, dessen Verlust
  jemanden seine Domain kostet und nicht seinen Wave. `set-dns-provider`
  verweigert deshalb, statt im Klartext abzulegen.
- **`set-dns-provider` probiert den Token sofort** (`verifyZoneAccess`): ein
  TXT-Record wird geschrieben und gleich wieder entfernt. Das ist zugleich die
  Domain-Verifikation aus D6 — im Provider-Modus *ist* Schreibzugriff der
  Besitznachweis, es gibt nichts anderes zu prüfen. Und es scheitert dort, wo
  jemand zusieht, statt später in einer Challenge, die nie gültig wird.
- **Vier Provider, und einer davon hat keinen Token.** cloudflare, hetzner und
  ionos legen eine Zeichenkette hin; INWX kennt nichts, was sich auf eine Zone
  einschränken ließe, also ist die versiegelte Zeichenkette dort JSON
  (`user`, `password`, optional `totpSecret` und `sandbox`). Die Spalte bleibt
  eine — was darin steht, ist Sache des Providers, und `parseInwxAccount()`
  sagt beim Lesen, was fehlt, statt es die API sagen zu lassen. Ein Sub-Account
  nur für diese Domain ist bei INWX die einzige Art, die Vollmacht zu
  verkleinern; das steht auch in der Abfrage von `set-dns-provider`.
- **IONOS gibt es zweimal.** Dieser Provider spricht *Hosting* DNS
  (`api.hosting.ionos.com`, Key `<prefix>.<secret>`), nicht IONOS Cloud DNS.
  Getrennte Produkte, getrennte APIs, und der Key des einen ergibt beim anderen
  401 — das ist das Erste, was man prüft.
- **IONOS legt Records mit `POST` an, nicht mit dem `PATCH` der Zone.** Der
  PATCH wäre Lesen-Ändern-Zurückschreiben, und genau dort verlieren sich zwei
  gleichzeitige Aufträge: ein Wildcard und sein Apex schreiben denselben
  Recordnamen mit verschiedenen Werten, und beide müssen gleichzeitig
  dastehen. `POST` hängt an, und die Zusicherung von `setTxt` bleibt eine
  Eigenschaft des Aufrufs statt einer Hoffnung. Gelesen wird der Wert bei IONOS
  übrigens **in Anführungszeichen** zurück, anders als bei den anderen dreien.
- **Beide Neuen bekommen 300 Sekunden TTL** statt der 60 der anderen. Das ist
  der Boden, den INWX erzwingt, und er kostet nichts: der Record lebt Minuten,
  und niemand liest ihn über einen Cache — sowohl die CA als auch unsere eigene
  Prüfung fragen die autoritativen Server der Zone.
- **INWX ist eine Sitzung, kein Header.** Anmelden, Cookie mitführen, und
  zwischen zwei Zertifikaten liegen Monate — deshalb meldet `withSession()`
  sich bei Code 2200 genau einmal neu an, statt die Erneuerung an einem
  abgelaufenen Cookie scheitern zu lassen. Der zweite Faktor gehört dazu: ein
  INWX-Konto ohne 2FA ist keines, auf dem eine Domain liegen sollte, also steht
  RFC 6238 im Provider. Zweimal derselbe Code in einem 30-Sekunden-Schritt wird
  abgelehnt, deshalb wartet der zweite Login den nächsten Schritt ab.
- **Der Zonen-Fund ist bei INWX derselbe Aufruf wie das Lesen.**
  `nameserver.info` scheitert für eine Domain, die dem Konto nicht gehört —
  nach den Records zu fragen *ist* also die Frage, ob die Zone unsere ist. Auf
  welchen Fehlercode das genau hinausläuft, wird bewusst nicht geprüft: der
  Kandidat gilt als daneben und die letzte Meldung wird mitgetragen, damit ein
  echter Fehlschlag am Ende trotzdem sagt, was er war.
- **Ein Gerät bekommt nur seinen eigenen Namen.** `checkNames()` vergleicht mit
  `<hostname>.<dns_suffix>` aus der Netmap, nicht mit dem, was das Gerät
  behauptet. Ein Platzhalter-Suffix unter `.internal` wird abgelehnt, bevor
  irgendetwas bestellt wird — er ist nicht delegierbar, also kann keine CA ihn
  validieren. Dazu kommen die Namen, die das Gerät als Pier-Namen hält (D12, siehe
  „Der Pier“): aus der Datenbank, nur bei gesetztem `pier_allowed`.
- **Der Wildcard ist die eine Ausnahme, und sie ist keine von der Regel,
  sondern davon, wer entscheidet.** `*.<suffix>` steht für *jeden* Namen im
  Wave — es gibt keinen Test, nach dem er „diesem Gerät gehört". Deshalb
  braucht es einen Operator, der es über dieses Gerät sagt
  (`admin.ts allow-wildcard <wave> <gerät>`, gespeichert als
  `nodes.wildcard_allowed`), und dann trägt das Zertifikat auch den Namen der
  Zone selbst: eine Maschine, die den Wildcard fährt, fährt auch den Apex, und
  ihn zu verweigern erzwänge nur ein zweites Zertifikat mit derselben
  Reichweite. `wave cert --wildcard` fragt danach. Wer den Schlüssel hat, kann
  jeder Name im Wave sein — genau das steht auch in der Ausgabe von
  `allow-wildcard`, und `admin.ts devices` zeigt die Freigabe als `[wildcard]`.
- **Ein Wildcard *unterhalb* des Waves bleibt abgelehnt**, auch mit Freigabe:
  `*.sub.wave.example.com` deckte Namen ab, die gar nicht in diesem Wave
  liegen, und das ist nicht, was die Freigabe gewährt.
- **Wildcard heißt geteilter Schlüssel — deshalb bleibt per Node die
  Empfehlung** (D7). Sinnvoll ist er dort, wo *eine* Maschine mehrere Namen
  bedient, etwa ein Reverse Proxy: dann wird nichts verteilt, und die
  Gerätenamen landen nicht einzeln in den CT-Logs. Auf mehrere Maschinen
  verteilt ist er das Gegenteil von dem, wofür dieser Aufbau gebaut ist.
- **Der dns-01-Record eines Wildcards sitzt am Namen der Zone**, ohne Stern:
  für `*.wave.example.com` heißt er `_acme-challenge.wave.example.com`. Fragt
  ein Auftrag nach Wildcard *und* Apex, ergibt das zwei Autorisierungen mit
  demselben Recordnamen und verschiedenen Werten — beide müssen gleichzeitig
  dastehen. Genau deshalb *fügt* `setTxt` hinzu, statt zu ersetzen, und
  `removeTxt` löscht nur den Eintrag mit seinem eigenen Wert. Im manuellen
  Modus heißt das zwei TXT-Records mit demselben Namen; `wave cert` druckt
  beide.
- **Der CSR wird gelesen *und* seine Selbstsignatur geprüft.** Ohne die wäre
  ein CSR kein Besitznachweis, und ein Gerät könnte einen um den Schlüssel
  eines anderen herumgebauten Antrag einreichen. Zusätzlich müssen das Feld
  `names` und die SANs im CSR übereinstimmen: geprüft wird das Feld, ausgestellt
  wird nach dem CSR.
- **`wave cert` nennt seinen Wave mit `--control`, nicht als Positional.** Das
  Positional ist dort der *Name*; ihn an die Wave-Auswahl zu geben suchte einen
  Wave namens `laptop.wave.example.com` und fände keinen. Auf einem Gerät in
  genau einem Wave braucht es beides nicht.
- **Ein offener Auftrag je Gerät.** Jede Bestellung zählt gegen das Rate Limit
  der Domain; ein Node, der in einer Schleife wiederholt, gäbe eine Woche in
  einer Minute aus. **Ein wartender Auftrag wird dabei zurückgegeben, nicht
  ersetzt**: erneut zu fragen ist genau die Art, wie jemand sagt „ich habe den
  Record jetzt angelegt", und ein zweiter Auftrag hieße ein zweiter Record für
  nichts. Nur andere Namen fangen von vorn an.
- **Ein wartender Auftrag lebt in seiner Zeile, nicht im Speicher.** Challenge,
  Record, Challenge-URL und die Order-URL der CA stehen in
  `certificate_orders`; ein Neustart dazwischen verliert also nichts, und
  niemand muss einen Timer am Leben halten. Weitergetrieben wird er von dem,
  der nach ihm fragt — der Node pollt ohnehin.
- **Nachgesehen wird an den autoritativen Nameservern der Zone, nie über einen
  Resolver.** Der manuelle Modus fragt per Definition, bevor der Record
  existiert, und ein Resolver merkt sich dieses Nein so lange, wie die SOA der
  Zone sagt. Bei `rolenz-digital.de` sind das 3600 Sekunden: eine einzige zu
  frühe Frage, und der Record bliebe eine Stunde nach seiner Erzeugung
  unsichtbar — ein Fehlerbild, das wie ein Tippfehler aussieht. Ein
  autoritativer Server hat keinen Cache, den man vergiften könnte. Gesucht wird
  die Zone dabei von unten nach oben, wie bei den Providern.
- **Und nur mit dem richtigen Wert geht es weiter.** Steht ein falscher Wert
  dort, bleibt der Auftrag stehen, statt die CA hinschauen zu lassen: eine
  Autorisierung hat wenige Versuche, und die auf einen Tippfehler zu verbrennen
  kostet den ganzen Auftrag.
- **Der TXT-Record wird immer wieder abgeräumt**, auch wenn der Auftrag
  scheitert (`finally`). Ein misslungenes Aufräumen ist dabei nicht fatal: ein
  liegengebliebener Record ist unsauber, ein Fehler dabei, der eine gelungene
  Ausstellung verschluckt, wäre schlimmer.
- **Wann erneuert wird, entscheidet der Server**, weil nur er mit der CA
  spricht: ARI-Fenster, wenn die CA eines nennt — und darin ein *zufälliger*
  Punkt, denn der Sinn des Fensters ist, dass nicht alle zu seinem Beginn
  kommen —, sonst zwei Drittel der Laufzeit. Der Daemon sieht stündlich nach.
  Scheitert eine Erneuerung, bleibt das Datum in der Vergangenheit und der
  nächste Durchgang versucht es wieder. Ein *später* geändertes ARI-Fenster
  (Massenrückruf) erreicht ein Gerät erst mit der nächsten Ausstellung — das
  ist die bekannte Lücke.
- **Im manuellen Modus räumt niemand den Record weg.** Der Server hat nie die
  Mittel dazu gehabt; `wave certs` und `admin.ts certs` sagen, welcher Record zu
  welchem Auftrag gehört, und nach der Ausstellung darf er weg.
- **Eine Erneuerung, die einen Menschen braucht, wartet nicht.** Der Daemon
  meldet den fehlenden Record ins Log der Anmeldung und geht weiter; das
  Erneuerungsdatum bleibt in der Vergangenheit, der nächste Durchgang fragt
  wieder, und der Auftrag bei der CA bleibt so lange offen, wie die
  Autorisierung lebt. Eine Stunde in einem Ticker zu hängen wäre das Gegenteil
  von unbeaufsichtigt.
- **Jede Erneuerung erzeugt einen neuen Schlüssel.** Zertifikate sind billig;
  ein Schlüssel, der über Jahre und drei Erneuerungen auf der Platte liegt, ist
  genau das, was dieser Aufbau vermeiden soll.
- **Die Dateien liegen neben der State-Datei**
  (`<dir>/certs/<name>/{key.pem,fullchain.pem}`, ein Wildcard unter
  `wildcard.<suffix>` — ein `*` ist unter Unix ein gewöhnliches Zeichen, unter
  Windows ein verbotenes, und ein Verzeichnisname, der ein Glob ist, ist eine
  Falle für alles, was ihn je anfasst), damit sie derselben Teilung folgen wie
  die Schlüssel: systemweit unter dem Daemon, im Benutzerverzeichnis
  ohne ihn. `key.pem` bekommt 0600, die Kette 0644 — sie ist öffentlich, und
  ein Dienst muss sie lesen können.
- **Einen Hook nach der Erneuerung gibt es nicht mehr** (`--hook`, bis
  v0.22.0-develop.4). Er lief bei jeder Erneuerung als root bzw. LocalSystem,
  und wer ihn setzen durfte, hatte damit root — unter macOS und Windows jedes
  Konto der Gruppe `wave`. Den Dienst lädt neu, wem er gehört: eine
  systemd-Path-Unit oder `WatchPaths` unter launchd auf `fullchain.pem`. Die
  CLI lehnt `--hook` mit Erklärung ab, der Daemon ebenso (Notice
  `cert-hook-removed`, damit ein älteres `wave` nicht still ohne Hook
  ausstellt). Ein `hook` in einem alten Zertifikatseintrag wird gelesen, nie
  ausgeführt, und bei der Erneuerung einmal ins Log geschrieben.

Drei Dinge, die beim Nachbauen Zeit kosten würden:

- **DER und PKCS#10 stehen selbst im Repo** (`packages/crypto/src/der.ts`,
  `x509.ts`), statt `@peculiar/x509` zu nehmen. Der Grund ist derselbe wie beim
  Tray: der Client wird mit `bun build --compile` übersetzt, und eine
  Bibliothek, die einen DI-Container und Laufzeitnamen mitbringt, ist genau die
  Sorte Abhängigkeit, die das still zerlegt. Beide Seiten brauchen den Code
  ohnehin — der Node schreibt den CSR, der Server liest ihn.
- **JWS will die Signatur roh, nicht als DER.** `createSign().sign()` liefert
  unter node:crypto die DER-Hülle; ES256 verlangt `r‖s` am Stück
  (`dsaEncoding: "ieee-p1363"`). Mit der Vorgabe antwortet jede CA mit
  „malformed signature", und der Fehler zeigt nirgends auf die Ursache.
- **Der TXT-Wert ist der SHA-256 der KeyAuthorization, nicht sie selbst** —
  das ist der Unterschied zwischen dns-01 und http-01. Und der Thumbprint
  darin ist das kanonische JWK *ohne ein einziges Leerzeichen*, in
  lexikographischer Reihenfolge. Beides ergibt sonst eine Challenge, die
  pending bleibt, bis sie abläuft.

**Die Zone härten:** ein CAA-Record, der nur Let's Encrypt, nur dns-01 und nur
unseren Account zulässt:

```
wave.example.com. CAA 0 issue "letsencrypt.org; validationmethods=dns-01; accounturi=<account_url>"
```

Die `account_url` steht in `acme_accounts.account_url`. Und: **jeder
ausgestellte Name landet dauerhaft in den öffentlichen CT-Logs** (crt.sh). Wer
`laptop-von-robin.wave.example.com` ausstellt, veröffentlicht das
unwiderruflich — deshalb wird nur auf Zuruf ausgestellt und nicht für jedes
Gerät automatisch.

**Geprüft ist das gegen eine nachgebaute CA** (`apps/control/test/fake-ca.ts`),
die jede JWS-Signatur verifiziert, jede Nonce verbraucht und eine Challenge nur
gelten lässt, wenn der Record wirklich in der (ebenfalls nachgebauten) Zone
steht. Was fehlt, ist ein Lauf gegen das echte Staging-Verzeichnis mit einer
echten Domain; die E2E-Skripte decken Zertifikate nicht ab, weil dafür eine
erreichbare Zone nötig wäre.

**Den Provider setzen auch Eigentümer und Admins im Browser**, auf der Seite
`/waves/<id>/dns` (Link „Zertifikate: DNS-Provider“ in der Wave-Karte), über
`GET`/`PUT`/`DELETE /api/waves/:id/dns`. Was daran festliegt:

- **Shell und Browser sind ein Weg.** Beide gehen durch
  `configureDnsProvider()` (`dns/credentials.ts`): Platzhalter, fehlender
  `WAVE_DNS_SECRET`, fehlende Zugangsdaten und ein Token, der die Zone nicht
  schreiben kann, werden in derselben Reihenfolge abgelehnt. Eine zweite
  Fassung der Regeln wäre die Tür, durch die ein ungeprüfter Token käme.
- **JSON, nicht Formular.** Der häufigste Fehler ist ein Token, der nicht
  schreiben darf; der Grund gehört neben das Feld, mit dem Getippten noch
  darin. Geschützt ist der `PUT` wie die Policy: `SameSite=Lax` und ein
  JSON-Content-Type, den kein fremdes Formular senden kann (sonst 415).
- **Die Zugangsdaten gehen nur hinein.** `GET` nennt Provider, Datum, ob der
  Server versiegeln kann (`sealing`) und ob der Suffix ein Platzhalter ist —
  nie den Token. Das Audit trägt `dns.provider` mit dem Namen des Providers
  bzw. `dns.provider.remove`, nie das Getippte. Ein Mitglied bekommt 403, wer
  nicht im Wave ist 404.
- **Ohne `WAVE_DNS_SECRET` bietet die Seite nur `manual` an**, statt nach dem
  Tippen abzulehnen.

## Post-Quanten-Handshake (D17, M18)

**Der Tunnel tauscht Schlüssel hybrid: X25519 plus ML-KEM-768**, derselbe
Handshake wie bei Tailscale (`Noise_IKhfs+psk2_25519+MLKEM768_ChaChaPoly_BLAKE2s`,
tailscale/wireguard-go#98) — gegen „heute mitschneiden, später entschlüsseln“.
Entwurf und Abwägung stehen in `docs/PLAN.md` (D17); hier, was man wissen muss,
bevor man es anfasst.

- **wireguard-go ist unser Fork, und sein Quelltext liegt nicht hier.**
  `moellenbeck-digital/wireguard-go`, Branch `wave/hybrid-handshake`: Upstream
  plus genau #98. Gepinnt an zwei Stellen mit demselben `replace`:
  `scripts/wireguard-go/go.mod` (Archive, Dockerfiles, Workflows, E2E — gebaut
  über `scripts/install-wireguard-go.sh` bzw. `go build … golang.zx2c4.com/wireguard`
  in diesem Modul) und `mobile/core/go.mod`. `scripts/wireguard-go.test.ts` hält
  beide gleich und verbietet ein direktes `go install golang.zx2c4.com/wireguard@…`.
- **Es gibt keinen Rückfall im Protokoll**: beide Enden müssen vorher wissen, ob
  hybrid. Das sagt der Server je Paar in der signierten Netzkarte
  (`Peer.hybrid`, optional, nur `true` wird gesendet, kein `.default()`), und
  nur, wenn beide Geräte `{ type: "capabilities", hybridHandshake: true }`
  gemeldet haben (`nodes.hybrid_handshake`). Notschalter: `WAVE_PQ_HANDSHAKE=off`.
- **Gemeldet wird, was der laufende Prozess kann.** Ein Upstream-wireguard-go
  lehnt `hybrid=` ab und damit das ganze `set` — der Tunnel wäre tot statt
  klassisch. `WgControl.probeHybrid()` fragt deshalb beim Start (`set` auf den
  eigenen Schlüssel mit `update_only`, legt nichts an), und nur bei Erfolg
  schreibt `reconcile.ts` `hybrid=`, dann aber immer, auch `false`. Der Go-Kern
  bringt den Fork mit und meldet immer `true`.
- **Angezeigt wird nur, was gilt**: `handshake: "hybrid" | "classic"` je Peer im
  Status (abgelesen am Device), „post-quantum“ in `wave status` und der
  Tray-Karte, „Post-Quanten-Handshake“ als Fähigkeit in der Geräteliste. Ein
  klassischer Tunnel bekommt kein Wort.
- **Ein Wechsel beendet die Sitzung** (Fork, `SetHybridHandshake`): die laufenden
  Schlüssel stammen aus dem anderen Handshake, also verfallen sie, und die Zeit
  des letzten Handshakes wird gelöscht. Sonst sendete ein auf hybrid gestelltes
  Paar bis zu 180 s unter klassisch ausgehandelten Schlüsseln, während `get`
  schon `hybrid=true` sagt. Dasselbe `hybrid=` noch einmal kostet nichts. Kommt
  die Netzkarte auf beiden Seiten nicht im selben Augenblick an, scheitert der
  erste Handshake und der nächste folgt nach `RekeyTimeout` (5 s).
- **Eine Fähigkeitsmeldung zählt `netmapVersion` hoch**, damit der Herzschlag
  einem Gerät nachliefert, das den Broadcast verpasst hat: ein Paar mit einer
  hybriden und einer klassischen Seite kommt nie hoch.
- **Nimmt der Server `hybrid` zurück, steht das im Log des Geräts**
  („took the post-quantum handshake back“). Verlangen kann ein Gerät hybrid
  nicht; das entscheidet allein die signierte Netzkarte.
- **Die Initiation ist 1348 Byte.** Auf engen Pfaden wird sie fragmentiert;
  aufgefüllte Disco-Probes, die solche Pfade abwerten, sind geplant, nicht gebaut.
- **Geprüft:** `two-nodes.sh` (beide Devices `hybrid=true`), `mobile-core.sh`
  (Go-Kern gegen Bun-Client), NAT, Relay und `WAVE_E2E_LINK_MTU=1280`. Offen:
  Anzeige in den Apps, echtes Telefon.

## Selbstaktualisierung

**Der Daemon aktualisiert sich selbst, aus signierten Releases, über den
Control-Server** (D13, M13). Vertraut wird allein der Ed25519-Signatur mit
einem Schlüssel aus `RELEASE_PUBLIC_KEYS` (`packages/crypto/src/release.ts`),
nie dem Weg. Der Control-Server ist eine Quelle, keine Autorität: er **signiert
nie** — könnte er es, liefe auf jedem Gerät seines Waves Code als root, den
sein Betreiber geschrieben hat.

```bash
wave version                         # Build, Plattform, Stand des Dienstes
wave update                          # das beste Angebot jetzt statt nach dem Versatz
wave update --channel insiders       # Wunschkanal; "server" gibt die Wahl zurück
wave update --auto-update off        # nur anzeigen, nie selbst installieren
sudo wave install --channel … --auto-update on|off
```

Am Server: `WAVE_UPDATE_CHANNELS` (Liste, erster Eintrag ist die Vorgabe,
ungesetzt `stable`; die Kanäle heißen `stable`, `insiders`, `develop`),
`WAVE_UPDATE_REPO`, `WAVE_GITHUB_TOKEN` (Fine-grained, nur dieses Repository,
nur Contents: read). Ohne Token wird nichts angeboten. Im Release-Workflow:
das Secret `WAVE_RELEASE_SIGNING_KEY`; ohne es scheitert der Release, statt ein
Manifest zu schreiben, das kein Gerät annimmt.

Was daran festliegt:

- **Kanal und Version stehen *im* signierten Manifest.** Signierte Hashes allein
  ließen einen Server einem Gerät auf `stable` ein echtes `develop`-Build
  unterschieben. Das Gerät prüft deshalb, dass der Kanal des Manifests zu dem
  passt, den der Server ihm zugewiesen hat (`channelAccepts`). Signiert heißt
  auch hier: `looseObject`, kein `.default()` — dieselbe Regel wie bei der
  Netzkarte.
- **Die Kanäle gehören dem Server, die Wahl darin dem Gerät.** Das `hello`
  trägt einen Wunsch; steht er nicht in `WAVE_UPDATE_CHANNELS`, gilt der erste
  Eintrag. Ein Gerät in mehreren Waves hört alle Server und nimmt das höchste
  gültige Angebot — welchem Betreiber es glaubt, muss es nie entscheiden.
- **Kein Downgrade, nie.** Ein altes Release mit gültiger Signatur ist genau
  die Art, wie ein Server eine geschlossene Lücke zurückbrächte.
- **Nur der Daemon installiert, und nur die installierte Kopie.** CLI und Tray
  dürfen über IPC ein Update *anstoßen*, aber nie sagen, welches — sonst ließe
  jedes Mitglied der Socket-Gruppe root ein Binary seiner Wahl ausführen.
- **Installieren darf jeder, der den Socket benutzen darf; die Einstellungen
  nicht.** `wave update` (und „Update jetzt installieren“ im Tray) stößt nur an:
  welches Release, ob signiert, ob im zugewiesenen Kanal und ob neuer, entscheidet
  der Daemon — wer anstößt, holt bloß vor, was Auto-Update ohnehin täte. Kanal und
  Auto-Update dagegen bestimmen, welche Binaries root künftig ausführt bzw. dass er
  keine mehr bekommt (keine Sicherheitsupdates). Bis zum 30.12.2026 war auch das
  Installieren gesperrt, und ein Standardkonto bekam für ein Angebot, das der Tray
  anzeigte, nur eine Ablehnung.
- **Auf macOS und Windows sind Kanal und Auto-Update root bzw. Administratoren
  vorbehalten.** Dort ist der Zugang offen für die Gruppe `wave` (Standardkonten,
  nicht erhöhte Prozesse), und `update` mit `channel` oder `autoUpdate` fragt den
  Aufrufer: macOS per `LOCAL_PEERCRED` (uid 0, `peer.ts`), Windows über eine
  **zweite Pipe** `…\wave-waved-admin`, deren ACL nur SYSTEM und erhöhte
  Administratoren öffnen lässt — wer durchkommt, ist einer. Den Pipe-Client zu
  fragen (`GetNamedPipeClientProcessId`) geht nicht: Bun gibt unter Windows kein
  Handle heraus (`_handle.fd` ist -1, 15.12.2026), und bis dahin wurde deshalb
  auch jeder Administrator abgelehnt. Ohne gesetzte ACL gibt es die Pipe nicht.
  Nicht bestimmbar heißt abgelehnt (Notice `update-admin-only`, Status wird
  trotzdem geliefert); der reine Statusabruf ist frei. Linux fragt nicht: dort
  entscheidet die Socket-Gruppe wie bisher.
- **Die Windows-Pipe hat eine eigene ACL** (`pipe-acl.ts`): nach `listen` ersetzt
  der Daemon die DACL durch SYSTEM und Administratoren voll, Gruppe `wave` lesen
  und schreiben, sonst nichts (geschützt, nichts geerbt). Fehlt die Gruppe oder
  scheitert der Aufruf, bleibt die Standard-ACL und das Log sagt warum — die Pipe
  wird nie offener als vorher. macOS löst die Gruppe über `dscl` auf, weil
  `/etc/group` dort keine mit `dseditgroup` angelegten Gruppen kennt.
  `updateBlocker()` lässt nur `defaultBinaryPath()` zu: was woanders liegt,
  gehört einem Paketmanager oder einem entpackten Archiv, und keines davon
  startet ein Dienstverwalter neu.
- **Der Tausch ist nur Umbenennen.** Jede Datei wird zu `.old`, die neue
  rückt nach. Das geht über laufende Dateien auf allen drei Plattformen —
  Windows verbietet das Überschreiben einer laufenden `.exe`, nicht das
  Umbenennen. Gestaged wird deshalb **neben** dem Binary
  (`.wave-update-<version>`), nicht in `/tmp`: über Dateisystemgrenzen gibt es
  kein Umbenennen.
- **`pending` wird geschrieben, bevor sich die erste Datei bewegt**, und
  `broken`, bevor die alte zurückkommt. Ein Stromausfall mittendrin findet
  beim nächsten Start in beiden Fällen den Weg.
- **Die Probezeit läuft an der Uhr, nicht an einem Timer.** Die neue Fassung hat
  fünf Minuten für eine Control-Verbindung; `Updater.init()` prüft das vor
  jedem Tunnel. Eine Fassung, die immer wieder abstürzt, kommt bei jedem
  Neustart dort vorbei und rollt zurück, sobald die Frist um ist. Eine Fassung,
  die abstürzt, bevor sie den Zustand liest, erreicht das nicht — das ist die
  bekannte Lücke.
- **Neu gestartet wird durch Beenden.** systemd (`Restart=always`) und launchd
  (`KeepAlive`) starten jeden Ausgang neu. Der Aufgabenplaner nicht, auch nicht
  über `RestartOnFailure`: das greift nur, wenn der Task nicht starten konnte,
  nicht bei einem Ausgang mit Fehlerstatus. Unter Windows startet deshalb ein
  Helfer den Task neu (`windowsRestartCommand`), und dieser Helfer darf **kein
  Kind des Daemons** sein. Kinder leben im Job-Objekt des Tasks, der gilt als
  laufend, solange einer davon lebt, und `IgnoreNew` verwirft dann das
  `schtasks /run`. Bis zum 2.1.2027 war der Helfer ein solches Kind, und jedes
  Update ließ unter Windows die neue Fassung auf der Platte liegen, ohne dass
  bis zum nächsten Boot etwas lief. Jetzt legt WMI (`Win32_Process.Create`) den
  Helfer außerhalb des Jobs an. Er wartet, bis die alte PID weg ist, und ruft
  `Start-ScheduledTask` auf, bis ein `wave.exe daemon` vom selben Pfad läuft
  (höchstens zwei Minuten). Geprüft sind die Skripte und `Win32_Process.Create`
  ohne Adminrechte; ein ganzes Update als SYSTEM noch nicht.
- **Das Tray sagt ein Update an drei Stellen, alle aus `updateNotice()`:**
  Tooltip, Menü (mit „Install update now", außer wo diese Kopie sich nicht
  selbst aktualisiert) und die Unterzeile der Karte. Gewählt, weil alle drei
  Plattformen sie schon zeichnen — es ist eine reine View-Änderung ohne
  Toolkit-Code.
- **Und einmal je Version als Dialog mit „Install now"** (`prompt.ts`):
  unter Linux eine Desktop-Benachrichtigung mit Aktion über D-Bus (GNOME und
  KDE zeichnen einen Knopf, mako führt beim Klick die Standardaktion aus — die
  ist dieselbe), unter macOS `osascript`, unter Windows ein kleines
  WinForms-Fenster über PowerShell. Die beiden Letzten laufen **als eigener Prozess**, nicht über
  die FFI des Trays: ein modaler Dialog im Tray-Thread hielte Icon und
  Steuersocket an, solange er dasteht, und ein Angebot steht womöglich
  stundenlang. Der Text geht **über die Umgebung** hinein, nie ins Skript —
  er trägt eine Version, die von einem Server kam. Unter macOS liest das Skript
  sie mit `do shell script`, **nicht mit `system attribute`**: Letzteres
  dekodiert die Umgebung als MacRoman, und jeder deutsche Dialog sagte
  „verf√ºgbar" (11.10.2026). Welche Version installiert wird, entscheidet auch
  hier der Daemon; der Dialog sagt nur „jetzt".
  Geprüft ist unter Linux, dass der Benachrichtigungsdienst die Aktionen
  annimmt; macOS und Windows nur als Befehlszeilen.
- **Der Dialog trägt immer das wave-Zeichen**, nie ein Systemsymbol — er
  fragt, ob als root etwas installiert werden darf, und soll auf einen Blick
  sagen, wessen Frage das ist. Keiner der drei nimmt Pixel, also schreibt
  `promptIcon()` das Zeichen einmal je Tray als PNG und `.ico` in ein eigenes
  `mkdtemp`-Verzeichnis (0700, kein vorhersagbarer Name in einem geteilten
  `/tmp`), und der Pfad geht wie der Text über die Umgebung hinein. Drei
  Dinge daran: `display dialog … with icon` nimmt ein PNG (unter macOS 26
  nachgesehen), verweigert aber **den ganzen Dialog**, wenn die Datei fehlt —
  deshalb fällt er ohne Datei auf `note` zurück statt auf nichts. Eine
  MessageBox kann kein eigenes Symbol, also ist es unter Windows ein Formular,
  und weil das dort ungefahren ist, zeigt sein `catch` die alte MessageBox.
  Unter Linux geht die Datei als `file://`-URI in `app_icon`.
- **Das Tray beendet sich, wenn der Daemon eine andere Version meldet**
  (`Status.daemon.version`), mit Status 75 — Neustart bringt die neue Fassung.
  Es ist dieselbe Datei, aber ein eigener Prozess, und liefe sonst mit altem
  Code weiter.
- **Unter macOS verlässt sich der Daemon darauf nicht** (#238,
  `tray-restart.ts`): beim ersten Start einer Version startet er das Tray des
  Konsolenbenutzers per `launchctl kickstart -k` neu. Erledigt ist eine Version
  erst nach einem gelungenen Neustart (Marker `tray-restarted-for` neben der
  State-Datei: `<version>` bzw. `<version> failed <n>`). Ein Fehlschlag wird
  gezählt und wiederholt, im selben Start nach 30 s, 2, 10 und 30 min und beim
  nächsten Start wieder, höchstens `MAX_TRAY_ATTEMPTS` (6) Mal je Version. Sitzt
  niemand am Mac, zählt das nicht, und es wird später wieder gefragt. Bis zum
  30.12.2026 galt schon ein gescheiterter Versuch als erledigt, und das Tray
  blieb dann auf dem alten Build, wenn es sich nicht selbst beenden konnte.
- **Ein lokaler Build heißt `X.Y.Z+local`.** Build-Metadaten zählen beim
  Vergleich nicht; als Vorab-Suffix sähe jeder lokale Build älter aus als das
  Release, aus dem er stammt, und würde darauf „aktualisiert".
- **Der Server ist kein offener Proxy.** `/v1/update/…` reicht nur Archive aus
  einem gerade angebotenen Manifest, nur an angemeldete Knoten, und folgt der
  Umleitung auf den Speicher von Hand und **ohne Token**.

## Mehrere Waves auf einem Gerät

Ein Gerät kann in mehreren Waves gleichzeitig sein — verschiedene Server,
verschiedene Benutzer. Der State hält dafür eine Liste von **Anmeldungen**
(`apps/client/src/state.ts`), jede mit eigenen Schlüsseln, eigener Node-ID,
eigenem gepinnten Signaturschlüssel, eigenem Interface und eigenem UDP-Port:
`wave0`/41641, `wave1`/41642 und so weiter. Der Daemon hält je Anmeldung einen
Tunnel; `wave up` ohne Adresse bringt alle mit `autoStart`,
`wave logout <url>` verlässt genau eine.

**Der Control-Server ist die Identität — bis auf weitere Waves dort.** Jedes
Kommando, das eine Anmeldung meint, nennt ihre URL: `wave up <url>`,
`wave down <url>`, `wave logout <url>`. Im IPC-Protokoll heißt das Feld deshalb
`controlUrl` und nicht `profile`, und `waveLabel()` in `@wave/ipc` kürzt die
URL fürs Anzeigen auf Host und Port — ein Etikett, nie ein Schlüssel. Zwei
Identitäten nebeneinander zu führen war genau der Fehler, der weiter unten
beschrieben ist.

**Ein Server kann mehrere Waves tragen, und ein Gerät in mehreren davon sein**
— getrennte Projekte oder Firmen auf einem Control-Server. Dort reicht die URL
nicht mehr als Name, also bekommt erst die *zweite* Anmeldung am selben Server
einen eigenen Schlüssel: `id` = `<url>#<8 Hex>` (`profileKey()` in
`state.ts`, `Profile.Key()` im Go-Kern). Die erste behält die nackte URL, damit
jede bestehende Anmeldung, jedes Skript und jede Logzeile bleibt, wie sie war.
Was daran festliegt:

- **Weiter heißt ausdrücklich weiter.** `wave login <url>` meint die Anmeldung,
  die es dort schon gibt; eine neue gibt es nur mit `--new-wave` (und nur über
  den Daemon), in der App mit „Weiteren Wave an diesem Server hinzufügen".
  Welcher Wave es wird, sagt der Mensch bei der Freigabe im Browser — der
  Server fragt bei mehreren Mitgliedschaften ohnehin.
- **Angezeigt wird die DNS-Zone.** `label` wird beim Beitritt aus
  `netmap.dns.suffix` gespeichert; `wave profiles`, Tray und App zeigen sie,
  und `matchProfiles()` nimmt Schlüssel, Zone, URL und Host, in dieser
  Reihenfolge. Die URL trifft dabei genau die erste Anmeldung dort — einen
  Schlüssel, der passt, gibt es nur einmal.
- **Die Laufzeit hängt am Schlüssel, nicht an der URL**: Runtimes, Claims,
  Logpräfix (`[<url>#<hex>]`) und Zertifikate. Der Updater vergisst einen
  Server erst, wenn keine Anmeldung dort mehr übrig ist.
- `test/e2e/same-server.sh` fährt das durch: ein Server, zwei Waves, Gerät A
  in beiden, ein Peer in jedem, die beiden Peers erreichen sich nicht, und
  `wave down`/`up`/`logout` treffen nur den genannten.

**`wave install` kennt keinen Server.** Es richtet die Maschine ein — Dienst,
Tray, Autostart — und sonst nichts; es gibt keine Datei, in der „der" Server
stünde. Beigetreten wird ausschließlich mit `wave login <control-server-url>`,
so oft man mag. Das war einmal anders, und der Umweg hat gekostet: der Daemon
wurde mit einem `WAVE_CONTROL_URL` installiert, `wave up` legte daraus
stillschweigend eine erste Anmeldung an, und die Adresse stand danach an zwei
Stellen — in `/etc/wave/wave.env` und in der Anmeldung. Zog der Server um,
änderte das Bearbeiten der Env-Datei nichts, weil der Daemon aus `controlUrl`
startet. Ein Gerät, das plötzlich in einem Wave war, den niemand genannt hatte,
kam aus derselben Ecke.

Daraus folgen drei Regeln, die der Code jetzt einhält:

- **`up` tritt nie bei.** Ohne Anmeldung sagt es, dass `wave login` der Weg
  ist, und legt nichts an — weder in der CLI noch im Daemon.
- **Eine unbekannte URL ist immer ein weiterer Wave, nie ein Ersatz.** Damit
  gibt es den Fall „Server umgezogen" nicht mehr als Automatik: wechselt eine
  Adresse, ist das eine neue Anmeldung, und die alte wird mit
  `wave logout <alte-url>` los. Das kostet eine erneute Freigabe und ist der
  Preis dafür, dass nichts mehr rät. (Sauberer wäre, den Umzug am gepinnten
  Signaturschlüssel zu erkennen — der identifiziert den Control-Server
  ohnehin. Das ist offen.)
- **`login` prüft die Adresse, bevor sie im Zustand landet.** Der nackte Host
  ist das, was `wave profiles` druckt, also auch das, was man zurücktippt —
  wörtlich gespeichert wird daraus eine Anmeldung, deren `controlUrl` keine URL
  ist: sie belegt einen Interface-Platz, scheitert für immer an „Invalid URL"
  und steht neben der echten in der Liste. `normaliseControlUrl()` ergänzt
  fehlendes `https://`, wirft den Schrägstrich am Ende weg und lehnt alles ab,
  was danach keine http(s)-URL ist. Am 16.09.2026 einmal so passiert, mit zwei
  Leichen im Zustand.
- **Eine Verweigerung muss beim Aufrufer ankommen, nicht nur im Journal.** Der
  Daemon protokollierte „not in a wave at …" und antwortete trotzdem `ok`; die
  CLI druckte darauf `left …` und endete mit 0 — ein Logout, das nichts entfernt
  hatte, sah aus wie Erfolg. `up`, `down` und `logout` geben deshalb eine
  Meldung zurück statt `void`, und der Handler macht daraus ein `error`.
- **Jeder „Best effort"-Netzaufruf braucht eine Schranke.** `logout` sagt dem
  Server Bescheid und räumt lokal auf; ohne Zeitlimit hing der unerreichbare
  Server länger als das 20-s-Limit der CLI, und ein lokal gelungenes Logout
  meldete „the daemon did not answer". Fünf Sekunden reichen, danach wird
  lokal aufgeräumt.
- **Was `wave profiles` druckt, muss `wave logout` auch annehmen.** Die erste
  Spalte ist das kurze Etikett, und genau das tippt man zurück — die volle URL
  zu verlangen hieße, die eben ausgegebene Zeichenkette abzulehnen.
  `matchProfiles()` nimmt deshalb beides und dazu den nackten Host, in dieser
  Reihenfolge. Bei mehreren Treffern **rät es nicht**, sondern nennt sie: zwei
  Waves auf demselben Host unter verschiedenen Ports gibt es, und den falschen
  Tunnel abzuräumen wirft Schlüssel weg.
- **Alle Kommandos lesen dieselbe Quelle.** `wave profiles` fragt den Daemon,
  wenn einer läuft, und liest die Datei nur sonst. Vorher las es immer die
  Datei — und ein unprivilegierter Aufruf sah damit seinen eigenen, leeren
  Zustand statt dem, was die Maschine wirklich fährt, während `wave status`
  daneben die Wahrheit zeigte.

Das Tray hängt an derselben Liste: es zeigt jede Anmeldung mit ihrem Server,
ihren Maschinen und einem eigenen Schalter. Ohne Anmeldung sagt es das und
nennt `wave login` — einen „Connect"-Knopf bietet es nur, wenn es den Daemon
gar nicht erst fragen konnte, denn das ist etwas anderes als „nirgends
angemeldet".

Die alte Ein-Enrolment-Datei wird beim Lesen gefaltet (`loadProfiles()`), damit
ein bestehendes Gerät seine Schlüssel behält.

- **Adressen dürfen sich nicht überschneiden.** Der Server gibt jedem Wave ein
  `/16` aus `10.64.0.0/10` (siehe D5). Zwei unabhängige Server wissen nichts
  voneinander, deshalb `WAVE_IPV4_CONTAINER`. Bleibt trotzdem eine
  Überschneidung, **verweigert der Client den zweiten Wave**
  (`apps/client/src/overlap.ts`) und nennt beide, statt eine Route still zu
  überschreiben — der laufende Tunnel bleibt oben.
- **Nie in `100.64.0.0/10` hinein adressieren.** Der Bereich ist verlockend
  (andere Mesh-VPNs nehmen ihn, Heimnetze nicht), aber wo ein solches läuft,
  verwirft es unter Umständen Pakete daraus, die auf einem fremden Interface
  ankommen. Ein Wave darin
  verliert IPv4 in Antwortrichtung und behält IPv6 — ein Fehlerbild, das nach
  allem aussieht außer nach dem Adressplan. Am 14.09.2026 einmal durchgemacht:
  Migration 0003 hinein, 0004 wieder heraus.
- **Je Tunnel ein WireGuard-UAPI-Socket.** Der Pfad in `--wg-socket` benennt
  nicht einen Socket, sondern das Verzeichnis: `wave1` bekommt
  `<dir>/wave1.sock`. Teilen sich zwei Tunnel einen, redet der zweite mit dem
  Gerät des ersten und sein Interface entsteht nie.
- **Je Tunnel ein Resolver.** Unter Linux hat jeder Wave eine eigene
  Tunneladresse, Port 53 ist auf allen frei. Unter macOS teilen sie sich
  Loopback, deshalb `resolverEndpoint()` statt `resolverAddress()`: ab 5354
  aufwärts, und `/etc/resolver/<domain>` bekommt eine `port`-Zeile dazu.
- **Der Suchpfad addiert sich.** Jede Wave-Zone ist auf ihrem Interface eine
  Search-Domain, ein nackter Name wird also in jedem Wave probiert und die erste
  Antwort gewinnt. Bei gleichnamigen Knoten in zwei Waves ist das mehrdeutig —
  eine Eigenschaft, keine Panne.
- **Der Status ist eine Liste.** `Status` im IPC-Protokoll trägt
  `profiles: ProfileStatus[]`, je Eintrag mit seiner `controlUrl` als Schlüssel;
  ein alter `wave` gegen einen neuen `waved`
  scheitert sichtbar am Schema, statt still das falsche anzuzeigen.

## Dateien senden (Filedrop, #230)

Eine Datei geht über das Mesh von einem Gerät zum anderen: Tray („Datei senden…“),
Datei-Manager („Mit wave senden“), `wave send [--to <Gerät>] [Datei…]`, auf dem Telefon
der Teilen-Dialog. Alles in einem Ticket, mit diesen Festlegungen des Menschen:

- **Gleicher Benutzer: ohne Nachfrage. Anderer Benutzer: Tray-Benachrichtigung mit
  Annehmen/Ablehnen, nach 60 Sekunden ohne Antwort gilt sie als abgelehnt**
  (`FILEDROP_ANSWER_TIMEOUT_MS` in `packages/ipc/src/filedrop/wire.ts`). Der Absender wartet
  15 Sekunden länger, damit die Ablehnung, die er sieht, das Wort des Empfängers ist.
- **ACL: „erreichbar“ genügt.** Keine eigene Freigabe, kein eigener Port in der Policy.
  Wer im Netzplan eines Geräts steht, lässt sich auswählen; die Ports regelt der Empfänger:
  `filterOf()` (`apps/client/src/engine.ts`) fügt jeder Regel des `packetFilter`, die dieses
  Gerät erreicht, den TCP-Port 47474 für dieselben Quellen hinzu (`withFiledropRules`). Eine
  Regel, die das Gerät nicht erreicht, bleibt unverändert; keine Policy heißt weiter kein Filter.
- **Ablage: Downloads-Ordner des Empfängers** (Linux: `XDG_DOWNLOAD_DIR`), nie überschreiben
  (`name (1).ext`), keine Größengrenze. Der Empfänger streamt auf die Platte in eine
  `.wave-part`-Datei und benennt sie erst nach geprüfter Größe und SHA-256 um.
- **Ziel offline: Fehler, keine spätere Zustellung.**

**Wer „gleicher Benutzer“ entscheidet:** nur der Empfänger, aus seiner eigenen signierten
Netmap. `Peer.userId` (`packages/proto/src/netmap.ts`, vom Control-Server in `toPeer()`
gesetzt) gibt es für die eigenen Geräte und die der Peers *derselben* Wave, nicht für
getaggte Geräte (die sind ihre Tags, wie in der Policy) und nicht für Geräte anderer Waves
(Shared Pier, verknüpfte Geräte). Der Empfänger nimmt die `userId` des Peers, dessen
Tunneladresse die Verbindung belegt (`receiveContextFor()` in `packages/ipc/src/filedrop/targets.ts`),
und vergleicht sie mit seiner eigenen. Eine Angabe des Senders zählt nie; fehlt eine der beiden
Ids (alter Control-Server, alter Peer), wird gefragt.

**Das Protokoll** (`wire.ts`): eine TCP-Verbindung je Datei auf die Wave-Adresse des Ziels, Port
47474. `{"type":"offer","v":1,"name","size"}\n` → `{"type":"accept"}\n` oder
`{"type":"reject","reason"}\n` → `size` Bytes und 32 Bytes SHA-256 → `{"type":"done"}\n` oder
`{"type":"error","reason"}\n`. Dreimal gebaut: TypeScript (`packages/ipc/src/filedrop`), Swift
(`mobile/ios/WaveShare/Filedrop.swift`), Kotlin (`mobile/android/.../Filedrop.kt`); ändert sich eines,
ändern sich alle.

**Wer empfängt:** das Tray (`apps/tray/src/filedrop.ts`), nicht der Daemon: es läuft in der
Sitzung des Menschen, schreibt in *seine* Downloads und fragt *ihn*. Es lauscht auf der Wave-Adresse
jedes Tunnels, der oben ist, nie auf `0.0.0.0`, und liest Peers, `userId` und Adressen aus dem
Status des Daemons. Ohne laufendes Tray gibt es keinen Empfänger (der Absender sieht „kein
Empfänger“). Mehrere Benutzer an einer Maschine teilen sich den Port: der erste gewinnt. Kann die
Abfrage nicht gezeigt werden (kein Benachrichtigungsdienst), gilt sie als abgelehnt.

**Die Dialoge des Absenders.** Unter Linux zeichnet sie GTK selbst
(`filedrop-dialogs-gtk.ts`, ab GTK 4.10): die Datei über `GtkFileDialog`, danach ein kleines Fenster
mit Wave-Dropdown und der Geräteliste dieses Waves, im Stil des Hauptfensters
(`management-style-gtk.ts`). zenity/kdialog sind nur der Rückfall. **Kein `GtkAlertDialog`**: er legt
je Gerät einen Button nebeneinander, mit 29 Geräten wurde das Fenster breiter, als sich zeichnen
lässt (Absturz bzw. unsichtbar, 29.12.2026), und sein Konstruktor ist variadisch, was `bun:ffi` nicht
aufrufen kann. **macOS und Windows** fragen nach dem Gerät im gleichen Aufbau und in den gleichen
Farben (`device-picker.ts`), aber als Kindprozess: WinForms über PowerShell, AppKit über
`osascript -l JavaScript`. Sie antworten mit `picked:<index>` oder `cancelled`; kommt gar nichts,
ging das Fenster nicht auf, und es folgt die flache Liste mit dem Wave in Klammern, die auch
zenity/kdialog zeigen. **Beide Fenster sind auf echter Hardware ungefahren**, geprüft sind nur Skript
und Antworten gegen Attrappen.

**Eine Host-Firewall wird angesagt, nicht geöffnet** (wie bei `wave expose`, `host-firewall.ts`). ufw
mit `DROP` verwirft TCP 47474 auf `waveN`; das Tray lauscht, der Absender sieht „nicht erreichbar“
(29.12.2026). Nur root darf ufw fragen, also prüft der Daemon (`checkFiledropFirewall()`, nur solange
jemand den Status beobachtet; alle 5 min, blockiert alle 30 s) und legt `filedropFirewall` in den
Status; das Tray zeigt „Dateiempfang blockiert…“ unter „Datei senden…“ und den Befehl unter
„Diagnose“. `joinCommands()` macht aus den Befehlen aller Waves eine Zeile. macOS und Windows werden
nicht gefragt.

**Telefone senden nur.** iOS: Share Extension `WaveShare` (`org.wavemesh.app.share`, braucht ein
App-ID und ein Profil im Apple-Developer-Konto, siehe `mobile/ios/upload.sh`), Geräte aus dem
zuletzt gespeicherten Status der App. Android: `ShareActivity`, der Socket wird wie bei „Verbindung
prüfen“ an das VPN-Netz gebunden, weil die App aus ihrem eigenen Tunnel ausgenommen ist. Die
Übertragung läuft, solange das Fenster offen ist; einen Dienst dahinter gibt es nicht.

**Datei-Manager** (`apps/client/src/file-manager.ts`, von `wave install` geschrieben, nur mit Tray):
Dolphin (Service-Menü), Nemo (Action), Nautilus und Caja (Skripte), Finder (Quick Action
`~/Library/Services/Send with wave.workflow`), Windows (Registry `HKLM\Software\Classes\*\shell\wave.send`
über `wave-tray.exe`, das keine Konsole öffnet; bei mehreren Dateien startet Explorer es je Datei).
Thunar fehlt: seine Aktionen stehen in einer Datei des Benutzers, in die ein Installer nicht schreibt.

**Getestet** wird der Kern auf Loopback mit echten TCP-Verbindungen (`packages/ipc/test/filedrop.test.ts`,
`apps/tray/test/filedrop.test.ts`, `apps/client/test/file-manager.test.ts`, `engine-filedrop.test.ts`).
Nicht gefahren: Dateidialoge und Benachrichtigungen auf den drei Desktop-Systemen, die Einträge der
Datei-Manager, iOS und Android, und eine Übertragung durch einen echten Tunnel.

## Mehrere Benutzer in einem Wave

Ein Wave ist ein Netz mehrerer Menschen, nicht eines Kontos. `wave_members`
hält je Mitglied eine Rolle — `owner`, `admin`, `member` —, und **alle Geräte
aller Mitglieder sehen sich gegenseitig**: `buildNetmap()` fragt den Wave, nicht
den Benutzer. Damit ist offene Frage 5 aus `docs/PLAN.md` mit „voller Mesh"
beantwortet; ACLs bleiben M7.

Hineingekommen wird auf zwei Wegen, und beide enden in derselben Tabelle:

```bash
# Operator auf der Shell des Servers
bun apps/control/src/admin.ts create-wave   <email> <name> [domain]
bun apps/control/src/admin.ts members       <wave>
bun apps/control/src/admin.ts add-member    <wave> <email> [admin|member]
bun apps/control/src/admin.ts remove-member <wave> <email>
bun apps/control/src/admin.ts invite        <wave> <email> [admin|member]
bun apps/control/src/admin.ts revoke-invite <wave> <email>
bun apps/control/src/admin.ts devices       <wave>
bun apps/control/src/admin.ts remove-device <wave> <hostname|node-id>
bun apps/control/src/admin.ts set-domain    <wave> <domain>
bun apps/control/src/admin.ts delete-wave   <wave>
bun apps/control/src/admin.ts migrate-accounts [--dry-run]   # Kundenkonten, siehe „Abrechnung (Stripe)“
```

`<wave>` ist Name, Id oder die Adresse des Eigentümers — bei mehreren Treffern
nennt `resolveWave()` sie, statt einen zu nehmen. Im Alltag reicht die
Oberfläche: die Personenliste steht in der Wave-Karte neben den Geräten, mit
Einladungsformular und je Zeile einem Knopf zum Entfernen sowie, wo der
Betrachter es darf, einer Rollenauswahl mit „Speichern“ — und die Geräteliste
darüber trägt denselben Knopf zum Entfernen, sichtbar nur für Eigentümer und
Admins.

Was daran nicht verhandelbar ist:

- **Eine Einladung gehört zu einer Adresse.** Ein Link, den jeder einlösen kann,
  wäre eine Registrierungsseite mit Umweg — und die gibt es hier absichtlich
  nicht. `acceptInvite()` prüft die Adresse *und* dass der Anmeldedienst sie
  bestätigt: sonst könnte sich bei einem schlampigen Provider jemand unter
  fremder Adresse anmelden und den Platz nehmen. Dieselbe Lücke, wegen der
  Konten nie über unverifizierte Adressen verknüpft werden.
- **Der Token ist das Geheimnis, gespeichert wird nur sein SHA-256.** 32
  Zufallsbytes, kein Argon2id: bei der Entropie gibt es nichts zu raten, und
  der Vergleich läuft bei jedem Klick. Der Link ist deshalb **einmal** sichtbar,
  auf der Seite direkt nach dem Anlegen; verloren heißt neu einladen. Eine
  zweite Einladung für dieselbe Adresse zieht die erste zurück — zwei gültige
  Links für einen Platz wären das Gegenteil von Zurückziehen.
- **Eine wartende Einladung verhindert den eigenen Wave.** `ensureWaveForUser()`
  legt nichts an, wenn für die Adresse eine Einladung offen ist. Sonst
  entschiede die Reihenfolge zweier Klicks: wer sich anmeldet, bevor er den Link
  öffnet, hätte hinterher zwei Waves, einen davon hat niemand bestellt — und
  sein nächstes Gerät müsste gefragt werden, in welchen es gehört. `/api/me`
  liefert die offenen Einladungen deshalb mit, damit die leere Übersicht sagen
  kann, warum sie leer ist.
- **Ein Gerät gehört zu genau einem Wave, und bei mehreren fragt der Server.**
  `approveRequest()` nimmt bei einer Mitgliedschaft die eine (der Normalfall,
  und der, den die E2E-Skripte gehen) und legt bei mehreren die Auswahl in den
  Browser — dort sitzt der Mensch, der es weiß. Eine unbekannte Wave-Id wird
  **erneut gefragt**, nicht mit der ersten beantwortet: ein altes Formular darf
  kein Gerät irgendwohin legen. Ohne Frontend ist das Formular ein schlichtes
  auf `/machine/authorize`, mit Frontend die Seite `/devices/choose` — und
  zwar **immer**, auch bei genau einer Wave.
- **Das Öffnen des Links ist nicht die Freigabe, das Absenden ist es.** Der
  `GET /machine/authorize` zeigt nur; aufgenommen wird im POST. Das war lange
  andersherum, mit der Begründung, die Request-Id sei unerratbar und habe im
  eigenen Terminal gestanden. Die Begründung zeigt in die falsche Richtung:
  unerratbar ist die Id für *Dritte*, aber sie ist nicht das Geheimnis des
  Nutzers — ein Angreifer bekommt eine, indem er `wave login` gegen diesen
  Server laufen lässt, wofür es weder Konto noch Einladung braucht. Danach
  genügt es, ein angemeldetes Mitglied auf den Link zu locken: `SameSite=Lax`
  schickt das Sitzungscookie bei einer Top-Level-**GET**-Navigation mit,
  anders als beim Cross-Site-POST, auf dem die Wave-Formulare ruhen. Am
  23.09.2026 nachgebaut — ein fremdes Gerät bekam `10.64.0.1` im Wave des
  Opfers. Die eine Klick-Reibung, die eingespart werden sollte, ist genau das,
  was den Schritt trägt; der Test dazu steht in
  `apps/control/test/machine-approval.test.ts`. Für die E2E-Skripte heißt das
  `approve_device` in `test/e2e/lib.sh` statt eines `curl` auf den Link.
- **Entfernen nimmt die Geräte mit.** Bliebe der Knoten stehen, behielte ein
  Ausgeschiedener eine signierte Netmap, seine Adresse und einen Peer-Eintrag
  auf jedem fremden WireGuard-Interface. `removeMember()` löscht deshalb die
  Knoten des Mitglieds in diesem Wave, zählt `netmapVersion` hoch und der
  Handler schiebt danach — erst das entfernt ihn aus den Netzkarten der anderen.
- **Die Rolle wechselt zwischen `admin` und `member`, nach denselben Regeln wie
  Einladen und Entfernen.** `changeRole()` hinter
  `POST /waves/:id/members/:userId/role` (Formfeld `role`, alles außer `admin`
  und `member` ist 400 — `owner` lässt sich weder ändern noch vergeben, die
  Übergabe bleibt ein eigener Schritt). Der Eigentümer stellt jedes andere
  Mitglied um; ein Admin befördert nur ein `member` und fasst keinen anderen
  Admin an — auch nicht auf die Rolle, die er schon hat, die Verweigerung
  kommt vor dem „nichts zu tun“. Die eigene Rolle ändert niemand, der
  Eigentümer eingeschlossen. Dieselbe Rolle noch einmal ist kein Fehler und
  schreibt weder Audit noch Netmap-Version. Eine echte Änderung zählt
  `netmapVersion` hoch und der Handler schiebt danach, denn die Rolle fließt
  über `aclSubjects()` in `role:` der Policy — erst der Push bringt die neue
  Erreichbarkeit auf die Geräte. Audit: `member.role` mit Ziel `userId` und
  `detail { from, to }`. Die Oberfläche zeigt die Auswahl nur, wo
  `mayChangeRole()` (`apps/web/src/lib/control.ts`) wahr ist; die Regel steht
  dort ein zweites Mal und muss mit `changeRole()` gleich bleiben, geschützt
  wird aber nur im Backend. Dafür liefert `/api/waves/:id/members` die eigene
  `userId` mit.
- **Ein einzelnes Gerät geht auch allein hinaus.** `removeNode()` ist der
  kleinere der beiden Schnitte, und wer Mitglieder verwalten darf, darf ihn
  führen: für die Maschine, die verloren, verkauft oder irgendwo stehen
  geblieben ist, gibt es `wave logout` nicht mehr — genau sie ist die, auf der
  niemand mehr etwas ausführen kann. Drei Dinge daran:
  - **Die Wave steht in der Bedingung, nicht nur die Node-Id.** Ein fremdes
    Gerät ist über den eigenen Wave nicht erreichbar, und ein altes Formular
    greift nicht hinüber. Es gibt nicht und schon entfernt sind dieselbe
    Antwort (404), aus demselben Grund wie beim Wave, in dem man nicht ist.
  - **Das entfernte Gerät wird getrennt, nicht bloß vergessen.**
    `NetmapHub.disconnect()` schickt ihm `{ type: "logout", reason:
    "node-removed" }` und schließt mit 4404. Ohne das bliebe der Socket oben:
    es antwortete weiter auf Heartbeats, stünde in derselben Liste, aus der es
    eben entfernt wurde, noch als verbunden, und säße auf der letzten Netzkarte
    — während alle Peers es längst fallen gelassen haben.
  - **Von der Shell entfernt merkt es der Heartbeat.** `admin.ts remove-device`
    läuft in einem anderen Prozess und hat keinen Hub. Deshalb meldet das
    `lastSeenAt`-Update im `ping`-Zweig, ob es überhaupt noch eine Zeile
    getroffen hat; null Zeilen heißt dasselbe Logout und derselbe Close. Das
    ist auch die einzige Stelle, an der es auffallen kann.
- **Der Eigentümer bleibt.** Ein Wave ohne ihn wäre nicht administrierbar; die
  Übergabe ist ein eigener Schritt und fehlt noch. Ein `admin` darf Mitglieder
  entfernen, andere Admins entfernt nur der Eigentümer. Die Rolle eines anderen
  Mitglieds ändern dürfen Owner und jeder Admin, auch zwischen Admin und
  Mitglied in beide Richtungen (`changeRole`).
- **Den Wave löschen darf nur der Eigentümer, und nur mit getipptem Namen.**
  Jeder andere Schnitt ist umkehrbar — wer entfernt wurde, wird wieder
  aufgenommen. Dieser nicht: jedes Gerät verliert seine Anmeldung, die Adressen
  fallen zurück, und der Suffix ist wieder frei. Deshalb ist es weder ein
  Admin-Recht noch ein Knopf: `deleteWave()` löscht nur die Zeile in `waves`,
  den Rest nehmen die `on delete cascade`-Fremdschlüssel von `wave_members`,
  `wave_invites` und `nodes` mit. Was die Datenbank nicht kann, ist den Geräten
  Bescheid sagen — deshalb gibt `deleteWave()` die Node-Ids zurück und die
  Route trennt jede Verbindung einzeln. **Ein `broadcast()` danach gibt es
  nicht**: eine Netzkarte gehört zu einem Wave, und den gibt es nicht mehr.
- **Wer nicht Mitglied ist, bekommt 404, nicht 403.** Für Mitgliederliste,
  Einladungen und Knoten gleich: wer in welchem Wave ist, ist nicht öffentlich.
- **Die Formulare sind gewöhnliche POSTs an den Control-Server, ohne
  JavaScript.** Was sie schützt, ist `SameSite=Lax` am Sitzungscookie: ein
  fremdes Formular kommt ohne Sitzung an und wird als unangemeldet abgewiesen.
  Deshalb dürfen diese Routen nie auf GET umgestellt werden.
- **Ein Konto legt nur der Token an.** `/invite/<token>/claim` setzt ein
  Passwort für die eingeladene Adresse — aber **nur, wenn es zu ihr noch kein
  Konto gibt**. Sonst könnte jeder, der einladen darf, ein fremdes Konto
  übernehmen, indem er dessen Adresse einlädt.

## Management-API mit Service-Token (`/api/v1`, #191)

Ein externer Dienst verwaltet Mitglieder und ACL-Gruppen eines Waves ohne Web-Sitzung: `routes/management-api.ts`,
Tokens in `waves/service-tokens.ts` (Tabelle `wave_service_tokens`, Migration 0029). Beschreibung für Nutzer:
`docs/MANAGEMENT-API.md` und `docs/management-api.openapi.yaml` — wer einen Endpunkt ändert, zieht beide nach.

- **Ein Token ist wie ein Pre-Auth-Key behandelt:** 32 Zufallsbytes, einmal angezeigt, nur der SHA-256 gespeichert,
  ein Wave, Ablauf (90 Tage, höchstens 365), widerrufbar. Der Klartext steht nur in der Antwort des `POST`
  (Weboberfläche: JSON-Aufruf aus einer Client-Komponente, nie ein Redirect mit Token in der URL) bzw. in der
  Ausgabe von `admin.ts service-token`. Lesen darf jedes gültige Token, Ändern braucht den Bereich
  (`members:write`, `acl-groups:write`, `auth-keys:write`).
- **Der Akteur im Audit-Log ist das Token** (`token:<name>`, `actor_user_id` leer). Der Nutzer, der es erzeugt hat
  (`created_by_user_id`, bei einem Shell-Token leer), kommt nur in `detail` — und ist bei Einladungen der
  `invited_by_user_id`, ersatzweise der Owner (`inviterFor`). Der Name ist unter den gültigen Tokens eines Waves
  eindeutig (Teilindex ohne widerrufene).
- **Idempotent heißt: nichts schreiben.** Ein Aufruf, der den Zustand nicht ändert, antwortet 200 `unchanged` und
  erzeugt keine Policy-Version, keinen Netzkarten-Schub und keinen Audit-Eintrag. Auch Einladungen: ein zweiter
  `PUT` für dieselbe Adresse legte sonst eine neue an und widerriefe den Link der ersten.
- **Gleichzeitige Änderungen laufen unter Zeilensperre in der schreibenden Transaktion:** Mitglieder sperren die
  Wave-Zeile, ACL-Gruppen die Policy-Zeile (`for update`), lesen darin den Stand und schreiben. Wer erst liest und
  dann in einer zweiten Anweisung schreibt, überschreibt den Parallelaufruf.
- **Ohne Policy keine Gruppenänderung (409 `no_policy`).** Eine Policy aus dem Nichts anzulegen machte aus „alle
  sehen alle“ ein „keiner sieht keinen“.
- **Owner und Admins sind für die API unerreichbar:** `PUT` auf sie wäre ein Herabstufen, `DELETE` ein Entfernen —
  beides 403 `protected_member`. Die API vergibt nur `member`.
- **Pre-Auth-Keys aus der API gehören der Person im Pfad (#182).** `POST /members/{email}/auth-keys` stellt unter der
  Wave-Sperre einen Key mit `user_id` des Mitglieds aus (kein Mitglied: 409 `not_member`, nie eine Einladung), immer
  einmal verwendbar, 1 bis 60 Minuten. `hostname`, `tags` und `issued_by` (`token:<name>`) stehen am Key (Migration
  0030) und gelten beim Einlösen in `routes/machine.ts`: Das Gerät bekommt `userId`, Hostname und Tag vom Key, das
  Audit `device.enrol` nennt Nutzer und ausstellendes Token. Beim Einlösen muss die Person noch Mitglied sein.
  Gerätelimit und `releaseAuthKey` gelten unverändert (derselbe Weg wie bei Keys der Shell).
- **Fehler sind `{ code, message }`, der `code` ist der Vertrag**; die Meldungen sind Englisch wie das übrige
  Maschinenprotokoll. Das Rate-Limit (`WAVE_API_RATE_LIMIT`, je Token, fest im Speicher) greift nach der
  Authentifizierung, 429 mit `Retry-After`.

## Betreiber-API mit Server-Token (`/api/v1/server`, #201)

Ein externer Provisioner legt pro Abo ein Wave an: `routes/server-api.ts`, Tokens in `waves/server-tokens.ts`
(Tabelle `server_tokens`), die angelegten Waves in `waves/server-waves.ts` (Tabelle `server_waves`, Migration 0032).
Nutzer-Doku: `docs/MANAGEMENT-API.md` (Abschnitt „Betreiber-API“) und `docs/management-api.openapi.yaml`.

- **Ein eigener Routenblock, eigene Tabelle.** Ein Service-Token ist hier unbekannt (401 `token_invalid`), ein
  Server-Token in W1 ebenso: jeder Block schaut nur in seine Tabelle. Nichts davon teilt Code mit
  `management-api.ts` außer `TokenRateLimit` und den Konventionen (`{ code, message }`).
- **Reihenfolge der Prüfungen: Netz → Token → Rate-Limit → Bereich.** `SERVER_API_ALLOWED_CIDRS` (IPv4-CIDRs) leer oder
  nicht gesetzt = jede Anfrage 403 `network_not_allowed`, auch mit gültigem Token. Die Adresse ist `clientAddress()`
  (Socket bzw. vertrauenswürdiger Proxy), nie ein Header des Aufrufers; ein Eintrag, der kein CIDR ist, stoppt den
  Start (`parseAllowedCidrs`). Auch Lesen ist ein Bereich (`waves:read`).
- **Nur eigene Waves.** Jede Route mit `{wave}` löst über `server_waves` auf; ein von Hand angelegtes Wave ist 404
  `wave_not_found`. So kann ein gestohlenes Server-Token fremde Waves nicht anfassen.
- **`external_id` ist der Idempotenzschlüssel** (unique). `server_waves` hält die Anfrage, wie sie kam (Name, Suffix,
  Owner-Adresse normalisiert): gleiche Daten → 200 mit demselben Wave, andere → 409 `external_id_conflict`. Zwei
  gleichzeitige Anfragen: die Transaktion des Verlierers rollt zurück (auch bei `SuffixTaken`) und antwortet mit dem
  Wave des Gewinners.
- **Owner wie bei einem Kauf** (`ownerFor` aus `billing/subscriptions.ts`): bestätigtes Konto → Owner, sonst
  Platzhalter-Konto, dazu eine offene Einladung (Admin) für die Adresse. Kapazitätsreserve ohne Durchsetzung
  (`enforce: false`), ein volles `WAVE_IPV4_CONTAINER` ist 409 `container_full`, nie 500.
- **Blockgröße (#245):** `prefix_length` (ganze Zahl 16 bis 26, Standard 16) geht über `provisionServerWave` an
  `createWave`; Vergabe, Advisory-Lock und „ab /20 von oben“ sind unverändert. Die Obergrenze ist
  `LONGEST_WAVE_PREFIX_LENGTH` (aus `RESOLVER_OFFSET`: die Resolver-Adresse muss im Block liegen). `server_waves.prefix_length`
  (Migration 0035, bestehende Zeilen 16) gehört zur verglichenen Anfrage: andere Größe unter gleicher `external_id` ist
  409 `external_id_conflict` mit `prefix_length` in `fields`, „ohne Angabe“ zählt als 16. Ungültig: 422
  `invalid_prefix_length`; größer als der ganze Container (`BlockLargerThanContainerError`, bewusst **keine**
  `ContainerFullError`): 422 `prefix_length_exceeds_container`. Beide mit `field: "prefix_length"`, ohne Spur in der
  Datenbank. Antworten nennen `prefixLength`. Nicht nur Geräte, auch Dienste belegen Adressen im Block.
- **Pause und Löschen laufen über `isSuspended`.** `server_waves.state` (`active|suspended|deleting`) wird dort
  mitgelesen; `suspended` und `deleting` leeren die Netzkarte. `DELETE` setzt `deleting` und `delete_after`
  (`SERVER_API_RETENTION_DAYS`, Standard 30); `sweepServerWaves` löscht nach der Frist über `deleteWave`, im selben
  stündlichen Lauf wie `sweepEndedWaves` (`app.sweepBilling`). Der Zustand wird gesagt, nicht geändert: gleicher
  Zustand = `unchanged` ohne Netzkarten-Schub und ohne Audit-Eintrag.
- **Service-Token aus der API** haben `created_by = server-token:<name>` und kein Konto; `authenticateServiceToken`
  lässt dieses Präfix wie `shell:` zu. Klartext von Token und Connector-Schlüssel steht nur in der `201`-Antwort
  (`Cache-Control: no-store`), nie im Audit.
- **Audit:** `server.wave.create|suspend|resume|delete`, `server.connector-key.create`, `server.service-token.create`
  mit Akteur `server-token:<name>`. `wave-admin server-token|server-tokens|revoke-server-token` brauchen kein Wave und
  schreiben deshalb keinen Audit-Eintrag.

## Abrechnung (Stripe)

**Ein Wave auf unserem Server kann gekauft werden**, auf wave-mesh.org mit
Stripe. Die Seite (Repo `wave-mesh-site`) nimmt die Zahlung und die
Ereignisse von Stripe entgegen; dieser Server legt daraufhin den Wave an,
pausiert ihn oder löscht ihn. Die Schnittstelle dazwischen ist eine kleine
Verwaltungs-API (`apps/control/src/routes/billing.ts`, `src/billing/`):

```bash
WAVE_BILLING_TOKEN=…              # ≥ 32 Zeichen; ohne ihn gibt es /api/billing/* nicht (404)
WAVE_BILLING_RETENTION_DAYS=30    # so lange bleibt ein gekündigter Wave stehen; leer = 30, mindestens 1
WAVE_FREE_MAX_WAVES=3             # Waves je Gratis-Konto; leer = 3, mindestens 1 (Ticket #117)
WAVE_FREE_DEVICE_LIMIT=100        # verschiedene Geräte je Gratis-Konto, über alle Waves; leer = 100, mindestens 1 (#116)
WAVE_FREE_BLOCKED_EMAIL_DOMAINS=  # optional, Komma-Liste (Wegwerf-Domains); sperrt nur den Gratis-Start
```

| Aufruf | Wirkung |
|---|---|
| `PUT /api/billing/subscriptions/:id` `{ email?, name?, seats, state, asOf? }` | Wave des Abos so stellen, wie gesagt (`active`, `suspended`, `ended`); Antwort mit `members` |
| `POST /api/billing/subscriptions/:id/owner-link` `{ key? }` | Link, mit dem der Eigentümer sein erstes Passwort setzt (oder `url: null`), dazu `signInUrl` |
| `PUT /api/billing/account-subscriptions/:id` `{ email?, seats, state, asOf? }` | Abo eines ganzen **Kundenkontos** (Ticket #117, siehe „Das Kundenkonto“ und `docs/ACCOUNT-SUBSCRIPTIONS.md`) |

Antworten, auf die sich die Seite verlässt: `404 {"error":"unknown-subscription"}`
(nie gesehen und nicht genug gesagt), `409 {"error":"ended"}` (für immer
beendet), `507 {"error":"no-capacity"}` (kein Adressblock mehr frei). Jede
andere 404 ist Konfiguration — kein Token, falsche Adresse — und für die Seite
ein Fehler, den sie wiederholt, nicht „unbekannt“.
| `GET/POST /account/setup/:token` | die Seite dazu |

Was daran festliegt:

- **Gesagt wird der Zustand, nicht die Änderung.** Stripe wiederholt
  Zustellungen und hält keine Reihenfolge ein. Jeder Aufruf nennt deshalb das
  Abo und den Zustand, den der Wave haben soll, und geschrieben wird nur, was
  abweicht: zweimal dasselbe ist einmal, und ein verspätetes Ereignis ist nicht
  schlimmer als ein wiederholtes. Ein Abo, das es noch nicht gibt, entsteht nur
  mit Adresse, Namen **und** `active` — ein Abo, das hier zum ersten Mal
  pausiert oder beendet auftaucht, hat nichts zu bekommen. Zwei gleichzeitige
  Zustellungen klärt der Unique-Index auf der Abo-ID: Wave und
  Abrechnungszeile entstehen in einer Transaktion, der Verlierer rollt zurück
  und liest den Gewinner.
- **Zwei Ereignisse gleichzeitig können in jeder Reihenfolge ankommen.** Die
  Seite liest das Abo bei Stripe und schickt dann; zwei Handler können sich
  dazwischen überholen. Deshalb läuft das Anwenden unter `FOR UPDATE` auf der
  Abrechnungszeile, und `asOf` (wann die Seite den Zustand gelesen hat, ms)
  wird gespeichert: was älter ist als der zuletzt angewandte Stand, wird nicht
  angewandt und mit dem aktuellen Stand beantwortet.
- **Beendet bleibt beendet.** Stripe holt ein gekündigtes Abo nie zurück; ein
  späteres `active` oder `suspended` ist also ein veralteter Lesestand und
  bekommt 409. Sonst liefe ein Wave nach der Kündigung kostenlos weiter, und
  seine Löschung wäre aufgehoben. `delete_after` gibt es nur in `ended`.
- **Die Adresse aus Stripe ist nicht bestätigt.** Stripe nimmt jede getippte
  Adresse und prüft das Postfach nie. Das Konto entsteht deshalb ohne Passwort
  und mit `emailVerified = false`. Hieße es bestätigt, hängte sich ein späterer
  Google-Login mit dieser Adresse an ein Konto, dessen Passwort der Zahlende
  gewählt hat — bei einer fremden Adresse eine Kontoübernahme. Bestätigt wird
  die Adresse erst, wenn der Setup-Link befolgt wird, den die Seite an genau
  diese Adresse schickt.
- **Eigentümer wird nur ein bestätigtes Konto — oder ein Platzhalter.** Gibt es
  zur Adresse ein Konto mit `emailVerified`, gehört ihm der Wave, und einen
  Link braucht es nicht. Ein *unbestätigtes* Konto mit einem Zugang wird es
  nie: Bei einem Anbieter, der für Adressen nicht bürgt, kann sich jeder unter
  einer fremden Adresse anmelden, und dem gehörte sonst ein bezahlter Wave.
  Sonst ist es ein Platzhalter ohne Passwort und ohne Anmeldung, je Adresse
  einer. Die Adresse ist dabei die Sperre (`users.email` hat keinen
  Unique-Index, `auth/address-lock.ts`), und zwar für beide Wege, die über ein
  Konto zu einer Adresse entscheiden: die Zahlung und die Anmeldung bei einem
  Anbieter. Ohne die zweite sahen eine erste Google-Anmeldung und ein Checkout
  im selben Augenblick beide „noch niemand da“.
- **Ein Platzhalter wird auf zwei Wegen zum Konto**, und beide beweisen das
  Postfach: über den Setup-Link, oder über eine Anmeldung bei einem Anbieter,
  der die Adresse bestätigt — dann übernimmt `resolveUser()` den Platzhalter
  (Identität dran, bestätigt), statt ein zweites Konto anzulegen, das keinen
  Wave hätte. Kein Link setzt je das Passwort eines Kontos, das inzwischen
  einen Zugang hat (Passwort vom Operator, Anbieter): geprüft wird beim
  Einlösen, in einer Transaktion, und der Link ist danach verbraucht. Die
  Passwort-Anmeldung nimmt bei mehreren Konten einer Adresse das mit Passwort.
  Hat die Adresse beim Einlösen schon ein *anderes* bestätigtes Konto, zieht
  der Wave dorthin um (Eigentum, Mitgliedschaft, Geräte, Schlüssel), der
  Platzhalter verschwindet, und die Seite sagt „melde dich wie gewohnt an“:
  Der Link kam aus demselben Postfach. Eingeloggt wird dabei niemand — das
  Konto hat vielleicht einen zweiten Faktor, und ein Link ist kein Weg darum
  herum.
- **Derselbe `key`, derselbe Link.** Die Seite schickt die Checkout-Session als
  `key`. Solange der Link unbenutzt und gültig ist, kommt für denselben Schlüssel
  derselbe zurück: Der Token wird aus der Zeile und `WAVE_BILLING_TOKEN`
  abgeleitet (HMAC), gespeichert bleibt nur sein SHA-256. Ohne das zöge eine
  doppelte Zustellung von Stripe den Link der ersten Mail zurück. Ein anderer
  oder kein Schlüssel ersetzt den alten Link; ausgestellt wird unter einer
  Sperre auf dem Konto. Abgeleitet wird nur, solange der Hash noch passt:
  Nach einem Wechsel von `WAVE_BILLING_TOKEN` gibt es für denselben Schlüssel
  einen neuen Link statt eines, den der Server nicht mehr kennt. Konto vor
  Link, beim Ausstellen wie beim Einlösen — andersherum warteten beide
  aufeinander. Jeder Link gilt einmal und sieben Tage, und das
  Formular nimmt nur Posts von der eigenen Herkunft an (`Origin`,
  `Sec-Fetch-Site`) — sonst könnte eine fremde Seite jemanden in ein fremdes
  Konto einloggen.
- **Pausieren heißt: leere Netzkarte, alles bleibt.** `suspended` und `ended`
  lassen Geräte, Adressen, Mitglieder und Policy stehen; `buildNetmap()` gibt
  jedem Gerät nur keine Peers und keine Dienste mehr, und es gibt keine
  Punch-Hinweise. Die Geräte bleiben angemeldet und verbunden, Wiederaufnehmen
  ist eine Netzkarte statt einer Runde Neufreigaben. Neue Geräte kommen in
  dieser Zeit nicht hinein, weder über den Browser noch über einen
  Pre-Auth-Key — und ein Einmalschlüssel wird dabei nicht verbraucht. Auch
  Zertifikate stellt der Server dann nicht aus, auch keines, das vor der
  Pause bestellt war: die Abfrage des Auftrags antwortet 403, und der Auftrag
  wartet. `netmapVersion` zählt nur hoch, wenn das Mesh startet oder stoppt.
  `/api/me` nennt je Wave `billing: { state, deleteAfter }` (null für einen
  selbst betriebenen), und die Wave-Karte sagt, warum die Geräte niemanden
  sehen — bei einem beendeten Abo mit dem Datum der Löschung, nicht mit einer
  Zahl von Tagen, die eine Einstellung des Servers ist.
- **Gekündigt wird mit Frist gelöscht.** `ended` setzt `delete_after` auf jetzt
  plus `WAVE_BILLING_RETENTION_DAYS`, ein wiederholtes `ended` schiebt das
  nicht hinaus. Gelöscht wird im Control-Prozess selbst (stündlich und einmal
  beim Start), über `deleteWave()` und mit getrennten Verbindungen wie beim
  Löschknopf des Eigentümers: „dreißig Tage sind um“ ist kein Ereignis, das
  Stripe der Seite schicken würde. Jeder Wave wird unter seiner Sperre noch
  einmal geprüft und einzeln gelöscht; scheitert einer, kommen die anderen
  trotzdem dran. Was gelöscht wurde, steht auf stdout — das Audit-Log des Waves
  geht mit ihm, und geschrieben wird es erst nach dem Commit (ein Fehler darin
  machte sonst aus dem Commit einen stillen Rollback).
- **Ein gebuchter Wave wird nicht von Hand gelöscht**, solange sein Abo läuft —
  weder über den Löschknopf noch mit `wave-admin delete-wave`. Sonst bucht
  Stripe weiter für einen Wave, den es nicht mehr gibt, und die Seite erfährt
  nie davon. Erst nach `ended` geht es, sonst löscht der Sweep. `deleteWave()`
  sperrt dafür zuerst die Abrechnungszeile und dann den Wave — dieselbe
  Reihenfolge wie Einladungen und Sweep. Andersherum hielt ein Löschen den
  Wave und wollte die Zeile, eine gleichzeitige Einladung hielt die Zeile und
  wollte den Wave, und Postgres brach eins von beiden ab (nachgestellt: 40
  Deadlocks in 80 Läufen vorher, keiner danach).
- **Voll ist eine Antwort, kein Fehler.** Jeder Wave belegt ein `/16`, ein
  Server hat also höchstens 64 (siehe D5). Ist keins mehr frei, antwortet das
  Anlegen mit 507 `no-capacity` und schreibt es laut ins Log: Ein zahlender
  Kunde bekommt hier keinen Wave, und ein Wiederholen ändert daran nichts.
- **Plätze sind Mitglieder plus offene Einladungen.** Geprüft wird in
  `createInvite()` selbst (`SeatLimitError`), damit kein Aufrufer es vergisst,
  in einer Transaktion mit `FOR UPDATE` auf der Abrechnungszeile — zwei
  gleichzeitige Einladungen sähen sonst beide den letzten Platz frei. Auch
  `wave-admin invite` und `wave-admin add-member` halten sich daran — mehr
  Plätze gibt es über das Abo, nicht über die Shell. Eine neue Einladung für
  dieselbe Adresse ersetzt die alte und kostet keinen Platz. Angenommen wird
  unter derselben Sperre, Einlösen und Beitreten in einem Schritt — dazwischen
  zählte die Einladung nicht mehr und das Mitglied noch nicht, und genau ein
  Platz zu viel ließ sich vergeben. Unter die Zahl
  der Mitglieder senken kann der Kunde die Plätze trotzdem, im Kundenportal;
  die Antwort nennt deshalb `members`, und die Seite hebt die Menge bei Stripe
  wieder darauf an.
- **`/api/billing/*` ist nie eine Seite des Frontends.** Ohne Token antwortet
  das Präfix mit derselben schlichten 404 wie jeder unbekannte Pfad, und mit
  Token geht ein unbekannter Pfad darunter nicht an den Proxy — samt
  `Authorization`-Header.
- **Wo Waves verkauft werden, entscheidet sich das Anlegen je Benutzer** (Ticket #117; vorher:
  „Billing konfiguriert = niemand legt selbst an“). Mit `WAVE_BILLING_TOKEN` darf ein **bestätigter**
  Benutzer Waves über `POST /waves` anlegen, solange sein Konto unter der Wave-Grenze liegt; das
  Konto entsteht mit dem ersten Wave (`createWaveForUser()` in `billing/free-account.ts`). Die eine
  Stelle der Entscheidung ist `waveCreationDenial()`: `/api/me` (`canCreateWave`,
  `waveCreation.reason`), `/waves/new`, der Login-Redirect und das POST fragen dieselbe Funktion
  (das POST noch einmal unter den Sperren). Die alte Begründung galt dem Fall, dass jemand von einem
  gebuchten Platz entfernt wird und sich nebenher einen Wave mit denselben Geräten aufmacht, ohne
  Rechnung. Der Fall bleibt abgedeckt, weil die Grenzen jetzt am Konto hängen und nicht am Server:
  ein so angelegter Wave gehört zu einem Gratis-Konto mit 3 Waves, 3 Personen und 100 Geräten über
  alle seine Waves, und der Eigentümer des bezahlten Kontos bleibt davon unberührt. Ohne
  `WAVE_BILLING_TOKEN` (selbst betriebener Server) ändert sich nichts: kein Konto, keine Grenze.
  `wave-admin create-wave <email> <name> [domain]` bleibt der ausdrückliche Weg des Operators;
  `wave-admin set-password` legt weiter keinen Platzhalter-Wave an (`mayCreateWaves()`, nur noch
  für diesen Shell-Pfad). Ein so angelegter Operator-Wave hat keine Abrechnungszeile, also keine
  Platzgrenze und keine Pause.
- **Ein selbst betriebener Wave hat keine Abrechnungszeile**, und für ihn gilt
  nichts davon: keine Grenze, keine Pause, kein Löschen.
- **Der Token wird als Hash verglichen**, damit der Vergleich für jede Länge
  gleich lange dauert, und unter 32 Zeichen startet der Server nicht.
- **`test/e2e/billing.sh` fährt das durch echte Tunnel**: Anlegen über die
  API, Passwort über den Setup-Link, zwei Geräte; pausiert keine Peers und
  kein Ping, kein neues Gerät (Browser und Pre-Auth-Key, der danach noch
  gilt), fortgesetzt wieder Ping ohne Neufreigabe; Plätze; `ended` mit
  `delete_after` und dem Sweep, der den Wave löscht und die Geräte trennt;
  derselbe Link für denselben `key`; 404 für ein Abo, das zuerst pausiert oder
  beendet auftaucht; 409 nach `ended`; 401, 404 ohne Token, kein Start mit
  kurzem. Weil das E2E-Postgres im Prozess lebt, stößt das Skript Sweep und
  Pre-Auth-Key über zwei Test-Routen an, die nur
  `apps/control/test/e2e-server.ts` kennt (`POST /__e2e/billing/sweep?days=…`
  stellt die Uhr des Sweeps vor, `POST /__e2e/auth-key?wave=…`).

### Das Kundenkonto (`customer_accounts`, `billing/accounts.ts`)

**Ein gehostetes Kundenkonto ist die Abrechnungseinheit** und besitzt mehrere
Waves (`waves.account_id`). Es ist **nicht** der Benutzer (`users`, eine Person,
die sich anmeldet — das Konto nennt nur einen als Eigentümer,
`owner_user_id`) und **nicht** die OIDC-Identität (`identities`, ein Anbieter-Login
eines Benutzers). Die ID ist dauerhaft (`ca_…`). Ein selbst betriebener Server
(kein `wave_billing`) hat kein Kundenkonto und bleibt unbegrenzt.

- **Das Kontingent ist ein Modell, keine Spalte.** Es ist die Summe der
  `wave_billing.seats` der Waves des Kontos (`accountQuota()`): keine zweite Zahl, die von
  dem abweichen könnte, was Stripe sagt. Durchgesetzt wird es konto-weit nur dort, wo ein Wave
  keine eigene `wave_billing`-Zeile hat (siehe „Gratis-Konto und Tarifwechsel“); für Waves mit
  Zeile zählt `ensureSeatFor()` wie bisher je Wave.
- **Additiv.** Migration `0022_customer-accounts`: neue Tabelle und eine nullable
  Spalte `waves.account_id`, nichts an `waves`, `wave_billing`, `nodes`, Schlüsseln oder
  Prefixen geändert. `owner_user_id` kaskadiert (ein gelöschter Benutzer nimmt seine
  Kontozeile mit), `waves.account_id` ist `set null`: die Wave-Zeile bleibt, wenn das
  Konto verschwindet. **Das alte Control-Image läuft gegen dieses Schema weiter**
  (Rückfallverfahren: Tag zurück, kein `down`-Schritt) — es kennt die Spalte nicht, und sie
  hat keinen Default, den es brauchen könnte; `test/customer-accounts-rollback.test.ts`
  belegt es mit den Anweisungen des alten Images. Ein Wave, den das alte Image danach ohne
  Konto anlegt, holt der nächste Lauf von `migrate-accounts` nach.
- **`createBilledWave()` ordnet den Wave in derselben Transaktion dem Konto des
  Eigentümers zu** (`ensureAccountFor()`: legt an, falls nötig, unter `FOR UPDATE` auf der
  Benutzerzeile; hat der Eigentümer mehrere Konten, gilt das älteste). `createWave()` ohne
  `accountId` — `wave-admin create-wave`, die Anmeldung ohne Billing — lässt `account_id` leer.
- **Wer den Wave bekommt, bekommt das Konto.** `moveTo()` (Platzhalter → bestätigtes Konto)
  und `mergeAccounts()` rufen `moveAccounts()` und setzen `customer_accounts.owner_user_id`
  auf den Zielbenutzer, *bevor* der Quellbenutzer gelöscht wird; sonst risse die Kaskade das
  Konto mit. Wave-Löschen und Sweep lassen das Konto stehen.
- **`wave-admin migrate-accounts [--dry-run]`** (`billing/migrate-accounts.ts`) überführt die
  vorhandenen Bezahl-Waves — auch `suspended`/`ended`, solange der Wave existiert — in je ein
  Konto je Eigentümer-Benutzer (`waves.owner_user_id`); `wave_billing` und Abo-IDs werden nur
  zugeordnet. Ein Lauf ist **eine** Transaktion (`repeatable read`, damit die Zähler eine
  Momentaufnahme sind) unter einem Advisory-Lock und idempotent: zweiter Lauf = „nichts zu
  tun“, keine Schreibzugriffe. Er schreibt je zugeordnetem Wave einen Audit-Eintrag
  `billing.account-assign` und druckt vorher/nachher: Waves, `wave_members`, `nodes`,
  Auth-Keys, `wave_billing` (unveränderlich — ändert sich einer, bricht der Lauf mit Rollback ab),
  Kundenkonten, Waves ohne Konto.
- **Unklare Fälle stoppen den ganzen Lauf, ohne etwas zu schreiben** (Exit ≠ 0, eine Zeile je
  Fall mit Wave-ID, Benutzer-ID und Grund): (a) `owner_user_id` ist nicht das einzige
  `wave_members`-Mitglied mit Rolle `owner`; (b) der Eigentümer hat dieselbe Adresse
  (`lower(email)`) wie ein *anderer* Benutzer, auch unbestätigt oder als Platzhalter;
  (c) der Eigentümer hat keine Adresse; (d) zwei Bezahl-Waves gehören verschiedenen
  Benutzern derselben Adresse. **Nie** wird nach Adresse zusammengeführt oder ein Benutzer
  verschmolzen; die Klärung macht der Operator (z. B. über die Kontoverknüpfung, siehe
  „Getrennte Konten verknüpfen“), danach läuft der Befehl erneut. Im Deployment: nach dem
  Rollout `kubectl exec … -- wave-admin migrate-accounts --dry-run`, dann ohne Flag.

- **Gerätekontingent (Ticket #116, `billing/device-limit.ts`).** Ein Gratis-Konto (Wave mit
  `account_id`, keine `wave_billing`-Zeile in einer Wave des Kontos) darf höchstens
  `WAVE_FREE_DEVICE_LIMIT` (Standard 100) verschiedene Geräte (`distinct machine_key` über alle
  Knoten seiner Waves) registrieren; Gerät 101 bekommt `DeviceLimitError`. Geprüft wird in
  `createNode()` — dem einen Weg für Pre-Auth-Key, Connector und Browser-Freigabe. Was ein Gerät
  ist, wie Anfragen die Wave wählen (`X-Wave-Id`) und warum `nodes` je Wave statt global
  eindeutig ist (Migration `0023`): [`docs/DEVICE-IDENTITY.md`](docs/DEVICE-IDENTITY.md).

### Gratis-Konto und Tarifwechsel (Ticket #117, `billing/plan.ts`, `billing/free-account.ts`)

**Der Tarif wird abgeleitet, nicht gespeichert** (`accountPlan()`): *bezahlt*, wenn das Konto ein
nicht beendetes Konto-Abo hat (`account_subscriptions`) oder einer seiner Waves eine
`wave_billing`-Zeile hat (auch eine beendete, wie bisher); sonst *Gratis*. Ein Abo, das endet,
lässt das Konto deshalb in Gratis zurückfallen, ohne dass Waves, Schlüssel, Adressen, Geräte oder
Verbindungen angefasst werden — die Grenzen sagen nur zu **Neuem** nein, was da ist, bleibt.

- **Gratis-Grenzen je Konto, über alle Waves:** 3 Personen (verschiedene Benutzer plus offene
  Einladungen an noch nicht beteiligte Adressen; eine Einladung an eine Adresse, die schon Mitglied
  oder anderswo eingeladen ist, kostet nichts; eine Person in mehreren Waves zählt einmal), 100 Geräte
  (`WAVE_FREE_DEVICE_LIMIT`, #116) und 3 Waves (`WAVE_FREE_MAX_WAVES`). Die Personen-Grenze ist fest
  (`FREE_PEOPLE_LIMIT` in `billing/plan.ts`, **kein** Env). Geprüft in `ensureSeatFor()` (Personen, der eine Weg für `createInvite()`
  und `wave-admin add-member`), `createNode()` (Geräte) und `createWaveForUser()` (Waves), jeweils
  unter einer Sperre auf der Kontozeile. Sperrreihenfolge: Wave, dann Konto (wie `createNode`);
  beim Anlegen: Adresse, Benutzerzeile, Konto.
- **Bezahlte Konten:** keine Wave-Grenze außer der Serverkapazität (`507 no-capacity`), keine
  Gerätegrenze. Personen: In einem Wave **ohne** eigene `wave_billing`-Zeile gilt konto-weit
  - mit Konto-Abo: `seats` des Abos plus Summe der `wave_billing.seats` des Kontos, gezählt als
    verschiedene Personen (wie Gratis);
  - nur über `wave_billing` bezahlt: die Summe aller `seats` der Zeilen des Kontos, gezählt wie
    `accountQuota()` (Mitgliedschaften plus offene Einladungen, eine Person in zwei Waves zählt
    zweimal).
  Für Waves **mit** Zeile bleibt `ensureSeatFor` je Wave unverändert, und `PUT
  /api/billing/subscriptions/:id` verhält sich wie bisher.
- **Gratis-Start:** nur mit bestätigter Adresse. Eigene, stabile Codes: `placeholder` (Konto
  einer Zahlung, niemand hat die Adresse bewiesen), `unverified-email`, `email-domain`
  (`WAVE_FREE_BLOCKED_EMAIL_DOMAINS`), `wave-limit`. `ensureAccountFor()` gibt demselben Benutzer
  immer dasselbe Konto; dieselbe Pocket-ID-Identität ist derselbe Benutzer, weil `resolveUser()`
  jede Anmeldung einer Identität unter einem Advisory-Lock (`identity:<provider>:<subject>`)
  macht, bevor es die Adresse sperrt — zwei gleichzeitige Erstanmeldungen ergeben einen Benutzer,
  nicht einen zweiten Gratis-Topf.
- **Konten verknüpfen** (`moveAccounts()`, aufgerufen von `mergeAccounts` und `moveTo`): nie zwei
  Gratis-Konten. Ein bezahltes Konto des zweiten geht unverändert zum ersten. Ein Gratis-Konto des
  zweiten, wenn der erste schon eins hat: seine Waves gehen in das des ersten, **wenn** Waves,
  Personen (der zweite Benutzer zählt als der erste) und Geräte (verschiedene Maschinen) zusammen in
  die Grenzen passen, und die leere Kontozeile verschwindet. Passt es nicht, wird nichts
  geschrieben (der Aufruf liegt vor allen anderen Schreibzugriffen der Verknüpfung), die Verknüpfung
  endet mit `free-limits-waves|people|devices` und einer Meldung, welche Grenze es wäre — nie still
  zusammengeführt. Das Verfahren steht in `test/free-accounts.test.ts` und `test/account-link.test.ts`.
- **Missbrauchsschutz:** `POST /waves` zählt je Benutzer (10/Stunde) und je Peer-Adresse (20/Stunde)
  mit der vorhandenen `LoginThrottle` (`hit()`, `retryAfterSeconds()`); jeder Versuch zählt, auch ein
  abgelehnter. Nur auf gehosteten Servern. Antwort `429` mit `Retry-After` und, für Clients mit
  `Accept: application/json`, `{"error":"rate-limited","retryAfter":<s>}`; Browser bekommen eine Seite
  mit `data-error="rate-limited"`. Die Zähler leben im Prozess (wie beim Login).
- **Audit und Log:** jede Entscheidung schreibt eine Logzeile `free-account.created|wave-created|denied`
  (`key=value`, `billing/free-log.ts`); Gründe von `denied`: `placeholder`, `unverified-email`,
  `email-domain`, `wave-limit`, `rate-limit`, `people-limit`, `device-limit`, `merge-limit`.
  `created`/`wave-created` stehen zusätzlich im Audit-Log des neuen Waves (`free-account.created`,
  Ziel = Konto-ID); ein `denied` hat keinen Wave, an dem es hängen könnte.
- **Downgrade-Prüfung und Überhang (Nacharbeit, `billing/usage.ts`):** `GET
  /api/billing/accounts/:accountId/downgrade-check` (Bearer-Token wie die anderen) sagt der Seite, ob das
  Konto in die **Gratis**-Grenzen passt: `{ allowed, limits, usage, overhang }`, `404 unknown-account`,
  Vertrag in `docs/ACCOUNT-SUBSCRIPTIONS.md`. `/api/me` trägt auf einem gehosteten Server in `account`
  zusätzlich `accountId`, `plan`, `limits`, `usage` und `overhang` (mit `perWave`: Personen nach Adresse,
  Geräte nach Name); bezahlte Konten haben `null` als Wave- und Gerätegrenze. Der Überhang ist ein
  Bericht: **nichts wird gelöscht, gestoppt oder abgelaufen** — nach einer Kündigung ist das Konto wieder
  Gratis, Bestehendes bleibt, nur Neues wird abgewiesen. `apps/web` zeigt es auf `/account#plan`
  (`components/account-usage.tsx`, Deutsch und Englisch). Oberflächentest: `apps/e2e/tests/t117-*`, er
  überspringt ohne Plan-Block (selbst betriebenes Testsystem).
- **Zahlen und Fehler an den Grenzen (Ticket #119).** Eine Regel für `belegt / erlaubt`: `usage.people`
  in `accountOverview()` zählt wie der Plan begrenzt (`seatRule()`: verschiedene Personen bei Gratis und
  Konto-Abo, Mitgliedschaften bei einem nur über `wave_billing` bezahlten Konto). `GET
  /api/waves/:id/members` trägt auf einem gehosteten Server `account` (`{ plan, limits, usage }` des
  Kontos des Waves, `waveAccountOverview()`); fehlt er (Selfhost, Wave ohne Konto), zeigt `apps/web` keinen
  Personen-Hinweis. Jede Abweisung nennt `used`/`limit` und einen nächsten Schritt: `DeviceLimitError` und
  `AccountSeatLimitError` tragen `used`; `wave-limit` (`POST /waves`), `people-limit`
  (`POST /waves/:id/invites`, 409) und `device_limit` (`POST /v1/machine/register`, Code und `limit`
  bleiben) liefern als JSON `used`, `upgradeUrl` (`<WAVE_BASE_URL>/account#plan`) und, außer bei
  `device_limit`, `message`; die HTML-Seiten (`linkUpgrade()` in `routes/messages.ts`) und
  `wave-admin` sagen dieselben Sätze, DE/EN. Die Texte stehen an einer Stelle je Sprache
  (`routes/messages.ts`, `admin-messages.ts`, `apps/web/src/i18n/account.ts|app.ts`,
  `packages/ipc/src/notice.ts`); wer eine Zahl oder einen Schritt ändert, ändert alle.
- **Client und DSM (#119).** `ControlClient` hält den ganzen Antwortkörper in `HttpError.body` (die
  Meldung kürzt bei 200 Zeichen, ein `device_limit` ist länger). `deviceLimitOf()` (`retry.ts`) erkennt ihn;
  der Daemon macht daraus den Hinweis `device-limit` (Zustand `failed`, `notice` bleibt stehen), `wave
  up|login` ohne Daemon druckt ihn, `render.ts` und `profileProblem()` der DSM-Oberfläche zeigen ihn in der
  Sprache des Lesers. Die DSM-Installationsschritte sind unverändert, der Anmeldeablauf auch.
- **Selfhost ohne Quote (#119).** Ohne `WAVE_BILLING_TOKEN` entstehen Waves ohne `account_id`; es gibt
  keinen `plan` in `/api/me`, kein `account` im Mitgliederabruf und keinen Hinweis in `apps/web`. Belegt
  durch `test/account-overview.test.ts` („a self-hosted server shows and applies no free limit anywhere“) und
  `apps/web/test/people-quota.test.tsx`. Doku für Anwender: `docs/GRATIS-TARIF.md` / `docs/FREE-PLAN.md`,
  Vertrag: `docs/ACCOUNT-SUBSCRIPTIONS.md` / `.en.md` (DE und EN gleichzeitig pflegen).
- **Konto-Abo (Migration `0024_account-subscriptions`, additiv):** Tabelle `account_subscriptions`
  (`subscription_id` unique, `account_id`, `seats`, `state`, `state_as_of`, `delete_after`,
  Zeitstempel), ein partieller Unique-Index lässt je Konto höchstens ein nicht beendetes zu. Nichts
  Bestehendes ändert sich; **das alte Control-Image läuft gegen dieses Schema weiter** (kein
  `down`-Schritt, Tag zurück), `test/customer-accounts-rollback.test.ts` belegt es mit den
  Anweisungen des alten Images, auch für das Löschen von Benutzer und Konto mit Konto-Abo-Zeilen
  (Kaskade). Die Aufrufe, die die Seite dafür braucht: `docs/ACCOUNT-SUBSCRIPTIONS.md`. Die Seite
  (`wave-mesh-site`) ruft den Endpunkt erst in einem Folgeticket; einen weiteren Schreibweg
  (Operator-CLI, Oberfläche) gibt es nicht.

Offen und nicht Teil davon: ein **eigener Control-Server je Geschäftskunde**
(ein Eintrag in einer ArgoCD-ApplicationSet, daraus Namespace, Overlay,
Datenbank, Signaturschlüssel und ein eigener `WAVE_IPV4_CONTAINER`). Heute
legt die API Waves auf dem Server an, der sie bekommt.

## Wer wen erreicht (ACLs, M7)

**Ohne Policy sieht jedes Gerät jedes andere** — der volle Mesh aus D9, und
weiterhin die Vorgabe. Mit einer Policy ist nichts erlaubt, was keine Regel
erlaubt. Die Policy ist ein JSON-Dokument je Wave (`acl_policies`), Tags hängen
am Gerät (`nodes.tags`):

```bash
bun apps/control/src/admin.ts tag        <wave> <gerät> tag:nas
bun apps/control/src/admin.ts untag      <wave> <gerät> [tag:…]
bun apps/control/src/admin.ts set-acl    <wave> policy.json    # oder - für stdin
bun apps/control/src/admin.ts acl        <wave>                # Policy und wer wen erreicht
bun apps/control/src/admin.ts remove-acl <wave>
bun apps/control/src/admin.ts audit      <wave> [--limit N]    # wer was wann geändert hat
```

Im Browser steht dasselbe auf `/waves/<id>/access`, verlinkt aus der Wave-Karte
für Eigentümer und Admins — als **Graph** (`components/acl-graph`): jede Karte
ist ein Selektor, jeder Pfeil eine Regel, Ports hängen an der Kante, Gruppen
und Tags werden dort angelegt und gefüllt. Darunter, wer danach wen erreicht,
welche Geräte ihre Ports nicht halten, die Policy als JSON zum Aufklappen und
der Verlauf. Drei Dinge daran:

- **Ausgewertet wird nie im Browser.** Jeder Entwurf — Policy *und* Tags —
  geht an `POST /api/waves/:id/acl/preview` (`acl/preview.ts`), und dort
  rechnet dieselbe `compilePolicy()`, die die Netzkarten baut. Gespeichert wird
  dabei nichts. Ein zweites `covers()` im Frontend wäre eine zweite Antwort,
  und eine Seite, die etwas anderes verspricht als die Geräte tun, sieht nicht
  kaputt aus.
- **Der erste Pfeil im vollen Mesh schaltet die Policy ein** und fragt vorher:
  ab dann gilt nur, was ein Pfeil erlaubt. Einen Knopf „alle Verbindungen
  entfernen" gibt es deshalb nicht.
- **Eine Regel mit mehreren Quellen und Zielen wird zu einem Pfeil je Paar**
  und beim Speichern nach Quelle und Ports wieder zusammengefasst. Gleiche
  Bedeutung, nicht unbedingt gleiche Form — wer die Form pflegt, nimmt das
  JSON. Gespeichert werden erst die Tags, dann die Policy; die Lage der Karten
  merkt sich nur der Browser.

```json
{
  "groups": { "group:family": ["a@example.com"] },
  "acls": [
    { "src": ["user:robin@example.com"], "dst": ["tag:nas"],     "ports": ["445", "tcp:5000-5001"] },
    { "src": ["group:family"],           "dst": ["svc:grafana"] }
  ]
}
```

Selektoren sind `*`, `user:<email>`, `group:<name>`, `role:owner|admin|member`,
`tag:<name>` und — nur als Ziel — `svc:<name>` und `svc:*`. Ports sind `*`, `22`,
`5000-5001`, wahlweise mit `tcp:`/`udp:`; ohne `ports` alle. Dieselbe API gibt
es für die Oberfläche: `GET/PUT/DELETE /api/waves/:id/acl`,
`POST /api/waves/:id/acl/preview` und `PUT /api/waves/:id/nodes/:nodeId/tags`,
nur für Eigentümer und Admins, nur als `application/json`.

**Durchgesetzt wird zweistufig, und die erste Stufe ist der Schutz:**

1. **Die Netzkarte.** `buildNetmap()` gibt einem Gerät nur die Peers und Dienste,
   mit denen es laut Policy zu tun hat. Wer nicht in der Netzkarte steht, ist
   kein WireGuard-Peer, und was er schickt, verwirft WireGuard, bevor irgendein
   Dienst es sieht. Das gilt auf jedem Client, auch auf alten, und ist vom
   Server allein gemacht.
2. **Die Ports**, beim *Empfänger*. Die Netzkarte trägt dafür `packetFilter`:
   von wem, an welche eigene Adresse, auf welchen Ports. Unter Linux wird das
   eine nftables-Tabelle `wave-acl-<iface>` (ohne nftables eine iptables-Kette
   `WAVE-ACL-<iface>`, siehe unten), unter macOS ein pf-Anchor
   `com.apple/wave.<utunN>`, unter Windows eine Firewall-Gruppe
   `wave-acl-<iface>`, im Go-Kern prüft der Demultiplexer.

Was daran festliegt:

- **Ein Tag ersetzt den Besitzer.** Ein getaggtes Gerät ist für die Policy seine
  Tags und nicht mehr das Gerät seines Besitzers — `user:`, `group:` und
  `role:` treffen es nicht, nur `tag:` und `*`. Der Connector ist mit dem
  Pre-Auth-Key des Eigentümers angemeldet; eine Regel für dessen Geräte, die
  ihn still mitnähme, gäbe dem Cluster alles, was der Eigentümer erreicht.
  Tags vergibt deshalb nur ein Operator, nie das Gerät selbst — derselbe Grund
  wie beim Wildcard.
- **Sichtbar ist ein Peer in beide Richtungen einer Freigabe.** Darf A zu B,
  muss B A kennen, sonst könnte es nicht antworten. Die *Richtung* hält erst
  der Portfilter: Antworten auf eigene Verbindungen kommen durch
  (`ct state established,related` beziehungsweise die Flusstabelle im Go-Kern),
  neue Verbindungen nur, wenn eine Regel sie nennt. ICMP geht immer — Ping und
  Path-MTU-Discovery öffnen nichts, und ohne sie ist ein Tunnel nicht zu
  debuggen.
- **`svc:*` ist jeder Dienst und kein Gerät** — die Freigabe „alles aus dem
  Cluster“ ohne das „und jeder Laptop im Wave“, das `*` mitbrächte. Sie wird
  wie alles andere bei jedem Bau einer Netzkarte gegen die Dienste ausgewertet,
  die es *dann* gibt: ein Dienst, den der Operator morgen meldet, ist ohne
  Änderung an der Policy dabei. Genau deshalb steht die Karte im Graph immer
  da, auch ohne einen einzigen Dienst, und es gibt keine Warnung „kein Dienst
  namens *“.
- **Ein Dienst bringt seinen Connector mit, und der Connector seine Aufrufer.**
  Ist ein Dienst nicht freigegeben, fehlt er in `services` *und* in den
  `allowedIps` des Connector-Peers — er wird weder aufgelöst noch geroutet,
  auch wenn der Connector für einen anderen Dienst Peer ist. Die eigenen
  Dienste stehen in der Netzkarte des Connectors immer, er beantwortet sie für
  jeden, der darf.
- **`packetFilter` fehlt oder ist da — beides heißt etwas anderes.** Fehlt es,
  gibt es keine Policy und alles kommt durch; ist es da, auch leer, gilt
  „alles verboten außer Antworten und ICMP“. Deshalb optional, ohne
  `.default()`, und im Go-Kern ein Zeiger — dieselbe Regel wie für alles
  unterhalb von `Netmap`, hier mit dem Unterschied, dass ein Default nicht nur
  die Signatur bräche, sondern „keine Policy“ in „alles verboten“ verwandelte.
- **Die nftables-Kette hängt an `prerouting`, Priorität −150.** Nach conntrack
  (−200), also gilt `ct state`, und *vor* dem DNAT des Connectors (−100), also
  trägt ein Paket noch die Adresse, an die es geschickt wurde. Dieselbe Regel
  deckt damit die Dienste eines Laptops und die Dienstadressen ab, die ein
  Connector in den Cluster weiterleitet. Die Kette heißt `rules`: `policy` ist
  in nftables ein Schlüsselwort, und der erste Entwurf scheiterte genau daran.
  **Und `nft` bekommt eine Datei, keine Pipe:** die Fassung in Ubuntu 24.04
  (1.0.9) beantwortet `nft -f -` mit `Not a regular file: "/dev/stdin"`,
  neuere lesen die Pipe. Lokal fiel das nicht auf, erst `acl.sh` im CI —
  jeder Desktop auf diesem Release wäre ohne Ports gelaufen.
  `spawnWithInputFile()` legt die Regeln 0600 in ein eigenes Verzeichnis und
  räumt es danach weg. (Der Connector schreibt seine eigene Regel noch über
  stdin; sein Alpine-nft liest die Pipe.)
- **Ohne nftables tut es iptables** (`netfilter.ts`, `WAVE_NETFILTER=auto|nft|
  iptables`). Synologys DSM 7 hat auf 4.4 kein `nf_tables`. `auto` fragt den
  **Kernel** (`nft list tables`), nicht den PATH — ein Image bringt `nft` auch
  dorthin, wo es nichts kann — und probiert bei iptables erst `iptables`, dann
  `iptables-legacy`. Die nft-Fassung endet auf so einem Kernel mit **Exit-Code 4**
  wie bei einer gehaltenen Sperre („Could not fetch rule set generation id“):
  `isTransient()` nimmt diesen Wortlaut aus, außer der Grund dahinter ist selbst
  vorübergehend (Speicher), sonst käme `-legacy` nie dran. Das NAS-Image stellt
  `iptables` außerdem per `update-alternatives` auf legacy. Fünf Dinge daran:
  - **`mangle`/`PREROUTING` ist die Stelle der nft-Kette** (−150, nach
    conntrack, vor dem DNAT). Fehlt dem Kernel die Tabelle, liegt die Kette in
    `filter` auf `INPUT` und `FORWARD` und vergleicht `--ctorigdst` und
    `--ctorigdstport`, also wieder die Adresse, an die geschickt wurde.
  - **`RETURN`, nie `ACCEPT`.** Ein Accept überstimmte die Firewall der
    Maschine weiter unten; die nft-Tabelle tut das auch nicht.
  - **Ein Commit je Tabelle** über `iptables-restore --noflush`: eine
    deklarierte eigene Kette wird dabei geleert, alles andere bleibt. Sprünge
    in fremden Ketten werden mit ihrem eigenen Wortlaut gelöscht und einmal neu
    eingefügt (`restoreDocument()`), zweimal angewendet ist einmal angewendet.
  - **IPv6 bleibt nie still offen.** Geht `ip6tables` nicht, wird IPv4
    gefiltert und trotzdem „nicht durchgesetzt“ gemeldet, mit der Familie im
    Grund.
  - „policy NOT enforced“ heißt damit unter Linux: kein Backend, oder das
    gewählte hat die Regeln abgelehnt.
- **Ein Filter, der nicht installiert werden kann, reißt den Tunnel nicht mit —
  er wird gesagt.** `syncFilter()` wirft nie; die Engine schreibt einmal je
  Änderung „policy NOT enforced here (…)“. Wer wen erreicht, begrenzt dann
  weiterhin die Netzkarte, nur die Ports nicht. Angewendet wird nur bei einer
  Änderung, und ein Fehlschlag wird mit der nächsten Netzkarte wiederholt.
- **Der Filter kommt vor dem WireGuard-Update**, in `Tunnel.apply()` wie in
  `applyNetmap()`: es gibt keinen Moment, in dem ein neuer Peer senden kann und
  seine Ports noch offen sind. In `Tunnel` geht nur eines davor: was die
  Netzkarte **wegnimmt** (`planTakeaway()`: entfallene Peers und Adressen).
  Der Filter öffnet unter Linux die Sperre, deshalb wird das vorher geschrieben.
  Scheitert es, öffnet dieser Filter nichts (siehe unten, `keepShut`).
- **Unter Linux wird nichts weitergeleitet, bevor die Policy hält**
  (`forward-gate.ts`). Der Daemon sperrt je Interface: `-i <iface> -j DROP` in
  `filter`/`FORWARD` (Kette `WAVE-GATE-<iface>`) beziehungsweise eine Tabelle
  `wave-gate-<iface>`, dazu in `INPUT` nur das DNATete (Backend auf derselben
  Maschine). `FORWARD` liegt hinter dem DNAT, die Sperre braucht deshalb weder
  Adressen noch `mangle`. Gesperrt heißt Kette da, offen heißt Kette weg.
  - **Gesperrt wird** beim Start des Daemons für alle angemeldeten Waves, vor
    der Anmeldung und damit vor `wireguard-go`, beim Anhalten, vor dem
    Entfernen des Interfaces und bei jedem Fehler beim Anwenden. **Geöffnet
    wird** nur durch ein gelungenes `syncFilter()`, je IP-Familie; „keine
    Policy“ aus einer signierten Netzkarte ist dabei ein Ergebnis wie jedes
    andere. Mit nft sind Policy und Öffnen ein Dokument.
  - **Gemerkt wird ein Filter nur, wenn er auch geöffnet hat** (`filterApplied`):
    mit `keepShut` geschriebene Regeln gelten nicht als erledigt. Und **wer die
    Sperre geöffnet hat, sieht nach, ob sie offen bleibt** (`gateOpen`,
    `LinkBackend.forwardingHeld()`): bei jeder Netzkarte mit unveränderten
    Regeln und alle 30 s (`GATE_CHECK_MS`). Steht sie wieder, wird die ganze
    Netzkarte neu geschrieben, mit Logzeile. Am 07.12.2026 lief `wave login` im
    `postStart`-Hook des Connectors, bevor der Daemon lauschte, brachte einen
    eigenen Tunnel für `wave0` hoch, und dessen Stopp schloss die Sperre hinter
    dem Daemon — der hielt seinen Filter für installiert und öffnete nie wieder.
    Einen solchen Hook gibt es seitdem nicht mehr (`wave daemon --join`, siehe
    „Dienste im Wave“); `wave status` und die Readiness-Probe lesen den Stand der
    Sperre als `forwarding` (`open`/`shut`). Geöffnet und gehalten
    wird je Änderung gesagt („forwarding from wave0 is open: no policy“).
  - **Die alte Policy-Kette bleibt**, bis eine neue sie ersetzt: sie schränkt
    nur ein, und sie zu entfernen öffnete die eigenen Ports.
  - **Wiederholt wird ohne neue Netzkarte** (5 s bis 60 s). Nach einem Fehlschlag
    ist auch die vorige, gelungene Policy neu anzuwenden (`filterApplied` wird
    vergessen), sonst bliebe die Sperre für immer.
  - **Lässt sich nicht sperren**, obwohl die Maschine weiterleitet und ein
    Filterwerkzeug da ist (Sperrdatei, abgelehnter Commit), kommt der Tunnel
    nicht hoch (`holdUntilShut()`, Notice `waiting-for-filter`); im laufenden
    Betrieb bekommt WireGuard dann keinen Peer — auch, wenn eine Netzkarte mit
    neuer Policy schon vor dem Filterschritt scheitert (`holdForUnapplied()`).
    Ohne jedes Werkzeug wird nichts zurückgehalten: dort schreibt auch kein
    Connector ein DNAT, und ein Tunnel ohne `nft` bleibt wie bisher ein Tunnel.
    Eine unbeantwortete Erkennung (`transient`, auch von `nft` allein) ist nicht
    „ohne Werkzeug“.
  - **Ohne die `INPUT`-Hälfte geht die Sperre nur, wo es den Match nicht gibt**
    (`lacksConntrackMatch()`, `lacksDnatStatus()`), und das steht im Log. Nach
    jedem anderen Fehler wird nichts geschrieben: ein zweiter Versuch ohne
    `INPUT` löschte beim nächsten Gelingen den Drop, der schon steht. Mit
    iptables gilt dasselbe, solange ein `INPUT`-Sprung der Sperre steht: er wird
    nie für „den Match gibt es nicht“ entfernt.
  - **Ohne die Hälfte gilt die Sperre nicht als gesetzt, wo ein Backend auf
    derselben Maschine liegen kann** (nur iptables, `localRewrite()`): führt
    eine `nat`-Regel, die ein ankommendes Paket durchläuft (`PREROUTING` und was
    davon erreicht wird — nicht Dockers `DOCKER_OUTPUT` hinter `OUTPUT`), per
    `REDIRECT` oder `DNAT` auf eine eigene Adresse, oder lässt sich `nat` nicht
    lesen, meldet `holdForwarding()` ein Problem; der `FORWARD`-Drop steht
    trotzdem. Eine später hinzugefügte Regel sieht erst das nächste Sperren.
    Der nft-Weg prüft das nicht.
  - **IPv6 wird in einer Schreibweise verglichen** (`canonicalAddress()`,
    RFC 5952 über den URL-Parser): `fd7a:1:0::2` und `fd7a:1::2` sind dieselbe
    Adresse, sonst nähme `planTakeaway()` sie mit jeder Netzkarte weg.
  - **Das Anhalten bleibt an der Sperre bis zu einer Frist** (`shutBehind()`,
    `STOP_DEADLINE_MS` = 204 s ab Beginn des `stop()`). Auf eine Netzkarte, die
    noch geschrieben wird, wartet es vor dem ersten Versuch höchstens 10 s
    (`STOP_WAIT_MS`). Gelingt das Sperren nicht (gehaltene xtables-Sperre: jeder
    Aufruf gibt nach 10 s auf), entfernt es **ab dem ersten Fehlschlag** alle
    Peers und versucht es jede Sekunde neu; jeder Versuch bekommt höchstens die
    Restzeit. Fertig ist es erst, wenn die Sperre hält **und** nichts mehr
    geschrieben wird, was sie wieder öffnen könnte; ist das bei Fristende nicht
    so, gehen die Peers. Ein Nachfolger beendet die Versuche. Ein zweites
    `stop()` ist derselbe. Deshalb `stop_grace_period: 654s` in
    `deploy/synology` und `TimeoutStopSec` in der systemd-Unit
    (`STOP_TIMEOUT_SECONDS`): 3 Tunnel nacheinander × (204 s + 4 s letztes
    Entfernen) + 30 s; `stop-time.test.ts` rechnet beides aus den Konstanten.
    Auch ein dauerhafter Fehler hält das Anhalten damit bis zur Frist auf, und
    `wave down` wartet so lange (die CLI gibt nach 20 s auf, der Daemon macht
    weiter). `test/e2e/synology.sh` hält dafür die Sperre und stoppt den
    Container (`WAVE_E2E_LOCK_STOP="20 60"` nur diese Probe).
  - **`down` vergisst keinen Tunnel, der noch anhält.** `Daemon.stop()` wartet
    auch auf die, die `down` schon aus ihrem `Runtime` genommen hat
    (`stoppingDone()`), samt dem Entfernen ihres Interfaces.
  - **Nach `stop()` schreibt eine laufende Netzkarte nur noch, was sie
    wegnimmt** – keinen Filter, keinen neuen Peer, keine Adressen, Routen oder
    DNS-Einstellung, die noch nicht begonnen sind. Ein schon begonnenes
    `syncFilter()` schreibt seine Regeln zu Ende, **beginnt aber kein Öffnen
    mehr** (`FilterOptions.mayOpen`, mit iptables je Familie direkt vor
    `openIptablesGate()`, mit nft vor dem Dokument gefragt). Ein Öffnen, das
    schon läuft, fängt das zweite Sperren ab.
  - **Ein Interface hat einen Eigentümer** (`gateOwners`), den zuletzt gebauten
    Tunnel, solange er läuft. Der alte fasst dann Sperre, Gerät und DNS nicht
    mehr an. Was von ihm doch noch ankommt (ein Aufruf, der schon lief),
    schreibt der neue neu (`writeOver()`): Filter, Peers, Adressen, Routen und
    Namen; hat er noch keine Netzkarte, sperrt er.
  - **Auch das Interface wird dem Nachfolger nicht weggenommen**
    (`newerTunnel()`, bei `down` und bei einem gescheiterten Start). Ein neuer
    Start, der noch keinen Tunnel gebaut hat, zählt dabei nicht.
  - **Namen, die nach `stop()` ankommen**, werden zurückgenommen: ein Resolver,
    der noch startete, wird geschlossen, ein verspätetes `configureDns` wird
    rückgängig gemacht. Kommt während des Zurücknehmens ein Nachfolger,
    schreibt er seine Namen erneut (`revertOwnDns()`).
  - **Ein Wiederholversuch holt nach, was die Netzkarte nicht erreicht hat**
    (`retryWrite()`): Adressen, Routen, Namen und lokale Dienste.
  - **Ein aufgegebenes Schreiben der Peers** (nach `PEER_WRITE_MS`) beginnt kein
    `set` mehr; kommt ein schon begonnenes bei laufendem Tunnel an, wird die
    neueste Netzkarte darüber geschrieben. `stop()` wartet nicht darauf. Mit dem
    echten `WgControl` greift vorher dessen eigener 2-s-Abbruch.
  - **Die eigenen Ports des Geräts sind nicht Teil davon.** Für sie gilt weiter
    „policy NOT enforced“ und die Netzkarte.
  - Filter und Peers werden nacheinander und immer mit der neuesten Netzkarte
    geschrieben (`Tunnel.inTurn()`). Scheitert das Schreiben der Peers, wird
    wieder gesperrt und beides neu geschrieben (`holdBack()`): WireGuard hat dann
    noch die Peers von vorher. Solange gesperrt ist, kommen die Peers zuerst; ein
    Sperren, das dazwischen scheitert, öffnet nichts und ändert daran nichts.
    Scheitert schon das Wegnehmen, wird neu zu sperren versucht und der
    Port-Filter geschrieben, **ohne zu öffnen** (`keepShut`) – immer, auch wenn
    das Sperren scheitert: die Sperre vom Start (`holdUntilShut()`), von der die
    Engine nichts weiß, oder die der anderen IP-Familie kann noch halten. Er
    heißt dann nicht „policy enforced“.
  - **Was dabei offen bleiben kann:** eine Sperre, die schon offen war und sich
    nicht wieder schließen lässt. Dann entfernt `holdBack()` alle Peers;
    scheitert auch das, hält WireGuard die entfallenen bis zu einem gelungenen
    Versuch, und das Log nennt die Weiterleitung nicht gesperrt.
  - **Jeder UAPI-Aufruf endet nach 2 s** (`UAPI_TIMEOUT_MS`).
  - **Ob eine Maschine weiterleitet**, fragt `systemForwards` je Familie bei
    `all`, `default` und dem Interface selbst. Wo nichts weitergeleitet wird,
    wird eine nicht geschriebene Sperre gemeldet, nicht abgewartet.
  - **`wave down` und `logout` nehmen Sperre und Policy nur mit einem laufenden
    Tunnel weg.** Ohne einen bleibt, was Start oder Anhalten gesetzt haben, bis
    zum nächsten `up` oder Neustart der Maschine.
- **Der Punch-Hinweis geht nur an die, die sich begegnen dürfen.** Er trägt die
  Kandidaten des Absenders, also genau die Adressen, die eine Netzkarte vor
  einem ausgeschlossenen Gerät verbirgt.
- **Was die Shell ändert, kommt mit dem Herzschlag.** `wave-admin` läuft in
  einem anderen Prozess und hat keinen Hub; es zählt nur `netmapVersion` hoch.
  Der `ping`-Zweig von `/v1/control` vergleicht deshalb bei jedem Herzschlag
  (alle 30 s) die Version mit der zuletzt gesendeten und schickt nach. Für eine
  Policy, die Zugriff *entzieht*, wäre „mit der nächsten Netzkarte, wann immer
  die kommt“ nicht gut genug — das gilt seitdem auch für `set-domain` und
  `remove-device` von der Shell. Die API schiebt sofort.
- **Jedes Gerät sagt, ob es die Ports hält**, und der Server zeigt es:
  `{ type: "filter", enforced, reason }` über `/v1/control`, gespeichert als
  `nodes.filter_enforced`/`filter_reason`, zu sehen in `acl`, `devices` und auf
  der Zugriffsseite. Drei Antworten, nicht zwei: `true`, `false` mit Grund, und
  *nichts* — ein Client von vor der Policy kann gar nicht melden und setzt die
  Ports auch nicht durch. Die Meldung ist, was das Gerät über sich sagt; prüfen
  kann der Server sie nicht.
- **macOS: ein Anchor unter `com.apple/`.** Die `/etc/pf.conf` des Systems wertet
  `anchor "com.apple/*"` aus, Regeln darin wirken also, ohne dass jemand die
  Systemkonfiguration anfasst. pf ist zustandsbehaftet; `pass out … keep state`
  ist, was die Antworten auf eigene Verbindungen hereinlässt. Eingeschaltet
  wird pf **per Referenz** (`pfctl -E` gibt ein Token, `pfctl -X` gibt es
  zurück) — so schaltet wave pf nie unter jemand anderem ab. Das Token lebt im
  Prozess; ein Absturz lässt pf eingeschaltet, was nichts öffnet und nichts
  schließt.
- **Windows: nur Block-Regeln, für das Komplement.** In der Windows-Firewall
  schlägt eine Block-Regel jede Allow-Regel, „alles blockieren, das hier
  erlauben“ geht dort nicht. Geschrieben wird deshalb: alles von Quellen, denen
  die Policy nichts gibt (`complementAddresses()`), und von jeder anderen
  Quelle TCP und UDP auf allen Ports außerhalb der freigegebenen
  (`complementPorts()`). Antworten auf eigene Verbindungen prüfen eingehende
  Regeln nicht. Die Regeln sind persistent, deshalb räumt `remove()` sie weg,
  und ist die Firewall für ein Profil aus, meldet der Client „nicht
  durchgesetzt“ statt Regeln, die nicht greifen.
- **Das Audit-Log schreibt jede Änderung an einem Wave** (`audit_log`): Policy,
  Tags, Mitglieder (auch Rollenwechsel, `member.role`), Einladungen, Geräte (Freigabe, Anmeldung per Schlüssel,
  Entfernen), Domain, Name, und alles, was `wave-admin` ändert. `audit()` wirft
  nie — die Änderung ist schon geschehen, und sie danach als gescheitert zu
  melden, wäre falsch; ein verlorener Eintrag steht auf stderr. In `wave-admin`
  schreibt ihn eine Stelle, `done()`, für jeden Befehl in `CHANGES`: der nächste
  Befehl kann ihn nicht vergessen. Eine Policy wird ganz abgelegt, nicht als
  Diff. Ein gelöschter Wave nimmt sein Log mit.

Die iptables-Ketten sind gegen ein echtes iptables-legacy mit echtem Verkehr
gefahren (`test/e2e/iptables.sh`, beide Tabellen), auf dem Kernel des
Docker-Hosts — **nicht auf 4.4 und nicht auf einer Synology**.

**Ungeprüft auf echter Hardware sind pf und die Windows-Firewall.** Beide sind
als reine Funktionen getestet — Regeltext, Komplemente, Token-Handhabung —, aber
weder ein `pfctl` noch eine Windows-Firewall hat sie hier je gelesen; unter Linux
gibt es keines von beiden. nftables dagegen ist gegen ein echtes `nft` und mit
`test/e2e/acl.sh` durch echte Tunnel gefahren. Derselbe Stand wie beim
Windows-Tray: benannt, nicht verschwiegen.

## Dienste im Wave (Kubernetes)

**Private lokale Dienste** werden daneben vom Daemon mit `wave serve` verwaltet:
`wave serve app http://localhost:3000`, `wave serve --list`,
`wave serve --remove app` (jeweils optional `--control <Profil>`).
`/v1/local-services` ersetzt ausschließlich die Menge mit `source=local`;
`/v1/services` ausschließlich `source=connector` (Migration 0028).
Die getrennte Route ist absichtlich nicht bloß ein neues Request-Feld: alte
Server müssen mit 404 ablehnen, statt das Feld zu ignorieren und den Operator
zu überschreiben. Namen können nicht zwischen den Verwaltungsbereichen
übernommen werden.

`LocalServiceListeners` bindet Port 80 an die IPv4-/IPv6-Dienstadressen und
verbindet nur zu Loopback-Zielen. Die signierte Peer- und Portpolicy wird
zusätzlich im Userspace geprüft, auch auf Plattformen ohne Kernel-Filter;
Policy-Entzug beendet offene Streams. Der Browserzugang ist HTTP im
verschlüsselten Wave, kein HTTPS-Sicherheitskontext. Netzkarte und fertige URLs
verwenden unverändert die bestehenden Dienstverträge. Test:
`test/e2e/docker/run.sh local-services.sh`.

**Ein Dienst ist eine Adresse, kein Knoten.** Das ist der Kern von D11: Ein
Ingress hat keine Schlüssel, und zwanzig davon wären zwanzig WireGuard-Peers in
einem Pod. Stattdessen meldet sich je Cluster **ein Connector** als ganz
gewöhnlicher Knoten an, und jeder exponierte Name bekommt eine eigene Adresse
aus dem `/16` des Waves, die in den `allowedIps` des Connectors steht.

```bash
# auf dem Server
bun apps/control/src/admin.ts auth-key       <wave> connector --reusable
bun apps/control/src/admin.ts services       <wave>
bun apps/control/src/admin.ts remove-service <wave> <name>

# im Cluster
cd deployment/cluster/overlays/example
cp secret.env.example secret.env   # den Schlüssel eintragen
kubectl apply -k .
```

Der Weg eines Namens: Der Operator sieht einen `Ingress` mit
`ingressClassName: wave` (oder eine `HTTPRoute` an einem `Gateway` derselben
Klasse), liest dessen `host` und meldet die **ganze Menge** an
`POST /v1/services`. Der Server vergibt Namen und Adressen, `buildNetmap()`
trägt sie zweimal ein — als `services`-Eintrag, aus dem `syncDns()` einen Record
macht, und als zusätzliche `allowedIps` am Connector-Peer, woraus
`desiredRoutes()` auf jedem Gerät eine Route macht.

Was daran festliegt:

- **Der Client hat dafür fast nichts gelernt.** `desiredRoutes()`,
  `syncAddresses()` und `syncRoutes()` sind unverändert: sie sehen nur
  `allowedIps`, und dass darin jetzt Adressen stehen, die keinem Gerät gehören,
  ist ihnen gleich. Geändert hat sich eine Zeile in `syncDns()`. Wer hier etwas
  umbaut, sollte wissen, dass genau diese Eigenschaft die Entscheidung trägt.
- **Der Connector braucht keine Liste seiner Dienste.** Was auf `wave0`
  ankommt, nicht für ihn ist und einen Dienstport will, geht an das Backend, und
  die eine Regel gilt weiter, während Dienste kommen und gehen. Kein Reload,
  kein Watcher, kein `kubectl apply`, das eine Regel anfasst. **Über das Ziel
  sagt Cryptokey-Routing dabei nichts**: geprüft wird beim Empfang die
  *Absender*adresse. Ein Peer kann jedes Ziel in seinen Tunnel schicken;
  deshalb ist die Weiterleitung außer zum Backend gesperrt.
- **Der Wave-Name *ist* der Ingress-Host.** Der Connector ist ein reiner
  L4-Weiterleiter: Host-Header und SNI bleiben unangetastet, damit der interne
  Controller die richtige Regel und das richtige Zertifikat wählt. Ein Proxy,
  der den Host umschriebe, müsste TLS terminieren und wäre ein zweiter Ort, an
  dem Routing-Wissen liegt.
- **Das Protokoll kommt aus dem Ingress, nicht aus der Oberfläche.** Ob ein
  Dienst `http` oder `https` spricht, weiß nur der Cluster — es hängt an
  `spec.tls` des Ingress beziehungsweise am Listener des Gateways. Der Operator
  meldet deshalb neben `names` die Teilmenge `secure`, der Server legt sie als
  Spalte `scheme` ab, und Oberfläche wie `admin.ts services` bauen den Link
  daraus — und zwar aus *einer* Funktion: `serviceUrl()` in
  `waves/services.ts`. **Was den Server verlässt, ist die fertige Adresse, nie
  ihre Teile.** Das Schema gehört dem Cluster, die Zone dem Wave, und beides
  weiß nur diese Seite; vier Oberflächen, die sich jede ihre eigene URL
  zusammensetzen, sind vier Schreibweisen derselben Adresse, und genau so
  laufen sie auseinander. Seit dem 26.09.2026 steht sie deshalb als `url` auch
  **in der Netzkarte** — optional und ohne `.default()`, wie alles unterhalb
  von `Netmap` —, und ein Gerät hat damit überhaupt erst einen Link: eine
  Netzkarte trägt kein Schema. Ein älterer Server lässt das Feld weg, und die
  eine Stelle, die das auffängt, ist `servicesOf()` im Client — `https` auf den
  Namen, dieselbe Vorgabe, die der Server heute gäbe. Der Go-Kern liest das
  Feld nicht; er baut die kanonische Form aus den Bytes, die ankamen, und
  braucht für Routen und DNS keine URL. Die Dienste kommen dabei **nach Namen
  sortiert**, so wie die Liste im Browser: eine umsortierte Netzkarte sähe
  sonst aus wie eine geänderte. Vier Dinge daran:
  - **Wird ein Name beides serviert, gewinnt https.** Der Klartextweg ist
    bestenfalls eine Weiterleitung, und ein Name unter der Domain des Waves ist
    dafür da, ein Zertifikat zu tragen (D7). `secure` ist deshalb eine
    Vereinigung über alle Objekte: ein Ingress mit TLS genügt.
  - **`secure` ist eine zweite Liste, kein Feld je Eintrag.** `names` bleibt
    unverändert die *ganze* Menge — das eine, was nie auseinanderlaufen darf —,
    und ein Operator von vor dieser Änderung meldet weiter nur Namen. Sagt
    niemand etwas, bleibt alles auf der Vorgabe `https`, also genau dem, was
    vorher fest im Code stand. Ein Name in `secure`, der nicht in `names` steht,
    bedeutet nichts.
  - **Ein `tls`-Block ohne `hosts` deckt die Regeln seines Ingress.** So sieht
    ein Default-Zertifikat aus; als leere Liste gelesen wären genau diese
    Dienste still `http`.
  - **Ein gewechseltes Schema zählt `netmapVersion` nicht hoch.** Die Netzkarte
    trägt kein Schema; ein Stoß schöbe jedem Gerät ein identisches Dokument für
    eine Spalte, die nur der Browser liest. Der Operator muss den Wechsel aber
    melden — `sameServices()` vergleicht deshalb Name *und* Schema, sonst bliebe
    ein neu ausgestelltes Zertifikat unsichtbar, bis sich zufällig ein Name
    ändert.
- **Namen und Adressen liegen in *einem* Namensraum mit den Geräten.**
  `grafana` kann nicht zugleich ein Gerät und ein Dienst sein. Über zwei
  Tabellen hinweg gibt es keinen Unique-Index, deshalb läuft `syncServices()`
  unter `select … for update` auf der `waves`-Zeile — dort sitzt mit
  `netmap_version` ohnehin der Serialisierungspunkt.
- **Die ganze Menge, nicht einzelne Aufrufe.** Die Objekte eines Clusters kommen
  und gehen; „das sind die Dienste jetzt" ist die einzige Form, die nicht
  auseinanderlaufen kann. Ein verpasstes Delete hinterließe sonst für immer
  einen Namen, den nichts beantwortet.
- **Der Operator ist kein zweiter Wahrheitsort** und hält keine Zuordnung. Er
  pollt (alle 10 s, und ruft nur bei Änderung an) statt zu watchen: ein Watch
  ist eine lange Verbindung mit einer Resource-Version, aus der man
  wiederaufsetzt, und das falsch zu machen heißt entweder eine stille Lücke
  oder ein Reconnect-Gewitter. Fällt er aus, tragen die Routen weiter — die
  Netmap ist signiert und liegt auf jedem Gerät.
- **Operator und Connector sind ein Teilnehmer, nicht zwei.** Der Operator
  weist sich mit dem Maschinenschlüssel des Connectors aus, aus derselben
  Zustandsdatei. Eine zweite Identität wäre ein zweiter Knoten im Wave, der nie
  Verkehr trägt.
- **Die Cluster-CIDR bleibt draußen.** Der Wave sieht nur Adressen aus seinem
  eigenen Block; zwei Cluster mit derselben Service-CIDR stören sich nie, und
  `overlap.ts` bekommt nichts Neues zu tun.
- **„Nur aus dem Wave erreichbar" kommt aus dem Cluster.** Nötig sind ein
  interner Ingress-Controller mit ClusterIP (nie LoadBalancer) und eine
  NetworkPolicy, die nur den Connector-Pod zu ihm lässt. wave macht einen Dienst
  erreichbar; *un*erreichbar machen kann es ihn nicht.
- **Kein eingehender Port im Cluster.** STUN und der Relay-Fallback tragen den
  Tunnel heraus; der Pod braucht `NET_ADMIN` und `/dev/net/tun`, sonst nichts.
  MSS-Clamping gehört auf beide Richtungen von `wave0`, sonst ist die 1280er MTU
  ein Fehlerbild, das erst bei großen Antworten auffällt.

**Und die andere Richtung: aus dem Cluster in den Wave** (`apps/connector/src/
egress.ts`, Komponente `deployment/cluster/components/egress`). Ein Pod in
Cluster B ruft `https://plausible.wave.example.com` auf, einen Dienst, den
Cluster A in den Wave stellt. CoreDNS reicht die Wave-Domain an den Resolver
des Connectors weiter, der jeden Namen aus seiner Netzkarte mit der Adresse des
Service `wave-egress` beantwortet; dort liest der Connector den Namen — SNI bei
TLS, `Host` bei HTTP — und reicht die Verbindung an die Adresse aus seiner
Netzkarte weiter. Was daran festliegt:

- **Der Connector beantwortet die Namen, nicht CoreDNS und nicht der
  Operator.** Er hält die Netzkarte; ein Dienst, der im Wave dazukommt, ist
  damit ohne Zutun auflösbar, und einer, den es nicht gibt, ist NXDOMAIN statt
  einer Adresse, an der die Verbindung erst abgewiesen wird. Den Operator
  CoreDNS schreiben zu lassen hieße Schreibrecht in `kube-system` — wer die
  Konfiguration von CoreDNS schreibt, kann jeden Namen im Cluster umbiegen —
  und eine Kopie der Netzkarte, die hinterherläuft. Ein Kubernetes-Service je
  Dienst brächte ebenfalls nichts: er hieße `….svc.cluster.local`, nicht wie
  im Zertifikat, und zeigte doch nur auf denselben Pod.
- **`wave-egress` hat eine feste ClusterIP**, aus demselben Grund wie der
  interne Ingress: CoreDNS' `forward` nimmt nur Adressen, und der Resolver
  braucht sie als Antwort (`WAVE_EGRESS_ADDRESS`). Eine feste *Pod*-Adresse
  gibt es nicht portabel — die vergibt das CNI, und Flannel kann es nicht.
  Resolver und Weiterleitung stehen hinter derselben Adresse; der Eintrag in
  CoreDNS ist damit statisch.
- **DNS nur über UDP.** Die Antwort ist ein A-Record und passt immer in ein
  Datagramm; der CoreDNS-Block fragt mit `prefer_udp`. AAAA bleibt leer
  (NODATA), nicht NXDOMAIN — der Service ist IPv4, und ein Client, der beides
  fragt, fällt so sofort auf A zurück.

- **TLS wird nie aufgebrochen.** Der Pod prüft das Zertifikat dessen, was er
  aufruft; kein Connector sieht die Anfrage. Deshalb nach Namen und nicht als
  Reverse Proxy.
- **Nur Namen aus der Netzkarte.** Was trotz NXDOMAIN ankommt — etwa über
  einen Eintrag in `/etc/hosts` — bekommt bei TLS den Alert
  `unrecognized_name`, bei HTTP eine 421 — sonst wäre der Connector ein offener
  Proxy ins Internet für jeden Pod. Und weil die Netzkarte schon durch die ACL
  gegangen ist, ist ein Ziel, das die Policy dem Connector nicht gibt, hier
  schlicht kein Name.
- **Gebunden an die Pod-Adresse, nie an `0.0.0.0`** (`WAVE_POD_IP` aus der
  Downward-API; ohne sie verweigert der Connector den Start). Der Pod teilt sein
  Netz mit `wave0`: überall gebunden, wäre der Proxy auch über die Wave-Adresse
  des Connectors erreichbar und jeder Peer hätte ein Sprungbrett zu jedem
  anderen. Der Resolver bindet aus demselben Grund dort.
- **Die eigenen Dienste gehen direkt an den internen Ingress.** Verkehr, der im
  Pod entsteht, läuft durch OUTPUT, nicht durch PREROUTING; das DNAT auf `wave0`
  sähe ihn nie.
- **Nur HTTP und HTTPS.** SMB, SSH oder eine Datenbank tragen keinen Namen im
  Protokoll; dafür bräuchte es ein ausdrücklich benanntes Ziel je Port — ein
  anderer Entwurf, nicht gebaut.
- **Der Verkehr tritt als der Connector auf**, also als seine Tags. Mit einer
  Policy braucht er eine Regel zu den Zielen, am saubersten mit einem Tag je
  Cluster (`tag:cluster-b` → `svc:plausible`).
- **Aus, solange nicht eingeschaltet** (`WAVE_EGRESS=1`, setzt die Komponente).
  Der CoreDNS-Eintrag liegt als `coredns.example.yaml` daneben und wird nicht
  mit angewendet: unter k3s ist `coredns-custom` *eine* ConfigMap für alle
  Ergänzungen, und ein Apply überschriebe, was dort steht.

Geprüft ist die Weiterleitung über echte Sockets — SNI aus einem echten
ClientHello, auch auf zwei Records verteilt, Bytes unverändert, Verweigerung,
eigene Dienste — und der Resolver an seiner Entscheidung, nicht in einem
Cluster. Der CoreDNS-Block ist ungefahren.

**Der Connector-Pod tritt ohne Hook bei** (`wave daemon --join <url>`, Schlüssel aus
`--auth-key` bzw. `WAVE_AUTH_KEY`, `deployment/cluster/base/connector.yaml`, ebenso der
Pier). Ein `wave login` im `postStart` hielt zweimal das Kubelet fest und brachte ohne
lauschenden Daemon einen zweiten Tunnel für `wave0` hoch. Was daran festliegt:

- **Nur ausdrücklich auf der Kommandozeile**, nie aus einer Env-Datei allein, und nur mit
  Schlüssel (sonst Exit 2). `join()` legt die Anmeldung vor dem Sperren an; eine
  vorhandene bleibt, wie sie ist.
- **Jeder Start dieser Anmeldung trägt den Schlüssel** (`joinKey()`), auch das `up` beim
  Start und nach einem Fehlschlag. Mit Schlüssel gibt es keine Browserfreigabe: ein
  `pending` ist ein Fehler, und ein nicht auflösbarer Name wird abgewartet wie bei einer
  bekannten Adresse (`retryFor(…, withKey)`). Am 07.12.2026 scheiterte `login --auth-key`
  an ENOTFOUND, der Neustart brachte den Wave ohne Schlüssel hoch, und er stand für immer
  auf „waiting-for-approval“.
- **Ein Versuch ohne Schlüssel weicht einem mit** (`upOne()`): er wird abgebrochen, der
  mit Schlüssel geht an seine Stelle. Umgekehrt wartet ein `login` ohne Schlüssel auf den
  laufenden mit.
- **Readiness** (`health.ts --ready`): Tunnel `up`, `control.connected` und `forwarding`
  nicht `shut`. Ein älterer Daemon nennt beides nicht und gilt dann als bereit.
- **Der Operator liest die Anmeldung jede Runde neu** und wartet auf sie, statt sich zu
  beenden; er fragt den Daemon über `/run/wave/waved.sock` nach der Steuerverbindung
  (`daemonControl()`), meldet nichts, solange sie fehlt, und die ganze Menge erneut bei
  neuer Anmeldung (Maschinenschlüssel, Node-Id), nach jedem Reconnect (`control.since`)
  und alle fünf Minuten (`RESYNC_MS`) — der Server ändert für dieselbe Menge nichts.

**Pre-Auth-Keys** sind die Voraussetzung dafür: ein Connector wird deployt, nicht
geklickt. `admin.ts auth-key <wave>` gibt einen Schlüssel aus — einmal sichtbar,
gespeichert nur als SHA-256, mit Ablauf, widerrufbar, und einmalig, solange
nicht `--reusable` dabeisteht. `wave login <url> --auth-key <key>` (oder
`WAVE_AUTH_KEY`) benutzt ihn. Zwei Dinge daran: die Zählung des Verbrauchs läuft
in derselben Anweisung wie die Prüfung, damit zwei gleichzeitige Registrierungen
nicht beide den letzten Zug eines Einmalschlüssels machen — und ein Gerät, das
schon im Wave ist, verbraucht beim erneuten Registrieren **keinen** Zug, sonst
kostete jede Schlüsselrotation einen Schlüssel.

**Eine Regel, die zwei Ausfälle gekostet hat: in einem signierten Dokument darf
nichts wegfallen und nichts hinzukommen.** Die Netmap ist signiert, und die
Signatur deckt ihre kanonische Form. Zod verwirft unbekannte Felder — ein alter
Client hätte `services` weggeworfen, anders kanonisiert und eine einwandfreie
Netmap als gefälscht gemeldet. Und ein `.default([])` erfindet umgekehrt ein
Feld, das ein älterer Server nie gesendet hat, mit demselben Ergebnis. Deshalb
ist alles unterhalb von `Netmap` ein `looseObject` **und** frei von
`.default()`. Beide Richtungen sind beim Hinzufügen von `services` wirklich
umgefallen, und beide melden sich als „netmap signature does not verify", was
wie ein Angriff aussieht und keiner ist.

**Die Manifeste stehen als Kustomize-Bäume in `deployment/`**, und zwar in
zweien: `deployment/server` (Control, Web, Relay und die Datenbank) läuft dort,
wo der Wave gehostet wird, `deployment/cluster` (Connector und Operator) in *dem* Cluster,
dessen Dienste exponiert werden. Ein `apply -k`, das beides auf einmal
installiert, wäre für beide Seiten falsch. Was darin nicht offensichtlich ist,
steht als Kommentar daneben; zwei Dinge sind es wert, hier zu stehen:

- **Control und Relay laufen mit genau einer Replika.** Der `NetmapHub` hält die
  offenen `/v1/control`-Sockets in einer Map im Prozess, der Geräte-Feed seine
  `/api/events` daneben, das Relay seine Sitzungen ebenso. Ein zweiter Pod bekäme die Hälfte der Geräte und erführe
  nie, dass die andere Hälfte eine neue Netmap braucht — ein Gerät bliebe auf
  einer alten Netzkarte stehen, ohne dass irgendwo etwas rot wird. Mehr Relays
  gibt es stattdessen als weitere Einträge in `WAVE_RELAYS`.
- **Der STUN-Service braucht `externalTrafficPolicy: Local`.** Mit der Vorgabe
  `Cluster` macht kube-proxy SNAT, und der Relay meldete die Adresse eines
  Cluster-Knotens als reflexive Adresse zurück — jedes Hole Punching liefe gegen
  einen Endpunkt, den es nicht gibt. Jede Portweiterleitung mit SNAT im Pfad
  stellt dieselbe Falle; ein STUN-Server wird deshalb **immer von außen**
  gemessen, nie über Loopback, sonst prüft man den Proxy statt den Server.

**Und ohne Cluster: der Connector auf einem NAS** (`deploy/synology`, Anleitung
im Ordner). Was daran festliegt:

- **`WAVE_SERVICES` ersetzt den Operator** (`static-services.ts`): derselbe
  `POST /v1/services` mit dem Maschinenschlüssel des Connectors, beim Start und
  alle `WAVE_SYNC_INTERVAL_MS` (60 s), mit wachsendem Abstand nach Fehlern.
  `WAVE_SERVICES_NO_TLS` nimmt Namen aus `secure`. **Leer heißt aus**, nie
  „keine Dienste“ — sonst nähme ein Connector im Cluster dem Operator die Menge
  weg. Nie beides zugleich einschalten.
- **Die Weiterleitung gibt es auch mit iptables** (`forward.ts`,
  `iptablesTables()`): `filter` vor `nat`. Ein Kernel ohne `TCPMSS` läuft ohne
  Begrenzung weiter, mit Hinweis. Geht IPv6 nicht zu filtern, wird nur
  angewendet, solange der Kernel es nicht weiterleitet und kein IPv6-Backend
  verlangt ist.
- **Die Sperre schließt, bevor irgendetwas anderes passiert** (`guard()`, mit
  beiden Backends). Beim Start, noch vor dem Lesen der Konfiguration, wird
  alles aus `wave+` (`WAVE_INTERFACE`) in `FORWARD` verworfen und das so lange
  versucht, bis es steht. Die Freigaben davor nennen die **Adresse des
  Backends**, nicht nur den Port, gelten also nur für den Weg des DNAT. Ein
  abgelehnter Commit lässt die Sperre stehen; beim Anhalten wird erst
  geschlossen, dann das DNAT entfernt, und die Sperre bleibt. `wave-connector
  guard` setzt sie nur dort, wo sie fehlt (eine gescheiterte Abfrage ist kein
  „fehlt“: sie wirft und wird wiederholt), und endet — `deploy/synology` startet
  den Daemon dahinter, in einem frischen Netzraum gibt es also keinen Tunnel
  ohne sie. Im Cluster gilt das nicht: dort deckt bis zum ersten Lauf des
  Connectors nur die Sperre des Daemons, bis zu dessen erster Policy.
- **Jeder iptables-Aufruf wartet auf die Sperrdatei** (`-w 10`, in
  `iptablesTool()`, `-restore` eingeschlossen): Daemon und Connector schreiben
  beide. Nur „Table does not exist“ weicht von `mangle` auf `filter` aus; ein
  fehlendes ip6tables wird nicht gemerkt, wenn die Frage bloß an der Sperre
  scheiterte (Exit-Code 4).
- **Das NAS-Image ist übersetzt, nicht `bun run`.** Auf 4.4 folgt Bun den
  Symlinks der `node_modules` eines Workspaces nicht (`statx`; fremder Bericht,
  hier nicht nachgestellt), das übersetzte Binary läuft laut SPK-Probe auf der
  DS920+ (siehe `docs/DSM.md`).
- **Ein eigener Container hält den Netzraum** (`net`). Hinge der Connector am
  Netz des Daemons, bliebe er nach dessen Neustart in einem toten Netzraum
  zurück.

**Ungeprüft ist alles, was einen Cluster braucht.** Connector-Regeln, Operator
und Manifeste sind gegen Fakes getestet — die nftables-Regel als Text, der
Operator gegen einen erfundenen API-Server —, aber nie in einem echten Cluster
gefahren; von den Kustomize-Bäumen ist geprüft, dass sie bauen, mehr nicht. Das
ist derselbe Stand wie beim Windows-Tray: benannt, nicht verschwiegen.

## Der Pier (D12/M12)

**Ein Name aus dem Wave im offenen Netz — ohne dass der Pier etwas lesen kann.** Ein
Gerät gibt einen Namen in der **Pier-Zone** des Waves frei (`app.pier.wave.example.com`);
ein Browser im Internet löst ihn über den Wildcard-Record der Zone auf die öffentliche
Adresse des **Pier-Knotens** auf, der die SNI aus dem
ClientHello liest, den Namen in der signierten Netmap nachschlägt und die
TCP-Verbindung über WireGuard an die Wave-Adresse des Geräts spleißt. TLS endet auf
dem Gerät, mit dessen eigenem Zertifikat aus D7 (`wave cert`).

```bash
# Betreiber, auf dem Server
bun apps/control/src/admin.ts set-pier   <wave> <hostname|node-id> --ipv4 <öffentlich> [--ipv6 <öffentlich>] [--label pier]
bun apps/control/src/admin.ts allow-pier <wave> <hostname|node-id>     # erstes Schloss
bun apps/control/src/admin.ts deny-pier  <wave> <hostname|node-id>     # nimmt die Namen mit
bun apps/control/src/admin.ts clear-pier <wave>

# Pier-Knoten (Image wave-pier), wie ein Connector mit Pre-Auth-Key
cd deployment/pier/overlays/example
```

Der Weg eines Namens: `set-pier` schreibt einmal `*.pier.<suffix>` auf den Pier
(`publishPierZone()`). Danach `POST /v1/piers` `{ name, port }` (Maschinenschlüssel,
wie die Dienst- und Zertifikatsrouten) → `setPier()` → Zeile in `wave_piers`,
`netmapVersion` hoch → `buildNetmap()` trägt `piers` ein. Ins DNS schreibt eine
Freigabe nichts. `DELETE /v1/piers/:name` macht das rückgängig, `GET /v1/piers` sagt,
was ein Gerät darf, in welcher Zone die Namen liegen und was es freigegeben hat.

Was daran festliegt:

- **Zwei Schlösser, beide in `setPier()`.** `nodes.pier_allowed` (Vorgabe aus;
  Owner und Admins des Waves im Browser, der Betreiber mit `allow-pier`) entscheidet, wer *beanspruchen* darf; die Zeile in
  `wave_piers` ist der Anspruch. Die Erlaubnis zu entziehen **räumt die Namen ab**
  — in `setPierAllowed()` selbst, in einer Transaktion unter derselben Sperre auf die
  Wave-Zeile, die `setPier()` nimmt. Getrennt konnte ein Claim, der „erlaubt“ schon
  gelesen hatte, nach dem Abräumen committen und ohne Erlaubnis stehen bleiben; ein
  geschlossenes Schloss, das die Tür offen lässt, ist keins. `buildNetmap()` prüft
  `pier_allowed` des Besitzers trotzdem noch einmal. Das Schloss wird vor dem
  Namenskonflikt geprüft: ein Gerät ohne Erlaubnis erfährt nichts darüber, welche
  Namen vergeben sind.
- **Der Pier ist genau ein Knoten je Wave und wird gesagt, nie geraten.**
  `nodes.pier_ipv4/pier_ipv6` tragen die öffentliche Adresse; ein Knoten mit einer
  von beiden *ist* der Pier (`admin.ts set-pier`). Der Server sieht hinter einem
  Ingress nicht, unter welcher Adresse die Welt den Pier erreicht, und ein Gerät
  darf sich nicht selbst zum Pier erklären. Ein zweiter Pier wird abgelehnt (ein
  Name hätte zwei Orte). Ohne Pier ist jede Freigabe 409.
- **Die Namen haben eine eigene Zone: `<label>.<pierLabel>.<suffix>`.** `waves.pier_label`
  ist `pier`, solange der Betreiber mit `set-pier --label` nichts anderes sagt; `pierZone()`
  in `waves/piers.ts` setzt die Zone zusammen, sonst niemand. Ein Name ist genau ein Label
  darunter, bar (`app`) oder voll (`app.pier.wave.example.com`); alles andere ist 400 —
  auch `app.wave.example.com`, das der Wildcard nicht deckt. `pierLabel()` ist dabei
  strenger als ein Dienstname: höchstens 63 Zeichen (länger scheiterte erst an der CA,
  nachdem der Name in jede Netmap signiert wurde) und kein `??--`-Label — `xn--` ist
  Punycode, der Weg, auf dem ein Name hereinkäme, der wie ein fremder aussieht. Mit Geräten und Diensten
  gibt es **keinen** gemeinsamen Namensraum mehr (die liegen ein Label unter dem Suffix),
  also auch keine Prüfung dagegen; 409 gibt es nur, wenn ein anderes Gerät denselben
  Namen hält. Das Label zieht nur um, solange niemand einen Namen in der Zone hält —
  Namen und Zertifikate hängen daran. Ein Wave auf dem Platzhalter `*.wave.internal`
  bekommt keinen Pier (`set-pier` verweigert) und kann nichts veröffentlichen (409),
  denn dessen Namen lassen sich nie delegieren.
- **`Netmap.piers` ist optional, `looseObject`, ohne `.default()`** — dieselbe
  Regel wie bei `services`, aus demselben Grund (siehe „Dienste im Wave“). Der
  Server lässt das Feld **weg**, solange es nichts zu sagen gibt: ein Wave ohne
  Piers signiert exakt das Dokument von vorher (`test/piers.test.ts` prüft Hin- und
  Rückweg mit der Signatur). Der Pier-Knoten bekommt alle Namen; jedes andere
  Gerät seine eigenen und die der Peers, die es erreichen darf. Daneben steht
  `Netmap.pier` (`{ nodeId, zone }`, dieselbe Regel), solange der Wave einen Pier hat:
  daraus kennt ein Gerät die Zone und weiß, ob es selbst der Pier ist.
- **Innen löst der Name direkt auf, mit der Wave-Adresse des Besitzers.** Die
  Pier-Zone liegt unter dem Suffix, Anfragen gehen also ohnehin an den Resolver des
  Waves, und `resolverRecords()` (`engine.ts`, im Go-Kern dasselbe) nimmt `piers`
  mit. Ohne das bekam ein Mitglied NXDOMAIN für einen Namen, den das Internet
  erreicht. Der Umweg über den Pier entfällt, das Zertifikat gilt für beide Wege;
  verbunden wird auf den freigegebenen Port (bei 443 also ohne Angabe), und unter
  einer Policy braucht der Aufrufer eine Regel zum Gerät wie für jeden anderen Port.
  Ein Name, dessen Besitzer ein Gerät nicht erreichen darf, steht nicht in seiner
  Netmap und ist dort NXDOMAIN.
- **Unter einer Policy ist der Anspruch die Freigabe.** Der Pier und das Gerät
  sehen einander (sonst wäre der WireGuard-Peer weg und die Antworten fielen),
  und das Gerät bekommt eine Filterregel *Pier → Gerät, TCP, genau dieser Port*
  (`pierFilter()`). Mehr nicht; ohne Policy kommt nichts dazu. Ein Gerät, das noch
  nicht bestätigt ist (`approved = false`), steht in keiner Netmap — also auch
  seine Namen nicht.
- **Ein Record für die ganze Zone, und er zeigt auf den Pier, nie auf eine
  Wave-Adresse** (`waves/pier-dns.ts`). `set-pier` schreibt `*.pier.<suffix>` —
  jedes Mal, geändert oder nicht, denn so kommt ein Record hinein, der beim ersten
  Mal scheiterte —, `clear-pier` und **jeder Weg, auf dem der Pier-Knoten geht**, nehmen
  ihn wieder heraus: `remove-device`, Entfernen im Browser, `wave logout` auf dem Pier,
  das Entfernen oder Gehen seines Mitglieds, das Löschen des Waves (Knopf,
  `delete-wave`, Billing-Sweep). Zwei Schritte, `pierLeaving()` *vor* dem Löschen (die
  Adressen verschwinden mit der Zeile) und `unpublishLeavingPier()` *danach* (eine
  verweigerte Entfernung nimmt nichts weg). Ein stehengebliebener Wildcard zeigte auf
  eine Adresse, die der Betreiber vielleicht aufgibt — wer sie danach bekommt,
  beantwortet jeden Namen der Zone. Ein umgezogenes Label räumt den alten weg. `DnsProvider` kennt
  dafür `setAddress(name, adresse)` (macht sie zum *einzigen* A- bzw. AAAA-Record
  am Namen, idempotent) und `removeAddress(name, typ)`, über Cloudflare, Hetzner,
  IONOS und INWX; der Stern ist für die Zonensuche ein gewöhnliches Label. Ein Pier
  ohne IPv6 löscht einen alten AAAA. `set-pier` sagt, wie es steht: `published`,
  `manual` (nennt den Record, wie bei dns-01), `unconfigured` oder `failed`. Eine
  Freigabe, `deny-pier` und `--remove` fassen das DNS nicht an: ein Name, den
  niemand hält, landet beim Pier und wird dort geschlossen wie jeder andere
  unbekannte. **Eine zweite Art, einen Namen öffentlich auf die Wave-Adresse zu
  stellen (das andere Opt-in aus M5), gibt es nicht** — der Ausschluss je Name ist
  damit trivial erfüllt; wer es baut, muss ihn in `setPier()` durchsetzen.
- **Der Pier terminiert nichts und hält keinen Schlüssel** (`apps/pier/src/proxy.ts`).
  Er liest die SNI (`@wave/sni`, derselbe Parser wie der Connector-Egress) und
  schiebt danach Bytes, das ClientHello eingeschlossen. Unbekannter Name, fehlende
  SNI, kein TLS, Ziel weg, zu viele Verbindungen, Client sagt nichts: **Verbindung
  schließen, kein TLS-Alert, keine Fehlerseite** — beides setzte Terminierung bzw.
  verriete einem Scanner, welche Namen es gibt. Was los ist, steht im Log
  (Ablehnungen höchstens einmal je 30 s, mit Zähler).
- **Langsame Clients halten den Pier nicht auf.** Für den Namen gibt es eine
  *Gesamtfrist* ab dem ersten Byte (`sniffTimeoutMs`, 10 s), keine Leerlauffrist —
  die begann mit jedem Byte neu, und ein Byte alle neun Sekunden hielt einen Platz
  stundenlang. Geparst wird erst, wenn die Record-Header sagen, dass das ClientHello
  da sein kann (`clientHelloProgress()` in `@wave/sni`), sonst wäre ein Client, der
  16 KiB byteweise schickt, quadratische Arbeit auf dem einen Thread; mehr als 128
  Stücke sind keines. Je Name höchstens ein Viertel der Plätze (`maxPerName`), damit
  ein Name nicht alle anderen aussperrt, und nach dem Spleiß schließen zehn Minuten
  ohne Verkehr beide Hälften. Eine Grenze je Client-IP kann der Pier nicht ziehen —
  er sieht nur die Adresse des Ingress —, die gehört an Traefik (`InFlightConn`).
- **Der Pier verlässt den Wave nie.** `pierTable()` nimmt einen Namen nur, wenn
  seine Adresse die eines Peers (oder des Knotens selbst) ist — ein beschädigter
  Eintrag, der auf einen Metadatendienst oder einen LAN-Host zeigte, machte ihn
  sonst zur offenen Tür ins eigene Netz.
- **Gebunden an eine benannte Adresse, nie an `0.0.0.0`** (`WAVE_PIER_HOST`, im Pod
  `status.podIP`; ohne sie verweigert der Pier den Start). Der Pod teilt sein Netz
  mit `wave0`: überall gebunden, könnte jeder Peer über die Wave-Adresse des Piers
  einen Namen erreichen, den eine Policy ihm verwehrt. Er lauscht im Pod auf 8443
  (`WAVE_PIER_PORT`), der Service legt 443 darauf.
- **Der Pier-Knoten ist ein Bastion-Host.** Er ist Mitglied des Waves mit
  öffentlicher Adresse; bei vollem Mesh und ohne Policy ist seine Übernahme ein Fuß
  in der Tür zum ganzen Wave. Eigene Maschine bzw. eigener Cluster, sonst läuft
  dort nichts. Der Pod hat kein ServiceAccount-Token, läuft unter `RuntimeDefault`-seccomp,
  und der `pier`-Container hat ein schreibgeschütztes Dateisystem. Offen ist, dass er
  denselben Steuersocket mit allen Befehlen nutzt wie jeder andere Client und als
  UID 0 läuft — ein schreibgeschützter Status-Socket wäre die saubere Trennung.
- **Die Kante gehört dem Pier.** Ein Ingress leitet *alles* auf TCP 443 per
  SNI-Durchleitung an `wave-pier` (`deployment/pier/base/ingress.example.yaml`,
  Traefik `IngressRouteTCP`, nicht Teil der Kustomization). Die Adresse dieses
  Ingress ist die, die `set-pier` bekommt. Nur TCP und TLS: kein `h3` im HTTPS-RR,
  keine ECH-Konfiguration — beides nähme dem Pier den Namen.
- **Der Daemon reicht `piers` über das IPC** (`ProfileStatus.piers`,
  `PierView`): der Pier liest sie wie der Connector die Dienste, und das Feld ist
  dort defaultiert, weil nichts es signiert.
- **Audit:** `pier.expose`, `pier.unexpose` (Gerät als Akteur) sowie
  `admin.allow-pier`, `admin.deny-pier`, `admin.set-pier`, `admin.clear-pier`.
- **Zertifikat für die eigenen Pier-Namen** (`checkNames()` in `certs/issue.ts`). Zu
  `<hostname>.<suffix>` kommen genau die Namen, die das Gerät in `wave_piers` hält
  (`app.pier.<suffix>`) —
  aber nur, solange `pier_allowed` gesetzt ist, und geprüft bei der *Ausstellung*, nicht
  beim Anlegen. Die Namen kommen aus der Datenbank, nie aus dem Request; kein Wildcard,
  kein Apex, nichts von anderen Geräten (`allow-wildcard` bleibt das Einzige, was die
  Wildcard öffnet — und der reicht ein Label tief, deckt die Pier-Zone also nicht; ein
  Wildcard *auf* die Pier-Zone ist abgelehnt, weil ihre Namen auf verschiedenen Geräten
  liegen). Nach `--remove` und `deny-pier` wird nichts Neues ausgestellt, ein
  bestehendes Zertifikat läuft bis zum Ablauf weiter — bekannt, kein Fehler; Ablauf und
  Erneuerung begrenzen den Zeitraum. Tests: `test/certificates.test.ts`, „the names a
  device put out through the pier“.

### Der Client: `wave expose`, `wave pier status`

```bash
wave expose app http://localhost:3000        # → app.pier.wave.example.com; Anspruch und Proxy
wave cert app.pier.wave.example.com          # das Zertifikat für den Namen
wave expose --list                           # Zone, Namen, Erlaubnis, Pier-Adresse, Stand
wave expose --remove app
wave pier status                             # eigene Namen und, am Pier, die bedienten
```

Was daran festliegt:

- **Alles am Daemon** (`Daemon.expose()`/`unexpose()`/`exposedList()`/`pierStatus()`,
  IPC `expose`/`unexpose`/`exposed`/`pier-status`). Der Daemon hält den Tunnel, an den
  sich der Pier anschließt, und antwortet für den Namen; ohne Dienst sagt die CLI das
  und tut nichts. Die Prüfungen laufen **vor** dem Server und ändern bei einem Fehler
  nichts: `exposeLabel()` (genau ein Name unter der Pier-Zone, kein Apex, kein
  Wildcard, nichts Tieferes; die Zone kommt aus `Netmap.pier`, sonst fragt der Daemon
  `GET /v1/piers`), `parseLocalUrl()` (`http(s)://host:port`, Port Pflicht,
  kein Pfad, keine Zugangsdaten), Port 1–65535, und nicht der eigene Listener hinter
  dem eigenen Namen. **Antwortet auf `<wave-adresse>:<port>` schon etwas anderes als
  der eigene Listener, wird verweigert** (`somethingListens()`, Notice `expose-port-busy`):
  der Claim öffnet dem Pier den Weg zu diesem Port sofort, und bis der eigene Listener
  ihn hält — ohne Zertifikat nie —, bekäme etwa eine Datenbank auf `0.0.0.0` die Bytes
  aus dem Internet ohne TLS davor. Gefragt wird per Verbindung, nicht per Bind: unter
  macOS gelingt ein Bind auf eine Adresse neben einem Dienst auf allen. Was nach dem
  Claim auf dem Port startet, fängt das nicht. Erst wenn der Server den Anspruch angenommen hat, wird
  `Profile.exposed` geschrieben. 403 vom Server („`allow-pier`“) wird zu einer
  übersetzten Meldung mit dem nächsten Schritt (Notice `pier-not-allowed`).
- **Der Anspruch steht auch ohne Zertifikat.** `wave expose` sagt dann „kein Zertifikat
  für `<name>`, nächster Schritt: `wave cert <name>`“. Der Server stellt dem Gerät das
  Zertifikat für seine Pier-Namen aus (siehe oben). Ein Wildcard des Waves deckt sie
  nicht.
- **Der Listener öffnet, sobald ein Zertifikat den Namen deckt** — exakt oder per
  Wildcard, nicht abgelaufen (`chooseCertificate()`). `Daemon.reconcileExpose()` läuft
  alle 5 s und nach `expose`, `unexpose`, `cert` und `pier-status`, nie zwei Läufe
  gleichzeitig; ein Listener je Port, SNI wählt Namen, Zertifikat und Dienst
  (`ExposeListeners` in `apps/client/src/expose.ts`). Gebunden **an die Wave-Adresse
  des Geräts**, nie an `0.0.0.0`: sonst antwortete der Proxy auch im LAN, und der einzige
  Weg hinein soll der Pier sein. Ein Handshake hat 10 s, offene Sockets sind begrenzt
  (`maxConnections` zählt erst fertige Handshakes). Schlüssel und Kette werden bei jedem Handshake neu
  gelesen (und nur neu geladen, wenn sich der Inhalt geändert hat): eine Erneuerung
  braucht keinen Neustart.
- **Der Proxy bewegt Bytes und versteht kein HTTP.** ALPN nur `http/1.1` (ein Browser mit
  h2 spräche es sonst mit einem Dienst, der es nicht kann), danach roher TCP-Spleiß an
  `localUrl`. Der `Host`-Header kommt unverändert beim Dienst an. **Nie an Link-Local**
  (169.254.0.0/16, fe80::/10, `fd00:ec2::254`): dort liegen die Metadatendienste der
  Clouds, die Zugangsdaten einer Instanz einen GET entfernt. Geprüft wird beim Parsen
  und, für Namen, an der *aufgelösten* Adresse beim Verbinden (`isForbiddenTarget()`),
  ebenso die Schleife über den eigenen Listener (`https://app.pier.<zone>:443` als
  Dienst von `app.pier.<zone>`). Ein unbekannter Name
  bekommt keinen Handshake. Ein `https`-Ziel wird **geprüft** (Systemwurzeln, Name des
  Ziels); ein LAN-Gerät mit selbstsigniertem Zertifikat wird deshalb nicht erreicht, und das
  Log sagt, warum — dafür gilt `http://`. Kein „unsicher“-Schalter.
- **Zustand und Status.** `Profile.exposed` (`name`, `dnsName`, `localUrl`, `port`) hält,
  was nur das Gerät weiß; der Anspruch selbst liegt beim Server. `dnsName` ist die Antwort
  des Servers und wird nicht neu zusammengesetzt (`exposedDnsName()`): die Zone gehört
  dem Server und kann sich nicht ändern, solange der Name gehalten wird. Stände: `listening`,
  `no-certificate`, `certificate-expired`, `no-address`/`tunnel-down`, `failed` (Port
  belegt o. Ä., mit dem Grund des Systems), dazu für `--list` `unmapped` (Server kennt
  den Namen, das Gerät keinen Dienst) und `not-claimed` (Gerät kennt einen Dienst, der
  Server den Namen nicht mehr — etwa nach `deny-pier`; `--remove` räumt ihn ab). Am
  Pier-Knoten (`Netmap.pier.nodeId` ist er selbst) zeigt `wave pier status` die bedienten
  Namen mit `reachable`/`unreachable` (kein Pfad, kein Handshake, oder eine Adresse, die
  kein Peer hat); auf jedem anderen Gerät stehen die fremden Namen nur für den Resolver
  in der Netmap und erscheinen dort nicht.
- **Eine Host-Firewall wird angesagt, nicht geöffnet** (`host-firewall.ts`,
  `LinkBackend.hostFirewall()`). Vom Gerät selbst geht der Name über Loopback, und
  den lässt jede Firewall durch; vom Pier kommt er über `waveN`, und dort verwirft
  ufw mit `DEFAULT_INPUT_POLICY="DROP"` das SYN. Ping geht trotzdem (ufw lässt
  ICMP herein), der Pier loggt nur „no answer“ — am 10.11.2026 genau so gesucht.
  `wave expose` und `--list` tragen deshalb `firewall` (`{ tool, interface,
  command }`) und die CLI druckt die Zeile, die freigibt: bei ufw
  `ufw allow in on <iface> to any port <port> proto tcp` (ohne Quelle — innen
  löst der Name auf die Wave-Adresse auf, Mitglieder brauchen denselben Port;
  wer ihn erreicht, entscheidet die Policy), bei firewalld die Zone des
  Interfaces bzw. eine eigene `wave`. Gelesen wird `ufw status verbose` mit
  `LC_ALL=C` (ufw übersetzt), dann `firewall-cmd`. Selbst geöffnet wird nichts:
  die Firewall gehört dem, der sie eingerichtet hat, und ein Accept in einer
  eigenen nftables-Tabelle hülfe nicht — ein Drop in irgendeiner Basiskette ist
  endgültig. Kann nicht gefragt werden (nicht root), gibt es keinen Hinweis
  statt eines falschen. **macOS und Windows werden nicht gefragt** (Application
  Firewall bzw. Windows-Firewall, beides ungemessen); `null` heißt dort „kein
  Hinweis“, nicht „offen“.
- **`set-domain` lehnt ab, solange das Wave Pier-Namen oder einen Pier hat**
  (`setWaveDomain()` → `{ conflict: "piers", names }` bzw. `{ conflict: "pier", hostname,
  zone }`, in `admin.ts` und im Webformular, 409): Zertifikate und der Wildcard-Record
  hängen am alten Suffix. Erst Namen entfernen und `clear-pier`, dann umziehen, dann
  wieder `set-pier`.
- **Nicht gebaut:** Mobile als Pier oder Besitzer (der Go-Kern proxyt nicht; er *löst*
  Pier-Namen aber auf), Quoten, PROXY-Protokoll, das M5-Opt-in „Name zeigt auf die
  Wave-Adresse“ (es gibt keines; ein Vermerk genügt).
- **Tests:** `apps/client/test/expose.test.ts` (Namen, URLs, Zertifikatswahl, Listener,
  Ende-zu-Ende mit dem echten Pier-Proxy), `daemon-expose.test.ts` (der Daemon gegen einen
  Fake-Server: Prüfungen, Zustand, Zertifikat dann Listener, `--list`, Status am Pier),
  `cli-expose.test.ts` (die CLI als Prozess gegen einen echten Daemon am Socket, DE und EN).

**Ungeprüft:** der Pier an einem echten Ingress und einem echten Wave über das
Internet (die Splice- und Client-Tests laufen über Loopback und ein echtes TLS-Handshake
mit dem Zertifikat des Zielgeräts; das Image ist nicht gebaut), die Provider-Aufrufe
gegen die echten APIs (nur Fakes, und ob jeder Provider einen Wildcard-Namen über genau
diesen Aufruf anlegt, sagt erst die echte API), der Daemon mit einem echten Tunnel (der Listener wird
dort an eine echte Wave-Adresse gebunden, im Test an `127.0.0.1`) und Mobile.

### Der geteilte Pier (M17, D12a)

**Ein Pier für jeden Wave ohne eigenen** — wer keine öffentliche Adresse, Domain und
keinen DNS-Provider hat, stellt Namen trotzdem ins Netz, auf wave-mesh.net über unseren.
Code: `waves/piers.ts` (`findSharedPier`, `effectivePier`, `setSharedPierHost`,
`setPierZoneMode`, `waveWideFilter`, `wavesOnSharedPier`, `sharedPierLink`),
`netmap/build.ts` (`linkedDevices`, `netmapVersionOf`), `dns/shared-pier.ts`, Hub in
`routes/control-ws.ts`. Tests: `test/shared-pier.test.ts`, `test/e2e/shared-pier.sh`.

```bash
WAVE_SHARED_PIER_DOMAIN=wavepier.net          # ohne: keine Zufallszone, nur pier-zone own
WAVE_SHARED_PIER_DNS_PROVIDER=cloudflare      # cloudflare|hetzner|ionos|inwx, Pflicht mit der Domain
WAVE_SHARED_PIER_DNS_TOKEN=…                  # schreibt die Zone der Domain

bun apps/control/src/admin.ts create-wave        ops@example.com pier-host   # der Hosting-Wave, nur für den Pier
bun apps/control/src/admin.ts auth-key           pier-host                    # damit meldet sich der Pier-Pod an
bun apps/control/src/admin.ts set-shared-pier    pier-host <gerät> --ipv4 <öffentlich> [--ipv6 …]
bun apps/control/src/admin.ts clear-shared-pier
bun apps/control/src/admin.ts pier-zone          <wave> [shared|own]
```

Was daran festliegt:

- **Peer ohne Mitgliedschaft.** Der Pier ist Knoten seines Hosting-Waves und sonst nirgends
  Mitglied. Ein Gerät, das über ihn einen Namen hält, bekommt ihn als Peer
  (`allowedIps` = nur seine `/32`,`/128`); der Pier bekommt genau diese Geräte (nur ihre
  eigenen zwei Adressen, keine Dienste) und ihre `piers` mit vollem `dnsName` und
  `pier: { nodeId: self, zone: <domain> }`. `apps/pier` und die Clients sind unverändert:
  `pierTable()` arbeitet mit `dnsName`, und die Blöcke der Waves eines Servers überschneiden
  sich nie (`waves_ipv4_prefix_idx`). Andere Geräte des Waves sehen den Pier nicht, der Pier
  sieht keinen anderen Wave.
- **Der Schutz ist der Filter auf dem Gerät, deshalb ist er Pflicht.** Ohne Policy gäbe es
  keinen `packetFilter`, und „keine Policy“ ließe den Pier an jeden Port. Ein Gerät mit Namen
  über den geteilten Pier bekommt deshalb immer einen: `waveWideFilter()` (der eigene
  IPv4-/IPv6-Block des Waves → das Gerät und seine Dienste, alle Ports — für die Mitglieder
  gleichbedeutend mit keiner Policy) plus `pierFilter()`; unter einer Policy deren Regeln plus
  `pierFilter()`. **Peer wird der Pier erst, wenn das Gerät `filterEnforced = true` gemeldet
  hat** — ein alter Client oder einer, der den Filter nicht setzen kann, bekommt ihn nie, und
  `wave pier status` zeigt dann `unreachable`. Die Meldung löst einen Broadcast aus, wenn sie
  sich ändert (`control-ws.ts`).
- **Die Zone, eine Stelle: `pierZone(wave, sharedDomain)`.** `pier_zone_mode = shared` mit
  Label und Domain → `<zufall>.<domain>`, sonst `<pierLabel>.<suffix>`. Das Label (drei
  Wörter aus `unique-names-generator`, `brave-teal-otter`: Adjektiv, Farbe, Tier, rund
  22 Millionen Kombinationen; geprüft wird trotzdem auf ein DNS-Label) entsteht beim ersten Claim oder `GET /v1/piers` und
  bleibt — Namen und Zertifikate hängen daran. Zufall statt Wave-Name: Namen sind weder
  eindeutig noch fest, und das Label steht für immer in den CT-Logs. Wörter statt
  Buchstaben, weil ein Mensch es liest, tippt und ausspricht. Die Bibliothek gehört nur dem
  Control-Server, nicht dem mit `--compile` gebauten Client. Solange es kein Label
  gibt, lässt die Netzkarte `pier` weg, und der Daemon fragt den Server.
- **`own` ist Punkt 1:** `pier.<eigene-domain>` über den geteilten Pier, Wildcard über den
  DNS-Provider des Waves auf die IP des Piers. Umstellen (Shell oder `/waves/<id>/dns`) nur
  ohne vergebene Namen, `own` nur mit öffentlichem Suffix. Ein Wave, der einen eigenen Pier
  bekommt (`set-pier`), steht danach auf `own`; mit Namen über den geteilten Pier wird das
  verweigert. Die Migration `0027` setzt jeden Wave, der schon einen Pier oder Namen hatte,
  auf `own` — seine Namen stehen schon unter `pier.<suffix>`.
- **DNS:** wer eine Zone schreibt, entscheidet der Name (`underSharedDomain()`): unter der
  Domain des geteilten Piers der Token des Servers, sonst der Provider des Waves. Der Wildcard
  wird **bei jedem Claim** geschrieben (idempotent, so repariert der nächste Claim einen
  gescheiterten), beim Löschen des Waves und beim Zonenwechsel entfernt; `set-shared-pier`
  schreibt alle neu (`sharedPierZones()`), `clear-shared-pier` nimmt alle weg. Freigaben
  zurückziehen lässt den Record stehen: er zeigt auf den Pier, der bleibt.
- **Innen löst der Name trotzdem direkt auf.** Die Zone liegt nicht unter dem Suffix des
  Waves; der Resolver (`packages/dns`, `resolve()`) beantwortet deshalb außerhalb der Zone
  genau die Namen, die als Eintrag in der Netzkarte stehen, und verwirft alles andere dort.
  Der Go-Kern tut das noch nicht — auf dem Telefon leiten die Apps ohnehin nur die Zonen an
  ihn, solche Namen gehen dort über das öffentliche DNS und den Pier.
- **Zertifikate:** Pier-Namen gibt es auch bei Platzhalter-Suffix (`checkNames()`); ein Auftrag
  mit Namen unter der Domain des geteilten Piers geht über den Token des Servers, gemischt mit
  anderen Namen ist er 400.
- **Eine Maschine, ein Wave.** Hält dieselbe `machine_key` schon in einem anderen Wave Namen
  über den geteilten Pier, ist der Claim 409 (Namen hinter dem eigenen Pier eines Waves zählen
  nicht — anderer Pier, andere Adresse): die Pier-Adresse läge sonst auf zwei Interfaces,
  und `overlap.ts` wiese den zweiten Wave ab.
- **Zwei Waves, eine Netzkarte.** Die Version ist zusammengesetzt (`netmapVersionOf()`: Wave +
  Hosting-Wave für ein Gerät mit Namen, Hosting + alle verknüpften Waves für den Pier) und ist
  genau das, was der Heartbeat vergleicht — Änderungen aus der Shell kommen also mit dem
  Herzschlag an. `broadcast()` und `hint()` gehen eine Ebene hinüber; der Hub merkt sich die
  Waves der letzten Pier-Netzkarte (`onSharedPier`), damit auch das Zurückziehen des letzten
  Namens den Pier sofort erreicht.
- **Owner und Admins setzen `pier_allowed`** (`PUT /api/waves/:id/nodes/:nodeId/pier`
  `{ allowed }`, Schalter in `node-list.tsx`, Audit `pier.allow`/`pier.deny`); die Zone
  `PUT /api/waves/:id/pier-zone` `{ mode }` (Audit `pier.zone`), angezeigt auf der
  DNS-Seite (`pier-zone-panel.tsx`), wenn der Wave den geteilten Pier nutzt.
- **Betrieb:** Die Domain gehört auf die **Public Suffix List** und ist nie die des
  Control-Servers — eine App darunter könnte sonst Cookies für `control.<domain>` setzen, und
  alle Namen teilten sich das Let's-Encrypt-Limit einer registrierten Domain. Der Ingress
  leitet alles auf 443 per SNI an `wave-pier` (wie beim eigenen Pier,
  `deployment/pier/base/ingress.example.yaml`). Der Hosting-Wave gehört dem Pier allein.

**Ungeprüft:** wie beim eigenen Pier der Lauf an einem echten Ingress übers Internet und die
Provider gegen die echten APIs; Bandbreite und Quoten sind nicht begrenzt.

## Telefone

Auf iOS und Android läuft vom Bun-Client nichts: kein `Bun.spawn`, also kein
wireguard-go als Sidecar; kein `ip`, `resolvectl` oder `route`, also fällt
`LinkBackend` ersatzlos weg; und die iOS-Tunnel-Extension ist bei rund 50 MB
gedeckelt, was eine JS-Runtime darin ausschließt. Portabel ist allein der
Vertrag. Deshalb ein **gemeinsamer Kern in Go** (`mobile/core`), über
`gomobile bind` als `.xcframework` und `.aar` gebunden, die Oberfläche nativ
(D10). Das Ganze steht in [`mobile/README.md`](mobile/README.md); hier nur, was
man wissen muss, bevor man es anfasst.

**Beide Plattformen erlauben genau einen Tunnel je App.** Das Modell aus
`state.ts` — je Anmeldung ein Interface `waveN` und ein UDP-Port 4164N —
existiert dort nicht. Also:

| Schicht | Auf dem Telefon |
|---|---|
| Control | **N-fach, unverändert** — N Sockets, N Machine-Keys, N gepinnte Signaturschlüssel |
| MagicSock | **eine**, ein öffentlicher UDP-Port; Peers unter `(wave, nodeKey)` |
| WireGuard | **N Devices** über einem TUN, Node-Key je Anmeldung |
| OS-Settings | **eines** — Adressen und Routen als Vereinigung, MTU als Minimum |
| DNS | **ein Resolver** mit Suffix→Wave-Tabelle, ohne eigenen Socket |

**Die Wave heißt hier wie überall sonst: nach ihrem Control-Server** — und eine
weitere am selben Server nach `<url>#<hex>`, genau wie auf dem Desktop (siehe
„Mehrere Waves auf einem Gerät"). Nicht nach der `waveId` aus der Netmap — die
gibt es erst, wenn die erste Netmap da ist, und ein zweiter Name wäre einer,
den man in Übereinstimmung halten müsste.

Was daran festliegt:

- **Der Loopback-Socket je Peer entfällt, und der Endpoint *ist* der Peer.**
  wireguard-go nimmt als Bibliothek eine `conn.Bind` entgegen; die MagicSock
  *ist* dann der Bind, und jede Wave bekommt eine Sicht darauf, die nur ihre
  Pakete liefert. `bindLoopback()` existiert auf dem Desktop nur, weil Bun keine
  `conn.Bind` anbieten kann. In der UAPI steht deshalb `endpoint=wave://<nodeKey>`
  — die Zusicherung „ein Pfadwechsel fasst die WireGuard-Konfiguration nie an"
  wird damit stärker statt schwächer, weil dort gar keine Adresse mehr steht,
  die man ändern könnte.
- **Schlüssel dürfen sich so wenig überschneiden wie Adressen.** Disco-Pakete
  tragen den Absenderschlüssel im Klartext, und auf einem gemeinsamen Socket
  schlägt die Zuordnung über *alle* Waves hinweg nach — anders geht es nicht,
  denn vor der Zuordnung weiß niemand, zu welcher Wave ein Paket gehört. Ein
  bösartiger Control-Server könnte sonst einen Peer mit dem Disco-Key einer
  fremden Wave ankündigen und sich in deren Nachschlagen hängen. `waveoverlap`
  lehnt die zweite Wave deshalb ab und nennt beide, genau wie bei Adressen.
- **Erst die Vereinigung, dann anwenden.** `setTunnelNetworkSettings` ist atomar
  und kennt kein Teilversagen, also wird die Overlap-Prüfung von der
  Vorsichtsmaßnahme zur **Vorbedingung**. Und weil erneutes Anwenden den Tunnel
  kurz unterbricht, geht eine Netmap, die nichts geändert hat, gar nicht erst an
  die Plattform: `wavesettings.Union()` sortiert und dedupliziert, damit eine
  umsortierte Netmap nicht wie eine Änderung aussieht, und `Equal()` entscheidet.
- **Der Netzwechsel ist der Normalfall, nicht die Ausnahme.** WLAN→LTE löst
  sofort Rebind, Neusammeln der Kandidaten und `publishEndpoints` aus
  (`NWPathMonitor`, `ConnectivityManager.NetworkCallback` → `Core.NetworkChanged`).
  Auf dem Desktop greift der Rebind-Timer erst, wenn Peers unerreichbar sind;
  hier wäre das der Unterschied zwischen einer Pause, die niemand bemerkt, und
  zehn Sekunden ohne alles.
- **Aufwachen ist kein Netzwechsel.** iOS ruft `wake()` weit öfter als jemand
  das Netz wechselt, und solange es `NetworkChanged` hieß, kostete jedes
  Aufwachen einen neuen Port, je Wave einen TLS-Aufbau für Control und Relay
  und — weil der Port neu war — eine Netzkarte an den ganzen Wave, auf die alle
  zurückpunchten. `Core.Woke()` fragt stattdessen STUN (veröffentlicht nur bei
  Änderung) und klopft bei jeder Verbindung an (`Check()`: ein Ping bzw. ein
  Echo, neu verbunden wird nur, was in fünf Sekunden nichts sagt). Einen
  echten Wechsel meldet der Pfad-Monitor ohnehin selbst.
  **Und gefragt wird höchstens einmal pro Minute** (`wakeQuiet`). Die
  Antworten auf die Fragen kommen erst an, wenn iOS das Telefon schon wieder
  schlafen gelegt hat; das ankommende Paket weckt es, und das ist das nächste
  `wake()`. So weckte sich der Tunnel selbst, alle fünf bis sechs Sekunden,
  Tag und Nacht: am 10./11.10.2026 waren es 10 244 Wake-ups in 33 Stunden. Die
  Frist läuft an der **Wanduhr** (`wallNow()`), denn Gos monotone Uhr steht
  unter Darwin still, solange das Gerät schläft — eine Nacht sähe sonst aus
  wie ein paar Sekunden. Geloggt wird nur noch das Prüfen, mit der Zahl der
  übergangenen Wake-ups davor, nicht jedes `wake()`.
- **Gesendet wird nur, wenn jemand etwas zu sagen hat — der Akku.** Auf
  Mobilfunk hält jedes Paket das Funkmodul noch Sekunden danach im
  Hochleistungszustand; wer alle drei Sekunden sendet, lässt es nie schlafen.
  Genau das tat der Kern: jeder Pfad jedes Peers alle 3 s geprobt, ob Verkehr
  floss oder nicht, dazu WireGuard-Keepalive alle 25 s je Peer. Deshalb zwei
  Regeln, zuerst im Go-Kern, seit dem 09.10.2026 auch auf dem Desktop
  (`ACTIVE_TIMEOUT_MS` in `@wave/magicsock`, `KEEPALIVE_SECONDS` in
  `reconcile.ts`):
  - **Geprobt wird nur ein aktiver Peer** — einer, dem WireGuard in den letzten
    45 s etwas geschickt hat (`activeTimeout` in `wavemagic`). Das erste Paket
    nach einer Pause startet die Schnellphase wie bei einem neuen Peer, bis
    dahin geht es an den zuletzt bekannten Pfad oder wird gesprüht — der
    Desktop verwirft den alten Pfad dabei sofort und sprüht, Relay
    eingeschlossen. Gezählt wird nur, was *wir* senden: Pongs auf fremde Pings
    und die Keepalives eines älteren Clients hielten das Gerät sonst für immer
    wach. Ein Punch-Hinweis für einen ruhenden Peer nimmt nur die Kandidaten
    mit. Der Status sagt dafür `via: "idle"`, Apps, CLI und Tray zeigen
    „ruht"/„idle" statt eines alten Pfads mit alter RTT.
  - **`persistent_keepalive_interval=0`**, ausdrücklich geschrieben — ein Set
    ändert nur, was es nennt, ein laufendes Device behielte sonst die 25.
  Auf dem Desktop musste dazu der Port-Wechsel lernen, ruhende Peers nicht
  mitzuzählen (`needsRebind()`): einer, den niemand probt, hat nie einen Pfad,
  und ein Rebind veröffentlicht neue Kandidaten, schiebt dem ganzen Wave eine
  Netzkarte und weckt damit jedes Telefon darin. Ein gerade aufgewachter Peer
  ist für die Gnadenfrist wieder ein Neuling.
  Ohne Keepalive hält niemand mehr NAT-Zustand auf ruhenden Pfaden — das ist
  Absicht: das erste Paket erreicht die Gegenseite notfalls über das Relay,
  ihre Antwort macht sie aktiv, und dann punchen beide Seiten. **Das Relay ist
  damit auch der Weckruf**: ohne Relay in der Netzkarte erreicht das erste
  Paket einen ruhenden Peer hinter NAT nie, und zwei solche Geräte finden keinen
  direkten Pfad — `nat-traversal.sh` läuft deshalb mit Relays und prüft, dass
  am Ende der direkte Pfad gewinnt. Ein Wave ohne `WAVE_RELAYS` ist damit nur
  noch im LAN brauchbar. Was bleibt, sind
  ältere Clients, bis sie aktualisiert sind, und der Herzschlag zum Relay
  (15 s, je Gerät an das Relay, nicht an Peers).
- **Die Android-App folgt der iOS-App**, in Verhalten, Texten und Gestalt
  (`mobile/README.md`). Drei Fallen, alle am 11.10.2026 im Emulator gefunden:
  der Deskriptor geht mit `detachFd()` an den Kern, sonst schließen ihn zwei
  und fdsan beendet die App an der ersten Netzkarte; ohne Wave bekommt der
  Tunnel den Platzhalter, sonst nimmt das Verlassen des letzten Waves dem
  Telefon das DNS; und der erste `onAvailable` ist kein Netzwechsel, sonst
  wechselt jeder Start den Port.
- **Android tauscht bei jedem `establish()` den Deskriptor**, iOS behält seinen
  Packet Flow. `VpnService.Builder` gibt einen neuen zurück und schließt den
  alten — ein Kern, der noch den ersten liest, sieht einen Tunnel, der einfach
  still wird. Deshalb `Core.ReplaceTunnel()` und `Multiplexer.ReplaceLink()`:
  die Waves, ihre Devices und ihre Warteschlangen überleben, nur der Deskriptor
  darunter wechselt. Das ist der einzige Punkt, an dem die beiden Plattformen
  wirklich auseinanderlaufen.
- **Der Resolver hat keinen Socket und rechnet seine Prüfsummen selbst.** Die
  Anfrage kommt als Paket auf dem Tunnel an, der Demultiplexer erkennt die
  Adresse und schreibt die Antwort als IP-Paket zurück. Also tut diese Schicht,
  was sonst der Kernel täte — und über IPv6 ist die UDP-Prüfsumme **nicht
  optional**.
- **Die Resolver-Adresse ist geroutet und niemandem zugewiesen.** Darauf steht
  das Ganze: ein Paket an eine Adresse, die das Interface *hält*, liefert der
  Kernel lokal aus — dort lauscht nichts, es kommt ICMP port unreachable
  zurück, und der Tunnel sieht die Anfrage nie. Deshalb **reserviert der Wave
  eine**: die 53. seines Blocks (`RESOLVER_OFFSET` in
  `apps/control/src/net/addressing.ts`), die der Allokator nie an ein Gerät
  vergibt und die `buildNetmap()` in `dns.resolverAddress` mitschickt. Vergeben
  kann sie nur der Server, weil nur er Adressen vergibt.
  - **Das Feld ist optional, nicht vorbelegt.** Ein Wave, der vor der
    Reservierung nummeriert wurde, kann die Adresse längst an einen Knoten
    vergeben haben; dann lässt der Server sie **weg**, statt das DNS aller
    Geräte auf ein Gerät zu zeigen. Und weglassen geht nur ohne `.default()` —
    ein Default erfände das Feld beim Lesen, die kanonische Form wiche von der
    signierten ab, und eine einwandfreie Netmap meldete sich als gefälscht.
    Genau die Regel, die für alles unterhalb von `Netmap` gilt; `resolverAddress`
    und `upstream` hatten sie bis dahin verletzt.
  - **Fehlt die Reservierung, fällt der Kern auf die eigene Adresse zurück** und
    sagt es in einer Logzeile. Über den Tunnel — ein Peer fragt uns —
    funktioniert sie weiter; **dem System angeboten wird sie nie**
    (`wavesettings.Union`). Stand sie neben der reservierten Adresse eines
    anderen Waves in der DNS-Liste, fragte iOS mal die eine, mal die andere,
    und die Namen hinter der eigenen blieben ohne Antwort — auf einem Telefon
    in zwei Waves löste nur der erste auf. Nötig ist sie auch nicht: *ein*
    Resolver beantwortet die Zonen aller Waves, an welche seiner Adressen die
    Anfrage auch ging. Hat kein Wave eine Reservierung, gibt es auf dem Gerät
    gar kein DNS statt einem, das ins Leere läuft.
- **Zwei Waves auf einem Interface brauchen eine Quelladressen-Regel.** Mit
  lauter `/32` gibt es keine, nach der der Kernel wählen könnte: er nimmt die
  erste Adresse des Interfaces, ein Paket in die zweite Wave geht mit der
  Quelladresse der ersten hinaus, und die WireGuard-Gegenseite verwirft es —
  sie steht nicht in ihren `allowedIps`. Der Tunnel sieht auf beiden Seiten oben
  aus und trägt in einer Richtung nichts. Deshalb zwei Dinge: die eigenen
  Adressen bekommen den Präfix, der *ihre* Wave abdeckt (`prefix.go`, abgeleitet
  aus der Netmap, nicht aus D5 angenommen), und jede Route trägt ihre
  Quelladresse mit (`wavesettings.Route`). Das Erste ist alles, was iOS und
  Android können — deren APIs nehmen Adresse und Präfixlänge, aber keine Quelle
  je Route —, das Zweite nutzt Linux. Gemessen mit
  `test/e2e/mobile-core.sh`: ohne beides erreichte das Gerät die erste Wave und
  die zweite nicht.
  **Auf iOS reicht der Präfix nicht.** Am 09.10.2026 auf einem iPhone mit zwei
  Waves: jeder Dienst im ersten Wave ging, `whoami` im zweiten nicht — bis der
  erste pausiert wurde. iOS nimmt für alles, was den Tunnel verlässt, die
  *erste* Adresse des Interfaces, und die Adressen kommen sortiert an
  (`10.160.…` vor `10.64.…`); nach dem Präfix wählt es nicht. Ein Ping von
  außen aufs Telefon ging die ganze Zeit, weil eine Antwort von der
  angepingten Adresse kommt — das Fehlerbild sah nach allem aus außer nach der
  Adresse. Deshalb setzt der Kern sie selbst (`wavetun/source.go`): ein Paket
  in einen Wave, dessen Quelle die Adresse eines *anderen* Waves ist, verlässt
  den Multiplexer mit der eigenen, der Fluss wird gemerkt (Protokoll, Ports
  bzw. Echo-Kennung; 30 Minuten ohne Paket, höchstens 4096), und die Antwort
  bekommt ihr ursprüngliches Ziel zurück. Prüfsummen werden inkrementell
  nachgerechnet (RFC 1624), auch die Pseudo-Header von TCP, UDP und ICMPv6.
  Wer die richtige Adresse schon trägt — unter Linux jedes Paket —, wird nicht
  angefasst; spätere Fragmente und Pakete hinter IPv6-Erweiterungsheadern
  auch nicht, die scheitern so wie vorher. Umgeschrieben wird *vor* dem
  Portfilter, damit der den Fluss unter der Adresse kennt, an die die Antwort
  kommt. `mobile-core.sh` erzwingt den iOS-Fall mit `ping -I` und
  `curl --interface` auf die Adresse des ersten Waves; ohne die Umsetzung
  scheitert genau dieser Schritt.
- **Ein Neustart darf den UDP-Port nicht wechseln.** Er ist das, wohin die Peers
  senden gelernt haben; auf einem frischen Port senden sie 15 Sekunden weiter
  an den alten, bis ihr Pfad verfällt (`PATH_TIMEOUT_MS`) — ein Tunnel, der
  beidseitig oben aussieht und nichts trägt. Deshalb ist `DefaultListenPort`
  dieselbe 41641 wie auf dem Desktop, und nur der Rebind nach einem
  Netzwechsel zieht absichtlich um (dort ist das Wegkommen von einem
  möglicherweise vergifteten Mapping der Zweck).
- **wireguard-go schließt und öffnet eine `conn.Bind` im Normalbetrieb.** Jedes
  `device.Up()`, jedes `Down()` und jedes `BindUpdate` geht durch `Close` und
  dann `Open`. Ein Bind, das `Close` für endgültig nahm, funktionierte genau
  einmal und antwortete danach für den Rest des Prozesses „bind is closed" —
  ein Tunnel, der nie hochkommt, gemeldet als etwas, das wie ein Socket-Fehler
  klingt. Die Warteschlange gehört deshalb der *Sitzung*, nicht dem Bind; nur
  das Verlassen einer Wave schließt ihn für immer (`retire()`).
- **Android setzt DNS geräteweit.** `VpnService.Builder.addDnsServer()` kennt
  kein `matchDomains` wie iOS. Die Invariante „nie den System-Resolver
  übernehmen" ist dort nicht haltbar, und aus dem sonst optionalen Weiterreichen
  an die vorherigen Upstreams wird eine **Pflicht** — sonst bräche jeder Name
  auf dem Telefon, der nicht in einem Wave liegt. `wavedns.Config.SystemWide`
  ist die Stelle, an der das ausgesprochen wird.
- **Unsere eigenen Sockets müssen aus unserem eigenen Tunnel heraus.** Unter
  Android ist das `VpnService.protect`; ohne das liefe der verschlüsselte
  Verkehr in den Tunnel, den er trägt — ein Fehlerbild, das wie ein Peer
  aussieht, der nie antwortet, und die häufigste Art, wie ein `VpnService` still
  kaputtgeht. Der Kern reicht deshalb *jeden* Socket durch
  `Callbacks.ProtectSocket`, auch den des DNS-Weiterleiters.
- **Das Relay ist eine Verbindung *je Wave*, nicht je Gerät.** Es authentifiziert
  und routet nach Disco-Key, und den hat jede Anmeldung für sich. Eine einzige
  Verbindung mit dem Schlüssel einer Wave ließe das Relay ohne Sitzung für alle
  anderen — deren Relay-Verkehr käme nie an, und zwar still. N Verbindungen sind
  der Preis der Schlüsseltrennung, und den zahlt D10 bewusst. Nur STUN ist
  wirklich geräteweit: ein Socket, eine reflexive Adresse.
- **Die Framing-Frage wird gesagt, nicht geraten.** Ein utun-Deskriptor stellt
  jedem Paket vier Byte Adressfamilie voran, Androids nicht. Falsch geraten
  ergibt das einen Tunnel, in dem nie etwas geparst wird — deshalb ist es ein
  Parameter von `Core.Start()`.

**Der Vertrag wird gegen die TypeScript-Seite geprüft, nicht behauptet.**
`mobile/fixtures` erzeugt mit dem Code, der produktiv läuft, kanonisches JSON,
eine signierte Netmap, versiegelte Disco-Pakete, eine STUN-Antwort aus unserem
eigenen Server und DNS-Antworten; die Go-Tests lesen sie. Eine kanonische
Kodierung, die sich in einem Zeichen unterscheidet, ist eine Signatur, die nicht
verifiziert — und auf dem Telefon liest sich das als „netmap signature does not
verify": wie ein Angriff, obwohl es ein Tippfehler ist. Wer an `canonicalJson`,
an WaveSig, am Disco-Format oder am DNS-Codec etwas ändert, ändert **beide**
Seiten und erzeugt die Fixtures neu.

**In Go ist der Fehler, der `services` zweimal umgeworfen hat, strukturell
ausgeschlossen.** Die kanonische Form wird auf den Bytes gebildet, die ankamen,
und erst danach wird gelesen: was nicht gelesen wird, kann nicht verlorengehen,
und was nicht erfunden wird, kann nicht hinzukommen. Für die TypeScript-Seite
bleibt die Regel wie sie ist (`looseObject`, kein `.default()`) — dort gibt es
diese Möglichkeit nicht.

**Geprüft ist der Kern, nicht das Telefon.** `go test -race` deckt den
Demultiplexer, die Pfadwahl (dieselben Konstanten und dieselbe Messreihe wie auf
dem Desktop), den Resolver, die Vereinigung samt Diff, die Kollisionsprüfung, die
Anmeldung gegen einen Server, der die Signatur so prüft wie der echte, und zwei
echte Sockets ab, die über Loopback einen direkten Pfad finden.

Darüber stehen zwei E2E-Skripte, beide mit dem gewöhnlichen Bun-Client als
Gegenstelle — also zugleich Tests über die Implementierungsgrenze:

- **`test/e2e/mobile-core.sh`**: der Kern an einem echten TUN, mit zwei
  Control-Servern. Ein Interface trägt beide Waves, es gibt kein `wave1`, ein
  öffentlicher UDP-Port für beide, ein Peer in jeder Wave ist erreichbar, der
  Resolver antwortet ohne Socket für *beide* Zonen und schweigt für alles
  andere, seine Adresse ist geroutet und keinem zugewiesen, und ein Neustart
  kommt mit denselben Adressen und demselben Port zurück, ohne dass jemand
  etwas neu freigeben muss.
- **`test/e2e/mobile-nat.sh`** (und `--symmetric`): derselbe Kern hinter einem
  NAT. Ohne Flag punchen die beiden Implementierungen einen direkten Pfad
  gegeneinander; mit `--symmetric` kann Punching prinzipiell nicht gelingen und
  der Verkehr läuft über das Relay, was am Zähler des Relays nachgesehen wird.
  Damit ist das Abnahmekriterium von M10 — „zwei Waves, direkter Pfad und
  Relay-Fallback" — vollständig abgedeckt.

**Vier Fehler sind dort aufgefallen und keiner an einem Unit-Test:** der Bind,
der nur einmal funktionierte; der Neustart, der den UDP-Port wechselte; die
fehlende Quelladresse; und eine nil-Map, die jede Wave mit Relay zum Absturz
brachte — Letztere erst, als es zum ersten Mal ein Relay gab.

Nur den Weg *durch die Plattform* deckt auch das nicht ab. Beide Apps bauen
(iOS mit Xcode aus `mobile/ios/project.yml`, Android mit dem Gradle-Wrapper)
und starten im Simulator bzw. Emulator — der Tunnel selbst läuft dort nicht,
`NEPacketTunnelProvider` gibt es im Simulator gar nicht. Der erste Lauf auf
echter Hardware ist der über TestFlight und den internen Test in Google Play.

**TestFlight-Builds entstehen per Knopfdruck** (`.github/workflows/testflight.yml`,
nur `workflow_dispatch`): Go-Kern, `xcodegen`, Archiv, Signatur und Upload
über dasselbe `mobile/ios/upload.sh` wie am Mac. Drei Dinge daran:

- **Erst nach allen Tests.** Drei Jobs halten den Upload auf: Unit-Tests
  und Go-Kern, die End-to-End-Tests des Telefon-Kerns (darunter
  `mobile-lifecycle.sh`, das im Release-Job nicht läuft) und die iOS-Tests im
  Simulator. Genau dort fiel auf, dass ein beitretendes Gerät die Desktops
  ihren Port wechseln ließ.
- **Nie durch einen Push.** Ein Build geht an alle internen Tester; das ist
  eine Entscheidung wie ein Release, keine Nebenwirkung eines Commits.
  `upload: false` baut und signiert nur.
- **Die Build-Nummer fragt App Store Connect** (`mobile/ios/next-build-number.mjs`:
  die höchste vorhandene plus eins). Ein eigener Zähler wie die Run-Nummer
  kollidierte mit dem ersten Upload von Hand, und App Store Connect lehnt eine
  Nummer ab, die es für diese Version schon kennt. `concurrency` verhindert
  zwei Läufe gleichzeitig.
- **Kein Apple-Geheimnis in GitHub.** Die Schlüssel kommen über das
  1Password-Dienstkonto des Release-Jobs aus dem Tresor „wave-mesh CI“
  (Eintrag „Apple Distribution iOS“ und „Apple Notarization“).

**Die Store-Identität steht und ändert sich nie mehr:** Bundle-Id und
`applicationId` `org.wavemesh.app`, Extension `org.wavemesh.app.tunnel`,
App-Gruppe `group.org.wavemesh.app`, Team `L6R92A4Y7C` (Moellenbeck-Digital
UG). Für iOS stehen sie zusätzlich in `Shared/Identifiers.swift`. Anmelden startet auf iOS
den Tunnel selbst: der Kern läuft in der Extension, und solange die nicht
läuft, gibt es niemanden, den die App fragen könnte. Was Tunnel und App tun,
landet in einem geteilten Protokoll (`Shared/WaveLog.swift`), das die App
anzeigt und teilen kann — auf einem Telefon die einzige Stelle, an der man
sieht, warum ein Name nicht aufgelöst wurde. Deshalb schreibt der Kern nach
jedem Anwenden eine Zeile **pro Wave** (Zone, eigene Adresse, Resolver,
Geräte, Dienste) — die Zeile der Plattform listet alle Adressen und Routen
gemischt, und welche zu welchem Wave gehört, war daraus schon einmal falsch
gelesen —, und der Resolver sagt, wenn ein Name gefragt wurde, den die
Netzkarte nicht hat (je Name einmal pro Minute, höchstens 20 Zeilen pro
Minute; Rückwärtsanfragen nicht). Verbinden schaltet „On Demand"
ein, damit der Tunnel nach Neustart und Netzwechsel von selbst wiederkommt;
Trennen schaltet es aus, sonst holte iOS ihn sofort zurück. Ein Wave lässt sich
pausieren, ohne ihn zu verlassen (`SetEnabled`, gespeichert als `autoStart`),
und der Status listet Waves in der Reihenfolge, in der sie dazukamen — nicht in
der zufälligen einer Go-Map. iOS hat nur einen VPN-Platz: die Konfiguration wird beim ersten Start
*nicht* aktiviert (sonst nähme schon das Öffnen der App Tailscale den Platz),
und bevor die App einen fremden VPN verdrängt, fragt sie — erkannt daran, dass
iOS unsere Konfiguration deaktiviert hat, nachdem sie schon einmal lief. Die
Proxy-Einstellungen taugen dafür nicht: das System hat auf jedem iPhone eigene
`utun`-Schnittstellen. Die Freigabeseite öffnet sich in der Anmelde-Sitzung des
Systems (`ASWebAuthenticationSession`), die Safaris Anmeldung teilt — wer im
Control-Server angemeldet ist, muss nicht jedes Mal Passwort und zweiten Faktor
eingeben. Beide Apps
zeigen vor der ersten Verbindung einmal, was mit Daten geschieht (App-Review
5.4, Play-Richtlinie zu `VpnService`); ändert sich die Aussage, bekommt der
Schlüssel `disclosureAccepted.v1` eine neue Nummer.

## Invarianten, die leicht kaputtgehen

- **Die Einstellungen des Telefons haben einen Vertrag, und der ist eine
  Datei.** `wavesettings.Settings` ist die eine Struktur, die als JSON nach
  Swift und Kotlin geht, und beide lesen sie von Hand. Als die Routen zu
  Objekten mit Quelladresse wurden, lasen beide Apps weiter Strings — iOS warf
  beim Dekodieren, und kein Telefon bekam je Adressen, Routen oder DNS; die
  Anmeldung klappte trotzdem, was den Fehler verdeckte. Seitdem schreibt
  `go test ./wavesettings` die Form nach `testdata/settings.json` (neu mit
  `-update`), und der iOS-Test `WaveTunnelTests` dekodiert genau diese Datei.
  Ändert sich die Form, schlägt erst Go fehl; dann Swift und Kotlin anpassen.
  Dasselbe gilt für den Status, den die App jede Sekunde dekodiert:
  `go test ./waveengine` schreibt `testdata/status.json`, `StatusTests` liest es.
- **Das Telefon darf nie mehr verlieren als die Waves.** Drei Wege, auf denen
  ein VPN das ganze Netz eines Telefons nimmt, sind zugesperrt: (1) Die
  Extension meldet sich gestartet, *bevor* der Kern einen Control-Server fragt
  — mit On-Demand hält iOS sonst allen Verkehr an, solange der Tunnel
  „verbindet". Anfragen der App warten auf `ready`, ein Abbruch nie. (2) DNS
  nur mit `matchDomains`: ohne sie würde unser Resolver der des ganzen
  Telefons und beantwortet doch nur Wave-Namen; `Union` bietet einem Wave ohne
  Namen keinen Resolver an, und die App setzt ohne Domains gar kein DNS.
  (3) Keine Route und kein Adresspräfix breiter als /8 (IPv6 /16) — so etwas
  zöge allen Verkehr in den Tunnel und ist immer eine kaputte Netzkarte; die
  App verwirft es und schreibt es ins Protokoll. Jeder Weg hat einen Test in
  `TunnelSafetyTests` bzw. `wavesettings`.
- **`e.mu` im mobilen Kern ist nicht wiederholbar.** Eine Methode, die `e.mu`
  nimmt, darf nicht aufgerufen werden, während `e.mu` gehalten wird — sonst
  steht der Kern für immer. Genau so hingen in Build 4 jede Anmeldung nach der
  Freigabe und jeder spätere Start (`bringUp` fragte unter der Sperre nach
  `hostname()`). `TestNoMethodThatLocksIsCalledWhileTheLockIsHeld` liest den
  Quelltext und schlägt bei so einem Aufruf an; Werte, die eine sperrende
  Methode liefert, vor dem `Lock` holen.
- **Ein Wave, der nicht hochkommt, hält den Tunnel nicht auf.** `Engine.Start`
  protokolliert ihn und startet die anderen; früher gab es den Fehler zurück,
  und iOS startete den Tunnel dann gar nicht mehr. Dazu gehört: eine erste
  Anmeldung, die nie bestätigt wurde (Seite geschlossen, abgebrochen, nach 15
  Minuten abgelaufen), vergisst ihr Enrolment wieder — sonst käme es bei jedem
  Start als Wave zurück, der nie hochkommen kann.
- **Eine Live-Ansicht nur auf einem Terminal.** `wave up` und `wave status`
  bleiben offen und zeichnen im Sekundentakt neu — ein Pfad, eine RTT und ein
  Handshake-Alter sagen erst etwas, wenn man sie sich bewegen sieht. Am Rohr
  darf das nie passieren: die E2E-Skripte lesen `wave status` in `$(...)` und
  in `| grep -q`, und eine Ansicht, die auf Ctrl-C wartet, hängt sie auf.
  `shouldWatch()` in `render.ts` entscheidet das an einer Stelle, `--once`
  erzwingt den einen Stand auch auf dem Terminal. Zwei Dinge hängen daran:
  - **Die Fußzeile sagt, was Ctrl-C wirklich tut.** Getrennt wird nur dort, wo
    der Tunnel in diesem Prozess läuft (`runHere`); hält ihn der Daemon, hört
    bloß die Anzeige auf. Deshalb nimmt `renderStatus()` den Hinweis als
    Argument, und ein einzeln gedruckter Stand bekommt gar keinen.
  - **Watch und Befehle haben getrennte Sockets.** `DaemonClient.watch()`
    öffnet selbst eine zweite Verbindung; ein Push kann dadurch nie eine
    Befehlsantwort ersetzen. Befehle derselben Verbindung laufen nacheinander.
    Nach einem Timeout wird die Verbindung geschlossen, damit eine verspätete
    Antwort nicht die nächste Anfrage beantwortet. Lange UI-Aktionen nutzen
    eigene Befehlsverbindungen und halten die Statusabfrage nicht auf.
- **Nicht punchen, bevor die eigenen Kandidaten veröffentlicht sind.** Sonst
  trifft das erste Paket das fremde NAT als unaufgeforderter Fluss; Linux legt
  dafür einen Conntrack-Eintrag an, der genau das Tupel belegt, das die
  Gegenseite für ihre Portbeibehaltung braucht. Startsignal ist die eigene
  Netmap mit den eigenen Kandidaten — sie erreicht beide Seiten im selben
  Broadcast.
- **Ein laufender Tunnel ist kein Riegel gegen einen zweiten Versuch.**
  `upOne()` im Daemon sichert gegen `runtime.starting`, nicht bloß gegen
  `runtime.tunnel` — das wird erst gesetzt, wenn `bringUp()` zurückkommt, und
  dazwischen wartet die Anmeldung auf einen Menschen im Browser. In diesem
  Fenster kamen sonst zwei Aufrufe durch (etwa `wave login` neben dem `up()`,
  das der Dienst beim Start selbst auslöst), bauten zwei Tunnel, und der
  Verlierer überschrieb mit seinem „timed out waiting for approval" den
  Zustand des Gewinners: ein Wave, der als `failed` gemeldet wird, während sein
  Interface Verkehr trägt. Am 15.09.2026 genau so beobachtet.
- **Der erste Connect wartet, er bricht nicht ab.** Registrierung und
  Approval-Polling (`enrol()` in `engine.ts`, `enrol()` und
  `refreshRegistration()` im Go-Kern) wiederholen bei einem Verbindungsfehler
  mit Backoff 500 ms bis 30 s, bis es klappt oder jemand abbricht. **Eine
  Regel, zweimal geschrieben** (`apps/client/src/retry.ts`,
  `mobile/core/wavecontrol/retry.go`): wiederholt wird bei Verbindung
  verweigert/zurückgesetzt, Timeout, Netz oder Host nicht erreichbar, HTTP
  502/503/504. Sofort gemeldet wird alles andere — andere HTTP-Antworten,
  `expired`, ein anderer Netmap-Schlüssel als gepinnt, eine ungültige Signatur
  und jeder x509-Fehler: das sind falsche Adresse, Ablehnung oder
  Sicherheitsfehler, und ein Retry versteckte sie hinter einem Warten ohne
  Ende. Ein Namensfehler (`no such host`) wird nur bei einer Enrolment
  wiederholt, die dort schon einmal freigegeben war (`netmapPublicKey` gesetzt):
  bei einem Login, den ein Mensch eben getippt hat, ist es meist ein Tippfehler.
  Wer die Regel ändert, ändert beide Seiten.
  Abgebrochen wird über ein `AbortSignal` (Daemon: `down`/`stop`, CLI: Ctrl-C)
  bzw. den Context (`Core.CancelLogin`) — ein Retry ohne Abbruch hielte einen
  Timer am Leben, den niemand mehr sieht. Die 15 Minuten des Approvals laufen
  dabei weiter; ein Verbindungsfehler setzt sie nicht zurück. Im Daemon bleibt
  der Zustand `starting` (nicht `failed`), `message` trägt den englischen
  Satz, `notice` (`waiting-for-control`) denselben als Code; `up()` wartet
  nicht hinter einem Server, der nicht antwortet, auf den nächsten Wave.
- **Der Startversatz muss unter der RTT zum Peer bleiben.** Deshalb steht der
  Punch-Aufruf in `Tunnel.apply()` vor der WireGuard- und Routen-Arbeit.
- **Keine langsame Arbeit im Nachrichtenpfad der Control-WebSocket.** STUN dort
  zu tun hat schon einmal die Netmap eines Peers um 1,5 s verzögert.
- **Kein bestätigter Pfad heißt nicht, dass nichts fließt.** Ohne `best`
  sprüht `onWireguardPacket()` jedes Paket an alle bekannten Kandidaten — das
  trägt, es ist nur verschwenderisch und ungemessen. Die Anzeige nennt das
  deshalb `no fixed path` und nicht `connecting…`; Letzteres behauptet, der
  Tunnel sei unten, während ein Ping darüber in 16 ms antwortet. Unterschieden
  wird am WireGuard-Handshake (`pathKind()` in `@wave/ipc`): frisch heißt, es
  kommt etwas durch, alt heißt, wir wissen nichts.
- **Kandidaten verfallen, auf beiden Seiten.** Hinter einem NAT, das jedem
  Ziel einen neuen Port gibt (k3s-SNAT, Handy-Hotspot), meldet jede STUN-Runde
  eine Adresse, unter der uns nie wieder jemand erreicht. Die Liste wuchs nur:
  der Connector stand nach 47 Stunden bei 2670 Kandidaten, jeder Peer probte
  jeden davon viermal pro Sekunde auf je einem neuen Ziel-Port — jedes ein
  NAT-Eintrag auf dem Router *vor dem Prober*, und am 28.09.2026 lief genau so
  ein Heimrouter voll. Deshalb drei Schranken: eigene Adressen verfallen nach
  `REFLEXIVE_TTL_MS` (höchstens `MAX_REFLEXIVE`), `setPeers()` vergisst
  zurückgezogene Pfade, sofern sie nicht gerade antworten, und der Server
  hält je Art höchstens acht (`boundCandidates()`, beim Speichern *und* beim
  Bauen der Netzkarte — Letzteres für Zeilen und Clients von davor). Der
  Go-Kern tut dasselbe.
  **Ein einmal gesehener Port wartet, solange auf seiner IP ein anderer
  steht** (`currentReflexive()`/`CurrentReflexive()`), bis eine zweite Runde
  ihn bestätigt. Die Schranken oben begrenzten die Liste, aber sie drehte sich
  weiter: hinter dem SNAT des k3s-Pods brachte jede STUN-Runde einen neuen
  Port, die Liste war jede Minute eine andere, und jede Änderung ist eine
  Netzkarte für den ganzen Wave. Am 11.10.2026 waren das 60 von 68
  Netzkarten in einer Stunde, über 24 000 in zwanzig Tagen — jede weckte jedes
  Telefon im Wave, für Ports, die nie jemand erreicht hat. Ein NAT, das seine
  Zuordnung hält, bestätigt den Port eine Minute später; eine erste Adresse
  steht allein und geht sofort hinaus. „Allein", nicht „zuerst": sonst rückte
  beim Ablaufen des ältesten Ports der nächstälteste nach, und die Liste drehte
  sich wieder.
  **Bestätigt heißt: über mindestens 30 s gesehen** (`REFLEXIVE_CONFIRM_MS`/
  `ReflexiveConfirm`), nicht zweimal gemeldet. Auch das Pong eines Peers
  meldet unsere Adresse, und die Pongs einer Prüfrunde kommen in derselben
  Sekunde. Gezählt bestätigten sie einen Port sofort: ein iPhone auf
  Mobilfunk, dessen CGNAT-Zuordnung nach jedem Schlaf weg ist, veröffentlichte
  so bei fast jedem Aufwachen einen neuen — 73-mal in 18 Stunden am
  12.10.2026, jedes Mal eine Netzkarte für den Wave.
  **Und der Takt läuft ab dem letzten Ping, nicht ab dem letzten Pong**
  (`probeDue()`/`ProbeDue()`). Ab dem Pong gerechnet war ein Kandidat, der nie
  antwortet, bei *jedem* Tick fällig — viermal pro Sekunde, für immer, auch
  nach der Schnellphase. Am 30.09.2026 waren das 736 ICMP-Fehler in der Minute
  („socket error(s) ignored"). Die Schranken oben begrenzen, *wie viele*
  Kandidaten es gibt, erst diese, *wie oft* sie gefragt werden: nach den
  ersten fünf Sekunden so oft wie ein lebender Pfad, alle drei.
- **Was ein Fremder oder ein Peer schickt, ist begrenzt** (Prüfung vom
  08.12.2026). Disco-Pakete tragen weder Zähler noch Zeit, ein mitgeschnittenes
  Ping lässt sich also von jeder Quelle wiederholen: ein gelernter Pfad bleibt
  deshalb nur, wenn ein Pong auf *unser* Ping ihn bestätigt (15 s, höchstens 8
  je Peer auf Probe). `call-me-maybe` zählt bis 32 Endpunkte, mehr direkte Pfade
  hat ein Peer nie. Die Adresse, die ein Pong als unsere meldet, gilt erst, wenn
  STUN dieselbe IP nannte oder ein zweiter Peer dieselbe Adresse. Ein Relay,
  dessen Schlüssel der eines Peers oder der eigene ist, wird abgelehnt: Relay
  und Disco teilen sich die Schlüsselableitung, und die Challenge wäre sonst
  ein Orakel für fremde Disco-Pakete. Das Relay selbst begrenzt Handshake-Zeit,
  offene und unangemeldete Sockets sowie Frames und Bytes je Sekunde
  (`WAVE_RELAY_*` in `relay-server.ts`). Der Go-Kern hat diese Schranken noch
  nicht.
- **Was eine Netzkarte auslöst, ist je Gerät gedrosselt**
  (`net/node-changes.ts`): zehn Änderungen je Minute für `endpoints`,
  `capabilities` und `filter`, der Rest wird je Art zusammengefasst und am Ende
  des Fensters angewendet. Der letzte Stand geht nie verloren. Ein Knoten hält
  höchstens drei Steuerverbindungen, ein Frame höchstens 256 KiB.
- **Ein WireGuard- oder Disco-Schlüssel gehört einem Gerät.** Die Registrierung
  antwortet mit 409 `key_in_use`, wenn ein anderes Gerät dieses Servers ihn hält
  (`keyHeldByAnother()` in `routes/machine.ts`); einen Unique-Index gibt es
  nicht, zwei gleichzeitige Registrierungen können sich also noch überholen.
- **Auch das Relay braucht einen Herzschlag.** Die Steuerverbindung hatte
  einen, das Relay nicht: nach einer halben Stunde Ruhezustand hatte das Relay
  seine Seite längst geschlossen, der Client las seinen Socket weiter als
  offen, ein `close` kam nie, und der Connector — nur über das Relay
  erreichbar — stand auf `connecting…`, während der Status `relay connected`
  zeigte. Der Client schickt deshalb alle 15 s ein Frame an seinen *eigenen*
  Disco-Key; das Relay liefert es nur zurück, wenn es diesen Schlüssel noch zu
  genau diesem Socket routet, und genau das ist die Eigenschaft, auf die es
  ankommt. Kein Protokollwechsel, der Relay-Server kann es schon. Jedes
  eingehende Frame zählt als Lebenszeichen, das Echo selbst geht nie an
  `onPacket`. Der Go-Kern tut dasselbe, und dort zählt es mehr: auf dem
  Telefon ist Schlafen der Normalfall.
- **ICMP-Fehler werden vom *nächsten* `send()` konsumiert.** Ein toter Kandidat
  verschluckt sonst die Sonde eines guten — `sendVia()` wiederholt deshalb einmal.
- `Bun.udpSocket().send()` nimmt **keine Hostnamen**, nur IP-Adressen.
- Fremde Tunnel-Interfaces (die anderer Mesh-VPNs, `wg*`, unter macOS **alle**
  `utun*`) gehören nicht in die Kandidatenliste, sonst baut man Tunnel durch
  Tunnel. Unter macOS heißt auch das eigene Interface `utunN`. Welche Präfixe
  das sind, steht an genau zwei Stellen: `gatherLocalCandidates()` und
  `isTunnelInterface()` im Go-Kern.
- **Unter macOS benennt der Kernel das Interface.** `wave0` ist dort nur ein
  Label: wireguard-go bekommt `utun` und meldet über `WG_TUN_NAME_FILE`, welches
  `utunN` es wurde. Alles, was das Interface anfasst, muss diesen Namen
  benutzen — `resolveInterfaceName()` liefert ihn. Dort läuft wireguard-go
  außerdem im Vordergrund (`-f`), weil nur dann der Prozess, den wir gestartet
  haben, auch der ist, dem das Interface gehört; `wave down` findet ihn über
  `/var/run/wireguard/<utunN>.pid`.
- **Unter macOS ist die eigene Tunnel-Adresse lokal nicht erreichbar.** Ein
  `utun` ist Point-to-Point: Pakete an die eigene wave-Adresse gehen ins
  Interface hinaus statt an den lokalen Socket — schon `ping` auf die eigene
  Adresse läuft ins Leere. Der DNS-Resolver lauscht dort deshalb auf
  `127.0.0.1`; welche Adresse es ist, entscheidet `resolverAddress()` im
  Link-Backend, nicht die Engine.
- Der Kernel kürzt führende Nullen in IPv6-Adressen — Adressvergleiche laufen
  über `canonicalAddress()`.
- **Privilegien bündeln sich im Daemon.** `waved` läuft als root, die CLI redet
  über einen Unix-Socket mit ihm; Zugriff regeln die Dateirechte (root plus eine
  Gruppe), nicht ein Token. Fehlt die Gruppe, bleibt der Socket root-only statt
  auf etwas Großzügigeres zurückzufallen. Die CLI arbeitet ohne Daemon weiterhin
  selbst — das hält die E2E-Tests einfach und ist der Notnagel.
- **Eine Netzkarte bekommt nur Wave-Adressen und Wave-Namen** (`confine.ts`,
  vor allem anderen in `Tunnel.apply()`). Die Signatur hilft hier nicht: der
  Server, der signiert, ist der, der es nicht können darf. Peer-Adressen *und*
  die eigenen müssen einzelne Adressen aus privatem Raum sein (RFC 1918,
  100.64/10, `fc00::/7`) und dürfen in keinem Netz liegen, an dem die Maschine
  hängt (`localNetworks()`: ohne Tunnel-Interfaces, nur Masken von /16 bis /31
  bzw. /48 bis /127 — ein flaches 10/8 im Büro kostete sonst jeden Peer und ist
  damit nicht geschützt). `1.1.1.1/32` und die Adresse des Routers wären sonst
  Host-Routen zu einem Peer, den der Server nennt. Ein delegiertes DNS-Suffix
  (`dns.routes`) muss in der Zone des Waves liegen; der Server sendet heute
  keines. Und der Resolver beantwortet nur Namen der Zone bzw. genau ein Label
  unter `Netmap.pier.zone`, und nur mit Adressen, die in der Netzkarte einem
  Peer oder dem Gerät selbst gehören (`waveRecords()`). Der Name eines Peers
  aus einem anderen Wave (der geteilte Pier) bekommt keinen Record. Der Go-Kern
  prüft davon nur die Präfixbreite (siehe oben).
- **Niemals den System-Resolver übernehmen.** Nur die Zone des Waves und die
  delegierten Suffixe werden umgeleitet (`resolvectl domain`,
  `/etc/resolver/<domain>`); fehlt die Möglichkeit, verweigert der Client die
  DNS-Konfiguration, statt `/etc/resolv.conf` zu überschreiben.
- **Der Resolver beantwortet auch PTR, und die Rückwärtszonen werden zu ihm
  geleitet.** Sonst fragt der System-Resolver „wie heißt 10.77.0.2?" nach
  draußen, wo niemand zuständig ist und niemand das sagt — und alles, was vor
  der Ausgabe einen Namen nachschlägt, wartet. Gemessen am 16.09.2026:
  `ping <name>` hing 8 s ohne eine Zeile, `ping -n <name>` antwortete in 20 ms.
  Die Zonen leitet `reverseZonesFor()` aus den eigenen Adressen ab — je Wave
  ein `/16` und ein `/48` (D5), also für alle Knoten darin dieselben. Innerhalb
  davon ist eine unbekannte Adresse **NXDOMAIN**, nicht Schweigen; außerhalb
  gehört die Frage uns nicht und wird verworfen.
- **Die eigene Zone ist Search-Domain, die delegierten Suffixe sind es nicht.**
  Unter Linux steht die Wave-Zone deshalb *ohne* `~` in `resolvectl domain`, die
  delegierten mit — erst das lässt `ping laptop` auf
  `laptop.rl.wave.internal` laufen. Eine Search-Domain wird nur an
  unqualifizierte Namen angehängt, ein fremdes Suffix dort würde aber die
  Auflösung nackter Namen außerhalb des Waves verändern. macOS kann das nicht:
  `/etc/resolver` leitet nur Namen um, die das Suffix schon tragen;
  Search-Domains stehen dort in der Konfiguration des Netzwerkdienstes und
  gehören dem Nutzer. `configureDns()` liefert deshalb `{ routed, searched }`
  statt eines Ja/Nein, und der Client sagt die Lücke ausdrücklich an.
- **Eine Zone, die dem Nutzer gehört, wird nie als Ganzes umgeleitet.** Nur
  `.internal` (`isReservedZone()`) ist reserviert, dort lebt sonst nichts: ganze
  Zone umleiten, Search-Domain, NXDOMAIN für Unbekanntes. Ist die Wave-Domain
  `rolenz-digital.de`, wären Apex und `www` sonst weg. `planDns()` gibt dann
  nur die Namen aus `resolverRecords()` her (Knoten, Dienste, Pier), keine
  Search-Domain — unter Linux ist ein Eintrag ohne `~` zugleich Routing der
  ganzen Domain, und ein nackter `www` würde gegen die fremde Domain gesucht.
  Delegierte `routes` und Rückwärtszonen bleiben ganze Zonen. Je System:
  `~<name>` (resolved), eine Datei je Name in `/etc/resolver`, NRPT-Regel je
  Name **ohne** führenden Punkt (ein FQDN-Namespace meint nur diesen Namen —
  auf einem echten Windows noch nicht nachgemessen). `DnsSettings.names` trägt
  die Einzelnamen, `suffixes` die ganzen Zonen. Der Fingerprint (`dnsFingerprint`)
  enthält die Namensliste, und `configureDns()` ersetzt, statt zu ergänzen:
  resolved überschreibt die Liste, Windows löscht erst alle Regeln mit dem
  Kommentar der Schnittstelle, macOS entfernt Dateien, die auf unseren
  Resolver zeigen und nicht mehr gewollt sind (erkannt am Inhalt, `nameserver`
  plus `port` — so verschwindet auch die Zonendatei einer älteren Version).
  `revertDns()` bekommt von der Engine genau die zuletzt gesetzten Einstellungen.
  Der Resolver kennt die Zonenart über `ResolverConfig.authoritative`: unbekannte
  Namen in einer fremden Zone werden verworfen, nicht mit NXDOMAIN beantwortet —
  ein System, das noch auf einen gerade entfernten Knoten routet, soll
  durchfallen und nicht „gibt es nicht“ zwischenspeichern.
- **Eine Relay-Sitzung gehört ihrem Socket, nicht ihrem Schlüssel.** `clients`
  ist nach Disco-Key indiziert, und `close()` löschte danach — beim
  Neuverbinden mit demselben Schlüssel räumte der zufallende **alte** Socket
  also die gerade registrierte **neue** Sitzung weg. Sichtbar wurde nichts:
  der Knoten blieb verbunden, das Relay verwarf nur jedes Frame an ihn, was
  sich wie ein stummer Peer liest. Genau der WLAN→LTE-Fall, den D10 den
  Normalfall nennt. Jede Verbindung trägt deshalb eine `id`, und gelöscht wird
  nur, wenn der eingetragene Eintrag dieser ist.
- **Der `xml2js`-Override in der Wurzel-`package.json` ist kein Überbleibsel.**
  `dbus-next` verlangt `^0.4.17` und wird seit Jahren nicht gepflegt; in
  `0.4.23` steckt GHSA-776f-qx25-q3cc (Prototype Pollution), und das Tray
  parst damit die Introspection-XML *fremder* Prozesse auf dem Session-Bus.
  `0.6.2` unterscheidet sich davon in genau einer Sache: `parser.js` schreibt
  mit `Object.defineProperty` statt mit `obj[key] = …`, womit `__proto__` als
  Elementname seine Magie verliert. `builder.js` ist Byte für Byte dasselbe,
  und auf echter Introspection-XML sind Parser- und Builder-Ergebnis beider
  Fassungen identisch (nachgemessen am 23.09.2026). Weil JSON keinen Kommentar
  trägt, steht die Begründung hier — wer den Eintrag wegräumt, holt die Lücke
  zurück. Ein `bun test` merkt davon nichts: die Tray-Tests prüfen reine
  Layout-Funktionen und fassen `dbus-next` nie an.
- **Zwei Go-Toolchains gab es einmal zu viel.** Die stdlib des Compilers
  landet in dem `wireguard-go`, das die Release-Archive tragen und das
  Connector-Image ausführt — beides als root beziehungsweise mit `NET_ADMIN`.
  Der Release-Job stand bis zum 23.09.2026 auf Go 1.23, das mit 1.25 aus der
  Unterstützung gefallen war und 45 offene stdlib-Advisories hatte; das
  Connector-Dockerfile auf 1.25 mit 26. Beide folgen jetzt
  `mobile/core/go.mod` wie `verify` und `e2e`. Reproduzierbar macht den Bau
  `-trimpath` und die gepinnte Pseudoversion des Moduls, **nicht** die Nummer
  des Compilers — eine alte Toolchain kauft also nichts und kostet eine
  wachsende Liste.

## Tests

- Unit-Tests gegen **PGlite** (eingebettetes Postgres, dieselben Migrationen),
  deshalb kein Container nötig.
- **`bun test` deckt den Anmeldeweg nicht ab.** Wer `login`, `up` oder den
  Daemon anfasst, muss die E2E-Skripte fahren — sie brauchen kein root und
  laufen in ein paar Minuten. Am 16.09.2026 stand die CI vier Läufe lang rot,
  weil `wave up` nicht mehr beitritt und die Skripte noch darauf bauten; die
  Unit-Tests waren die ganze Zeit grün.
- **Der Go-Kern hat eigene Tests und läuft nicht mit `bun test`.**
  `./mobile/build.sh check` ist die eine Stelle: gofmt, `go vet`, `go test` und
  die Binder-Erzeugung. Letztere ist der Typcheck für die Sprachgrenze — ein
  Parameter, den gomobile nicht tragen kann, fällt dort auf statt später in
  Xcode. Wer an `canonicalJson`, WaveSig, Disco oder dem DNS-Codec etwas ändert,
  fährt es, denn die Go-Tests prüfen genau diese Bytes gegen die
  TypeScript-Seite.
- **Gefahren werden sie auf der Maschine, nicht von einem Roboter.** Seit dem
  22.09.2026 gibt es keinen Workflow mehr, der auf einen Push oder einen Pull
  Request reagiert; die E2E-Skripte laufen im Job `e2e` des Release-Workflows
  und damit erst an einem Tag. Der Job hält Images und Binaries auf
  (`needs: [version, verify, e2e]`), ein Release kann also nicht an ihm vorbei
  — aber er meldet den Bruch eben erst dort, wo eine Version schon vergeben
  ist. Vor dem Commit selbst fahren ist seitdem kein guter Vorsatz mehr,
  sondern die einzige Stelle, an der es vorher auffällt.
- Die NAT-Topologie der E2E-Tests braucht zwei Dinge, ohne die sie falsche
  Ergebnisse liefert: die NAT-Router müssen unaufgeforderten Eingang
  **verwerfen** (ein verworfenes Paket bekommt keinen Conntrack-Eintrag), und
  die Leitungen brauchen **Latenz** — eine Topologie ohne ist unrealistisch
  härter als das echte Internet.

**Plattformen.** Die Steuerverbindung zwischen Daemon und CLI/Tray nutzt
`node:net` statt einer Bun-spezifischen API — dieselbe Aufrufform liefert unter
Windows eine Named Pipe und sonst einen Unix-Socket. Socket-Rechte und die
Gruppenauflösung gibt es nur auf POSIX; unter Windows regelt die ACL der Pipe
den Zugang. Das Tray liegt hinter `TrayBackend`: Linux spricht D-Bus (reines
JavaScript, weil das Tray dort ein Protokoll ist), macOS und Windows bieten nur
C-APIs und gehen deshalb beide über `bun:ffi`. Fehlt ein Backend, sagt das Tray
das und weist darauf hin, dass der Tunnel davon unberührt ist.

**Das Windows-Tray** (`backend-win32.ts`, Bindung in `win32.ts`, Bytes in
`win32-layout.ts`). Vier Fallen, die dort im Code stehen:

- **Das Fenster darf *kein* Message-only-Window sein.** `Shell_NotifyIcon` hat
  keinen Callback, es schickt eine Nachricht — es braucht also ein Fenster, auch
  wenn nie etwas darin gezeichnet wird. Der naheliegende Griff wäre
  `HWND_MESSAGE`; ein solches Fenster kann aber nie in den Vordergrund, und ein
  Popup-Menü eines Fensters, das nicht im Vordergrund ist, schließt beim Klick
  daneben nicht. Also ein gewöhnliches Toplevel, das einfach nie gezeigt wird.
- **`TrackPopupMenu` braucht zwei Krücken.** Ohne `SetForegroundWindow` davor
  bleibt das Menü beim Klick daneben stehen, ohne das `PostMessage` danach
  schließt es beim *ersten* solchen Klick nicht. Beides sind dokumentierte
  Eigenheiten ohne Alternative. Das Menü läuft dabei in einer eigenen Schleife,
  der Socket ist so lange unbedient — dieselbe Pause wie bei AppKit, und
  ebenso harmlos, weil der Daemon den Tunnel hält.
- **`CreateIconIndirect` kopiert seine beiden Bitmaps.** Wer sie danach nicht
  löscht, verliert bei jedem Farbwechsel zwei GDI-Objekte, und ein Prozess
  bekommt nur zehntausend davon. Das alte `HICON` wird erst *nach* dem
  `NIM_MODIFY` freigegeben, weil die Shell bis dahin noch das alte zeigt.
- **Das Icon ist ARGB, Windows will BGRA.** `iconPixmap()` zeichnet in der
  Reihenfolge, die StatusNotifierItem verlangt; `bgraFromPixmap()` dreht sie,
  und das ist die einzige Stelle, an der das passiert. Dazu eine 1-Bit-Maske
  aus denselben Alphawerten: ob ein 32-Bit-Farbbitmap sein Alpha ins Icon
  rettet, hängt an der Windows-Version, die Maske nicht — mit beiden ist das
  Icon schlimmstenfalls ein hartkantiger Kreis und nie ein Quadrat. Deren
  Zeilen sind auf zwei Byte aufgefüllt; falsch gerechnet zieht sich die Maske
  diagonal übers Icon.

Und `TPM_RETURNCMD` meldet die gewählte Id oder **0 für „abgebrochen"** — das
geht nur auf, weil kein Menüeintrag die Id 0 trägt (`Ids` in `view.ts` beginnt
bei 1). Ein Test hält das fest, damit es beim nächsten Eintrag nicht kippt.

**macOS: ein dauerhaftes Hauptfenster, ein kompaktes Statusmenü (29.11.2026).**
`management-macos.ts` ist der einzige im Mac-Tray instanziierte Fenster-Host.
Das Icon öffnet mit beiden Maustasten das Statusmenü: Wave-Verbindungen,
„Wave Mesh öffnen…“, Einstellungen und Beenden. Es enthält keine zweite
Geräteliste. Linux und Windows verwenden weiterhin die bisherige Tray-Karte.
Die folgenden Kartenregeln beschreiben diese Hosts und den weiter vorhandenen
Mac-Kartenrenderer; sie verlangen nicht, ihn zusätzlich zum Hauptfenster zu öffnen.

Im Hauptfenster führt die Sidebar zu Geräte, Dienste, Diagnose und Einstellungen;
unter „Freigaben dieses Macs“ (öffnet den ersten Unterpunkt, wird nie markiert) stehen
„Im Wave“, „Öffentlich über Pier“ und „Zertifikate“ (`navigationEntries()` in
`management.ts`, auf allen drei Desktops). Geräte und Dienste sind zwei Seiten mit je eigener Suche;
die Verbindungsdetails gehören zu der, von der aus sie geöffnet wurden. Der Beitritt ist eine Aktion;
Verlassen und Browserverwaltung stehen unter Verbindungsdetails. Einstellungen
sind geräteweit und blenden die Wave-Auswahl aus. Dienste zeigen die vom Daemon
fertig gelieferten URLs mit Öffnen/Kopieren; die Geräteansicht klappt Dienste
auf. Suche filtert lokal. Der Pfad beschreibt den Tunnel, keine HTTP-Gesundheit.

Freigaben und Zertifikate zeigen entweder ihre Einträge in einem Dropdown oder genau ein Formular
(`Editor` in `management.ts`, je Seite und Profil-ID): „+“ öffnet ein leeres,
„Bearbeiten“ das ausgewählte, dessen Name fest ist. Nach einem Erfolg ist das
Formular weg, nach einem Fehler bleibt es. Einen vorhandenen Namen neu anzulegen
wird abgelehnt, denn der Daemon ersetzte den Eintrag still.
Öffentliches Publizieren führt erst über eine Prüfung von Ziel, Wave, Name und
Port. Ändert sich eine Eingabe danach, braucht es eine neue Bestätigung.
Status-Pushes fragen keinen Pier ab: das könnte eine gemeinsame Zone anlegen.
Die Pier-Konfiguration wird ausdrücklich geladen. Native Felder, Suchbegriff
und aufgeklappte Geräte bleiben über Pushes erhalten; Pfadänderungen ändern nur
Statusbeschriftungen. Ein `flippedDocumentView` hält kurze Scrollinhalte oben.
Rückmeldungen werden dem Bereich zugeordnet, der die Aktion gestartet hat.

**Das bisherige Fenster hinter dem Icon (Linux/Windows).** Ein Klick aufs Icon öffnet es und tut sonst
nichts; verbunden und getrennt wird auf den Schaltern darin, wo sichtbar ist,
welcher Wave gemeint ist. Ein dbusmenu kann das nicht darstellen — es kennt
Beschriftungen und Trenner, keine Zeilen mit eigenen Bedienelementen —, also ist
es ein echtes Fenster und damit ein Toolkit je Plattform: GTK4 über `bun:ffi`
unter Linux (`window-gtk.ts`), Cocoa über dieselbe Objective-C-Bindung unter
macOS (`window-macos.ts`), GDI über dieselbe Win32-Bindung unter Windows
(`window-win32.ts`). Das Icon und sein Menü funktionieren in jedem Fall weiter;
eine Plattform ohne Fenster bekommt weiterhin `NoWindowBackend`, weil ein
Fenster, das leer aufgeht, schlechter ist als eines, das sich erklärt.

**Die Dienste einer Maschine klappen auf Klick darunter auf**, und ein Klick auf
einen Dienst öffnet ihn im Browser. Fünf Dinge gelten dabei auf allen drei
Plattformen:

- **Der offene Zustand gehört dem Fenster, nicht der `WindowView`.** Die Liste
  wird bei jedem Status-Push neu gebaut, im Sekundentakt — eine Karte, die sich
  so oft von selbst zuklappt, wäre unbedienbar. Verschwindet eine Maschine,
  fliegt ihr Schlüssel aus der Menge, sonst wächst die über Wochen mit.
- **Aufklappbar ist nur, was etwas zu zeigen hat.** Ein Knopf, der sich drücken
  lässt und dann nichts tut, ist kaputt; Maschinen ohne Dienste bleiben, was
  sie waren. Wo sie welche haben, steht statt des Namens die Zahl
  (`10.64.0.5 · 2 services`) und daneben ein Dreieck.
- **Geklickt wird die ganze Zeile, bis zur Kopier-Spalte.** Das Dreieck allein
  ist sechzehn Punkte breit, während Name und Adresse daneben das sind, was wie
  der Knopf aussieht — ein Ziel, das man verfehlt, und gemeldet wird das nicht
  als „das Dreieck ist zu klein", sondern als „die Karte reagiert nicht". GTK
  bekommt es geschenkt, weil ein Button dort ein Kind nimmt und der Text darin
  sitzt, und die Windows-Karte rechnet ihre Trefferflächen ohnehin selbst.
  Cocoa kennt kein Kind im Knopf, also liegt dort ein **transparenter**
  NSButton über Text und Dreieck: er zeichnet nichts, verfolgt aber die Maus
  und schickt seine Action — und nimmt die Zeilen-Tooltip mit hinauf, weil er
  ihn sonst verdeckte. Er endet am Dreieck; das eine auf dieser Zeile, was
  etwas anderes bedeutet, ist der Kopierknopf. Am 26.09.2026 unter macOS so
  gemeldet, wo die Zeile bis dahin tot war.
- **Geöffnet wird nicht im Fenster.** Es ruft `onOpen` und `index.ts` nimmt
  dafür dasselbe `openCommand()`, das schon den Anmeldelink öffnet — drei
  Fenster mit eigenem `Bun.spawn` wären drei Stellen, an denen die
  Plattformweiche falsch sein kann.
- **Neu gezeichnet wird erst im nächsten Durchlauf der Schleife**, nicht im
  Klick-Handler — außer unter Windows. Unter GTK schließt der Neuaufbau genau
  die `JSCallback`, in der man gerade steht, und das ist ein Absturz; unter
  Cocoa ist AppKit noch dabei, die Action an einen Knopf zu schicken, den der
  Neuaufbau aus der Hierarchie nimmt. Beide pumpen ihre Schleife aus einem
  Timer, `setTimeout(…, 0)` ist also ein Handler, der zurückgekehrt ist. Die
  Windows-Karte ist ein Gemälde ohne lebende Bedienelemente und wird sofort neu
  vermessen.

Weil die Zeilen seitdem nicht mehr alle gleich hoch sind, rechnet
`windowLayout()` unter Windows die Liste von oben durch, statt
`index * ROW_HEIGHT` zu nehmen — dieselbe Umstellung brauchte `resize()` unter
macOS, wo die Höhe ohnehin gerechnet und nie gemessen wird.

**Eine Verbindungszeile hat drei Zeilen und ist höher als eine Maschine.**
Wave-Name, Wave-IP bzw. Zustandstext und darunter die Control-Server-Adresse
des Profils (`ConnectionRow.server`, aus `profile.controlUrl`, vollständig mit
Schema, Port und Pfad — weder aus dem Label noch aus `profileKeyOf()`, der bei
einer zweiten Anmeldung am selben Server eine eigene ID ist). Deshalb haben die
Verbindungen ihre eigene Höhe (`CONNECTION_HEIGHT`: 66 unter Windows, 62 unter
macOS), die in `rowsHeight()`, in der Kartenhöhe und — unter Windows — in
Füllfläche, Schalter und Trefferfläche der Zeile gilt; `ROW_HEIGHT = 48` bleibt
das Maß der Maschinen. Lange Adressen sprengen nichts: GTK kürzt in der Mitte
(`ELLIPSIZE_MIDDLE`, plus `max_width_chars`, weil ein gekürztes Label sonst
seinen ganzen Text als natürliche Breite meldet und die Karte aufweiten würde)
und zeigt die volle Adresse im Tooltip; macOS kürzt ebenfalls in der Mitte
(`NSLineBreakByTruncatingMiddle`) mit Tooltip auf der Zeile; Windows kürzt am
Ende (`DT_END_ELLIPSIS` kann nur dort) und hat — wie beim Pfad — keinen Tooltip,
die volle Adresse ist dort nur in der Konfiguration (`wave profiles`) zu lesen.

**Unter macOS wird die Trefferfläche gemessen, nicht behauptet.** Eine reine
Layout-Funktion wie die der Windows-Karte gibt es dort nicht — die Geometrie
gehört Auto Layout —, also baut `window-macos.test.ts` die Karte und liest die
Rahmen zurück: KVC antwortet mit einem `NSValue`, und dessen `description`
druckt das Rechteck. Ein `NSRect` selbst kommt nach wie vor nicht über die
FFI-Grenze; genau deshalb war diese Zeile vorher ungeprüft.

**Das Windows-Fenster malt sich selbst.** Die anderen beiden bauen die Karte
aus Widgets und färben sie per Stylesheet oder Layer; die Common Controls
tragen dagegen die Farben und Formen des Systems mit sich — eine hellgraue
Checkbox auf dunkler Karte ist nicht dieselbe Gestaltung. Deshalb steht in
`window-win32-layout.ts` eine **reine Funktion**, die aus der `WindowView` und
dem Anzeigemaßstab eine Liste von Rechtecken und Trefferflächen macht, und
`window-win32.ts` setzt nur noch GDI-Aufrufe darauf ab — dieselbe Teilung wie
zwischen `win32-layout.ts` und `win32.ts`, und der einzige Weg, ein Layout ohne
Windows-Maschine zu prüfen. Die Maße und die Palette sind die des
GTK-Stylesheets; wer eine Konstante ändert, ändert die Karte nur auf einer
Plattform.

Sechs Dinge stehen dort im Code, und jedes hat einen Grund:

- **Eine eigene Nachrichtenschleife gibt es nicht.** Das Icon pumpt den Thread
  schon in Scheiben, und `PeekMessage` nimmt alles, was für ihn ansteht, dieses
  Fenster eingeschlossen — dieselbe Abmachung, die das macOS-Fenster mit dem
  Menüleisten-Item hat.
- **Gezeichnet wird in ein Speicher-Bitmap und einmal geblittet.** Die Karte
  wird bei jedem Status-Push ganz neu gemalt; Form für Form direkt ins Fenster
  flackert das sichtbar. Und `WM_ERASEBKGND` wird beansprucht, sonst wischt
  Windows vorher noch einmal.
- **Die runden Ecken gehören dem Fenster, nicht der Zeichnung.** Eine runde
  Karte in einem eckigen Fenster lässt vier deckende Ecken stehen; erst
  `SetWindowRgn` schneidet sie weg. Die Region gehört danach Windows — sie
  hier zu löschen wäre ein Double Free.
- **Jedes GDI-Objekt wird gelöscht, kein Stock-Objekt jemals.** Ein Pinsel je
  Form ist billig, zehntausend sind das Handle-Limit, und die Karte wird im
  Sekundentakt neu gemalt. `GetStockObject` liefert dagegen die des Systems.
- **Ein Klick aufs Icon eines offenen Fensters kommt zweimal an.** Er
  deaktiviert das Fenster — das ist unter Windows, anders als unter Hyprland,
  ein verlässliches Signal und genau das, was den Klick daneben ersetzt —, und
  *danach* meldet das Icon seinen eigenen Klick, der es wieder aufmachen würde.
  Deshalb die Sperre von 300 ms in `toggle()`.
- **Der Pfad steht auf der Zeile, nicht in einem Tooltip.** Die anderen beiden
  verstecken ihn in einem; hier ist alles selbst gemalt, und ein Tooltip wäre
  ein zweites Fenster mit eigener Nachrichtenzustellung. Also rechtsbündig auf
  der ersten Zeile, beide Hälften mit Ellipse, weil sich ohne Textmessung keine
  bessere Aufteilung als eine feste finden lässt.

**Das macOS-Fenster ist gelaufen, aber nie angesehen.** Am 15.09.2026 auf einem
Mac geöffnet und vermessen: Fensterrahmen, Stilmaske, Layout und die Aktionen
von Schalter und Kopierknopf stimmen (Auto Layout meldet nichts Mehrdeutiges,
der Kopierknopf landet auf dem echten Pasteboard). Ein Blick darauf fehlt
weiterhin — `screencapture` braucht die Bildschirmaufnahme-Berechtigung, die das
Terminal hier nicht hat. Farben, Schriftgrößen und Abstände gelten deshalb als
gerechnet, nicht als gesehen.

Zwei Dinge sind dort anders als unter Linux, weil die Plattform sie anders löst:

- **Ein NSRect kommt auch nicht heraus.** Deshalb ist die Höhe der Karte
  *gerechnet*: jede Zeile bekommt eine feste Höhe per Constraint, und
  `resize()` addiert dieselben Konstanten. Wer eine Konstante ändert, ändert
  beides. (Zum Nachmessen von außen geht es doch: KVC verpackt `frame` in ein
  `NSValue`, und `getValue:size:` schreibt es in einen eigenen Puffer — gut für
  ein Prüfskript, zu umständlich für den Normalbetrieb.)
- **Den Klick daneben bemerkt das Fenster selbst, und `hidesOnDeactivate` tut
  es nicht.** Es ist der dokumentierte Weg, und in einem Prozess, dessen
  Ereignisschleife von Hand gepumpt wird, passiert es einfach nicht: am
  24.09.2026 gemessen, wurde die App inaktiv —
  `NSApplicationDidResignActiveNotification` kam an, `[NSApp isActive]` kippte —
  und das Fenster blieb auf dem Schirm, in der Liste des Window-Servers, mit
  `isVisible` weiter 1. Damit stand die Karte noch, wenn der nächste Klick aufs
  Icon kam, `toggle()` las das als „ist offen, also zu" und das Öffnen kostete
  **zwei Klicks** — genau so gemeldet und mit dem alten Stand nachgestellt.
  Deshalb fragt `dismissWhenUnfocused()` im Sekundenbruchteil-Takt, ob die Karte
  noch Key ist, und räumt sie sonst selbst weg. Gefragt wird nach der Karte,
  nicht nach der App: ein Menü, ein anderes Fenster und eine andere App nehmen
  ihr alle den Fokus, und nur das erste davon lässt den Prozess aktiv. Erst
  *nachdem* sie den Fokus einmal hatte, zählt sein Verlust —
  `activateIgnoringOtherApps:` wirkt asynchron, und davor beurteilt hieße, eine
  gerade geöffnete Karte sofort wieder zuzumachen.
- **Und danach braucht es dieselbe Sperre wie unter Windows.** Der Klick aufs
  Icon nimmt der Karte den Fokus, das räumt sie weg, und derselbe Klick meldet
  sich danach als Klick aufs Icon — der sie wieder aufmachte. `clickOnIcon()`
  ignoriert deshalb 300 ms nach einem selbst veranlassten Wegräumen, und
  `close()` setzt den Zeitpunkt zurück: wer die Karte selbst zumacht, darf sie
  sofort wieder aufmachen. Escape gibt es weiterhin, als transparenter Knopf
  mit dem Tastenkürzel — ein Key-Equivalent braucht ein Bedienelement, an dem
  es hängt.
- **Das Menü hängt *nicht* am Status-Item.** Ein angehängtes Menü klappt AppKit
  bei jedem Klick selbst auf und meldet keinen davon — das Fenster wäre nie
  erreichbar. Stattdessen hält `MacosTray` das Menü selbst, der Button bekommt
  Ziel und Aktion, und `sendActionOn:` muss beide Maustasten anfordern, weil
  sonst nur die linke gemeldet wird. Rechts- und Control-Klick klappen das Menü
  über `popUpContextMenu:withEvent:forView:` auf, links geht ans Fenster —
  dieselbe Teilung, die unter Linux `ContextMenu` und `Activate` machen. Weil
  das Item das Menü nicht mehr hält, muss der Austausch in `update()` das alte
  freigeben, sonst bleibt bei jedem Status-Push eines liegen.

**Seit 30.11.2026 ist das Linux-Hauptfenster ein persistentes GTK4-Fenster**
(`management-gtk.ts`, gemeinsame Abläufe in `management-desktop.ts`). Die
Plattformweiche `management-window.ts` wählt es aus. Im Tray gibt es die kompakte
Navigation; kein zweites Gerätefenster. Es ist absichtlich ein gewöhnliches
Toplevel mit App-ID `wavemesh`, das der Window-Manager kacheln darf. Schließen
versteckt es. Eine fehlende GTK-Laufzeit bzw. ein fehlendes Display lässt das
D-Bus-Menü bestehen; `gtk_init_check` darf dabei den Prozess nicht beenden.

Widgets bleiben bei Statusmeldungen erhalten. Strukturänderungen werden per
Timer nach dem nativen Signal abgearbeitet, nicht aus dessen Callback heraus.
Vor dem Entfernen fokussierter Widgets wird der Fensterfokus gelöst. Der native
Docker-Test (`test/e2e/docker-ui/run.sh`) behandelt GTK-Criticals als Fehler und
prüft auch Formulare, Pier-Bestätigung und das Verlassen. Kein Nachweis für
Omarchy/Hyprland oder echte VPN-Verbindungen. Details: `docs/LINUX-UI-UMSETZUNG.md`.

Die folgenden Regeln betreffen weiterhin die **bisherige Overlay-Karte** in
`window-gtk.ts`, nicht das neue Hauptfenster. Die Bibliotheksreihenfolge in
`gtk.ts` bleibt für diese Karte relevant.

Drei Fallen, die GTK dabei stellt — zwei davon dieselben wie bei Cocoa:

- **Die Ereignisschleife muss von Hand gepumpt werden.** `gtk_main` würde nie
  zurückkehren und der Daemon-Socket bliebe unbedient; stattdessen
  `g_main_context_iteration(NULL, FALSE)` in kleinen Scheiben, begrenzt, damit
  ein Ereignissturm uns nicht festhält.
- **Jede `JSCallback` muss so lange leben wie ihr Widget.** Wird sie eingesammelt,
  springt der nächste Klick in freigegebenen Speicher. Deshalb gibt `connect()`
  sie zurück, und jede Zeile führt ihre Callbacks mit, bis sie entfernt wird.
- **Das Overlay ist eine Layer-Surface, kein Fenster.** Ein gewöhnliches
  Toplevel kachelt Hyprland in die Sitzung wie einen Editor. `gtk4-layer-shell`
  macht daraus eine Ebene über allem, oben rechts verankert — dafür muss die
  Bibliothek **vor** GTK geladen werden, sonst ist die Wayland-Verbindung schon
  aufgebaut und sie kann die Surface nicht mehr beanspruchen. Deshalb steht ihr
  `dlopen` in `gtk.ts` über dem von GTK, und das ist kein Zufall, den man
  umsortieren darf. Das Protokoll gibt es nur auf wlroots-Compositors (Hyprland,
  Sway); GNOME, KDE und X11 bekommen ein normales Fenster, und `overlayMode()`
  sagt, was es geworden ist.
- **Ein Klick schaltet um, er öffnet nicht nur.** Eine Layer-Surface hat keine
  Titelleiste, mit der man sie wieder loswürde.
- **Die Surface ist bildschirmfüllend und transparent**, gezeichnet wird nur die
  Karte oben rechts. Das ist kein Übermut, sondern die einzige Möglichkeit,
  einen Klick *daneben* zu bemerken: was außerhalb einer Layer-Surface passiert,
  bekommt sie nie zu sehen. `gtk_widget_pick()` sagt, worauf der Druck fiel —
  Karte oder Nachbarschaft.
- **Auf Fokusverlust ist kein Verlass.** Der naheliegende Weg wäre
  `notify::is-active`, aber Hyprland nimmt einer ON_DEMAND-Layer-Surface den
  Tastaturfokus nicht weg: gemessen am 15.09.2026, weder beim
  `hyprctl dispatch focuswindow` noch beim Auftauchen eines neuen Fensters wurde
  das Overlay inaktiv. Der Versuch ist gemacht und gescheitert; er muss nicht
  wiederholt werden.
- **Escape ist der zweite Ausgang**, und nicht nur der Bequemlichkeit wegen:
  liefert ein Compositor den Klick einmal nicht, ist er der Weg heraus.
- **Die Höhe der Karte kommt vom Inhalt**, sonst steht unter der letzten
  Maschine eine leere Fläche. Die Liste scrollt ab 300 px, damit die Karte nicht
  über den Schirm wächst.

**Kein `NSRect` über die FFI-Grenze.** Seine vier Doubles gehen auf arm64 in
Registern und auf x86-64 über den Stack — es gibt keine `objc_msgSend`-Signatur,
die auf beiden stimmt. Deshalb entsteht das Fenster über
`+[NSWindow windowWithContentViewController:]` (ein Objekt) und wird mit
`setContentSize:` bemessen: eine `NSSize` sind zwei Doubles und landen unter
beiden Konventionen in denselben zwei Registern. Das Layout macht `NSStackView`,
damit nie eine Position gesetzt werden muss. `msgSize()` in `objc.ts` ist die
einzige Stelle, an der eine Struktur übergeben wird, und der Kommentar dort sagt
warum.

Zwei weitere Fallen, die dort im Code stehen: `removeArrangedSubview:` nimmt
eine View nur aus dem Layout, nicht aus der Hierarchie — ohne
`removeFromSuperview` zeichnen die alten Zeilen über den neuen. Und eine
Accessory-App ist nicht im Vordergrund, also braucht das Fenster
`activateIgnoringOtherApps:`, sonst erscheint es hinter allem anderen.

**macOS-Tray:** Cocoa bietet kein Protokoll, nur C-APIs — deshalb `bun:ffi` auf
die Objective-C-Laufzeit (`apps/tray/src/objc.ts`). Zwei Fallen: `objc_msgSend`
ist variadisch und muss je Argumentform einzeln geöffnet werden, und
`[NSApp run]` darf **nicht** aufgerufen werden — es kehrte nie zurück und der
Daemon-Socket würde nicht mehr bedient. Stattdessen wird die Ereignisschleife in
kleinen Scheiben von Hand gepumpt.

**Das Icon ist eine Geometrie, keine Datei.** Das Zeichen — drei Knoten auf
einer Scheibe, die Grundlinie des Dreiecks eine Welle — steht einmal in
`apps/tray/src/icon.ts`. Der Tray rastert es dort zur Laufzeit, in genau der
Größe, die die Plattform verlangt (22 und 44 px für StatusNotifierItem,
`SM_CXSMICON` unter Windows, 36 px für die 18 Punkte der macOS-Menüleiste);
`bun run icon` schreibt aus denselben Zahlen `icon.svg` und `favicon.ico` des
Frontends, und `apps/tray/test/icon.test.ts` schlägt fehl, wenn die
eingecheckten Dateien nicht mehr dazu passen. Drei Dinge daran:

- **Klein wird es kräftiger gezeichnet.** Bis 32 px sind Striche und Knoten
  dicker und die Welle flacher (`detailFor()`); in den Proportionen, die bei
  128 px stimmen, zerfällt die Welle bei 16 px in Krümel.
- **Der Zustand ist die Farbe des ganzen Zeichens**, kein Punkt daran — ein
  Punkt, der in 16 px passt, ist zu klein zum Lesen. Unter macOS deshalb auch
  kein Template-Bild: das färbte das System schwarz oder weiß. Dort geht das
  Icon als PNG an `-[NSImage initWithData:]` (`png.ts`), weil ein
  `NSBitmapImageRep` aus Rohpixeln einen Initialisierer mit elf Argumenten über
  die FFI-Grenze bräuchte. **Auf einem Mac gelaufen ist das noch nicht.**
- **`wave.exe` trägt es als Ressource, und `--windows-icon` geht dafür nicht.**
  Das Flag bricht den Build überall außer unter Windows ab, und Releases
  entstehen auf einem Mac. `scripts/windows-icon.ts` schreibt deshalb die
  Ressourcensektion um: Buns Icon ist 270 kB groß, unseres passt an dieselbe
  Stelle. `wave-tray.exe` erbt es als Kopie. Die **Taskleiste** zeigt dagegen
  das Icon des Fensters — das setzt `management-win32.ts` per `WM_SETICON`.

Das Tray-Binary wird **ohne `--minify` und ohne `--sourcemap`** gebaut: mit
einem von beiden startet es, registriert nichts und hängt still. dbus-next
verlässt sich auf Laufzeit-Namen und Modulidentität, die der transformierte
Build zerstört.

**Die Pfadwahl wehrt sich an drei Stellen gegen Rauschen** — `choosePath()` und
`smoothRtt()` in `packages/magicsock/src/magicsock.ts`, beide rein und deshalb
ohne Netz prüfbar:

- **Das Relay bekommt einen Aufschlag von 15 ms**, damit es nur gewinnt, wenn es
  *deutlich* besser ist. Ein Relay ist bei gleicher Latenz nicht gleichwertig:
  es verbraucht fremde Bandbreite und setzt einen Dritten in den Pfad.
- **Die RTT ist ein gleitender Mittelwert, keine Einzelmessung** (`RTT_ALPHA`,
  ein Viertel Gewicht pro Probe). Am 17.09.2026 zwischen zwei eigenen Knoten
  gemessen: derselbe direkte Pfad meldete innerhalb einer Minute **14 ms und
  110 ms** — WLAN, nicht Störung. Auf der letzten Messung zu entscheiden hieß,
  die Latenz des Relays ständig zu kreuzen; der Pfad wechselte bei fast jeder
  Probe. Vier Proben Einschwingzeit liegen weit innerhalb von
  `PATH_TIMEOUT_MS`, ein wirklich schlecht gewordener Pfad fällt also weiterhin
  rechtzeitig auf.
- **Der amtierende Pfad hat eine Schwelle von 10 ms** (`SWITCH_MARGIN_MS`).
  Glätten allein reicht nicht: zwei Mittelwerte, die eine Millisekunde
  auseinanderliegen, tauschten sonst weiter die Plätze, und jeder Wechsel
  ordnet um, was gerade unterwegs ist. Die Schwelle gilt **nur für einen
  lebenden** Pfad — von einem toten fällt der Verkehr unverzögert herunter.

- **Halb so schnell gewinnt immer** (`SWITCH_RATIO`). Eine absolute Schwelle
  ist im LAN größer als alles, was sie schützen soll: nach einem kurzen
  Aussetzer lag der Verkehr am 28.09.2026 auf dem Umweg über die öffentliche
  Adresse des Routers (13 ms) statt im LAN (5 ms), und acht Millisekunden sind
  keine zehn — zurück kam er nie, solange der Umweg lebte, und jedes Paket
  ging durch das NAT des Routers. Beide Bedingungen gelten, die erste, die
  erreicht ist, entscheidet.

Zu merken ist daran, dass ein Aufschlag gegen Rauschen nur hilft, solange er
größer als das Rauschen ist. 15 ms waren gegen Ausschläge von 100 ms nichts.

Ein Hinweis zur Flakiness: Die socket-basierten Tests (magicsock, relay, dns)
warten mit 2–5-Sekunden-Fristen auf echte Netzwerkereignisse. Unter Last — etwa
wenn parallel ein E2E-Test läuft — sind vereinzelt Ausfälle zu beobachten, die
sich isoliert nicht reproduzieren lassen. Bei einem roten Lauf dort zuerst
nachsehen, bevor ein echter Defekt vermutet wird.

## Deployment

Die Serverseite und die Clusterseite laufen beide in einem k3s-Cluster
(drei Knoten), und zwar aus genau den Kustomize-Bäumen, die
im Repo stehen — es gibt keinen zweiten Weg und keinen Quellbaum auf einem Host:

| Namespace | Baum | Darin |
|---|---|---|
| `wave-mesh` | `deployment/server/overlays/prod` | Control, Web, Relay, Postgres |
| `wave` | `deployment/cluster/overlays/example` | Connector, Operator, interner Ingress |

```bash
export KUBECONFIG=~/.kube/<cluster>.yaml
kubectl diff  -k deployment/server/overlays/prod      # immer zuerst
kubectl apply -k deployment/server/overlays/prod      # der Wave selbst
kubectl apply -k deployment/cluster/overlays/example  # der Cluster als Teilnehmer darin

kubectl exec -n wave-mesh deploy/wave-control -c control -- wave-admin members <wave>
```

Was daran festliegt:

- **Ein Rollout ist ein Tag-Wechsel, kein Bau.** Die Overlays pinnen jede
  Version einzeln (`images:` → `newTag`), nie `latest` oder `develop`: ein
  Rollout soll eine Entscheidung sein und nicht die Nebenwirkung eines
  Neustarts. Gebaut wird ausschließlich im Release-Workflow (siehe „Images und
  Releases"), aktualisiert wird durch Heben des Tags und `apply`. Wer den Tag
  hebt, sieht vorher mit `kubectl diff` nach, ob wirklich nur die Image-Zeilen
  wandern — die Generatoren hängen ihren Inhalts-Hash an den Namen, eine
  unbeabsichtigte ConfigMap-Änderung fällt dort also auf.
- **Die Migration ist ein initContainer von `wave-control`**, kein eigener Job.
  Sie läuft damit bei jedem Rollout und ist ohne neue Migration ein No-op — den
  halb deployten Stapel „neuer Server, alte Datenbank" kann es so nicht geben.
  Ob eine dazugekommen ist, sagt vorher
  `git diff --stat <letzter-tag>..HEAD -- apps/control/drizzle/`.
- **Ein Healthcheck, der die Datenbank nicht anfasst, sagt nichts.** `/healthz`
  antwortet 200, ohne sie zu berühren, und `/api/me` antwortet ohne Sitzung mit
  401, bevor eine Abfrage läuft — beides sah schon einmal gesund aus, während
  jede Registrierung mit 500 scheiterte. Geprüft wird deshalb mit etwas, das
  wirklich durchläuft: `wave login <url>` bis zum Anmeldelink, oder ein
  signiertes `POST /v1/machine/register`, das mit `status: pending` antwortet —
  diese Zeile steht dann in Postgres.
- **Die Geheimnisse liegen neben den Overlays, nicht im Repo.** `secret.env` und
  `dockerconfig.json` stehen in `deployment/.gitignore`; daraus baut der
  `secretGenerator` `wave-secrets` und `ghcr`. Ginge `WAVE_SIGNING_KEY_1`
  verloren, müsste sich jedes Gerät neu anmelden; ginge `WAVE_DNS_SECRET`
  verloren, wären die hinterlegten DNS-Tokens nicht mehr zu öffnen und müssten
  neu gesetzt werden.
- **`WAVE_BASE_URL` trägt `https://`, und daran hängt mehr als der Link.**
  `loadConfig()` leitet daraus `secureCookies` ab — ein Wechsel auf `http://`
  machte die Sitzungscookies still unsicher. Derselbe Name steht im Ingress;
  die beiden müssen übereinstimmen, weil daraus die Anmeldelinks und die
  OAuth-Redirect-URIs entstehen.
- **`WAVE_ACME_DIRECTORY` steht hier bewusst auf dem echten Verzeichnis.** Ohne
  die Zeile wäre es Let's Encrypts Staging. Damit gilt das Rate Limit der
  Domain: ein Fehlversuch kostet eine Woche.
- **Konten entstehen nur auf der Shell.** Es gibt keine Passwort-Registrierung (`/signup` gibt es nur mit
  `WAVE_SIGNUP_ENABLED=true`, braucht für E-Mail und Passwort zusätzlich `WAVE_SMTP_URL` und ist hier aus); die
  Anmeldeseite trägt Argon2id und die Login-Drossel, der Dev-Login ist unter
  `WAVE_ENV=production` ohnehin aus. Angelegt wird mit
  `kubectl exec … -- wave-admin set-password`.
- **Zwei unabhängige Server brauchen getrennte Adresscontainer.** Sonst bekäme
  ein Gerät in beiden Waves dieselben Adressen und verweigerte den zweiten
  (D5) — dafür gibt es `WAVE_IPV4_CONTAINER`.

Alles, was nur für diesen Cluster gilt, steht als Kommentar in den Overlays
selbst und wird hier absichtlich nicht wiederholt: warum STUN über `hostPort`
auf einen festgenagelten Knoten geht statt über einen Service (Hetzners
Load Balancer trägt kein UDP), warum die ClusterIP des internen Ingress fest
vergeben ist (der Connector braucht sie als Zahl für seine nftables-Regel) und
warum das Zustands-Volume auf `local-path` liegt. Wer dort etwas ändert, ändert
es an der Stelle, an der auch die Begründung steht.

## Images und Releases

**Apple-Signierung:** Der Release-Job läuft auf `macos-15-intel`, baut weiterhin
alle sechs Clients und signiert/notarisiert beide macOS-Archive vor den finalen
Prüfsummen und dem Ed25519-Manifest. `scripts/sign-macos.py` prüft beide Binaries,
Team, Zeitstempel, Hardened Runtime und Notarisierungstickets. Zugangsdaten kommen
aus dem eigenen 1Password-Vault **wave-mesh CI**; der temporäre Schlüsselbund wird
auch bei Fehlern entfernt. Details, geteilte Apple-Zugangsdaten und die noch
erforderliche Abnahme stehen in [`docs/MACOS-SIGNING.md`](docs/MACOS-SIGNING.md).
Tests dafür: `python3 -m unittest discover -s scripts -p 'test_*.py'`.

Jedes Stück, das jemand betreiben muss, bekommt ein eigenes Image auf der
GitHub Container Registry:

| Dienst | Image | Dockerfile |
|---|---|---|
| Control | `ghcr.io/moellenbeck-digital/wave-mesh/control` | `apps/control/Dockerfile` |
| Relay | `ghcr.io/moellenbeck-digital/wave-mesh/relay` | `apps/relay/Dockerfile` |
| Web | `ghcr.io/moellenbeck-digital/wave-mesh/web` | `apps/web/Dockerfile` |
| Connector | `ghcr.io/moellenbeck-digital/wave-mesh/connector` | `apps/connector/Dockerfile` |
| Pier | `ghcr.io/moellenbeck-digital/wave-mesh/wave-pier` | `apps/pier/Dockerfile` |

Der Build-Kontext ist **das Repo-Wurzelverzeichnis**, nicht das App-Verzeichnis
— alle hängen an den Workspace-Paketen und stehen nicht für sich. Das
Connector-Image trägt drei Kommandos (Daemon, Connector, Operator), weil sie
derselbe Teilnehmer sind; welches läuft, entscheidet der Container.

**Zum Ausprobieren baut die `docker-compose.yml` Control und Relay**, es gibt
keinen zweiten Weg mit eigenen Flags, der auseinanderlaufen könnte:

```bash
bun run images:build     # docker compose build control relay
bun run stack:up         # baut und startet Postgres, Migration, Control, Relay
bun run stack:down       # räumt auf, Volume inklusive
```

Der Stapel ist `wave-control:dev` und `wave-relay:dev`; `bun run db:up` startet
weiterhin nur Postgres. Drei Dinge daran sind Absicht:

- **Ein eigener `migrate`-Dienst läuft einmal durch**, bevor der Control-Server
  startet (`service_completed_successfully`) — dasselbe Image, anderes Kommando.
- **Der Teststapel tritt auf `WAVE_ENV=development` zurück.** Das Image steht
  auf `production` und verlangt dort einen Signaturschlüssel; ein fester
  Schlüssel im Repo wäre einer, den irgendwann jemand in ein echtes Deployment
  kopiert. Der Server erzeugt stattdessen einen flüchtigen und sagt es.
- **Die Adressen in `WAVE_RELAYS` zeigen auf den Host, nicht ins Compose-Netz.**
  `wave up` läuft nicht im Container, und STUN braucht ohnehin eine IP statt
  eines Namens.

Gebaut wird für `linux/amd64` und `linux/arm64`. Die Abhängigkeiten installiert
die erste Stufe auf der Architektur des Build-Hosts (`--platform=$BUILDPLATFORM`):
beide Dienste ziehen nur JavaScript, der Baum ist auf beiden Architekturen
derselbe, und arm64 muss nicht unter Emulation installieren. Kopiert wird
danach `/app` **als Ganzes** — Buns isolierter Linker legt jedes Paket unter
`node_modules/.bun` ab und zeigt aus jedem Workspace mit relativen Symlinks
dorthin; einzelne Verzeichnisse herauszupicken zerreißt das.

**Die Operator-CLI liegt als eigenes Binary im Control-Image.** `wave-admin`
steht dort auf dem PATH — `docker exec <container> wave-admin members <wave>`,
ohne `bun` und ohne den Workspace davor. Gebaut wird es in einer eigenen Stufe
des Dockerfiles mit `bun build --compile`, quer übersetzt vom Build-Host aus
demselben Grund, aus dem dort auch installiert wird: das Ziel-Runtime steckt im
Binary, ein arm64-Image muss also keinen Compiler unter Emulation fahren. Das
Ziel ist **musl**, weil das Laufzeit-Image Alpine ist; ein glibc-Binary
scheitert dort mit „not found", was nach einer fehlenden Datei aussieht und
eine fehlende libc ist. Die Quelle bleibt daneben liegen, `bun
apps/control/src/admin.ts` ist also weiterhin dasselbe Programm — und die
Usage nennt von selbst den Weg, über den sie gerade aufgerufen wurde.

Die Migrationen reisen im Control-Image mit, angewandt werden sie von außen:

```bash
docker run --rm --env-file .env.control ghcr.io/.../control bun apps/control/src/db/migrate.ts
docker run --rm --env-file .env.control ghcr.io/.../control wave-admin set-password …
```

**Ein Tag baut auch die Clients.** `scripts/build-clients.sh` übersetzt das
Binary für alle sechs Paare — Linux, macOS und Windows auf je amd64 und arm64 —
und hängt sie als `.tar.gz` beziehungsweise `.zip` mit `SHA256SUMS` ans
GitHub-Release. Drei Dinge daran sind Absicht:

- **Eine Build-Definition, alle Verwendungen.** Dasselbe Skript baut das
  Host-Binary (`--host`), alle sechs zum Prüfen, und im Release mit
  `--package` dazu die Archive. Ein zweiter Aufruf mit eigenen Flags wäre genau
  der, der irgendwann auseinanderläuft — deshalb delegiert auch
  `apps/client/package.json` dorthin.
- **Niemals `--minify` oder `--sourcemap`.** Steht schon beim Tray: mit einem
  von beiden startet das Binary, registriert nichts und hängt still. Das Skript
  sagt es an der Stelle noch einmal, weil dort die Versuchung sitzt.
- **Alle sechs werden auf *einem* Runner übersetzt.** Bun kompiliert die
  Ziel-Runtime mit hinein, also braucht es sechs Builds und nicht sechs
  Maschinen. Geprüft werden alle sechs erst im Release — ein Ziel, das nicht
  mehr übersetzt, fällt damit mitten in einem Tag auf, und der einzige Schutz
  davor ist ein `bun run build:clients` von Hand.

**Die Archive tragen alles, was der Tunnel braucht** — `wireguard-go`, unter
Windows dazu `wintun.dll`, und die Lizenz jedes beigelegten Teils. Damit ist
`wave install` ohne Vorbedingungen brauchbar: der Install kopiert beides neben
das Binary, denn der Daemon sieht weder PATH noch GOPATH (siehe Plattformen).
Vier Dinge daran sind Absicht:

- **wireguard-go wird gebaut, nicht heruntergeladen.** Reines Go ohne cgo,
  also übersetzt ein Runner alle sechs Ziele — dieselbe Begründung wie bei den
  Bun-Binaries. Die Jobs `release` und `e2e` holen sich dafür `setup-go`.
- **Beide Fassungen sind gepinnt**, nicht `@latest`: ein Release muss beim
  Neubau dieselben Bytes ergeben. Die Nummern stehen oben in
  `scripts/build-clients.sh`; zum Anheben sagen
  `go list -m -versions golang.zx2c4.com/wireguard` und wintun.net, was es gibt.
- **Das Wintun-Zip wird gegen seine SHA-256 geprüft, bevor es geöffnet wird.**
  Es ist die einzige Datei hier, die vorgebaut bezogen statt übersetzt wird.
  Wintun gibt es nur als signierte DLL — die Seite nennt das ausdrücklich „the
  only supported way of distributing Wintun".
- **Die Wintun-Lizenz erlaubt genau diesen Fall, und nur ihn.** Klausel 3(d)
  verbietet Weitergabe, *außer* zusammen mit Software, die Wintun allein über
  die dokumentierte API nutzt — das tut wireguard-go. Klausel 3(c) verbietet,
  den Lizenzhinweis zu entfernen, deshalb liegt `LICENSE.wintun` im Archiv.
  Wer die DLL aus dem Archiv löst und für sich weitergibt, verlässt die Lizenz.

Gepackt wird deshalb auch dort, wo nur geprüft wird: ein gewanderter Pin oder
ein Ziel, das nicht mehr übersetzt, zeigt sich erst beim Packen. Seit dem
22.09.2026 passiert das nur noch im Release — wer einen der Pins anhebt, fährt
`bun run build:clients -- --package` besser selbst, bevor er taggt.

**Synology DSM 7** bekommt aus denselben Binaries zwei Pakete,
`wave-<version>-dsm7-x86_64.spk` und `-armv8.spk`; Aufbau, Rechte, Ablauf und
Quellen stehen in [`docs/DSM.md`](docs/DSM.md). Was daran Absicht ist:

- **Kein zweiter Build.** `scripts/build-spk.ts` packt `wave` und `wireguard-go`
  aus `wave-linux-amd64.tar.gz` und `wave-linux-arm64.tar.gz` um; die Bytes
  sind die der Archive. Es schreibt das tar selbst, weil der Release-Job auf
  macOS läuft und bsdtar und GNU tar „gehört root“ verschieden sagen.
- **`run-as: package`, nie root — und der Root-Schritt ist einmalig
  Handarbeit.** DSM 7 verweigert die Installation eines nicht von Synology
  signierten Pakets, dessen `conf/privilege` root verlangt („… mit
  Root-Rechten ausgeführt wird“); das erste Paket scheiterte daran, weil der
  Ansatz nie auf einem NAS lief. `scripts/build-spk.test.ts` prüft am gebauten
  SPK, dass kein `run-as` root ist, und `build-spk.ts` bricht den Bau ab, wenn es
  doch eines gibt. Der Daemon braucht root für Tunnel, Routen, Firewall und
  Zertifikatspeicher, läuft also nicht aus dem Paket: `scripts/setup` — von Hand
  als `sudo /var/packages/wave/scripts/setup`, nicht von DSM gerufen — ruft das
  vorhandene `wave install --binary <Paketpfad>` auf, und systemd trägt den
  Daemon, auch durch Neustarts; `engine.ts` lädt das TUN-Modul dabei selbst.
  `start-stop-status` und `preuninst` laufen als Paketbenutzer und fassen
  den Dienst nicht an: `start`/`stop` enden mit 0 und ändern nichts, `status`
  meldet den Zustand von systemd (und „noch nicht eingerichtet“ als 0, damit das
  Paketzentrum das Paket nicht als abgestürzt zeigt). Vor dem Entfernen des
  Pakets gehört `setup uninstall` ausgeführt; `preuninst` sagt es nur. Die
  Konten, die `wave` bedienen dürfen, gehören in die DSM-Gruppe `wave`.
  **Installation und Tunnel auf einer DS920+ geprüft**; vollständige
  Dialogbedienung, Neustart und Zertifikatszuweisung bleiben offen, siehe
  „Abnahme“ in `docs/DSM.md`.
- **Das Paket läuft in `release.yml` vor der macOS-Signierung**, und
  `scripts/sign-macos.py` kennt die SPKs beim Neuschreiben von `SHA256SUMS`:
  ein Neuschreiben, das nur die sechs Archive kennt, ließe sie stillschweigend
  fallen. Ein Schritt danach prüft, dass beide drinstehen. `manifest.json`
  listet sie bewusst nicht — er nennt die Archive, aus denen sich ein Gerät
  aktualisiert.
- **Die Paketversion zählt Zahlen:** `0.12.0-develop.1` → `0.12.0-1001`,
  `-insiders.N` → `-2000+N`, Stable → `-3000`.
- **Die Seite im Hauptmenü** (`ui/`, INFO `dsmuidir`/`dsmappname`) ist
  `wave dsm-ui` als CGI (`apps/client/src/dsm-ui.ts`), ein Prozess je Anfrage:
  Waves mit Verbinden/Trennen, Anmeldung mit Freigabelink, Geräte und Dienste,
  gezeichnet auf dem NAS (`dsm-ui-view.ts`), damit die Wörter nicht ein zweites
  Mal im Browser stehen. Wer darf, sagt DSM: ohne `X-SYNO-TOKEN` nichts, sonst
  nennt `authenticate.cgi` das Konto, und es muss in `administrators` stehen —
  wie bei Tailscale. Ändern nur per JSON-POST vom eigenen Ursprung, CSP mit
  Nonce, alles vom Control-Server maskiert, Links nur `http(s)`. **Der Socket
  gehört zusätzlich `wave-pkg`** (`setup` → `install --socket-user` →
  `WAVE_SOCKET_USER`): DSM führt das CGI als Paketbenutzer aus, und den in eine
  Gruppe zu bringen ist mit `synogroup` nicht verlässlich. **Die Anmeldung
  wartet nicht auf die Freigabe** — der Daemon führt sie ohne Zuhörer weiter,
  das CGI wartet höchstens zehn Sekunden auf Link oder Grund. Zwei Verbindungen
  dabei, aus demselben Grund wie bei `wave login`.
- **Zertifikate:** `wave cert` legt auf einem DSM (`/etc.defaults/VERSION`)
  zusätzlich in `/usr/syno/etc/certificate/_archive/<id>/` ab und pflegt DSMs
  `INFO`; ein bestehender Eintrag wird bei der Erneuerung nur aktualisiert, nie
  doppelt angelegt (`dsmId` im Zertifikatseintrag, sonst die Beschreibung).
  Zugeordnet wird einmal von Hand — `wave cert` tauscht nie von sich aus das
  Zertifikat der DSM-Weboberfläche aus. Fehler beim Ablegen sind eine Logzeile
  und keine gescheiterte Erneuerung (`apps/client/src/dsm.ts`).

**Der Versionsbau läuft ausschließlich über den `release-process`-Skill.**
`.github/workflows/release.yml` hat genau einen Auslöser — einen Tag `v*` —,
kein `workflow_dispatch` und keinen Branch-Trigger. Zwei Prüfungen davor, und
beide fallen nur zusammen mit dem Skill aus:

- **Die Tag-Form.** Erlaubt sind `vX.Y.Z`, `vX.Y.0-insiders.N` und
  `vX.Y.0-develop.N` — die drei Formen, die der Skill vergibt. Alles andere
  bricht den Lauf ab, statt ein Image daraus zu machen.
- **`version` in der Wurzel-`package.json` muss dem Tag entsprechen.** Der
  Skill schreibt die Version und taggt danach; wer von Hand taggt, hat den
  Commit nicht und fliegt hier raus. Die Wurzel ist die einzige Stelle, an der
  die Version steht — die Workspaces bleiben auf `0.0.0`.

Aus dem Tag entstehen neben der vollen Version mitlaufende Tags, damit eine
Installation einem Kanal folgen kann, ohne die Nummern zu kennen: ein Stable
schiebt `X.Y`, `X` und `latest`, ein Vorab-Release nur `insiders`
beziehungsweise `develop`. Nur ein Stable bewegt `latest`.

**Ein kaputtes Dockerfile fällt erst am Tag auf.** Bis zum 22.09.2026 baute
ein CI-Workflow alle vier Images bei jedem Pull Request ohne zu pushen und
fuhr den Stapel danach gegen `/healthz` hoch; mit `ci.yml` ist beides weg. Der
Ersatz ist `bun run images:build` beziehungsweise `bun run stack:up` von Hand —
und für Web und Connector, die im Entwicklungsstapel keinen Dienst haben, ein
`docker build -f apps/<name>/Dockerfile .` aus dem Wurzelverzeichnis.

Das Release selbst entsteht im Job `release`, als letztes und **nach** den
Images: ein Release, das es gibt, während seine Server-Images fehlen, ist eine
Version, von der jemand die Hälfte deployt. **Derselbe Job baut auch die sechs
Clients**, statt sie von einem eigenen entgegenzunehmen. Zwei Jobs können
Dateien nur als Artefakt übergeben, und genau dieses Artefakt war der größte
Posten im Speicher der Organisation: 210 MB je Lauf, sieben Tage lang. Am
22.09.2026 war das Kontingent damit voll und *jeder* Upload schlug fehl —
`v0.1.0-develop.20` hat deshalb Images und kein Release. Die Archive landen
ohnehin am Release, und Release-Assets kosten kein Kontingent. Der Preis ist,
dass die sechs Builds jetzt nach den Images laufen statt daneben. Aus demselben
Grund steht `DOCKER_BUILD_SUMMARY: false` am Image-Job: dessen Build-Record ist
auch nur ein Artefakt, das niemand liest. Nur dieser Job bekommt
`contents: write`, und nur ein Stable bekommt kein `--prerelease` — sonst
trüge ein Insiders-Build das „Latest"-Abzeichen der Repo-Seite.

Genau diese Images laufen im Betrieb (siehe Deployment): die Overlays pinnen
sie mit ihrem Tag und ziehen sie aus der Registry. Gebaut wird ausschließlich
hier, von einem Tag — nirgends sonst und aus keinem Quellbaum.

## Konventionen

- Dokumentation und Antworten auf Deutsch, Code und Commit-Messages auf Englisch.
- Kommentare erklären, **warum** etwas so ist — das Was steht im Code.
- Vor jedem Commit: `bun run check`, `bun run typecheck`, `bun test`.

### Windows-/Mobiloberflächen seit 29.11.2026 (lokaler Teststand)

`management-win32.ts` ist das persistente Windows-Verwaltungsfenster;
`management-desktop.ts` enthält seine unabhängig von HWND testbare Darstellung.
Die vorhandene Named-Pipe-/Task-Architektur bleibt bestehen. Native Windows-
Abnahme steht aus; Cross-Builds sind kein Nachweis für Narrator, DPI oder Tunnel.
`preview-management-win32.ts` startet eine isolierte 100-Geräte-/300-Dienste-Fixture.
Die Mac-Navigation bleibt erhalten. Die zuvor eingefrorenen Farben wurden am
29.11.2026 auf ausdrücklichen Benutzerwunsch durch Max’ Anthrazit-/Türkis-Palette
für macOS, Windows, iOS und Android ersetzt. Die Veröffentlichungsprüfung
liegt gemeinsam im `ManagementController` und bindet Profil und Eingaben.

**Gestaltung wie GTK/macOS (15.12.2026, auf Windows 11 angesehen).** Windows
platziert jedes Steuerelement selbst, deshalb trägt `management-desktop.ts` ein
festes Raster (`SIDEBAR`, Rand 28, Zeilen 34, Abstand 12, Seitenüberschrift
`heading`). GTK nimmt daraus nur Reihenfolge und Zeilen und wählt Kopf und Titel
nach IDs (`HEADER`), nicht nach `y`. Unter Windows:
- **Common Controls 6 per Aktivierungskontext.** bun.exe hat kein Manifest. Ohne
  den Kontext gibt es die Windows-95-Steuerelemente, die kein dunkles Thema
  erreicht. Danach gelten `DarkMode_CFD`/`DarkMode_Explorer` für Combo,
  Listen und Scrollbalken sowie die dunkle Titelleiste per DWM-Attribut 20.
  Bei hohem Kontrast entfällt alles davon, und alle Farben kommen vom System.
- **Buttons, Navigation und Checkboxen sind owner-drawn**, die Liste
  ist `LBS_OWNERDRAWFIXED` mit zwei Zeilen. Felder sitzen randlos in einem Rahmen,
  den der Fensterhintergrund malt. Preis: Narrator hört bei Navigation
  und Checkboxen keinen „aktiviert“-Zustand mehr, nur den Namen.
- Steuerelemente entstehen an ihrer endgültigen Stelle. Werden sie 1×1 erzeugt und
  dann verschoben, nehmen sie ein weißes Pixel mit.
- **Aufnahmen per `PrintWindow` sind unzuverlässig.** Das Tray pumpt in Intervallen,
  daher zeigt eine einzelne Aufnahme zufällig weiße oder fehlende Flächen. Mehrere
  Aufnahmen machen und die saubere nehmen; das echte Fenster ist davon nicht betroffen.

Mobil gibt es Dienste, Geräte, Diagnose und Einstellungen mit adaptiver Navigation.
`WaveNavigation.kt` hält die Android-Navigation, SwiftUI bleibt in `WaveView.swift`.
Großschrift/Dunkelmodus und offene Hardwareprüfungen sind in
`docs/WINDOWS-MOBILE-UI-UMSETZUNG.md` dokumentiert. Kein mobiles Hosting und keine
neue Fernsteuerungs-API. Androids Core-Build setzt 16-KB-ELF-Ausrichtung; der echte
16-KB-Gerätelauf bleibt ausstehend. Testpakete liegen lokal unter
`dist/platform-preview/2026-11-29/`, ohne Store-Upload oder Produktionsfreigabe.


### Verbindliche Produktfarben (29.11.2026)

`design/product-colors.json` ist die gemeinsame Farbquelle. Keine neuen Hexwerte
in Plattform-Views. Desktop importiert `product-colors.ts`; `bun run design:generate`
erzeugt iOS-Farbassets und App-Icon, Android `ProductColors.kt` und Markenfarbe
sowie den Web-Akzent. `bun run design:check` erkennt veraltete Ressourcen und ist
Teil der Tray-Tests. Nach einer Änderung auch `bun run icon` für die Web-Icons.

Türkis bedeutet Aktion/Auswahl, Grün Verbindung, Amber Hinweis, Rot Fehler.
Ein Verbindungssignal ist keine Bestätigung, dass eine Anwendung oder Anmeldung
funktioniert. Helle und dunkle mobile Varianten folgen dem System; auf Windows
haben hohe Kontraste Vorrang. `DESIGN.md` enthält Rollen und Kontrastregeln.
