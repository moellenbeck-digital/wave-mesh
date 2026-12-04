/**
 * Ticket #182 (W3): Nutzergebundene Einmal-Pre-Auth-Keys per Management-API ausstellen
 * (`POST /api/v1/waves/{wave}/members/{email}/auth-keys`, Bereich `auth-keys:write`).
 *
 * Aufbau: Der Eigentümer (APP_USER) legt eine Wave an und lädt ein normales Mitglied ein, das per Einladung
 * annimmt. Der Eigentümer erzeugt Service-Tokens in der Oberfläche (`/waves/<id>/tokens`); der API-Aufruf läuft über
 * die `request`-Fixture, also ohne Sitzung. Die Fälle bauen aufeinander auf (`serial`).
 *
 * Das Gerät entsteht mit einer signierten Registrierung (`POST /v1/machine/register` mit `authKey`, Ed25519-Schlüssel
 * des Tests, Signatur wie in `packages/crypto/src/httpsig.ts`, Aufbau wie in `t116-geraete-kontingent.e2e.ts`) — ohne
 * Browser-Freigabe, das ist der Kern des Tickets. Beobachtet wird die Folge in der Oberfläche:
 *
 * - Wer das Gerät besitzt: `GET /api/waves/<id>/acl` (die Quelle der Zugriffsseite) nennt je Gerät E-Mail,
 *   Rolle und Tags; die Wave-Karte des Mitglieds bietet zum Gerät das Umbenennen an (nur der Besitzer und
 *   Verwalter), die des Eigentümers das Entfernen.
 * - Audit: Verlauf auf `/waves/<id>/access` (Akteur `token:<name>`, `auth-key.create`; Anmeldung `device.enrol`) und
 *   `GET /api/waves/<id>/audit` für die Details (Key-Id, Nutzer, ausstellendes Token).
 *
 * Nicht über die Oberfläche prüfbar, mit Grund (Beleg: `apps/control/test/management-api.test.ts`, Gruppen
 * „issuing a pre-auth key“ und „enrolling a device with an issued key“):
 * - Gerätelimit beim Einlösen und unverbrauchter Key danach: Das Limit gilt nur für Waves mit Kundenkonto ohne Abo; die
 *   Oberfläche legt keines an, die Test-Wave hat keines (siehe t116). Beleg: „the device limit holds like in the
 *   browser flow, and the key stays usable“.
 * - Ein entfernter Mitglieds-Key und die Pause einer Wave: brauchen Abo bzw. Zustände, die sich hier nicht herstellen
 *   lassen. Beleg: „a member removed after the key was issued cannot use it“.
 * - Rate-Limit je Token: lässt sich am Testsystem nicht niedrig setzen. Beleg: „the rate limit of the token applies“.
 *
 * Der abgelaufene Key braucht echte Zeit: kürzeste Laufzeit sind 1 Minute, der Fall wartet 65 Sekunden.
 *
 * Testdaten: zwei Waves mit Lauf-Kennung (die zweite nur für `wrong_wave`), ein Mitglied mit fester Adresse, Tokens
 * mit Lauf-Kennung. Am Ende entfernt der Eigentümer die Geräte und die Waves; das Mitgliedskonto bleibt (die
 * Oberfläche löscht keine Konten). Beschriftungen gelten für `en-US` (Config).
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
import {
  accept,
  createWave,
  deleteWave,
  env,
  invite,
  login,
  memberRow,
  newSession,
  userIdOf,
  waveCard,
  waveId,
} from "./helpers.ts";

const run = Math.random().toString(36).slice(2, 8);
const waveName = `t182-${run}`;
const otherWaveName = `t182-b-${run}`;
const memberMail = "t182-member@example.test";
/** Eine Adresse ohne Konto und ohne Mitgliedschaft: Ziel des 409 `not_member`. */
const strangerMail = `t182-stranger-${run}@example.test`;
const keyToken = `activation-${run}`;
const plainToken = `members-only-${run}`;
const HOST = `t182-lobby-${run}`;
const TAG = "tag:kiosk";

let owner: { ctx: BrowserContext; page: Page };
let member: { ctx: BrowserContext; page: Page };
let id: string;
let otherId: string;
let memberId: string;
/** Klartext der Tokens und des ersten Keys; nur im Speicher des Tests. */
let keyBearer = "";
let plainBearer = "";
let firstKey = "";
let firstKeyId = "";
let enrolledNodeId = "";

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
    hostname: `t182-${label}-${run}`,
    machineKey: rawPublic(machine.publicKey),
    discoKey: rawPublic(generateKeyPairSync("x25519").publicKey),
    privateKey: machine.privateKey,
  };
}

/** Die Registrierung mit Pre-Auth-Key; Aufbau der Signatur wie `buildAuthorizationHeader()`. */
async function registerWithKey(
  api: APIRequestContext,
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
  return api.fetch(path, {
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

/** Erzeugt ein Token in der Oberfläche und liefert den Klartext. */
async function createToken(name: string, scopes: string[], tags: string[] = []): Promise<string> {
  await owner.page.goto(`/waves/${id}/tokens`);
  await expect(owner.page.getByRole("heading", { level: 1 })).toBeVisible();
  await owner.page.locator("#service-token-name").fill(name);
  for (const scope of scopes) await owner.page.locator(`[id="service-token-scope-${scope}"]`).check();
  // The field appears with the scope auth-keys:write: the tags its keys may give.
  if (tags.length > 0) await owner.page.locator("#service-token-tags").fill(tags.join(","));
  await expect(async () => {
    await owner.page.locator("#service-token-create").click();
    await expect(owner.page.locator("#service-token-plaintext")).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 20_000 });
  const token = await owner.page.locator("#service-token-plaintext").inputValue();
  expect(token).toMatch(/^wavetoken-\S{20,}$/);
  await owner.page.locator("#service-token-done").click();
  return token;
}

const authKeysUrl = (wave: string, email: string) =>
  `${env("APP_URL")}/api/v1/waves/${wave}/members/${encodeURIComponent(email)}/auth-keys`;

function issue(
  request: APIRequestContext,
  bearer: string,
  email: string,
  body?: Record<string, unknown>,
  wave = id,
) {
  return request.fetch(authKeysUrl(wave, email), {
    method: "POST",
    headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
    ...(body ? { data: JSON.stringify(body) } : {}),
    failOnStatusCode: false,
  });
}

interface AclDevice {
  id: string;
  hostname: string;
  email: string | null;
  role: string | null;
  tags: string[];
}

async function devicesOf(page: Page): Promise<AclDevice[]> {
  const res = await page.request.get(`/api/waves/${id}/acl`);
  expect(res.status()).toBe(200);
  return ((await res.json()) as { devices: AclDevice[] }).devices;
}

async function ownerCard() {
  await owner.page.goto("/");
  return waveCard(owner.page, waveName);
}

test.describe("Einmal-Pre-Auth-Keys per API", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000);
    owner = { ctx: await newSession(browser), page: undefined as unknown as Page };
    owner.page = await owner.ctx.newPage();
    member = { ctx: await newSession(browser), page: undefined as unknown as Page };
    member.page = await member.ctx.newPage();

    await login(owner.page, env("APP_USER"), env("APP_PASSWORD"));
    const card = await createWave(owner.page, waveName, `${waveName}.wave.internal`);
    id = await waveId(card);
    await accept(member.page, await invite(owner.page, card, memberMail, "member"), memberMail);
    await owner.page.goto("/");
    memberId = await userIdOf(memberRow(await waveCard(owner.page, waveName), memberMail));

    const otherCard = await createWave(owner.page, otherWaveName, `${otherWaveName}.wave.internal`);
    otherId = await waveId(otherCard);

    keyBearer = await createToken(keyToken, ["auth-keys:write"], [TAG]);
    plainBearer = await createToken(plainToken, []);
  });

  test.afterAll(async () => {
    try {
      if (owner?.page) {
        // Das Gerät des Falls „Anmelden“ zuerst, sonst bleibt es mit der Wave stehen.
        await deleteWave(owner.page, waveName).catch(() => undefined);
        await deleteWave(owner.page, otherWaveName).catch(() => undefined);
      }
    } finally {
      await owner?.ctx.close();
      await member?.ctx.close();
    }
  });

  test("Der Bereich „Pre-auth keys“ ist wählbar und nicht mehr als reserviert gekennzeichnet", {
    tag: "@t182",
  }, async () => {
    await owner.page.goto(`/waves/${id}/tokens`);
    const scope = owner.page.locator('[id="service-token-scope-auth-keys:write"]');
    await expect(scope).toBeVisible();
    await expect(scope).toBeEnabled();
    await expect(owner.page.locator("#service-token-form")).not.toContainText("reserved");
    await expect(owner.page.locator("#service-token-form")).toContainText("Pre-auth keys");
  });

  test("Token mit auth-keys:write: 201 mit authKey (wavekey-…) und Ablauf in etwa 10 Minuten", {
    tag: "@t182",
  }, async ({ request }) => {
    const before = Date.now();
    const res = await issue(request, keyBearer, memberMail, { hostname: HOST, tag: TAG });
    expect(res.status()).toBe(201);
    const body = (await res.json()) as { id: string; authKey: string; expiresAt: string; email: string };
    expect(body.authKey).toMatch(/^wavekey-\S{20,}$/);
    expect(body.email).toBe(memberMail);
    expect(body.id).toBeTruthy();
    const minutes = (new Date(body.expiresAt).getTime() - before) / 60_000;
    expect(minutes).toBeGreaterThan(9);
    expect(minutes).toBeLessThan(11);
    firstKey = body.authKey;
    firstKeyId = body.id;
  });

  test("Token ohne auth-keys:write: 403 missing_scope; Token einer anderen Wave: 403 wrong_wave", {
    tag: "@t182",
  }, async ({ request }) => {
    const noScope = await issue(request, plainBearer, memberMail);
    expect(noScope.status()).toBe(403);
    expect(((await noScope.json()) as { code: string }).code).toBe("missing_scope");

    const wrongWave = await issue(request, keyBearer, memberMail, undefined, otherId);
    expect(wrongWave.status()).toBe(403);
    expect(((await wrongWave.json()) as { code: string }).code).toBe("wrong_wave");
  });

  test("Eine E-Mail ohne Mitgliedschaft: 409 not_member, und niemand wird eingeladen", {
    tag: "@t182",
  }, async ({ request }) => {
    const res = await issue(request, keyBearer, strangerMail);
    expect(res.status()).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe("not_member");
    // Keine Einladung: die Mitgliederliste kennt die Adresse nicht, auch nicht als offene.
    await expect(memberRow(await ownerCard(), strangerMail)).toHaveCount(0);
  });

  test("minutes über 60 oder unter 1: 400; reusable wird nicht angenommen", { tag: "@t182" }, async ({
    request,
  }) => {
    for (const minutes of [61, 0, -1]) {
      const res = await issue(request, keyBearer, memberMail, { minutes });
      expect(res.status()).toBe(400);
      expect(((await res.json()) as { code: string }).code).toBe("invalid_minutes");
    }
    const tag = await issue(request, keyBearer, memberMail, { tag: "kiosk" });
    expect(tag.status()).toBe(400);
    const reusable = await issue(request, keyBearer, memberMail, { reusable: true });
    expect(reusable.status()).toBe(422);
    expect(((await reusable.json()) as { code: string }).code).toBe("reusable_not_allowed");
  });

  test("Das Gerät meldet sich mit dem Key ohne Browser-Klick an und steht beim Nutzer, mit Hostname und Tag", {
    tag: "@t182",
  }, async ({ request }) => {
    const device = newDevice("raw");
    const res = await registerWithKey(request, device, firstKey);
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { status: string; nodeId?: string };
    // „authorized“ gleich in der ersten Antwort: kein Link, keine Freigabe im Browser.
    expect(body.status).toBe("authorized");
    expect(body.nodeId).toBeTruthy();
    enrolledNodeId = body.nodeId ?? "";

    const mine = (await devicesOf(owner.page)).find((entry) => entry.id === enrolledNodeId);
    expect(mine).toBeTruthy();
    // Der Name des Keys gilt, nicht der, den das Gerät sich selbst gab.
    expect(mine?.hostname).toBe(HOST);
    expect(mine?.tags).toEqual([TAG]);
    // Es gehört dem Mitglied, nicht dem Eigentümer (der das Token erzeugt hat).
    expect(mine?.email).toBe(memberMail);
    expect(mine?.role).toBe("member");
  });

  test("Die Wave-Karte zeigt das Gerät: das Mitglied darf es umbenennen, der Eigentümer entfernen", {
    tag: "@t182",
  }, async () => {
    await member.page.goto("/");
    const memberCard = await waveCard(member.page, waveName);
    await expect(memberCard).toContainText(HOST);
    // Umbenennen darf nur, wem das Gerät gehört (oder wer verwaltet): das Mitglied sieht den Knopf, weil es seins ist.
    await expect(memberCard.locator(`form[action="/waves/${id}/nodes/${enrolledNodeId}/name"]`)).toHaveCount(
      1,
    );
    await expect(
      memberCard.locator(`form[action="/waves/${id}/nodes/${enrolledNodeId}/remove"]`),
    ).toHaveCount(0);

    const ownerView = await ownerCard();
    await expect(ownerView).toContainText(HOST);
    await expect(ownerView.locator(`form[action="/waves/${id}/nodes/${enrolledNodeId}/remove"]`)).toHaveCount(
      1,
    );
    expect(memberId).toBeTruthy();
  });

  test("Ein zweites Gerät mit demselben Key wird abgelehnt", { tag: "@t182" }, async ({ request }) => {
    const res = await registerWithKey(request, newDevice("second"), firstKey);
    expect(res.status()).toBe(403);
    const devices = await devicesOf(owner.page);
    expect(devices.filter((entry) => entry.hostname.startsWith("t182-second"))).toHaveLength(0);
  });

  test("Ein abgelaufener Key wird abgelehnt", { tag: "@t182" }, async ({ request }) => {
    test.setTimeout(150_000);
    const res = await issue(request, keyBearer, memberMail, { minutes: 1 });
    expect(res.status()).toBe(201);
    const key = ((await res.json()) as { authKey: string }).authKey;
    // Die kürzeste Laufzeit ist eine Minute.
    await owner.page.waitForTimeout(65_000);
    const late = await registerWithKey(request, newDevice("late"), key);
    expect(late.status()).toBe(403);
    const devices = await devicesOf(owner.page);
    expect(devices.filter((entry) => entry.hostname.startsWith("t182-late"))).toHaveLength(0);
  });

  test("Das Audit-Log nennt token:<name> beim Ausstellen und den Key bei der Anmeldung", {
    tag: "@t182",
  }, async () => {
    const res = await owner.page.request.get(`/api/waves/${id}/audit?limit=100`);
    expect(res.status()).toBe(200);
    const entries = (
      (await res.json()) as {
        entries: {
          actor: string;
          action: string;
          target: string | null;
          detail: Record<string, unknown> | null;
        }[];
      }
    ).entries;

    const created = entries.find(
      (entry) => entry.action === "auth-key.create" && entry.detail?.authKey === firstKeyId,
    );
    expect(created?.actor).toBe(`token:${keyToken}`);
    expect(created?.target).toBe(memberMail);
    expect(created?.detail?.expiresAt).toBeTruthy();
    // Nie der Klartext.
    expect(JSON.stringify(entries)).not.toContain(firstKey);

    const enrolled = entries.find(
      (entry) => entry.action === "device.enrol" && entry.detail?.authKey === firstKeyId,
    );
    expect(enrolled).toBeTruthy();
    expect(enrolled?.detail).toMatchObject({ user: memberMail, issuedBy: `token:${keyToken}` });

    // Dieselben Einträge im Verlauf der Zugriffsseite.
    await owner.page.goto(`/waves/${id}/access`);
    const history = owner.page.locator("li").filter({ hasText: "auth-key.create" });
    await expect(history.first()).toContainText(`token:${keyToken}`);
    await expect(owner.page.locator("li").filter({ hasText: "device.enrol" }).first()).toContainText(
      `auth-key:${firstKeyId}`,
    );
  });

  test("Aufräumen: der Eigentümer entfernt das Gerät", { tag: "@t182" }, async () => {
    const card = await ownerCard();
    await card
      .locator(`form[action="/waves/${id}/nodes/${enrolledNodeId}/remove"] button[type="submit"]`)
      .click();
    await owner.page.waitForURL((url) => url.pathname === "/");
    await expect
      .poll(async () => (await devicesOf(owner.page)).some((d) => d.id === enrolledNodeId))
      .toBe(false);
  });
});
