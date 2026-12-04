import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { buildAuthorizationHeader, generateKeyPair } from "@wave/crypto";
import { and, eq } from "drizzle-orm";
import { setPolicy } from "../src/acl/store.ts";
import { createApp } from "../src/app.ts";
import { listAudit } from "../src/audit.ts";
import { setPassword } from "../src/auth/password.ts";
import { createProviders } from "../src/auth/providers.ts";
import type { Database } from "../src/db/client.ts";
import {
  aclPolicies,
  auditLog,
  customerAccounts,
  nodes,
  users,
  waveAuthKeys,
  waveInvites,
  waveMembers,
  waveServiceTokens,
  waves,
} from "../src/db/schema.ts";
import { createInvite } from "../src/waves/invites.ts";
import { addMember, changeRole, removeMember } from "../src/waves/members.ts";
import { ensureWaveForUser } from "../src/waves/provision.ts";
import {
  authenticateServiceToken,
  createServiceToken,
  revokeServiceToken,
  TokenRateLimit,
} from "../src/waves/service-tokens.ts";
import { CookieJar, createTestDb, testConfig, testSigningKey } from "./helpers.ts";

/**
 * The management API of a wave (ticket #191): `/api/v1/waves/{wave}/…` with a
 * service token. What these tests hold on to are the promises an automated
 * caller builds on: a token is for one wave and its scopes, a repeated call
 * ends in the same state without an error and without a second audit entry,
 * calls at once do not overwrite each other, and the people who run the wave
 * stay out of reach.
 */

let db: Database;
let close: () => Promise<void>;
let reset: () => Promise<void>;
let app: ReturnType<typeof createApp>;

const BASE_URL = "http://localhost:8080";

beforeAll(async () => {
  ({ db, close, reset } = await createTestDb());
});

afterAll(() => close());

async function startApp(options: { rate?: TokenRateLimit } = {}) {
  const config = testConfig({ WAVE_BASE_URL: BASE_URL });
  app = createApp({
    db,
    config,
    providers: createProviders(config),
    signingKey: testSigningKey(),
    apiRateLimit: options.rate ?? new TokenRateLimit(10_000),
  });
}

beforeEach(async () => {
  await reset();
  await startApp();
});

const user = async (email: string): Promise<string> =>
  (await setPassword(db, email, "correct horse battery")).userId;

/** An account under an address nobody proved: what a provider that does not vouch for addresses leaves. */
async function unconfirmedUser(email: string): Promise<string> {
  const id = `u_unconfirmed_${Math.random().toString(36).slice(2)}`;
  await db.insert(users).values({ id, email, emailVerified: false });
  return id;
}

/** A wave with its owner, as the shell would leave it. */
async function waveFor(email: string): Promise<{ waveId: string; ownerId: string }> {
  const ownerId = await user(email);
  const provisioned = await ensureWaveForUser(db, ownerId, email);
  if (!provisioned.waveId) throw new Error("expected a wave");
  return { waveId: provisioned.waveId, ownerId };
}

const ALL = ["members:write", "acl-groups:write"];

async function tokenFor(
  waveId: string,
  options: { name?: string; scopes?: string[]; userId?: string | null; tags?: string[] } = {},
) {
  return createServiceToken(db, {
    waveId,
    name: options.name ?? "activation",
    scopes: options.scopes ?? ALL,
    tags: options.tags,
    createdBy: {
      userId: options.userId ?? null,
      label: options.userId ? "creator@example.com" : "shell:test",
    },
  });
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

const members = (waveId: string, email: string) =>
  `/api/v1/waves/${waveId}/members/${encodeURIComponent(email)}`;
const group = (waveId: string, name: string, email: string) =>
  `/api/v1/waves/${waveId}/acl-groups/${name}/members/${encodeURIComponent(email)}`;

async function auditOf(waveId: string) {
  return (await listAudit(db, waveId, 200)).reverse();
}

describe("authentication", () => {
  test("a call without a token, or with an unknown one, is 401 with a code", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const none = await call(null, "GET", `/api/v1/waves/${waveId}/members`);
    expect(none.status).toBe(401);
    expect(none.body.code).toBe("token_missing");
    expect(none.headers.get("www-authenticate")).toContain("Bearer");

    const unknown = await call("wavetoken-nonsense", "GET", `/api/v1/waves/${waveId}/members`);
    expect(unknown.status).toBe(401);
    expect(unknown.body.code).toBe("token_invalid");
  });

  test("only the hash is stored, never the token", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const token = await tokenFor(waveId);
    const [row] = await db.select().from(waveServiceTokens).limit(1);
    expect(row?.tokenHash).not.toContain(token.token);
    expect(JSON.stringify(row)).not.toContain(token.token);
    expect(token.token.startsWith("wavetoken-")).toBe(true);
  });

  test("a revoked token is 401", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const token = await tokenFor(waveId);
    expect((await call(token.token, "GET", `/api/v1/waves/${waveId}/members`)).status).toBe(200);

    expect(await revokeServiceToken(db, waveId, token.id)).not.toBeNull();
    const res = await call(token.token, "GET", `/api/v1/waves/${waveId}/members`);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("token_revoked");
  });

  test("an expired token is 401", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const token = await tokenFor(waveId);
    await db
      .update(waveServiceTokens)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(waveServiceTokens.id, token.id));
    const res = await call(token.token, "GET", `/api/v1/waves/${waveId}/members`);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("token_expired");
  });

  test("a token is for its own wave only", async () => {
    const one = await waveFor("robin@example.com");
    const two = await waveFor("sam@example.com");
    const token = await tokenFor(one.waveId);

    const res = await call(token.token, "GET", `/api/v1/waves/${two.waveId}/members`);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("wrong_wave");
    // And it changed nothing there.
    const put = await call(token.token, "PUT", members(two.waveId, "x@example.com"));
    expect(put.status).toBe(403);
    expect(await db.select().from(waveInvites).where(eq(waveInvites.waveId, two.waveId))).toHaveLength(0);
  });

  test("using a token records when it was last used", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const token = await tokenFor(waveId);
    const [before] = await db.select().from(waveServiceTokens).limit(1);
    expect(before?.lastUsedAt).toBeNull();
    await call(token.token, "GET", `/api/v1/waves/${waveId}/members`);
    const [after] = await db.select().from(waveServiceTokens).limit(1);
    expect(after?.lastUsedAt).toBeInstanceOf(Date);
  });

  test("an unknown endpoint is a JSON 404, behind the same authentication", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const token = await tokenFor(waveId);
    expect((await call(null, "GET", `/api/v1/waves/${waveId}/nothing`)).status).toBe(401);
    const res = await call(token.token, "GET", `/api/v1/waves/${waveId}/nothing`);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("not_found");
  });
});

describe("scopes", () => {
  test("every valid token reads; writing needs the scope", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const reader = await tokenFor(waveId, { name: "reader", scopes: ["auth-keys:write"] });

    expect((await call(reader.token, "GET", `/api/v1/waves/${waveId}/members`)).status).toBe(200);
    expect((await call(reader.token, "GET", `/api/v1/waves/${waveId}/acl-groups`)).status).toBe(200);

    for (const [method, path] of [
      ["PUT", members(waveId, "a@example.com")],
      ["DELETE", members(waveId, "a@example.com")],
      ["PUT", group(waveId, "friends", "a@example.com")],
      ["DELETE", group(waveId, "friends", "a@example.com")],
    ] as const) {
      const res = await call(reader.token, method, path);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("missing_scope");
    }
    expect(await db.select().from(waveInvites)).toHaveLength(0);
  });

  test("members:write does not open the groups, and the other way round", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const onlyMembers = await tokenFor(waveId, { name: "m", scopes: ["members:write"] });
    const onlyGroups = await tokenFor(waveId, { name: "g", scopes: ["acl-groups:write"] });

    expect((await call(onlyMembers.token, "PUT", group(waveId, "x", "a@example.com"))).body.code).toBe(
      "missing_scope",
    );
    expect((await call(onlyGroups.token, "PUT", members(waveId, "a@example.com"))).body.code).toBe(
      "missing_scope",
    );
  });

  test("scopes are checked when a token is made", async () => {
    const { waveId } = await waveFor("robin@example.com");
    await expect(tokenFor(waveId, { scopes: [] })).rejects.toThrow("scopes");
    await expect(tokenFor(waveId, { scopes: ["admin:everything"] })).rejects.toThrow("scopes");
    await expect(tokenFor(waveId, { name: "Not Valid!" })).rejects.toThrow("name");
    const ok = await tokenFor(waveId, { scopes: ["acl-groups:write", "members:write", "members:write"] });
    expect(ok.scopes).toEqual(["members:write", "acl-groups:write"]);
  });

  test("a live name is taken, a revoked one is free again", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const first = await tokenFor(waveId, { name: "launcher" });
    await expect(tokenFor(waveId, { name: "launcher" })).rejects.toThrow("name-taken");
    await revokeServiceToken(db, waveId, first.id);
    await tokenFor(waveId, { name: "launcher" });
  });
});

describe("members", () => {
  test("lists members with their role and the open invitations", async () => {
    const { waveId, ownerId } = await waveFor("robin@example.com");
    const memberId = await user("max@example.com");
    await addMember(db, waveId, memberId, "member");
    await createInvite(db, {
      waveId,
      waveName: "robin",
      email: "pending@example.com",
      role: "member",
      invitedByUserId: ownerId,
      baseUrl: BASE_URL,
    });
    const token = await tokenFor(waveId);

    const res = await call(token.token, "GET", `/api/v1/waves/${waveId}/members`);
    expect(res.status).toBe(200);
    const list = res.body.members as { email: string; role: string }[];
    expect(list.map((m) => [m.email, m.role]).sort()).toEqual([
      ["max@example.com", "member"],
      ["robin@example.com", "owner"],
    ]);
    expect((res.body.invites as { email: string; role: string }[]).map((i) => i.email)).toEqual([
      "pending@example.com",
    ]);
  });

  test("an existing account becomes a member at once, and a repeat is unchanged", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const memberId = await user("max@example.com");
    const token = await tokenFor(waveId);

    const first = await call(token.token, "PUT", members(waveId, "Max@Example.com"), { role: "member" });
    expect(first.status).toBe(200);
    expect(first.body.result).toBe("added");

    const again = await call(token.token, "PUT", members(waveId, "max@example.com"));
    expect(again.status).toBe(200);
    expect(again.body.result).toBe("unchanged");

    const rows = await db
      .select()
      .from(waveMembers)
      .where(and(eq(waveMembers.waveId, waveId), eq(waveMembers.userId, memberId)));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.role).toBe("member");
  });

  test("an unknown address is invited; a repeat does not make a second invitation", async () => {
    const { waveId, ownerId } = await waveFor("robin@example.com");
    const creator = await user("creator@example.com");
    await addMember(db, waveId, creator, "admin");
    const token = await tokenFor(waveId, { userId: creator });

    const first = await call(token.token, "PUT", members(waveId, "new@example.com"));
    expect(first.status).toBe(200);
    expect(first.body.result).toBe("invited");
    expect(String(first.body.inviteUrl)).toStartWith(`${BASE_URL}/invite/`);

    const again = await call(token.token, "PUT", members(waveId, "new@example.com"));
    expect(again.status).toBe(200);
    expect(again.body.result).toBe("unchanged");
    expect(again.body.inviteUrl).toBeUndefined();

    const invites = await db.select().from(waveInvites).where(eq(waveInvites.waveId, waveId));
    expect(invites).toHaveLength(1);
    expect(invites[0]?.revokedAt).toBeNull();
    expect(invites[0]?.role).toBe("member");
    // Written under the account that made the token ...
    expect(invites[0]?.invitedByUserId).toBe(creator);

    // ... and under the owner when the token came from the shell.
    const shell = await tokenFor(waveId, { name: "shell-made" });
    await call(shell.token, "PUT", members(waveId, "other@example.com"));
    const [other] = await db.select().from(waveInvites).where(eq(waveInvites.email, "other@example.com"));
    expect(other?.invitedByUserId).toBe(ownerId);
  });

  test("the link of an invitation made through the API can be claimed", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const token = await tokenFor(waveId);
    const res = await call(token.token, "PUT", members(waveId, "new@example.com"));
    const url = new URL(String(res.body.inviteUrl));
    const claim = await app.request(`/api/invites/${url.pathname.split("/").pop()}`);
    expect(claim.status).toBe(200);
  });

  test("only the role member can be given", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const token = await tokenFor(waveId);
    for (const role of ["admin", "owner", "root"]) {
      const res = await call(token.token, "PUT", members(waveId, "new@example.com"), { role });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("role_not_allowed");
    }
    expect(await db.select().from(waveInvites)).toHaveLength(0);
  });

  test("a bad address or a bad body is a 400 with a code", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const token = await tokenFor(waveId);
    expect((await call(token.token, "PUT", members(waveId, "not-an-address"))).body.code).toBe(
      "invalid_email",
    );
    const res = await app.request(members(waveId, "a@example.com"), {
      method: "PUT",
      headers: { authorization: `Bearer ${token.token}` },
      body: "{broken",
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe("invalid_json");
  });

  test("the owner and administrators can be neither demoted nor removed", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const adminId = await user("admin@example.com");
    await addMember(db, waveId, adminId, "admin");
    const token = await tokenFor(waveId);

    for (const email of ["robin@example.com", "admin@example.com"]) {
      const put = await call(token.token, "PUT", members(waveId, email));
      expect(put.status).toBe(403);
      expect(put.body.code).toBe("protected_member");
      const del = await call(token.token, "DELETE", members(waveId, email));
      expect(del.status).toBe(403);
      expect(del.body.code).toBe("protected_member");
    }
    const roles = await db
      .select({ role: waveMembers.role })
      .from(waveMembers)
      .where(eq(waveMembers.waveId, waveId));
    expect(roles.map((r) => r.role).sort()).toEqual(["admin", "owner"]);
  });

  test("removes a member; a repeat and an unknown address are 200 unchanged", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const memberId = await user("max@example.com");
    await addMember(db, waveId, memberId, "member");
    const token = await tokenFor(waveId);

    const first = await call(token.token, "DELETE", members(waveId, "max@example.com"));
    expect(first.status).toBe(200);
    expect(first.body.result).toBe("removed");
    expect(await db.select().from(waveMembers).where(eq(waveMembers.userId, memberId))).toHaveLength(0);

    for (const email of ["max@example.com", "never@example.com"]) {
      const again = await call(token.token, "DELETE", members(waveId, email));
      expect(again.status).toBe(200);
      expect(again.body.result).toBe("unchanged");
    }
  });

  test("removing an address with an open invitation revokes it", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const token = await tokenFor(waveId);
    await call(token.token, "PUT", members(waveId, "new@example.com"));

    const res = await call(token.token, "DELETE", members(waveId, "new@example.com"));
    expect(res.status).toBe(200);
    expect(res.body.result).toBe("revoked");
    const [invite] = await db.select().from(waveInvites).limit(1);
    expect(invite?.revokedAt).toBeInstanceOf(Date);
    expect(
      ((await call(token.token, "GET", `/api/v1/waves/${waveId}/members`)).body.invites as unknown[]).length,
    ).toBe(0);
  });

  test("an invitation is spent when the address is added as an existing account", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const token = await tokenFor(waveId);
    await call(token.token, "PUT", members(waveId, "late@example.com"));
    await user("late@example.com");

    const res = await call(token.token, "PUT", members(waveId, "late@example.com"));
    expect(res.body.result).toBe("added");
    const [invite] = await db.select().from(waveInvites).limit(1);
    expect(invite?.revokedAt).toBeInstanceOf(Date);
  });
});

describe("members: which account an address means", () => {
  test("an unconfirmed account of the address is invited, not taken in", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const squatter = await unconfirmedUser("alice@example.com");
    const token = await tokenFor(waveId);

    const res = await call(token.token, "PUT", members(waveId, "alice@example.com"));
    expect(res.status).toBe(200);
    expect(res.body.result).toBe("invited");
    const [membership] = await db
      .select()
      .from(waveMembers)
      .where(and(eq(waveMembers.waveId, waveId), eq(waveMembers.userId, squatter)));
    expect(membership).toBeUndefined();
  });

  test("next to an unconfirmed one, the confirmed account is the one taken in", async () => {
    const { waveId } = await waveFor("robin@example.com");
    // Made first, so a lookup that takes "the first row" would find it.
    const squatter = await unconfirmedUser("alice@example.com");
    const alice = "u_zz_confirmed_alice";
    await db.insert(users).values({ id: alice, email: "alice@example.com", emailVerified: true });
    const token = await tokenFor(waveId);

    expect((await call(token.token, "PUT", members(waveId, "alice@example.com"))).body.result).toBe("added");
    const rows = await db.select().from(waveMembers).where(eq(waveMembers.waveId, waveId));
    expect(rows.some((row) => row.userId === alice)).toBe(true);
    expect(rows.some((row) => row.userId === squatter)).toBe(false);
  });

  test("two confirmed accounts of one address are not guessed between", async () => {
    const { waveId } = await waveFor("robin@example.com");
    await user("alice@example.com");
    await db.insert(users).values({ id: "u_second_alice", email: "alice@example.com", emailVerified: true });
    const token = await tokenFor(waveId);

    const res = await call(token.token, "PUT", members(waveId, "alice@example.com"));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("ambiguous_account");
  });

  test("removing an address removes every member account under it", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const alice = await user("alice@example.com");
    const squatter = await unconfirmedUser("alice@example.com");
    await addMember(db, waveId, alice, "member");
    await addMember(db, waveId, squatter, "member");
    const token = await tokenFor(waveId);

    expect((await call(token.token, "DELETE", members(waveId, "alice@example.com"))).body.result).toBe(
      "removed",
    );
    const rows = await db.select().from(waveMembers).where(eq(waveMembers.waveId, waveId));
    expect(rows.map((row) => row.userId)).not.toContain(alice);
    expect(rows.map((row) => row.userId)).not.toContain(squatter);
  });

  test("an admin among the accounts of an address protects it", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const admin = await user("alice@example.com");
    await addMember(db, waveId, admin, "admin");
    await addMember(db, waveId, await unconfirmedUser("alice@example.com"), "member");
    const token = await tokenFor(waveId);

    const res = await call(token.token, "DELETE", members(waveId, "alice@example.com"));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("protected_member");
  });
});

describe("a token answers to its creator", () => {
  async function adminToken() {
    const { waveId, ownerId } = await waveFor("robin@example.com");
    const adminId = await user("admin@example.com");
    await addMember(db, waveId, adminId, "admin");
    const token = await tokenFor(waveId, { name: "admins", userId: adminId });
    const ask = () => call(token.token, "GET", `/api/v1/waves/${waveId}/members`);
    expect((await ask()).status).toBe(200);
    return { waveId, ownerId, adminId, token, ask };
  }

  const stateOf = async (id: string) =>
    (await db.select().from(waveServiceTokens).where(eq(waveServiceTokens.id, id)))[0]?.revokedAt;

  test("removing the creator revokes their tokens", async () => {
    const { waveId, adminId, token, ask } = await adminToken();
    await removeMember(db, waveId, "owner", adminId);
    const res = await ask();
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("token_revoked");
    expect(await stateOf(token.id)).not.toBeNull();
  });

  test("making the creator a plain member revokes them, and a promotion does not bring them back", async () => {
    const { waveId, ownerId, adminId, token, ask } = await adminToken();
    await changeRole(db, waveId, ownerId, adminId, "member");
    expect((await ask()).body.code).toBe("token_revoked");
    await changeRole(db, waveId, ownerId, adminId, "admin");
    expect((await ask()).status).toBe(401);
    expect(await stateOf(token.id)).not.toBeNull();
  });

  test("a creator who lost the role some other way is refused at the door", async () => {
    const { waveId, adminId, ask } = await adminToken();
    // Not through changeRole: nothing revoked the token.
    await db
      .update(waveMembers)
      .set({ role: "member" })
      .where(and(eq(waveMembers.waveId, waveId), eq(waveMembers.userId, adminId)));
    const res = await ask();
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("token_creator_gone");
  });

  test("a creator whose account is gone leaves a token that no longer works", async () => {
    const { adminId, ask } = await adminToken();
    await db.delete(users).where(eq(users.id, adminId));
    expect((await ask()).body.code).toBe("token_creator_gone");
  });

  test("a token made on the shell answers to the operator and keeps working", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const token = await tokenFor(waveId);
    expect((await call(token.token, "GET", `/api/v1/waves/${waveId}/members`)).status).toBe(200);
  });
});

describe("ACL groups", () => {
  const POLICY = {
    groups: { "group:friends": ["a@example.com"] },
    acls: [{ src: ["group:friends"], dst: ["*"] }],
  };

  async function withPolicy(waveId: string, policy: unknown = POLICY) {
    await setPolicy(db, waveId, policy as never, null);
  }
  const stored = async (waveId: string) => {
    const [row] = await db.select().from(aclPolicies).where(eq(aclPolicies.waveId, waveId));
    return row;
  };

  test("lists the groups with their members", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const token = await tokenFor(waveId);
    const empty = await call(token.token, "GET", `/api/v1/waves/${waveId}/acl-groups`);
    expect(empty.body).toEqual({ policyVersion: null, groups: [] });

    await withPolicy(waveId);
    const res = await call(token.token, "GET", `/api/v1/waves/${waveId}/acl-groups`);
    expect(res.body.policyVersion).toBe(1);
    expect(res.body.groups).toEqual([
      { name: "friends", selector: "group:friends", members: ["a@example.com"] },
    ]);
  });

  test("adds one entry and leaves the rest of the document alone", async () => {
    const { waveId } = await waveFor("robin@example.com");
    await withPolicy(waveId);
    const token = await tokenFor(waveId);

    const res = await call(token.token, "PUT", group(waveId, "friends", "B@example.com"));
    expect(res.status).toBe(200);
    expect(res.body.result).toBe("added");
    expect(res.body.policyVersion).toBe(2);

    const row = await stored(waveId);
    expect(row?.document).toEqual({
      groups: { "group:friends": ["a@example.com", "b@example.com"] },
      acls: POLICY.acls,
    });
  });

  test("a group that does not exist yet is made, and `group:` in the path is accepted", async () => {
    const { waveId } = await waveFor("robin@example.com");
    await withPolicy(waveId);
    const token = await tokenFor(waveId);
    const res = await call(token.token, "PUT", group(waveId, "group:family", "c@example.com"));
    expect(res.body.result).toBe("added");
    expect((await stored(waveId))?.document.groups?.["group:family"]).toEqual(["c@example.com"]);
  });

  test("a repeat is unchanged: no new version, no netmap bump, no audit entry", async () => {
    const { waveId } = await waveFor("robin@example.com");
    await withPolicy(waveId);
    const token = await tokenFor(waveId);

    await call(token.token, "PUT", group(waveId, "friends", "b@example.com"));
    const before = await auditOf(waveId);
    const again = await call(token.token, "PUT", group(waveId, "friends", "b@example.com"));
    expect(again.status).toBe(200);
    expect(again.body.result).toBe("unchanged");
    expect((await stored(waveId))?.version).toBe(2);
    expect(await auditOf(waveId)).toHaveLength(before.length);
  });

  test("removes one entry, keeps the group, and a repeat is unchanged", async () => {
    const { waveId } = await waveFor("robin@example.com");
    await withPolicy(waveId);
    const token = await tokenFor(waveId);

    const res = await call(token.token, "DELETE", group(waveId, "friends", "a@example.com"));
    expect(res.status).toBe(200);
    expect(res.body.result).toBe("removed");
    // The group stays: a rule that names it must not turn invalid by this.
    expect((await stored(waveId))?.document.groups).toEqual({ "group:friends": [] });

    for (const path of [group(waveId, "friends", "a@example.com"), group(waveId, "ghost", "a@example.com")]) {
      const again = await call(token.token, "DELETE", path);
      expect(again.status).toBe(200);
      expect(again.body.result).toBe("unchanged");
    }
    expect((await stored(waveId))?.version).toBe(2);
  });

  test("without a policy there is nothing to change: 409, and nothing is created", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const token = await tokenFor(waveId);
    const res = await call(token.token, "PUT", group(waveId, "friends", "a@example.com"));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("no_policy");
    expect(await stored(waveId)).toBeUndefined();
    // Removing from nothing is the state asked for.
    expect((await call(token.token, "DELETE", group(waveId, "friends", "a@example.com"))).status).toBe(200);
  });

  test("a change that makes the policy invalid is 422 and stores nothing", async () => {
    const { waveId } = await waveFor("robin@example.com");
    // A document that already refers to a group nobody defined: any change is
    // judged against the whole document, so this one cannot be saved.
    await withPolicy(waveId, {
      groups: { "group:friends": [] },
      acls: [{ src: ["group:undefined-one"], dst: ["*"] }],
    });
    const token = await tokenFor(waveId);

    const res = await call(token.token, "PUT", group(waveId, "friends", "a@example.com"));
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("invalid_policy");
    expect((res.body.errors as string[]).join(" ")).toContain("group:undefined-one");
    const row = await stored(waveId);
    expect(row?.version).toBe(1);
    expect(row?.document.groups).toEqual({ "group:friends": [] });
  });

  test("bad names and addresses are 400", async () => {
    const { waveId } = await waveFor("robin@example.com");
    await withPolicy(waveId);
    const token = await tokenFor(waveId);
    expect((await call(token.token, "PUT", group(waveId, "Bad_Name", "a@example.com"))).body.code).toBe(
      "invalid_group",
    );
    expect((await call(token.token, "PUT", group(waveId, "friends", "nope"))).body.code).toBe(
      "invalid_email",
    );
  });
});

describe("calls at the same time", () => {
  test("many different entries in one group all arrive", async () => {
    const { waveId } = await waveFor("robin@example.com");
    await setPolicy(
      db,
      waveId,
      { groups: { "group:friends": [] }, acls: [{ src: ["group:friends"], dst: ["*"] }] } as never,
      null,
    );
    const token = await tokenFor(waveId);
    const emails = Array.from({ length: 12 }, (_, i) => `user${i}@example.com`);

    const results = await Promise.all(
      emails.map((email) => call(token.token, "PUT", group(waveId, "friends", email))),
    );
    expect(results.map((r) => r.status)).toEqual(emails.map(() => 200));

    const [row] = await db.select().from(aclPolicies).where(eq(aclPolicies.waveId, waveId));
    expect([...(row?.document.groups?.["group:friends"] ?? [])].sort()).toEqual([...emails].sort());
    // One version per real change, none lost.
    expect(row?.version).toBe(1 + emails.length);
  });

  test("the same entry added and removed many times at once ends in one state without errors", async () => {
    const { waveId } = await waveFor("robin@example.com");
    await setPolicy(
      db,
      waveId,
      { groups: { "group:friends": [] }, acls: [{ src: ["group:friends"], dst: ["*"] }] } as never,
      null,
    );
    const token = await tokenFor(waveId);

    const adds = await Promise.all(
      Array.from({ length: 6 }, () => call(token.token, "PUT", group(waveId, "friends", "x@example.com"))),
    );
    expect(adds.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200]);
    expect(adds.filter((r) => r.body.result === "added")).toHaveLength(1);
    const [row] = await db.select().from(aclPolicies).where(eq(aclPolicies.waveId, waveId));
    expect(row?.document.groups?.["group:friends"]).toEqual(["x@example.com"]);

    const removes = await Promise.all(
      Array.from({ length: 6 }, () => call(token.token, "DELETE", group(waveId, "friends", "x@example.com"))),
    );
    expect(removes.every((r) => r.status === 200)).toBe(true);
    expect(removes.filter((r) => r.body.result === "removed")).toHaveLength(1);
  });

  test("the same new address invited many times at once makes one invitation", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const token = await tokenFor(waveId);
    const results = await Promise.all(
      Array.from({ length: 6 }, () => call(token.token, "PUT", members(waveId, "new@example.com"))),
    );
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(results.filter((r) => r.body.result === "invited")).toHaveLength(1);
    const invites = await db.select().from(waveInvites).where(eq(waveInvites.email, "new@example.com"));
    expect(invites).toHaveLength(1);
    expect(invites[0]?.revokedAt).toBeNull();
  });

  test("the same account added many times at once is one membership", async () => {
    const { waveId } = await waveFor("robin@example.com");
    await user("max@example.com");
    const token = await tokenFor(waveId);
    const results = await Promise.all(
      Array.from({ length: 6 }, () => call(token.token, "PUT", members(waveId, "max@example.com"))),
    );
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(results.filter((r) => r.body.result === "added")).toHaveLength(1);
    expect(await db.select().from(waveMembers).where(eq(waveMembers.waveId, waveId))).toHaveLength(2);
  });
});

describe("audit", () => {
  test("every change is logged with the token as actor, an unchanged call is not", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const creator = await user("creator@example.com");
    await addMember(db, waveId, creator, "admin");
    await user("max@example.com");
    await setPolicy(
      db,
      waveId,
      { groups: { "group:friends": [] }, acls: [{ src: ["group:friends"], dst: ["*"] }] } as never,
      null,
    );
    const token = await tokenFor(waveId, { name: "launcher", userId: creator });

    const steps: [string, string, unknown?][] = [
      ["PUT", members(waveId, "max@example.com")],
      ["PUT", members(waveId, "max@example.com")],
      ["PUT", members(waveId, "new@example.com")],
      ["PUT", group(waveId, "friends", "max@example.com")],
      ["PUT", group(waveId, "friends", "max@example.com")],
      ["DELETE", group(waveId, "friends", "max@example.com")],
      ["DELETE", members(waveId, "max@example.com")],
      ["DELETE", members(waveId, "max@example.com")],
      ["DELETE", members(waveId, "new@example.com")],
    ];
    for (const [method, path] of steps) expect((await call(token.token, method, path)).status).toBe(200);

    const entries = (await auditOf(waveId)).filter((entry) => entry.actor === "token:launcher");
    expect(entries.map((entry) => [entry.action, entry.target])).toEqual([
      ["member.add", "max@example.com"],
      ["invite.create", "new@example.com"],
      ["acl.group.add", "group:friends max@example.com"],
      ["acl.group.remove", "group:friends max@example.com"],
      ["member.remove", "max@example.com"],
      ["invite.revoke", "new@example.com"],
    ]);
    // The account behind the token is the detail, not the actor.
    expect(entries[1]?.detail).toEqual({ role: "member", invitedByUserId: creator });
    const rows = await db.select().from(auditLog).where(eq(auditLog.actor, "token:launcher"));
    expect(rows.every((row) => row.actorUserId === null)).toBe(true);
  });

  test("a refused call leaves no entry", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const token = await tokenFor(waveId, { scopes: ["auth-keys:write"] });
    await call(token.token, "PUT", members(waveId, "a@example.com"));
    await call(token.token, "DELETE", members(waveId, "robin@example.com"));
    expect(await auditOf(waveId)).toHaveLength(0);
  });
});

describe("rate limit", () => {
  test("beyond the limit a token gets 429 with Retry-After, another token does not", async () => {
    await startApp({ rate: new TokenRateLimit(3, 60_000) });
    const { waveId } = await waveFor("robin@example.com");
    const busy = await tokenFor(waveId, { name: "busy" });
    const calm = await tokenFor(waveId, { name: "calm" });
    const path = `/api/v1/waves/${waveId}/members`;

    for (let i = 0; i < 3; i++) expect((await call(busy.token, "GET", path)).status).toBe(200);
    const limited = await call(busy.token, "GET", path);
    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe("rate_limited");
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect(Number(limited.headers.get("retry-after"))).toBeLessThanOrEqual(60);

    expect((await call(calm.token, "GET", path)).status).toBe(200);
  });

  test("the window ends", () => {
    let now = 1_000;
    const limit = new TokenRateLimit(2, 10_000, () => now);
    expect(limit.hit("t")).toBeNull();
    expect(limit.hit("t")).toBeNull();
    expect(limit.hit("t")).toBe(10);
    now += 4_000;
    expect(limit.hit("t")).toBe(6);
    now += 6_000;
    expect(limit.hit("t")).toBeNull();
  });
});

describe("managing tokens in the web", () => {
  async function login(email: string): Promise<CookieJar> {
    const jar = new CookieJar();
    const start = await app.request("/auth/dev/start");
    jar.absorb(start);
    const state = new URL(start.headers.get("location") ?? "").searchParams.get("state");
    jar.absorb(
      await app.request(`/auth/dev/callback?code=${encodeURIComponent(email)}&state=${state}`, {
        headers: { cookie: jar.header() },
      }),
    );
    return jar;
  }
  const web = (jar: CookieJar, method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: {
        cookie: jar.header(),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  test("the owner creates a token, sees the plaintext once, lists it without, and revokes it", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const jar = await login("robin@example.com");

    const created = await web(jar, "POST", `/api/waves/${waveId}/service-tokens`, {
      name: "activation",
      scopes: ["members:write", "acl-groups:write"],
      days: 30,
    });
    expect(created.status).toBe(201);
    expect(created.headers.get("cache-control")).toBe("no-store");
    const body = (await created.json()) as { id: string; token: string; scopes: string[] };
    expect(body.token).toStartWith("wavetoken-");

    const list = await web(jar, "GET", `/api/waves/${waveId}/service-tokens`);
    const text = await list.text();
    expect(text).not.toContain(body.token);
    const tokens = (JSON.parse(text) as { tokens: { name: string; state: string; createdBy: string }[] })
      .tokens;
    expect(tokens).toHaveLength(1);
    expect(tokens[0]).toMatchObject({ name: "activation", state: "usable", createdBy: "robin@example.com" });

    // The token works against the API ...
    expect((await call(body.token, "GET", `/api/v1/waves/${waveId}/members`)).status).toBe(200);
    // ... until it is revoked.
    const revoked = await web(jar, "DELETE", `/api/waves/${waveId}/service-tokens/${body.id}`);
    expect(revoked.status).toBe(200);
    expect((await call(body.token, "GET", `/api/v1/waves/${waveId}/members`)).body.code).toBe(
      "token_revoked",
    );
    expect((await web(jar, "DELETE", `/api/waves/${waveId}/service-tokens/${body.id}`)).status).toBe(404);

    const actions = (await auditOf(waveId)).map((e) => [e.actor, e.action, e.target]);
    expect(actions).toEqual([
      ["robin@example.com", "service-token.create", "activation"],
      ["robin@example.com", "service-token.revoke", "activation"],
    ]);
  });

  test("a plain member neither sees nor changes tokens", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const maxId = await user("max@example.com");
    await addMember(db, waveId, maxId, "member");
    const jar = await login("max@example.com");
    const token = await tokenFor(waveId);

    expect((await web(jar, "GET", `/api/waves/${waveId}/service-tokens`)).status).toBe(403);
    expect(
      (
        await web(jar, "POST", `/api/waves/${waveId}/service-tokens`, {
          name: "x",
          scopes: ["members:write"],
        })
      ).status,
    ).toBe(403);
    expect((await web(jar, "DELETE", `/api/waves/${waveId}/service-tokens/${token.id}`)).status).toBe(403);
    expect((await authenticateServiceToken(db, token.token)) !== "revoked").toBe(true);
  });

  test("an administrator may; invalid input is 400, a taken name 409", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const adminId = await user("admin@example.com");
    await addMember(db, waveId, adminId, "admin");
    const jar = await login("admin@example.com");
    const make = (payload: unknown) => web(jar, "POST", `/api/waves/${waveId}/service-tokens`, payload);

    expect((await make({ name: "ok", scopes: ["members:write"] })).status).toBe(201);
    expect((await make({ name: "ok", scopes: ["members:write"] })).status).toBe(409);
    expect((await make({ name: "Bad Name", scopes: ["members:write"] })).status).toBe(400);
    expect((await make({ name: "b", scopes: [] })).status).toBe(400);
    expect((await make({ name: "c", scopes: ["nope"] })).status).toBe(400);
    expect((await make({ name: "d", scopes: ["members:write"], days: 0 })).status).toBe(400);
    expect((await make({ name: "e", scopes: ["members:write"], days: 100000 })).status).toBe(400);
  });

  test("without a session the web endpoints are 401, and a service token is not a session", async () => {
    const { waveId } = await waveFor("robin@example.com");
    const token = await tokenFor(waveId);
    expect((await app.request(`/api/waves/${waveId}/service-tokens`)).status).toBe(401);
    const res = await app.request(`/api/waves/${waveId}/service-tokens`, {
      headers: { authorization: `Bearer ${token.token}` },
    });
    expect(res.status).toBe(401);
  });
});

// ---------------------------------------------------------------------------
// Pre-auth keys for one person's device (ticket #182)
// ---------------------------------------------------------------------------

const authKeys = (waveId: string, email: string) => `${members(waveId, email)}/auth-keys`;

function makeMachine(hostname: string) {
  const machine = generateKeyPair("ed25519");
  return {
    machine,
    body: {
      machineKey: machine.publicKey,
      nodeKey: generateKeyPair("x25519").publicKey,
      discoKey: generateKeyPair("x25519").publicKey,
      hostname,
      os: "linux" as const,
    },
  };
}
type Machine = ReturnType<typeof makeMachine>;

const register = (machine: Machine, authKey: string) => {
  const path = "/v1/machine/register";
  const payload = JSON.stringify({ ...machine.body, authKey });
  return app.request(path, {
    method: "POST",
    body: payload,
    headers: {
      "content-type": "application/json",
      authorization: buildAuthorizationHeader({
        machineKey: machine.machine.publicKey,
        machinePrivateKey: machine.machine.privateKey,
        method: "POST",
        path,
        body: payload,
      }),
    },
  });
};

const KEYS = ["auth-keys:write"];

/** A wave with its owner, a plain member and a token that may issue keys. */
async function keyFixture() {
  const { waveId, ownerId } = await waveFor("robin@example.com");
  const memberId = await user("sam@example.com");
  await addMember(db, waveId, memberId, "member");
  const token = await tokenFor(waveId, { name: "activation", scopes: KEYS, tags: ["tag:kiosk"] });
  return { waveId, ownerId, memberId, token: token.token };
}

const keyRows = (waveId: string) => db.select().from(waveAuthKeys).where(eq(waveAuthKeys.waveId, waveId));

describe("issuing a pre-auth key", () => {
  test("a member gets a single-use key for ten minutes, bound to them", async () => {
    const { waveId, memberId, token } = await keyFixture();
    const before = Date.now();
    const res = await call(token, "POST", authKeys(waveId, "Sam@Example.com"));
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const { id, authKey, expiresAt, email } = res.body as Record<string, string>;
    expect(email).toBe("sam@example.com");
    expect(authKey?.startsWith("wavekey-")).toBe(true);
    const lifetime = new Date(expiresAt ?? "").getTime() - before;
    expect(lifetime).toBeGreaterThan(9 * 60_000);
    expect(lifetime).toBeLessThan(10 * 60_000 + 30_000);

    const [row] = await keyRows(waveId);
    expect(row?.id).toBe(id);
    expect(row?.userId).toBe(memberId);
    expect(row?.reusable).toBe(false);
    expect(row?.issuedBy).toBe("token:activation");
    // Only the hash is stored, never the plaintext.
    expect(JSON.stringify(row)).not.toContain(authKey ?? "?");
  });

  test("minutes, hostname and tag are carried by the key", async () => {
    const { waveId, token } = await keyFixture();
    const res = await call(token, "POST", authKeys(waveId, "sam@example.com"), {
      minutes: 60,
      hostname: "Kiosk-7",
      tag: "tag:kiosk",
    });
    expect(res.status).toBe(201);
    const lifetime = new Date(res.body.expiresAt as string).getTime() - Date.now();
    expect(lifetime).toBeGreaterThan(59 * 60_000);
    const [row] = await keyRows(waveId);
    expect(row?.hostname).toBe("kiosk-7");
    expect(row?.tags).toEqual(["tag:kiosk"]);
  });

  test("owners and admins get none: their devices would carry their role in the policy", async () => {
    const { waveId, token } = await keyFixture();
    const adminId = await user("admin@example.com");
    await addMember(db, waveId, adminId, "admin");

    for (const [email, role] of [
      ["robin@example.com", "owner"],
      ["admin@example.com", "admin"],
    ] as const) {
      const res = await call(token, "POST", authKeys(waveId, email));
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("protected_member");
      expect(res.body.role).toBe(role);
    }
    expect(await keyRows(waveId)).toHaveLength(0);
  });

  test("a tag the token was not given is 403 tag_not_allowed, and nothing is issued", async () => {
    const { waveId, token } = await keyFixture();
    const res = await call(token, "POST", authKeys(waveId, "sam@example.com"), { tag: "tag:nas" });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("tag_not_allowed");
    expect(res.body.allowed).toEqual(["tag:kiosk"]);
    // A token made without tags may hand out none.
    const bare = await tokenFor(waveId, { name: "bare", scopes: KEYS });
    expect(
      (await call(bare.token, "POST", authKeys(waveId, "sam@example.com"), { tag: "tag:kiosk" })).body.code,
    ).toBe("tag_not_allowed");
    expect(await keyRows(waveId)).toHaveLength(0);
  });

  test("tags on a token need the scope auth-keys:write and have to be tags", async () => {
    const { waveId } = await waveFor("robin@example.com");
    await expect(
      tokenFor(waveId, { name: "a", scopes: ["members:write"], tags: ["tag:kiosk"] }),
    ).rejects.toThrow("tags");
    await expect(tokenFor(waveId, { name: "b", scopes: KEYS, tags: ["kiosk"] })).rejects.toThrow("tags");
    const made = await tokenFor(waveId, { name: "c", scopes: KEYS, tags: ["tag:b", "tag:a", "tag:a"] });
    expect(made.tags).toEqual(["tag:a", "tag:b"]);
  });

  test("the key goes to the confirmed account of the address, never an unconfirmed one sharing it", async () => {
    const { waveId, memberId, token } = await keyFixture();
    // Somebody signed up with Sam's address at a provider that does not vouch
    // for it, and was even made a member on the shell.
    const squatter = await unconfirmedUser("sam@example.com");
    await addMember(db, waveId, squatter, "member");
    expect((await call(token, "POST", authKeys(waveId, "sam@example.com"))).status).toBe(201);
    const rows = await keyRows(waveId);
    expect(rows.map((row) => row.userId)).toEqual([memberId]);
  });

  test("a member with only an unconfirmed account gets no key", async () => {
    const { waveId, token } = await keyFixture();
    await addMember(db, waveId, await unconfirmedUser("lee@example.com"), "member");
    const res = await call(token, "POST", authKeys(waveId, "lee@example.com"));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("not_member");
  });

  test("without the scope it is 403 missing_scope, and nothing is issued", async () => {
    const { waveId } = await keyFixture();
    const other = await tokenFor(waveId, {
      name: "members-only",
      scopes: ["members:write", "acl-groups:write"],
    });
    const res = await call(other.token, "POST", authKeys(waveId, "sam@example.com"));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("missing_scope");
    expect(res.body.scope).toBe("auth-keys:write");
    expect(await keyRows(waveId)).toHaveLength(0);
  });

  test("a token of another wave is 403 wrong_wave", async () => {
    const one = await keyFixture();
    const two = await waveFor("pat@example.com");
    const res = await call(one.token, "POST", authKeys(two.waveId, "pat@example.com"));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("wrong_wave");
    expect(await keyRows(two.waveId)).toHaveLength(0);
  });

  test("someone who is no member is 409 not_member: no key, no invitation", async () => {
    const { waveId, token } = await keyFixture();
    await user("stranger@example.com"); // has an account, is not in this wave
    for (const email of ["stranger@example.com", "nobody@example.com"]) {
      const res = await call(token, "POST", authKeys(waveId, email));
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("not_member");
    }
    expect(await keyRows(waveId)).toHaveLength(0);
    expect(await db.select().from(waveInvites).where(eq(waveInvites.waveId, waveId))).toHaveLength(0);
    // An invited person is not a member yet either.
    await call(token, "PUT", members(waveId, "invited@example.com"));
    expect((await call(token, "POST", authKeys(waveId, "invited@example.com"))).status).toBe(409);
  });

  test("minutes outside 1..60 or not a whole number is 400", async () => {
    const { waveId, token } = await keyFixture();
    for (const minutes of [0, -5, 61, 1000, 1.5, "10", null]) {
      const res = await call(token, "POST", authKeys(waveId, "sam@example.com"), { minutes });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("invalid_minutes");
    }
    expect((await call(token, "POST", authKeys(waveId, "sam@example.com"), { minutes: 1 })).status).toBe(201);
    expect((await call(token, "POST", authKeys(waveId, "sam@example.com"), { minutes: 60 })).status).toBe(
      201,
    );
    expect(await keyRows(waveId)).toHaveLength(2);
  });

  test("a bad hostname, tag, address or body is 400; reusable is refused", async () => {
    const { waveId, token } = await keyFixture();
    const post = (body?: unknown, email = "sam@example.com") =>
      call(token, "POST", authKeys(waveId, email), body);
    expect((await post({ tag: "kiosk" })).body.code).toBe("invalid_tag");
    expect((await post({ tag: "tag:Bad Tag" })).status).toBe(400);
    expect((await post({ tag: 7 })).status).toBe(400);
    expect((await post({ hostname: "has space" })).body.code).toBe("invalid_hostname");
    expect((await post({ hostname: "-lead" })).status).toBe(400);
    expect((await post({ hostname: "a".repeat(64) })).status).toBe(400);
    expect((await post({ hostname: "" })).status).toBe(400);
    expect((await post(undefined, "not-an-address")).body.code).toBe("invalid_email");
    expect((await post([1])).body.code).toBe("invalid_json");
    const reusable = await post({ reusable: true });
    expect(reusable.status).toBe(422);
    expect(reusable.body.code).toBe("reusable_not_allowed");
    expect((await post({ reusable: false })).status).toBe(422);
    expect(await keyRows(waveId)).toHaveLength(0);
  });

  test("the audit log names the token, the address and the key, never the plaintext", async () => {
    const { waveId, token } = await keyFixture();
    const res = await call(token, "POST", authKeys(waveId, "sam@example.com"), { tag: "tag:kiosk" });
    const entry = (await auditOf(waveId)).find((row) => row.action === "auth-key.create");
    expect(entry?.actor).toBe("token:activation");
    expect(entry?.target).toBe("sam@example.com");
    expect(entry?.detail?.authKey).toBe(res.body.id);
    expect(entry?.detail?.expiresAt).toBe(res.body.expiresAt);
    expect(JSON.stringify(entry)).not.toContain(res.body.authKey as string);
    // A refused call leaves no entry.
    await call(token, "POST", authKeys(waveId, "nobody@example.com"));
    expect((await auditOf(waveId)).filter((row) => row.action === "auth-key.create")).toHaveLength(1);
  });

  test("the rate limit of the token applies", async () => {
    await startApp({ rate: new TokenRateLimit(2, 60_000) });
    const { waveId, token } = await keyFixture();
    expect((await call(token, "POST", authKeys(waveId, "sam@example.com"))).status).toBe(201);
    expect((await call(token, "POST", authKeys(waveId, "sam@example.com"))).status).toBe(201);
    const limited = await call(token, "POST", authKeys(waveId, "sam@example.com"));
    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe("rate_limited");
    expect(await keyRows(waveId)).toHaveLength(2);
  });

  test("a token without a valid bearer is 401", async () => {
    const { waveId } = await keyFixture();
    expect((await call(null, "POST", authKeys(waveId, "sam@example.com"))).status).toBe(401);
  });
});

describe("enrolling a device with an issued key", () => {
  async function issue(waveId: string, token: string, email: string, body?: unknown) {
    const res = await call(token, "POST", authKeys(waveId, email), body);
    expect(res.status).toBe(201);
    return res.body as { id: string; authKey: string; expiresAt: string };
  }

  test("the device is the member's, with the hostname and tag of the key, and nobody clicked", async () => {
    const { waveId, memberId, token } = await keyFixture();
    const key = await issue(waveId, token, "sam@example.com", { hostname: "lobby-pc", tag: "tag:kiosk" });

    const res = await register(makeMachine("laptop-of-someone"), key.authKey);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; nodeId: string };
    expect(body.status).toBe("authorized");

    const [node] = await db.select().from(nodes).where(eq(nodes.id, body.nodeId));
    expect(node?.waveId).toBe(waveId);
    // The member's, not the token creator's and not the owner's.
    expect(node?.userId).toBe(memberId);
    expect(node?.hostname).toBe("lobby-pc");
    expect(node?.tags).toEqual(["tag:kiosk"]);

    const enrol = (await auditOf(waveId)).find((row) => row.action === "device.enrol");
    expect(enrol?.actor).toBe(`auth-key:${key.id}`);
    expect(enrol?.detail).toMatchObject({
      authKey: key.id,
      user: "sam@example.com",
      issuedBy: "token:activation",
    });
  });

  test("without hostname and tag the device names itself and has no tags", async () => {
    const { waveId, token } = await keyFixture();
    const key = await issue(waveId, token, "sam@example.com");
    const body = (await (await register(makeMachine("sams-laptop"), key.authKey)).json()) as {
      nodeId: string;
    };
    const [node] = await db.select().from(nodes).where(eq(nodes.id, body.nodeId));
    expect(node?.hostname).toBe("sams-laptop");
    expect(node?.tags).toEqual([]);
  });

  test("a second device with the same key is refused", async () => {
    const { waveId, token } = await keyFixture();
    const key = await issue(waveId, token, "sam@example.com");
    expect((await register(makeMachine("one"), key.authKey)).status).toBe(200);
    expect((await register(makeMachine("two"), key.authKey)).status).toBe(403);
    expect(await db.select().from(nodes)).toHaveLength(1);
  });

  test("an expired key is refused", async () => {
    const { waveId, token } = await keyFixture();
    const key = await issue(waveId, token, "sam@example.com");
    await db
      .update(waveAuthKeys)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(waveAuthKeys.id, key.id));
    expect((await register(makeMachine("late"), key.authKey)).status).toBe(403);
    expect(await db.select().from(nodes)).toHaveLength(0);
  });

  test("a member removed after the key was issued cannot use it", async () => {
    const { waveId, token } = await keyFixture();
    const key = await issue(waveId, token, "sam@example.com");
    const remover = await tokenFor(waveId, { name: "remover", scopes: ["members:write"] });
    expect((await call(remover.token, "DELETE", members(waveId, "sam@example.com"))).status).toBe(200);
    expect((await register(makeMachine("late"), key.authKey)).status).toBe(403);
    expect(await db.select().from(nodes)).toHaveLength(0);
  });

  test("the device limit holds like in the browser flow, and the key stays usable", async () => {
    const config = testConfig({ WAVE_BASE_URL: BASE_URL, WAVE_FREE_DEVICE_LIMIT: "1" });
    app = createApp({
      db,
      config,
      providers: createProviders(config),
      signingKey: testSigningKey(),
      apiRateLimit: new TokenRateLimit(10_000),
    });
    const { waveId, ownerId, token } = await keyFixture();
    // A customer account without billing is a free one: the limit applies.
    await db.insert(customerAccounts).values({ id: "ca_robin", ownerUserId: ownerId });
    await db.update(waves).set({ accountId: "ca_robin" }).where(eq(waves.id, waveId));

    const first = await issue(waveId, token, "sam@example.com");
    const second = await issue(waveId, token, "sam@example.com");
    expect((await register(makeMachine("one"), first.authKey)).status).toBe(200);

    const refused = makeMachine("two");
    const res = await register(refused, second.authKey);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe("device_limit");
    const [spare] = await db.select().from(waveAuthKeys).where(eq(waveAuthKeys.id, second.id));
    expect(spare?.uses).toBe(0);

    // A place is freed; the same key now enrols the same device.
    await db.delete(nodes);
    expect((await register(refused, second.authKey)).status).toBe(200);
    const [spent] = await db.select().from(waveAuthKeys).where(eq(waveAuthKeys.id, second.id));
    expect(spent?.uses).toBe(1);
  });
});
