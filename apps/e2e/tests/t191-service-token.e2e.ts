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
 * Schreibende Endpunkte: Je Fall erzeugt der Eigentümer ein eigenes Token in der Oberfläche, ruft damit die API
 * (`PUT`/`DELETE members/{email}`, `PUT`/`DELETE acl-groups/{gruppe}/members/{email}`) und prüft die Folge an der
 * Oberfläche: Mitgliederliste und offene Einladung auf `/`, Policy-Dokument auf `/waves/<id>/access`. Der API-Aufruf
 * läuft über die `request`-Fixture, also ohne die Sitzung des Eigentümers. Ein Drittkonto (`t191-extra@example.test`,
 * feste Adresse) tritt in `beforeAll` bei und wird dort wieder entfernt: Dann hat es ein Konto, ist aber kein
 * Mitglied, und `PUT` nimmt es als bestehenden Nutzer auf. Die Policy legt der Eigentümer auf der Zugriffsseite an
 * (ohne Policy antwortet die API 409 `no_policy`).
 *
 * Nicht prüfbar:
 * - Dass `DELETE members/{email}` auch die Geräte des Mitglieds entfernt: In der Oberfläche lässt sich kein Gerät
 *   anlegen (es braucht einen Client, der sich anmeldet). Der Fall prüft das Mitglied und `removedDevices: 0`; die
 *   Geräte belegt `management-api.test.ts`.
 * - 422 bei ungültiger Policy: Die Oberfläche speichert kein ungültiges Dokument, der Zustand ist nicht herstellbar.
 * - Audit-Log mit Akteur `token:<name>`, Idempotenz im Detail, parallele Aufrufe und Rate-Limit: Die Weboberfläche
 *   zeigt den Akteur nicht bzw. ein Limit lässt sich am Dev-System nicht niedrig setzen; Belege in
 *   `apps/control/test/management-api.test.ts`.
 *
 * Selektoren sind Ids der Komponente (`service-token-*`) und `data-token-name`. Beschriftungen gelten für
 * `en-US` (Config); der deutsche Fall öffnet dafür einen eigenen Kontext.
 */
import { type APIRequestContext, type BrowserContext, expect, type Page, test } from "@playwright/test";
import {
  accept,
  createWave,
  deleteWave,
  env,
  invite,
  login,
  memberRow,
  newSession,
  waveCard,
  waveId,
} from "./helpers.ts";

const run = Math.random().toString(36).slice(2, 8);
const waveName = `t191-${run}`;
const memberMail = "t191-member@example.test";
const tokenName = `launcher-${run}`;
/** Hat ein Konto (feste Adresse), ist aber nicht Mitglied: Ziel von `PUT members` und der ACL-Gruppe. */
const extraMail = "t191-extra@example.test";
/** Eine Adresse ohne Konto, je Lauf neu: `PUT members` lädt sie ein. */
const newMail = `t191-new-${run}@example.test`;
const GROUP = "friends";
const GROUP_KEY = `group:${GROUP}`;
/** Ausgangspolicy des ACL-Falls: neben der geänderten Gruppe eine zweite und zwei Regeln, die unberührt bleiben. */
const POLICY = {
  groups: { [GROUP_KEY]: [memberMail], "group:crew": ["t191-crew@example.test"] },
  acls: [
    { src: [GROUP_KEY], dst: ["*"] },
    { src: ["group:crew"], dst: ["*"] },
  ],
};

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

/** Die Startseite des Eigentümers, frisch geladen, mit der Karte der Test-Wave. */
async function ownerCard() {
  await owner.page.goto("/");
  return waveCard(owner.page, waveName);
}

/** Erzeugt ein Token in der Oberfläche und liefert den Klartext (nur für diesen Test im Speicher). */
async function createToken(name: string, scopes: string[] = []): Promise<string> {
  await openTokens(owner.page);
  await owner.page.locator("#service-token-name").fill(name);
  for (const scope of scopes) await owner.page.locator(`[id="service-token-scope-${scope}"]`).check();
  await expect(async () => {
    await owner.page.locator("#service-token-create").click();
    await expect(owner.page.locator("#service-token-plaintext")).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 20_000 });
  const token = await owner.page.locator("#service-token-plaintext").inputValue();
  expect(token).toMatch(/^wavetoken-\S{20,}$/);
  await owner.page.locator("#service-token-done").click();
  return token;
}

/** Ein Aufruf der Verwaltungs-API mit Bearer-Token, ohne Sitzung. */
function api(request: APIRequestContext, token: string, method: "PUT" | "DELETE", path: string) {
  return request.fetch(`${env("APP_URL")}/api/v1/waves/${id}/${path}`, {
    method,
    headers: { authorization: `Bearer ${token}` },
  });
}

const memberPath = (email: string) => `members/${encodeURIComponent(email)}`;
const groupPath = (email: string) => `acl-groups/${GROUP}/members/${encodeURIComponent(email)}`;

type Policy = { groups: Record<string, string[]>; acls: unknown[] };

const policySection = (page: Page) =>
  page.locator("details", { has: page.locator("summary", { hasText: "Edit as JSON" }) });

/** Öffnet das JSON der Policy auf der Zugriffsseite und liefert das Textfeld. */
async function openPolicy(page: Page) {
  await page.goto(`/waves/${id}/access`);
  await policySection(page).locator("summary").click();
  const box = page.locator(`#policy-${id}`);
  await expect(box).toBeVisible();
  return box;
}

async function readPolicy(page: Page): Promise<Policy> {
  const box = await openPolicy(page);
  return JSON.parse(await box.inputValue()) as Policy;
}

/** Die Policy ohne eine Gruppe: der Rest, der von einer Änderung an dieser Gruppe unberührt bleiben muss. */
function without(policy: Policy, key: string): Omit<Policy, "groups"> & { groups: Record<string, string[]> } {
  const groups = { ...policy.groups };
  delete groups[key];
  return { ...policy, groups };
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

    // Das Drittkonto tritt bei (legt das Konto an) und wird wieder entfernt: Konto ja, Mitglied nein.
    const extraCtx = await newSession(browser);
    try {
      const extraPage = await extraCtx.newPage();
      await accept(extraPage, await invite(owner.page, card, extraMail, "member"), extraMail);
    } finally {
      await extraCtx.close();
    }
    await owner.page.goto("/");
    await memberRow(await waveCard(owner.page, waveName), extraMail)
      .getByRole("button", { name: "Remove" })
      .click();
    await expect(async () => {
      await expect(memberRow(await ownerCard(), extraMail)).toHaveCount(0, { timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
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

  test("PUT members mit einem bestehenden Nutzer: er steht in der Mitgliederliste", { tag: "@t191" }, async ({
    request,
  }) => {
    const token = await createToken(`${tokenName}-put`);
    await expect(memberRow(await ownerCard(), extraMail)).toHaveCount(0);

    const res = await api(request, token, "PUT", memberPath(extraMail));
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ result: "added", email: extraMail, role: "member" });

    const row = memberRow(await ownerCard(), extraMail);
    await expect(row).toHaveCount(1);
    await expect(row.locator('select[name="role"]')).toHaveValue("member");

    // Ein zweiter Aufruf ändert nichts.
    const again = await api(request, token, "PUT", memberPath(extraMail));
    expect(again.status()).toBe(200);
    expect(await again.json()).toMatchObject({ result: "unchanged" });
    await expect(memberRow(await ownerCard(), extraMail)).toHaveCount(1);
  });

  test("PUT members mit einer unbekannten E-Mail: die Einladung erscheint als offen", {
    tag: "@t191",
  }, async ({ request }) => {
    const token = await createToken(`${tokenName}-inv`);

    // Das Testkonto hat ein Personenlimit von 3 (409 `people_limit`): Eigentümer, Mitglied und Zweitkonto belegen
    // es schon. Das Zweitkonto verlässt die Wave kurz, damit die Einladung als dritte Person Platz hat.
    const freed = await api(request, token, "DELETE", memberPath(extraMail));
    expect(freed.status()).toBe(200);
    await expect(memberRow(await ownerCard(), extraMail)).toHaveCount(0);

    const res = await api(request, token, "PUT", memberPath(newMail));
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ result: "invited", email: newMail, role: "member" });

    const row = memberRow(await ownerCard(), newMail);
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("invited, not joined yet");

    // Aufräumen: DELETE auf eine offene Einladung widerruft sie, die Zeile verschwindet.
    const revoked = await api(request, token, "DELETE", memberPath(newMail));
    expect(revoked.status()).toBe(200);
    expect(await revoked.json()).toMatchObject({ result: "revoked" });
    await expect(memberRow(await ownerCard(), newMail)).toHaveCount(0);

    // Das Zweitkonto kehrt für den folgenden Fall (DELETE members) zurück.
    const back = await api(request, token, "PUT", memberPath(extraMail));
    expect(back.status()).toBe(200);
    expect(await back.json()).toMatchObject({ result: "added", email: extraMail });
    await expect(memberRow(await ownerCard(), extraMail)).toHaveCount(1);
  });

  test("DELETE members entfernt das Mitglied aus der Oberfläche, Owner und Admins sind geschützt", {
    tag: "@t191",
  }, async ({ request }) => {
    const token = await createToken(`${tokenName}-del`);
    await expect(memberRow(await ownerCard(), extraMail)).toHaveCount(1);

    // removedDevices: 0, weil sich in der Oberfläche kein Gerät anlegen lässt (siehe Dateikopf).
    const res = await api(request, token, "DELETE", memberPath(extraMail));
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ result: "removed", removedDevices: 0 });
    await expect(memberRow(await ownerCard(), extraMail)).toHaveCount(0);

    // Der Eigentümer lässt sich nicht entfernen und bleibt in der Liste.
    const owned = await api(request, token, "DELETE", memberPath(env("APP_USER")));
    expect(owned.status()).toBe(403);
    expect(((await owned.json()) as { code: string }).code).toBe("protected_member");
    await expect(memberRow(await ownerCard(), env("APP_USER"))).toHaveCount(1);
  });

  test("PUT acl-groups ergänzt nur diesen Eintrag der Gruppe auf der Zugriffsseite", {
    tag: "@t191",
  }, async ({ request }) => {
    // Ausgangspolicy auf der Zugriffsseite anlegen; ohne Policy antwortet die API 409.
    const box = await openPolicy(owner.page);
    await expect(async () => {
      await box.fill(JSON.stringify(POLICY, null, 2));
      await policySection(owner.page).getByRole("button", { name: "Save", exact: true }).click();
      await expect(owner.page.getByText("Applied.")).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 20_000 });
    const before = await readPolicy(owner.page);
    expect(before.groups[GROUP_KEY]).toEqual([memberMail]);

    const token = await createToken(`${tokenName}-acl-put`, ["acl-groups:write"]);
    const res = await api(request, token, "PUT", groupPath(extraMail));
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ result: "added" });

    const after = await readPolicy(owner.page);
    expect([...(after.groups[GROUP_KEY] ?? [])].sort()).toEqual([extraMail, memberMail].sort());
    // Alles andere bleibt, wie es war: die zweite Gruppe und beide Regeln.
    expect(without(after, GROUP_KEY)).toEqual(without(before, GROUP_KEY));
  });

  test("DELETE acl-groups entfernt nur diesen Eintrag, die Gruppe und der Rest der Policy bleiben", {
    tag: "@t191",
  }, async ({ request }) => {
    const before = await readPolicy(owner.page);
    expect(before.groups[GROUP_KEY]).toContain(extraMail);

    const token = await createToken(`${tokenName}-acl-del`, ["acl-groups:write"]);
    const res = await api(request, token, "DELETE", groupPath(extraMail));
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ result: "removed" });

    const after = await readPolicy(owner.page);
    // Die Gruppe bleibt mit dem übrigen Eintrag, der Rest der Policy ist unverändert.
    expect(after.groups[GROUP_KEY]).toEqual([memberMail]);
    expect(without(after, GROUP_KEY)).toEqual(without(before, GROUP_KEY));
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
