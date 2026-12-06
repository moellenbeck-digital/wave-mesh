/**
 * Ticket #201 (W8): Betreiber-API mit Server-Token (`/api/v1/server/…`): Wave anlegen (idempotent über
 * `external_id`), Connector-Schlüssel, Service-Token, pausieren, fortsetzen, löschen, Zustand abfragen.
 *
 * Voraussetzung am Testsystem (entscheidet das System, nicht der Test):
 * - `SERVER_API_ALLOWED_CIDRS` enthält die Adresse, von der der Test läuft; sonst antwortet die API 403
 *   `network_not_allowed` (Standard: zu).
 * - Ein Server-Token mit allen vier Bereichen steht in der Umgebungsvariable `SERVER_API_TOKEN`
 *   (`wave-admin server-token e2e --scopes waves:read,waves:write,connector-keys:write,service-tokens:write`).
 *   Der Test legt es nicht selbst an: die Oberfläche kennt keine Server-Tokens. Fehlt es, bricht `beforeAll` mit
 *   Hinweis ab, statt etwas Falsches zu behaupten.
 *
 * Aufbau: Der Eigentümer (APP_USER) ist `owner_email` der Test-Wave; die Fälle bauen aufeinander auf (`serial`).
 * Der API-Aufruf läuft über die `request`-Fixture, also ohne die Sitzung des Eigentümers; die Wirkung wird in der
 * Oberfläche bzw. in den Quellen der Oberfläche (`/api/waves/<id>/…`) geprüft. Am Ende entfernt der Eigentümer die
 * Wave über die Oberfläche (das räumt auch die Aufbewahrungsfrist weg).
 *
 * Zuordnung der Kriterien:
 * - K1 Wave in der Liste des Owners: „Das Wave erscheint in der Wave-Liste des Owners“.
 * - K2 zweiter Aufruf, dieselbe Wave-ID, kein zweites Wave in der Oberfläche: „Ein zweiter gleicher Aufruf …“.
 * - K3 Connector-Schlüssel: „Der Connector-Schlüssel ist wiederverwendbar und trägt tag:connector“.
 * - K4 Service-Token: „Das Service-Token erscheint auf /waves/<id>/tokens …“.
 *
 * Nicht (vollständig) über die Oberfläche prüfbar, mit Grund (Beleg: `apps/control/test/server-api.test.ts`):
 * - K1, Owner ohne Konto („offene Einladung“): Die Einladung gehört einer Adresse ohne Konto; sichtbar wird sie erst,
 *   wenn jemand mit dieser Adresse ein Konto anlegt – das braucht das Postfach des Systems (Mailpit, siehe t150).
 *   Der Fall prüft die Antwort der API (`owner.status` = `invited`); die Zeile der Einladung belegt
 *   „for an address without an account: the wave exists and an invitation waits“.
 * - K3, Schlüsselliste: Weder Weboberfläche noch Sitzungs-API listen Pre-Auth-Keys (nur `wave-admin auth-keys`).
 *   Der Fall belegt den Schlüssel an seiner Wirkung: Zwei Geräte melden sich mit demselben Schlüssel an (wiederverwendbar)
 *   und tragen `tag:connector` (`/api/waves/<id>/acl`); der Verlauf (`/api/waves/<id>/audit`) nennt die Ausstellung.
 *   Die Liste mit „reusable“ belegt „a reusable key with tag:connector by default …“.
 * - Widerrufenes oder abgelaufenes Server-Token: Die Oberfläche kennt keine Server-Tokens, widerrufen geht nur per
 *   `wave-admin server-token revoke`. Beleg: `server-api.test.ts`, „authentication > no token, an unknown one, a
 *   revoked one and an expired one are each 401 with a code“.
 * - Netzsperre (Standard zu), Bereiche, Rate-Limit, Konflikte, volle Adressreserve, Audit-Akteur im Detail und der
 *   endgültige Löschlauf nach der Aufbewahrungsfrist: Zustände, die sich am geteilten Testsystem nicht herstellen
 *   lassen. Belege: `server-api.test.ts` (Gruppen „the network gate“, „authentication“, „creating a wave“,
 *   „pausing, resuming and deleting“).
 *
 * Beschriftungen gelten für `en-US` (Config); Selektoren sind Ids der Komponente (`service-token-*`) und
 * `data-token-name`.
 */
import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from "node:crypto";
import {
  type APIRequestContext,
  type APIResponse,
  type BrowserContext,
  expect,
  type Page,
  test,
} from "@playwright/test";
import { deleteWave, env, login, newSession, waveCard } from "./helpers.ts";

const run = Math.random().toString(36).slice(2, 8);
const waveName = `t201-${run}`;
const externalId = `t201-${run}`;
const suffix = `${waveName}.wave.internal`;
const newOwnerMail = `t201-new-${run}@example.test`;
const otherExternalId = `t201-b-${run}`;
const serviceTokenName = `activation-${run}`;
const TAG = "tag:connector";

let owner: { ctx: BrowserContext; page: Page };
let serverToken = "";
let id = "";
let otherId = "";
/** Klartext des Schlüssels und des Service-Tokens; nur im Speicher des Tests. */
let connectorKey = "";
let serviceToken = "";

const api = (request: APIRequestContext, method: string, path: string, body?: unknown) =>
  request.fetch(`${env("APP_URL")}/api/v1/server${path}`, {
    method,
    headers: {
      authorization: `Bearer ${serverToken}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { data: JSON.stringify(body) }),
    failOnStatusCode: false,
  });

const waveBody = () => ({
  external_id: externalId,
  name: waveName,
  dns_suffix: suffix,
  owner_email: env("APP_USER"),
});

interface Device {
  hostname: string;
  machineKey: string;
  discoKey: string;
  privateKey: KeyObject;
}

/** Roher 32-Byte-Schlüssel in Base64, wie ihn die Registrierung erwartet. */
const rawPublic = (key: KeyObject): string =>
  key.export({ format: "der", type: "spki" }).subarray(-32).toString("base64");

function newDevice(label: string): Device {
  const machine = generateKeyPairSync("ed25519");
  return {
    hostname: `t201-${label}-${run}`,
    machineKey: rawPublic(machine.publicKey),
    discoKey: rawPublic(generateKeyPairSync("x25519").publicKey),
    privateKey: machine.privateKey,
  };
}

/** Die Registrierung mit Pre-Auth-Key; Aufbau der Signatur wie `buildAuthorizationHeader()` (siehe t182). */
async function registerWithKey(
  request: APIRequestContext,
  device: Device,
  authKey: string,
): Promise<APIResponse> {
  const path = "/v1/machine/register";
  const payload = JSON.stringify({
    machineKey: device.machineKey,
    nodeKey: rawPublic(generateKeyPairSync("x25519").publicKey),
    discoKey: device.discoKey,
    hostname: device.hostname,
    os: "linux",
    authKey,
  });
  const timestamp = Math.floor(Date.now() / 1000);
  const nonce = randomBytes(12).toString("base64url");
  const message = [
    "wave-sig-v1",
    "POST",
    path,
    String(timestamp),
    nonce,
    createHash("sha256").update(payload).digest("hex"),
  ].join("\n");
  const signature = sign(null, Buffer.from(message), device.privateKey).toString("base64");
  return request.fetch(`${env("APP_URL")}${path}`, {
    method: "POST",
    data: payload,
    headers: {
      "content-type": "application/json",
      authorization: `WaveSig k=${device.machineKey},t=${timestamp},n=${nonce},s=${signature}`,
    },
    failOnStatusCode: false,
    maxRedirects: 0,
  });
}

interface AclDevice {
  id: string;
  hostname: string;
  tags: string[];
}

async function devicesOf(page: Page): Promise<AclDevice[]> {
  const res = await page.request.get(`/api/waves/${id}/acl`);
  expect(res.status()).toBe(200);
  return ((await res.json()) as { devices: AclDevice[] }).devices;
}

/** Die Startseite des Eigentümers, frisch geladen, mit der Karte der Test-Wave. */
async function ownerCard() {
  await owner.page.goto("/");
  return waveCard(owner.page, waveName);
}

test.describe("Betreiber-API mit Server-Token", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000);
    serverToken = process.env.SERVER_API_TOKEN ?? "";
    if (!serverToken) {
      throw new Error(
        "SERVER_API_TOKEN ist nicht gesetzt: ein Server-Token mit allen vier Bereichen " +
          "(wave-admin server-token … --scopes waves:read,waves:write,connector-keys:write,service-tokens:write) " +
          "und SERVER_API_ALLOWED_CIDRS mit der Adresse des Tests gehören zum Testsystem.",
      );
    }
    owner = { ctx: await newSession(browser), page: undefined as unknown as Page };
    owner.page = await owner.ctx.newPage();
    await login(owner.page, env("APP_USER"), env("APP_PASSWORD"));
  });

  test.afterAll(async ({ request }) => {
    try {
      if (owner?.page) await deleteWave(owner.page, waveName);
      // Die zweite Wave gehört einer Adresse ohne Konto; niemand kann sie über die Oberfläche entfernen. Sie wird zum
      // Löschen vorgemerkt und geht nach der Aufbewahrungsfrist.
      if (otherId) await api(request, "DELETE", `/waves/${otherId}`);
    } finally {
      await owner?.ctx.close();
    }
  });

  test("K1 Das Wave erscheint in der Wave-Liste des Owners", { tag: "@t201" }, async ({ request }) => {
    const res = await api(request, "POST", "/waves", waveBody());
    expect(res.status()).toBe(201);
    const body = (await res.json()) as {
      waveId: string;
      name: string;
      domain: string;
      state: string;
      owner: { email: string; status: string };
    };
    id = body.waveId;
    expect(body).toMatchObject({
      name: waveName,
      domain: suffix,
      state: "active",
      owner: { email: env("APP_USER").toLowerCase(), status: "member" },
    });

    const card = await ownerCard();
    await expect(card).toHaveCount(1);
    await expect(card.locator('form[action$="/invites"]').first()).toHaveAttribute(
      "action",
      `/waves/${id}/invites`,
    );
  });

  test("K1 Ohne Konto: das Wave besteht und die Antwort nennt den Owner als eingeladen", {
    tag: "@t201",
  }, async ({ request }) => {
    const res = await api(request, "POST", "/waves", {
      external_id: otherExternalId,
      name: `${waveName}-b`,
      dns_suffix: `${waveName}-b.wave.internal`,
      owner_email: newOwnerMail,
    });
    expect(res.status()).toBe(201);
    const body = (await res.json()) as { waveId: string; owner: { email: string; status: string } };
    otherId = body.waveId;
    expect(body.owner).toEqual({ email: newOwnerMail, status: "invited" });
    // Nicht in der Liste des Eigentümers: es ist nicht sein Wave.
    await owner.page.goto("/");
    await expect(await waveCard(owner.page, `${waveName}-b`)).toHaveCount(0);
  });

  test("K2 Ein zweiter gleicher Aufruf liefert dieselbe Wave-ID, in der Oberfläche gibt es nur ein Wave", {
    tag: "@t201",
  }, async ({ request }) => {
    const again = await api(request, "POST", "/waves", waveBody());
    expect(again.status()).toBe(200);
    expect(((await again.json()) as { waveId: string }).waveId).toBe(id);

    await owner.page.goto("/");
    const headings = owner.page.getByRole("heading", { level: 2, name: waveName, exact: true });
    await expect(headings).toHaveCount(1);
    const options = owner.page.locator("#wave-select option", { hasText: waveName });
    expect(await options.count()).toBeLessThanOrEqual(1);

    // Dieselbe external_id mit anderen Daten ist ein Konflikt mit eindeutigem Code, und es entsteht nichts.
    const conflict = await api(request, "POST", "/waves", { ...waveBody(), dns_suffix: `x-${suffix}` });
    expect(conflict.status()).toBe(409);
    expect(((await conflict.json()) as { code: string }).code).toBe("external_id_conflict");
    await owner.page.goto("/");
    await expect(owner.page.getByRole("heading", { level: 2, name: waveName, exact: true })).toHaveCount(1);
  });

  test("Der Zustand ist über die external_id abfragbar", { tag: "@t201" }, async ({ request }) => {
    const res = await api(request, "GET", `/waves/by-external-id/${encodeURIComponent(externalId)}`);
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({
      waveId: id,
      externalId,
      name: waveName,
      domain: suffix,
      state: "active",
      deleteAfter: null,
    });
    const unknown = await api(request, "GET", "/waves/by-external-id/t201-gibt-es-nicht");
    expect(unknown.status()).toBe(404);
  });

  test("K3 Der Connector-Schlüssel ist wiederverwendbar und trägt tag:connector", {
    tag: "@t201",
  }, async ({ request }) => {
    const res = await api(request, "POST", `/waves/${id}/connector-keys`);
    expect(res.status()).toBe(201);
    const body = (await res.json()) as { authKey: string; tag: string; reusable: boolean };
    expect(body).toMatchObject({ tag: TAG, reusable: true });
    connectorKey = body.authKey;
    expect(connectorKey).toMatch(/^wavekey-\S{20,}$/);

    // Wiederverwendbar: zwei Geräte melden sich mit demselben Schlüssel an, beide mit dem Tag.
    const first = newDevice("one");
    const second = newDevice("two");
    for (const device of [first, second]) {
      const reg = await registerWithKey(request, device, connectorKey);
      expect(reg.status()).toBe(200);
      expect(((await reg.json()) as { status: string }).status).toBe("authorized");
    }
    const devices = await devicesOf(owner.page);
    for (const device of [first, second]) {
      expect(devices.find((entry) => entry.hostname === device.hostname)?.tags).toEqual([TAG]);
    }

    // Der Verlauf nennt die Ausstellung, aber nicht den Klartext.
    const audit = await owner.page.request.get(`/api/waves/${id}/audit?limit=100`);
    expect(audit.status()).toBe(200);
    const text = await audit.text();
    expect(text).toContain("server.connector-key.create");
    expect(text).toContain("server-token:");
    expect(text).not.toContain(connectorKey);
  });

  test("K4 Das Service-Token erscheint auf /waves/<id>/tokens und gilt für die Wave-API", {
    tag: "@t201",
  }, async ({ request }) => {
    const res = await api(request, "POST", `/waves/${id}/service-tokens`, {
      name: serviceTokenName,
      scopes: ["members:write"],
    });
    expect(res.status()).toBe(201);
    const body = (await res.json()) as { token: string; scopes: string[] };
    serviceToken = body.token;
    expect(serviceToken).toMatch(/^wavetoken-\S{20,}$/);
    expect(body.scopes).toEqual(["members:write"]);

    await owner.page.goto(`/waves/${id}/tokens`);
    await expect(owner.page.getByRole("heading", { level: 1 })).toBeVisible();
    const entry = owner.page.locator(`li[data-token-name="${serviceTokenName}"]`);
    await expect(entry).toHaveCount(1);
    await expect(entry).toHaveAttribute("data-token-state", "usable");
    await expect(entry).toContainText("members:write");
    await expect(owner.page.locator("#service-token-list")).not.toContainText(serviceToken);

    const members = await request.fetch(`${env("APP_URL")}/api/v1/waves/${id}/members`, {
      headers: { authorization: `Bearer ${serviceToken}` },
      failOnStatusCode: false,
    });
    expect(members.status()).toBe(200);
    const list = (await members.json()) as { members: { email: string }[] };
    expect(list.members.map((m) => m.email)).toContain(env("APP_USER").toLowerCase());
  });

  test("Server-Token und Service-Token gelten je nur in ihrem Block", { tag: "@t201" }, async ({
    request,
  }) => {
    const here = await request.fetch(`${env("APP_URL")}/api/v1/server/waves/by-external-id/${externalId}`, {
      headers: { authorization: `Bearer ${serviceToken}` },
      failOnStatusCode: false,
    });
    expect(here.status()).toBe(401);
    const there = await request.fetch(`${env("APP_URL")}/api/v1/waves/${id}/members`, {
      headers: { authorization: `Bearer ${serverToken}` },
      failOnStatusCode: false,
    });
    expect(there.status()).toBe(401);
  });

  test("Ohne Token und mit Service-Token wird kein Wave angelegt", { tag: "@t201" }, async ({ request }) => {
    const refusedId = `t201-refused-${run}`;
    const refusedName = `${waveName}-refused`;
    const body = {
      external_id: refusedId,
      name: refusedName,
      dns_suffix: `${refusedName}.wave.internal`,
      owner_email: env("APP_USER"),
    };
    const call = (authorization?: string) =>
      request.fetch(`${env("APP_URL")}/api/v1/server/waves`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(authorization ? { authorization } : {}),
        },
        data: JSON.stringify(body),
        failOnStatusCode: false,
      });

    for (const authorization of [undefined, `Bearer ${serviceToken}`]) {
      const res = await call(authorization);
      expect([401, 403]).toContain(res.status());
    }

    // Es ist nichts entstanden: nicht in der Oberfläche, nicht in der API.
    await owner.page.goto("/");
    await expect(await waveCard(owner.page, refusedName)).toHaveCount(0);
    const read = await api(request, "GET", `/waves/by-external-id/${encodeURIComponent(refusedId)}`);
    expect(read.status()).toBe(404);
  });

  test("Pausieren: Geräte bleiben, neue Anmeldungen gehen nicht; Fortsetzen öffnet wieder", {
    tag: "@t201",
  }, async ({ request }) => {
    const before = (await devicesOf(owner.page)).length;
    const paused = await api(request, "PUT", `/waves/${id}/state`, { state: "suspended" });
    expect(paused.status()).toBe(200);
    expect(await paused.json()).toMatchObject({ result: "changed", state: "suspended" });
    expect((await devicesOf(owner.page)).length).toBe(before);
    const readPaused = await api(request, "GET", `/waves/by-external-id/${encodeURIComponent(externalId)}`);
    expect(await readPaused.json()).toMatchObject({ waveId: id, state: "suspended" });

    const refused = await registerWithKey(request, newDevice("paused"), connectorKey);
    expect(refused.status()).toBe(403);

    const again = await api(request, "PUT", `/waves/${id}/state`, { state: "suspended" });
    expect(await again.json()).toMatchObject({ result: "unchanged" });

    const resumed = await api(request, "PUT", `/waves/${id}/state`, { state: "active" });
    expect(await resumed.json()).toMatchObject({ result: "changed", state: "active" });
    const readResumed = await api(request, "GET", `/waves/by-external-id/${encodeURIComponent(externalId)}`);
    expect(await readResumed.json()).toMatchObject({ waveId: id, state: "active" });
    const accepted = await registerWithKey(request, newDevice("resumed"), connectorKey);
    expect(accepted.status()).toBe(200);
  });

  test("Löschen stoppt das Wave sofort, nennt den Löschtermin und ist idempotent", { tag: "@t201" }, async ({
    request,
  }) => {
    const first = await api(request, "DELETE", `/waves/${id}`);
    expect(first.status()).toBe(200);
    const body = (await first.json()) as { result: string; state: string; deleteAfter: string };
    expect(body).toMatchObject({ result: "deleting", state: "deleting" });
    expect(new Date(body.deleteAfter).getTime()).toBeGreaterThan(Date.now() + 24 * 3_600_000);

    const second = await api(request, "DELETE", `/waves/${id}`);
    expect(second.status()).toBe(200);
    expect(await second.json()).toMatchObject({ result: "unchanged", deleteAfter: body.deleteAfter });

    // Gestoppt wie pausiert: keine Anmeldung mehr, und es nimmt keine Änderung mehr an.
    expect((await registerWithKey(request, newDevice("deleted"), connectorKey)).status()).toBe(403);
    const state = await api(request, "PUT", `/waves/${id}/state`, { state: "active" });
    expect(state.status()).toBe(409);
    expect(((await state.json()) as { code: string }).code).toBe("wave_deleting");

    const read = await api(request, "GET", `/waves/by-external-id/${encodeURIComponent(externalId)}`);
    expect(await read.json()).toMatchObject({ state: "deleting", deleteAfter: body.deleteAfter });
  });
});
