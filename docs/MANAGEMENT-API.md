# Management-API (Service-Token)

Ein externer Dienst – etwa der Aktivierungsdienst eines Launchers – kann die **Mitglieder** eines Waves und
deren **ACL-Gruppen** automatisch verwalten und **Einmal-Pre-Auth-Keys** für Geräte der Mitglieder ausstellen,
ohne Web-Sitzung und ohne Datenbankzugriff. Dafür bekommt jedes
Wave **Service-Tokens**, die Owner und Admins verwalten, und eine versionierte REST-API unter
`/api/v1/waves/{wave}/…` mit `Authorization: Bearer <token>`.

Die maschinenlesbare Beschreibung steht in [`management-api.openapi.yaml`](management-api.openapi.yaml).
Fehlermeldungen der API sind Englisch (wie das übrige Maschinenprotokoll); der `code` ist der Vertrag.

## Token anlegen

**Weboberfläche:** Übersicht → beim Wave „Service-Tokens: API-Zugang →“ (nur Owner und Admins sehen den Link;
normale Mitglieder bekommen 404). Name, Bereiche und Laufzeit wählen, „Token erzeugen“. Der Klartext erscheint
**genau einmal** – er steht nur im Speicher der Seite, nie in einer URL, und lässt sich nicht wieder auslesen.
Verloren? Widerrufen und ein neues erzeugen.

**Shell** (`wave-admin`, Ausgabe wie bei den Pre-Auth-Keys):

```bash
wave-admin service-token  <wave> activation --scopes members:write,acl-groups:write [--days 90]
wave-admin service-token  <wave> kiosk --scopes auth-keys:write --tags tag:kiosk
wave-admin service-tokens <wave>
wave-admin revoke-service-token <wave> <id|name>
```

| Eigenschaft | Bedeutung |
|---|---|
| Name | Kleinbuchstaben, Ziffern, `.`, `-`, `_`. Im Audit-Log heißt das Token `token:<name>`. Unter den gültigen Tokens eines Waves eindeutig; ein widerrufener Name wird wieder frei. |
| Bereiche | `members:write`, `acl-groups:write`, `auth-keys:write` (Pre-Auth-Keys ausstellen). **Lesen darf jedes gültige Token** des Waves. |
| Laufzeit | 90 Tage, höchstens 365. Abgelaufene Tokens liefern 401. |
| Tags | Nur mit `auth-keys:write`: die Tags, die Keys dieses Tokens ihren Geräten geben dürfen (`--tags`, in der Weboberfläche ein Feld). Ohne Angabe keine. |
| Ersteller | Ein Token gilt nur, solange sein Ersteller den Wave verwaltet (Owner oder Admin). Wird er entfernt, zum Mitglied gemacht oder löscht er sein Konto, werden seine Tokens widerrufen, und eine spätere Beförderung bringt sie nicht zurück. Verliert er die Rolle auf anderem Weg, lehnt die API mit 401 `token_creator_gone` ab. Per Shell erzeugte Tokens haben kein Konto dahinter und gelten für den Operator. |
| Speicherung | Nur der SHA-256 des Tokens, dazu Name, Bereiche, Ablauf, erstellt von/am, widerrufen am, zuletzt benutzt. Das Token beginnt mit `wavetoken-`, damit ein Secret-Scanner es erkennt. |

Ein Token gilt **nur für sein Wave**. Mit dem Token eines anderen Waves antwortet die API mit 403.

## Aufrufe

Im Folgenden `$API=https://control.example.net/api/v1/waves/<wave-id>` und `$TOKEN=wavetoken-…`.

```bash
# Mitglieder und offene Einladungen
curl -H "Authorization: Bearer $TOKEN" $API/members

# Mitglied aufnehmen (Konto vorhanden: sofort Mitglied; sonst Einladung)
curl -X PUT -H "Authorization: Bearer $TOKEN" $API/members/max@example.com
# → {"result":"added","email":"max@example.com","role":"member"}
# → {"result":"invited","email":"…","role":"member","inviteUrl":"…/invite/…","expiresAt":"…"}
# → {"result":"unchanged","email":"…","state":"member"}   (oder "invited": Einladung läuft schon)

# Mitglied entfernen (samt Geräten) bzw. Einladung widerrufen
curl -X DELETE -H "Authorization: Bearer $TOKEN" $API/members/max@example.com
# → {"result":"removed","removedDevices":2} | {"result":"revoked"} | {"result":"unchanged"}

# ACL-Gruppen mit Mitgliedern
curl -H "Authorization: Bearer $TOKEN" $API/acl-groups

# Einen Eintrag einer Gruppe setzen oder entfernen
curl -X PUT    -H "Authorization: Bearer $TOKEN" $API/acl-groups/friends/members/max@example.com
curl -X DELETE -H "Authorization: Bearer $TOKEN" $API/acl-groups/friends/members/max@example.com

# Einmal-Pre-Auth-Key für ein Gerät eines Mitglieds (Bereich auth-keys:write)
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
     -d '{"minutes":10,"hostname":"lobby-pc","tag":"tag:kiosk"}' $API/members/max@example.com/auth-keys
# → 201 {"id":"ak_…","authKey":"wavekey-…","expiresAt":"…","email":"max@example.com"}
```

Die E-Mail-Adresse steht URL-kodiert im Pfad (`%40` für `@` geht ebenso). Beim Gruppennamen ist `friends`
dasselbe wie `group:friends`.

### Verhalten, auf das man sich verlassen kann

- **Idempotent.** Ein wiederholter Aufruf endet im selben Zustand, antwortet 200 mit `"result":"unchanged"`
  und schreibt nichts: keine neue Policy-Version, keine Netzkarten-Verteilung, keinen Audit-Eintrag.
  `DELETE` auf Nichtvorhandenes ist 200 `unchanged`.
- **Gleichzeitige Aufrufe überschreiben sich nicht.** Jede Änderung liest den Stand unter einer Zeilensperre in
  derselben Transaktion, in der sie schreibt (Wave-Zeile für Mitglieder, Policy-Zeile für Gruppen).
- **Rolle.** Über die API gibt es nur `member`. Eine andere Rolle im Body → 422 `role_not_allowed`.
- **Owner und Admins sind tabu.** `PUT` (Herabstufen) und `DELETE` auf einen Owner oder Admin → 403
  `protected_member`.
- **Welches Konto.** Direkt aufgenommen wird nur ein Konto, das die Adresse bestätigt hat — dieselbe Regel wie
  beim Annehmen einer Einladung. Konten mit derselben, aber unbestätigten Adresse (ein Anbieter, der Adressen
  nicht prüft) bekommen stattdessen eine Einladung, die sich nur mit Nachweis annehmen lässt. Zwei bestätigte
  Konten mit derselben Adresse: 409 `ambiguous_account`. `DELETE` entfernt jedes Mitgliedskonto der Adresse.
- **Einladung.** Gibt es kein bestätigtes Konto, wird eingeladen (Rolle `member`, 7 Tage). Der Link steht nur in dieser
  einen Antwort (`inviteUrl`); ein Wiederholungsaufruf sagt `unchanged` und kann ihn nicht erneut nennen. Als
  Einlader steht der Ersteller des Tokens in der Einladung, bei einem per Shell erzeugten Token der Owner.
  Personen- und Platzgrenzen gelten wie bei der Weboberfläche (409 `people_limit`, `seat_limit`).
- **ACL-Gruppen.** Geändert wird nur der eine Eintrag in `groups` des Policy-Dokuments; danach läuft dieselbe
  Prüfung wie bei `set-acl`. Ist das Ergebnis ungültig: 422 `invalid_policy` mit `errors`, gespeichert wird nichts.
  Eine fehlende Gruppe wird angelegt; eine geleerte bleibt bestehen, damit Regeln, die sie nennen, gültig bleiben.
  Nach einer Änderung gehen neue Netzkarten an die Geräte.
- **Ohne Policy** (alle sehen alle) gibt es kein Dokument, das man ändern könnte: `PUT` auf eine Gruppe → 409
  `no_policy`. Sonst würde ein Anlegen aus dem offenen Netz ein „niemand erreicht niemanden“ machen. Eine
  Policy legt ein Owner oder Admin an.
- **Audit.** Jede Änderung steht im Audit-Log des Waves (`member.add`, `invite.create`, `member.remove`,
  `invite.revoke`, `acl.group.add`, `acl.group.remove`) mit `token:<name>` als Akteur; Erzeugen und Widerrufen
  eines Tokens als `service-token.create` / `service-token.revoke` (Akteur: der Nutzer bzw. `shell:<user>`).
  `unchanged` erzeugt keinen Eintrag.
- **Rate-Limit.** Je Token 120 Aufrufe pro Minute (`WAVE_API_RATE_LIMIT`). Darüber: 429, `code`
  `rate_limited`, Header `Retry-After` (Sekunden bis zum Fensterende). Das Limit ist im Speicher des
  Control-Servers und zählt pro Prozess – wie alles dort läuft Control mit einer Replika.

## Pre-Auth-Keys für Geräte von Mitgliedern

`POST /api/v1/waves/{wave}/members/{email}/auth-keys` stellt einen Key für **ein Gerät dieser Person** aus. Der
Aktivierungsdienst reicht ihn an den Launcher weiter; das Gerät meldet sich damit per
`login {controlUrl, authKey}` an – ohne Browser-Freigabe. Das Gerät gehört der Person, nicht dem Dienst: Es
erscheint in der Weboberfläche unter ihr, und die ACLs gelten für sie.

Body (alles optional, JSON-Objekt):

| Feld | Bedeutung |
|---|---|
| `minutes` | Gültigkeit in Minuten, Standard 10, ganze Zahl von 1 bis 60 – sonst 400 `invalid_minutes`. |
| `hostname` | Name des Geräts im Wave (DNS-Label, Kleinbuchstaben/Ziffern/`-`; sonst 400 `invalid_hostname`). Ist er vergeben, hängt Control wie bei jedem Gerät eine Zahl an. Ohne Angabe nennt sich das Gerät selbst. |
| `tag` | Geräte-Tag, z. B. `tag:kiosk` (sonst 400 `invalid_tag`). Wie jedes Tag: Die Policy beurteilt das Gerät dann nur nach dem Tag, nicht mehr als Gerät seines Nutzers. Nur Tags, die dem Token beim Anlegen gegeben wurden, sonst 403 `tag_not_allowed` (mit `allowed`). |
| `reusable` | Wird nicht angenommen (422 `reusable_not_allowed`). Ein Key aus der API gilt immer genau einmal. |

Antwort 201: `{ id, authKey, expiresAt, email }`, Header `Cache-Control: no-store`. **Den Klartext (`wavekey-…`)
gibt es nur in dieser Antwort**; Control speichert nur den SHA-256. Jeder Aufruf stellt einen neuen Key aus (nicht
idempotent).

- **Nur Mitglieder.** Ist die Person kein Mitglied des Waves (auch bei offener Einladung) oder hat ihr
  Mitgliedskonto die Adresse nie bestätigt: 409 `not_member`, es wird nichts eingeladen. Der Dienst nimmt sie
  vorher mit `PUT /members/{email}` auf.
- **Nicht für Owner und Admins** (403 `protected_member`). Ein Gerät von ihnen trüge ihre Rolle in die Policy
  (`user:`, `role:`), und ein Token, das auch ein Admin anlegen kann, gäbe sie damit weiter. Ihre Geräte geben
  sie selbst im Browser frei.
- **Einlösen** geht den vorhandenen Weg (`POST /v1/machine/register` mit `authKey`): Das Gerät wird der Person
  aus dem Key zugeordnet, Hostname und Tag aus dem Key werden übernommen. Ein zweites Gerät mit demselben Key, ein
  abgelaufener oder widerrufener Key und die Pause des Waves lehnen ab (403). Wurde die Person inzwischen aus
  dem Wave entfernt, ist auch ihr Key wertlos.
- **Gerätelimit und Billing** gelten beim Einlösen wie bei der Browser-Freigabe. Wird das Gerät abgelehnt
  (`device_limit`), bleibt der Key unverbraucht und kann später noch eingelöst werden.
- **Audit.** Beim Ausstellen `auth-key.create` (Akteur `token:<name>`, Ziel die E-Mail-Adresse, Detail `authKey`
  = Key-Id und `expiresAt`), beim Einlösen `device.enrol` (Akteur `auth-key:<id>`, Detail `authKey`, `user` und
  `issuedBy` = `token:<name>`). Der Klartext steht nie im Log.
- Rate-Limit und Fehlercodes sind dieselben wie bei den übrigen Endpunkten.

## Fehler

JSON `{ "code": "…", "message": "…" }`, je nach Fall mit Zusatzfeldern.

| Status | `code` | Wann |
|---|---|---|
| 401 | `token_missing`, `token_invalid`, `token_revoked`, `token_expired`, `token_creator_gone` | Kein, unbekanntes, widerrufenes oder abgelaufenes Token, oder sein Ersteller verwaltet den Wave nicht mehr (Header `WWW-Authenticate: Bearer`) |
| 403 | `wrong_wave` | Gültiges Token, aber für ein anderes Wave |
| 403 | `missing_scope` | Dem Token fehlt der Bereich (`scope` nennt ihn) |
| 403 | `protected_member` | Owner/Admin soll entfernt oder herabgestuft werden oder einen Key bekommen |
| 403 | `tag_not_allowed` | Das Tag wurde dem Token nicht gegeben (`allowed` nennt die erlaubten) |
| 400 | `invalid_email`, `invalid_group`, `invalid_json`, `invalid_minutes`, `invalid_hostname`, `invalid_tag` | Ungültige Eingabe |
| 404 | `not_found` | Unbekannter Endpunkt |
| 409 | `no_policy`, `no_inviter`, `people_limit`, `seat_limit`, `not_member`, `ambiguous_account` | Zustand verhindert die Änderung (`not_member`: kein Key für Nicht-Mitglieder; `ambiguous_account`: mehrere bestätigte Konten zur Adresse) |
| 422 | `role_not_allowed`, `reusable_not_allowed`, `invalid_policy` | Rolle nicht erlaubt; wiederverwendbarer Key verlangt; Policy danach ungültig |
| 429 | `rate_limited` | Limit überschritten (`Retry-After`) |

## Sicherheit

Ein Token mit `members:write` kann Personen in das Wave einladen und aufnehmen, eines mit `auth-keys:write` Geräten
den Zugang ins Wave eröffnen – behandle es wie ein Passwort:
nur im Geheimnisspeicher des Dienstes, kurze Laufzeit, einen Namen je Dienst, bei Verdacht sofort widerrufen
(Weboberfläche oder `revoke-service-token`). Es wirkt sofort. Die Tokens sind auch kein Web-Login:
`/api/waves/{id}/…` (Sitzung) lehnt sie ab, und die Verwaltung der Tokens selbst geht nur mit einer Sitzung als
Owner/Admin.

# Betreiber-API (Server-Token)

Ein externer **Provisioner** legt pro Abo ein eigenes Wave an – ohne Handarbeit auf dem Control-Server
(`admin.ts create-wave`, `auth-key --reusable`, `service-token`). Dafür gibt es einen eigenen Block unter
`/api/v1/server/…` mit einem **Server-Token**, das an kein Wave gebunden ist. Er ist getrennt von der
Wave-API oben (W1): Ein **Service-Token gilt hier nicht** (401 `token_invalid`), ein **Server-Token gilt in W1
nicht**. Beschreibung der Aufrufe: [`management-api.openapi.yaml`](management-api.openapi.yaml) (Pfade `/server/…`).

Die Betreiber-API erreicht nur Waves, die sie **selbst angelegt hat**. Ein von Hand angelegtes Wave ist für sie
„nicht gefunden“ (404 `wave_not_found`), auch mit gültiger Wave-ID.

## Netzsperre: standardmäßig zu

`SERVER_API_ALLOWED_CIDRS` (kommagetrennte IPv4-CIDRs, z. B. `203.0.113.0/24,198.51.100.7/32`) sagt, **von wo**
die API aufrufbar ist. **Leer oder nicht gesetzt lehnt sie jede Anfrage ab** (403 `network_not_allowed`),
auch mit gültigem Token; das Token wird gar nicht erst geprüft. Maßgeblich ist die Adresse des Sockets, hinter
einem Reverse Proxy die des Clients nach `WAVE_TRUSTED_PROXIES` – nie ein Header, den der Aufrufer selbst
schreibt. Ein ungültiger Eintrag hält den Server beim Start an. IPv6-Bereiche gibt es nicht.

Weitere Einstellung: `SERVER_API_RETENTION_DAYS` (Standard 30, mindestens 1) – so lange bleibt ein per API
gelöschtes Wave erhalten.

## Server-Token anlegen

Nur auf der Shell (`wave-admin`); die Weboberfläche kennt sie nicht, weil sie zu keinem Wave gehören.

```bash
wave-admin server-token  provisioner --scopes waves:read,waves:write,connector-keys:write,device-keys:write,service-tokens:write [--days 90] [--tags tag:kiosk,tag:edge]
wave-admin server-tokens
wave-admin revoke-server-token <id|name>
```

| Eigenschaft | Bedeutung |
|---|---|
| Name | Kleinbuchstaben, Ziffern, `.`, `-`, `_`. Im Audit-Log heißt der Akteur `server-token:<name>`. Unter den gültigen Server-Tokens eindeutig; ein widerrufener Name wird wieder frei. |
| Bereiche | `waves:read` (Wave abfragen), `waves:write` (anlegen, pausieren/fortsetzen, löschen), `connector-keys:write`, `device-keys:write` (Einmal-Schlüssel für Geräte), `service-tokens:write`. **Auch Lesen ist ein Bereich.** |
| Tags | `--tags tag:a,tag:b`: die Tags, die dieses Token einem Gerät über `device-keys` geben darf; nur zusammen mit dem Bereich `device-keys:write`. Ohne `--tags` ist kein Tag erlaubt. `server-tokens` zeigt sie hinter den Bereichen. |
| Laufzeit | 90 Tage, höchstens 365. Danach 401 `token_expired`. |
| Speicherung | Nur der SHA-256; der Klartext erscheint genau einmal. Das Token beginnt mit `waveserver-`. |
| Rate-Limit | `WAVE_API_RATE_LIMIT` Aufrufe pro Minute **je Server-Token** (Standard 120), danach 429 `rate_limited` mit `Retry-After`. |

Reihenfolge der Prüfungen: Netz → Token → Rate-Limit → Bereich.

## Aufrufe

Im Folgenden `$API=https://control.example.net/api/v1/server` und `$TOKEN=waveserver-…`.

```bash
# Wave anlegen (idempotent über external_id)
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" $API/waves \
  -d '{"external_id":"sub_123","name":"acme","dns_suffix":"acme.example.com","owner_email":"owner@example.com"}'
# → 201 {"waveId":"w_…","externalId":"sub_123","name":"acme","domain":"acme.example.com","prefixLength":16,
#        "state":"active","deleteAfter":null,"owner":{"email":"owner@example.com","status":"member"},"createdAt":"…"}
# Zweiter gleicher Aufruf → 200 mit derselben waveId.

# Wave mit kleinerem Adressblock anlegen (/22 statt /16: 1021 statt 65533 Adressen, dafür viel mehr Waves im Container)
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" $API/waves \
  -d '{"external_id":"sub_125","name":"kiosk","dns_suffix":"kiosk.example.com","owner_email":"owner@example.com","prefix_length":22}'
# → 201 {…Wave wie oben…, "prefixLength":22}
# Ungültig (15, 27, "abc", 22.5) → 422 {"code":"invalid_prefix_length","field":"prefix_length"}; es entsteht nichts.

# Wave mit Start-Policy anlegen (ohne `policy` startet es offen: jedes Gerät erreicht jedes andere)
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" $API/waves \
  -d '{"external_id":"sub_124","name":"efb","dns_suffix":"efb.example.com","owner_email":"owner@example.com",
       "policy":{"acls":[{"src":["tag:efb-admin"],"dst":["svc:*"],"ports":["tcp:443"]},
                         {"src":["tag:efb-user"],"dst":["svc:assistent"],"ports":["tcp:443"]}]}}'
# → 201 {…Wave wie oben…, "warnings":["no device wears tag:efb-admin (yet)", …]}
# Ungültige Policy → 422 {"code":"invalid_policy","field":"policy","errors":[…]}; es entsteht nichts.

# Zustand abfragen
curl -H "Authorization: Bearer $TOKEN" $API/waves/by-external-id/sub_123          # (auch: GET $API/waves/<wave-id>)

# Wiederverwendbarer Connector-Schlüssel (Standard-Tag tag:connector)
curl -X POST -H "Authorization: Bearer $TOKEN" $API/waves/<wave-id>/connector-keys
# → 201 {"id":"ak_…","authKey":"wavekey-…","tag":"tag:connector","reusable":true,"expiresAt":"…","waveId":"w_…"}

# Einmal-Schlüssel für das erste Gerät (Pflicht-Tag, 10 Minuten gültig)
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  $API/waves/<wave-id>/device-keys -d '{"tag":"tag:kiosk","minutes":10,"hostname":"laden-1"}'
# → 201 {"id":"ak_…","authKey":"wavekey-…","tag":"tag:kiosk","reusable":false,"hostname":"laden-1","expiresAt":"…","waveId":"w_…"}

# Service-Token für W1 (Bereiche wie dort, optional Tags)
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  $API/waves/<wave-id>/service-tokens -d '{"name":"activation","scopes":["members:write"],"days":90}'
# → 201 {"id":"st_…","name":"activation","token":"wavetoken-…","scopes":["members:write"],"tags":[],"expiresAt":"…","waveId":"w_…"}

# Pausieren und fortsetzen
curl -X PUT -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  $API/waves/<wave-id>/state -d '{"state":"suspended"}'     # oder "active"
# → 200 {"result":"changed"|"unchanged", …Wave…}

# Löschen (nach der Aufbewahrungsfrist endgültig)
curl -X DELETE -H "Authorization: Bearer $TOKEN" $API/waves/<wave-id>
# → 200 {"result":"deleting"|"unchanged","state":"deleting","deleteAfter":"2026-…", …}
```

### Wave anlegen: Felder und Verhalten

| Feld | Bedeutung |
|---|---|
| `external_id` | Id des Provisioners (z. B. Abo-Id), 1–128 Zeichen aus Buchstaben, Ziffern und `. _ : @ -`. Schlüssel der Idempotenz. |
| `name` | Wave-Name. Wird wie überall normalisiert (Kleinbuchstaben, `a-z0-9-`, höchstens 24 Zeichen, beginnt mit Buchstaben). |
| `dns_suffix` | Domain des Waves; muss eindeutig sein und darf nicht in der Domain des geteilten Piers liegen. |
| `owner_email` | Adresse des Owners. |
| `prefix_length` | Optional. Die Größe des Adressblocks (IPv4) als **ganze Zahl von 16 bis 26**; Standard und ohne Angabe 16. Siehe „Blockgröße“ unten. |
| `policy` | Optional. Die Start-Policy des Waves, dasselbe Dokument wie im ACL-Editor (`acls`, optional `groups`). Fehlt das Feld (oder ist es `null`), startet das Wave ohne Policy, also offen. |

- **Owner.** Wie bei einem bezahlten Kauf: Gibt es ein Konto mit bestätigter Adresse, ist es der Owner
  (`owner.status` = `member`). Sonst besitzt ein Platzhalter-Konto zur Adresse das Wave, und es liegt eine **offene
  Einladung** (Rolle Admin, 7 Tage gültig) für die Adresse bereit (`owner.status` = `invited`); wer sich mit der
  Adresse anmeldet, findet das Wave. Es gibt kein Passwort und keinen Link in der Antwort.
- **Idempotent.** Derselbe Aufruf noch einmal liefert **dasselbe Wave mit 200** (statt 201); es entsteht nichts
  Neues und kein weiterer Audit-Eintrag. Gleichzeitige Aufrufe ergeben ein Wave. Verglichen werden `name`,
  `dns_suffix`, `owner_email` in normalisierter Form und `prefix_length`.
- **Start-Policy.** Die Policy wird mit derselben Prüfung beurteilt wie im ACL-Editor (`checkPolicy`). Ungültig:
  422 `invalid_policy` mit `errors` (und `field: "policy"`); dabei entsteht nichts – kein Wave, kein
  Platzhalter-Konto, keine Zeile für die `external_id`. Wave und Policy entstehen in **einer Transaktion**, das
  Wave ist also nie, auch nicht kurz, offen. **Warnungen** (ein Tag, das noch kein Gerät trägt; ein Dienst, der noch
  nicht gemeldet ist) blockieren nichts, denn beim Anlegen gibt es weder Geräte noch Dienste; sie stehen bei 201 als
  `warnings` in der Antwort (nur wenn `policy` mitgegeben wurde). Die Policy ist Version 1; im Audit-Log steht ein
  Eintrag `acl.set` mit dem ganzen Dokument und dem Server-Token als Akteur.
- **Idempotenz mit Policy.** Die Policy gehört nur zum **Anlegen**. Kommt dieselbe `external_id` noch einmal, mit
  oder ohne `policy`, auch mit einer anderen, antwortet die API 200 mit dem bestehenden Wave und lässt dessen Policy
  **unverändert**; eine später im ACL-Editor geänderte Policy wird also nie überschrieben. `policy` zählt nicht zu den
  Feldern, die einen Konflikt (409) auslösen. Eine ungültige Policy wird auch bei einer Wiederholung mit 422
  abgelehnt. Die Policy nachträglich über die Betreiber-API zu ändern, ist nicht vorgesehen.
- **Blockgröße (`prefix_length`).** Jedes Wave bekommt einen eigenen IPv4-Block aus `WAVE_IPV4_CONTAINER`. Bisher
  war das immer ein `/16` (65 533 nutzbare Adressen); damit passen in ein `/12` nur 16 Waves. Mit `prefix_length`
  wählt der Betreiber den Block kleiner: `22` gibt ein `/22` (1 021 Adressen), `24` ein `/24` (253), `26` ein `/26`
  (61). Nutzbar ist jeweils die Blockgröße minus drei: Netz-, Broadcast- und Resolver-Adresse (Offset 53, sie muss
  im Block liegen, darum ist `26` die Obergrenze) gehören keinem Gerät. **Die Größe lässt sich später nicht
  ändern**, auch nicht über die Betreiber-API; ein Wave, das wächst, braucht von Anfang an genug Platz. Und **nicht
  nur Geräte belegen Adressen: auch jeder Dienst bekommt eine eigene Adresse aus dem Block des Waves.** Die Zahl
  darf also nicht nur nach der Gerätezahl gewählt werden. Die Antwort (Anlegen, Abruf, Zustandswechsel) nennt die
  Größe als `prefixLength`; Waves, die vor dieser Option angelegt wurden, stehen auf 16. Die Vergabe ist dieselbe
  wie bei jedem Wave (eine Sperre gegen gleichzeitiges Vergeben, keine Überschneidung mit vorhandenen Blöcken): Blöcke
  ab `/20` werden von oben im Container vergeben, die `/16` von unten.
  Fehler: ungültiger Wert (kleiner als 16, größer als 26, keine ganze Zahl, ein String) → 422
  `invalid_prefix_length` mit `field: "prefix_length"`; ein Block, der größer ist als der ganze
  `WAVE_IPV4_CONTAINER` (z. B. `16` bei einem Container `/20`) → 422 `prefix_length_exceeds_container`, ebenfalls mit
  `field: "prefix_length"` – hier hilft ein längeres `prefix_length` oder ein größerer Container, nicht ein
  zweiter Server. Beides legt nichts an (kein Wave, kein Platzhalter-Konto). Ein Container, in dem der Block
  gerade keinen freien Platz mehr hat, bleibt 409 `container_full`.
- **Idempotenz mit Blockgröße.** `prefix_length` gehört zu den verglichenen Feldern: Dieselbe `external_id` mit
  **anderer** Größe ist 409 `external_id_conflict` mit `fields` samt `"prefix_length"`. Gleiche Größe ist 200 mit
  demselben Wave. Ohne Angabe gilt 16: bei einem bestehenden `/16` ist das 200, bei einem anderen Block 409.
- **Konflikt.** Dieselbe `external_id` mit abweichenden Daten: 409 `external_id_conflict`, `fields` nennt die
  Felder (`name`, `dns_suffix`, `owner_email`, `prefix_length`). Ein `dns_suffix`, den ein anderes Wave nutzt: 409 `dns_suffix_taken`.
- **Kapazität.** Die Kapazitätsreserve (`WAVE_CAPACITY_RESERVE`) gilt wie bei einem bezahlten Kauf: Sie wird nicht
  gegen den Aufrufer durchgesetzt, das Log warnt. Ist der Container voll: 409 `container_full` (bzw.
  `capacity_reserve`, falls die Reserve verweigert) – nie 500. Ein zweiter Server oder ein größerer
  `WAVE_IPV4_CONTAINER` hilft.
- **Wiederverwendung.** Ist die Id von einem Wave belegt, das gerade gelöscht wird, antwortet die API 409
  `wave_deleting`; nach der endgültigen Löschung ist die Id wieder frei.

### Zustand: `active`, `suspended`, `deleting`

- `PUT …/state` mit `active` oder `suspended`: Das Wave bleibt mit Geräten, Mitgliedern und Policy bestehen,
  aber das Netz wird leer – derselbe Mechanismus wie bei der Pause eines Abos (`isSuspended`). Die Geräte bekommen
  sofort eine Netzkarte ohne Gegenstellen. Der Aufruf nennt den Zustand, nicht die Änderung: derselbe Zustand noch
  einmal ist `unchanged` ohne Schreiben. `deleting` kann man nicht setzen (422 `invalid_state`).
- `DELETE …/waves/{wave}` stoppt das Wave **sofort** wie `suspended` und löscht es nach `SERVER_API_RETENTION_DAYS`
  Tagen endgültig (stündlicher Lauf im Control-Server, zusammen mit den beendeten Abos; Geräte, Mitglieder,
  Einladungen und das wave-eigene Audit-Log gehen dabei mit). `deleteAfter` in der Antwort ist der Termin; ein
  zweiter Aufruf nennt denselben Termin (`unchanged`) – die Frist beginnt nicht neu. Während der Frist nehmen
  Zustand, Schlüssel und Tokens keine Änderung mehr an (409 `wave_deleting`).

### Connector-Schlüssel und Service-Token

- `POST …/connector-keys` (Bereich `connector-keys:write`) stellt einen **wiederverwendbaren** Pre-Auth-Key aus,
  der Geräte mit dem Tag aufnimmt. Body (optional): `tag` (Standard `tag:connector`, sonst 422 `invalid_tag`),
  `days` (Standard 90, 1–365), `label`. Die Geräte gehören dem Owner des Waves, wie bei `wave-admin auth-key`.
  Der Schlüssel erscheint in der Schlüsselliste des Waves. Der Klartext (`wavekey-…`) steht **nur in dieser
  Antwort**; Header `Cache-Control: no-store`. Jeder Aufruf stellt einen neuen aus.
- `POST …/service-tokens` (Bereich `service-tokens:write`) erzeugt ein Service-Token **für W1** dieses Waves.
  Body: `name` (Pflicht), `scopes` (Pflicht, Liste aus `members:write`, `acl-groups:write`, `auth-keys:write`),
  `tags` (nur mit `auth-keys:write`), `days` (Standard 90). Es erscheint auf `/waves/<id>/tokens` und gilt für
  `/api/v1/waves/<id>/…`. Der Klartext (`wavetoken-…`) steht nur in dieser Antwort. Es hat kein Konto dahinter und
  gilt wie ein auf der Shell erzeugtes für den Operator; seine Einladungen laufen unter dem Owner. Erstellt von:
  `server-token:<name>`. Ein zweites Token gleichen Namens: 409 `name_taken` – ein erneuter Aufruf nach einem
  Fehler ist also **nicht** idempotent (das Token lässt sich nicht erneut auslesen).

### Geräteschlüssel (`device-keys`)

`POST …/device-keys` (Bereich `device-keys:write`) stellt einen **Einmal-Schlüssel** aus, mit dem das erste Gerät
eines Kunden ohne Browser-Anmeldung beitritt (Magic Link). Das geht auch, wenn der Owner sein Konto nie bestätigt
hat. `members/{email}/auth-keys` lehnt Owner, Admins und unbestätigte Konten ab, ein Connector-Schlüssel ist
wiederverwendbar und mindestens einen Tag gültig; dieser hier ist weder das eine noch das andere.

| Feld | Bedeutung |
|---|---|
| `tag` | **Pflicht**, `tag:<name>`. Das Gerät gehört dem Owner und bekäme ohne Tag in der Policy dessen Rolle. Fehlt es: 400 `invalid_request`; kein Tag: 422 `invalid_tag`. |
| `minutes` | Optional, ganze Zahl von 1 bis 60, Standard 10. Sonst 400 `invalid_minutes`. |
| `hostname` | Optional, so heißt das Gerät beim Beitritt (1–63 Kleinbuchstaben, Ziffern, `-`). Sonst 400 `invalid_hostname`. |
| `reusable` | Darf nicht mitgeschickt werden, der Schlüssel gilt immer genau einmal: 400 `reusable_not_allowed`. |

Welche Tags ein Token vergeben darf, steht am Token (`wave-admin server-token … --tags`). Jedes andere Tag, auch
bei einem Token ohne `--tags`: 403 `tag_not_allowed` (mit `tag` und `allowed` im Body). Ohne den Bereich: 403
`missing_scope`; Wave in Löschung: 409 `wave_deleting`. Ein zweites Gerät mit demselben Schlüssel und ein
abgelaufener Schlüssel werden beim Beitritt abgelehnt. Der Klartext (`wavekey-…`) steht **nur in dieser Antwort**;
Header `Cache-Control: no-store`.

### Audit-Log

Jede schreibende Aktion steht im Audit-Log des Waves mit Akteur `server-token:<name>`:
`server.wave.create` (mit `policy` zusätzlich `acl.set`), `server.connector-key.create`, `server.device-key.create` (mit Tag und Ablauf),
`server.service-token.create`, `server.wave.suspend`,
`server.wave.resume`, `server.wave.delete`. Lesen und `unchanged` schreiben nichts; Klartexte stehen nie im Log.

### Fehler der Betreiber-API

JSON `{ "code": "…", "message": "…" }`.

| Status | `code` | Wann |
|---|---|---|
| 403 | `network_not_allowed` | Adresse nicht in `SERVER_API_ALLOWED_CIDRS` oder die Liste ist leer |
| 401 | `token_missing`, `token_invalid`, `token_revoked`, `token_expired` | Kein, unbekanntes (auch ein Service-Token), widerrufenes oder abgelaufenes Token |
| 403 | `missing_scope` | Dem Token fehlt der Bereich (`scope` nennt ihn) |
| 404 | `wave_not_found`, `not_found` | Kein von der API angelegtes Wave mit dieser Id; unbekannter Endpunkt |
| 400 | `invalid_json`, `invalid_request`, `invalid_external_id`, `invalid_email`, `invalid_days`, `invalid_label`, `invalid_scopes`, `invalid_tags` | Ungültige Eingabe |
| 422 | `invalid_policy` (mit `errors`), `invalid_prefix_length`, `prefix_length_exceeds_container` (beide mit `field: "prefix_length"`), `invalid_name`, `invalid_dns_suffix`, `reserved_dns_suffix`, `invalid_tag`, `invalid_state`, `invalid_scopes`, `invalid_tags` | Wert nicht zulässig |
| 409 | `external_id_conflict`, `dns_suffix_taken`, `container_full`, `capacity_reserve`, `wave_deleting`, `name_taken` | Zustand verhindert die Änderung |
| 429 | `rate_limited` | Limit überschritten (`Retry-After`) |

### Sicherheit

Ein Server-Token mit `waves:write` legt Waves an und löscht sie, eines mit `service-tokens:write` öffnet über W1
Mitglieder und ACLs eines Waves, eines mit `connector-keys:write` den Zugang ins Wave. Behandle es wie ein
Root-Passwort des Providers: nur im Geheimnisspeicher des Provisioners, kurze Laufzeit, ein Name je Dienst, nur die
nötigen Bereiche, `SERVER_API_ALLOWED_CIDRS` auf die Adresse des Provisioners begrenzen, bei Verdacht sofort
`revoke-server-token`. Die Wirkung ist sofort. Das Rate-Limit liegt im Speicher des Control-Servers und zählt pro
Prozess.
