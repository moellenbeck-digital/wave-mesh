/**
 * Ticket #191: Management-API mit Service-Token — Verwaltung der Tokens in der Weboberfläche
 * (`/waves/<id>/tokens`).
 *
 * Aufbau: Der Eigentümer (APP_USER) legt eine eigene Wave an und lädt ein normales Mitglied ein, das per
 * Einladung annimmt. Die Fälle bauen aufeinander auf (`serial`): Token erzeugen, Klartext nur einmal sehen,
 * Token benutzen, widerrufen. Am Ende entfernt der Eigentümer die Wave wieder; das Zweitkonto bleibt, weil die
 * Oberfläche keine Konten löscht (feste Adresse, siehe helpers.ts).
 *
 * Mit dem Token wird ein echter Aufruf der API (`GET /api/v1/waves/<id>/members`) gemacht — das belegt, dass
 * das angezeigte Token auch wirklich gilt und der Widerruf wirkt.
 *
 * Nicht prüfbar: die schreibenden Endpunkte der API, Idempotenz, parallele Aufrufe und Rate-Limit — das sind
 * keine Oberflächenfälle und stehen in `apps/control/test/management-api.test.ts`.
 *
 * Selektoren sind Ids der Komponente (`service-token-*`) und `data-token-name`. Beschriftungen gelten für
 * `en-US` (Config); der deutsche Fall öffnet dafür einen eigenen Kontext.
 */
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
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
const waveName = `t191-${run}`;
const memberMail = "t191-member@example.test";
const tokenName = `launcher-${run}`;

let owner: { ctx: BrowserContext; page: Page };
let member: { ctx: BrowserContext; page: Page };
let id: string;
/** Der Klartext, den der erste Fall liest; nur im Speicher des Tests. */
let plaintext = "";

const row = (page: Page, name: string) => page.locator(`li[data-token-name="${name}"]`);

async function openTokens(page: Page) {
  await page.goto(`/waves/${id}/tokens`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

async function callApi(token: string) {
  return owner.page.request.get(`${env("APP_URL")}/api/v1/waves/${id}/members`, {
    headers: { authorization: `Bearer ${token}` },
  });
}

test.describe("Service-Tokens verwalten", () => {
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
    const link = await invite(owner.page, card, memberMail, "member");
    await accept(member.page, link, memberMail);
  });

  test.afterAll(async () => {
    try {
      if (owner?.page) await deleteWave(owner.page, waveName);
    } finally {
      await owner?.ctx.close();
      await member?.ctx.close();
    }
  });

  test("Der Eigentümer erreicht den Bereich über die Wave-Karte und sieht noch keine Tokens", {
    tag: "@t191",
  }, async () => {
    await owner.page.goto("/");
    const card = await waveCard(owner.page, waveName);
    await card.locator(`#tokens-link-${id}`).click();
    await owner.page.waitForURL(`**/waves/${id}/tokens`);
    await expect(owner.page.getByRole("heading", { level: 1 })).toContainText(waveName);
    await expect(owner.page.locator("#service-token-none")).toBeVisible();
    // Voreinstellung: nur Mitglieder; der Bereich der ACL-Gruppen ist eine bewusste Wahl.
    await expect(owner.page.locator("#service-token-scope-members\\:write")).toBeChecked();
    await expect(owner.page.locator("#service-token-scope-acl-groups\\:write")).not.toBeChecked();
  });

  test("Erzeugen zeigt den Klartext genau einmal", { tag: "@t191" }, async () => {
    await openTokens(owner.page);
    await owner.page.locator("#service-token-name").fill(tokenName);
    await owner.page.locator("#service-token-scope-acl-groups\\:write").check();
    await expect(async () => {
      await owner.page.locator("#service-token-create").click();
      await expect(owner.page.locator("#service-token-plaintext")).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 20_000 });

    plaintext = await owner.page.locator("#service-token-plaintext").inputValue();
    expect(plaintext).toMatch(/^wavetoken-\S{20,}$/);
    await expect(owner.page.locator("#service-token-created")).toContainText(tokenName);

    // Die Liste nennt das Token, aber nicht seinen Klartext.
    const entry = row(owner.page, tokenName);
    await expect(entry).toHaveCount(1);
    await expect(entry).toHaveAttribute("data-token-state", "usable");
    await expect(entry).toContainText("members:write");
    await expect(entry).toContainText("acl-groups:write");
    await expect(owner.page.locator("#service-token-list")).not.toContainText(plaintext);

    // Nach „Ich habe es kopiert“ und erst recht nach dem Neuladen ist er weg — und steht in keiner URL.
    await owner.page.locator("#service-token-done").click();
    await expect(owner.page.locator("#service-token-plaintext")).toHaveCount(0);
    await openTokens(owner.page);
    await expect(owner.page.locator("#service-token-plaintext")).toHaveCount(0);
    await expect(owner.page.locator("body")).not.toContainText(plaintext);
    expect(owner.page.url()).not.toContain(plaintext);
  });

  test("Das erzeugte Token gilt für die API seines Waves", { tag: "@t191" }, async () => {
    const res = await callApi(plaintext);
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { members: { email: string; role: string }[] };
    expect(body.members.map((m) => m.email)).toContain(memberMail);
  });

  test("Ein zweites Token mit demselben Namen wird abgewiesen", { tag: "@t191" }, async () => {
    await openTokens(owner.page);
    await owner.page.locator("#service-token-name").fill(tokenName);
    await expect(async () => {
      await owner.page.locator("#service-token-create").click();
      await expect(owner.page.locator("#service-token-error")).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 20_000 });
    await expect(row(owner.page, tokenName)).toHaveCount(1);
  });

  test("Ein normales Mitglied sieht den Bereich nicht", { tag: "@t191" }, async () => {
    await member.page.goto("/");
    const card = await waveCard(member.page, waveName);
    await expect(card).toHaveCount(1);
    await expect(card.locator(`#tokens-link-${id}`)).toHaveCount(0);
    await expect(card).not.toContainText("Service tokens");

    const res = await member.page.goto(`/waves/${id}/tokens`);
    expect(res?.status()).toBe(404);
    await expect(member.page.locator("#service-token-form")).toHaveCount(0);
  });

  test("Widerrufen: das Token ist als widerrufen markiert und die API weist es ab", {
    tag: "@t191",
  }, async () => {
    await openTokens(owner.page);
    owner.page.once("dialog", (dialog) => dialog.accept());
    const entry = row(owner.page, tokenName);
    await expect(async () => {
      await entry.locator(`button[data-revoke="${tokenName}"]`).click();
      await expect(entry).toHaveAttribute("data-token-state", "revoked", { timeout: 3_000 });
    }).toPass({ timeout: 20_000 });
    // Ein widerrufenes Token bietet keinen weiteren Widerruf an.
    await expect(entry.locator("button[data-revoke]")).toHaveCount(0);

    const res = await callApi(plaintext);
    expect(res.status()).toBe(401);
    expect(((await res.json()) as { code: string }).code).toBe("token_revoked");
  });

  test("Auf Deutsch: Bereich, Beschriftungen und Hinweise sind übersetzt", { tag: "@t191" }, async ({
    browser,
  }) => {
    const ctx: BrowserContext = await browser.newContext({ baseURL: env("APP_URL"), locale: "de-DE" });
    try {
      const page = await ctx.newPage();
      await login(page, env("APP_USER"), env("APP_PASSWORD"));
      await openTokens(page);
      await expect(page.getByRole("heading", { level: 1 })).toContainText("Service-Tokens für");
      await expect(page.locator("#service-token-create")).toHaveText("Token erzeugen");
      await expect(page.getByText("Was es ändern darf")).toBeVisible();
      await expect(row(page, tokenName)).toContainText("widerrufen");
    } finally {
      await ctx.close();
    }
  });
});
