import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { Database } from "../src/db/client.ts";
import { schema, users, waves } from "../src/db/schema.ts";
import { newId } from "../src/ids.ts";
import { createWave } from "../src/waves/provision.ts";

/**
 * Migration 0035 (#245): `server_waves.prefix_length`. A wave the operator API
 * made before it has the /16 every wave had, and keeps the block it holds.
 * The database here is migrated up to 0034 first, gets its rows the way that
 * version wrote them, and only then takes 0035.
 */
const FOLDER = new URL("../drizzle", import.meta.url).pathname;
const LAST_OLD = "0034_server-token-tags";

let scratch: string;

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "t245-migrations-"));
});

afterAll(() => rm(scratch, { recursive: true, force: true }));

describe("migration 0035_server-wave-prefix-length", () => {
  test("existing server waves count as /16 and keep their block", async () => {
    const before = join(scratch, "before");
    await cp(FOLDER, before, { recursive: true });
    const journalPath = join(before, "meta", "_journal.json");
    const journal = JSON.parse(await readFile(journalPath, "utf8")) as { entries: Array<{ tag: string }> };
    const upTo = journal.entries.findIndex((entry) => entry.tag === LAST_OLD);
    expect(upTo).toBeGreaterThan(0);
    journal.entries = journal.entries.slice(0, upTo + 1);
    await writeFile(journalPath, JSON.stringify(journal));

    const client = new PGlite();
    try {
      const db = drizzle(client, { schema });
      await migrate(db, { migrationsFolder: before });
      const columns = await client.query(
        "select 1 from information_schema.columns where table_name = 'server_waves' and column_name = 'prefix_length'",
      );
      expect(columns.rows).toHaveLength(0);

      const userId = newId("u");
      await db.insert(users).values({ id: userId, email: "old@example.com" });
      const made = await createWave(db as unknown as Database, {
        userId,
        name: "old",
        dnsSuffix: "old.example.com",
      });
      if (!("waveId" in made)) throw new Error("the old wave was not made");
      await client.query(
        "insert into server_waves (wave_id, external_id, name, dns_suffix, owner_email) values ($1, 'sub_old', 'old', 'old.example.com', 'old@example.com')",
        [made.waveId],
      );
      const [held] = await db.select({ prefix: waves.ipv4Prefix }).from(waves);

      await migrate(db, { migrationsFolder: FOLDER });

      const rows = await client.query<{ prefix_length: number; ipv4_prefix: string }>(
        "select s.prefix_length, w.ipv4_prefix from server_waves s join waves w on w.id = s.wave_id",
      );
      expect(rows.rows).toEqual([{ prefix_length: 16, ipv4_prefix: held?.prefix as string }]);
      expect(held?.prefix).toMatch(/\/16$/);
    } finally {
      await client.close();
    }
  });
});
