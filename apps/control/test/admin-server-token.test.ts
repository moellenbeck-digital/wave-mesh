import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import type { Database } from "../src/db/client.ts";
import { serverTokens } from "../src/db/schema.ts";
import {
  authenticateServerToken,
  createServerToken,
  listServerTokens,
  normaliseServerScopes,
  revokeServerToken,
  SERVER_TOKEN_SCOPES,
  ServerTokenInputError,
  serverTokenState,
} from "../src/waves/server-tokens.ts";
import { createTestDb } from "./helpers.ts";

/**
 * What `wave-admin server-token`, `server-tokens` and `revoke-server-token`
 * stand on (ticket #201). The command line itself needs a real Postgres (see
 * `wave-admin.test.ts`); this covers what decides what it does.
 */

let db: Database;
let close: () => Promise<void>;
let reset: () => Promise<void>;

beforeAll(async () => {
  ({ db, close, reset } = await createTestDb());
});

afterAll(() => close());

beforeEach(() => reset());

const make = (name = "provisioner", scopes: string[] = ["waves:read"], days?: number, tags?: string[]) =>
  createServerToken(db, { name, scopes, days, tags, createdBy: "shell:test" });

describe("scopes", () => {
  test("the five scopes, nothing else", () => {
    expect([...SERVER_TOKEN_SCOPES]).toEqual([
      "waves:read",
      "waves:write",
      "connector-keys:write",
      "device-keys:write",
      "service-tokens:write",
    ]);
  });

  test("duplicates and spaces go, the order is fixed, an unknown or empty list is refused", () => {
    expect(normaliseServerScopes([" waves:write", "waves:read", "waves:write"])).toEqual([
      "waves:read",
      "waves:write",
    ]);
    expect(normaliseServerScopes([])).toBeNull();
    expect(normaliseServerScopes([""])).toBeNull();
    expect(normaliseServerScopes(["waves:read", "members:write"])).toBeNull();
  });
});

describe("a token made on the shell", () => {
  test("is shown once, stored as a hash, and works until it expires", async () => {
    const created = await make("provisioner", ["waves:read", "waves:write"]);
    expect(created.token).toMatch(/^waveserver-\S{20,}$/);
    const [row] = await db.select().from(serverTokens);
    expect(row?.createdBy).toBe("shell:test");
    expect(JSON.stringify(row)).not.toContain(created.token);

    expect(await authenticateServerToken(db, created.token)).toMatchObject({
      id: created.id,
      name: "provisioner",
      scopes: ["waves:read", "waves:write"],
    });
    // The days default to 90, like a service token.
    const days = (created.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(Math.round(days)).toBe(90);
  });

  test("expires after the days it was given, and never lives longer than a year", async () => {
    const short = await make("short", ["waves:read"], 1);
    expect(Math.round((short.expiresAt.getTime() - Date.now()) / 86_400_000)).toBe(1);
    await expect(make("zero", ["waves:read"], 0)).rejects.toMatchObject({ reason: "days" });
    await expect(make("long", ["waves:read"], 366)).rejects.toMatchObject({ reason: "days" });

    await db
      .update(serverTokens)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(serverTokens.id, short.id));
    expect(await authenticateServerToken(db, short.token)).toBe("expired");
  });

  test("a name is lowercase and used once among the live tokens", async () => {
    await expect(make("Bad Name")).rejects.toBeInstanceOf(ServerTokenInputError);
    await expect(make("bad name")).rejects.toMatchObject({ reason: "name" });
    const first = await make("provisioner");
    await expect(make("provisioner")).rejects.toMatchObject({ reason: "name-taken" });
    // A revoked name is free again.
    expect(await revokeServerToken(db, first.id)).not.toBeNull();
    await expect(make("provisioner")).resolves.toBeDefined();
  });

  test("a scope that does not exist is refused", async () => {
    await expect(make("p", ["waves:read", "members:write"])).rejects.toMatchObject({ reason: "scopes" });
    await expect(make("p", [])).rejects.toMatchObject({ reason: "scopes" });
  });

  test("tags are kept sorted and unique, come back on authentication and in the list (#243)", async () => {
    const created = await make("p", ["device-keys:write"], undefined, [
      " tag:kiosk",
      "tag:edge",
      "tag:kiosk",
    ]);
    expect(created.tags).toEqual(["tag:edge", "tag:kiosk"]);
    expect(await authenticateServerToken(db, created.token)).toMatchObject({
      tags: ["tag:edge", "tag:kiosk"],
    });
    expect((await listServerTokens(db))[0]?.tags).toEqual(["tag:edge", "tag:kiosk"]);
  });

  test("without --tags a token allows no tag", async () => {
    const created = await make("p", ["device-keys:write"]);
    expect(created.tags).toEqual([]);
    expect(await authenticateServerToken(db, created.token)).toMatchObject({ tags: [] });
    const [row] = await db.select().from(serverTokens);
    expect(row?.tags).toEqual([]);
  });

  test("a tag that is none, or tags without device-keys:write, are refused", async () => {
    await expect(make("a", ["device-keys:write"], undefined, ["kiosk"])).rejects.toMatchObject({
      reason: "tags",
    });
    await expect(make("b", ["waves:read"], undefined, ["tag:kiosk"])).rejects.toMatchObject({
      reason: "tags",
    });
    expect(await listServerTokens(db)).toHaveLength(0);
  });

  test("revoking by id or by name works once; the list shows the state", async () => {
    const a = await make("alpha");
    const b = await make("beta");
    expect((await revokeServerToken(db, "ALPHA"))?.id).toBe(a.id);
    expect(await revokeServerToken(db, "alpha")).toBeNull();
    expect((await revokeServerToken(db, b.id))?.name).toBe("beta");
    expect(await authenticateServerToken(db, a.token)).toBe("revoked");

    const listed = await listServerTokens(db);
    expect(listed.map((row) => [row.name, serverTokenState(row)]).sort()).toEqual([
      ["alpha", "revoked"],
      ["beta", "revoked"],
    ]);
    const live = await make("gamma");
    expect(serverTokenState((await listServerTokens(db)).find((row) => row.id === live.id) as never)).toBe(
      "usable",
    );
  });

  test("an empty or made-up token is unknown", async () => {
    expect(await authenticateServerToken(db, "")).toBe("unknown");
    expect(await authenticateServerToken(db, "waveserver-nope")).toBe("unknown");
  });
});
