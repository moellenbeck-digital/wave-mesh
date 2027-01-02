/**
 * Ticket #245: Betreiber-API, Blockgröße beim Anlegen eines Waves wählen
 * (`POST /api/v1/server/waves` mit dem optionalen Feld `prefix_length`, 16 bis 26, ohne Angabe 16).
 *
 * Voraussetzung am Testsystem (entscheidet das System, nicht der Test; die Oberfläche kennt keine Server-Tokens):
 * - `SERVER_API_ALLOWED_CIDRS` enthält die Adresse, von der der Test läuft (sonst 403 `network_not_allowed`).
 * - `SERVER_API_TOKEN`: Server-Token mit den Bereichen `waves:read,waves:write,device-keys:write` und dem erlaubten Tag
 *   `tag:t245`: `wave-admin server-token e2e-245 --scopes waves:read,waves:write,device-keys:write --tags tag:t245`.
 * - Optional `T245_CONTAINER_PREFIX`: die Länge von `WAVE_IPV4_CONTAINER` des Testsystems (Standard `/10`, dann ist
 *   nichts „größer als der Container“). Ist sie gesetzt und größer als 16 (z. B. `20`), prüft K4 den Fehlercode
 *   `prefix_length_exceeds_container`; sonst wird K4 übersprungen.
 *
 * Woran die Blockgröße sichtbar ist: Die Oberfläche zeigt den Block eines Waves nicht. Das erste Gerät eines Waves
 * bekommt aber immer die niedrigste freie Adresse, also Blockanfang + 1. Der Eigentümer (APP_USER, `owner_email` der
 * Test-Waves) liest sie in `/api/waves/<id>/acl` (`devices[].ipv4`). Daraus folgt der Blockanfang; er muss auf die
 * Blockgröße ausgerichtet sein, und die Blöcke verschiedener Waves dürfen sich nicht überschneiden. Die Geräte melden
 * sich ohne Browser über `/v1/machine/register` an (Signatur wie in t182/t243/t244). Am Ende entfernt der Eigentümer
 * die Waves über die Oberfläche.
 *
 * Zuordnung der Kriterien:
 * - K1 Ohne `prefix_length`: 201, Antwort nennt 16, Adresse des Geräts liegt in einem auf /16 ausgerichteten Block.
 * - K2 Mit 22: 201, Antwort nennt 22, auch bei Abruf per Id und per `external_id`; Block ausgerichtet auf /22.
 * - K3 15, 27, „abc“: 422 `invalid_prefix_length` mit `field: prefix_length`; danach 404 bei `by-external-id`.
 * - K4 Block größer als der Container: 422 `prefix_length_exceeds_container`, nicht `container_full`, kein 500.
 * - K5 Idempotenz: gleiche Größe 200 mit demselben Wave; andere Größe 409 `external_id_conflict` mit `prefix_length` in
 *   `fields`; ohne Angabe bei einem /22 ebenso 409, bei einem /16 200.
 * - K6 Gleichzeitig angelegte /22 und ein /24 überschneiden sich weder untereinander noch mit dem /16 aus K1.
 *
 * Nicht über die Oberfläche prüfbar, mit Grund (Beleg: `apps/control/test/server-api.test.ts`, Gruppe
 * „with a block size (#245)“, und `apps/control/test/server-wave-prefix-migration.test.ts`):
 * - „Bestehende Waves gelten nach der Migration als /16 und behalten ihren Block“: Das Testsystem ist schon
 *   migriert; der Migrationstest belegt es an einer Datenbank, die erst bis 0034 migriert und dann auf 0035 gehoben wird.
 * - „Kein Platzhalter-Konto bei Fehlern“: Konten lassen sich in der Oberfläche nicht auflisten; K3 belegt, dass nichts
 *   in `server_waves` steht (404), der Unit-Test die übrigen Tabellen.
 *
 * Beschriftungen gelten für `en-US` (Config); es gibt keine Selektoren, weil die Fälle über die API laufen.
 */
import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from "node:crypto";
import { type APIRequestContext, type BrowserContext, expect, type Page, test } from "@playwright/test";
import { deleteWave, env, login, newSession } from "./helpers.ts";

const run = Math.random().toString(36).slice(2, 8);
const TAG = "tag:t245";
const SERVER_TOKEN = process.env.SERVER_API_TOKEN ?? "";
const CONTAINER_PREFIX = Number(process.env.T245_CONTAINER_PREFIX ?? "10");

const defaultName = `t245-d-${run}`;
const mainName = `t245-m-${run}`;
const mainExternalId = `t245-m-${run}`;
const smallName = `t245-s-${run}`;
const crowd = [0, 1, 2].map((i) => `t245-c${i}-${run}`);

let owner: { ctx: BrowserContext; page: Page };
const names: string[] = [];
/** Blockanfang und Größe je Wave, aus der Adresse des ersten Geräts. */
const blocks: { name: string; base: number; length: number }[] = [];

const api = (request: APIRequestContext, method: string, path: string, body?: unknown) =>
  request.fetch(`${env("APP_URL")}/api/v1/server${path}`, {
    method,
    headers: {
      authorization: `Bearer ${SERVER_TOKEN}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { data: JSON.stringify(body) }),
    failOnStatusCode: false,
  });

const newWave = (request: APIRequestContext, externalId: string, name: string, extra: object = {}) =>
  api(request, "POST", "/waves", {
    external_id: externalId,
    name,
    dns_suffix: `${name}.wave.internal`,
    owner_email: env("APP_USER"),
    ...extra,
  });

const ipv4ToInt = (ip: string): number => ip.split(".").reduce((sum, part) => sum * 256 + Number(part), 0);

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
    hostname: `t245-${label}-${run}`,
    machineKey: rawPublic(machine.publicKey),
    discoKey: rawPublic(generateKeyPairSync("x25519").publicKey),
    privateKey: machine.privateKey,
  };
}

/** Eine signierte Anfrage des Geräts; Aufbau wie `buildAuthorizationHeader()` (siehe t182). */
async function signed(request: APIRequestContext, device: Device, path: string, payload: string) {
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

async function join(request: APIRequestContext, device: Device, waveId: string): Promise<void> {
  const key = await api(request, "POST", `/waves/${waveId}/device-keys`, { tag: TAG });
  expect(key.status(), `device-keys: ${await key.text()}`).toBe(201);
  const authKey = ((await key.json()) as { authKey: string }).authKey;
  const reg = await signed(
    request,
    device,
    "/v1/machine/register",
    JSON.stringify({
      machineKey: device.machineKey,
      nodeKey: rawPublic(generateKeyPairSync("x25519").publicKey),
      discoKey: device.discoKey,
      hostname: device.hostname,
      os: "linux",
      authKey,
    }),
  );
  expect(reg.status()).toBe(200);
  expect(((await reg.json()) as { status: string }).status).toBe("authorized");
}

/**
 * Legt ein Gerät in das Wave und gibt Blockanfang und Größe zurück. Die erste Adresse ist Blockanfang + 1; der
 * Blockanfang muss auf die Größe des Blocks ausgerichtet sein, sonst wäre es kein Block dieser Größe.
 */
async function blockOf(
  request: APIRequestContext,
  waveId: string,
  name: string,
  length: number,
): Promise<{ name: string; base: number; length: number }> {
  const device = newDevice(name.slice(5, 9));
  await join(request, device, waveId);
  const res = await owner.page.request.get(`/api/waves/${waveId}/acl`);
  expect(res.status()).toBe(200);
  const view = (await res.json()) as { devices: { hostname: string; ipv4: string }[] };
  const found = view.devices.find((entry) => entry.hostname === device.hostname);
  expect(found, `Gerät ${device.hostname} fehlt im Wave`).toBeDefined();
  const base = ipv4ToInt((found as { ipv4: string }).ipv4) - 1;
  expect(base % 2 ** (32 - length), `${found?.ipv4} liegt nicht in einem /${length}`).toBe(0);
  const block = { name, base, length };
  blocks.push(block);
  return block;
}

test.describe("Betreiber-API: Blockgröße beim Anlegen eines Waves", () => {
  test.describe.configure({ mode: "serial" });

  let mainId = "";

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000);
    if (!SERVER_TOKEN) {
      throw new Error(
        "SERVER_API_TOKEN ist nicht gesetzt: ein Server-Token mit waves:read,waves:write,device-keys:write und " +
          "--tags tag:t245 (wave-admin server-token …) sowie SERVER_API_ALLOWED_CIDRS mit der Adresse des " +
          "Tests gehören zum Testsystem.",
      );
    }
    owner = { ctx: await newSession(browser), page: undefined as unknown as Page };
    owner.page = await owner.ctx.newPage();
    await login(owner.page, env("APP_USER"), env("APP_PASSWORD"));
  });

  test.afterAll(async () => {
    try {
      if (owner?.page) for (const name of names) await deleteWave(owner.page, name);
    } finally {
      await owner?.ctx.close();
    }
  });

  test("K1 Ohne prefix_length: 201, die Antwort nennt 16, das Wave hat ein /16", { tag: "@t245" }, async ({
    request,
  }) => {
    test.setTimeout(120_000);
    const res = await newWave(request, `t245-d-${run}`, defaultName);
    expect(res.status()).toBe(201);
    const body = (await res.json()) as { waveId: string; prefixLength: number };
    names.push(defaultName);
    expect(body.prefixLength).toBe(16);
    await blockOf(request, body.waveId, defaultName, 16);
  });

  test("K2 Mit prefix_length 22: 201, die Antwort nennt 22, auch bei jedem Abruf; das Wave hat ein /22", {
    tag: "@t245",
  }, async ({ request }) => {
    test.setTimeout(120_000);
    const res = await newWave(request, mainExternalId, mainName, { prefix_length: 22 });
    expect(res.status()).toBe(201);
    const body = (await res.json()) as { waveId: string; prefixLength: number };
    mainId = body.waveId;
    names.push(mainName);
    expect(body.prefixLength).toBe(22);

    const byId = await api(request, "GET", `/waves/${mainId}`);
    const byExternal = await api(request, "GET", `/waves/by-external-id/${mainExternalId}`);
    expect(((await byId.json()) as { prefixLength: number }).prefixLength).toBe(22);
    expect(((await byExternal.json()) as { prefixLength: number }).prefixLength).toBe(22);
    await blockOf(request, mainId, mainName, 22);
  });

  test("K3 15, 27 und „abc“: 422 invalid_prefix_length mit dem Feld, und es entsteht kein Wave", {
    tag: "@t245",
  }, async ({ request }) => {
    const externalId = `t245-x-${run}`;
    for (const bad of [15, 27, "abc"]) {
      const res = await newWave(request, externalId, `t245-x-${run}`, { prefix_length: bad });
      expect([res.status(), bad]).toEqual([422, bad]);
      const body = (await res.json()) as { code: string; field: string };
      expect(body.code).toBe("invalid_prefix_length");
      expect(body.field).toBe("prefix_length");
    }
    const read = await api(request, "GET", `/waves/by-external-id/${externalId}`);
    expect(read.status()).toBe(404);
  });

  test("K4 Block größer als der Container: prefix_length_exceeds_container, nicht container_full, kein 500", {
    tag: "@t245",
  }, async ({ request }) => {
    test.skip(
      !(CONTAINER_PREFIX > 16),
      "T245_CONTAINER_PREFIX nicht gesetzt (oder höchstens 16): am Testsystem ist kein Block größer als der Container",
    );
    const externalId = `t245-big-${run}`;
    const res = await newWave(request, externalId, `t245-big-${run}`, { prefix_length: 16 });
    expect(res.status()).toBe(422);
    const body = (await res.json()) as { code: string; field: string };
    expect(body.code).toBe("prefix_length_exceeds_container");
    expect(body.field).toBe("prefix_length");
    expect((await api(request, "GET", `/waves/by-external-id/${externalId}`)).status()).toBe(404);
  });

  test("K5 Dieselbe external_id: gleiche Größe 200, andere 409 external_id_conflict mit prefix_length", {
    tag: "@t245",
  }, async ({ request }) => {
    const same = await newWave(request, mainExternalId, mainName, { prefix_length: 22 });
    expect(same.status()).toBe(200);
    expect(((await same.json()) as { waveId: string }).waveId).toBe(mainId);

    // Das /22 aus K2: eine andere Größe und auch „ohne Angabe“ (also 16) sind ein Konflikt.
    for (const change of [{ prefix_length: 24 }, { prefix_length: 16 }, {}]) {
      const res = await newWave(request, mainExternalId, mainName, change);
      expect([res.status(), change]).toEqual([409, change]);
      const body = (await res.json()) as { code: string; fields: string[] };
      expect(body.code).toBe("external_id_conflict");
      expect(body.fields).toContain("prefix_length");
    }

    // Das /16 aus K1: ohne Angabe und mit 16 ist es dasselbe Wave, mit 22 ein Konflikt.
    const first = await api(request, "GET", `/waves/by-external-id/t245-d-${run}`);
    const firstId = ((await first.json()) as { waveId: string }).waveId;
    for (const change of [{}, { prefix_length: 16 }]) {
      const res = await newWave(request, `t245-d-${run}`, defaultName, change);
      expect([res.status(), change]).toEqual([200, change]);
      expect(((await res.json()) as { waveId: string }).waveId).toBe(firstId);
    }
    const other = await newWave(request, `t245-d-${run}`, defaultName, { prefix_length: 22 });
    expect(other.status()).toBe(409);
    expect(((await other.json()) as { fields: string[] }).fields).toContain("prefix_length");
  });

  test("K6 Mehrere /22, gleichzeitig angelegt, und ein /24 überschneiden sich mit nichts", {
    tag: "@t245",
  }, async ({ request }) => {
    test.setTimeout(240_000);
    const made = await Promise.all([
      ...crowd.map((name) => newWave(request, name, name, { prefix_length: 22 })),
      newWave(request, smallName, smallName, { prefix_length: 24 }),
    ]);
    const ids: { id: string; name: string; length: number }[] = [];
    for (const [i, res] of made.entries()) {
      expect(res.status(), await res.text()).toBe(201);
      const name = i < crowd.length ? (crowd[i] as string) : smallName;
      names.push(name);
      ids.push({
        id: ((await res.json()) as { waveId: string }).waveId,
        name,
        length: i < crowd.length ? 22 : 24,
      });
    }
    for (const { id, name, length } of ids) await blockOf(request, id, name, length);

    // Alle Blöcke des Laufs (/16 aus K1, /22 aus K2 und K6, /24): keine zwei überschneiden sich.
    expect(blocks).toHaveLength(6);
    const sorted = [...blocks].sort((a, b) => a.base - b.base);
    for (let i = 1; i < sorted.length; i++) {
      const before = sorted[i - 1] as (typeof sorted)[number];
      const next = sorted[i] as (typeof sorted)[number];
      expect(
        before.base + 2 ** (32 - before.length),
        `${before.name} (/${before.length}) überschneidet ${next.name} (/${next.length})`,
      ).toBeLessThanOrEqual(next.base);
    }
  });
});
