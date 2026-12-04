import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { buildAuthorizationHeader, generateKeyPair, type KeyPair } from "@wave/crypto";
import { createApp } from "../src/app.ts";
import { createProviders } from "../src/auth/providers.ts";
import type { Database } from "../src/db/client.ts";
import { nodes, waves } from "../src/db/schema.ts";
import { CookieJar, createTestDb, createWaveAs, testConfig, testSigningKey } from "./helpers.ts";

let db: Database;
let close: () => Promise<void>;
let reset: () => Promise<void>;
let app: ReturnType<typeof createApp>;
let signingKey: KeyPair;

beforeAll(async () => {
  ({ db, close, reset } = await createTestDb());
});

afterAll(() => close());

beforeEach(async () => {
  await reset();
  const config = testConfig();
  signingKey = testSigningKey();
  app = createApp({ db, config, providers: createProviders(config), signingKey });
});

async function login(email: string, options: { wave?: boolean } = {}): Promise<CookieJar> {
  const jar = new CookieJar();
  const start = await app.request("/auth/dev/start");
  jar.absorb(start);
  const state = new URL(start.headers.get("location") ?? "").searchParams.get("state");
  const cb = await app.request(`/auth/dev/callback?code=${encodeURIComponent(email)}&state=${state}`, {
    headers: { cookie: jar.header() },
  });
  jar.absorb(cb);
  if (options.wave !== false) await createWaveAs((path, init) => app.request(path, init), jar, email);
  return jar;
}

/**
 * Enrolment as anyone can start it: the machine key is made on the spot, so
 * this needs no account on the server -- which is the whole point below.
 */
async function askToJoin(hostname: string): Promise<{ id: string; machineKey: string }> {
  const machine = generateKeyPair("ed25519");
  const body = JSON.stringify({
    machineKey: machine.publicKey,
    nodeKey: generateKeyPair("x25519").publicKey,
    discoKey: generateKeyPair("x25519").publicKey,
    hostname,
    os: "linux" as const,
  });
  const res = await app.request("/v1/machine/register", {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      authorization: buildAuthorizationHeader({
        machineKey: machine.publicKey,
        machinePrivateKey: machine.privateKey,
        method: "POST",
        path: "/v1/machine/register",
        body,
      }),
    },
  });
  const pending = (await res.json()) as { status: string; authUrl: string };
  expect(pending.status).toBe("pending");
  return {
    id: new URL(pending.authUrl).searchParams.get("request") ?? "",
    machineKey: machine.publicKey,
  };
}

describe("approving a device", () => {
  /**
   * The attack this guards against: the request id is the *attacker's* secret,
   * not the victim's -- they get one by registering their own machine, which
   * needs no account. If opening the link were the approval, luring a signed-in
   * member into a top-level navigation would be enough, because `SameSite=Lax`
   * sends the session cookie on exactly that.
   */
  test("opening the link does not add the device", async () => {
    const victim = await login("opfer@example.com");
    const request = await askToJoin("attacker-laptop");

    const res = await app.request(`/machine/authorize?request=${request.id}`, {
      headers: {
        cookie: victim.header(),
        referer: "https://elsewhere.example/",
        "sec-fetch-site": "cross-site",
        "sec-fetch-mode": "navigate",
      },
    });

    expect(res.status).toBe(200);
    expect(await db.select().from(nodes)).toHaveLength(0);
  });

  test("the page it shows is the form that would", async () => {
    const jar = await login("robin@example.com");
    const request = await askToJoin("laptop");

    const res = await app.request(`/machine/authorize?request=${request.id}`, {
      headers: { cookie: jar.header() },
    });
    const body = await res.text();

    expect(body).toContain('method="post"');
    expect(body).toContain('action="/machine/authorize"');
    expect(body).toContain(request.id);
    expect(body).toContain("laptop");
  });

  test("posting the form adds the device", async () => {
    const jar = await login("robin@example.com");
    const request = await askToJoin("laptop");

    const form = new FormData();
    form.set("request", request.id);
    const res = await app.request("/machine/authorize", {
      method: "POST",
      body: form,
      headers: { cookie: jar.header() },
    });

    expect(res.status).toBe(200);
    const rows = await db.select().from(nodes);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.machineKey).toBe(request.machineKey);
  });

  /** No wave yet: the form that makes one, with the device link riding along. */
  test("an account without a wave is sent to make one", async () => {
    const jar = await login("neu@example.com", { wave: false });
    const request = await askToJoin("laptop");

    const res = await app.request(`/machine/authorize?request=${request.id}`, {
      headers: { cookie: jar.header() },
      redirect: "manual",
    });

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain("/waves/new");
    expect(await db.select().from(nodes)).toHaveLength(0);
  });
});

/**
 * `?wave=` on the approval link: the launcher knows which wave it came from and
 * names it, so the chooser can offer it first. It is a hint and nothing more --
 * membership decides, and the click stays the user's.
 */
describe("a wave named on the approval link", () => {
  async function secondWave(jar: CookieJar): Promise<void> {
    const form = new FormData();
    form.set("name", "zweites");
    form.set("suffix", "zweites.wave.internal");
    const res = await app.request("/waves", {
      method: "POST",
      body: form,
      headers: { cookie: jar.header() },
    });
    expect(res.status).toBe(303);
  }
  const waveIds = async () => {
    const rows = await db.select().from(waves);
    const byName = new Map(rows.map((row) => [row.name, row.id]));
    return { a: byName.get("robin") ?? "", b: byName.get("zweites") ?? "" };
  };
  /** The radio of one wave, with or without `checked`. */
  const radio = (body: string, id: string) =>
    new RegExp(`<input[^>]*value="${id}"[^>]*>`).exec(body)?.[0] ?? "";

  test("is preselected when the user is in it, and the other is not", async () => {
    const jar = await login("robin@example.com");
    await secondWave(jar);
    const { a, b } = await waveIds();
    const request = await askToJoin("laptop");

    const res = await app.request(`/machine/authorize?request=${request.id}&wave=${b}`, {
      headers: { cookie: jar.header() },
    });
    const body = await res.text();

    expect(radio(body, b)).toContain("checked");
    expect(radio(body, a)).not.toContain("checked");
    expect(await db.select().from(nodes)).toHaveLength(0);
  });

  test("submitting the preselected form puts the device into that wave", async () => {
    const jar = await login("robin@example.com");
    await secondWave(jar);
    const { b } = await waveIds();
    const request = await askToJoin("laptop");

    const form = new FormData();
    form.set("request", request.id);
    form.set("wave", b);
    const res = await app.request("/machine/authorize", {
      method: "POST",
      body: form,
      headers: { cookie: jar.header() },
    });

    expect(res.status).toBe(200);
    const rows = await db.select().from(nodes);
    expect(rows.map((row) => row.waveId)).toEqual([b]);
  });

  test("a wave the user is not in is ignored: the plain choice, no error", async () => {
    const jar = await login("robin@example.com");
    await secondWave(jar);
    const stranger = await login("fremd@example.com");
    void stranger;
    const foreign = (await db.select().from(waves)).find((row) => row.name === "fremd")?.id ?? "";
    expect(foreign).not.toBe("");
    const request = await askToJoin("laptop");

    const res = await app.request(`/machine/authorize?request=${request.id}&wave=${foreign}`, {
      headers: { cookie: jar.header() },
    });
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(body).not.toContain("checked");
    expect(body).not.toContain(foreign);
    const { a, b } = await waveIds();
    expect(radio(body, a)).toContain("radio");
    expect(radio(body, b)).toContain("radio");
  });

  test("an id that does not exist is ignored the same way", async () => {
    const jar = await login("robin@example.com");
    await secondWave(jar);
    const request = await askToJoin("laptop");

    const res = await app.request(`/machine/authorize?request=${request.id}&wave=w_gibt_es_nicht`, {
      headers: { cookie: jar.header() },
    });

    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain("checked");
  });

  test("without the parameter the page is as before", async () => {
    const jar = await login("robin@example.com");
    await secondWave(jar);
    const request = await askToJoin("laptop");

    const body = await (
      await app.request(`/machine/authorize?request=${request.id}`, { headers: { cookie: jar.header() } })
    ).text();

    expect(body).not.toContain("checked");
    expect(body).toContain('type="radio"');
  });

  test("signed out: it rides along in the redirect to sign-in", async () => {
    const request = await askToJoin("laptop");

    const res = await app.request(`/machine/authorize?request=${request.id}&wave=w_x%26y`, {
      redirect: "manual",
    });

    expect(res.status).toBe(302);
    const next = new URL(res.headers.get("location") ?? "", "http://x").searchParams.get("next");
    expect(next).toBe(`/machine/authorize?request=${request.id}&wave=w_x%26y`);
  });

  test("no wave yet: it rides along to the create form's way back", async () => {
    const jar = await login("neu@example.com", { wave: false });
    const request = await askToJoin("laptop");

    const res = await app.request(`/machine/authorize?request=${request.id}&wave=w_x`, {
      headers: { cookie: jar.header() },
      redirect: "manual",
    });

    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("location") ?? "", "http://x");
    expect(location.pathname).toBe("/waves/new");
    expect(location.searchParams.get("next")).toBe(`/machine/authorize?request=${request.id}&wave=w_x`);
  });

  test("with the web app: the chooser gets the wave, only if the user is in it", async () => {
    const config = testConfig({ WAVE_WEB_URL: "https://web.example" });
    const webApp = createApp({ db, config, providers: createProviders(config), signingKey });
    const jar = await login("robin@example.com");
    await secondWave(jar);
    const { b } = await waveIds();
    const request = await askToJoin("laptop");

    const mine = await webApp.request(`/machine/authorize?request=${request.id}&wave=${b}`, {
      headers: { cookie: jar.header() },
      redirect: "manual",
    });
    expect(mine.status).toBe(303);
    expect(mine.headers.get("location")).toBe(`/devices/choose?request=${request.id}&wave=${b}`);

    const foreign = await webApp.request(`/machine/authorize?request=${request.id}&wave=w_fremd`, {
      headers: { cookie: jar.header() },
      redirect: "manual",
    });
    expect(foreign.headers.get("location")).toBe(`/devices/choose?request=${request.id}`);
  });
});
