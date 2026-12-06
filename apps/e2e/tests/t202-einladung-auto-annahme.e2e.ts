/**
 * Ticket #202 (W6): Offene Einladungen bei der Gerätefreigabe (und beim ersten Login) automatisch annehmen.
 *
 * Ein Konto mit **verifizierter** E-Mail, die einer offenen Einladung entspricht, nimmt sie beim Öffnen von
 * `/machine/authorize` an (ohne vorher `/join/…` geöffnet zu haben) und beim ersten Login (Konto noch in keinem Wave).
 * Mit `&wave=<id>` zählt nur die Einladung dieses Waves, ohne Hinweis genau eine einzige offene.
 *
 * Voraussetzung: `MAILPIT_URL` (HTTP-API von Mailpit) und `passwordSignup` auf dem Testsystem. Ein verifiziertes
 * Konto entsteht nur über die Registrierung mit Bestätigungsmail (wie t150/t159); der Einladungs-Claim (`/join/…`)
 * legt dagegen ein **nicht** verifiziertes Konto an (`setPassword(..., { verified: false })`). Fehlt eines von beiden,
 * überspringen die Fälle K1–K6 mit Grund; der Testlauf ist dann nicht grün zu melden.
 *
 * Geräteanfragen entstehen wie in t183 mit einer signierten Registrierung (`POST /v1/machine/register`).
 *
 * Aufbau: Der Eigentümer (APP_USER) legt drei Waves `x`, `y`, `z` an. Jeder Fall legt sein verifiziertes Konto selbst
 * an (Adresse `t202-<fall>-<Lauf>@example.test`, je Lauf neu). Reihenfolge je Fall: Konto registrieren und bestätigen,
 * anmelden, **dann** einladen (sonst nähme schon der Login die Einladung an), dann `/machine/authorize` öffnen.
 * Nur K3 lädt vor dem ersten Login ein: Das ist der Fall des ersten Logins.
 *
 * Die Fälle (je Kriterium des Tickets ein `expect`-Block):
 * - K1 Genau eine offene Einladung für X, `/machine/authorize?request=…` ohne `/join/…`: Der Dialog zeigt X, nach
 *   „Add device“ steht das Gerät in X.
 * - K2 Danach: Konto in der Mitgliederliste von X mit der Rolle aus der Einladung (`admin`), keine offene Einladung
 *   mehr, der Einladungslink zeigt „nicht mehr gültig“.
 * - K3 Erster Login ohne Gerätelink: Das Konto landet auf `/` als Mitglied von X, nicht auf `/waves/new`.
 * - K4 Zwei offene Einladungen (X, Y): Ohne Hinweis wird keine angenommen (das Formular `/waves/new` erscheint wie
 *   bisher), mit `&wave=<X>` nur X; Y bleibt offen.
 * - K5 Einladung für X, Hinweis auf ein anderes Wave: Es wird nichts angenommen.
 * - K6 Andere Adresse bzw. nicht verifiziertes Konto: keine Annahme, das Verhalten bleibt wie bisher.
 * - K7 Audit-Log von X (`GET /api/waves/<id>/audit`): `invite.accept` mit dem Hinweis „automatisch bei
 *   Gerätefreigabe“ und `member.join` des Kontos aus K1; für den Login-Fall (K3) „automatisch beim Login“.
 *
 * Nicht über die Oberfläche prüfbar, mit Grund:
 * - K8 „Ist X pausiert oder sein Gerätelimit erreicht, erscheint nach der automatischen Annahme dieselbe Meldung wie
 *   nach manueller Annahme“: Pausieren und das Gerätelimit gibt es nur für Waves mit Kundenkonto (Abo/Abrechnung). Ein
 *   Kundenkonto lässt sich in der Oberfläche nicht anlegen, die Test-Waves haben keines (siehe t116, Gerät 101 nicht
 *   erreichbar). Die Meldung selbst kommt unverändert aus `approveRequest` (`POST /machine/authorize`), nicht aus der
 *   Annahme. Beleg: `apps/control/test/auto-accept-invite.test.ts`.
 * - Rollen- und Platzlimit-Verhalten der Annahme selbst, Wettlauf mit einem Klick auf den Link, widerrufene Einladung:
 *   nicht gezielt auszulösen. Beleg: dieselbe Testdatei.
 *
 * Aufräumen: Geräte entfernt der Eigentümer, danach löscht er die Waves; die Konten löschen sich selbst über
 * `/account/delete` (#31); Mails der Adressen werden in Mailpit entfernt.
 *
 * Beschriftungen gelten für `en-US` (Config); Selektoren über `name`, `action`, `data-*`, Rolle.
 */
import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from "node:crypto";
import {
  type APIRequestContext,
  type Browser,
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
  passwordFor,
  waveCard,
  waveId,
} from "./helpers.ts";

const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const MAILPIT_URL = process.env.MAILPIT_URL?.replace(/\/+$/, "");
const NO_MAIL =
  "MAILPIT_URL oder passwordSignup fehlt: ohne bestätigte Registrierung gibt es kein verifiziertes Konto.";

const NOTE_DEVICE = "automatisch bei Gerätefreigabe";
const NOTE_LOGIN = "automatisch beim Login";

interface Wave {
  id: string;
  name: string;
}

interface Account {
  email: string;
  password: string;
  ctx?: BrowserContext;
  page?: Page;
}

interface Device {
  hostname: string;
  machineKey: string;
  discoKey: string;
  privateKey: KeyObject;
}

const rawPublic = (key: KeyObject): string =>
  key.export({ format: "der", type: "spki" }).subarray(-32).toString("base64");

function newDevice(label: string): Device {
  const machine = generateKeyPairSync("ed25519");
  return {
    hostname: `t202-${label}-${run}`,
    machineKey: rawPublic(machine.publicKey),
    discoKey: rawPublic(generateKeyPairSync("x25519").publicKey),
    privateKey: machine.privateKey,
  };
}

async function signedPost(api: APIRequestContext, device: Device, path: string, payload: string) {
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

/** Das Gerät fragt nach einem Platz und bekommt die Freigabe-Adresse; geliefert wird die `request`-ID. */
async function askToJoin(
  api: APIRequestContext,
  device: Device,
): Promise<{ requestId: string; pollSecret: string }> {
  const res = await signedPost(
    api,
    device,
    "/v1/machine/register",
    JSON.stringify({
      machineKey: device.machineKey,
      nodeKey: rawPublic(generateKeyPairSync("x25519").publicKey),
      discoKey: device.discoKey,
      hostname: device.hostname,
      os: "linux",
    }),
  );
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { status?: string; authUrl?: string; pollSecret?: string };
  expect(body.status).toBe("pending");
  const requestId = new URL(body.authUrl ?? "", "https://invalid.test").searchParams.get("request");
  expect(requestId).toBeTruthy();
  return { requestId: requestId ?? "", pollSecret: body.pollSecret ?? "" };
}

async function nodeIdOf(api: APIRequestContext, device: Device, pollSecret: string): Promise<string> {
  const res = await signedPost(api, device, "/v1/machine/poll", JSON.stringify({ pollSecret }));
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { status: string; nodeId?: string };
  expect(body.status).toBe("authorized");
  expect(body.nodeId).toBeTruthy();
  return body.nodeId ?? "";
}

interface Node {
  id: string;
  hostname: string;
}

async function nodesOf(page: Page, id: string): Promise<Node[]> {
  const res = await page.request.get(`/api/waves/${id}/nodes`);
  expect(res.status()).toBe(200);
  return ((await res.json()) as { nodes: Node[] }).nodes;
}

/** Entfernt ein Gerät über den Knopf in der Geräteliste der Wave-Karte. */
async function removeDevice(page: Page, wave: Wave, nodeId: string): Promise<void> {
  await page.goto("/");
  const card = await waveCard(page, wave.name);
  const form = card.locator(`form[action="/waves/${wave.id}/nodes/${nodeId}/remove"]`);
  await expect(form).toHaveCount(1);
  await form.locator('button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname === "/");
  await expect.poll(async () => (await nodesOf(page, wave.id)).some((n) => n.id === nodeId)).toBe(false);
}

const authorizeUrl = (requestId: string, wave?: string) =>
  `/machine/authorize?request=${encodeURIComponent(requestId)}${wave ? `&wave=${encodeURIComponent(wave)}` : ""}`;

/** Die einzige Wave im Dialog (ein Wave = verstecktes Feld `wave`, mehrere = Radios). */
const onlyWave = (page: Page) =>
  page.locator('form[action="/machine/authorize"] input[type="hidden"][name="wave"]');

// --- Mailpit und Registrierung (wie t150) ---------------------------------------------------------------------------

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
  let id = "";
  await expect
    .poll(
      async () => {
        id = (await mailsTo(p, address)).find((m) => m.Subject === subject)?.ID ?? "";
        return id;
      },
      {
        message: `Mail „${subject}“ an ${address} in Mailpit`,
        timeout: 30_000,
        intervals: [500, 1_000, 2_000],
      },
    )
    .not.toBe("");
  const res = await p.request.get(`${MAILPIT_URL}/api/v1/message/${id}`);
  expect(res.status(), "Mailpit /api/v1/message").toBe(200);
  return ((await res.json()) as { Text: string }).Text;
}

async function deleteMails(p: Page, addresses: string[]): Promise<void> {
  if (!MAILPIT_URL) return;
  try {
    const ids = (await Promise.all(addresses.map((a) => mailsTo(p, a)))).flat().map((m) => m.ID);
    if (ids.length > 0) await p.request.delete(`${MAILPIT_URL}/api/v1/messages`, { data: { IDs: ids } });
  } catch {
    // Mailpit weg oder anders konfiguriert: nichts aufzuräumen.
  }
}

function confirmPath(text: string): string {
  const found = text.match(/https?:\/\/\S+\/signup\/confirm\?token=[\w-]+/);
  expect(found, "Bestätigungslink im Mailtext").toBeTruthy();
  const url = new URL(found?.[0] ?? "");
  return `${url.pathname}${url.search}`;
}

let owner: { ctx: BrowserContext; page: Page };
let waveX: Wave;
let waveY: Wave;
let waveZ: Wave;
let mailReady = false;
const accounts: Account[] = [];
const devices: { wave: Wave; nodeId: string }[] = [];
const state: { k1?: { email: string; invitePath: string; hostname: string } } = {};

/** Registriert ein Konto und bestätigt die Adresse über die Mail; angemeldet wird nicht. */
async function registerVerified(browser: Browser, label: string): Promise<Account> {
  const email = `t202-${label}-${run}@example.test`;
  const account: Account = { email, password: `t202-${run}-${label}-passwort` };
  accounts.push(account);
  account.ctx = await newSession(browser);
  account.page = await account.ctx.newPage();
  const page = account.page;
  await page.goto("/signup");
  await page.locator('[data-field="email"]').fill(email);
  const field = page.locator('[data-field="password"]');
  await field.fill(account.password);
  await page.locator('[data-action="signup-submit"]').click();
  await expect(page.locator('[data-signup="sent"]')).toBeVisible();
  const text = await mailText(page, email, "Confirm your wave-mesh account");
  await page.goto(confirmPath(text));
  const token = new URL(page.url()).searchParams.get("token") ?? "";
  expect(token, "Token im Bestätigungslink").not.toBe("");
  await expect(page.locator('[data-action="signup-confirm"]')).toBeVisible();
  // Setup, nicht Prüfgegenstand: Die Seite `/signup/confirm` setzt `Referrer-Policy: no-referrer`, Chromium sendet
  // beim Klick dann `Origin: null` und die Same-Origin-Sperre antwortet 403 (Befund zu #150). Das Formular wird daher
  // mit ausdrücklichem Origin abgeschickt, wie es mit `same-origin` als Policy der Browser täte.
  const res = await page.request.post("/auth/signup/confirm", {
    form: { token },
    headers: { origin: new URL(page.url()).origin },
    maxRedirects: 0,
  });
  expect(res.status()).toBe(303);
  await page.goto(res.headers().location ?? "");
  await expect(page.locator('a[data-signup="login"]')).toBeVisible();
  return account;
}

async function signIn(account: Account): Promise<Page> {
  const page = account.page as Page;
  await login(page, account.email, account.password);
  return page;
}

/** Der Eigentümer lädt `email` in `wave` ein; liefert den Pfad des Einladungslinks. */
async function inviteTo(wave: Wave, email: string, role: "member" | "admin"): Promise<string> {
  await owner.page.goto("/");
  const card = await waveCard(owner.page, wave.name);
  return invite(owner.page, card, email, role);
}

type Standing = "member" | "invited" | "none";

/** Wie die Wave-Karte des Eigentümers `email` zeigt: Mitglied (Rollenfeld), eingeladen (Rückzug) oder gar nicht. */
async function standing(wave: Wave, email: string): Promise<Standing> {
  await owner.page.goto("/");
  const card = await waveCard(owner.page, wave.name);
  await expect(card.getByRole("heading", { level: 2, name: wave.name, exact: true })).toBeVisible();
  const row = memberRow(card, email);
  if ((await row.locator('form[action$="/role"]').count()) > 0) return "member";
  if ((await row.locator('form[action$="/revoke"]').count()) > 0) return "invited";
  return "none";
}

/**
 * Entfernt `email` aus `wave` (Mitglied) bzw. zieht die Einladung zurück. Ein Gratis-Konto fasst höchstens 3 Personen
 * über alle Waves, offene Einladungen eingerechnet: Jeder Fall räumt seine Personen wieder ab, sonst scheitert der
 * nächste an „No room for another person“, nicht am geprüften Verhalten.
 */
async function release(wave: Wave, email: string): Promise<void> {
  await owner.page.goto("/");
  const card = await waveCard(owner.page, wave.name);
  const row = memberRow(card, email);
  const remove = row.locator('form[action*="/members/"][action$="/remove"]');
  const revoke = row.locator('form[action$="/revoke"]');
  if ((await remove.count()) > 0) await remove.locator('button[type="submit"]').click();
  else if ((await revoke.count()) > 0) await revoke.locator('button[type="submit"]').click();
  else return;
  await owner.page.waitForURL((url) => url.pathname === "/");
  await expect.poll(async () => standing(wave, email)).toBe("none");
}

async function auditOf(wave: Wave) {
  const res = await owner.ctx.request.get(`/api/waves/${wave.id}/audit?limit=200`);
  expect(res.status()).toBe(200);
  return (
    (await res.json()) as {
      entries: {
        actor: string;
        action: string;
        target: string | null;
        detail: { role?: string; note?: string } | null;
      }[];
    }
  ).entries;
}

async function deleteAccount(account: Account): Promise<void> {
  const page = account.page;
  if (!page) return;
  await page.goto("/account/delete");
  await page.locator("#delete-confirm").fill(account.email.toUpperCase());
  await page.locator('#delete-form button[type="submit"]').click();
  await expect(page.getByTestId("delete-done")).toBeVisible();
}

/** Geräteanfrage für `account` anlegen und `/machine/authorize` öffnen (bis zur Seite hinter dem Redirect). */
async function openAuthorize(
  request: APIRequestContext,
  account: Account,
  label: string,
  wave?: string,
): Promise<{ device: Device; pollSecret: string }> {
  const device = newDevice(label);
  const { requestId, pollSecret } = await askToJoin(request, device);
  await (account.page as Page).goto(authorizeUrl(requestId, wave));
  return { device, pollSecret };
}

test.describe("Automatische Annahme offener Einladungen", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async ({ browser, request }) => {
    test.setTimeout(240_000);
    const providers = await request.get("/api/auth/providers", { failOnStatusCode: false });
    const body = providers.ok() ? ((await providers.json()) as { passwordSignup?: boolean }) : {};
    mailReady = Boolean(MAILPIT_URL) && body.passwordSignup === true;

    const ctx = await newSession(browser);
    owner = { ctx, page: await ctx.newPage() };
    await login(owner.page, env("APP_USER"), env("APP_PASSWORD"));
    const make = async (kind: string): Promise<Wave> => {
      const name = `t202-${kind}-${run}`;
      const card = await createWave(owner.page, name, `${name}.wave.internal`);
      return { id: await waveId(card), name };
    };
    waveX = await make("x");
    waveY = await make("y");
    waveZ = await make("z");
  });

  test.afterAll(async () => {
    test.setTimeout(300_000);
    const attempt = async (step: () => Promise<unknown>) => {
      try {
        await step();
      } catch {
        // Aufräumen läuft weiter; ein Rest steht im Bericht, nicht hier.
      }
    };
    if (owner) {
      for (const d of devices) await attempt(() => removeDevice(owner.page, d.wave, d.nodeId));
      for (const w of [waveX, waveY, waveZ]) if (w) await attempt(() => deleteWave(owner.page, w.name));
    }
    for (const a of accounts) await attempt(() => deleteAccount(a));
    for (const a of accounts) await attempt(() => a.ctx?.close() ?? Promise.resolve());
    if (owner?.page) {
      await attempt(() =>
        deleteMails(
          owner.page,
          accounts.map((a) => a.email),
        ),
      );
    }
    await attempt(() => owner?.ctx.close());
  });

  test("K1 Verifiziertes Konto, genau eine offene Einladung: Freigabeseite zeigt X, Gerät landet in X", {
    tag: "@t202",
  }, async ({ browser, request }) => {
    test.skip(!mailReady, NO_MAIL);
    test.setTimeout(240_000);
    const v1 = await registerVerified(browser, "k1");
    await signIn(v1);
    const invitePath = await inviteTo(waveX, v1.email, "admin");
    expect(await standing(waveX, v1.email)).toBe("invited");

    // Ohne vorher `/join/…` geöffnet zu haben.
    const { device, pollSecret } = await openAuthorize(request, v1, "k1");
    const page = v1.page as Page;
    await page.waitForURL(/\/devices\/choose/);
    await expect(onlyWave(page)).toHaveValue(waveX.id);
    await expect(page.getByText(waveX.name, { exact: true })).toBeVisible();

    await page.locator('form[action="/machine/authorize"] button[type="submit"]').click();
    await page.waitForURL(/\/devices\/connected/);
    const query = new URL(page.url()).searchParams;
    expect(query.get("wave")).toBe(waveX.name);
    expect(query.get("host")).toBe(device.hostname);

    const nodeId = await nodeIdOf(request, device, pollSecret);
    devices.push({ wave: waveX, nodeId });
    expect((await nodesOf(owner.page, waveX.id)).map((n) => n.hostname)).toContain(device.hostname);
    state.k1 = { email: v1.email, invitePath, hostname: device.hostname };
  });

  test("K2 Danach: Mitglied von X mit der Rolle der Einladung, Einladung verbraucht, Link ungültig", {
    tag: "@t202",
  }, async ({ browser }) => {
    test.skip(!state.k1, "K1 hat kein Konto angelegt.");
    const k1 = state.k1 as NonNullable<typeof state.k1>;
    expect(await standing(waveX, k1.email)).toBe("member");

    const card = await waveCard(owner.page, waveX.name);
    const row = memberRow(card, k1.email);
    await expect(row.locator('select[name="role"]')).toHaveValue("admin");
    // Keine offene Einladung mehr: kein Rückzug-Formular in der Zeile.
    await expect(row.locator('form[action$="/revoke"]')).toHaveCount(0);

    // Der Einladungslink ist verbraucht.
    const fresh = await newSession(browser);
    try {
      const page = await fresh.newPage();
      await page.goto(k1.invitePath);
      await page.waitForURL(/\/join\/gone/);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("This invitation is no longer valid");
    } finally {
      await fresh.close();
    }
    await release(waveX, k1.email);
  });

  test("K3 Erster Login ohne Gerätelink: Konto landet auf / als Mitglied von X, nicht auf /waves/new", {
    tag: "@t202",
  }, async ({ browser }) => {
    test.skip(!mailReady, NO_MAIL);
    test.setTimeout(240_000);
    const v3 = await registerVerified(browser, "k3");
    // Eingeladen wird vor dem ersten Login, das Konto ist noch in keinem Wave.
    await inviteTo(waveX, v3.email, "member");
    expect(await standing(waveX, v3.email)).toBe("invited");

    const page = await signIn(v3);
    await page.waitForURL((url) => url.pathname === "/");
    await expect(page).not.toHaveURL(/\/waves\/new/);
    const card = await waveCard(page, waveX.name);
    await expect(card.getByRole("heading", { level: 2, name: waveX.name, exact: true })).toBeVisible();
    await expect(memberRow(card, v3.email)).toHaveCount(1);
    expect(await standing(waveX, v3.email)).toBe("member");
    await release(waveX, v3.email);
  });

  test("K4 Zwei offene Einladungen (X, Y): ohne Hinweis keine, mit &wave=X nur X", { tag: "@t202" }, async ({
    browser,
    request,
  }) => {
    test.skip(!mailReady, NO_MAIL);
    test.setTimeout(300_000);
    const v4 = await registerVerified(browser, "k4");
    const page = await signIn(v4);
    await inviteTo(waveX, v4.email, "member");
    await inviteTo(waveY, v4.email, "member");

    // Ohne Hinweis: keine angenommen, das Konto hat kein Wave, es kommt das Formular wie bisher.
    await openAuthorize(request, v4, "k4a");
    await page.waitForURL((url) => url.pathname === "/waves/new");
    await expect(page.locator('form[action="/waves"]')).toBeVisible();
    expect(await standing(waveX, v4.email)).toBe("invited");
    expect(await standing(waveY, v4.email)).toBe("invited");

    // Mit Hinweis auf X: nur X.
    const { device, pollSecret } = await openAuthorize(request, v4, "k4b", waveX.id);
    await page.waitForURL(/\/devices\/choose/);
    await expect(onlyWave(page)).toHaveValue(waveX.id);
    await page.locator('form[action="/machine/authorize"] button[type="submit"]').click();
    await page.waitForURL(/\/devices\/connected/);
    devices.push({ wave: waveX, nodeId: await nodeIdOf(request, device, pollSecret) });

    expect(await standing(waveX, v4.email)).toBe("member");
    expect(await standing(waveY, v4.email)).toBe("invited");
    await release(waveX, v4.email);
    await release(waveY, v4.email);
  });

  test("K5 Einladung für X, Hinweis auf ein anderes Wave: nichts angenommen", { tag: "@t202" }, async ({
    browser,
    request,
  }) => {
    test.skip(!mailReady, NO_MAIL);
    test.setTimeout(240_000);
    const v5 = await registerVerified(browser, "k5");
    const page = await signIn(v5);
    await inviteTo(waveX, v5.email, "member");

    await openAuthorize(request, v5, "k5", waveY.id);
    // Kein Wave angenommen, also das Formular zum Anlegen wie bisher.
    await page.waitForURL((url) => url.pathname === "/waves/new");
    await expect(page.locator('form[action="/waves"]')).toBeVisible();
    expect(await standing(waveX, v5.email)).toBe("invited");
    expect(await standing(waveY, v5.email)).toBe("none");
    await release(waveX, v5.email);
  });

  test("K6 Andere Adresse und nicht verifiziertes Konto: keine Annahme", { tag: "@t202" }, async ({
    browser,
    request,
  }) => {
    test.skip(!mailReady, NO_MAIL);
    test.setTimeout(300_000);

    // (a) Verifiziertes Konto, die Einladung gilt einer anderen Adresse.
    const v6 = await registerVerified(browser, "k6");
    const page = await signIn(v6);
    const otherMail = `t202-k6-fremd-${run}@example.test`;
    await inviteTo(waveX, otherMail, "member");
    await openAuthorize(request, v6, "k6a");
    await page.waitForURL((url) => url.pathname === "/waves/new");
    await expect(page.locator('form[action="/waves"]')).toBeVisible();
    expect(await standing(waveX, v6.email)).toBe("none");
    expect(await standing(waveX, otherMail)).toBe("invited");
    await release(waveX, otherMail);

    // (b) Konto ohne Verifizierung: der Einladungs-Claim legt es unverifiziert an (Mitglied von Z).
    const unverified: Account = { email: `t202-k6-unv-${run}@example.test`, password: "" };
    unverified.password = passwordFor(unverified.email);
    accounts.push(unverified);
    unverified.ctx = await newSession(browser);
    unverified.page = await unverified.ctx.newPage();
    const linkZ = await inviteTo(waveZ, unverified.email, "member");
    await accept(unverified.page, linkZ, unverified.email);
    // Dazu eine offene Einladung für X: sie darf nicht angenommen werden.
    await inviteTo(waveX, unverified.email, "member");
    const { requestId } = await askToJoin(request, newDevice("k6b"));
    await unverified.page.goto(authorizeUrl(requestId));
    await unverified.page.waitForURL(/\/devices\/choose/);
    // Nur Z steht zur Wahl, X nicht: Es wurde nichts angenommen.
    await expect(onlyWave(unverified.page)).toHaveValue(waveZ.id);
    expect(await standing(waveX, unverified.email)).toBe("invited");
  });

  test("K7 Audit-Log von X: invite.accept mit Hinweis auf die automatische Annahme, member.join", {
    tag: "@t202",
  }, async () => {
    test.skip(!state.k1, "K1 hat kein Konto angelegt.");
    const k1 = state.k1 as NonNullable<typeof state.k1>;
    const entries = await auditOf(waveX);

    const accepted = entries.filter((e) => e.action === "invite.accept" && e.target === k1.email);
    expect(accepted).toHaveLength(1);
    expect(accepted[0]?.actor).toBe(k1.email);
    expect(accepted[0]?.detail?.note).toBe(NOTE_DEVICE);
    expect(accepted[0]?.detail?.role).toBe("admin");
    expect(entries.filter((e) => e.action === "member.join" && e.actor === k1.email)).toHaveLength(1);

    // Login-Fall (K3) trägt den anderen Hinweis, sofern K3 lief.
    const k3 = accounts.find((a) => a.email.startsWith("t202-k3-"));
    if (k3) {
      const login = entries.filter((e) => e.action === "invite.accept" && e.target === k3.email);
      expect(login).toHaveLength(1);
      expect(login[0]?.detail?.note).toBe(NOTE_LOGIN);
    }
  });
});
