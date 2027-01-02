/**
 * Ticket #244: Betreiber-API, Start-Policy beim Anlegen eines Waves
 * (`POST /api/v1/server/waves` mit dem optionalen Feld `policy`).
 *
 * Voraussetzung am Testsystem (entscheidet das System, nicht der Test; die Oberfläche kennt keine Server-Tokens):
 * - `SERVER_API_ALLOWED_CIDRS` enthält die Adresse, von der der Test läuft (sonst 403 `network_not_allowed`).
 * - `SERVER_API_TOKEN`: Server-Token mit den Bereichen `waves:read,waves:write,device-keys:write` und dem erlaubten Tag
 *   `tag:efb-admin`: `wave-admin server-token e2e-244 --scopes waves:read,waves:write,device-keys:write --tags tag:efb-admin`.
 *
 * Aufbau: Eigentümer (APP_USER) ist `owner_email` der Test-Waves, damit `/api/waves/<id>/acl` und `/audit` in seiner
 * Sitzung lesbar sind. Die Fälle bauen aufeinander auf (`serial`). Die Geräte melden sich ohne Browser über
 * `/v1/machine/register` an (Signatur wie in t182/t243) und bekommen ihr Tag vom Eigentümer
 * (`PUT /api/waves/<id>/nodes/<node>/tags`); die Dienste meldet ein Gerät über `/v1/local-services`. Die Reichweite
 * steht im Feld `reach` von `/api/waves/<id>/acl`. Am Ende entfernt der Eigentümer die Waves über die Oberfläche.
 *
 * Zuordnung der Kriterien:
 * - K1 Anlegen mit der Beispiel-Policy: 201, ACL-Bereich = genau diese Policy, Audit-Eintrag `acl.set` des Server-Tokens.
 * - K2 Reichweite: Admin-Gerät alle Dienste (auch einen später gemeldeten), User-Gerät nur `assistent`, Gerät ohne
 *   Tag nichts, Geräte untereinander nichts.
 * - K3 Ungültige Policy: 422 `invalid_policy` mit `errors`, danach 404 bei `by-external-id`.
 * - K4 Unbekannter Tag/Dienst: Wave wird trotzdem angelegt (201, `warnings`).
 * - K5 Policy nachträglich geändert, derselbe POST nochmal (mit und ohne `policy`): die geänderte Policy bleibt.
 * - K6 Ohne `policy`: 201, ACL-Bereich ohne Policy, kein `warnings`.
 *
 * Nicht über die Oberfläche prüfbar, mit Grund (Beleg: `apps/control/test/server-api.test.ts`, Gruppe
 * „with a start policy (#244)“):
 * - K3, „kein Platzhalter-Konto“: Konten lassen sich in der Oberfläche nicht auflisten. Der Fall belegt, dass nichts
 *   in `server_waves` steht (404); den Rollback des Kontos belegt der Unit-Test.
 *
 * Beschriftungen gelten für `en-US` (Config); es gibt keine Selektoren, weil die Fälle über die API laufen.
 */
import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from "node:crypto";
import { type APIRequestContext, type BrowserContext, expect, type Page, test } from "@playwright/test";
import { deleteWave, env, login, newSession } from "./helpers.ts";

const run = Math.random().toString(36).slice(2, 8);
const mainName = `t244-${run}`;
const mainExternalId = `t244-${run}`;
const unknownName = `t244-u-${run}`;
const plainName = `t244-p-${run}`;
const invalidExternalId = `t244-x-${run}`;
const ADMIN = "tag:efb-admin";
const USER = "tag:efb-user";

const START_POLICY = {
  acls: [
    { src: [ADMIN], dst: ["svc:*"], ports: ["tcp:443"] },
    { src: [USER], dst: ["svc:assistent"], ports: ["tcp:443"] },
  ],
};

let owner: { ctx: BrowserContext; page: Page };
let mainId = "";
const created: string[] = [];

const SERVER_TOKEN = process.env.SERVER_API_TOKEN ?? "";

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

interface Device {
  hostname: string;
  machineKey: string;
  discoKey: string;
  privateKey: KeyObject;
  nodeId?: string;
}

/** Roher 32-Byte-Schlüssel in Base64, wie ihn die Registrierung erwartet. */
const rawPublic = (key: KeyObject): string =>
  key.export({ format: "der", type: "spki" }).subarray(-32).toString("base64");

function newDevice(label: string): Device {
  const machine = generateKeyPairSync("ed25519");
  return {
    hostname: `t244-${label}-${run}`,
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
  const key = await api(request, "POST", `/waves/${waveId}/device-keys`, { tag: ADMIN });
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

interface AclView {
  policy: unknown;
  reach: string[];
  devices: { id: string; hostname: string; tags: string[] }[];
}

async function aclOf(page: Page, waveId: string): Promise<AclView> {
  const res = await page.request.get(`/api/waves/${waveId}/acl`);
  expect(res.status()).toBe(200);
  return (await res.json()) as AclView;
}

/** Die Zeile der Reichweite eines Geräts, ohne die Spaltenauffüllung. */
const reachLine = (view: AclView, hostname: string): string => {
  const line = view.reach.find((entry) => entry.trim().startsWith(hostname));
  expect(line, `keine Reichweite für ${hostname}`).toBeDefined();
  return (line as string).replace(/\s+/g, " ").trim();
};

const putPolicy = (page: Page, waveId: string, policy: unknown) =>
  page.request.put(`/api/waves/${waveId}/acl`, { data: policy });

const auditText = async (page: Page, waveId: string): Promise<string> =>
  (await page.request.get(`/api/waves/${waveId}/audit?limit=200`)).text();

test.describe("Betreiber-API: Start-Policy beim Anlegen eines Waves", () => {
  test.describe.configure({ mode: "serial" });

  const admin = newDevice("admin");
  const user = newDevice("user");
  const bare = newDevice("bare");
  let createdBody: Record<string, unknown> = {};

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000);
    if (!SERVER_TOKEN) {
      throw new Error(
        "SERVER_API_TOKEN ist nicht gesetzt: ein Server-Token mit waves:read,waves:write,device-keys:write und " +
          "--tags tag:efb-admin (wave-admin server-token …) sowie SERVER_API_ALLOWED_CIDRS mit der Adresse des " +
          "Tests gehören zum Testsystem.",
      );
    }
    owner = { ctx: await newSession(browser), page: undefined as unknown as Page };
    owner.page = await owner.ctx.newPage();
    await login(owner.page, env("APP_USER"), env("APP_PASSWORD"));
  });

  test.afterAll(async () => {
    try {
      if (owner?.page) {
        for (const name of [mainName, unknownName, plainName]) await deleteWave(owner.page, name);
      }
    } finally {
      await owner?.ctx.close();
    }
  });

  test("K1 Anlegen mit der Beispiel-Policy: 201, genau diese Policy im ACL-Bereich, Audit-Eintrag", {
    tag: "@t244",
  }, async ({ request }) => {
    const res = await newWave(request, mainExternalId, mainName, { policy: START_POLICY });
    expect(res.status()).toBe(201);
    createdBody = (await res.json()) as Record<string, unknown>;
    mainId = createdBody.waveId as string;
    created.push(mainId);

    const view = await aclOf(owner.page, mainId);
    expect(view.policy).toEqual(START_POLICY);

    const audit = await auditText(owner.page, mainId);
    expect(audit).toContain("acl.set");
    expect(audit).toContain("server-token:");
    expect(audit).toContain(ADMIN);
  });

  test("K2 Admin erreicht alle Dienste (auch einen später gemeldeten), User nur assistent, ohne Tag nichts", {
    tag: "@t244",
  }, async ({ request }) => {
    test.setTimeout(120_000);
    for (const device of [admin, user, bare]) await join(request, device, mainId);

    // Die Tags vergibt der Eigentümer; das Gerät ohne Tag bekommt keines.
    const devices = (await aclOf(owner.page, mainId)).devices;
    const idOf = (device: Device) => devices.find((entry) => entry.hostname === device.hostname)?.id;
    for (const [device, tags] of [
      [admin, [ADMIN]],
      [user, [USER]],
      [bare, []],
    ] as const) {
      const res = await owner.page.request.put(`/api/waves/${mainId}/nodes/${idOf(device)}/tags`, {
        data: { tags },
      });
      expect(res.status()).toBe(200);
    }

    const report = (names: string[]) =>
      signed(request, admin, "/v1/local-services", JSON.stringify({ names }));
    expect((await report(["assistent", "wiki"])).status()).toBe(200);

    const others = (self: Device) => [admin, user, bare].filter((d) => d !== self).map((d) => d.hostname);
    let view = await aclOf(owner.page, mainId);
    const adminLine = reachLine(view, admin.hostname);
    expect(adminLine).toContain("svc:assistent (tcp:443)");
    expect(adminLine).toContain("svc:wiki (tcp:443)");
    const userLine = reachLine(view, user.hostname);
    expect(userLine).toContain("svc:assistent (tcp:443)");
    expect(userLine).not.toContain("svc:wiki");
    expect(reachLine(view, bare.hostname)).toMatch(/-> nothing$/);
    for (const [device, line] of [
      [admin, adminLine],
      [user, userLine],
      [bare, reachLine(view, bare.hostname)],
    ] as const) {
      // Die Reichweite nennt die anderen Geräte nicht, auch nicht mit Port.
      for (const other of others(device)) expect(line.split("->")[1]).not.toContain(other);
    }

    // Ein Dienst, der erst jetzt gemeldet wird, gehört dem Admin sofort, dem User nicht.
    expect((await report(["assistent", "wiki", "spaeter"])).status()).toBe(200);
    view = await aclOf(owner.page, mainId);
    expect(reachLine(view, admin.hostname)).toContain("svc:spaeter (tcp:443)");
    expect(reachLine(view, user.hostname)).not.toContain("svc:spaeter");
    expect(reachLine(view, bare.hostname)).toMatch(/-> nothing$/);
  });

  test("K3 Ungültige Policy: 422 invalid_policy mit errors, danach findet by-external-id nichts", {
    tag: "@t244",
  }, async ({ request }) => {
    for (const policy of ["open", { acls: [{ src: ["svc:assistent"], dst: [USER], ports: ["tcp:443"] }] }]) {
      const res = await newWave(request, invalidExternalId, `t244-x-${run}`, {
        owner_email: `t244-new-${run}@example.test`,
        policy,
      });
      expect(res.status()).toBe(422);
      const body = (await res.json()) as { code: string; errors: string[] };
      expect(body.code).toBe("invalid_policy");
      expect(body.errors.length).toBeGreaterThan(0);
    }
    const read = await api(request, "GET", `/waves/by-external-id/${invalidExternalId}`);
    expect(read.status()).toBe(404);
  });

  test("K4 Policy mit noch unbekanntem Tag oder Dienst: das Wave wird trotzdem angelegt", {
    tag: "@t244",
  }, async ({ request }) => {
    const policy = {
      acls: [{ src: ["tag:efb-noch-keiner"], dst: ["svc:gibt-es-nicht"], ports: ["tcp:443"] }],
    };
    const res = await newWave(request, `t244-u-${run}`, unknownName, { policy });
    expect(res.status()).toBe(201);
    const body = (await res.json()) as { waveId: string; warnings: string[] };
    created.push(body.waveId);
    expect(body.warnings.length).toBeGreaterThan(0);
    expect((await aclOf(owner.page, body.waveId)).policy).toEqual(policy);
  });

  test("K5 Policy nachträglich geändert, derselbe POST nochmal: die geänderte Policy bleibt", {
    tag: "@t244",
  }, async ({ request }) => {
    const changed = { acls: [{ src: [ADMIN], dst: [USER], ports: ["tcp:22"] }] };
    const put = await putPolicy(owner.page, mainId, changed);
    expect(put.status()).toBe(200);

    const again = await newWave(request, mainExternalId, mainName, { policy: START_POLICY });
    expect(again.status()).toBe(200);
    expect(((await again.json()) as { waveId: string }).waveId).toBe(mainId);
    expect((await aclOf(owner.page, mainId)).policy).toEqual(changed);

    const without = await newWave(request, mainExternalId, mainName);
    expect(without.status()).toBe(200);
    expect((await aclOf(owner.page, mainId)).policy).toEqual(changed);
  });

  test("K6 Ohne policy verhält sich alles wie bisher: Wave ohne Policy", { tag: "@t244" }, async ({
    request,
  }) => {
    const res = await newWave(request, `t244-p-${run}`, plainName);
    expect(res.status()).toBe(201);
    const body = (await res.json()) as { waveId: string; warnings?: string[] };
    created.push(body.waveId);
    expect(body.warnings).toBeUndefined();
    expect((await aclOf(owner.page, body.waveId)).policy).toBeNull();
    expect(await auditText(owner.page, body.waveId)).not.toContain("acl.set");
  });
});
