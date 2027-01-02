import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { count, eq } from "drizzle-orm";
import { getPolicy, setPolicy } from "../src/acl/store.ts";
import { createApp } from "../src/app.ts";
import { listAudit } from "../src/audit.ts";
import { setPassword } from "../src/auth/password.ts";
import { createProviders } from "../src/auth/providers.ts";
import { isSuspended } from "../src/billing/subscriptions.ts";
import type { Database } from "../src/db/client.ts";
import {
  aclPolicies,
  serverTokens,
  serverWaves,
  users,
  waveAuthKeys,
  waveInvites,
  waveMembers,
  waveServiceTokens,
  waves,
} from "../src/db/schema.ts";
import { parseIpv4Cidr } from "../src/net/addressing.ts";
import { claimAuthKey, listAuthKeys } from "../src/waves/auth-keys.ts";
import { wavesOf } from "../src/waves/members.ts";
import { createWave, ensureWaveForUser } from "../src/waves/provision.ts";
import { createServerToken, revokeServerToken } from "../src/waves/server-tokens.ts";
import { createServiceToken, TokenRateLimit } from "../src/waves/service-tokens.ts";
import { CookieJar, createTestDb, testConfig, testSigningKey } from "./helpers.ts";

/**
 * The operator API (ticket #201): `/api/v1/server/…` with a server token.
 * What an external provisioner builds on: the network gate is closed unless
 * the operator opened it, a server token and a service token each open only
 * their own block, a wave is made once per `external_id`, and everything the
 * API does is in the audit log under `server-token:<name>`.
 */

let db: Database;
let close: () => Promise<void>;
let reset: () => Promise<void>;
let app: ReturnType<typeof createApp>;

const BASE_URL = "http://localhost:8080";
const INSIDE = "10.20.30.40";

/** Where the next request is "from"; tests have no socket. */
let from: string | undefined = INSIDE;

beforeAll(async () => {
  ({ db, close, reset } = await createTestDb());
});

afterAll(() => close());

async function startApp(
  env: Record<string, string> = {},
  options: { rate?: TokenRateLimit } = {},
): Promise<void> {
  const config = testConfig({
    WAVE_BASE_URL: BASE_URL,
    SERVER_API_ALLOWED_CIDRS: "10.0.0.0/8, 192.0.2.7/32",
    ...env,
  });
  app = createApp({
    db,
    config,
    providers: createProviders(config),
    signingKey: testSigningKey(),
    apiRateLimit: new TokenRateLimit(10_000),
    serverApiRateLimit: options.rate ?? new TokenRateLimit(10_000),
    serverApiClientOf: () => from,
  });
}

beforeEach(async () => {
  await reset();
  from = INSIDE;
  await startApp();
});

const ALL = [
  "waves:read",
  "waves:write",
  "connector-keys:write",
  "device-keys:write",
  "service-tokens:write",
];

async function tokenWith(scopes: string[] = ALL, name = "provisioner", tags: string[] = []) {
  return createServerToken(db, { name, scopes, tags, createdBy: "shell:test" });
}

async function call(
  token: string | null,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: Record<string, unknown>; headers: Headers }> {
  const res = await app.request(path, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: res.status,
    body: (await res.json().catch(() => ({}))) as Record<string, unknown>,
    headers: res.headers,
  };
}

const NEW_WAVE = {
  external_id: "sub_100",
  name: "acme",
  dns_suffix: "acme.example.com",
  owner_email: "owner@example.com",
};

async function createWaveVia(token: string, overrides: Record<string, unknown> = {}) {
  return call(token, "POST", "/api/v1/server/waves", { ...NEW_WAVE, ...overrides });
}

const accountAt = async (email: string): Promise<string> =>
  (await setPassword(db, email, "correct horse battery")).userId;

async function auditOf(waveId: string) {
  return (await listAudit(db, waveId, 200)).reverse();
}

describe("the network gate", () => {
  test("without SERVER_API_ALLOWED_CIDRS every request is refused, a valid token or not", async () => {
    await startApp({ SERVER_API_ALLOWED_CIDRS: "" });
    const token = await tokenWith();
    const res = await call(token.token, "POST", "/api/v1/server/waves", NEW_WAVE);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("network_not_allowed");
    expect(await db.select().from(waves)).toHaveLength(0);
  });

  test("the variable not set at all is the same as empty", async () => {
    const config = testConfig({ WAVE_BASE_URL: BASE_URL });
    expect(config.serverApi.allowedCidrs).toEqual([]);
    expect(config.serverApi.retentionDays).toBe(30);
  });

  test("an address outside the list is refused before the token is looked at", async () => {
    const token = await tokenWith();
    from = "203.0.113.9";
    const withToken = await call(token.token, "GET", "/api/v1/server/waves/by-external-id/x");
    const withoutToken = await call(null, "GET", "/api/v1/server/waves/by-external-id/x");
    expect(withToken.status).toBe(403);
    expect(withToken.body.code).toBe("network_not_allowed");
    // The same answer for everybody outside: nothing is said about tokens.
    expect(withoutToken.status).toBe(403);
    expect(withoutToken.body.code).toBe("network_not_allowed");
  });

  test("an address that cannot be told is refused", async () => {
    const token = await tokenWith();
    from = undefined;
    expect((await call(token.token, "GET", "/api/v1/server/waves/by-external-id/x")).status).toBe(403);
  });

  test("a single-address entry lets exactly that address in", async () => {
    const token = await tokenWith();
    from = "192.0.2.7";
    expect((await call(token.token, "GET", "/api/v1/server/waves/by-external-id/x")).status).toBe(404);
    from = "192.0.2.8";
    expect((await call(token.token, "GET", "/api/v1/server/waves/by-external-id/x")).status).toBe(403);
  });

  test("a CIDR that is none stops the server from starting", () => {
    expect(() => testConfig({ SERVER_API_ALLOWED_CIDRS: "10.0.0.0/8,nonsense" })).toThrow(
      /SERVER_API_ALLOWED_CIDRS/,
    );
  });
});

describe("authentication", () => {
  test("no token, an unknown one, a revoked one and an expired one are each 401 with a code", async () => {
    const path = "/api/v1/server/waves/by-external-id/x";
    const none = await call(null, "GET", path);
    expect(none.status).toBe(401);
    expect(none.body.code).toBe("token_missing");
    expect(none.headers.get("www-authenticate")).toContain("Bearer");

    expect((await call("waveserver-nonsense", "GET", path)).body.code).toBe("token_invalid");

    const revoked = await tokenWith(ALL, "old");
    expect(await revokeServerToken(db, revoked.id)).not.toBeNull();
    expect((await call(revoked.token, "GET", path)).body.code).toBe("token_revoked");

    const expired = await tokenWith(ALL, "stale");
    await db
      .update(serverTokens)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(serverTokens.id, expired.id));
    expect((await call(expired.token, "GET", path)).body.code).toBe("token_expired");
  });

  test("only the hash is stored, never the token", async () => {
    const token = await tokenWith();
    const [row] = await db.select().from(serverTokens).limit(1);
    expect(JSON.stringify(row)).not.toContain(token.token);
    expect(token.token.startsWith("waveserver-")).toBe(true);
  });

  test("a service token is nothing here, and a server token is nothing in the wave API", async () => {
    const ownerId = await accountAt("robin@example.com");
    const provisioned = await ensureWaveForUser(db, ownerId, "robin@example.com");
    if (!provisioned.waveId) throw new Error("expected a wave");
    const service = await createServiceToken(db, {
      waveId: provisioned.waveId,
      name: "activation",
      scopes: ["members:write"],
      createdBy: { userId: null, label: "shell:test" },
    });
    const server = await tokenWith();

    const here = await call(service.token, "GET", "/api/v1/server/waves/by-external-id/x");
    expect(here.status).toBe(401);
    expect(here.body.code).toBe("token_invalid");

    const there = await call(server.token, "GET", `/api/v1/waves/${provisioned.waveId}/members`);
    expect(there.status).toBe(401);
    expect(there.body.code).toBe("token_invalid");
  });

  test("a scope each: a token without it is 403 missing_scope", async () => {
    const token = await tokenWith(["waves:read"]);
    for (const [method, path, body] of [
      ["POST", "/api/v1/server/waves", NEW_WAVE],
      ["PUT", "/api/v1/server/waves/w_x/state", { state: "suspended" }],
      ["DELETE", "/api/v1/server/waves/w_x", undefined],
      ["POST", "/api/v1/server/waves/w_x/connector-keys", {}],
      ["POST", "/api/v1/server/waves/w_x/device-keys", { tag: "tag:kiosk" }],
      ["POST", "/api/v1/server/waves/w_x/service-tokens", { name: "a", scopes: ["members:write"] }],
    ] as const) {
      const res = await call(token.token, method, path, body);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("missing_scope");
    }
    const writer = await tokenWith(["waves:write"], "writer");
    const read = await call(writer.token, "GET", "/api/v1/server/waves/by-external-id/x");
    expect(read.status).toBe(403);
    expect(read.body.scope).toBe("waves:read");
  });

  test("the rate limit is per token", async () => {
    await startApp({}, { rate: new TokenRateLimit(2) });
    const a = await tokenWith(ALL, "a");
    const b = await tokenWith(ALL, "b");
    const path = "/api/v1/server/waves/by-external-id/x";
    expect((await call(a.token, "GET", path)).status).toBe(404);
    expect((await call(a.token, "GET", path)).status).toBe(404);
    const limited = await call(a.token, "GET", path);
    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe("rate_limited");
    expect(limited.headers.get("retry-after")).not.toBeNull();
    expect((await call(b.token, "GET", path)).status).toBe(404);
  });

  test("an unknown path under the prefix is a JSON 404", async () => {
    const token = await tokenWith();
    const res = await call(token.token, "GET", "/api/v1/server/nothing-here");
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("not_found");
  });
});

describe("creating a wave", () => {
  test("for an address with an account: 201, the account owns it and finds it in its list", async () => {
    const ownerId = await accountAt("owner@example.com");
    const token = await tokenWith();
    const res = await createWaveVia(token.token);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      externalId: "sub_100",
      name: "acme",
      domain: "acme.example.com",
      state: "active",
      deleteAfter: null,
      owner: { email: "owner@example.com", status: "member" },
    });

    const list = await wavesOf(db, ownerId);
    expect(list.map((wave) => wave.id)).toEqual([res.body.waveId as string]);
    expect(list[0]?.role).toBe("owner");
    // No invitation for somebody who is the owner already.
    expect(await db.select().from(waveInvites)).toHaveLength(0);
  });

  test("for an address without an account: the wave exists and an invitation waits", async () => {
    const token = await tokenWith();
    const res = await createWaveVia(token.token, { owner_email: "New.Owner@Example.com" });
    expect(res.status).toBe(201);
    expect(res.body.owner).toEqual({ email: "new.owner@example.com", status: "invited" });

    const invites = await db.select().from(waveInvites);
    expect(invites).toHaveLength(1);
    expect(invites[0]).toMatchObject({
      waveId: res.body.waveId as string,
      email: "new.owner@example.com",
      acceptedAt: null,
      revokedAt: null,
    });
    // The wave is owned by the placeholder made for the address, not by anyone else.
    const [owner] = await db
      .select({ email: users.email, verified: users.emailVerified, password: users.passwordHash })
      .from(waveMembers)
      .innerJoin(users, eq(users.id, waveMembers.userId))
      .where(eq(waveMembers.waveId, res.body.waveId as string));
    expect(owner).toEqual({ email: "new.owner@example.com", verified: false, password: null });
  });

  test("a second call with the same data is 200 with the same wave and makes nothing new", async () => {
    await accountAt("owner@example.com");
    const token = await tokenWith();
    const first = await createWaveVia(token.token);
    const second = await createWaveVia(token.token);
    const third = await createWaveVia(token.token, { name: "ACME", owner_email: "OWNER@example.com" });
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(third.status).toBe(200);
    expect(second.body.waveId).toBe(first.body.waveId);
    expect(third.body.waveId).toBe(first.body.waveId);

    const [{ n }] = (await db.select({ n: count() }).from(waves)) as [{ n: number }];
    expect(n).toBe(1);
    // One audit entry for the one creation.
    const entries = (await auditOf(first.body.waveId as string)).filter(
      (e) => e.action === "server.wave.create",
    );
    expect(entries).toHaveLength(1);
  });

  test("a repeat for an owner without an account does not invite twice", async () => {
    const token = await tokenWith();
    await createWaveVia(token.token);
    await createWaveVia(token.token);
    expect(await db.select().from(waveInvites)).toHaveLength(1);
  });

  test("the same external_id with other data is 409 external_id_conflict, naming what differs", async () => {
    const token = await tokenWith();
    const first = await createWaveVia(token.token);
    for (const [change, field] of [
      [{ name: "other" }, "name"],
      [{ dns_suffix: "other.example.com" }, "dns_suffix"],
      [{ owner_email: "someone@example.com" }, "owner_email"],
    ] as const) {
      const res = await createWaveVia(token.token, change);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("external_id_conflict");
      expect(res.body.fields).toEqual([field]);
    }
    expect(await db.select().from(waves)).toHaveLength(1);
    expect((await db.select().from(serverWaves))[0]?.waveId).toBe(first.body.waveId as string);
  });

  test("a suffix another wave uses is 409 dns_suffix_taken and leaves no trace", async () => {
    const token = await tokenWith();
    await createWaveVia(token.token);
    const res = await createWaveVia(token.token, {
      external_id: "sub_200",
      owner_email: "second@example.com",
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("dns_suffix_taken");
    expect(await db.select().from(serverWaves)).toHaveLength(1);
    // Neither the wave nor the placeholder for the second address stays behind.
    expect(await db.select().from(waves)).toHaveLength(1);
    expect(await db.select().from(users).where(eq(users.email, "second@example.com"))).toHaveLength(0);
  });

  test("bad input is a 4xx with a code, never a 500", async () => {
    const token = await tokenWith();
    const cases: Array<[Record<string, unknown>, number, string]> = [
      [{ external_id: undefined }, 400, "invalid_request"],
      [{ external_id: "has space" }, 400, "invalid_external_id"],
      [{ owner_email: "not-an-address" }, 400, "invalid_email"],
      [{ name: "!!!" }, 422, "invalid_name"],
      [{ dns_suffix: "no_domain" }, 422, "invalid_dns_suffix"],
    ];
    for (const [change, status, code] of cases) {
      const res = await createWaveVia(token.token, change);
      expect(res.status).toBe(status);
      expect(res.body.code).toBe(code);
    }
    const notJson = await app.request("/api/v1/server/waves", {
      method: "POST",
      headers: { authorization: `Bearer ${token.token}`, "content-type": "application/json" },
      body: "{nope",
    });
    expect(notJson.status).toBe(400);
    expect(await db.select().from(waves)).toHaveLength(0);
  });

  test("a full container is 409 container_full, not a 500, and the first wave is untouched", async () => {
    // One /16 is one wave.
    await startApp({ WAVE_IPV4_CONTAINER: "10.64.0.0/16", WAVE_CAPACITY_RESERVE: "0" });
    const token = await tokenWith();
    expect((await createWaveVia(token.token)).status).toBe(201);
    const res = await createWaveVia(token.token, {
      external_id: "sub_200",
      dns_suffix: "two.example.com",
      owner_email: "second@example.com",
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("container_full");
    expect(await db.select().from(waves)).toHaveLength(1);
    expect(await db.select().from(serverWaves)).toHaveLength(1);
  });

  test("the capacity reserve holds back for a paid wave like a purchase: made, not refused", async () => {
    await startApp({ WAVE_IPV4_CONTAINER: "10.64.0.0/15", WAVE_CAPACITY_RESERVE: "1" });
    const token = await tokenWith();
    expect((await createWaveVia(token.token)).status).toBe(201);
    const second = await createWaveVia(token.token, {
      external_id: "sub_200",
      dns_suffix: "two.example.com",
    });
    // The reserve is not enforced for a customer who has paid (billing's rule): the
    // last block is still given, and only a really full container refuses.
    expect(second.status).toBe(201);
    const third = await createWaveVia(token.token, {
      external_id: "sub_300",
      dns_suffix: "three.example.com",
    });
    expect(third.status).toBe(409);
    expect(["container_full", "capacity_reserve"]).toContain(third.body.code as string);
  });

  test("two requests at once make one wave", async () => {
    await accountAt("owner@example.com");
    const token = await tokenWith();
    const [a, b] = await Promise.all([createWaveVia(token.token), createWaveVia(token.token)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.waveId).toBe(b.body.waveId);
    expect(await db.select().from(waves)).toHaveLength(1);
  });

  describe("with a block size (#245)", () => {
    const prefixOf = async (waveId: string): Promise<string> =>
      (await db.select({ prefix: waves.ipv4Prefix }).from(waves).where(eq(waves.id, waveId)))[0]
        ?.prefix as string;

    test("without prefix_length the wave gets a /16 and the answer says 16", async () => {
      const token = await tokenWith();
      const res = await createWaveVia(token.token);
      expect(res.status).toBe(201);
      expect(res.body.prefixLength).toBe(16);
      expect(await prefixOf(res.body.waveId as string)).toMatch(/\/16$/);
      expect((await db.select().from(serverWaves))[0]?.prefixLength).toBe(16);
    });

    test("null is as good as left out", async () => {
      const token = await tokenWith();
      const res = await createWaveVia(token.token, { prefix_length: null });
      expect(res.status).toBe(201);
      expect(res.body.prefixLength).toBe(16);
    });

    test("prefix_length 22 gives a /22, in the answer to the creation and to every lookup", async () => {
      const token = await tokenWith();
      const res = await createWaveVia(token.token, { prefix_length: 22 });
      expect(res.status).toBe(201);
      expect(res.body.prefixLength).toBe(22);
      const waveId = res.body.waveId as string;
      expect(await prefixOf(waveId)).toMatch(/\/22$/);
      expect((await db.select().from(serverWaves))[0]?.prefixLength).toBe(22);

      const byId = await call(token.token, "GET", `/api/v1/server/waves/${waveId}`);
      const byExternal = await call(token.token, "GET", "/api/v1/server/waves/by-external-id/sub_100");
      expect(byId.body.prefixLength).toBe(22);
      expect(byExternal.body.prefixLength).toBe(22);
      // A change of state answers with the same size.
      const paused = await call(token.token, "PUT", `/api/v1/server/waves/${waveId}/state`, {
        state: "suspended",
      });
      expect(paused.body.prefixLength).toBe(22);

      const created = (await auditOf(waveId)).find((e) => e.action === "server.wave.create");
      expect(created?.detail).toMatchObject({ prefixLength: 22 });
    });

    test("every size from 16 to 26 is made with that size", async () => {
      const token = await tokenWith();
      for (let length = 16; length <= 26; length++) {
        const res = await createWaveVia(token.token, {
          external_id: `sub_${length}`,
          dns_suffix: `w${length}.example.com`,
          owner_email: `o${length}@example.com`,
          prefix_length: length,
        });
        expect(res.status).toBe(201);
        expect(await prefixOf(res.body.waveId as string)).toMatch(new RegExp(`/${length}$`));
      }
    });

    test("15, 27, 'abc' and other than whole numbers are a 4xx naming prefix_length, and make no wave", async () => {
      const token = await tokenWith();
      for (const bad of [15, 27, 0, -1, 32, 1000, "abc", "22", 22.5, true, [22], { n: 22 }]) {
        const res = await createWaveVia(token.token, { prefix_length: bad });
        expect([res.status, bad]).toEqual([422, bad]);
        expect(res.body.code).toBe("invalid_prefix_length");
        expect(res.body.field).toBe("prefix_length");
      }
      expect(await db.select().from(waves)).toHaveLength(0);
      expect(await db.select().from(serverWaves)).toHaveLength(0);
      expect(await db.select().from(users)).toHaveLength(0);
    });

    test("a block larger than the container is prefix_length_exceeds_container, not container_full, not a 500", async () => {
      await startApp({ WAVE_IPV4_CONTAINER: "10.64.0.0/20", WAVE_CAPACITY_RESERVE: "0" });
      const token = await tokenWith();
      const res = await createWaveVia(token.token, { prefix_length: 16 });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("prefix_length_exceeds_container");
      expect(res.body.field).toBe("prefix_length");
      // Nothing stays behind, not even the placeholder for the owner's address.
      expect(await db.select().from(waves)).toHaveLength(0);
      expect(await db.select().from(serverWaves)).toHaveLength(0);
      expect(await db.select().from(users)).toHaveLength(0);

      // The same server makes a block that fits, and the default /16 is refused the same way.
      expect((await createWaveVia(token.token, { prefix_length: 22 })).status).toBe(201);
      const byDefault = await createWaveVia(token.token, {
        external_id: "sub_200",
        dns_suffix: "two.example.com",
        owner_email: "second@example.com",
      });
      expect(byDefault.status).toBe(422);
      expect(byDefault.body.code).toBe("prefix_length_exceeds_container");
    });

    test("a full container of the chosen size is still 409 container_full", async () => {
      await startApp({ WAVE_IPV4_CONTAINER: "10.64.0.0/22", WAVE_CAPACITY_RESERVE: "0" });
      const token = await tokenWith();
      expect((await createWaveVia(token.token, { prefix_length: 22 })).status).toBe(201);
      const res = await createWaveVia(token.token, {
        external_id: "sub_200",
        dns_suffix: "two.example.com",
        owner_email: "second@example.com",
        prefix_length: 22,
      });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("container_full");
    });

    test("the same external_id: the same size is 200 with the same wave, another is 409 naming prefix_length", async () => {
      const token = await tokenWith();
      const first = await createWaveVia(token.token, { prefix_length: 22 });
      const again = await createWaveVia(token.token, { prefix_length: 22 });
      expect(first.status).toBe(201);
      expect(again.status).toBe(200);
      expect(again.body.waveId).toBe(first.body.waveId);
      expect(again.body.prefixLength).toBe(22);

      for (const other of [24, 16, undefined, null]) {
        const res = await createWaveVia(token.token, { prefix_length: other });
        expect(res.status).toBe(409);
        expect(res.body.code).toBe("external_id_conflict");
        expect(res.body.fields).toEqual(["prefix_length"]);
      }
      expect(await db.select().from(waves)).toHaveLength(1);
      expect(await prefixOf(first.body.waveId as string)).toMatch(/\/22$/);
    });

    test("an existing /16 answers 200 to a repeat with 16 or without the field, and 409 to another size", async () => {
      const token = await tokenWith();
      const first = await createWaveVia(token.token);
      const without = await createWaveVia(token.token);
      const explicit = await createWaveVia(token.token, { prefix_length: 16 });
      expect([without.status, explicit.status]).toEqual([200, 200]);
      expect(without.body.waveId).toBe(first.body.waveId);
      expect(explicit.body.waveId).toBe(first.body.waveId);

      const other = await createWaveVia(token.token, { prefix_length: 22 });
      expect(other.status).toBe(409);
      expect(other.body.fields).toEqual(["prefix_length"]);
      // Together with another field, both are named.
      const both = await createWaveVia(token.token, { prefix_length: 22, name: "other" });
      expect(both.body.fields).toEqual(["name", "prefix_length"]);
    });

    test("a wave that is being deleted stays deleting for a repeat, whatever size it asks", async () => {
      const token = await tokenWith();
      const first = await createWaveVia(token.token, { prefix_length: 22 });
      await call(token.token, "DELETE", `/api/v1/server/waves/${first.body.waveId as string}`);
      const same = await createWaveVia(token.token, { prefix_length: 22 });
      expect(same.status).toBe(409);
      expect(same.body.code).toBe("wave_deleting");
    });

    test("many /22 waves, made at once, overlap neither each other nor the /16 and /24 blocks there", async () => {
      const token = await tokenWith();
      const big = await createWaveVia(token.token, { external_id: "big", dns_suffix: "big.example.com" });
      const owner = await accountAt("small@example.com");
      const small = await createWave(db, {
        userId: owner,
        name: "small",
        dnsSuffix: "small.example.com",
        prefixLength: 24,
      });
      expect(big.status).toBe(201);
      expect("waveId" in small).toBe(true);

      const results = await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          createWaveVia(token.token, {
            external_id: `sub_${i}`,
            dns_suffix: `w${i}.example.com`,
            owner_email: `o${i}@example.com`,
            prefix_length: 22,
          }),
        ),
      );
      expect(results.map((r) => r.status)).toEqual(Array(8).fill(201));

      const prefixes = (await db.select({ prefix: waves.ipv4Prefix }).from(waves)).map((r) => r.prefix);
      expect(prefixes).toHaveLength(10);
      expect(new Set(prefixes).size).toBe(10);
      const blocks = prefixes.map((cidr) => parseIpv4Cidr(cidr)).sort((a, b) => a.base - b.base);
      for (let i = 1; i < blocks.length; i++) {
        const before = blocks[i - 1] as { base: number; size: number };
        expect(before.base + before.size).toBeLessThanOrEqual((blocks[i] as { base: number }).base);
      }
      expect(prefixes.filter((p) => p.endsWith("/22"))).toHaveLength(8);
    });
  });

  describe("with a start policy (#244)", () => {
    const POLICY = {
      acls: [
        { src: ["tag:efb-admin"], dst: ["svc:*"], ports: ["tcp:443"] },
        { src: ["tag:efb-user"], dst: ["svc:assistent"], ports: ["tcp:443"] },
      ],
    };

    test("is stored with the wave, audited under the token, and warns about what is not there yet", async () => {
      const token = await tokenWith();
      const res = await createWaveVia(token.token, { policy: POLICY });
      expect(res.status).toBe(201);
      const waveId = res.body.waveId as string;
      expect(res.body.warnings).toEqual(expect.arrayContaining([expect.stringContaining("tag:efb-admin")]));

      const stored = await getPolicy(db, waveId);
      expect(stored?.document).toEqual(POLICY);
      expect(stored?.version).toBe(1);

      const entries = (await auditOf(waveId)).filter((e) => e.action === "acl.set");
      expect(entries).toHaveLength(1);
      expect(entries[0]?.actor).toBe("server-token:provisioner");
      expect(entries[0]?.detail).toMatchObject({ policy: POLICY });
    });

    test("an unknown tag or service does not stop the wave", async () => {
      const token = await tokenWith();
      const res = await createWaveVia(token.token, {
        policy: { acls: [{ src: ["tag:nobody"], dst: ["svc:nothing"], ports: ["tcp:443"] }] },
      });
      expect(res.status).toBe(201);
      expect((res.body.warnings as string[]).length).toBeGreaterThan(0);
      expect(await getPolicy(db, res.body.waveId as string)).not.toBeNull();
    });

    test("an invalid policy is 422 invalid_policy with errors and leaves nothing behind", async () => {
      const token = await tokenWith();
      for (const policy of [
        "open",
        { acls: "all" },
        { acls: [{ src: ["svc:x"], dst: ["tag:a"], ports: ["tcp:1"] }] },
        { acls: [{ src: ["group:nope"], dst: ["tag:a"], ports: ["tcp:1"] }] },
      ]) {
        const res = await createWaveVia(token.token, { policy, owner_email: "ghost@example.com" });
        expect(res.status).toBe(422);
        expect(res.body.code).toBe("invalid_policy");
        expect((res.body.errors as string[]).length).toBeGreaterThan(0);
      }
      expect(await db.select().from(waves)).toHaveLength(0);
      expect(await db.select().from(serverWaves)).toHaveLength(0);
      expect(await db.select().from(aclPolicies)).toHaveLength(0);
      expect(await db.select().from(users).where(eq(users.email, "ghost@example.com"))).toHaveLength(0);
      const read = await call(token.token, "GET", "/api/v1/server/waves/by-external-id/sub_100");
      expect(read.status).toBe(404);
    });

    test("a repeat leaves the policy as it is, changed later or not, given again or not", async () => {
      const token = await tokenWith();
      const first = await createWaveVia(token.token, { policy: POLICY });
      const waveId = first.body.waveId as string;
      const later = { acls: [{ src: ["tag:efb-admin"], dst: ["tag:efb-admin"], ports: ["tcp:22"] }] };
      await setPolicy(db, waveId, later, null);

      const again = await createWaveVia(token.token, { policy: POLICY });
      const without = await createWaveVia(token.token);
      const other = await createWaveVia(token.token, { policy: { acls: [] } });
      expect([again.status, without.status, other.status]).toEqual([200, 200, 200]);
      expect(again.body.warnings).toBeUndefined();

      const stored = await getPolicy(db, waveId);
      expect(stored?.document).toEqual(later);
      expect(stored?.version).toBe(2);
      expect((await auditOf(waveId)).filter((e) => e.action === "acl.set")).toHaveLength(1);
    });

    test("a repeat with an invalid policy is refused too, and changes nothing", async () => {
      const token = await tokenWith();
      const first = await createWaveVia(token.token, { policy: POLICY });
      const res = await createWaveVia(token.token, { policy: "open" });
      expect(res.status).toBe(422);
      expect((await getPolicy(db, first.body.waveId as string))?.document).toEqual(POLICY);
    });

    test("without a policy the wave has none, and says no warnings", async () => {
      for (const extra of [{}, { policy: null }]) {
        await reset();
        const token = await tokenWith();
        const res = await createWaveVia(token.token, extra);
        expect(res.status).toBe(201);
        expect(res.body.warnings).toBeUndefined();
        expect(await getPolicy(db, res.body.waveId as string)).toBeNull();
        expect((await auditOf(res.body.waveId as string)).some((e) => e.action === "acl.set")).toBe(false);
      }
    });

    test("two requests at once with a policy make one wave with one policy", async () => {
      await accountAt("owner@example.com");
      const token = await tokenWith();
      const [a, b] = await Promise.all([
        createWaveVia(token.token, { policy: POLICY }),
        createWaveVia(token.token, { policy: POLICY }),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 201]);
      expect(await db.select().from(aclPolicies)).toHaveLength(1);
    });
  });
});

describe("reading a wave", () => {
  test("by external_id: id, name, domain, state; unknown is 404", async () => {
    const token = await tokenWith();
    const made = await createWaveVia(token.token);
    const res = await call(token.token, "GET", "/api/v1/server/waves/by-external-id/sub_100");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      waveId: made.body.waveId,
      name: "acme",
      domain: "acme.example.com",
      state: "active",
      deleteAfter: null,
    });
    const unknown = await call(token.token, "GET", "/api/v1/server/waves/by-external-id/sub_nope");
    expect(unknown.status).toBe(404);
    expect(unknown.body.code).toBe("wave_not_found");
  });

  test("a wave nobody made through the API is not found, whatever its id", async () => {
    const ownerId = await accountAt("robin@example.com");
    const provisioned = await ensureWaveForUser(db, ownerId, "robin@example.com");
    const token = await tokenWith();
    const base = `/api/v1/server/waves/${provisioned.waveId}`;
    expect((await call(token.token, "GET", base)).status).toBe(404);
    expect((await call(token.token, "PUT", `${base}/state`, { state: "suspended" })).status).toBe(404);
    expect((await call(token.token, "DELETE", base)).status).toBe(404);
    expect((await call(token.token, "POST", `${base}/connector-keys`, {})).status).toBe(404);
    expect(
      (await call(token.token, "POST", `${base}/service-tokens`, { name: "a", scopes: ["members:write"] }))
        .status,
    ).toBe(404);
    expect(await isSuspended(db, provisioned.waveId as string)).toBe(false);
  });
});

describe("connector keys", () => {
  test("a reusable key with tag:connector by default, shown once and listed with the wave's keys", async () => {
    const token = await tokenWith();
    const made = await createWaveVia(token.token);
    const waveId = made.body.waveId as string;
    const res = await call(token.token, "POST", `/api/v1/server/waves/${waveId}/connector-keys`);
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.body).toMatchObject({ tag: "tag:connector", reusable: true, waveId });
    expect(String(res.body.authKey)).toMatch(/^wavekey-\S{20,}$/);

    const keys = await listAuthKeys(db, waveId);
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatchObject({ id: res.body.id, reusable: true, revokedAt: null });
    const [row] = await db.select().from(waveAuthKeys);
    expect(row?.tags).toEqual(["tag:connector"]);
    expect(row?.issuedBy).toBe("server-token:provisioner");
    expect(JSON.stringify(row)).not.toContain(String(res.body.authKey));
  });

  test("another tag, a label and a lifetime are taken; a bad one is 422/400", async () => {
    const token = await tokenWith();
    const waveId = (await createWaveVia(token.token)).body.waveId as string;
    const path = `/api/v1/server/waves/${waveId}/connector-keys`;
    const ok = await call(token.token, "POST", path, { tag: "tag:edge", label: "edge-1", days: 7 });
    expect(ok.status).toBe(201);
    expect(ok.body.tag).toBe("tag:edge");
    expect((await call(token.token, "POST", path, { tag: "connector" })).body.code).toBe("invalid_tag");
    expect((await call(token.token, "POST", path, { days: 0 })).body.code).toBe("invalid_days");
    expect((await call(token.token, "POST", path, [])).body.code).toBe("invalid_json");
  });

  test("each call issues a new key and is audited", async () => {
    const token = await tokenWith();
    const waveId = (await createWaveVia(token.token)).body.waveId as string;
    const path = `/api/v1/server/waves/${waveId}/connector-keys`;
    const a = await call(token.token, "POST", path);
    const b = await call(token.token, "POST", path);
    expect(a.body.id).not.toBe(b.body.id);
    const entries = (await auditOf(waveId)).filter((e) => e.action === "server.connector-key.create");
    expect(entries).toHaveLength(2);
    expect(entries[0]?.actor).toBe("server-token:provisioner");
    expect(JSON.stringify(entries)).not.toContain(String(a.body.authKey));
  });
});

describe("device keys", () => {
  const pathOf = (waveId: string) => `/api/v1/server/waves/${waveId}/device-keys`;

  /** A wave whose owner has no account at all: nobody has confirmed anything. */
  async function freshWave(tags: string[] = ["tag:kiosk", "tag:edge"], scopes: string[] = ALL) {
    const token = await tokenWith(scopes, "provisioner", tags);
    const made = await createWaveVia(token.token);
    return { token, waveId: made.body.waveId as string };
  }

  test("a single-use key with the tag, ten minutes by default, shown once and stored as a hash", async () => {
    const { token, waveId } = await freshWave();
    const res = await call(token.token, "POST", pathOf(waveId), { tag: "tag:kiosk" });
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.body).toMatchObject({ tag: "tag:kiosk", reusable: false, waveId });
    expect(String(res.body.authKey)).toMatch(/^wavekey-\S{20,}$/);
    const minutes = (new Date(String(res.body.expiresAt)).getTime() - Date.now()) / 60_000;
    expect(Math.round(minutes)).toBe(10);

    const [row] = await db.select().from(waveAuthKeys);
    expect(row).toMatchObject({
      id: res.body.id,
      waveId,
      reusable: false,
      hostname: null,
      tags: ["tag:kiosk"],
      issuedBy: "server-token:provisioner",
    });
    expect(JSON.stringify(row)).not.toContain(String(res.body.authKey));
  });

  test("it belongs to the owner, who never confirmed the account, and a device can use it once", async () => {
    const { token, waveId } = await freshWave();
    const res = await call(token.token, "POST", pathOf(waveId), { tag: "tag:kiosk", hostname: "Laden-1" });
    expect(res.status).toBe(201);
    expect(res.body.hostname).toBe("laden-1");

    const [wave] = await db.select().from(waves).where(eq(waves.id, waveId));
    const [owner] = await db
      .select()
      .from(users)
      .where(eq(users.id, wave?.ownerUserId as string));
    expect(owner?.emailVerified).toBe(false);

    const first = await claimAuthKey(db, String(res.body.authKey));
    expect(first).toMatchObject({
      waveId,
      userId: wave?.ownerUserId,
      hostname: "laden-1",
      tags: ["tag:kiosk"],
    });
    // The second device with the same key is turned away.
    expect(await claimAuthKey(db, String(res.body.authKey))).toBeNull();
  });

  test("an expired key is refused at enrolment", async () => {
    const { token, waveId } = await freshWave();
    const res = await call(token.token, "POST", pathOf(waveId), { tag: "tag:kiosk", minutes: 1 });
    expect(res.status).toBe(201);
    await db
      .update(waveAuthKeys)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(waveAuthKeys.id, String(res.body.id)));
    expect(await claimAuthKey(db, String(res.body.authKey))).toBeNull();
  });

  test("minutes from 1 to 60 are taken, anything else is 400 invalid_minutes", async () => {
    const { token, waveId } = await freshWave();
    for (const minutes of [1, 60]) {
      const ok = await call(token.token, "POST", pathOf(waveId), { tag: "tag:kiosk", minutes });
      expect(ok.status).toBe(201);
      expect(Math.round((new Date(String(ok.body.expiresAt)).getTime() - Date.now()) / 60_000)).toBe(minutes);
    }
    const issued = (await db.select().from(waveAuthKeys)).length;
    for (const minutes of [0, 61, -5, 1.5, "10", null]) {
      const res = await call(token.token, "POST", pathOf(waveId), { tag: "tag:kiosk", minutes });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("invalid_minutes");
    }
    expect((await db.select().from(waveAuthKeys)).length).toBe(issued);
  });

  test("a hostname is optional and must be one", async () => {
    const { token, waveId } = await freshWave();
    const bad = await call(token.token, "POST", pathOf(waveId), { tag: "tag:kiosk", hostname: "-no_good" });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe("invalid_hostname");
    const none = await call(token.token, "POST", pathOf(waveId), { tag: "tag:kiosk" });
    expect(none.body.hostname).toBeUndefined();
  });

  test("reusable, whatever its value, is 400 and issues nothing", async () => {
    const { token, waveId } = await freshWave();
    for (const reusable of [true, false]) {
      const res = await call(token.token, "POST", pathOf(waveId), { tag: "tag:kiosk", reusable });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("reusable_not_allowed");
    }
    expect(await db.select().from(waveAuthKeys)).toHaveLength(0);
  });

  test("without a tag it is 400 and nothing is issued; a malformed tag is 422", async () => {
    const { token, waveId } = await freshWave();
    for (const body of [undefined, {}, { minutes: 5 }]) {
      const res = await call(token.token, "POST", pathOf(waveId), body);
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ code: "invalid_request", field: "tag" });
    }
    for (const tag of ["kiosk", "", 5, null]) {
      const res = await call(token.token, "POST", pathOf(waveId), { tag });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("invalid_tag");
    }
    expect(await db.select().from(waveAuthKeys)).toHaveLength(0);
  });

  test("a tag the token may not give is 403 tag_not_allowed; without --tags none is allowed", async () => {
    const { token, waveId } = await freshWave(["tag:kiosk"]);
    const other = await call(token.token, "POST", pathOf(waveId), { tag: "tag:admin" });
    expect(other.status).toBe(403);
    expect(other.body).toMatchObject({ code: "tag_not_allowed", tag: "tag:admin", allowed: ["tag:kiosk"] });

    const bare = await tokenWith(ALL, "untagged");
    const refused = await call(bare.token, "POST", pathOf(waveId), { tag: "tag:kiosk" });
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ code: "tag_not_allowed", allowed: [] });
    expect(await db.select().from(waveAuthKeys)).toHaveLength(0);
  });

  test("a token without device-keys:write is 403 missing_scope, and an unknown wave is 404", async () => {
    const { token, waveId } = await freshWave();
    const weak = await tokenWith(["waves:read", "connector-keys:write"], "weak");
    const res = await call(weak.token, "POST", pathOf(waveId), { tag: "tag:kiosk" });
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: "missing_scope", scope: "device-keys:write" });

    const missing = await call(token.token, "POST", pathOf("w_nope"), { tag: "tag:kiosk" });
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe("wave_not_found");
  });

  test("a wave in deletion is 409 wave_deleting", async () => {
    const { token, waveId } = await freshWave();
    await call(token.token, "DELETE", `/api/v1/server/waves/${waveId}`);
    const res = await call(token.token, "POST", pathOf(waveId), { tag: "tag:kiosk" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("wave_deleting");
    expect(await db.select().from(waveAuthKeys)).toHaveLength(0);
  });

  test("the audit entry names tag and expiry, never the key", async () => {
    const { token, waveId } = await freshWave();
    const res = await call(token.token, "POST", pathOf(waveId), { tag: "tag:kiosk", minutes: 30 });
    const entries = (await auditOf(waveId)).filter((e) => e.action === "server.device-key.create");
    expect(entries).toHaveLength(1);
    expect(entries[0]?.actor).toBe("server-token:provisioner");
    expect(entries[0]?.target).toBe("sub_100");
    expect(entries[0]?.detail).toMatchObject({
      authKey: res.body.id,
      tag: "tag:kiosk",
      expiresAt: res.body.expiresAt,
    });
    expect(JSON.stringify(entries)).not.toContain(String(res.body.authKey));
    expect(JSON.stringify(entries)).not.toContain("wavekey-");
  });
});

describe("service tokens", () => {
  test("issued with scopes like W1's, shown once, and valid in the wave API of that wave", async () => {
    await accountAt("owner@example.com");
    const token = await tokenWith();
    const waveId = (await createWaveVia(token.token)).body.waveId as string;
    const res = await call(token.token, "POST", `/api/v1/server/waves/${waveId}/service-tokens`, {
      name: "activation",
      scopes: ["members:write", "auth-keys:write"],
      tags: ["tag:kiosk"],
      days: 30,
    });
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.body).toMatchObject({
      name: "activation",
      scopes: ["members:write", "auth-keys:write"],
      tags: ["tag:kiosk"],
      waveId,
    });
    const plaintext = String(res.body.token);
    expect(plaintext).toMatch(/^wavetoken-\S{20,}$/);

    const [row] = await db.select().from(waveServiceTokens);
    expect(row).toMatchObject({ waveId, createdBy: "server-token:provisioner", createdByUserId: null });
    expect(JSON.stringify(row)).not.toContain(plaintext);

    const members = await call(plaintext, "GET", `/api/v1/waves/${waveId}/members`);
    expect(members.status).toBe(200);
    expect((members.body.members as { email: string }[]).map((m) => m.email)).toEqual(["owner@example.com"]);

    // Only for its wave, as every service token.
    const other = await createWaveVia(token.token, {
      external_id: "sub_200",
      dns_suffix: "other.example.com",
    });
    const wrong = await call(plaintext, "GET", `/api/v1/waves/${other.body.waveId}/members`);
    expect(wrong.status).toBe(403);
    expect(wrong.body.code).toBe("wrong_wave");
  });

  test("a token made here can invite through W1; the invitation is written under the owner", async () => {
    await accountAt("owner@example.com");
    const token = await tokenWith();
    const waveId = (await createWaveVia(token.token)).body.waveId as string;
    const service = await call(token.token, "POST", `/api/v1/server/waves/${waveId}/service-tokens`, {
      name: "members",
      scopes: ["members:write"],
    });
    const invited = await call(
      String(service.body.token),
      "PUT",
      `/api/v1/waves/${waveId}/members/${encodeURIComponent("friend@example.com")}`,
    );
    expect(invited.status).toBe(200);
    expect(invited.body.result).toBe("invited");
  });

  test("bad scopes, tags without auth-keys:write, a taken name: 4xx with a code", async () => {
    const token = await tokenWith();
    const waveId = (await createWaveVia(token.token)).body.waveId as string;
    const path = `/api/v1/server/waves/${waveId}/service-tokens`;
    expect((await call(token.token, "POST", path, { name: "a", scopes: [] })).body.code).toBe(
      "invalid_scopes",
    );
    expect((await call(token.token, "POST", path, { name: "a", scopes: ["nope:write"] })).status).toBe(422);
    expect((await call(token.token, "POST", path, { name: "a" })).body.code).toBe("invalid_scopes");
    expect((await call(token.token, "POST", path, { scopes: ["members:write"] })).body.code).toBe(
      "invalid_request",
    );
    expect(
      (await call(token.token, "POST", path, { name: "a", scopes: ["members:write"], tags: ["tag:x"] })).body
        .code,
    ).toBe("invalid_tags");
    expect(
      (await call(token.token, "POST", path, { name: "Bad Name", scopes: ["members:write"] })).status,
    ).toBe(422);
    expect((await call(token.token, "POST", path, { name: "ok", scopes: ["members:write"] })).status).toBe(
      201,
    );
    const again = await call(token.token, "POST", path, { name: "ok", scopes: ["members:write"] });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("name_taken");
  });
});

describe("pausing, resuming and deleting", () => {
  test("suspended keeps everything but stops the mesh; asked again it changes nothing", async () => {
    const token = await tokenWith();
    const waveId = (await createWaveVia(token.token)).body.waveId as string;
    const state = (s: string) =>
      call(token.token, "PUT", `/api/v1/server/waves/${waveId}/state`, { state: s });
    const version = async () => (await db.select().from(waves).where(eq(waves.id, waveId)))[0]?.netmapVersion;
    const before = await version();

    const paused = await state("suspended");
    expect(paused.status).toBe(200);
    expect(paused.body).toMatchObject({ result: "changed", state: "suspended" });
    expect(await isSuspended(db, waveId)).toBe(true);
    expect(await version()).toBe((before ?? 0) + 1);

    const again = await state("suspended");
    expect(again.body).toMatchObject({ result: "unchanged", state: "suspended" });
    expect(await version()).toBe((before ?? 0) + 1);

    const resumed = await state("active");
    expect(resumed.body).toMatchObject({ result: "changed", state: "active" });
    expect(await isSuspended(db, waveId)).toBe(false);
    expect((await state("active")).body.result).toBe("unchanged");

    // The wave, its members and the id are still there.
    expect(await db.select().from(waveMembers).where(eq(waveMembers.waveId, waveId))).toHaveLength(1);
    const read = await call(token.token, "GET", "/api/v1/server/waves/by-external-id/sub_100");
    expect(read.body.state).toBe("active");

    const entries = (await auditOf(waveId)).map((e) => e.action);
    expect(entries.filter((a) => a === "server.wave.suspend")).toHaveLength(1);
    expect(entries.filter((a) => a === "server.wave.resume")).toHaveLength(1);
  });

  test("a suspended wave reads as suspended", async () => {
    const token = await tokenWith();
    const waveId = (await createWaveVia(token.token)).body.waveId as string;
    await call(token.token, "PUT", `/api/v1/server/waves/${waveId}/state`, { state: "suspended" });
    const read = await call(token.token, "GET", "/api/v1/server/waves/by-external-id/sub_100");
    expect(read.body.state).toBe("suspended");
  });

  test("an invalid state is 422", async () => {
    const token = await tokenWith();
    const waveId = (await createWaveVia(token.token)).body.waveId as string;
    const res = await call(token.token, "PUT", `/api/v1/server/waves/${waveId}/state`, { state: "deleting" });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("invalid_state");
  });

  test("DELETE stops the wave at once and fixes the day it goes; again, it is the same day", async () => {
    await startApp({ SERVER_API_RETENTION_DAYS: "7" });
    const token = await tokenWith();
    const waveId = (await createWaveVia(token.token)).body.waveId as string;
    const path = `/api/v1/server/waves/${waveId}`;

    const first = await call(token.token, "DELETE", path);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ result: "deleting", state: "deleting" });
    const days = (new Date(String(first.body.deleteAfter)).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThan(7.01);
    expect(await isSuspended(db, waveId)).toBe(true);

    const second = await call(token.token, "DELETE", path);
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ result: "unchanged", deleteAfter: first.body.deleteAfter });

    const read = await call(token.token, "GET", "/api/v1/server/waves/by-external-id/sub_100");
    expect(read.body).toMatchObject({ state: "deleting", deleteAfter: first.body.deleteAfter });
    expect((await auditOf(waveId)).filter((e) => e.action === "server.wave.delete")).toHaveLength(1);
  });

  test("the default retention is 30 days", async () => {
    const token = await tokenWith();
    const waveId = (await createWaveVia(token.token)).body.waveId as string;
    const res = await call(token.token, "DELETE", `/api/v1/server/waves/${waveId}`);
    const days = (new Date(String(res.body.deleteAfter)).getTime() - Date.now()) / 86_400_000;
    expect(Math.round(days)).toBe(30);
  });

  test("a wave that is being deleted takes no state change, key or token, and its id is not reused", async () => {
    const token = await tokenWith(ALL, "provisioner", ["tag:kiosk"]);
    const waveId = (await createWaveVia(token.token)).body.waveId as string;
    await call(token.token, "DELETE", `/api/v1/server/waves/${waveId}`);
    const base = `/api/v1/server/waves/${waveId}`;
    for (const res of [
      await call(token.token, "PUT", `${base}/state`, { state: "active" }),
      await call(token.token, "POST", `${base}/connector-keys`, {}),
      await call(token.token, "POST", `${base}/device-keys`, { tag: "tag:kiosk" }),
      await call(token.token, "POST", `${base}/service-tokens`, { name: "a", scopes: ["members:write"] }),
      await createWaveVia(token.token),
    ]) {
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("wave_deleting");
    }
    expect(await isSuspended(db, waveId)).toBe(true);
  });

  test("the sweep deletes the wave once the retention is over, and not before", async () => {
    await startApp({ SERVER_API_RETENTION_DAYS: "7" });
    const token = await tokenWith();
    const waveId = (await createWaveVia(token.token)).body.waveId as string;
    await call(token.token, "DELETE", `/api/v1/server/waves/${waveId}`);

    expect(await app.sweepBilling(new Date(Date.now() + 6 * 86_400_000))).toBe(0);
    expect(await db.select().from(waves).where(eq(waves.id, waveId))).toHaveLength(1);

    expect(await app.sweepBilling(new Date(Date.now() + 8 * 86_400_000))).toBe(1);
    expect(await db.select().from(waves).where(eq(waves.id, waveId))).toHaveLength(0);
    expect(await db.select().from(serverWaves)).toHaveLength(0);

    const read = await call(token.token, "GET", "/api/v1/server/waves/by-external-id/sub_100");
    expect(read.status).toBe(404);
    // The id is free again: a new subscription under it makes a new wave.
    const again = await createWaveVia(token.token);
    expect(again.status).toBe(201);
    expect(again.body.waveId).not.toBe(waveId);
  });

  test("a wave that is not deleting is left by the sweep, however old", async () => {
    const token = await tokenWith();
    const waveId = (await createWaveVia(token.token)).body.waveId as string;
    await call(token.token, "PUT", `/api/v1/server/waves/${waveId}/state`, { state: "suspended" });
    expect(await app.sweepBilling(new Date(Date.now() + 400 * 86_400_000))).toBe(0);
    expect(await db.select().from(waves).where(eq(waves.id, waveId))).toHaveLength(1);
  });
});

describe("the audit log", () => {
  test("every write names the server token as the actor", async () => {
    await accountAt("owner@example.com");
    const token = await tokenWith(ALL, "billing-bot");
    const waveId = (await createWaveVia(token.token)).body.waveId as string;
    await call(token.token, "POST", `/api/v1/server/waves/${waveId}/connector-keys`);
    await call(token.token, "POST", `/api/v1/server/waves/${waveId}/service-tokens`, {
      name: "m",
      scopes: ["members:write"],
    });
    await call(token.token, "PUT", `/api/v1/server/waves/${waveId}/state`, { state: "suspended" });
    await call(token.token, "PUT", `/api/v1/server/waves/${waveId}/state`, { state: "active" });
    await call(token.token, "DELETE", `/api/v1/server/waves/${waveId}`);

    const entries = await auditOf(waveId);
    expect(entries.map((e) => e.action)).toEqual([
      "server.wave.create",
      "server.connector-key.create",
      "server.service-token.create",
      "server.wave.suspend",
      "server.wave.resume",
      "server.wave.delete",
    ]);
    for (const entry of entries) expect(entry.actor).toBe("server-token:billing-bot");
    expect(entries[0]?.target).toBe("sub_100");
  });

  test("reads write nothing", async () => {
    const token = await tokenWith();
    const waveId = (await createWaveVia(token.token)).body.waveId as string;
    await call(token.token, "GET", "/api/v1/server/waves/by-external-id/sub_100");
    await call(token.token, "GET", `/api/v1/server/waves/${waveId}`);
    expect(await auditOf(waveId)).toHaveLength(1);
  });
});

describe("cookies are not a way in", () => {
  test("a browser session without a bearer token gets 401 token_missing", async () => {
    const jar = new CookieJar();
    const res = await app.request("/api/v1/server/waves", {
      method: "POST",
      headers: { cookie: jar.header(), "content-type": "application/json" },
      body: JSON.stringify(NEW_WAVE),
    });
    expect(res.status).toBe(401);
  });
});
