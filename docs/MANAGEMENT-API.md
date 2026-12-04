# Management-API (Service-Token)

Ein externer Dienst – etwa der Aktivierungsdienst eines Launchers – kann die **Mitglieder** eines Waves und
deren **ACL-Gruppen** automatisch verwalten, ohne Web-Sitzung und ohne Datenbankzugriff. Dafür bekommt jedes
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
wave-admin service-tokens <wave>
wave-admin revoke-service-token <wave> <id|name>
```

| Eigenschaft | Bedeutung |
|---|---|
| Name | Kleinbuchstaben, Ziffern, `.`, `-`, `_`. Im Audit-Log heißt das Token `token:<name>`. Unter den gültigen Tokens eines Waves eindeutig; ein widerrufener Name wird wieder frei. |
| Bereiche | `members:write`, `acl-groups:write`, `auth-keys:write` (nur reserviert, noch ohne Endpunkt). **Lesen darf jedes gültige Token** des Waves. |
| Laufzeit | 90 Tage, höchstens 365. Abgelaufene Tokens liefern 401. |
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
- **Einladung.** Gibt es das Konto nicht, wird eingeladen (Rolle `member`, 7 Tage). Der Link steht nur in dieser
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

## Fehler

JSON `{ "code": "…", "message": "…" }`, je nach Fall mit Zusatzfeldern.

| Status | `code` | Wann |
|---|---|---|
| 401 | `token_missing`, `token_invalid`, `token_revoked`, `token_expired` | Kein, unbekanntes, widerrufenes oder abgelaufenes Token (Header `WWW-Authenticate: Bearer`) |
| 403 | `wrong_wave` | Gültiges Token, aber für ein anderes Wave |
| 403 | `missing_scope` | Dem Token fehlt der Bereich (`scope` nennt ihn) |
| 403 | `protected_member` | Owner/Admin soll entfernt oder herabgestuft werden |
| 400 | `invalid_email`, `invalid_group`, `invalid_json` | Ungültige Eingabe |
| 404 | `not_found` | Unbekannter Endpunkt |
| 409 | `no_policy`, `no_inviter`, `people_limit`, `seat_limit` | Zustand verhindert die Änderung |
| 422 | `role_not_allowed`, `invalid_policy` | Rolle nicht erlaubt; Policy danach ungültig |
| 429 | `rate_limited` | Limit überschritten (`Retry-After`) |

## Sicherheit

Ein Token mit `members:write` kann Personen in das Wave einladen und aufnehmen – behandle es wie ein Passwort:
nur im Geheimnisspeicher des Dienstes, kurze Laufzeit, einen Namen je Dienst, bei Verdacht sofort widerrufen
(Weboberfläche oder `revoke-service-token`). Es wirkt sofort. Die Tokens sind auch kein Web-Login:
`/api/waves/{id}/…` (Sitzung) lehnt sie ab, und die Verwaltung der Tokens selbst geht nur mit einer Sitzung als
Owner/Admin.
