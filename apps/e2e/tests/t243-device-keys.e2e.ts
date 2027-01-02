/**
 * Ticket #243: Betreiber-API, Einmal-Schlüssel für Geräte mit Pflicht-Tag
 * (`POST /api/v1/server/waves/{wave}/device-keys`, Bereich `device-keys:write`).
 *
 * Voraussetzung am Testsystem (entscheidet das System, nicht der Test; die Oberfläche kennt keine Server-Tokens):
 * - `SERVER_API_ALLOWED_CIDRS` enthält die Adresse, von der der Test läuft (sonst 403 `network_not_allowed`).
 * - `SERVER_API_TOKEN`: Server-Token mit den Bereichen `waves:read,waves:write,device-keys:write` und dem erlaubten Tag
 *   `tag:t243`: `wave-admin server-token e2e-243 --scopes waves:read,waves:write,device-keys:write --tags tag:t243`.
 * - Optional `SERVER_API_TOKEN_NO_TAGS`: Server-Token mit `waves:read,device-keys:write`, aber **ohne** `--tags`. Fehlt es,
 *   wird der Fall „Token ohne --tags“ übersprungen (Beleg dann: `server-api.test.ts`, „device keys“).
 * - Optional `SERVER_API_TOKEN_NO_SCOPE`: Server-Token ohne `device-keys:write` (z. B. nur `waves:read`). Fehlt es,
 *   wird der Fall „ohne Bereich“ übersprungen (Beleg: `server-api.test.ts`, „a scope each …“).
 *
 * Aufbau: Eigentümer (APP_USER) ist `owner_email` der Test-Wave; die Fälle bauen aufeinander auf (`serial`). Die Geräte
 * melden sich ohne Browser über `/v1/machine/register` an (Aufbau der Signatur wie in t182/t201); die Wirkung wird in
 * `/api/waves/<id>/acl` und `/api/waves/<id>/audit` geprüft. Am Ende entfernt der Eigentümer die Wave über die
 * Oberfläche.
 *
 * Zuordnung der Kriterien:
 * - K1 „Ein Gerät tritt mit dem Schlüssel ohne Browser bei und trägt danach das angegebene Tag“.
 * - K2 „Ein zweites Gerät mit demselben Schlüssel wird abgelehnt“.
 * - K3 „Owner ohne bestätigtes Konto“: eigene Wave, deren Owner eine Adresse ohne Konto ist.
 * - K4 „Ein abgelaufener Schlüssel wird beim Beitritt abgelehnt“ (kürzeste Laufzeit 1 Minute, der Fall wartet 65 s).
 * - K5 „Ohne tag kein Schlüssel“, K6 „Nicht erlaubtes Tag“, K7 „reusable / minutes“, K8 „Bereich“,
 *   K9 „Antwort ohne Zwischenspeicher, Audit ohne Klartext“.
 *
 * Nicht über die Oberfläche prüfbar, mit Grund (Beleg: `apps/control/test/server-api.test.ts`, Gruppe „device keys“):
 * - K3, das Tag des Geräts: Der Owner ohne Konto hat keine Sitzung, die Wave erscheint nicht in der Oberfläche von
 *   APP_USER. Der Fall belegt den Beitritt an der Antwort der Registrierung (`authorized`); das Tag belegt K1 an der
 *   Wave des Eigentümers. Dass der Schlüssel dem unbestätigten Owner gehört, belegt der Unit-Test „it belongs to the
 *   owner, who never confirmed the account …“.
 * - K6/K8 mit Token ohne `--tags` bzw. ohne Bereich: brauchen je ein weiteres Server-Token am Testsystem (siehe oben);
 *   ohne sie trägt der Unit-Test den Nachweis.
 *
 * Beschriftungen gelten für `en-US` (Config); es gibt keine Selektoren, weil die Fälle über die API laufen.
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
import { deleteWave, env, login, newSession } from "./helpers.ts";

const run = Math.random().toString(36).slice(2, 8);
const waveName = `t243-${run}`;
const externalId = `t243-${run}`;
const suffix = `${waveName}.wave.internal`;
const newOwnerMail = `t243-new-${run}@example.test`;
const otherExternalId = `t243-b-${run}`;
const TAG = "tag:t243";

let owner: { ctx: BrowserContext; page: Page };
let id = "";
let otherId = "";

const SERVER_TOKEN = process.env.SERVER_API_TOKEN ?? "";

const api = (
  request: APIRequestContext,
  method: string,
  path: string,
  body?: unknown,
  token = SERVER_TOKEN,
) =>
  request.fetch(`${env("APP_URL")}/api/v1/server${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { data: JSON.stringify(body) }),
    failOnStatusCode: false,
  });

const issue = (request: APIRequestContext, body?: unknown, token = SERVER_TOKEN, wave = id) =>
  api(request, "POST", `/waves/${wave}/device-keys`, body, token);

const codeOf = async (res: APIResponse): Promise<string> => ((await res.json()) as { code: string }).code;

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

const keyCount = async (page: Page): Promise<number> => {
  const text = await (await page.request.get(`/api/waves/${id}/audit?limit=200`)).text();
  return text.split("server.device-key.create").length - 1;
};

test.describe("Betreiber-API: Einmal-Schlüssel für Geräte", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async ({ browser, request }) => {
    test.setTimeout(240_000);
    if (!SERVER_TOKEN) {
      throw new Error(
        "SERVER_API_TOKEN ist nicht gesetzt: ein Server-Token mit waves:read,waves:write,device-keys:write und " +
          "--tags tag:t243 (wave-admin server-token …) sowie SERVER_API_ALLOWED_CIDRS mit der Adresse des Tests " +
          "gehören zum Testsystem.",
      );
    }
    owner = { ctx: await newSession(browser), page: undefined as unknown as Page };
    owner.page = await owner.ctx.newPage();
    await login(owner.page, env("APP_USER"), env("APP_PASSWORD"));

    const made = await api(request, "POST", "/waves", {
      external_id: externalId,
      name: waveName,
      dns_suffix: suffix,
      owner_email: env("APP_USER"),
    });
    expect(made.status()).toBe(201);
    id = ((await made.json()) as { waveId: string }).waveId;
  });

  test.afterAll(async ({ request }) => {
    try {
      if (owner?.page) await deleteWave(owner.page, waveName);
      // Die zweite Wave gehört einer Adresse ohne Konto; sie wird zum Löschen vorgemerkt.
      if (otherId) await api(request, "DELETE", `/waves/${otherId}`);
    } finally {
      await owner?.ctx.close();
    }
  });

  let firstKey = "";

  test("K1 Ein Gerät tritt mit dem Schlüssel ohne Browser bei und trägt danach das Tag", {
    tag: "@t243",
  }, async ({ request }) => {
    const res = await issue(request, { tag: TAG });
    expect(res.status()).toBe(201);
    const body = (await res.json()) as {
      authKey: string;
      tag: string;
      reusable: boolean;
      expiresAt: string;
      waveId: string;
    };
    expect(body).toMatchObject({ tag: TAG, reusable: false, waveId: id });
    firstKey = body.authKey;
    expect(firstKey).toMatch(/^wavekey-\S{20,}$/);
    // Standard: zehn Minuten.
    const minutes = (new Date(body.expiresAt).getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(8);
    expect(minutes).toBeLessThanOrEqual(11);

    const device = newDevice("one");
    const reg = await registerWithKey(request, device, firstKey);
    expect(reg.status()).toBe(200);
    expect(((await reg.json()) as { status: string }).status).toBe("authorized");
    const devices = await devicesOf(owner.page);
    expect(devices.find((entry) => entry.hostname === device.hostname)?.tags).toEqual([TAG]);
  });

  test("K2 Ein zweites Gerät mit demselben Schlüssel wird abgelehnt", { tag: "@t243" }, async ({
    request,
  }) => {
    const res = await registerWithKey(request, newDevice("second"), firstKey);
    expect(res.status()).toBe(403);
    const devices = await devicesOf(owner.page);
    expect(devices.filter((entry) => entry.hostname.startsWith("t243-second"))).toHaveLength(0);
  });

  test("K3 Es geht auch, wenn der Owner sein Konto nie bestätigt hat", { tag: "@t243" }, async ({
    request,
  }) => {
    const made = await api(request, "POST", "/waves", {
      external_id: otherExternalId,
      name: `${waveName}-b`,
      dns_suffix: `${waveName}-b.wave.internal`,
      owner_email: newOwnerMail,
    });
    expect(made.status()).toBe(201);
    const body = (await made.json()) as { waveId: string; owner: { status: string } };
    otherId = body.waveId;
    expect(body.owner.status).toBe("invited");

    const res = await issue(request, { tag: TAG }, SERVER_TOKEN, otherId);
    expect(res.status()).toBe(201);
    const key = ((await res.json()) as { authKey: string }).authKey;
    const reg = await registerWithKey(request, newDevice("fresh"), key);
    expect(reg.status()).toBe(200);
    expect(((await reg.json()) as { status: string }).status).toBe("authorized");
  });

  test("K4 Ein abgelaufener Schlüssel wird beim Beitritt abgelehnt", { tag: "@t243" }, async ({
    request,
  }) => {
    test.setTimeout(150_000);
    const res = await issue(request, { tag: TAG, minutes: 1 });
    expect(res.status()).toBe(201);
    const key = ((await res.json()) as { authKey: string }).authKey;
    // Die kürzeste Laufzeit ist eine Minute.
    await owner.page.waitForTimeout(65_000);
    const late = await registerWithKey(request, newDevice("late"), key);
    expect(late.status()).toBe(403);
    const devices = await devicesOf(owner.page);
    expect(devices.filter((entry) => entry.hostname.startsWith("t243-late"))).toHaveLength(0);
  });

  test("K5 Ohne tag ist es ein Fehler, und es wird kein Schlüssel ausgestellt", {
    tag: "@t243",
  }, async ({ request }) => {
    const before = await keyCount(owner.page);
    for (const body of [undefined, {}, { minutes: 5 }]) {
      const res = await issue(request, body);
      expect(res.status()).toBe(400);
      expect(await codeOf(res)).toBe("invalid_request");
    }
    expect(await keyCount(owner.page)).toBe(before);
  });

  test("K6 Ein nicht erlaubtes Tag ist 403 tag_not_allowed, auch bei einem Token ohne --tags", {
    tag: "@t243",
  }, async ({ request }) => {
    const before = await keyCount(owner.page);
    const other = await issue(request, { tag: "tag:t243-nicht-erlaubt" });
    expect(other.status()).toBe(403);
    expect(await codeOf(other)).toBe("tag_not_allowed");

    const bare = process.env.SERVER_API_TOKEN_NO_TAGS;
    test.info().annotations.push({
      type: "Token ohne --tags",
      description: bare
        ? "geprüft"
        : "übersprungen: SERVER_API_TOKEN_NO_TAGS fehlt (Beleg: server-api.test.ts)",
    });
    if (bare) {
      const res = await issue(request, { tag: TAG }, bare);
      expect(res.status()).toBe(403);
      expect(await codeOf(res)).toBe("tag_not_allowed");
    }
    expect(await keyCount(owner.page)).toBe(before);
  });

  test("K7 reusable und minutes außerhalb von 1–60 sind 400", { tag: "@t243" }, async ({ request }) => {
    const reusable = await issue(request, { tag: TAG, reusable: true });
    expect(reusable.status()).toBe(400);
    expect(await codeOf(reusable)).toBe("reusable_not_allowed");
    for (const minutes of [0, 61]) {
      const res = await issue(request, { tag: TAG, minutes });
      expect(res.status()).toBe(400);
      expect(await codeOf(res)).toBe("invalid_minutes");
    }
    const edge = await issue(request, { tag: TAG, minutes: 60 });
    expect(edge.status()).toBe(201);
  });

  test("K8 Ohne device-keys:write ist es 403, eine Wave in Löschung 409 wave_deleting", {
    tag: "@t243",
  }, async ({ request }) => {
    const weak = process.env.SERVER_API_TOKEN_NO_SCOPE;
    test.info().annotations.push({
      type: "Token ohne Bereich",
      description: weak
        ? "geprüft"
        : "übersprungen: SERVER_API_TOKEN_NO_SCOPE fehlt (Beleg: server-api.test.ts)",
    });
    if (weak) {
      const res = await issue(request, { tag: TAG }, weak);
      expect(res.status()).toBe(403);
      expect(await codeOf(res)).toBe("missing_scope");
    }

    // Die zweite Wave wird zum Löschen vorgemerkt (das räumt `afterAll` ohnehin auf) und nimmt keine Schlüssel mehr.
    expect((await api(request, "DELETE", `/waves/${otherId}`)).status()).toBeLessThan(300);
    const res = await issue(request, { tag: TAG }, SERVER_TOKEN, otherId);
    expect(res.status()).toBe(409);
    expect(await codeOf(res)).toBe("wave_deleting");
  });

  test("K9 Die Antwort ist nicht zwischenspeicherbar, das Audit nennt Tag und Ablauf und keinen Klartext", {
    tag: "@t243",
  }, async ({ request }) => {
    const res = await issue(request, { tag: TAG, minutes: 30 });
    expect(res.status()).toBe(201);
    expect(res.headers()["cache-control"]).toBe("no-store");
    const body = (await res.json()) as { authKey: string; expiresAt: string };

    const audit = await owner.page.request.get(`/api/waves/${id}/audit?limit=200`);
    expect(audit.status()).toBe(200);
    const text = await audit.text();
    expect(text).toContain("server.device-key.create");
    expect(text).toContain(TAG);
    expect(text).toContain(body.expiresAt);
    expect(text).not.toContain(body.authKey);
    expect(text).not.toContain(firstKey);
  });
});
