# Sicherheitsprüfung: niedrige Befunde

Stand der Prüfung: Commit `400a546` (v0.22.0-develop.5), rein lesend am Code. Die hohen
und die meisten mittleren Befunde derselben Prüfung sind behoben (Branch
`fix/security-high-findings`); hier stehen die neun niedrigen, die **noch offen** sind.

„Niedrig" heißt: einzeln kein Weg zu fremden Daten oder fremden Rechten, aber jeweils
eine fehlende zweite Verteidigungslinie oder eine Annahme, die still bricht. Die
Fundstellen wurden am 05.12.2026 gegen den aktuellen Code nachgeschlagen; ausgenutzt oder
im Betrieb nachgestellt wurde keiner der Punkte.

| # | Befund | Bereich | Aufwand |
|---|---|---|---|
| 1 | Keine Security-Header | Control, Web | klein |
| 2 | TOTP-Secrets und ACME-Kontoschlüssel im Klartext in der Datenbank | Control | mittel |
| 3 | `admin.ts` wählt das Konto über eine beliebige Zeile einer Adresse | Control (CLI) | klein |
| 4 | `node_key` ist je Wave nicht eindeutig | Control (Schema) | klein |
| 5 | `keyExpiresAt` wird nie durchgesetzt | Control, Clients | mittel |
| 6 | Kein Limit für Zertifikats-Orders, Dienstnamen und `register` | Control | klein |
| 7 | Fremde GitHub-Actions nur per Tag gepinnt | CI | klein |
| 8 | Traefik mit clusterweitem Lesezugriff auf Secrets | Deployment | mittel |
| 9 | Dev-Compose mit `WAVE_DEV_AUTH=1` auf allen Interfaces | Entwicklung | klein |

## 1. Keine Security-Header

Weder der Control-Server (`apps/control/src/app.ts`) noch die Web-App setzen
`Content-Security-Policy`, `X-Frame-Options`/`frame-ancestors`,
`X-Content-Type-Options`, `Referrer-Policy` oder `Strict-Transport-Security`.

**Folge:** Die Seiten lassen sich in fremde Frames einbetten (Clickjacking auf
„Gerät freigeben" oder „Mitglied zum Admin machen"), und ein künftiger XSS-Fehler hätte
keine zweite Hürde. Die Token in Bestätigungs- und Einladungslinks können über den
`Referer` an eingebundene fremde Adressen gehen.

**Empfehlung:** Hono `secureHeaders()` im Control-Server und `headers()` in der
Next-Konfiguration; mindestens `frame-ancestors 'none'`, `nosniff`,
`Referrer-Policy: no-referrer` und HSTS in Produktion. Eine strenge CSP braucht einen
Durchgang durch die Web-App (Inline-Skripte), der Rest nicht.

## 2. TOTP-Secrets und ACME-Kontoschlüssel im Klartext in der Datenbank

`users.totp_secret` (`apps/control/src/db/schema.ts:31`) und
`acme_accounts.private_key_pem` (`:636`) liegen unverschlüsselt in Postgres.

**Folge:** Wer die Datenbank oder eine Sicherung lesen kann, erzeugt gültige
2FA-Codes für jedes Konto und kann mit dem ACME-Konto Zertifikate widerrufen oder
bestellen. Passwörter sind dagegen gehasht – der zweite Faktor ist damit schwächer
geschützt als der erste.

**Empfehlung:** Beide Spalten mit einem Schlüssel aus der Umgebung verschlüsseln
(AES-GCM, Schlüssel außerhalb der Datenbank, wie `WAVE_NETMAP_SIGNING_KEY`), mit einer
Migration für den Bestand. Bis dahin: Sicherungen wie Secrets behandeln.

## 3. `admin.ts` wählt das Konto über eine beliebige Zeile einer Adresse

`account()` (`apps/control/src/admin.ts:349`) sucht mit `where email = … limit 1`.
`users.email` ist nicht eindeutig – dieselbe Adresse kann zu einem Platzhalter aus
einer Zahlung, einem unbestätigten Einladungs-Konto und einem echten Konto gehören.

**Folge:** `add-member`, `set-password` oder `disable-2fa` treffen eine zufällige
dieser Zeilen. Im ungünstigen Fall bekommt ein unbestätigtes Konto, das jemand anderes
für die Adresse angelegt hat, die Mitgliedschaft oder das neue Passwort. Das ist die
Schwesterstelle zu dem in `7748715` behobenen Fehler.

**Empfehlung:** Dieselbe Regel wie in `auth/identity.ts` und `signup-password.ts`
anwenden: bei mehreren Zeilen abbrechen und die Konten mit Id und Merkmalen
(bestätigt, Passwort, Anmeldeweg) auflisten, damit der Betreiber per Id wählt.

## 4. `node_key` ist je Wave nicht eindeutig

Die Tabelle `nodes` hat eindeutige Indizes für Machine-Key, IPv4 und Hostname je Wave
(`schema.ts:344–347`), aber keinen für `node_key`.

**Folge:** Ein Mitglied kann ein Gerät mit dem öffentlichen WireGuard-Schlüssel eines
anderen Geräts registrieren. Mitlesen kann es damit nichts (der private Schlüssel
fehlt), aber zwei Peers mit demselben Schlüssel in einer Netmap bringen WireGuard und
magicsock auf jedem Gerät durcheinander – eine Störung des fremden Geräts.

**Empfehlung:** `uniqueIndex` auf `(wave_id, node_key)` und die Registrierung mit einer
klaren Meldung abweisen. Vorher prüfen, ob der Bestand Dubletten enthält.

## 5. `keyExpiresAt` wird nie durchgesetzt

Bei der Registrierung wird ein Ablaufdatum gesetzt (`routes/machine.ts:123`, `:687`)
und in die Netmap geschrieben (`netmap/build.ts:58`); gelesen wird es nur zur Anzeige.
Weder der Server noch die Clients (TS, Go) behandeln einen abgelaufenen Schlüssel
anders.

**Folge:** Das Feld verspricht eine Begrenzung, die es nicht gibt. Ein Gerät, das
gestohlen oder vergessen wurde, bleibt Mitglied, bis es jemand von Hand entfernt.

**Empfehlung:** Entscheiden, was gelten soll. Entweder durchsetzen – abgelaufene
Knoten fallen aus den Netmaps der anderen und müssen sich neu freigeben lassen (dafür
braucht es eine Verlängerung im Client) – oder das Feld entfernen, damit es keine
Sicherheit vortäuscht.

## 6. Kein Limit für Zertifikats-Orders, Dienstnamen und `register`

`routes/cert.ts`, `routes/services.ts` und die Registrierung in `routes/machine.ts`
haben keine Mengen- oder Ratenbegrenzung.

**Folge:**

- **Zertifikate:** Ein eingeschriebenes Gerät kann Orders in Schleife anlegen und das
  Kontingent der CA für die Domain aufbrauchen (bei Let's Encrypt 50 Zertifikate je
  registrierter Domain und Woche) – dann bekommt niemand in der Wave mehr eines.
- **Dienstnamen:** Jeder Name belegt eine Adresse aus dem Bereich der Wave; ohne
  Grenze lässt sich der Bereich füllen.
- **`register`:** Unangemeldet erreichbar; jede Anfrage legt eine Zeile in
  `auth_requests` an.

**Empfehlung:** Je Gerät und je Wave eine Obergrenze für offene und für tägliche
Orders, eine Höchstzahl an Diensten je Wave und für `register` dieselbe Drosselung
nach Adresse wie bei der Anmeldung (`clientAddress`, seit `86cf402` auch hinter einem
Proxy brauchbar).

## 7. Fremde GitHub-Actions nur per Tag gepinnt

Bis auf `1password/load-secrets-action` (per Commit-Hash) hängen alle Actions an
beweglichen Tags: `actions/checkout@v4`, `actions/setup-go@v5`, `oven-sh/setup-bun@v2`,
`docker/*@v3`/`@v6`, `maxim-lobanov/setup-xcode@v1` und weitere.

**Folge:** Wer eines dieser Repositories übernimmt, verschiebt den Tag und läuft im
Release-Workflow mit – dort, wo der Signaturschlüssel des Self-Updates und die
Store-Zugänge liegen. Am gewichtigsten sind die Actions außerhalb von `actions/` und
`docker/`.

**Empfehlung:** Alle Actions auf Commit-Hashes pinnen (mit dem Tag als Kommentar, wie
bei 1Password) und Dependabot für `github-actions` die Aktualisierung überlassen. Dazu
gehört die noch offene Repository-Einstellung aus dem mittleren Befund: den
Signaturschlüssel hinter ein geschütztes Environment legen.

## 8. Traefik mit clusterweitem Lesezugriff auf Secrets

Die `ClusterRole` in `deployment/cluster/base/ingress.yaml:29–44` gibt dem
Ingress-Controller Lesezugriff auf `secrets` im ganzen Cluster. Der Kommentar dort
benennt das selbst als „das eine Recht, das weh tut".

**Folge:** Eine Lücke im Ingress-Controller – dem Dienst, der Anfragen aus der Wave
annimmt – gibt jedes Secret jedes Namespace preis, nicht nur die TLS-Zertifikate.

**Empfehlung:** Auf die Namespaces beschränken, deren Ingresse der Controller bedient
(`Role` + `RoleBinding` je Namespace, Traefik mit `--providers.kubernetesingress.namespaces`),
oder TLS-Secrets in einem eigenen Namespace sammeln. Das ändert die Vorlage, die
Betreiber übernehmen, und gehört deshalb in die Deployment-Doku.

## 9. Dev-Compose mit `WAVE_DEV_AUTH=1` auf allen Interfaces

`docker-compose.yml` setzt `WAVE_DEV_AUTH: "1"` (Zeile 16) und veröffentlicht den
Control-Server als `${WAVE_CONTROL_PORT:-8080}:8080` (Zeile 55), also auf allen
Interfaces. Die Datenbank im selben Compose ist dagegen an `127.0.0.1` gebunden.

**Folge:** Auf einem Entwicklungsrechner im WLAN oder mit öffentlicher Adresse kann
sich jeder im selben Netz ohne Passwort als beliebiger Benutzer anmelden. Das
Dev-Overlay für Kubernetes begrenzt das mit `WAVE_DEV_AUTH_FROM` auf private Netze, das
Compose nicht.

**Empfehlung:** Den Port wie bei Postgres an `127.0.0.1` binden und
`WAVE_DEV_AUTH_FROM=127.0.0.1/32` als Vorgabe setzen; wer von einem zweiten Gerät
testen will, öffnet es bewusst.

## Weiter offen aus der mittleren Stufe

Nicht Teil dieser Liste, aber ebenfalls noch offen, weil sie eine Entscheidung
brauchen: Passwort-Registrierung (Passwort stammt vom Anfragenden),
Disco-Richtungsbindung (Änderung des Drahtformats), Dienst-ACL am Connector
(Host-Header/SNI), Named-Pipe-Squatting unter Windows und die Abrechnungsregel für
`suspended`/`ended`.
