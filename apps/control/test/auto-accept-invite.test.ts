/**
 * Ticket #202: an open invitation is taken by the server itself at a device approval and at the first
 * login, when the account's address is verified and is the invited one. Everything else stays as it was.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { buildAuthorizationHeader, generateKeyPair } from "@wave/crypto";
import { eq } from "drizzle-orm";
import { createApp } from "../src/app.ts";
import { listAudit } from "../src/audit.ts";
import { setPassword } from "../src/auth/password.ts";
import { createProviders } from "../src/auth/providers.ts";
import { SeatLimitError } from "../src/billing/seats.ts";
import type { Database } from "../src/db/client.ts";
import { nodes, users, waveBilling, waveMembers } from "../src/db/schema.ts";
import { AUTO_ACCEPT_NOTE, autoAcceptInvite, createInvite, invitesFor } from "../src/waves/invites.ts";
import { CookieJar, createTestDb, createWaveAs, testConfig, testSigningKey } from "./helpers.ts";

let db: Database;
let close: () => Promise<void>;
let reset: () => Promise<void>;
let app: ReturnType<typeof createApp>;

const BASE_URL = "http://localhost:8080";
const request = (path: string, init?: RequestInit) => app.request(path, init);

beforeAll(async () => {
  ({ db, close, reset } = await createTestDb());
});

afterAll(() => close());

beforeEach(async () => {
  await reset();
  const config = testConfig({ WAVE_BASE_URL: BASE_URL });
  app = createApp({ db, config, providers: createProviders(config), signingKey: testSigningKey() });
});

/** Signs in through the dev provider, which vouches for the address. */
async function login(email: string): Promise<{ jar: CookieJar; response: Response }> {
  const jar = new CookieJar();
  const start = await app.request("/auth/dev/start");
  jar.absorb(start);
  const state = new URL(start.headers.get("location") ?? "").searchParams.get("state");
  const response = await app.request(`/auth/dev/callback?code=${encodeURIComponent(email)}&state=${state}`, {
    headers: { cookie: jar.header() },
  });
  jar.absorb(response);
  return { jar, response };
}

async function signUp(email: string): Promise<CookieJar> {
  const { jar } = await login(email);
  await createWaveAs(request, jar, email);
  return jar;
}

const me = async (jar: CookieJar) =>
  (await (await app.request("/api/me", { headers: { cookie: jar.header() } })).json()) as {
    user: { id: string };
    waves: { id: string; name: string; role: string }[];
    invites: { wave: string; role: string }[];
  };

/** The wave an owner made, with the owner's id for the invitations. */
async function ownerWave(email: string) {
  const jar = await signUp(email);
  const info = await me(jar);
  const wave = info.waves[0];
  if (!wave) throw new Error("no wave");
  return { jar, wave, userId: info.user.id };
}

async function invite(
  waveId: string,
  email: string,
  inviter: string,
  role: "admin" | "member" = "member",
): Promise<string> {
  const created = await createInvite(db, {
    waveId,
    waveName: "test",
    email,
    role,
    invitedByUserId: inviter,
    baseUrl: BASE_URL,
  });
  return created.token;
}

/** A device asking to be let in; the path of its approval link. */
async function register(hostname: string): Promise<{ id: string; path: string }> {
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
  const url = new URL(((await res.json()) as { authUrl: string }).authUrl);
  return { id: url.searchParams.get("request") ?? "", path: url.pathname + url.search };
}

const openLink = (path: string, jar: CookieJar) => app.request(path, { headers: { cookie: jar.header() } });

const approve = (id: string, jar: CookieJar, wave?: string) => {
  const form = new FormData();
  form.set("request", id);
  if (wave) form.set("wave", wave);
  return app.request("/machine/authorize", { method: "POST", body: form, headers: { cookie: jar.header() } });
};

const memberships = async (email: string) => {
  const [user] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
  return db
    .select({ waveId: waveMembers.waveId, role: waveMembers.role })
    .from(waveMembers)
    .where(eq(waveMembers.userId, user?.id ?? ""));
};

const auditOf = async (waveId: string) => (await listAudit(db, waveId, 50)).map((e) => e);

describe("device approval", () => {
  test("one open invitation is taken when the link is opened, and the device goes into that wave", async () => {
    const owner = await ownerWave("robin@example.com");
    // Signed in before the invitation was written, so only the device approval can take it.
    const { jar: ada } = await login("ada@example.com");
    const token = await invite(owner.wave.id, "ada@example.com", owner.userId, "admin");
    expect((await me(ada)).waves).toHaveLength(0);

    const device = await register("laptop");
    const shown = await openLink(device.path, ada);
    expect(shown.status).toBe(200);
    expect(await db.select().from(nodes)).toHaveLength(0);

    // The invitation was taken without /join, and the wave is now the one the form offers.
    expect(await memberships("ada@example.com")).toEqual([{ waveId: owner.wave.id, role: "admin" }]);
    expect((await approve(device.id, ada)).status).toBe(200);
    const [node] = await db.select().from(nodes);
    expect(node?.waveId).toBe(owner.wave.id);

    // Spent: the link says so.
    const reopened = await app.request(`/invite/${token}`, { headers: { cookie: ada.header() } });
    expect(reopened.status).toBe(410);
    expect(await invitesFor(db, "ada@example.com")).toHaveLength(0);
  });

  test("two invitations: only the wave of the hint is taken, none without it", async () => {
    const x = await ownerWave("robin@example.com");
    const y = await ownerWave("grace@example.com");
    // Both invited before Ada ever signs in would be taken by no login (two open); sign in first.
    const { jar: ada } = await login("ada@example.com");
    await invite(x.wave.id, "ada@example.com", x.userId);
    await invite(y.wave.id, "ada@example.com", y.userId);

    const withoutHint = await register("one");
    await openLink(withoutHint.path, ada);
    expect(await memberships("ada@example.com")).toEqual([]);
    expect(await invitesFor(db, "ada@example.com")).toHaveLength(2);

    const withHint = await register("two");
    await openLink(`${withHint.path}&wave=${x.wave.id}`, ada);
    expect((await memberships("ada@example.com")).map((m) => m.waveId)).toEqual([x.wave.id]);
    const left = await invitesFor(db, "ada@example.com");
    expect(left.map((i) => i.waveId)).toEqual([y.wave.id]);
  });

  test("a hint for another wave leaves a single open invitation alone", async () => {
    const x = await ownerWave("robin@example.com");
    const { jar: ada } = await login("ada@example.com");
    await invite(x.wave.id, "ada@example.com", x.userId);

    const device = await register("laptop");
    await openLink(`${device.path}&wave=wv_other`, ada);
    expect(await memberships("ada@example.com")).toEqual([]);
    expect(await invitesFor(db, "ada@example.com")).toHaveLength(1);

    // Without a hint, or with the matching one, the single invitation is taken.
    await openLink(`${(await register("two")).path}&wave=${x.wave.id}`, ada);
    expect((await memberships("ada@example.com")).map((m) => m.waveId)).toEqual([x.wave.id]);
  });

  test("without a hint the single open invitation is taken", async () => {
    const x = await ownerWave("robin@example.com");
    const { jar: ada } = await login("ada@example.com");
    await invite(x.wave.id, "ada@example.com", x.userId);
    await openLink((await register("laptop")).path, ada);
    expect((await memberships("ada@example.com")).map((m) => m.waveId)).toEqual([x.wave.id]);
  });

  test("a hint for a wave without an invitation takes nothing when there are several", async () => {
    const x = await ownerWave("robin@example.com");
    const y = await ownerWave("grace@example.com");
    const { jar: ada } = await login("ada@example.com");
    await invite(x.wave.id, "ada@example.com", x.userId);
    await invite(y.wave.id, "ada@example.com", y.userId);

    const device = await register("laptop");
    await openLink(`${device.path}&wave=wv_unknown`, ada);
    expect(await memberships("ada@example.com")).toEqual([]);
  });

  test("an unverified account or another address takes nothing", async () => {
    const owner = await ownerWave("robin@example.com");
    const { jar: ada } = await login("ada@example.com");
    const adaId = (await me(ada)).user.id;
    await invite(owner.wave.id, "ada@example.com", owner.userId);
    const { jar: eve } = await login("eve@example.com");

    await db.update(users).set({ emailVerified: false }).where(eq(users.id, adaId));
    await openLink((await register("one")).path, ada);
    await openLink((await register("two")).path, eve);

    expect(await memberships("ada@example.com")).toEqual([]);
    expect(await memberships("eve@example.com")).toEqual([]);
    expect(await invitesFor(db, "ada@example.com")).toHaveLength(1);
  });

  test("an account an invitation claim made is not verified, so the server takes nothing for it", async () => {
    const owner = await ownerWave("robin@example.com");
    const second = await ownerWave("grace@example.com");
    const token = await invite(owner.wave.id, "new@example.com", owner.userId);
    const claimed = await app.request(`/invite/${token}/claim`, {
      method: "POST",
      body: new URLSearchParams({ password: "correct horse battery" }),
    });
    expect(claimed.status).toBeLessThan(400);
    const [claimedUser] = await db.select().from(users).where(eq(users.email, "new@example.com"));
    expect(claimedUser?.emailVerified).toBe(false);

    await invite(second.wave.id, "new@example.com", second.userId);
    expect(await autoAcceptInvite(db, claimedUser?.id ?? "", "device-approval")).toBeNull();
    expect(await invitesFor(db, "new@example.com")).toHaveLength(1);
  });

  test("the audit log shows invite.accept with the fixed note, and member.join", async () => {
    const owner = await ownerWave("robin@example.com");
    const { jar: ada } = await login("ada@example.com");
    await invite(owner.wave.id, "ada@example.com", owner.userId, "admin");

    await openLink((await register("laptop")).path, ada);

    const log = await auditOf(owner.wave.id);
    const accepted = log.find((e) => e.action === "invite.accept");
    expect(accepted?.actor).toBe("ada@example.com");
    expect(accepted?.target).toBe("ada@example.com");
    expect(accepted?.detail).toEqual({ role: "admin", note: AUTO_ACCEPT_NOTE["device-approval"] });
    expect(AUTO_ACCEPT_NOTE["device-approval"]).toBe("automatisch bei Gerätefreigabe");
    expect(log.find((e) => e.action === "member.join")?.detail).toEqual({ role: "admin" });
  });

  test("a paused wave gives the same answer as after a manual acceptance, and no seat is used", async () => {
    const owner = await ownerWave("robin@example.com");
    await db
      .insert(waveBilling)
      .values({ waveId: owner.wave.id, subscriptionId: "sub_1", seats: 2, state: "active" });
    const { jar: ada } = await login("ada@example.com");
    await invite(owner.wave.id, "ada@example.com", owner.userId);
    await db.update(waveBilling).set({ state: "suspended" }).where(eq(waveBilling.waveId, owner.wave.id));

    const device = await register("laptop");
    await openLink(device.path, ada);
    expect((await memberships("ada@example.com")).map((m) => m.waveId)).toEqual([owner.wave.id]);

    const refused = await approve(device.id, ada);
    expect(refused.status).toBe(403);
    expect(await db.select().from(nodes)).toHaveLength(0);

    // Two seats: the owner and the invitee. The acceptance moved the seat, it did not take a third.
    await db.update(waveBilling).set({ state: "active" }).where(eq(waveBilling.waveId, owner.wave.id));
    const third = await invite(owner.wave.id, "third@example.com", owner.userId).catch((e) => e);
    expect(third).toBeInstanceOf(SeatLimitError);
  });
});

describe("login", () => {
  test("the first login with an open invitation lands as a member, not on the create form", async () => {
    const owner = await ownerWave("robin@example.com");
    const token = await invite(owner.wave.id, "ada@example.com", owner.userId, "admin");

    const { jar: ada, response } = await login("ada@example.com");

    expect(response.headers.get("location")).not.toContain("/waves/new");
    expect((await me(ada)).waves.map((w) => [w.id, w.role])).toEqual([[owner.wave.id, "admin"]]);
    expect((await me(ada)).invites).toHaveLength(0);
    const spent = await app.request(`/invite/${token}`, { headers: { cookie: ada.header() } });
    expect(spent.status).toBe(410);
    const accepted = (await auditOf(owner.wave.id)).find((e) => e.action === "invite.accept");
    expect(accepted?.detail).toEqual({ role: "admin", note: "automatisch beim Login" });
  });

  test("with two open invitations the login takes none", async () => {
    const x = await ownerWave("robin@example.com");
    const y = await ownerWave("grace@example.com");
    await invite(x.wave.id, "ada@example.com", x.userId);
    await invite(y.wave.id, "ada@example.com", y.userId);

    const { jar: ada, response } = await login("ada@example.com");

    expect((await me(ada)).waves).toHaveLength(0);
    expect(response.headers.get("location")).toContain("/waves/new");
    expect(await invitesFor(db, "ada@example.com")).toHaveLength(2);
  });

  test("an account that is already in a wave keeps its further invitations open", async () => {
    const x = await ownerWave("robin@example.com");
    const own = await ownerWave("ada@example.com");
    await invite(x.wave.id, "ada@example.com", x.userId);

    await login("ada@example.com");

    expect((await memberships("ada@example.com")).map((m) => m.waveId)).toEqual([own.wave.id]);
    expect(await invitesFor(db, "ada@example.com")).toHaveLength(1);
  });

  test("an unverified account is not given the invitation at login", async () => {
    const owner = await ownerWave("robin@example.com");
    const { jar: ada } = await login("ada@example.com");
    await invite(owner.wave.id, "ada@example.com", owner.userId);
    await db.update(users).set({ emailVerified: false }).where(eq(users.email, "ada@example.com"));

    // Signing in again, now that the address is not called verified.
    const again = await login("ada@example.com");
    expect(again.response.headers.get("location")).toContain("/waves/new");
    expect(await memberships("ada@example.com")).toEqual([]);
    expect(ada).toBeDefined();
  });

  test("signing in with a password takes it too, for a verified address only", async () => {
    const owner = await ownerWave("robin@example.com");
    await setPassword(db, "ada@example.com", "correct horse battery", { verified: true });
    await setPassword(db, "eve@example.com", "correct horse battery", { verified: false });
    await invite(owner.wave.id, "ada@example.com", owner.userId);
    await invite(owner.wave.id, "eve@example.com", owner.userId);

    const signIn = (email: string) =>
      app.request("/auth/password/login", {
        method: "POST",
        body: new URLSearchParams({ email, password: "correct horse battery" }),
      });
    expect((await signIn("eve@example.com")).status).toBe(302);
    expect(await memberships("eve@example.com")).toEqual([]);
    expect((await signIn("ada@example.com")).status).toBe(302);
    expect((await memberships("ada@example.com")).map((m) => m.waveId)).toEqual([owner.wave.id]);
  });
});
