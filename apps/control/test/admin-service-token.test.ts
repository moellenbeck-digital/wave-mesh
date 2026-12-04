import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { parseArgs } from "../src/admin-args.ts";
import { setPassword } from "../src/auth/password.ts";
import type { Database } from "../src/db/client.ts";
import { waveServiceTokens } from "../src/db/schema.ts";
import { ensureWaveForUser } from "../src/waves/provision.ts";
import {
  authenticateServiceToken,
  createServiceToken,
  listServiceTokens,
  normaliseScopes,
  revokeServiceToken,
  stateOf,
} from "../src/waves/service-tokens.ts";
import { createTestDb } from "./helpers.ts";

/**
 * What `wave-admin service-token`, `service-tokens` and `revoke-service-token`
 * stand on. The command line itself needs a real Postgres (see
 * `wave-admin.test.ts`), so this covers the parts that decide what it does:
 * how the arguments are read, and what a token made on the shell is.
 */

let db: Database;
let close: () => Promise<void>;
let reset: () => Promise<void>;

beforeAll(async () => {
  ({ db, close, reset } = await createTestDb());
});

afterAll(() => close());

beforeEach(() => reset());

async function waveFor(email: string): Promise<string> {
  const { userId } = await setPassword(db, email, "correct horse battery");
  const provisioned = await ensureWaveForUser(db, userId, email);
  if (!provisioned.waveId) throw new Error("expected a wave");
  return provisioned.waveId;
}

describe("the arguments of the commands", () => {
  test("`--flag=value` and `--flag value` are the same", () => {
    const equals = parseArgs(["w", "activation", "--scopes=members:write,acl-groups:write", "--days=30"]);
    const spaced = parseArgs([
      "w",
      "activation",
      "--scopes",
      "members:write,acl-groups:write",
      "--days",
      "30",
    ]);
    expect(equals).toEqual(spaced);
    expect(equals.positional).toEqual(["w", "activation"]);
    expect(equals.flags.get("--scopes")).toBe("members:write,acl-groups:write");
    expect(equals.flags.get("--days")).toBe("30");
  });

  test("a flag without a value is empty and does not swallow the next flag", () => {
    const parsed = parseArgs(["w", "--reusable", "--days", "7"]);
    expect(parsed.flags.get("--reusable")).toBe("");
    expect(parsed.flags.get("--days")).toBe("7");
    expect(parsed.positional).toEqual(["w"]);
  });

  test("a value may contain `=`", () => {
    expect(parseArgs(["--label=a=b"]).flags.get("--label")).toBe("a=b");
  });

  test("scopes are split, trimmed, checked and put in a fixed order", () => {
    expect(normaliseScopes("acl-groups:write, members:write".split(","))).toEqual([
      "members:write",
      "acl-groups:write",
    ]);
    expect(normaliseScopes("".split(","))).toBeNull();
    expect(normaliseScopes(["members:write", "bogus"])).toBeNull();
  });
});

describe("a token made on the shell", () => {
  test("has no account behind it, is listed with its state and can be revoked by name", async () => {
    const waveId = await waveFor("robin@example.com");
    const created = await createServiceToken(db, {
      waveId,
      name: "activation",
      scopes: ["members:write"],
      days: 30,
      createdBy: { userId: null, label: "shell:root" },
    });
    const [row] = await db.select().from(waveServiceTokens).where(eq(waveServiceTokens.id, created.id));
    expect(row?.createdByUserId).toBeNull();
    expect(row?.createdBy).toBe("shell:root");
    expect(Math.round((created.expiresAt.getTime() - Date.now()) / 86_400_000)).toBe(30);

    const listed = await listServiceTokens(db, waveId);
    expect(listed.map((t) => [t.name, stateOf(t), t.scopes])).toEqual([
      ["activation", "usable", ["members:write"]],
    ]);
    // Never the token or its hash in the list.
    expect(JSON.stringify(listed)).not.toContain(created.token);
    expect(Object.keys(listed[0] ?? {})).not.toContain("tokenHash");

    expect(await revokeServiceToken(db, waveId, "Activation")).toMatchObject({ name: "activation" });
    expect(await revokeServiceToken(db, waveId, "activation")).toBeNull();
    expect(stateOf((await listServiceTokens(db, waveId))[0] ?? ({} as never))).toBe("revoked");
    expect(await authenticateServiceToken(db, created.token)).toBe("revoked");
  });

  test("a revocation in another wave touches nothing here", async () => {
    const one = await waveFor("robin@example.com");
    const two = await waveFor("sam@example.com");
    const created = await createServiceToken(db, {
      waveId: one,
      name: "activation",
      scopes: ["members:write"],
      createdBy: { userId: null, label: "shell:root" },
    });
    expect(await revokeServiceToken(db, two, created.id)).toBeNull();
    expect(typeof (await authenticateServiceToken(db, created.token))).toBe("object");
  });

  test("the lifetime is bounded", async () => {
    const waveId = await waveFor("robin@example.com");
    const make = (days: number) =>
      createServiceToken(db, {
        waveId,
        name: `t${days}`,
        scopes: ["members:write"],
        days,
        createdBy: { userId: null, label: "shell:root" },
      });
    await expect(make(0)).rejects.toThrow("days");
    await expect(make(366)).rejects.toThrow("days");
    await expect(make(Number.NaN)).rejects.toThrow("days");
    await make(365);
  });
});
