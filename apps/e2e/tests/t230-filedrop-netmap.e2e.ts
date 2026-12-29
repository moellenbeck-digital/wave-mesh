/**
 * Ticket #230: Filedrop (PR #231). Der Web-Anteil ist die Netmap-Erweiterung `Peer.userId`
 * (`apps/control/src/netmap/build.ts`): Am Eigentümer des Geräts erkennt der Empfänger aus seiner eigenen,
 * signierten Netmap, ob eine Datei vom selben Benutzer kommt (ohne Nachfrage annehmen) oder von einem anderen
 * (Abfrage im Tray), und ob das Gerät überhaupt ein Ziel ist (steht es nicht in der Netmap, ist es keines).
 *
 * Jeder Fall ist ein Kriterium des Tickets:
 *
 * - N1 „Zwei Geräte desselben Benutzers“: In der Netmap von Gerät A trägt `self` die `userId` des Eigentümers, Gerät B
 *   steht als Peer mit derselben `userId` darin. Die ID ist die des Eigentümers laut `/api/waves/<id>/members`.
 * - N2 „Gerät eines zweiten, eingeladenen Mitglieds“: Es steht in der Netmap von A mit einer anderen `userId` (der
 *   des Mitglieds); umgekehrt trägt `self` des Mitglieds seine eigene und A steht bei ihm mit der des Eigentümers.
 * - N3 „Gerät mit Tag“: Ein Gerät, das sich mit einem Pre-Auth-Key mit `tag:connector` anmeldet, steht in der Netmap
 *   ohne `userId`, obwohl es einem Mitglied zugeordnet ist (es ist seine Tags und nicht das seines Besitzers).
 * - N4 „ACL verbietet den Weg“: Die Policy (Zugriffsseite, „Edit as JSON“) erlaubt nur dem Eigentümer seine eigenen
 *   Geräte. Danach fehlen das Gerät des Mitglieds und der Connector in der Netmap von A (und umgekehrt A bei ihnen);
 *   B bleibt. Ohne Eintrag in der Netmap ist ein Gerät kein Ziel für Filedrop.
 * - N5 „Nach dem Lauf keine Testdaten“: Geräte, Wave und das Konto des eingeladenen Mitglieds sind über die
 *   Oberfläche entfernt.
 *
 * Nicht über die Oberfläche prüfbar, mit Grund: Die Übertragung selbst, der Tray (Annahme ohne Nachfrage bzw. Abfrage),
 * die Integration in den Datei-Manager und die Apps für iOS/Android sind keine Weboberfläche; die Netmap ist die
 * einzige Stelle, an der der Web-Anteil sichtbar wird. Beleg dafür sind die Client-Tests aus PR #231 (Auswahl der
 * Ziele und Entscheidung „derselbe Benutzer“ in `packages/ipc/src/filedrop`, Netmap-Aufbau in `apps/control`) und die
 * manuelle Abnahme der nativen Teile durch einen Menschen.
 *
 * Geräte entstehen wie in `t116-geraete-kontingent.e2e.ts` (`POST /v1/machine/register`, Ed25519-Schlüssel des Tests,
 * Signatur wie in `packages/crypto/src/httpsig.ts`, Freigabe im Browser über `/machine/authorize`) und rufen die
 * Netmap signiert ab (`GET /v1/netmap`). Der Connector meldet sich wie in `t182-preauth-key-api.e2e.ts` mit einem
 * Pre-Auth-Key an, den ein Service-Token mit `auth-keys:write` und erlaubtem `tag:connector` ausstellt (der Weg
 * über die Server-API aus t201 brauchte ein Server-Token, das die Oberfläche nicht kennt). Die Helfer sind kopiert,
 * nicht aus t116 herausgezogen: Das wäre ein Umbau bestehender Fälle.
 *
 * Voraussetzung für N3: `MAILPIT_URL` (HTTP-API von Mailpit, wie t150/t202). Die API stellt einen Key nur für ein Konto
 * mit bestätigter Adresse aus; ein Konto aus der Einladung ist unbestätigt, das bestätigte entsteht über die
 * Registrierung mit Mail. Fehlt `MAILPIT_URL`, entfällt N3 mit Hinweis (übersprungen, der Lauf ist dann nicht grün zu
 * melden), N1, N2, N4 und N5 laufen trotzdem.
 *
 * Testdaten: Der Eigentümer (APP_USER) legt eine Wave mit Lauf-Kennung an und lädt ein Mitglied mit Adresse mit
 * Lauf-Kennung ein; vier Geräte (A, B des Eigentümers, M des Mitglieds, C als Connector) und ein Service-Token.
 * Am Ende entfernt der Eigentümer Geräte und Wave, das Mitglied löscht sein Konto (`/account/delete`, seit #31).
 * Fremde Daten werden nie angefasst. Beschriftungen gelten für `en-US` (Config).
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
  newSession,
  passwordFor,
  waveCard,
  waveId,
} from "./helpers.ts";

const run = Math.random().toString(36).slice(2, 8);
const waveName = `t230-${run}`;
const memberMail = `t230-member-${run}@example.test`;
const TAG = "tag:connector";
const tokenName = `connector-${run}`;
/**
 * Ein Key für ein Mitglied geht nur an ein Konto mit bestätigter Adresse (`not_member` sonst). Ein Konto aus der
 * Einladung ist unbestätigt (siehe t202); bestätigt wird es nur über die Registrierung mit Mail aus Mailpit.
 */
const MAILPIT_URL = process.env.MAILPIT_URL?.replace(/\/+$/, "");

interface MailpitMessage {
  ID: string;
  Subject: string;
}

async function mailsTo(p: Page, address: string): Promise<MailpitMessage[]> {
  const res = await p.request.get(`${MAILPIT_URL}/api/v1/search`, { params: { query: `to:"${address}"` } });
  expect(res.status(), "Mailpit /api/v1/search").toBe(200);
  return ((await res.json()) as { messages?: MailpitMessage[] }).messages ?? [];
}

async function mailText(p: Page, address: string, subject: string): Promise<string> {
  let mailId = "";
  await expect
    .poll(
      async () => {
        mailId = (await mailsTo(p, address)).find((m) => m.Subject === subject)?.ID ?? "";
        return mailId;
      },
      {
        message: `Mail „${subject}“ an ${address} in Mailpit`,
        timeout: 30_000,
        intervals: [500, 1_000, 2_000],
      },
    )
    .not.toBe("");
  const res = await p.request.get(`${MAILPIT_URL}/api/v1/message/${mailId}`);
  expect(res.status(), "Mailpit /api/v1/message").toBe(200);
  return ((await res.json()) as { Text: string }).Text;
}

/** Die Mails der Adresse wieder aus Mailpit entfernen; ist es weg oder anders eingerichtet, ist nichts zu räumen. */
async function deleteMails(p: Page, address: string): Promise<void> {
  if (!MAILPIT_URL) return;
  try {
    const ids = (await mailsTo(p, address)).map((m) => m.ID);
    if (ids.length > 0) await p.request.delete(`${MAILPIT_URL}/api/v1/messages`, { data: { IDs: ids } });
  } catch {
    // nichts aufzuräumen
  }
}

/** Registriert ein Konto und bestätigt die Adresse über die Mail (wie t150/t202); angemeldet wird nicht. */
async function registerVerified(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/signup");
  await page.locator('[data-field="email"]').fill(email);
  await page.locator('[data-field="password"]').fill(password);
  await page.locator('[data-action="signup-submit"]').click();
  await expect(page.locator('[data-signup="sent"]')).toBeVisible();
  const text = await mailText(page, email, "Confirm your wave-mesh account");
  const found = text.match(/https?:\/\/\S+\/signup\/confirm\?token=[\w-]+/);
  expect(found, "Bestätigungslink im Mailtext").toBeTruthy();
  const url = new URL(found?.[0] ?? "");
  await page.goto(`${url.pathname}${url.search}`);
  await page.locator('[data-action="signup-confirm"]').click();
  await expect(page.locator('a[data-signup="login"]')).toBeVisible();
}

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
    hostname: `t230-${label}-${run}`,
    machineKey: rawPublic(machine.publicKey),
    discoKey: rawPublic(generateKeyPairSync("x25519").publicKey),
    privateKey: machine.privateKey,
  };
}

/** Eine signierte Anfrage des Geräts; Aufbau der Signatur wie `buildAuthorizationHeader()`. */
async function signed(
  api: APIRequestContext,
  device: Device,
  method: "GET" | "POST",
  path: string,
  payload: string,
  wave?: string,
): Promise<APIResponse> {
  const timestamp = Math.floor(Date.now() / 1000);
  const nonce = randomBytes(12).toString("base64url");
  const message = [
    "wave-sig-v1",
    method,
    path,
    String(timestamp),
    nonce,
    createHash("sha256").update(payload).digest("hex"),
  ].join("\n");
  const signature = sign(null, Buffer.from(message), device.privateKey).toString("base64");
  return api.fetch(path, {
    method,
    ...(method === "GET" ? {} : { data: payload }),
    headers: {
      "content-type": "application/json",
      authorization: `WaveSig k=${device.machineKey},t=${timestamp},n=${nonce},s=${signature}`,
      ...(wave ? { "x-wave-id": wave } : {}),
    },
    failOnStatusCode: false,
    maxRedirects: 0,
  });
}

const register = (api: APIRequestContext, device: Device, wave: string, authKey?: string) =>
  signed(
    api,
    device,
    "POST",
    "/v1/machine/register",
    JSON.stringify({
      machineKey: device.machineKey,
      nodeKey: rawPublic(generateKeyPairSync("x25519").publicKey),
      discoKey: device.discoKey,
      hostname: device.hostname,
      os: "linux",
      ...(authKey ? { authKey } : {}),
    }),
    wave,
  );

/** Das Gerät fragt nach einem Platz; die Antwort ist „offen“ mit Link und Abfragegeheimnis. */
async function askToJoin(api: APIRequestContext, device: Device, wave: string) {
  const res = await register(api, device, wave);
  const body = (await res.json()) as { status?: string; authUrl?: string; pollSecret?: string };
  expect(res.status()).toBe(200);
  expect(body.status).toBe("pending");
  const requestId = new URL(body.authUrl ?? "", "https://invalid.test").searchParams.get("request");
  expect(requestId).toBeTruthy();
  expect(body.pollSecret).toBeTruthy();
  return { requestId: requestId ?? "", pollSecret: body.pollSecret ?? "" };
}

/** Die Person gibt die Anfrage im Browser für die Wave frei, wie nach `wave login`. */
async function approve(page: Page, requestId: string, wave: { id: string; name: string }, hostname: string) {
  await page.goto(`/machine/authorize?request=${encodeURIComponent(requestId)}`);
  await page.waitForURL(/\/devices\/choose/);
  // Mit mehreren Waves wählt die Person, bei genau einer steht sie fest.
  if ((await page.locator('input[type="radio"][name="wave"]').count()) > 0) {
    await page.locator(`input[type="radio"][name="wave"][value="${wave.id}"]`).check();
  }
  await page.locator('form[action="/machine/authorize"] button[type="submit"]').click();
  await page.waitForURL(/\/devices\/connected/);
  const query = new URL(page.url()).searchParams;
  expect(query.get("wave")).toBe(wave.name);
  expect(query.get("host")).toBe(hostname);
}

async function nodeIdOf(api: APIRequestContext, device: Device, pollSecret: string): Promise<string> {
  const res = await signed(api, device, "POST", "/v1/machine/poll", JSON.stringify({ pollSecret }));
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { status: string; nodeId?: string };
  expect(body.status).toBe("authorized");
  expect(body.nodeId).toBeTruthy();
  return body.nodeId ?? "";
}

/** Was Filedrop aus der Netmap liest; mehr nimmt der Test nicht an. */
interface NetmapPeer {
  id: string;
  hostname: string;
  userId?: string;
}
interface Netmap {
  self: NetmapPeer;
  peers: NetmapPeer[];
}

/** Die signierte Netmap des Geräts, wie der Client sie abruft. */
async function netmapOf(api: APIRequestContext, device: Device, wave: string): Promise<Netmap> {
  const res = await signed(api, device, "GET", "/v1/netmap", "", wave);
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { netmap: Netmap; signature: string };
  expect(body.signature).toBeTruthy();
  return body.netmap;
}

const peerOf = (map: Netmap, device: Device): NetmapPeer | undefined =>
  map.peers.find((peer) => peer.hostname === device.hostname);

const hostnamesOf = (map: Netmap): string[] => map.peers.map((peer) => peer.hostname).sort();

interface Members {
  userId: string;
  members: { userId: string; email: string | null; role: string }[];
}

async function membersOf(page: Page): Promise<Members> {
  const res = await page.request.get(`/api/waves/${id}/members`);
  expect(res.status()).toBe(200);
  return (await res.json()) as Members;
}

/** Erzeugt ein Token in der Oberfläche und liefert den Klartext (nur im Speicher des Tests). */
async function createToken(page: Page, name: string): Promise<string> {
  await page.goto(`/waves/${id}/tokens`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.locator("#service-token-name").fill(name);
  await page.locator('[id="service-token-scope-auth-keys:write"]').check();
  // Das Feld erscheint mit dem Bereich auth-keys:write: die Tags, die seine Keys vergeben dürfen.
  await page.locator("#service-token-tags").fill(TAG);
  await expect(async () => {
    await page.locator("#service-token-create").click();
    await expect(page.locator("#service-token-plaintext")).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 20_000 });
  const token = await page.locator("#service-token-plaintext").inputValue();
  expect(token).toMatch(/^wavetoken-\S{20,}$/);
  await page.locator("#service-token-done").click();
  return token;
}

/** Ein einmaliger Pre-Auth-Key mit Tag für ein Mitglied, ausgestellt über die Verwaltungs-API. */
async function issueKey(request: APIRequestContext, bearer: string, email: string, hostname: string) {
  const res = await request.fetch(
    `${env("APP_URL")}/api/v1/waves/${id}/members/${encodeURIComponent(email)}/auth-keys`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
      data: JSON.stringify({ hostname, tag: TAG }),
      failOnStatusCode: false,
    },
  );
  expect(res.status(), await res.text()).toBe(201);
  const body = (await res.json()) as { authKey: string };
  expect(body.authKey).toMatch(/^wavekey-\S{20,}$/);
  return body.authKey;
}

interface Node {
  id: string;
  hostname: string;
}

async function nodesOf(page: Page): Promise<Node[]> {
  const res = await page.request.get(`/api/waves/${id}/nodes`);
  expect(res.status()).toBe(200);
  return ((await res.json()) as { nodes: Node[] }).nodes;
}

/** Entfernt ein Gerät über den Knopf in der Geräteliste der Wave-Karte. */
async function removeDevice(page: Page, nodeId: string): Promise<void> {
  await page.goto("/");
  const card = await waveCard(page, waveName);
  const form = card.locator(`form[action="/waves/${id}/nodes/${nodeId}/remove"]`);
  await expect(form).toHaveCount(1);
  await form.locator('button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname === "/");
  await expect.poll(async () => (await nodesOf(page)).some((n) => n.id === nodeId)).toBe(false);
}

const policySection = (page: Page) =>
  page.locator("details", { has: page.locator("summary", { hasText: "Edit as JSON" }) });

/** Legt die Policy über das JSON-Feld der Zugriffsseite an. */
async function savePolicy(page: Page, policy: unknown): Promise<void> {
  await page.goto(`/waves/${id}/access`);
  await policySection(page).locator("summary").click();
  const box = page.locator(`#policy-${id}`);
  await expect(box).toBeVisible();
  await expect(async () => {
    await box.fill(JSON.stringify(policy, null, 2));
    await policySection(page).getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Applied.")).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 20_000 });
}

const deviceA = newDevice("a");
const deviceB = newDevice("b");
const deviceM = newDevice("member");
const deviceC = newDevice("connector");

let owner: { ctx: BrowserContext; page: Page };
let member: { ctx: BrowserContext; page: Page };
let id: string;
let ownerId = "";
let memberId = "";
let memberAccountDeleted = false;
let waveDeleted = false;
const nodeIds: Record<"a" | "b" | "m" | "c", string | undefined> = {
  a: undefined,
  b: undefined,
  m: undefined,
  c: undefined,
};

/** Räumt auf, was der Lauf angelegt hat; jeder Schritt für sich, damit ein Rest die übrigen nicht aufhält. */
async function cleanup(): Promise<void> {
  const attempt = async (step: () => Promise<unknown>) => {
    try {
      await step();
    } catch {
      // Aufräumen läuft weiter; ein Rest steht im Bericht des Eigentümers, nicht hier.
    }
  };
  if (owner?.page && id && !waveDeleted) {
    for (const key of ["a", "b", "m", "c"] as const) {
      const nodeId = nodeIds[key];
      if (nodeId) await attempt(() => removeDevice(owner.page, nodeId));
    }
    await attempt(async () => {
      await deleteWave(owner.page, waveName);
      waveDeleted = true;
    });
  }
  if (member?.page && !memberAccountDeleted) {
    await attempt(async () => {
      await member.page.goto("/account/delete");
      await member.page.locator("#delete-confirm").fill(memberMail);
      await member.page.locator('#delete-form button[type="submit"]').click();
      await expect(member.page.getByTestId("delete-done")).toBeVisible();
      memberAccountDeleted = true;
    });
  }
  if (member?.page) await attempt(() => deleteMails(member.page, memberMail));
}

test.describe("Filedrop: Netmap trägt die Benutzer-ID der Geräte", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async ({ browser, request }) => {
    test.setTimeout(420_000);
    owner = { ctx: await newSession(browser), page: undefined as unknown as Page };
    owner.page = await owner.ctx.newPage();
    member = { ctx: await newSession(browser), page: undefined as unknown as Page };
    member.page = await member.ctx.newPage();

    await login(owner.page, env("APP_USER"), env("APP_PASSWORD"));
    const card = await createWave(owner.page, waveName, `${waveName}.wave.internal`);
    id = await waveId(card);
    const wave = { id, name: waveName };
    // Mit Postfach: ein bestätigtes Konto (Voraussetzung für den Connector-Key). Es meldet sich erst an, wenn die
    // Einladung offen ist, und nimmt sie beim ersten Login automatisch an (t202). Ohne Postfach entsteht das
    // Konto mit der Einladung; der Connector (N3) entfällt dann mit Begründung.
    if (MAILPIT_URL) {
      await registerVerified(member.page, memberMail, passwordFor(memberMail));
      await invite(owner.page, card, memberMail, "member");
      await login(member.page, memberMail, passwordFor(memberMail));
    } else {
      await accept(member.page, await invite(owner.page, card, memberMail, "member"), memberMail);
    }

    const people = await membersOf(owner.page);
    ownerId = people.userId;
    memberId = people.members.find((entry) => entry.email === memberMail)?.userId ?? "";

    // Zwei Geräte des Eigentümers und eines des Mitglieds: Freigabe im Browser der jeweiligen Person.
    for (const [device, key, who] of [
      [deviceA, "a", owner.page],
      [deviceB, "b", owner.page],
      [deviceM, "m", member.page],
    ] as const) {
      const { requestId, pollSecret } = await askToJoin(request, device, id);
      await approve(who, requestId, wave, device.hostname);
      nodeIds[key] = await nodeIdOf(request, device, pollSecret);
    }

    // Der Connector braucht keinen Browser: ein Key mit Tag, ausgestellt für das Mitglied.
    if (!MAILPIT_URL) return;
    const bearer = await createToken(owner.page, tokenName);
    const authKey = await issueKey(request, bearer, memberMail, deviceC.hostname);
    const res = await register(request, deviceC, id, authKey);
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { status: string; nodeId?: string };
    expect(body.status).toBe("authorized");
    nodeIds.c = body.nodeId;
  });

  test.afterAll(async () => {
    test.setTimeout(300_000);
    try {
      await cleanup();
    } finally {
      await owner?.ctx.close();
      await member?.ctx.close();
    }
  });

  test("N1 Zwei Geräte desselben Benutzers: self und Peer tragen dieselbe userId", { tag: "@t230" }, async ({
    request,
  }) => {
    expect(ownerId).toBeTruthy();
    expect(memberId).toBeTruthy();
    expect(memberId).not.toBe(ownerId);

    const map = await netmapOf(request, deviceA, id);
    expect(map.self.hostname).toBe(deviceA.hostname);
    expect(map.self.userId).toBe(ownerId);
    const b = peerOf(map, deviceB);
    expect(b?.userId).toBe(ownerId);
    expect(b?.userId).toBe(map.self.userId);

    // Von B aus gesehen ist es genauso: dieselbe ID auf beiden Seiten.
    const back = await netmapOf(request, deviceB, id);
    expect(back.self.userId).toBe(ownerId);
    expect(peerOf(back, deviceA)?.userId).toBe(ownerId);
  });

  test("N2 Gerät des eingeladenen Mitglieds: andere userId in der Netmap von A", { tag: "@t230" }, async ({
    request,
  }) => {
    const map = await netmapOf(request, deviceA, id);
    const m = peerOf(map, deviceM);
    expect(m).toBeTruthy();
    expect(m?.userId).toBe(memberId);
    expect(m?.userId).not.toBe(map.self.userId);

    // Der Empfänger liest nur seine eigene Netmap: beim Mitglied ist es spiegelbildlich.
    const theirs = await netmapOf(request, deviceM, id);
    expect(theirs.self.userId).toBe(memberId);
    expect(peerOf(theirs, deviceA)?.userId).toBe(ownerId);
    expect(peerOf(theirs, deviceA)?.userId).not.toBe(theirs.self.userId);
  });

  test("N3 Gerät mit tag:connector steht in der Netmap ohne userId", { tag: "@t230" }, async ({
    request,
  }) => {
    test.skip(
      !MAILPIT_URL,
      "MAILPIT_URL fehlt: ohne bestätigtes Mitgliedskonto stellt die API keinen Key aus.",
    );
    const map = await netmapOf(request, deviceA, id);
    const c = peerOf(map, deviceC);
    expect(c).toBeTruthy();
    // Das Feld fehlt ganz; ein Leser deutet „fehlt“ als „nicht derselbe Benutzer“.
    expect(c).not.toHaveProperty("userId");

    // Die Zuordnung zum Mitglied besteht (Zugriffsseite), nur die Netmap nennt sie wegen des Tags nicht.
    const acl = await owner.page.request.get(`/api/waves/${id}/acl`);
    expect(acl.status()).toBe(200);
    const devices = (
      (await acl.json()) as { devices: { id: string; email: string | null; tags: string[] }[] }
    ).devices;
    const listed = devices.find((entry) => entry.id === nodeIds.c);
    expect(listed?.tags).toEqual([TAG]);
    expect(listed?.email).toBe(memberMail);

    // Das Gerät sieht seine eigene Netmap ebenfalls ohne userId.
    const own = await netmapOf(request, deviceC, id);
    expect(own.self).not.toHaveProperty("userId");
  });

  test("N4 Verbietet die ACL den Weg, fehlt das Gerät in der Netmap von A", { tag: "@t230" }, async ({
    request,
  }) => {
    const before = await netmapOf(request, deviceA, id);
    expect(hostnamesOf(before)).toEqual([deviceB, deviceM, deviceC].map((d) => d.hostname).sort());

    // Nur der Eigentümer darf seine eigenen Geräte erreichen; weder das Mitglied noch der Connector (Tags
    // zählen nie als `user:`) sind in einer Regel.
    const owned = `user:${env("APP_USER").toLowerCase()}`;
    await savePolicy(owner.page, { acls: [{ src: [owned], dst: [owned] }] });

    const after = await netmapOf(request, deviceA, id);
    expect(hostnamesOf(after)).toEqual([deviceB.hostname]);
    expect(peerOf(after, deviceM)).toBeUndefined();
    expect(peerOf(after, deviceC)).toBeUndefined();
    expect(peerOf(after, deviceB)?.userId).toBe(ownerId);

    // Der Weg ist in beide Richtungen zu: das Mitglied kennt A nicht mehr und hat keinen Peer.
    const theirs = await netmapOf(request, deviceM, id);
    expect(peerOf(theirs, deviceA)).toBeUndefined();
    expect(theirs.peers).toEqual([]);
  });

  test("N5 Nach dem Lauf sind keine Testdaten übrig", { tag: "@t230" }, async () => {
    test.setTimeout(300_000);
    expect((await nodesOf(owner.page)).map((n) => n.id).sort()).toEqual(
      Object.values(nodeIds)
        .filter((value): value is string => !!value)
        .sort(),
    );
    await cleanup();
    expect(waveDeleted).toBe(true);
    expect(memberAccountDeleted).toBe(true);

    const me = await owner.page.request.get("/api/me");
    expect(me.status()).toBe(200);
    const waves = ((await me.json()) as { waves: { id: string; name: string }[] }).waves;
    expect(waves.some((wave) => wave.id === id || wave.name === waveName)).toBe(false);
    expect((await member.page.request.get("/api/me")).status()).toBe(401);
  });
});
