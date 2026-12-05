import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { createApp } from "../src/app.ts";
import { createProviders } from "../src/auth/providers.ts";
import type { Database } from "../src/db/client.ts";
import { sameOrigin } from "../src/net/same-origin.ts";
import { createTestDb, testConfig, testSigningKey } from "./helpers.ts";

/**
 * What keeps another site's page from acting with a signed-in browser: the
 * cookie's SameSite does not cover a page on the same registrable domain, and
 * never covered the sign-in itself.
 */

const BASE = "https://wave.example.com";

describe("telling this server's pages from others", () => {
  const judge = async (headers: Record<string, string>, strictOrigin = true) => {
    const app = new Hono();
    app.post("/", (c) => c.text(String(sameOrigin(c, BASE, { strictOrigin }))));
    return (await app.request("/", { method: "POST", headers })).text();
  };

  test("a request without either header is no browser and passes", async () => {
    expect(await judge({})).toBe("true");
  });

  test("the server's own pages pass", async () => {
    expect(await judge({ "sec-fetch-site": "same-origin", origin: BASE })).toBe("true");
    expect(await judge({ "sec-fetch-site": "none" })).toBe("true");
  });

  test("a sibling under the same domain does not, and neither does a stranger", async () => {
    expect(await judge({ "sec-fetch-site": "same-site", origin: "https://laptop.example.com" })).toBe(
      "false",
    );
    expect(await judge({ "sec-fetch-site": "cross-site", origin: "https://evil.example" })).toBe("false");
    expect(await judge({ origin: "https://laptop.example.com" })).toBe("false");
    expect(await judge({ origin: "null" })).toBe("false");
  });

  test("in development the origin's port is not held against it, the site still is", async () => {
    expect(await judge({ "sec-fetch-site": "same-origin", origin: "http://localhost:3000" }, false)).toBe(
      "true",
    );
    expect(await judge({ "sec-fetch-site": "same-site", origin: "http://localhost:3000" }, false)).toBe(
      "false",
    );
    expect(await judge({ origin: "null" }, false)).toBe("false");
  });
});

describe("the routes behind it", () => {
  let db: Database;
  let close: () => Promise<void>;
  let reset: () => Promise<void>;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    ({ db, close, reset } = await createTestDb());
  });
  afterAll(() => close());
  beforeEach(async () => {
    await reset();
    const config = testConfig({ WAVE_BASE_URL: "http://localhost:8080" });
    app = createApp({ db, config, providers: createProviders(config), signingKey: testSigningKey() });
  });

  const login = (headers: Record<string, string>) =>
    app.request("/auth/password/login", {
      method: "POST",
      body: new URLSearchParams({ email: "mallory@example.com", password: "a password of hers" }),
      headers,
    });

  test("a foreign page cannot sign a browser in, nor post a form", async () => {
    expect((await login({ "sec-fetch-site": "cross-site", origin: "https://evil.example" })).status).toBe(
      403,
    );
    expect((await login({ "sec-fetch-site": "same-site" })).status).toBe(403);
    const role = await app.request("/waves/w_1/members/u_1/role", {
      method: "POST",
      body: new URLSearchParams({ role: "admin" }),
      headers: { "sec-fetch-site": "same-site" },
    });
    expect(role.status).toBe(403);
  });

  test("the server's own form still gets its answer", async () => {
    expect((await login({ "sec-fetch-site": "same-origin" })).status).not.toBe(403);
    expect((await login({})).status).not.toBe(403);
  });

  test("reading is not judged", async () => {
    const res = await app.request("/healthz", { headers: { "sec-fetch-site": "cross-site" } });
    expect(res.status).toBe(200);
  });

  test("the live device list is not handed to another site's script", async () => {
    const res = await app.request("/api/events", {
      headers: { upgrade: "websocket", "sec-fetch-site": "cross-site", origin: "https://evil.example" },
    });
    expect(res.status).toBe(403);
  });
});
