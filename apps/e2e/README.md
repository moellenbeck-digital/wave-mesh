# Oberflächentests (Playwright)

Laufen gegen das Dev-System (`https://control.test.wave-mesh.net`), nicht gegen einen lokalen Stack.
Aufruf durch das Dev-Team: `e2e-test ausfuehren <nr>` im Worktree. Es setzt `APP_URL`, `APP_USER`,
`APP_PASSWORD` (Konto des Wave-Eigentümers) und `APP_TICKET`.

## Konvention

- Eine Datei je Ticket: `tests/t<nr>-<thema>.e2e.ts`. Endung `.e2e.ts`, damit `bun test` sie nicht aufgreift.
- Jeder Fall trägt die Marke als Tag: `test("…", { tag: "@t<nr>" }, …)`; `e2e-test ausfuehren <nr>` führt nur diese aus.
- Ein Kriterium des Tickets = ein Fall mit eigenem `expect`. Nicht Prüfbares steht im Dateikopf.
- Das Dev-System ist geteilt: Testdaten selbst anlegen (eindeutiger Name mit Lauf-Kennung) und am Ende
  wieder entfernen, nie fremde Daten anfassen.
- Selektoren sprachunabhängig (`name`, `action`, Rolle), Beschriftungen nur in `en-US` (die Config setzt es).
- Hilfen für Konten, Einladungen und Wave-Aufbau: `tests/helpers.ts`.
- Konten lassen sich in der Oberfläche nicht löschen. Zweitkonten haben deshalb feste Adressen
  (`t<nr>-…@example.test`) mit abgeleitetem Passwort und werden bei jedem Lauf wiederverwendet.
  Ausnahme: Seit #31 geht es über `/account/delete`; `t31-konto-loeschen.e2e.ts` legt seine Konten je Lauf neu an
  (Adresse mit Lauf-Kennung) und löscht sie im Test.

## Lokal

```bash
bun install --frozen-lockfile
APP_URL=… APP_USER=… APP_PASSWORD=… APP_TICKET=35 bunx playwright test -c playwright.testsystem.config.ts
```

Berichte und Artefakte landen in `testsystem-bericht/t<nr>/` und `testsystem-artefakte/t<nr>/` (nicht im Git).

## Lokal gegen den Compose-Stack (z. B. t243, Betreiber-API)

Fälle, die ein Server-Token brauchen (t201, t243), laufen auch gegen den lokalen Stack. Die Oberfläche kennt keine
Server-Tokens; sie entstehen mit `wave-admin` im Control-Container.

```bash
# 1. Stack starten; die Betreiber-API ist ohne Adressliste zu. Aus Sicht des Containers kommt der Aufruf vom
#    Docker-Gateway (172.x), nicht von 127.0.0.1 — die privaten Bereiche decken beides ab.
export SERVER_API_ALLOWED_CIDRS=127.0.0.0/8,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16
bun run stack:up
until curl -fsS http://localhost:8080/healthz >/dev/null; do sleep 2; done

# 2. Konto des Eigentümers (Passwort mindestens 12 Zeichen, ohne TTY aus stdin)
printf '%s\n' "$APP_PASSWORD" | docker compose exec -T control wave-admin set-password "$APP_USER"

# 3. Server-Tokens (der Klartext erscheint einmal; die Zeile mit `waveserver-` ist das Token)
tok() { docker compose exec -T control wave-admin server-token "$@" | grep -o 'waveserver-[A-Za-z0-9_-]*'; }
export SERVER_API_TOKEN=$(tok e2e-243 --scopes waves:read,waves:write,device-keys:write --tags tag:t243)
export SERVER_API_TOKEN_NO_TAGS=$(tok e2e-243-notags --scopes waves:read,device-keys:write)
export SERVER_API_TOKEN_NO_SCOPE=$(tok e2e-243-noscope --scopes waves:read)

# 4. Lauf
APP_URL=http://localhost:8080 APP_USER=… APP_PASSWORD=… APP_TICKET=243 \
  bunx playwright test -c playwright.testsystem.config.ts --grep @t243
```

Für t245 (Blockgröße, `prefix_length`) genügt ein Token mit `waves:read,waves:write,device-keys:write` und dem Tag
`tag:t245` (`tok e2e-245 --scopes waves:read,waves:write,device-keys:write --tags tag:t245`); der Lauf ist
`--grep @t245`. Mit `T245_CONTAINER_PREFIX=<Länge von WAVE_IPV4_CONTAINER>` (z. B. `20` bei einem Stack mit
`WAVE_IPV4_CONTAINER=10.64.0.0/20`) prüft er zusätzlich den Fehlercode `prefix_length_exceeds_container`; ohne die
Variable überspringt er diesen einen Fall.

`SERVER_API_TOKEN_NO_TAGS` und `SERVER_API_TOKEN_NO_SCOPE` sind optional; fehlen sie, überspringt t243 die zwei
Teilprüfungen. Für t201 braucht das Token zusätzlich `connector-keys:write,service-tokens:write`. Aufräumen:
`bun run stack:down`.
