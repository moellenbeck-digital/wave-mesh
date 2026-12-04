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
