/**
 * Ticket #183 (W4): Wave-Vorauswahl bei `login`. Der Daemon hängt `&wave=<id>` an die `authUrl`; die Freigabeseite
 * (`/machine/authorize`, auf dem Testsystem mit Web-UI weiter zu `/devices/choose`) wählt den Wave vor, wenn der
 * Nutzer dort Mitglied ist. Freigegeben wird weiter nur per Klick.
 *
 * Geräteanfragen entstehen mit einer signierten Registrierung (`POST /v1/machine/register`, Ed25519-Schlüssel
 * des Tests, Signatur wie in `t116-geraete-kontingent.e2e.ts`). Die `request`-ID steht in der `authUrl` der
 * Antwort. Jeder Fall legt dafür ein eigenes Gerät mit Lauf-Kennung im Hostnamen an; nur K5 gibt es frei und
 * entfernt es am Ende wieder. Offene, nie freigegebene Anfragen verfallen von selbst und sind in der Oberfläche
 * nicht zu löschen.
 *
 * Aufbau: Der Eigentümer (APP_USER) legt zwei Waves `alpha` und `beta` an und lädt das Zweitkonto
 * (`t183-fremd@example.test`, feste Adresse, siehe helpers.ts) in `alpha` ein. Das Zweitkonto legt eine eigene
 * Wave `fremd` an: Dort ist der Eigentümer kein Mitglied. Am Ende entfernen beide ihre Waves; das Zweitkonto
 * bleibt, weil die Oberfläche keine Konten löscht.
 *
 * Die Fälle (je Kriterium des Tickets ein `expect`-Block):
 * - K1 Mitglied in alpha und beta öffnet `/machine/authorize?request=…&wave=<beta>` und `/devices/choose?…`:
 *   beta ist ausgewählt, alpha nicht.
 * - K2 Fremde (Mitglied nur der anderen Konten) und erfundene `wave`-ID: normale Auswahl ohne Vorauswahl und
 *   ohne Fehlermeldung.
 * - K3 Ohne `wave`: nichts vorausgewählt.
 * - K4 Ausgeloggt öffnen, dann anmelden: danach steht die Freigabeseite mit beta vorausgewählt da.
 * - K5 Absenden bei Vorauswahl beta: Das Gerät erscheint in beta, nicht in alpha.
 *
 * Nicht über die Oberfläche prüfbar, mit Grund:
 * - K6 `login {controlUrl, newWave: true, waveId}` über IPC: `status.authUrl` enthält `wave=<id>`, ohne `waveId`
 *   ist sie unverändert. Der IPC-Socket gehört dem Daemon auf dem Gerät des Nutzers; das Testsystem hat keinen
 *   Client, und eine Browser-Oberfläche kennt `login` nicht. Belege: `apps/client/test/daemon-login-wave.test.ts`,
 *   `packages/ipc/test/login-wave.test.ts`.
 * - Die einfache Server-Seite ohne Web-UI (`WAVE_WEB_URL` nicht gesetzt, Radio-Liste direkt von
 *   `/machine/authorize`): Das Testsystem läuft mit Web-UI. Beleg: `apps/control/test/machine-approval.test.ts`.
 *
 * Beschriftungen gelten für `en-US` (Config); Selektoren über `name`, `action`, Rolle.
 */
import { createHash, generateKeyPairSync, type KeyObject, randomBytes, randomUUID, sign } from "node:crypto";
import { type APIRequestContext, type BrowserContext, expect, type Page, test } from "@playwright/test";
import {
  accept,
  createWave,
  deleteWave,
  env,
  invite,
  login,
  newSession,
  waveCard,
  waveId,
} from "./helpers.ts";

const run = Math.random().toString(36).slice(2, 8);
const nameAlpha = `t183-alpha-${run}`;
const nameBeta = `t183-beta-${run}`;
const nameFremd = `t183-fremd-${run}`;
const fremdMail = "t183-fremd@example.test";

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
    hostname: `t183-${label}-${run}`,
    machineKey: rawPublic(machine.publicKey),
    discoKey: rawPublic(generateKeyPairSync("x25519").publicKey),
    privateKey: machine.privateKey,
  };
}

/** Eine signierte Anfrage des Geräts; Aufbau der Signatur wie `buildAuthorizationHeader()`. */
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

/** Geräteliste einer Wave, wie die Oberfläche sie bezieht. */
async function nodesOf(page: Page, id: string): Promise<Node[]> {
  const res = await page.request.get(`/api/waves/${id}/nodes`);
  expect(res.status()).toBe(200);
  return ((await res.json()) as { nodes: Node[] }).nodes;
}

/** Entfernt ein Gerät über den Knopf in der Geräteliste der Wave-Karte. */
async function removeDevice(page: Page, wave: { id: string; name: string }, nodeId: string): Promise<void> {
  await page.goto("/");
  const card = await waveCard(page, wave.name);
  const form = card.locator(`form[action="/waves/${wave.id}/nodes/${nodeId}/remove"]`);
  await expect(form).toHaveCount(1);
  await form.locator('button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname === "/");
  await expect.poll(async () => (await nodesOf(page, wave.id)).some((n) => n.id === nodeId)).toBe(false);
}

const radioOf = (page: Page, id: string) =>
  page.locator(`form[action="/machine/authorize"] input[type="radio"][name="wave"][value="${id}"]`);
const authorizeUrl = (requestId: string, wave?: string) =>
  `/machine/authorize?request=${encodeURIComponent(requestId)}${wave ? `&wave=${encodeURIComponent(wave)}` : ""}`;
const chooseUrl = (requestId: string, wave?: string) =>
  `/devices/choose?request=${encodeURIComponent(requestId)}${wave ? `&wave=${encodeURIComponent(wave)}` : ""}`;

/** Die normale Auswahl ohne Vorauswahl: beide Waves zur Wahl, keine ist angekreuzt, keine Fehlermeldung. */
async function expectPlainChoice(page: Page, alpha: string, beta: string) {
  await expect(radioOf(page, alpha)).toHaveCount(1);
  await expect(radioOf(page, beta)).toHaveCount(1);
  await expect(page.locator('form[action="/machine/authorize"] input[type="radio"]:checked')).toHaveCount(0);
  // Next.js hängt einen leeren Ansager (`role="alert"`, ohne Text) an jede Seite; eine Fehlermeldung hat Text.
  await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0);
  await expect(page.locator(".wc-alert-error")).toHaveCount(0);
  await expect(page.getByText(/Application error|Something went wrong/i)).toHaveCount(0);
  await expect(page.locator('form[action="/machine/authorize"] button[type="submit"]')).toBeVisible();
}

let owner: { ctx: BrowserContext; page: Page };
let fremd: { ctx: BrowserContext; page: Page };
let alpha: { id: string; name: string };
let beta: { id: string; name: string };
let foreignId: string;
const approved: { nodeId?: string } = {};

test.describe("Wave-Vorauswahl bei login", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000);
    const ownerCtx = await newSession(browser);
    const fremdCtx = await newSession(browser);
    owner = { ctx: ownerCtx, page: await ownerCtx.newPage() };
    fremd = { ctx: fremdCtx, page: await fremdCtx.newPage() };
    await login(owner.page, env("APP_USER"), env("APP_PASSWORD"));

    const a = await createWave(owner.page, nameAlpha, `${nameAlpha}.wave.internal`);
    alpha = { id: await waveId(a), name: nameAlpha };
    // Die Startseite zeigt nur eine Wave: alpha wird eingeladen, solange ihre Karte noch steht (wie in t67).
    const link = await invite(owner.page, a, fremdMail, "member");

    const b = await createWave(owner.page, nameBeta, `${nameBeta}.wave.internal`);
    beta = { id: await waveId(b), name: nameBeta };

    // Eine Wave, in der der Eigentümer nicht Mitglied ist: das Zweitkonto legt sie selbst an.
    await accept(fremd.page, link, fremdMail);
    const f = await createWave(fremd.page, nameFremd, `${nameFremd}.wave.internal`);
    foreignId = await waveId(f);
  });

  test.afterAll(async () => {
    test.setTimeout(240_000);
    const attempt = async (step: () => Promise<unknown>) => {
      try {
        await step();
      } catch {
        // Aufräumen läuft weiter; ein Rest steht im Bericht des Eigentümers, nicht hier.
      }
    };
    if (owner) {
      if (approved.nodeId) await attempt(() => removeDevice(owner.page, beta, approved.nodeId ?? ""));
      await attempt(() => deleteWave(owner.page, nameAlpha));
      await attempt(() => deleteWave(owner.page, nameBeta));
    }
    if (fremd) await attempt(() => deleteWave(fremd.page, nameFremd));
    await attempt(() => owner?.ctx.close());
    await attempt(() => fremd?.ctx.close());
  });

  test("K1 Mitglied in alpha und beta: beta ist vorausgewählt, alpha nicht (Freigabeseite und Web-Chooser)", {
    tag: "@t183",
  }, async ({ request }) => {
    test.setTimeout(120_000);
    const { requestId } = await askToJoin(request, newDevice("k1"));
    const { page } = owner;

    // Über die Freigabeseite: Weiterleitung zum Chooser, `wave` bleibt erhalten, weil der Nutzer dort Mitglied ist.
    await page.goto(authorizeUrl(requestId, beta.id));
    await page.waitForURL(/\/devices\/choose/);
    expect(new URL(page.url()).searchParams.get("wave")).toBe(beta.id);
    await expect(radioOf(page, beta.id)).toBeChecked();
    await expect(radioOf(page, alpha.id)).not.toBeChecked();
    await expect(page.locator('form[action="/machine/authorize"] input[type="radio"]:checked')).toHaveCount(
      1,
    );

    // Direkt am Web-Chooser.
    await page.goto(chooseUrl(requestId, beta.id));
    await expect(radioOf(page, beta.id)).toBeChecked();
    await expect(radioOf(page, alpha.id)).not.toBeChecked();

    // Umgekehrt: alpha erbeten, alpha steht, beta nicht.
    await page.goto(authorizeUrl(requestId, alpha.id));
    await page.waitForURL(/\/devices\/choose/);
    await expect(radioOf(page, alpha.id)).toBeChecked();
    await expect(radioOf(page, beta.id)).not.toBeChecked();
  });

  test("K2 Fremde und erfundene wave-ID: normale Auswahl, keine Vorauswahl, keine Fehlermeldung", {
    tag: "@t183",
  }, async ({ request }) => {
    test.setTimeout(120_000);
    const { requestId } = await askToJoin(request, newDevice("k2"));
    const { page } = owner;

    for (const wave of [foreignId, randomUUID(), "keine-wave-id", "../../etc"]) {
      await page.goto(authorizeUrl(requestId, wave));
      await page.waitForURL(/\/devices\/choose/);
      // Der Server reicht eine unbrauchbare ID nicht weiter.
      expect(new URL(page.url()).searchParams.get("wave")).toBeNull();
      await expectPlainChoice(page, alpha.id, beta.id);
      // Die fremde Wave erscheint nicht in der Auswahl.
      await expect(radioOf(page, foreignId)).toHaveCount(0);

      // Direkt am Chooser, mit der ID in der Adresse.
      await page.goto(chooseUrl(requestId, wave));
      await expectPlainChoice(page, alpha.id, beta.id);
      await expect(radioOf(page, foreignId)).toHaveCount(0);
    }
  });

  test("K3 Ohne wave: die Seite ist unverändert, nichts vorausgewählt", { tag: "@t183" }, async ({
    request,
  }) => {
    test.setTimeout(120_000);
    const { requestId } = await askToJoin(request, newDevice("k3"));
    const { page } = owner;

    await page.goto(authorizeUrl(requestId));
    await page.waitForURL(/\/devices\/choose/);
    expect(new URL(page.url()).searchParams.get("wave")).toBeNull();
    await expectPlainChoice(page, alpha.id, beta.id);

    // Leerer Parameter zählt wie keiner.
    await page.goto(`${authorizeUrl(requestId)}&wave=`);
    await page.waitForURL(/\/devices\/choose/);
    await expectPlainChoice(page, alpha.id, beta.id);
  });

  test("K4 Ausgeloggt öffnen, dann anmelden: danach beta vorausgewählt", { tag: "@t183" }, async ({
    request,
    browser,
  }) => {
    test.setTimeout(120_000);
    const { requestId } = await askToJoin(request, newDevice("k4"));
    const ctx = await newSession(browser);
    try {
      const page = await ctx.newPage();
      await page.goto(authorizeUrl(requestId, beta.id));
      // Ohne Sitzung führt die Freigabe zur Anmeldung und merkt sich Ziel samt wave.
      await page.waitForURL(/\/login/);
      const next = new URL(page.url()).searchParams.get("next") ?? "";
      expect(next).toContain(`request=${requestId}`);
      expect(next).toContain(`wave=${beta.id}`);

      await page.locator("#email").fill(env("APP_USER"));
      await page.locator("#password").fill(env("APP_PASSWORD"));
      await page.locator('form[action="/auth/password/login"] button[type="submit"]').click();

      await page.waitForURL(/\/devices\/choose/);
      expect(new URL(page.url()).searchParams.get("wave")).toBe(beta.id);
      await expect(radioOf(page, beta.id)).toBeChecked();
      await expect(radioOf(page, alpha.id)).not.toBeChecked();
    } finally {
      await ctx.close();
    }
  });

  test("K5 Absenden bei Vorauswahl beta: das Gerät erscheint in beta, nicht in alpha", {
    tag: "@t183",
  }, async ({ request }) => {
    test.setTimeout(180_000);
    const device = newDevice("k5");
    const { requestId, pollSecret } = await askToJoin(request, device);
    const { page } = owner;

    await page.goto(authorizeUrl(requestId, beta.id));
    await page.waitForURL(/\/devices\/choose/);
    await expect(radioOf(page, beta.id)).toBeChecked();
    // Nichts angeklickt außer dem Absenden: die Vorauswahl allein entscheidet.
    await page.locator('form[action="/machine/authorize"] button[type="submit"]').click();
    await page.waitForURL(/\/devices\/connected/);
    const query = new URL(page.url()).searchParams;
    expect(query.get("wave")).toBe(beta.name);
    expect(query.get("host")).toBe(device.hostname);

    approved.nodeId = await nodeIdOf(request, device, pollSecret);
    expect((await nodesOf(page, beta.id)).map((n) => n.hostname)).toEqual([device.hostname]);
    expect(await nodesOf(page, alpha.id)).toEqual([]);

    await page.goto("/");
    const card = await waveCard(page, beta.name);
    await expect(card.locator("li").filter({ hasText: device.hostname })).toHaveCount(1);
    const cardAlpha = await waveCard(page, alpha.name);
    await expect(cardAlpha.locator("li").filter({ hasText: device.hostname })).toHaveCount(0);
  });
});
