/**
 * Ticket #213: Die Registrierung lässt sich im Browser bestätigen (`Referrer-Policy: same-origin`, nicht
 * `no-referrer`).
 *
 * Fehler des Tickets: `/signup/confirm` setzte `no-referrer`, Chromium schickt beim Formular-POST dann `Origin: null`,
 * und die Same-Origin-Sperre antwortete 403. Nur im echten Browser sichtbar: kein Umweg über `page.request`, der Klick
 * auf `[data-action="signup-confirm"]` ist der Prüfgegenstand.
 *
 * Voraussetzung für P2/P3: `MAILPIT_URL` (HTTP-API von Mailpit, z. B. `http://localhost:8025`), an das der Server seine
 * Mail schickt (`WAVE_SMTP_URL=smtp://<mailpit>:1025`). Fehlt sie, überspringen beide mit Grund.
 *
 * Zustand: Wie in t150 entscheidet das Testsystem, nicht dieser Test. Er liest ohne Anmeldung `GET /api/auth/providers`
 * (`signup`, `passwordSignup`) und überspringt ohne Registrierung mit Grund. Die Fälle gelten für beide Fassungen
 * (Frontend und schlichte Seiten von Control), Selektoren über `data-*`, `name` und `href`.
 *
 * - P1 „Referrer-Policy“ (Registrierung an): die Bestätigungsseite (`/signup/confirm?token=…`) gilt mit `same-origin`
 *   (Response-Header `Referrer-Policy`, im Frontend das Meta-Tag `referrer`), nie mit `no-referrer`.
 * - P2 „Kernpfad im Browser“ (Registrierung an, Mailpit): Registrierung → Mail → Link → echter Klick auf
 *   `[data-action="signup-confirm"]`, ohne Umweg: der Formular-POST (`POST /auth/signup/confirm`) ist nie 403 und
 *   trägt nicht `Origin: null` → Seite „Bestätigt“ mit `a[data-signup="login"]` → Anmeldung mit E-Mail und Passwort
 *   geht (Ziel `/waves/new`).
 * - P3 „Benutzter Link“ (Registrierung an, Mailpit): derselbe Link nach dem Klick zeigt weiter „Link gilt nicht mehr“
 *   (`data-signup="gone"`), kein 403.
 *
 * Aufräumen: Die Mails der Adresse löscht der Test in Mailpit; das Konto von P2 löscht er über `/account/delete` (#31).
 *
 * Beschriftungen gelten für `en-US` (Config).
 */
import { type Browser, type BrowserContext, expect, type Page, test } from "@playwright/test";
import { newSession } from "./helpers.ts";

interface Options {
  signup?: boolean;
  passwordSignup?: boolean;
}

let ctx: BrowserContext;
let page: Page;
let options: Options;

const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const ADDRESS = `t213-${RUN}@example.test`;
const PASSWORD = `t213-${RUN}-passwort`;
const MAILPIT_URL = process.env.MAILPIT_URL?.replace(/\/+$/, "");
const NO_MAILPIT =
  "MAILPIT_URL ist nicht gesetzt: ohne das Postfach des Systems ist der Mailweg nicht prüfbar.";
const NO_SIGNUP = "Das Testsystem bietet die Registrierung mit E-Mail nicht an (passwordSignup≠true).";

/** Der Link der Bestätigungsmail (Pfad mit Query); P2 setzt ihn, P3 benutzt ihn noch einmal. */
let confirmLink = "";

interface MailpitMessage {
  ID: string;
  Subject: string;
}

async function mailsTo(p: Page, address: string): Promise<MailpitMessage[]> {
  const res = await p.request.get(`${MAILPIT_URL}/api/v1/search`, { params: { query: `to:"${address}"` } });
  expect(res.status(), "Mailpit /api/v1/search").toBe(200);
  return ((await res.json()) as { messages?: MailpitMessage[] }).messages ?? [];
}

/** Wartet auf die Mail mit diesem Betreff und liefert ihren Text. */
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

/** Löscht die Mails der Adresse wieder; Aufräumen scheitert nie den Fall. */
async function deleteMails(p: Page, addresses: string[]): Promise<void> {
  if (!MAILPIT_URL) return;
  try {
    const ids = (await Promise.all(addresses.map((a) => mailsTo(p, a)))).flat().map((m) => m.ID);
    if (ids.length > 0) await p.request.delete(`${MAILPIT_URL}/api/v1/messages`, { data: { IDs: ids } });
  } catch {
    // Mailpit weg oder anders konfiguriert: nichts aufzuräumen.
  }
}

/** Der Link aus dem Mailtext als Pfad mit Query: der Test öffnet ihn gegen `APP_URL`, nicht gegen `WAVE_BASE_URL`. */
function confirmPath(text: string): string {
  const found = text.match(/https?:\/\/\S+\/signup\/confirm\?token=[\w-]+/);
  expect(found, "Bestätigungslink im Mailtext").toBeTruthy();
  const url = new URL(found?.[0] ?? "");
  return `${url.pathname}${url.search}`;
}

/** Klickt auf „Bestätigen“ und liefert die Antwort auf den Formular-POST, wie der Browser sie bekommt. */
async function clickConfirm(p: Page) {
  const [post] = await Promise.all([
    p.waitForResponse(
      (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/auth/signup/confirm",
    ),
    p.locator('[data-action="signup-confirm"]').click(),
  ]);
  return post;
}

test.describe("Registrierung im Browser bestätigen", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async ({ browser }: { browser: Browser }) => {
    ctx = await newSession(browser);
    page = await ctx.newPage();
    const res = await page.request.get("/api/auth/providers");
    expect(res.status()).toBe(200);
    options = (await res.json()) as Options;
  });

  test.afterAll(async () => {
    await deleteMails(page, [ADDRESS]);
    await ctx?.close();
  });

  test("P1 Bestätigungsseite gilt mit Referrer-Policy same-origin, nicht no-referrer", {
    tag: "@t213",
  }, async () => {
    test.skip(options.passwordSignup !== true, NO_SIGNUP);

    const res = await page.goto(`/signup/confirm?token=t213-${RUN}-policy`);
    expect(res?.status(), "Bestätigungsseite").toBeLessThan(500);
    // Control setzt den Header, das Frontend das Meta-Tag; wirksam ist, was der Browser sieht.
    const header = res?.headers()["referrer-policy"];
    const metaTag = page.locator('meta[name="referrer"]').first();
    const meta = (await metaTag.count()) > 0 ? await metaTag.getAttribute("content") : null;
    expect(header ?? meta, "wirksame Referrer-Policy (Header, sonst Meta-Tag)").toBe("same-origin");
    expect(header ?? "", "Header Referrer-Policy").not.toContain("no-referrer");
    expect(meta ?? "", "Meta-Tag referrer").not.toBe("no-referrer");
  });

  test("P2 Kernpfad: Klick auf „Bestätigen“ klappt im Browser, danach geht die Anmeldung", {
    tag: "@t213",
  }, async () => {
    test.skip(!MAILPIT_URL, NO_MAILPIT);
    test.skip(options.passwordSignup !== true, NO_SIGNUP);

    await page.goto("/signup");
    await page.locator('[data-field="email"]').fill(ADDRESS);
    const field = page.locator('[data-field="password"]');
    await field.fill(PASSWORD);
    await page.locator('[data-action="signup-submit"]').click();
    await expect(page.locator('[data-signup="sent"]')).toBeVisible();

    const text = await mailText(page, ADDRESS, "Confirm your wave-mesh account");
    confirmLink = confirmPath(text);
    await page.goto(confirmLink);
    await expect(page.locator('[data-action="signup-confirm"]')).toBeVisible();

    // Echter Formular-POST des Browsers: kein 403 „Not from this page“ (Origin: null bei no-referrer).
    const post = await clickConfirm(page);
    expect(post.status(), "POST /auth/signup/confirm aus dem Formular").not.toBe(403);
    expect(await post.request().headerValue("origin"), "Origin des Formular-POSTs").not.toBe("null");

    // Bestätigt: der Link führt auf die Anmeldung und nimmt `/waves/new` als Ziel mit.
    const login = page.locator('a[data-signup="login"]');
    await expect(login).toBeVisible();
    await login.click();
    await page.waitForURL((url) => url.searchParams.get("next") === "/waves/new");
    await page.locator("#email").fill(ADDRESS);
    await page.locator("#password").fill(PASSWORD);
    await page.locator('form[action="/auth/password/login"] button[type="submit"]').click();
    await page.waitForURL((url) => url.pathname === "/waves/new");
    await expect(page.locator('form[action="/waves"]')).toBeVisible();

    // Aufräumen: das Konto löschen (#31).
    await page.goto("/account/delete");
    await page.locator("#delete-confirm").fill(ADDRESS.toUpperCase());
    await page.locator('#delete-form button[type="submit"]').click();
    await expect(page.getByTestId("delete-done")).toBeVisible();
  });

  test("P3 Benutzter Link führt weiter auf „Link gilt nicht mehr“, nicht auf einen 403", {
    tag: "@t213",
  }, async () => {
    test.skip(!MAILPIT_URL, NO_MAILPIT);
    test.skip(options.passwordSignup !== true, NO_SIGNUP);
    test.skip(confirmLink === "", "P2 hat keinen Link geliefert.");

    // Neue Sitzung ohne Anmeldung: der Link ist verbraucht, das Konto gelöscht.
    await page.context().clearCookies();
    await page.goto(confirmLink);
    // Schlichte Seiten von Control zeigen „gone“ gleich, das Frontend erst nach dem Klick.
    const button = page.locator('[data-action="signup-confirm"]');
    if ((await button.count()) > 0) {
      const post = await clickConfirm(page);
      expect(post.status(), "POST /auth/signup/confirm mit benutztem Token").not.toBe(403);
    }
    await expect(page.locator('[data-signup="gone"]')).toBeVisible();
    await expect(page.locator('[data-signup="login"]')).toHaveCount(0);
  });
});
