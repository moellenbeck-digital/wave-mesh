# wave-mesh

Ein selbst hostbares Mesh-VPN auf WireGuard-Basis: Geräte finden sich über einen
Koordinationsserver, verbinden sich direkt per NAT-Hole-Punching und bekommen interne DNS-Namen mit gültigen
Let's-Encrypt-Zertifikaten.

**Status: frühe Entwicklung.** Der Architekturplan steht in
[`docs/PLAN.md`](docs/PLAN.md). M0–M6 und M11 sind umgesetzt; M10 (Mobilgeräte)
wartet noch auf den Lauf auf echter Hardware, M13 (Selbstaktualisierung) auf
den ersten echten Release. Die Plattform-Backends für Windows sind noch nicht
auf echter Hardware geprüft.

## Aufbau

| Pfad | Inhalt |
|---|---|
| `apps/control` | Control-Server: Login, Waves, Node-Registrierung, signierte Netmaps |
| `apps/relay` | STUN-Server und Relay für Verbindungen ohne direkten Pfad |
| `apps/web` | Browser-Oberfläche für Anmeldung, Waves und Geräte |
| `apps/client` | `wave` CLI, Daemon und Installation für Linux, macOS und Windows |
| `apps/tray` | Status und Bedienung über das Tray-Icon |
| `mobile/` | Go-Kern und dünne Hosts für iOS und Android |
| `packages/magicsock` | UDP-Multiplexer vor WireGuard: Kandidaten, Probing, Pfadwahl |
| `packages/disco` | authentifizierte Discovery-Pakete (X25519 + XChaCha20-Poly1305) |
| `packages/dns` | DNS-Codec und Split-DNS-Resolver für die Namen des Waves |
| `packages/i18n` | Sprachauswahl für Deutsch und Englisch |
| `apps/connector` | Cluster-Seite: leitet Dienstadressen an den internen Ingress-Controller |
| `apps/operator` | liest `Ingress`/`HTTPRoute` der Klasse `wave` und meldet die Namen |
| `test/e2e` | Integrationstests: Tunnel im LAN, Hole Punching durch zwei NATs, Relay-Fallback bei symmetrischem NAT |
| `packages/proto` | gemeinsame Zod-Schemas: Netmap, Control-Protokoll, Disco-Framing |
| `spike/m3-holepunch` | Wegwerf-Prototyp, der das NAT-Traversal-Risiko klärt |

## Gratis-Tarif und Selfhosting / Free plan and self-hosting

**Deutsch:** Auf einem gehosteten Server (wave-mesh.org) heißt Gratis: **3 Waves, 3 Personen und 100 Geräte über
alle Waves des Kontos**; offene Einladungen zählen als Personen, wer in mehreren Waves ist, zählt einmal. Ein
Abo hebt die Grenzen an. **Selfhosting ist unbegrenzt**: Ein selbst betriebener Server kennt keinen Tarif,
zeigt keine Quote und wendet keine an. Selfhosting ist kostenlos, der Code quelloffen unter der
[Elastic License 2.0](LICENSE) (ELv2); wave-mesh Dritten als gehosteten oder verwalteten Dienst anzubieten ist
nicht erlaubt, und ELv2 ist keine OSI-konforme Open-Source-Lizenz (siehe „Lizenz“). Mehr:
[`docs/GRATIS-TARIF.md`](docs/GRATIS-TARIF.md).

**English:** On a hosted server (wave-mesh.org), free means **3 waves, 3 people and 100 devices across all waves
of the account**; open invitations count as people, and a person in several waves counts once. A
subscription raises the limits. **Self-hosting is unlimited**: a server you run yourself has no plan, shows
no quota and applies none. Self-hosting is free and the code is source-available under the
[Elastic License 2.0](LICENSE) (ELv2); offering wave-mesh to third parties as a hosted or managed service is
not allowed, and ELv2 is not an OSI-approved open-source license. More: [`docs/FREE-PLAN.md`](docs/FREE-PLAN.md).

## Entwicklung

```bash
bun install
bun test          # Tests
bun run check     # Lint + Format (Biome)
bun run typecheck # tsc --noEmit
bun run db:up     # Postgres in Docker
```

### Control-Server starten

```bash
cp apps/control/.env.example apps/control/.env
bun run db:up
cd apps/control && bun run db:migrate && bun run dev
```

Ein Konto anlegen und `http://localhost:8080` öffnen:

```bash
cd apps/control && bun src/admin.ts set-password du@example.com
```

Anmeldung mit E-Mail und Passwort (Argon2id, keine Passwort-Registrierung —
Konten legt der Betreiber an; die OIDC-Registrierung `/signup` ist standardmäßig aus, `WAVE_SIGNUP_ENABLED`). Alternativ Google-OIDC über
`GOOGLE_CLIENT_ID`/`SECRET`. Der Entwicklungs-Login mit `WAVE_DEV_AUTH=1`
akzeptiert dagegen jede eingegebene Adresse und gehört nur an einen Port, der
nicht öffentlich steht — `WAVE_DEV_AUTH_FROM` beschränkt ihn auf genannte
Netze, und in Produktion ist er immer aus.

Tests brauchen kein Docker — sie laufen gegen ein eingebettetes Postgres
(PGlite) mit denselben Migrationen.

### Client bauen und einrichten

Fertige Binaries für Linux, macOS und Windows auf jeweils amd64 und arm64
hängen an jedem [Release](../../releases); selbst bauen geht so:

```bash
bun run build:client              # ergibt ./dist/wave, ein einzelnes Binary
sudo ./dist/wave install
```

`install` richtet die Maschine ein und kennt keinen Server: es kopiert das
Binary nach `/usr/local/bin`, legt die Gruppe `wave` an (unter macOS per
`dseditgroup`, unter Windows als lokale Gruppe; dort in einer Eingabeaufforderung
mit Administratorrechten), trägt dich ein, schreibt die Dienstdateien und
startet Dienst und Tray-Icon. Die Gruppe gilt erst nach neuer Anmeldung. Beigetreten wird
danach mit `wave login <control-server-url>`, so oft du magst. Die
Alltagsbefehle brauchen kein `sudo` mehr:

```bash
wave up        # verbindet; beim ersten Mal kommt ein Link zum Anmelden
wave status    # bleibt offen und aktualisiert sich, bis Ctrl-C
wave down
```

`wave up` und `wave status` bleiben auf einem Terminal offen und zeichnen sich
im Sekundentakt neu — Pfad, Laufzeit und Handshake-Alter sagen erst etwas, wenn
man sie sich bewegen sieht. Ctrl-C beendet bei `wave status` nur die Anzeige,
die Tunnel laufen weiter. In eine Pipe oder ein `$(...)` schreibt `wave status`
stattdessen einen einzigen Stand und endet, damit kein Skript daran hängen
bleibt; `--once` erzwingt das auch auf dem Terminal.

Der Dienst aktualisiert sich selbst. Sein Control-Server bietet ihm neue
Releases an, er installiert sie nach einer zufälligen Wartezeit von bis zu vier
Stunden und geht von allein zurück, wenn die neue Fassung keinen Server
erreicht. Installiert wird nur, was mit dem Release-Schlüssel signiert ist, den
das Binary mitbringt:

```bash
wave version                     # welche Fassung, und ob eine neuere ansteht
wave update                      # die neuere jetzt statt später
wave update --channel insiders   # ein anderer Kanal, sofern der Server ihn anbietet
wave update --auto-update off    # nur noch anzeigen
```

### Zertifikate für Gerätenamen

Trägt ein Wave ein DNS-Suffix, das dir gehört, bekommen seine Geräte gültige
Let's-Encrypt-Zertifikate auf ihre Namen. Beantwortet wird die
dns-01-Challenge auf einem von zwei Wegen, einmal je Wave gewählt:

Eigentümer und Admins wählen den Provider in der Oberfläche: „Zertifikate:
DNS-Provider“ in der Wave-Karte. Der Server probiert die Zugangsdaten sofort
(ein TXT-Record wird geschrieben und wieder entfernt) und speichert sie erst
dann, verschlüsselt. Auf der Shell geht dasselbe:

```bash
# auf dem Server, einmal je Wave
bun apps/control/src/admin.ts set-dns-provider meinwave manual      # ohne Zugangsdaten
bun apps/control/src/admin.ts set-dns-provider meinwave cloudflare  # fragt den Token ab
bun apps/control/src/admin.ts set-dns-provider meinwave hetzner
bun apps/control/src/admin.ts set-dns-provider meinwave ionos       # <prefix>.<secret>
bun apps/control/src/admin.ts set-dns-provider meinwave inwx        # Konto statt Token

# auf dem Gerät
wave cert --hook 'systemctl reload caddy'
wave certs
```

**`manual` funktioniert bei jedem Hoster.** Der Server nennt den TXT-Record,
du legst ihn in deiner Zone an, und sobald er dort steht — nachgesehen wird bei
den autoritativen Nameservern der Zone, nicht über einen Resolver — läuft die
Ausstellung weiter:

```
$ wave cert

This wave answers dns-01 by hand, so laptop.wave.example.com needs a record first:

  name   _acme-challenge.laptop.wave.example.com
  type   TXT
  value  0Zq8…

Waiting... Ctrl-C is safe: `wave cert` takes the same order up again.
```

Der Preis: **auch jede Erneuerung braucht dann einen Menschen.** Wer das nicht
will, hinterlegt Zugangsdaten für einen der vier Provider — dann läuft alles
Weitere unbeaufsichtigt.

Was die vier voneinander unterscheidet, ist die Art der Zugangsdaten:

| Provider | Zugang | Zu wissen |
|---|---|---|
| `cloudflare` | API-Token, auf eine Zone beschränkbar (Zone / DNS / Edit) | die engste Vollmacht der vier |
| `hetzner` | API-Token des DNS-Kontos | gilt für alle Zonen des Kontos |
| `ionos` | API-Key `<public prefix>.<secret>` | **Hosting** DNS, nicht IONOS Cloud DNS — die beiden haben getrennte APIs, und der Key des einen ergibt beim anderen 401 |
| `inwx` | Benutzername, Passwort und bei aktiver 2FA das TOTP-Shared-Secret | INWX kennt keinen auf eine Zone beschränkten Token: diese Zugangsdaten können alles, was das Konto kann. Ein Sub-Account nur für diese Domain ist der Weg, das einzugrenzen |

`set-dns-provider` fragt die Teile einzeln ab; aus einer Pipe nimmt INWX sie als
JSON (`{"user":…,"password":…,"totpSecret":…}`), weil ein Rohr nur einmal
gelesen wird. `"sandbox": true` spricht statt der Registry INWX' Testsystem an.

Für eine Maschine, die mehrere Dienste bedient, gibt es ein Wildcard-Zertifikat
— aber nur, wenn der Betreiber sie dafür freigibt:

```bash
bun apps/control/src/admin.ts allow-wildcard meinwave proxy   # auf dem Server
wave cert --wildcard                                          # auf dem Gerät
```

Es trägt `*.meinwave.example.com` und den Namen der Zone selbst. Die Freigabe
ist ausdrücklich, weil ein Wildcard keinem Gerät gehört, sondern allen: wer
seinen Schlüssel hat, kann jeder Name im Wave sein. Dafür landen die einzelnen
Gerätenamen nicht in den öffentlichen CT-Logs.

Der private Schlüssel entsteht auf dem Gerät und bleibt dort — zum Server geht
nur der Zertifikatsantrag, zurück kommt die Kette. Erneuert wird vom Dienst, in
dem Fenster, das die CA vorschlägt (ARI). Für einen Provider-Token braucht der
Server `WAVE_DNS_SECRET` (32 Bytes base64), womit der Token verschlüsselt
abgelegt wird; ohne den Wert verweigert `set-dns-provider` ihn — `manual`
braucht ihn nicht, da gibt es nichts zu speichern. Vorgabe ist das
Staging-Verzeichnis von Let's Encrypt — auf die echte Ausstellung schaltet
`WAVE_ACME_DIRECTORY` um. Ohne eigene Domain bleibt der Platzhalter unter
`.internal`, und dafür kann es öffentliche Zertifikate prinzipiell nicht geben.

Dasselbe Binary ist auch der Dienst und das Tray — `wave daemon` und
`wave tray` laufen im Vordergrund, und genau die ruft die erzeugte
Dienstdatei auf. `sudo wave uninstall` entfernt den Dienst wieder; Binary und
Schlüssel bleiben liegen.

Ohne Einrichtung erledigt die CLI die Arbeit selbst und muss als root laufen:

```bash
sudo ./dist/wave up --control http://localhost:8080
```

Der Tunnel lebt dann so lange wie der Prozess — der MagicSock besitzt den
öffentlichen UDP-Port. Für andere Plattformen:

```bash
cd apps/client && bun build --compile --external x11 --target=bun-darwin-arm64 src/cli.ts --outfile ../../dist/wave-macos
```

Bei einer Installation aus dem Release-Archiv nimmt `wave install` das
beigelegte `wireguard-go`. Wer direkt aus dem Quellcode startet, stellt es im
`PATH` bereit oder setzt `WAVE_WIREGUARD_GO`.

### Dienste aus einem Kubernetes-Cluster

Ein interner Dienst kann im Wave erreichbar sein und sonst nirgends. Dafür geht
je Cluster ein **Connector** in den Wave — ein ganz gewöhnliches Gerät —, und
jeder freigegebene Name bekommt eine eigene Adresse aus dem Wave:

```bash
bun apps/control/src/admin.ts auth-key meinwave connector --reusable   # auf dem Server

cd deployment/cluster/overlays/example   # im Cluster
cp secret.env.example secret.env         # den Schlüssel eintragen
kubectl apply -k .
```

Danach genügt ein gewöhnlicher Ingress:

```yaml
spec:
  ingressClassName: wave
  rules:
    - host: grafana.meinwave.example.com
```

Der Operator im Cluster liest ihn, der Control-Server vergibt Namen und Adresse,
und jedes Gerät im Wave löst `grafana.meinwave.example.com` auf und routet es
durch den Tunnel. Von außen führt kein Weg dorthin: der Connector hat keinen
eingehenden Port, und der interne Ingress-Controller nur eine ClusterIP.

**Im Cluster gefahren ist das noch nicht** — die Regeln und der Operator sind
gegen Fakes getestet, nicht gegen echtes Kubernetes.

### Dienste ohne Cluster: Connector auf einer Synology

Der Connector läuft auch als Docker-Projekt auf einem NAS, ohne Kubernetes und
ohne Operator: die Namen stehen in `WAVE_SERVICES`, gefiltert und
weitergeleitet wird ohne nftables mit iptables. Anleitung:
[deploy/synology/README.md](deploy/synology/README.md).

### Lokale Dienste nur im Wave

Auf macOS: **Wave verwalten → Private Dienste**, einen Namen und zum Beispiel
`http://localhost:3000` eingeben, dann **In diesem Wave freigeben**.
Die Anwendung bleibt auf Loopback gebunden; der Daemon bietet sie über eigene
Dienstadressen im ausgewählten Wave an. Die signierten Mitgliedschafts- und
Portregeln gelten auch auf Plattformen ohne Kernel-Paketfilter.

```bash
wave serve app http://localhost:3000 --control <Profil-ID>
wave serve --list --control <Profil-ID>
wave serve --remove app --control <Profil-ID>
```

Bei nur einem Profil ist `--control` optional. Die fertige Adresse liefert der
Server, beispielsweise `http://app.meinwave.example.com`; sie erscheint auch
bei den Diensten des Geräts im Browser und auf den anderen Clients.
Dieser Modus verwendet HTTP im verschlüsselten WireGuard-Tunnel. Er stellt
keinen HTTPS-Sicherheitskontext für Browser-APIs bereit. Als Ziel sind nur
Loopback-Adressen mit ausdrücklichem Port erlaubt, auch mit geprüftem HTTPS.

Voraussetzung: neuer Control-Server mit Migration **0028**, dazu der neue
Daemon. Connector- und lokale Dienste werden getrennt verwaltet. Ein älterer
Server lehnt den neuen Endpunkt ab, statt bestehende Connector-Namen zu ersetzen.

### Ein Dienst im offenen Netz: der Pier

Auf macOS bietet **Wave verwalten → Öffentliche Dienste** denselben Ablauf:
lokales Ziel und Namen eingeben, mit HTTPS veröffentlichen, gegebenenfalls die
angezeigten DNS-TXT-Einträge setzen und das Zertifikat erneut anfordern.
Die Oberfläche unterscheidet einen bereiten lokalen Listener von einer extern
geprüften öffentlichen Verbindung. **Lokales Ziel prüfen** baut nur eine
TCP-/TLS-Verbindung auf; die Anmeldung der Anwendung wird dabei nicht geprüft.

Ein Gerät kann einen Namen in der Pier-Zone des Waves (`app.pier.meinwave.example.com`)
aus dem Internet erreichbar machen — ohne eingehenden Port, feste Adresse oder
Portfreigabe. Ein **Pier-Knoten** (Image `wave-pier`) liest nur den Namen aus dem
Verbindungsaufbau und reicht die Verbindung durch den Wave an das Gerät weiter;
die Verschlüsselung endet auf dem Gerät, mit dessen eigenem Zertifikat. Der Pier
hält keinen Schlüssel und sieht keinen Klartext.

```bash
# Betreiber, auf dem Server — einmal je Wave, dann je Gerät
bun apps/control/src/admin.ts set-pier   meinwave wave-pier-0 --ipv4 <öffentliche Adresse>
bun apps/control/src/admin.ts allow-pier meinwave laptop

# Besitzer, auf dem Gerät
wave expose app http://localhost:3000         # → app.pier.meinwave.example.com
wave cert   app.pier.meinwave.example.com     # beim ersten Mal: noch kein Zertifikat
wave pier status                              # läuft der Proxy? wenn nicht: warum
wave expose --remove app
```

`<url>` ist `http(s)://host:port` auf dem Gerät oder in seinem LAN. Der Anspruch
steht auch ohne Zertifikat; der Proxy öffnet, sobald eines den Namen deckt
(`wave expose` nennt den nächsten Schritt). Den öffentlichen Eintrag
`*.pier.meinwave.example.com` schreibt `set-pier` einmal über die Provider-API des
Waves — oder nennt ihn, wenn die Zone von Hand gepflegt wird; eine Freigabe schreibt
danach nichts mehr ins DNS. Im Wave selbst löst der Name direkt auf die Wave-Adresse
des Geräts auf. Entziehst du die Erlaubnis (`deny-pier`) oder nimmst einen Namen
heraus, ist er sofort nicht mehr erreichbar; ein schon ausgestelltes Zertifikat läuft
bis zu seinem Ablauf weiter.

Den Pier-Knoten startest du im Cluster oder auf einer eigenen Maschine:

```bash
bun apps/control/src/admin.ts auth-key meinwave pier --reusable   # auf dem Server

cd deployment/pier/overlays/example      # dort, wo die öffentliche Adresse liegt
cp secret.env.example secret.env         # den Schlüssel eintragen
kubectl apply -k .
```

Ein Ingress leitet **alles** auf TCP 443 per SNI-Durchleitung an den Pod
(`deployment/pier/base/ingress.example.yaml`); seine Adresse ist die, die
`set-pier` bekommt.

**Behandle den Pier-Knoten wie einen Bastion-Host.** Er ist Mitglied des Waves
und hat eine öffentliche Adresse. Solange keine Policy ihn zurückhält, ist seine
Übernahme ein Fuß in der Tür zum ganzen Wave: eigene Maschine oder eigener
Cluster, sonst läuft dort nichts. Der Proxy auf dem Gerät lauscht nur auf dessen
Wave-Adresse, nie im LAN.

**Nicht geprüft:** der Pier an einem echten Ingress über das Internet und das
gebaute Image — die Tests laufen über Loopback.

## Mitmachen und Probleme melden

Fehler und Funktionswünsche gehören in die [GitHub-Issues](../../issues). Für
Änderungen am Code stehen Ablauf und Prüfungen in [CONTRIBUTING.md](CONTRIBUTING.md).
Sicherheitslücken bitte gemäß [SECURITY.md](SECURITY.md) melden, nicht als
öffentliches Issue. Die Dokumentation liegt im Repository; ein Wiki wird nicht
verwendet. Tickets für dieses Repository laufen über das GitHub-Projekt „wave-mesh“ (Projekt 7).

## Lizenz

© 2026 Robin Lenz. Lizenziert unter der [Elastic License 2.0](LICENSE) (ELv2).
Benutzen, verändern und weitergeben ist erlaubt, auch im eigenen Unternehmen.
Nicht erlaubt ist, wave-mesh Dritten als gehosteten oder verwalteten Dienst
anzubieten. Der Quellcode ist einsehbar, sobald das Repository veröffentlicht
wird; ELv2 ist wegen dieser Nutzungseinschränkung **keine OSI-konforme
Open-Source-Lizenz**.
